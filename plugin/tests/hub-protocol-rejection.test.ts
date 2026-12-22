import {hubMarkdown} from '../src/hub-markdown';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom, Notice} from './obsidian-mock';
import {EditorSurfaces} from '../src/editor-surfaces';
import {DEFAULT_SETTINGS} from '../src/settings';
import {openLibrary} from '../src/library-nav';

beforeEach(() => {installObsidianDom(); Notice.shown.length = 0;});
afterEach(() => {vi.restoreAllMocks(); document.body.replaceChildren();});

const movieHub = '## Watched\nText\n' + hubMarkdown('Movies', 'movie', []);
it.each(['input', 'dispose', 'owned'] as const)('handles rejected native hub opening through protocol dispatch: %s', async outcome => {
    const m = createMockApp(), file = m.addFile('Library/Movies/Movies.md', movieHub);
    const containerEl = document.createElement('div');
    containerEl.innerHTML = '<div class="markdown-preview-view"><div class="el-h2"><h2 data-heading="Watched">Watched</h2></div><div>Text</div></div>';
    document.body.append(containerEl);
    const heading = containerEl.querySelector('h2')!;
    vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({height: 20} as DOMRect);
    const focus = vi.spyOn(heading, 'focus');
    const view = {file, containerEl, getMode: () => 'preview', getViewData: () => movieHub, previewMode: {applyScroll: vi.fn()}, setEphemeralState: vi.fn()};
    const leaf = {view, openFile: vi.fn(async () => {})};
    let reject!: (error: Error) => void;
    const native = vi.fn(async () => {}).mockImplementationOnce(() => new Promise<void>((_resolve, fail) => {reject = fail;}));
    Object.assign(m.app.workspace, {containerEl: document.body, getLeavesOfType: () => [leaf], getLeaf: vi.fn(() => leaf),
        setActiveLeaf: vi.fn(), revealLeaf: vi.fn(async () => {}), getActiveViewOfType: () => view, openLinkText: native});
    m.raw.metadataCache.getFileCache = () => ({headings: [{heading: 'Watched', level: 2, position: {start: {line: 0}}}]}) as never;
    const host = new EditorSurfaces(m.app, {} as never, {} as never, async () => true, () => DEFAULT_SETTINGS);
    const nextHost = new EditorSurfaces(m.app, {} as never, {} as never, async () => true, () => DEFAULT_SETTINGS);
    const add = vi.spyOn(document, 'addEventListener'), remove = vi.spyOn(document, 'removeEventListener');
    // Same dispatch and rejection handler as the registered jack-library protocol route.
    const dispatch = (owner: EditorSurfaces) => owner.dispatch({do: 'hub', hub: 'movie', section: 'completed'})
        .catch(() => {new Notice("Library couldn't open that link · interface unavailable");});
    const first = dispatch(host);
    await vi.waitFor(() => expect(native).toHaveBeenCalledTimes(1));
    if (outcome === 'input') document.dispatchEvent(new MouseEvent('click'));
    if (outcome === 'dispose') host.unload();
    // Queue the successor before rejection; it must run after the first settles.
    const second = dispatch(nextHost);
    reject(new Error('native open failed'));
    await first;
    expect(Notice.shown.map(item => item.message)).toEqual(outcome === 'owned' ? ["Library couldn't open that link · interface unavailable"] : []);
    await second;
    expect(native).toHaveBeenCalledTimes(2);
    expect(view.setEphemeralState).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(m.writes).toHaveLength(0);
    const inputs = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'click'];
    for (const [name, listener] of add.mock.calls.filter(([name]) => inputs.includes(name))) {
        expect(remove.mock.calls.some(([removed, fn]) => removed === name && fn === listener)).toBe(true);
    }
    host.unload(); nextHost.unload();
});

const navigationInputs = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'click'];
function destinationOpening(existing: boolean) {
    const m = createMockApp(), file = m.addFile('Library/Movies/Movies.md', movieHub);
    const destination = document.implementation.createHTMLDocument('Popout destination');
    const containerEl = destination.createElement('div');
    containerEl.innerHTML = '<div class="markdown-preview-view"><div class="el-h2"><h2 data-heading="Watched">Watched</h2></div><div>Text</div></div>';
    destination.body.append(containerEl);
    const heading = containerEl.querySelector('h2')!, preview = containerEl.querySelector<HTMLElement>('.markdown-preview-view')!;
    vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({top: 0, height: 20} as DOMRect);
    const focus = vi.spyOn(heading, 'focus'), alignment = vi.fn();
    Object.defineProperty(preview, 'scrollTop', {get: () => 0, set: alignment, configurable: true});
    const view = {file, containerEl, getMode: () => 'preview', getViewData: () => movieHub, previewMode: {applyScroll: vi.fn()}, setEphemeralState: vi.fn()};
    const leaf = {view, openFile: vi.fn(async () => {})}, reveal = vi.fn(async () => {}), headingOpen = vi.fn(async () => {});
    Object.assign(m.app.workspace, {containerEl: document.body, getLeavesOfType: () => existing ? [leaf] : [], getLeaf: vi.fn(() => leaf),
        setActiveLeaf: vi.fn(), revealLeaf: reveal, getActiveViewOfType: () => view, openLinkText: headingOpen});
    m.raw.metadataCache.getFileCache = () => ({headings: [{heading: 'Watched', level: 2, position: {start: {line: 0}}}]}) as never;
    const bindings = [document, destination].map(doc => ({doc, add: vi.spyOn(doc, 'addEventListener'), remove: vi.spyOn(doc, 'removeEventListener')}));
    return {m, file, destination, view, native: existing ? reveal : leaf.openFile, headingOpen, focus, alignment, bindings};
}
function expectRemoved(bindings: ReturnType<typeof destinationOpening>['bindings'], firstOnly = false) {
    for (const {add, remove} of bindings) {
        const attached = add.mock.calls.filter(([name]) => navigationInputs.includes(name));
        expect(attached.length).toBeGreaterThanOrEqual(navigationInputs.length);
        for (const name of navigationInputs) expect(attached.some(([event]) => event === name)).toBe(true);
        for (const [name, listener, options] of firstOnly ? attached.slice(0, navigationInputs.length) : attached) {
            expect((options as AddEventListenerOptions).capture).toBe(true);
            expect(remove.mock.calls.filter(([event, fn, removed]) => event === name && fn === listener && (removed as EventListenerOptions).capture === true)).toHaveLength(1);
        }
    }
}
it.each([true, false].flatMap(existing => (['input', 'dispose', 'owned'] as const).map(outcome => ({existing, outcome}))))(
    'settles deferred destination rejection through EditorSurfaces: existing=$existing ownership=$outcome', async ({existing, outcome}) => {
        const {m, destination, view, native, headingOpen, focus, alignment, bindings} = destinationOpening(existing);
        let reject!: (error: Error) => void, releaseNext!: () => void;
        native.mockImplementationOnce(() => new Promise<void>((_resolve, fail) => {reject = fail;}))
            .mockImplementationOnce(() => new Promise<void>(resolve => {releaseNext = resolve;}));
        const host = new EditorSurfaces(m.app, {} as never, {} as never, async () => true, () => DEFAULT_SETTINGS);
        const nextHost = new EditorSurfaces(m.app, {} as never, {} as never, async () => true, () => DEFAULT_SETTINGS);
        const failures: unknown[] = [];
        const dispatch = (owner: EditorSurfaces) => owner.dispatch({do: 'hub', hub: 'movie', section: 'completed'})
            .catch(error => {failures.push(error); new Notice("Library couldn't open that link · interface unavailable");});
        const first = dispatch(host);
        await vi.waitFor(() => expect(native).toHaveBeenCalledTimes(1));
        const newerDestination = vi.fn();
        if (outcome === 'input') {
            const favorites = destination.createElement('button'); destination.body.append(favorites);
            favorites.addEventListener('click', newerDestination); favorites.click();
            expect(newerDestination).toHaveBeenCalledOnce();
        }
        if (outcome === 'dispose') host.unload();
        const second = dispatch(nextHost);
        await Promise.resolve();
        expect(native).toHaveBeenCalledTimes(1);
        const error = new Error(existing ? 'native reveal failed' : 'native open failed');
        reject(error);
        await first;
        await vi.waitFor(() => expect(native).toHaveBeenCalledTimes(2));
        try {
            // Hold the successor at native opening so these observations belong only to the rejected operation.
            expect(failures).toEqual(outcome === 'owned' ? [error] : []);
            expect(Notice.shown.map(item => item.message)).toEqual(outcome === 'owned' ? ["Library couldn't open that link · interface unavailable"] : []);
            expect(view.setEphemeralState).not.toHaveBeenCalled();
            expect(alignment).not.toHaveBeenCalled(); expect(focus).not.toHaveBeenCalled();
            expect(headingOpen).not.toHaveBeenCalled();
            expectRemoved(bindings, true);
            releaseNext(); await second;
            expect(headingOpen).toHaveBeenCalledTimes(1);
            expect(view.setEphemeralState).toHaveBeenCalledTimes(1);
            // The successor's heading already sits at the preview top (offset 0), so it needs no scroll write.
            expect(alignment).not.toHaveBeenCalled(); expect(focus).toHaveBeenCalledTimes(1);
            expect(m.writes).toHaveLength(0);
            expectRemoved(bindings);
            expect(failures).toEqual(outcome === 'owned' ? [error] : []);
            expect(Notice.shown.map(item => item.message)).toEqual(outcome === 'owned' ? ["Library couldn't open that link · interface unavailable"] : []);
        } finally {releaseNext(); await second; host.unload(); nextHost.unload();}
    });
it.each([true, false])('ordinary non-section destination rejection still propagates after owner loss, existing=%s', async existing => {
    const {m, file, native, bindings, headingOpen} = destinationOpening(existing);
    let reject!: (error: Error) => void, active = true;
    native.mockImplementationOnce(() => new Promise<void>((_resolve, fail) => {reject = fail;}));
    const pending = openLibrary(m.app, file.path, undefined, () => active);
    const failure = expect(pending).rejects.toThrow('ordinary destination failed');
    await vi.waitFor(() => expect(native).toHaveBeenCalledTimes(1));
    active = false; reject(new Error('ordinary destination failed'));
    await failure;
    for (const {add, remove} of bindings) {
        expect(add.mock.calls.filter(([name]) => navigationInputs.includes(name))).toHaveLength(0);
        expect(remove.mock.calls.filter(([name]) => navigationInputs.includes(name))).toHaveLength(0);
    }
    expect(headingOpen).not.toHaveBeenCalled();
});
