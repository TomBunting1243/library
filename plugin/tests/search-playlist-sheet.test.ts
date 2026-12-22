import {Scope, type TFile} from 'obsidian';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom, TFile as MockFile} from './obsidian-mock';
import {openSearchPlaylist} from '../src/search-playlist-sheet';
import {prepareSearchPlaylist, type SearchPlaylistPlan, type SnapshotSource} from '../src/search-playlist-write';
import {undoToast} from '../src/undo-toast';

vi.mock('../src/search-playlist-write', () => ({prepareSearchPlaylist: vi.fn()}));
vi.mock('../src/undo-toast', () => ({undoToast: vi.fn()}));

beforeEach(() => {
    installObsidianDom();
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: {configurable: true, value(this: HTMLDialogElement) { this.open = true; }},
        close: {configurable: true, value(this: HTMLDialogElement) { this.open = false; }},
    });
});
afterEach(() => {
    document.body.replaceChildren();
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    vi.resetAllMocks();
});

const dialog = () => document.querySelector('dialog');
const input = () => document.querySelector<HTMLInputElement>('dialog input')!;
const button = (text: string) => [...document.querySelectorAll('button')].find(el => el.textContent === text)!;
const submit = () => button('Create playlist');
function edit(value: string) {
    input().value = value;
    input().dispatchEvent(new Event('input'));
}

async function setup(medium: SnapshotSource['medium'] = 'movie', size = 6, titleOnly = false, keymap?: SnapshotSource['app']['keymap']) {
    const {app} = createMockApp();
    if (keymap) Object.assign(app, {keymap});
    const files = Array.from({length: size}, (_, i) => new MockFile('Shelf/Title ' + (size - i) + '.md') as unknown as TFile);
    vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue({frontmatter: {Year: 1999}});
    const current = vi.fn(() => true);
    const source = {app, medium, files, read: () => ({selection: undefined, revision: 1}), active: () => true, current};
    const done = vi.fn(), create = vi.fn<SearchPlaylistPlan['create']>();
    const destination = (name: string) => {
        if (name === 'Taken') throw Error('Already taken.');
        return 'Shelf/Playlists/' + name + '.md';
    };
    vi.mocked(prepareSearchPlaylist).mockResolvedValue({files, memberRoot: 'Shelf', destination, create});
    const yearKey = {movie: 'Year', tv: 'First Aired', book: 'Publish Year', game: 'Release Year'}[medium];
    const expected = titleOnly ? new Map([[files[0], '---\nTitle: Reviewed title\n' + yearKey + ': 2002\n---\n']]) : undefined;
    openSearchPlaylist({...source, expected}, titleOnly ? '' : 'My list', {query: 'summer', total: 12}, done);
    await Promise.resolve();
    return {current, create, done, files};
}

it.each(['movie', 'book', 'game', 'tv'] as const)('reviews the filtered order and exact path for %s', async medium => {
    await setup(medium);
    expect(document.activeElement).toBe(input());
    expect(dialog()?.textContent).toContain('6 of 12 matches · filtered by “summer”');
    expect(dialog()?.textContent).toContain('6 ' + (medium === 'tv' ? 'TV shows' : medium + 's') + ' · Current result order');
    expect(document.querySelectorAll('[role=listitem]')).toHaveLength(5);
    expect(document.querySelector('[role=listitem]')?.textContent).toBe('1. Title 6' + (medium === 'movie' ? ' (1999)' : ''));
    button('Show all 6').click();
    expect(document.querySelectorAll('[role=listitem]')[5].textContent).toContain('6. Title 1');
    edit('Changed');
    const label = {movie: 'Movies', book: 'Books', game: 'Games', tv: 'TV shows'}[medium];
    expect(dialog()?.textContent).toContain(`Saves to Shelf/Playlists/Changed.md · ${label} from Shelf`);
    button('Cancel').click();
    expect(dialog()).toBeNull();
});

it('blocks empty scope', async () => {
    await setup('movie', 0);
    expect(submit().disabled).toBe(true);
    expect(prepareSearchPlaylist).not.toHaveBeenCalled();
});

it('refuses bad names and stale scope without losing edits', async () => {
    const {current, create} = await setup();
    for (const name of [' ', 'Taken']) {
        edit(name);
        expect(submit().disabled).toBe(true);
    }
    edit('New name');
    current.mockReturnValue(false);
    submit().click();
    expect(input().value).toBe('New name');
    expect(dialog()?.textContent).toContain('Results changed');
    expect(create).not.toHaveBeenCalled();
});

it('holds the sheet through one write, then closes before navigation with one Undo', async () => {
    const {create, done, files} = await setup();
    const undo = vi.fn(async () => {});
    create.mockImplementation(async (_, progress) => {
        progress?.(3, 6);
        return {file: files[0], undo};
    });
    done.mockImplementation(() => expect(dialog()).toBeNull());
    submit().click();
    submit().click();
    button('Cancel').click();
    dialog()!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
    expect(dialog()!.dispatchEvent(new Event('cancel', {cancelable: true}))).toBe(false);
    expect(dialog()?.textContent).toContain('Adding 3 of 6');
    await Promise.resolve();
    expect(create).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith(files[0]);
    expect(undoToast).toHaveBeenCalledTimes(1);
    expect(vi.mocked(undoToast).mock.calls[0][1]).toBe(undo);
});

it('leaves recovery instructions and blocks retry after partial writes', async () => {
    const {create} = await setup();
    create.mockRejectedValue(Object.assign(Error('Check the notes.'), {hasPartialWrites: true}));
    submit().click();
    await Promise.resolve();
    expect(document.activeElement?.textContent).toBe('Check the notes.');
    edit('Other');
    expect(submit().disabled).toBe(true);
    expect(undoToast).not.toHaveBeenCalled();
});

it('refocuses the name when an existing link prevents creation', async () => {
    const {create} = await setup();
    create.mockRejectedValue(Object.assign(Error('Choose another name.'), {nameConflict: true}));
    submit().focus();
    submit().click();
    await Promise.resolve();
    expect(input().value).toBe('My list');
    expect(document.activeElement).toBe(input());
    expect(submit().disabled).toBe(true);
    edit('Renamed');
    expect(submit().disabled).toBe(false);
});

it.each(['movie', 'book', 'game', 'tv'] as const)('reviews one verified %s title and submits through Enter', async medium => {
    const {create, files} = await setup(medium, 1, true);
    const folder = 'Shelf/Playlists';
    expect(document.activeElement).toBe(input());
    expect(dialog()?.textContent).toContain('Adds Reviewed title (2002) to this playlist.');
    const description = dialog()?.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(description)?.textContent).toContain('Adds Reviewed title (2002) to this playlist.');
    expect(dialog()?.textContent).not.toMatch(/result order|filtered by|Enter a playlist name/u);
    expect(dialog()?.textContent).toContain('Saves to ' + folder);
    expect(submit().disabled).toBe(true);
    edit('Nested/name');
    expect(dialog()?.textContent).toContain('Use a playlist name without slashes.');
    expect(submit().disabled).toBe(true);
    edit('Taken');
    expect(dialog()?.textContent).toContain('Already taken.');
    expect(submit().disabled).toBe(true);
    edit('For later');
    expect(dialog()?.textContent).toContain('Saves to ' + folder + '/For later.md');
    const undo = vi.fn(async () => {});
    create.mockResolvedValue({file: new MockFile(folder + '/For later.md') as unknown as TFile, undo});
    for (let i = 0; i < 2; i++) input().dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
    await Promise.resolve();
    expect(create).toHaveBeenCalledExactlyOnceWith('For later', undefined);
    expect(prepareSearchPlaylist).toHaveBeenCalledWith(expect.objectContaining({files, expected: expect.any(Map)}));
    expect(undoToast).toHaveBeenCalledWith('Created For later and added Reviewed title (2002).', undo, 'Undo', expect.anything());
    expect(dialog()).toBeNull();
});

it('reports a stale single title without clearing the attempted name', async () => {
    const {current, create} = await setup('movie', 1, true);
    edit('Keep draft');
    current.mockReturnValue(false);
    submit().click();
    expect(dialog()?.textContent).toContain('This title or its folder changed. Reopen Add to playlist.');
    expect(input().value).toBe('Keep draft');
    expect(create).not.toHaveBeenCalled();
});

it('cancels the child while preserving the invoking control and its draft', async () => {
    const invoker = document.body.appendChild(document.createElement('input'));
    invoker.value = 'Parent draft';
    invoker.focus();
    const parentKey = vi.fn();
    document.body.addEventListener('keydown', parentKey, {once:true});
    try {
        const {create} = await setup('movie', 1, true);
        edit('Child draft');
        dialog()?.querySelector('input')?.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(invoker);
        expect(invoker.value).toBe('Parent draft');
        expect(parentKey).not.toHaveBeenCalled();
        expect(create).not.toHaveBeenCalled();
    } finally {document.body.removeEventListener('keydown', parentKey);}
});

it('consumes native shortcuts above Quick Actions until the title dialog closes', async () => {
    const parent = new Scope();
    const parentKey = vi.fn(() => false);
    parent.register([], 'Escape', parentKey);
    parent.register([], 'Enter', parentKey);
    const scopes = [parent];
    const keymap = {
        pushScope: vi.fn((scope: Scope) => scopes.push(scope)),
        popScope: vi.fn((scope: Scope) => scopes.splice(scopes.lastIndexOf(scope), 1)),
    };
    const parentControl = document.body.appendChild(document.createElement('button'));
    parentControl.focus();
    function dispatch(key: string, repeat = false) {
        const active = scopes.at(-1)! as unknown as {handlers: {key: string; func: (event: KeyboardEvent) => boolean | undefined}[]};
        const event = new KeyboardEvent('keydown', {key, repeat, bubbles: true, cancelable: true});
        function capture(e: KeyboardEvent) {
            active.handlers.find(handler => handler.key === key)?.func(e);
        }
        document.addEventListener('keydown', capture, {capture: true, once: true});
        expect((document.activeElement ?? document.body).dispatchEvent(event)).toBe(false);
    }
    const first = await setup('movie', 1, true, keymap as SnapshotSource['app']['keymap']);
    edit('Taken');
    dispatch('Enter', true);
    expect(first.create).not.toHaveBeenCalled();
    dispatch('Escape');
    expect(parentKey).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(scopes).toEqual([parent]);
    expect(document.activeElement).toBe(parentControl);

    const {create, files} = await setup('movie', 1, true, keymap as SnapshotSource['app']['keymap']);
    edit('For later');
    let finish!: (result: {file: TFile; undo: () => Promise<void>}) => void;
    create.mockReturnValue(new Promise(resolve => {finish = resolve;}));
    dispatch('Enter');
    dispatch('Escape');
    dispatch('Enter', true);
    expect(dialog()?.open).toBe(true);
    expect(create).toHaveBeenCalledOnce();
    expect(parentKey).not.toHaveBeenCalled();
    finish({file: files[0], undo: async () => {}});
    await Promise.resolve();
    expect(dialog()).toBeNull();
    expect(scopes).toEqual([parent]);
    expect(keymap.popScope.mock.calls).toEqual(keymap.pushScope.mock.calls);
});

it('shows single-title recovery instructions and keeps retry disabled after partial writes', async () => {
    const {create} = await setup('movie', 1, true);
    create.mockRejectedValue(Object.assign(Error('Recovery needs attention.'), {hasPartialWrites: true}));
    edit('For later');
    submit().click();
    await Promise.resolve();
    expect(document.activeElement?.textContent).toBe('The playlist may have changed. Check the playlist and title note before trying again.');
    edit('Other');
    expect(submit().disabled).toBe(true);
    expect(create).toHaveBeenCalledOnce();
});
