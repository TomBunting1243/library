import {afterEach, expect, it, vi} from 'vitest';
import type {Component as ObsidianComponent, TFile as ObsidianFile} from 'obsidian';
import {parse as parseYaml} from 'yaml';
import {mountDashboardView, type DashboardDeps} from '../src/dashboard-views';
import {createTvAddHost} from '../src/tv-add-host';
import {lensFilters, lensToBase} from '../src/dashboard-media';
import {LibraryEditorSuggest} from '../src/editor-suggest';
import {LibraryIndex, type Frontmatter} from '../src/lens-index';
import type {MediaFolderRevision} from '../src/media-folders';
import {bindMediaReadScopes} from '../src/movie-read-scope';
import {Component, createMockApp, installObsidianDom, TFile, TFolder} from './obsidian-mock';

installObsidianDom();
Object.defineProperty(HTMLElement.prototype, 'appendText', {configurable: true, value(this: HTMLElement, text: string) { this.append(text); }});
const cleanup: Array<() => void> = [];
const hostFile = (file: TFile): ObsidianFile => file as unknown as ObsidianFile;
afterEach(() => {
    cleanup.splice(0).reverse().forEach(dispose => dispose());
    document.body.replaceChildren();
});

async function setup() {
    const h = createMockApp();
    const fm = new Map<ObsidianFile, Frontmatter>();
    const folder = (path: string) => {
        const created = new TFolder(path);
        h.files.set(path, created);
        return created;
    };
    const note = (path: string, frontmatter: Frontmatter) => {
        const file = h.addFile(path, '# Personal notes\n');
        fm.set(hostFile(file), frontmatter);
        file.parent?.children.push(file);
        return file;
    };
    const getFolderByPath = vi.fn((path: string) => {
        const found = h.files.get(path);
        return found instanceof TFolder ? found : null;
    });
    Object.assign(h.raw.vault, {configDir: 'fixture-config', getFolderByPath});
    Object.assign(h.raw.metadataCache, {on: h.raw.vault.on, offref: h.raw.vault.offref,
        getFileCache: (file: ObsidianFile) => ({frontmatter: fm.get(file) ?? {}})});
    const paths = {tv: 'Media/Shows', book: 'Shelves/Books', game: 'Play/Games'};
    for (const path of [...Object.values(paths), 'Library/TV', 'Library/Books', 'Library/Video Games',
        `${paths.tv}/An Orbit`, `${paths.tv}/An Orbit/Season 1`, `${paths.tv}/Playlists`, `${paths.book}/Essays`,
        `${paths.book} Archive`, `${paths.game}/Archive`, 'Library/Podcast']) folder(path);

    const tv = note(`${paths.tv}/An Orbit/An Orbit.md`, {Type: 'tv', Series: true});
    const season = note(`${paths.tv}/An Orbit/Season 1/An Orbit (Season 1).md`, {Season: 1, Series: true, Show: 'An Orbit', Episodes: 6});
    note(`${paths.tv}/An Orbit/Season 1/Episode.md`, {Episode: 1, Series: true});
    note(`${paths.tv}/An Orbit/Season 1/Imported.md`, {Type: 'tv', Code: ' S01E02 ', Series: true});
    note(`${paths.tv}/Playlists/Old Shows.md`, {Series: true});
    note(`${paths.tv}/Wrong Role.md`, {Type: 'book', Series: true});
    const book = note(`${paths.book}/Essays/An Orbit.md`, {Type: 'Book', Status: 'Reading', 'Date Added': '2026-12-01'});
    note(`${paths.book}/Wrong Role.md`, {Type: 'game'});
    note(`${paths.book} Archive/An Orbit.md`, {Type: 'book'});
    const game = note(`${paths.game}/An Orbit.md`, {Type: 'game', status: 'Queue'});
    note(`${paths.game}/Wrong Role.md`, {Type: 'book', Status: 'Queue'});
    note(`${paths.game}/Unclassified.md`, {Status: 'Queue'});
    note(`${paths.game}/Archive/An Orbit.md`, {Type: 'game', Status: 'Queue'});
    const legacy = {
        tv: note('Library/TV/An Orbit.md', {Series: true}),
        book: note('Library/Books/An Orbit.md', {Type: 'book'}),
        game: note('Library/Video Games/An Orbit.md', {Type: 'game', Status: 'Queue'}),
    };

    const index = new LibraryIndex(h.app);
    cleanup.push(() => index.dispose());
    let revision: MediaFolderRevision = {selection: {version: 1, paths}, revision: 1};
    let refresh = () => {};
    cleanup.push(bindMediaReadScopes({app: h.app, index, readMediaFolderRevision: () => revision,
        watchMediaFolderRevision(listener) { refresh = listener; return () => { refresh = () => {}; }; }}));
    await index.ready;
    const suggest = new LibraryEditorSuggest(h.app, index);
    cleanup.push(() => suggest.dispose());
    const quickSheet = vi.fn();
    const deps: DashboardDeps = {app: h.app, index, quickSheet,
        api: {commands: {run: vi.fn()}, pages: {kindOf: file => String(fm.get(file)?.Type ?? ''), sourceOf: file => file, isPreview: () => false},
            props: {frontmatter: file => file ? fm.get(file) ?? {} : {}}, images: {display: () => ''}}};
    async function mount(view: string, input: object) {
        const root = document.body.createDiv();
        Object.defineProperty(root, 'checkVisibility', {value: () => true});
        const component = new Component();
        component.load();
        cleanup.push(() => component.unload());
        await mountDashboardView(root, hostFile(note('Dashboard.md', {})), view, input, component as unknown as ObsidianComponent, deps);
        return root;
    }
    return {h, index, suggest, paths, tv, season, book, game, legacy, folder, note, getFolderByPath, mount, quickSheet,
        change(selection: MediaFolderRevision['selection']) { revision = {selection, revision: revision.revision + 1}; refresh(); }};
}

it('discovers only eligible TV, Book and Game notes under the configured roots', async () => {
    const f = await setup();
    for (const kind of ['tv', 'book', 'game'] as const) {
        expect(f.index.rows(kind).map(row => row.file.path)).toEqual([f[kind].path]);
        expect(f.suggest.searchAll(`kind:${kind}`).map(result => result.row.file)).toEqual([f[kind]]);
    }
    expect(f.suggest.searchAll('An Orbit').map(result => result.row.file.path).sort()).toEqual([f.tv.path, f.book.path, f.game.path].sort());
    await f.index.whenSearchReady();
    expect(f.index.readwise().map(row => row.file)).toEqual([f.book]);
    expect(f.h.writes).toEqual([]);
});

it('clears a warm result, reprojects remaining selections and refuses a replaced file', async () => {
    const f = await setup();
    const previous = f.suggest.searchAll('kind:game')[0];
    const observe = vi.fn();
    cleanup.push(f.suggest.watchLibraryScope(observe));
    f.change({version: 1, paths: {book: f.paths.book, tv: f.paths.tv}});
    expect(f.suggest.canChooseSearchResult(previous)).toBe(false);
    expect(f.suggest.searchAll('kind:game')).toEqual([]);
    expect(f.suggest.searchAll('An Orbit').map(result => result.row.file.path).sort()).toEqual([f.book.path, f.tv.path].sort());
    await vi.waitFor(() => expect(observe).toHaveBeenCalledWith(false));

    f.change(undefined);
    expect(f.index.rows('game').map(row => row.file)).toEqual([f.legacy.game]);
    expect(f.index.rows('book').map(row => row.file)).toEqual([f.legacy.book]);
    expect(f.index.rows('tv').map(row => row.file)).toEqual([f.legacy.tv]);
    await f.index.whenSearchReady();
    expect(f.index.readwise().map(row => row.file)).toEqual([f.legacy.book]);
    const oldBook = f.suggest.searchAll('kind:book')[0];
    const replacement = f.note(f.legacy.book.path, {Type: 'book'});
    expect(f.suggest.canChooseSearchResult(oldBook)).toBe(false);
    f.h.emit('changed', replacement);
    await vi.waitFor(() => expect(f.suggest.searchAll('kind:book')[0]?.row.file).toBe(replacement));
});

it('refreshes mounted Home, hubs and saved lenses as the selected folder changes', async () => {
    const f = await setup();
    const home = await f.mount('library-home', {});
    const hub = await f.mount('media-hub', {medium: 'book'});
    const lens = await f.mount('media-lens', {medium: 'book', layout: 'list'});
    const homeCount = () => home.querySelector('.fp-identity')?.textContent;
    const lensPaths = () => Array.from(lens.querySelectorAll('.media-lens-item'), row => row.getAttribute('data-href'));
    expect(homeCount()).toBe('3 titles');
    expect(lensPaths()).toEqual([f.book.path]);
    const stale = lens.querySelector<HTMLAnchorElement>('.media-lens-item')!;
    const staleHome = home.querySelector<HTMLAnchorElement>(`[data-href="${f.book.path}"]`)!;
    const staleHub = hub.querySelector<HTMLAnchorElement>(`[data-href="${f.book.path}"]`)!;
    const more = staleHub.querySelector<HTMLButtonElement>('button')!;
    f.change({version: 1, paths: {tv: f.paths.tv}});
    stale.click();
    staleHome.click();
    staleHub.click();
    more.click();
    expect(f.quickSheet).not.toHaveBeenCalled();
    expect(f.h.opened).toEqual([]);
    await vi.waitFor(() => {
        expect(homeCount()).toBe('1 title');
        expect(hub.querySelector('.library-hub-empty')?.textContent).toContain('No books yet');
        expect(lensPaths()).toEqual([]);
    });
    expect(f.h.writes).toEqual([]);
});

it('reprojects a replaced Game folder and rejects a tracking root before lookup', async () => {
    const f = await setup();
    const old = f.suggest.searchAll('kind:game')[0];
    f.h.files.delete(f.paths.game);
    f.h.emit('delete', f.game.parent);
    expect(f.index.rows('game')).toEqual([]);
    const replacement = f.folder(f.paths.game);
    const game = f.note(f.game.path, {Type: 'game', Status: 'Queue'});
    f.h.emit('create', replacement);
    expect(f.index.rows('game').map(row => row.file)).toEqual([game]);
    expect(f.suggest.canChooseSearchResult(old)).toBe(false);
    f.getFolderByPath.mockClear();
    f.change({version: 1, paths: {game: 'Library/Podcast'}});
    expect(f.index.rows('game')).toEqual([]);
    expect(f.getFolderByPath).not.toHaveBeenCalledWith('Library/Podcast');
});

it('keeps season progress inside its show folder, even for a show at the selected root', async () => {
    const f = await setup();
    const direct = f.note(`${f.paths.tv}/Direct Show.md`, {Type: 'tv', Series: true});
    const nested = f.h.files.get(`${f.paths.tv}/An Orbit`) as TFolder;
    const parent = f.h.files.get(`${f.paths.tv}/An Orbit/Season 1`) as TFolder;
    direct.parent?.children.push(nested);
    nested.children.push(parent);
    Object.assign(parent, {parent: nested});
    // A bare wikilink can resolve to the same title in another root. The selected hierarchy owns this season.
    Object.assign(f.h.raw.metadataCache, {getFirstLinkpathDest: () => f.legacy.tv});
    expect((await f.index.showProgress(hostFile(f.tv))).seasons.map(item => item.season)).toEqual([f.season]);
    expect((await f.index.showProgress(hostFile(direct))).seasons).toEqual([]);
});

it('serializes selected folders and role filters into new native Bases', async () => {
    const f = await setup();
    for (const medium of ['tv', 'book', 'game'] as const) {
        const folder = f.index.scopedFolderPath(medium);
        const emitted = lensToBase(medium, {tokens: [], text: ''}, {folder, layout: 'table'}).text;
        const native = parseYaml(emitted.slice('```base\n'.length, -'\n```'.length));
        expect(native.filters.and).toContain(medium === 'game' ? `file.folder == "${folder}"` : `file.path.startsWith("${folder}/")`);
        expect(emitted).not.toContain('Library/');
        expect(emitted).toContain(medium === 'tv' ? 'playlists/' : 'note.Type');
        if (medium === 'game') expect(emitted).toContain('note.status');
    }
    expect(lensToBase('book', {tokens: [], text: ''}, {folder: null}).text).toContain('file.path == ""');
});

it('uses the same TV eligibility in Search and Add for typed series, Playlists and aliased non-TV types', async () => {
    const f = await setup();
    const folder = f.paths.tv;
    f.folder(folder + '/pLaYlIsTs');
    const typed = f.note(folder + '/Typed Series.md', {type: 'tv'});
    const collection = f.note(folder + '/pLaYlIsTs/Collection.md', {Series: true});
    const book = f.note(folder + '/Reading.md', {type: 'book', Series: true});
    for (const file of [typed, collection, book]) f.h.emit('create', file);
    const picker = createTvAddHost(f.h.app, f.h.app, () => ({selection: {version: 1, paths: {tv: folder}}, revision: 1}), () => true);
    const search = () => f.suggest.searchAll('kind:tv').map(result => result.row.file.path).sort();
    const expected = [f.tv.path, typed.path].sort();
    await vi.waitFor(() => expect(search()).toEqual(expected));
    expect(picker.rows().map(row => row.file.path).sort()).toEqual(expected);
    const filters = JSON.stringify(lensFilters('tv', {text: '', tokens: []}, undefined, folder).filters);
    expect(filters).toContain('file.path.lower().startsWith');
    expect(filters).toContain('TV/Series');
});
