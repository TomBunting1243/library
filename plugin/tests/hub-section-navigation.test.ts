import {expect, it, vi, beforeEach} from 'vitest';
import type {App} from 'obsidian';
import {TFile, Notice} from './obsidian-mock';
import {hubMarkdown} from '../src/hub-markdown';
import {openLibrary} from '../src/library-nav';
import {hubSectionForKey} from '../src/hub-sections';
import {jumpHubSection} from '../src/hub-section-jump';
vi.mock('../src/hub-section-jump', () => ({jumpHubSection: vi.fn(async () => {})}));
beforeEach(() => {vi.clearAllMocks(); vi.mocked(jumpHubSection).mockReset(); Notice.shown.length = 0;});
const section = hubSectionForKey('movie', 'completed')!;
function setup(open = false) {
    const file = new TFile(section.path), view = {file}, leaf = {view, openFile: vi.fn(async () => {})};
    const tv = new TFile('Library/TV/TV.md');
    const app = {vault: {read: async (target: TFile) => hubMarkdown('Index', target === tv ? 'tv' : 'movie', []), getFileByPath: vi.fn((path: string) => path === tv.path ? tv : file)}, workspace: {getLeavesOfType: () => open ? [leaf] : [], getLeaf: vi.fn(() => leaf), setActiveLeaf: vi.fn(), revealLeaf: vi.fn(async () => {})}};
    return {app, file, view, leaf, typed: app as unknown as App};
}
it.each([false, true])('opens then jumps in the selected destination leaf, already-open=%s', async open => {
    const {app, file, view, leaf, typed} = setup(open);
    await openLibrary(typed, section.path, section);
    expect(jumpHubSection).toHaveBeenCalledExactlyOnceWith(typed, file, view, section, expect.any(Function));
    if (open) {expect(app.workspace.setActiveLeaf).toHaveBeenCalledWith(leaf, {focus: true}); expect(leaf.openFile).not.toHaveBeenCalled();}
    else expect(leaf.openFile).toHaveBeenCalledExactlyOnceWith(file);
});
it('serializes the complete open-and-draw journey across section and existing hub commands', async () => {
    const {typed, app, leaf} = setup();
    let finish!: () => void;
    vi.mocked(jumpHubSection).mockImplementationOnce(() => new Promise<void>(resolve => {finish = resolve;}));
    const first = openLibrary(typed, section.path, section);
    await vi.waitFor(() => expect(jumpHubSection).toHaveBeenCalledTimes(1));
    const second = openLibrary(typed, 'Library/TV/TV.md');
    await Promise.resolve();
    expect(leaf.openFile).toHaveBeenCalledTimes(1);
    finish(); await Promise.all([first, second]);
    expect(app.vault.getFileByPath).toHaveBeenLastCalledWith('Library/TV/TV.md');
    expect(leaf.openFile).toHaveBeenCalledTimes(2);
});
it('retains the existing missing-hub notice and never starts drawing', async () => {
    const {typed, app} = setup(); app.vault.getFileByPath.mockReturnValue(null as never);
    await openLibrary(typed, section.path, section);
    expect(Notice.shown.at(-1)?.message).toBe('Couldn’t open Movies · its note is missing');
    expect(jumpHubSection).not.toHaveBeenCalled();
});
it('does not open a queued destination after its owner has unloaded', async () => {
    const {typed, app} = setup();
    await openLibrary(typed, section.path, section, () => false);
    expect(app.vault.getFileByPath).not.toHaveBeenCalled();
    expect(jumpHubSection).not.toHaveBeenCalled();
});
it('newer input during native opening cancels the lazy jump before its first heading restore', async () => {
    const {typed, app, leaf} = setup(); Object.assign(app.workspace, {containerEl: document.body});
    let finish!: () => void;
    leaf.openFile.mockImplementationOnce(() => new Promise<void>(resolve => {finish = resolve;}));
    const pending = openLibrary(typed, section.path, section);
    await vi.waitFor(() => expect(leaf.openFile).toHaveBeenCalledTimes(1));
    document.dispatchEvent(new MouseEvent('click'));
    finish(); await pending;
    expect(jumpHubSection).not.toHaveBeenCalled();
});

const inputs = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'click'];
function popoutSetup(open = true) {
    const state = setup(open), destination = document.implementation.createHTMLDocument('Destination');
    const containerEl = destination.createElement('div'); destination.body.append(containerEl);
    Object.assign(state.app.workspace, {containerEl: document.body});
    Object.assign(state.leaf, {containerEl}); Object.assign(state.view, {containerEl});
    const add = vi.spyOn(destination, 'addEventListener'), remove = vi.spyOn(destination, 'removeEventListener');
    const mainRemove = vi.spyOn(document, 'removeEventListener');
    return {...state, destination, add, remove, mainRemove};
}
function expectInputCleanup(add: {mock: {calls: unknown[][]}}, remove: {mock: {calls: unknown[][]}}) {
    const attached = add.mock.calls.filter(([name]) => inputs.includes(name as string));
    expect(attached.map(([name]) => name)).toEqual(inputs);
    for (const [name, listener] of attached) expect(remove.mock.calls.some(([event, fn, options]) => event === name && fn === listener && (options as AddEventListenerOptions)?.capture === true)).toBe(true);
}
it.each([true, false])('popout Favorites input during deferred native reveal/open cancels the old destination, open=%s', async open => {
    const {typed, app, leaf, destination, add, remove, mainRemove} = popoutSetup(open);
    let finish!: () => void;
    const native = open ? app.workspace.revealLeaf : leaf.openFile;
    native.mockImplementationOnce(() => new Promise<void>(resolve => {finish = resolve;}));
    const pending = openLibrary(typed, section.path, section);
    await vi.waitFor(() => expect(native).toHaveBeenCalledTimes(1));
    const favorites = destination.createElement('button'), navigate = vi.fn(); destination.body.append(favorites);
    favorites.addEventListener('click', navigate); favorites.click();
    expect(navigate).toHaveBeenCalledOnce();
    finish(); await pending;
    expect(jumpHubSection).not.toHaveBeenCalled();
    expectInputCleanup(add, remove);
    for (const name of inputs) expect(mainRemove.mock.calls.some(([event]) => event === name)).toBe(true);
});
it('retains popout cancellation across a deferred lazy import and removes both documents listeners', async () => {
    const {typed, destination, add, remove, mainRemove} = popoutSetup();
    let finish!: () => void, importing!: () => void;
    const started = new Promise<void>(resolve => {importing = resolve;}), gate = new Promise<void>(resolve => {finish = resolve;});
    const jump = vi.fn(async () => {});
    vi.resetModules();
    vi.doMock('../src/hub-section-jump', async () => {importing(); await gate; return {jumpHubSection: jump};});
    try {
        const {openLibrary: navigate} = await import('../src/library-nav');
        const pending = navigate(typed, section.path, section);
        await started;
        const favorites = destination.createElement('button'), newerHeading = vi.fn(); destination.body.append(favorites);
        favorites.addEventListener('click', newerHeading); favorites.click();
        finish(); await pending;
        expect(newerHeading).toHaveBeenCalledOnce(); expect(jump).not.toHaveBeenCalled();
        expectInputCleanup(add, remove);
        for (const name of inputs) expect(mainRemove.mock.calls.some(([event]) => event === name)).toBe(true);
    } finally {finish(); vi.doMock('../src/hub-section-jump', () => ({jumpHubSection})); vi.resetModules();}
});
it('cleans popout listeners after a rejected native reveal', async () => {
    const {typed, app, add, remove} = popoutSetup();
    app.workspace.revealLeaf.mockRejectedValueOnce(new Error('native reveal failed'));
    await expect(openLibrary(typed, section.path, section)).rejects.toThrow('native reveal failed');
    expectInputCleanup(add, remove);
    expect(jumpHubSection).not.toHaveBeenCalled();
});
function nativeHeadingState(state: ReturnType<typeof popoutSetup>) {
    const mode = vi.fn((): 'source' | 'preview' => 'preview'), restore = vi.fn(), fallback = vi.fn(async () => {});
    const container = state.destination.createElement('div'); container.innerHTML = '<h2>Watched</h2>'; state.destination.body.append(container);
    const focus = vi.spyOn(container.querySelector('h2')!, 'focus');
    Object.assign(state.view, {getMode: mode, setEphemeralState: restore, getViewData: () => '## Watched\nText\n' + hubMarkdown('Movies', 'movie', [])});
    Object.assign(state.app.workspace, {getActiveViewOfType: () => state.view, openLinkText: fallback});
    Object.assign(state.app, {metadataCache: {getFileCache: () => ({headings: [{heading: 'Watched', level: 2, position: {start: {line: 0}}}]})}});
    return {mode, restore, fallback, focus};
}
it('a popout mode toggle during deferred reveal prevents the initial restore, fallback or notice', async () => {
    const state = popoutSetup(), {mode, restore, fallback, focus} = nativeHeadingState(state);
    const actual = await vi.importActual<typeof import('../src/hub-section-jump')>('../src/hub-section-jump');
    vi.mocked(jumpHubSection).mockImplementationOnce(actual.jumpHubSection);
    let finish!: () => void;
    state.app.workspace.revealLeaf.mockImplementationOnce(() => new Promise<void>(resolve => {finish = resolve;}));
    const pending = openLibrary(state.typed, section.path, section);
    await vi.waitFor(() => expect(state.app.workspace.revealLeaf).toHaveBeenCalledOnce());
    mode.mockReturnValue('source'); finish(); await pending;
    expect(restore).not.toHaveBeenCalled(); expect(fallback).not.toHaveBeenCalled(); expect(focus).not.toHaveBeenCalled();
    expect(Notice.shown).toHaveLength(0); expectInputCleanup(state.add, state.remove);
});
it('a popout mode toggle during deferred import prevents the initial restore, fallback or notice', async () => {
    const state = popoutSetup(), {mode, restore, fallback, focus} = nativeHeadingState(state);
    const actual = await vi.importActual<typeof import('../src/hub-section-jump')>('../src/hub-section-jump');
    let finish!: () => void, importing!: () => void;
    const started = new Promise<void>(resolve => {importing = resolve;}), gate = new Promise<void>(resolve => {finish = resolve;});
    vi.resetModules();
    vi.doMock('../src/hub-section-jump', async () => {importing(); await gate; return actual;});
    try {
        const {openLibrary: navigate} = await import('../src/library-nav');
        const pending = navigate(state.typed, section.path, section);
        await started; mode.mockReturnValue('source'); finish(); await pending;
        expect(restore).not.toHaveBeenCalled(); expect(fallback).not.toHaveBeenCalled(); expect(focus).not.toHaveBeenCalled();
        expect(Notice.shown).toHaveLength(0); expectInputCleanup(state.add, state.remove);
    } finally {finish(); vi.doMock('../src/hub-section-jump', () => ({jumpHubSection})); vi.resetModules();}
});
it('removes every popout input listener on successful completion without cancelling the owner', async () => {
    const {typed, add, remove} = popoutSetup();
    await openLibrary(typed, section.path, section);
    expect(jumpHubSection).toHaveBeenCalledOnce();
    const owns = vi.mocked(jumpHubSection).mock.calls[0][4]!;
    expect(owns()).toBe(true);
    expectInputCleanup(add, remove);
});

it('prefers the active duplicate of the same file and keeps its mode', async () => {
    const {app, file, typed, leaf} = setup(true);
    const other = {...leaf, view: {file}};
    Object.assign(app.workspace, {getLeavesOfType: () => [other, leaf], getActiveViewOfType: () => leaf.view});
    await openLibrary(typed, section.path, section);
    expect(app.workspace.setActiveLeaf.mock.calls[0][0]).toBe(leaf);
});
