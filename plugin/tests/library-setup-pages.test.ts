import {afterEach, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom, type Scope} from './obsidian-mock';
import {mountSetupPages, type SetupPageContext} from '../src/library-setup-pages';
import {MEDIA_LIBRARIES} from '../src/library-nav';
import {createSetupPages, previewSetupPages, type SetupPage} from '../src/setup-pages';

vi.mock('../src/setup-pages', () => ({previewSetupPages: vi.fn(), createSetupPages: vi.fn()}));
installObsidianDom();
const available = (): SetupPage[] => MEDIA_LIBRARIES.map(({path}) => ({path, status: 'ready'}));
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.library-page-row input')];
const find = (name: string) => [...document.querySelectorAll('button')].find(el =>
    (el.querySelector('.fd-row__title') ?? el).textContent === name);
const click = (name: string) => find(name)!.click();
const lifetimes: AbortController[] = [];
afterEach(() => {
    lifetimes.splice(0).forEach(controller => controller.abort());
    document.body.replaceChildren();
    vi.resetAllMocks();
});

async function mount(options: Partial<SetupPageContext> = {}, pages = available(), app = createMockApp().app) {
    const controller = new AbortController();
    lifetimes.push(controller);
    const dialog = document.body.createEl('dialog');
    dialog.open = true;
    const title = dialog.createEl('h2', {text: 'Pages', attr: {tabindex: -1}});
    const add = vi.fn(), setupMore = vi.fn(), dispose = vi.fn();
    vi.mocked(previewSetupPages).mockResolvedValue(pages);
    dialog.addEventListener('cancel', dispose);
    const panel = dialog.createDiv();
    mountSetupPages(panel, app, controller.signal, () => true, () => true, true,
        document.body.createEl('button'), vi.fn(), dispose, new Map(), {
            guided: true, paths: {book: 'Reading'}, title, add, setupMore, ...options,
        });
    await Promise.resolve();
    return {dialog, panel, title, add, setupMore, dispose};
}

it('preselects only Home and assigned collections, and writes just the confirmed subset', async () => {
    const {panel, title, add} = await mount();
    expect(boxes().map(box => box.checked)).toEqual([true, true]);
    expect(panel.textContent).toContain('Titles · Reading');
    expect(panel.textContent).toContain('Page · ' + MEDIA_LIBRARIES[3].path);
    expect(find('Create 2 pages')).toBeDefined();
    click('Deselect all');
    expect(find('Create pages')?.disabled).toBe(true);
    boxes()[1].click();
    expect(createSetupPages).not.toHaveBeenCalled();
    const hide = vi.fn();
    vi.mocked(createSetupPages).mockImplementationOnce(async (_, paths, active, alive, onToast) => {
        onToast?.({hide, host: {}, done: vi.fn(), fail: vi.fn()});
        return [{path: paths[0], status: 'created'}];
    });
    click('Create 1 page');
    expect(vi.mocked(createSetupPages).mock.calls[0][1]).toEqual([MEDIA_LIBRARIES[3].path]);
    await vi.waitFor(() => expect(title.textContent).toBe('Your library is ready'));
    expect(panel.textContent).toContain('1 collection set up. 1 page created.');
    expect(panel.textContent).toContain('Download current poster');
    expect(panel.textContent).toContain('Artwork folder beside the note');
    expect(panel.textContent).toContain('Recent changes');
    expect(panel.querySelector('[aria-label="Open Books"]')).not.toBeNull();
    expect(hide).not.toHaveBeenCalled();
    click('Add book');
    expect(hide).toHaveBeenCalledOnce();
    expect(add).toHaveBeenCalledWith('book');
});

it.each([true, false])('shows saved folders and limits Add to assigned media when skipping (Markdown only %s)', async skipPages => {
    const {panel, title, add, dispose} = await mount({skipPages, paths: {tv: 'Series', game: 'Play'}});
    if (skipPages) expect(previewSetupPages).not.toHaveBeenCalled();
    else click('Skip pages');
    expect(createSetupPages).not.toHaveBeenCalled();
    expect(title.textContent).toBe('Your library is ready');
    expect(panel.querySelector('.library-page-status')?.textContent).toBe('2 collections set up.');
    expect(panel.querySelector('.fd-row__meta')?.textContent).toBe('Series');
    click('Add a title');
    expect([...panel.querySelectorAll('button.fd-row .fd-row__title')].map(el => el.textContent))
        .toEqual([MEDIA_LIBRARIES[2].label, MEDIA_LIBRARIES[4].label]);
    click(MEDIA_LIBRARIES[2].label);
    expect(add).toHaveBeenCalledWith('tv');
    click('Done');
    expect(dispose).toHaveBeenCalledOnce();
});

it('keeps Home available independently, existing collections openable, and unassigned destinations locked', async () => {
    const pages = available();
    pages[1].status = 'existing';
    const {panel, setupMore} = await mount({guided: false, paths: {}}, pages);
    expect(panel.querySelectorAll('.library-page-row')).toHaveLength(5);
    expect(panel.querySelector('[aria-label="Open Movies"]')).not.toBeNull();
    expect(boxes().map(box => box.checked)).toEqual([false]);
    click('Select all');
    expect(find('Create 1 page')).toBeDefined();
    click('Set up');
    expect(setupMore).toHaveBeenCalledOnce();
    expect(createSetupPages).not.toHaveBeenCalled();
});

it('reports partial writes, retains moved page warnings and requires fresh selection after a recheck', async () => {
    const pages = available();
    pages[2] = {...pages[2], status: 'blocked', message: 'Occupied'};
    const {panel, title} = await mount({paths: {movie: 'Cinema', tv: 'Series', book: 'Read'}}, pages);
    expect(panel.textContent).toContain('Occupied');
    vi.mocked(createSetupPages).mockResolvedValue([
        {...pages[0], status: 'changed', message: 'Page moved'},
        {...pages[1], status: 'created'},
        {...pages[3], status: 'failed', message: 'Access denied'},
    ]);
    click('Create 3 pages');
    await vi.waitFor(() => expect(title.textContent).toBe('Review your pages'));
    expect(panel.textContent).toContain('3 collections set up. 2 pages created. Check the messages beside each page.');
    expect(panel.textContent).toContain('Access denied');
    expect(panel.textContent).toContain('Recent changes');
    pages[1].status = 'existing';
    click('Check again');
    await vi.waitFor(() => expect(boxes().map(box => box.checked)).toEqual([false]));
    expect(panel.textContent).toContain('Page moved');
    expect(panel.querySelector('[aria-label="Open Home"]')).toBeNull();
    expect(createSetupPages).toHaveBeenCalledOnce();
});

it('keeps the result visible if a pending preview returns after Skip pages', async () => {
    let resolve!: (pages: SetupPage[]) => void;
    vi.mocked(previewSetupPages).mockReturnValueOnce(new Promise(done => {resolve = done;}));
    const {title} = await mount();
    click('Skip pages');
    resolve(available());
    await Promise.resolve();
    expect(title.textContent).toBe('Your library is ready');
    expect(find('Add book')).toBeDefined();
    expect(boxes()).toHaveLength(0);
    expect(createSetupPages).not.toHaveBeenCalled();
});

it('replaces the result with the chooser, restoring focus and scroll on Back and dialog cancel without another write', async () => {
    const {dialog, panel, title, dispose} = await mount({paths: {movie: 'Watch', book: 'Read'}});
    const hide = vi.fn();
    vi.mocked(createSetupPages).mockImplementation(async (_, paths, active, alive, onToast) => {
        onToast?.({hide, host: {}, done: vi.fn(), fail: vi.fn()});
        return paths.map(path => ({path, status: 'created' as const}));
    });
    click('Create 3 pages');
    await vi.waitFor(() => expect(find('Add a title')).toBeDefined());
    const add = find('Add a title');
    const results = panel.querySelector<HTMLElement>('.library-setup-choices')!;
    results.scrollTop = 165;
    for (const action of ['Back', 'cancel']) {
        click('Add a title');
        expect(hide).toHaveBeenCalledOnce();
        expect(title.textContent).toBe('Add a title');
        expect(document.activeElement).toBe(title);
        expect(panel.textContent).toContain('Choose a collection. Use Add without lookup to enter details yourself.');
        expect(panel.querySelector('.library-page-toolbar, .library-page-undo, .library-page-row')).toBeNull();
        expect(panel.querySelector('.library-setup-choices')?.scrollTop).toBe(0);
        expect(panel.querySelector('.library-setup-foot')?.textContent).toBe('BackDone');
        if (action === 'Back') click(action);
        else expect(dialog.dispatchEvent(new Event('cancel', {cancelable: true}))).toBe(false);
        expect(title.textContent).toBe('Your library is ready');
        expect(results.scrollTop).toBe(165);
        expect(document.activeElement).toBe(add);
        expect(panel.textContent).toContain('To undo page creation, open Recent changes.');
        expect(panel.querySelectorAll('.library-page-row button')).toHaveLength(3);
        expect(dispose).not.toHaveBeenCalled();
    }
    expect(createSetupPages).toHaveBeenCalledOnce();
    expect(previewSetupPages).toHaveBeenCalledOnce();
    dialog.dispatchEvent(new Event('cancel', {cancelable: true}));
    expect(dispose).toHaveBeenCalledOnce();
});

it('handles Escape before host bindings only for the active chooser, leaving composition and other owners alone', async () => {
    const {dialog, title, dispose} = await mount({paths: {book: 'Read', game: 'Play'}, skipPages: true});
    const host = vi.fn();
    document.addEventListener('keydown', host, {capture: true, signal: lifetimes[0].signal});
    const escape = (target: Element, options: KeyboardEventInit = {}) =>
        target.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true, ...options}));
    const add = find('Add a title')!;
    add.click();
    expect(escape(title, {isComposing: true})).toBe(true);
    expect(escape(title, {metaKey: true})).toBe(true);
    const nested = dialog.createEl('dialog');
    nested.open = true;
    const other = nested.createEl('button');
    other.focus();
    expect(escape(other)).toBe(true);
    nested.remove();
    expect(title.textContent).toBe('Add a title');
    const choice = dialog.querySelector<HTMLButtonElement>('button.fd-row')!;
    choice.focus();
    host.mockClear();
    expect(escape(choice)).toBe(false);
    expect(host).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(add);
    expect(title.textContent).toBe('Your library is ready');
    expect(dispose).not.toHaveBeenCalled();
    expect(escape(add)).toBe(true);
    expect(host).toHaveBeenCalledOnce();
    add.click();
    expect(escape(title)).toBe(false);
    expect(document.activeElement).toBe(add);
});

it('owns one native Escape scope per chooser visit and releases it before every exit', async () => {
    const {app} = createMockApp();
    const stack: Scope[] = [];
    const pushScope = vi.fn((scope: Scope) => stack.push(scope));
    const popScope = vi.fn((scope: Scope) => expect(stack.pop()).toBe(scope));
    Object.assign(app, {keymap: {pushScope, popScope}});
    // Simulate Settings receiving the shortcut before any setup DOM handler.
    const host = vi.fn();
    const events = new AbortController();
    window.addEventListener('keydown', event => {
        if (stack.at(-1)?.handlers[0].func(event) !== false) host();
    }, {capture: true, signal: events.signal});
    try {
        const {title, dialog, add, dispose} = await mount({paths: {book: 'Read', game: 'Play'}, skipPages: true}, available(), app);
        expect(pushScope).not.toHaveBeenCalled();
        const escape = (target: HTMLElement) => target.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
        for (const exit of ['Escape', 'Back', 'cancel', 'Add', 'Done', 'abort']) {
            click('Add a title');
            expect(stack).toHaveLength(1);
            expect(stack[0].handlers).toMatchObject([{key: 'Escape', modifiers: []}]);
            if (exit === 'Escape') {
                const nested = dialog.createEl('dialog');
                nested.open = true;
                const other = nested.createEl('button');
                other.focus();
                expect(escape(other)).toBe(true);
                expect(stack).toHaveLength(1);
                nested.remove();
                title.focus();
                host.mockClear();
                expect(escape(title)).toBe(false);
                expect(host).not.toHaveBeenCalled();
                expect(document.activeElement).toBe(find('Add a title'));
            } else if (exit === 'cancel') dialog.dispatchEvent(new Event('cancel', {cancelable: true}));
            else if (exit === 'Add') {
                click('Books');
                expect(add).toHaveBeenCalledWith('book');
                expect(popScope.mock.invocationCallOrder.at(-1)!).toBeLessThan(add.mock.invocationCallOrder[0]);
            } else if (exit === 'abort') lifetimes[0].abort();
            else {
                click(exit);
                if (exit === 'Done') {
                    expect(dispose).toHaveBeenCalledOnce();
                    // The host normally tears down here. Reattach results to exercise unload independently.
                    click('Back');
                }
            }
            expect(stack).toHaveLength(0);
            expect(popScope).toHaveBeenCalledTimes(pushScope.mock.calls.length);
        }
    } finally {events.abort();}
});

it('keeps an unsuccessful page check visible after Skip pages and offers a fresh preview without writing', async () => {
    vi.mocked(previewSetupPages).mockRejectedValueOnce(Error('unavailable'));
    const {title, panel} = await mount();
    await vi.waitFor(() => expect(find('Check again')).toBeDefined());
    click('Skip pages');
    expect(title.textContent).toBe('Review your pages');
    expect(panel.textContent).toContain('1 collection set up. Couldn’t check which pages exist. No pages created in this step.');
    expect(find('Add book')).toBeDefined();
    click('Check again');
    await vi.waitFor(() => expect(boxes()).toHaveLength(2));
    click('Skip pages');
    expect(title.textContent).toBe('Your library is ready');
    expect(panel.textContent).not.toContain('Couldn’t check');
    expect(createSetupPages).not.toHaveBeenCalled();
});

it('keeps an uncertain save out of the success state and offers a check before another write', async () => {
    const {title, panel} = await mount();
    vi.mocked(createSetupPages).mockRejectedValueOnce(Error('sensitive details'));
    click('Create 2 pages');
    await vi.waitFor(() => expect(title.textContent).toBe('Review your pages'));
    expect(panel.textContent).toContain('Couldn’t verify page creation. Check your vault before trying again.');
    expect(panel.textContent).not.toContain('sensitive details');
    expect(panel.querySelector('[aria-label="Open Home"]')).toBeNull();
    expect(panel.textContent).not.toContain('Recent changes');
    click('Check again');
    await vi.waitFor(() => expect(boxes().map(box => box.checked)).toEqual([false, false]));
    expect(createSetupPages).toHaveBeenCalledOnce();
});

it('does not report zero pages created after an uncertain standalone save', async () => {
    const {panel} = await mount({guided: false});
    vi.mocked(createSetupPages).mockRejectedValueOnce(Error('save result unavailable'));
    boxes()[0].click();
    click('Create 1 page');
    await vi.waitFor(() => expect(panel.querySelector('.library-page-status')?.textContent).toBe('Couldn’t confirm page creation.'));
    expect(panel.textContent).not.toContain('0 pages created.');
    expect(find('Check again')).toBeDefined();
});
