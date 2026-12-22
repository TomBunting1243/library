import {expect, it, vi} from 'vitest';
import {installObsidianDom, TFile, TFolder} from './obsidian-mock';
import {SavedViews} from '../src/saved-views';
import type LibraryPlugin from '../src/main';

const openPlaylist = vi.hoisted(() => vi.fn<typeof import('../src/search-playlist-sheet').openSearchPlaylist>());
vi.mock('../src/search-playlist-sheet', () => ({openSearchPlaylist: openPlaylist}));
vi.mock('../src/mobile-sheet', () => ({
    MobileModal: class {
        modalEl = document.body.createDiv('modal');
        contentEl = this.modalEl.createDiv('modal-content');
        constructor(public app: unknown) {}
        setTitle() {}
    },
}));
vi.mock('../src/saved-lenses', () => ({
    LENS_STORE: 'synthetic.json',
    savedStore: (app: {store: unknown}) => app.store,
}));

it('snapshots the filtered saved search past the first page, once per title, and refuses reordered results', async () => {
    installObsidianDom();
    const queries = [{name:'Shelf', lens:'author:Rivera', at:'1'}];
    const parent = new TFolder('Library/Books');
    const rows = Array.from({length:48}, (_, i) => {
        const file = new TFile(parent.path + '/' + i + '.md');
        file.parent = parent;
        return {file, title: i >= 3 ? 'Match ' + i : 'Other', frontmatter:{Type:'book', Author:['Rivera']}};
    });
    const files = new Map(rows.map(row => [row.file.path, row.file]));
    const missing = new Set<TFile>();
    rows.push(rows[4]);
    const subscribe = () => () => undefined;
    const events = {on: () => ({}), offref: () => undefined};
    let pending: unknown;
    const plugin = {
        app: {
            vault:{...events,configDir:'.obsidian',getFolderByPath:() => parent,getFileByPath:(path:string) => files.get(path),getMarkdownFiles: () => []},
            metadataCache:{...events,getFileCache:(file:TFile) => missing.has(file) ? null : {frontmatter:rows.find(row=>row.file===file)?.frontmatter}},
            store:{available:true, ready:async () => undefined, subscribe,
                for:(key:string) => ({list:() => key === 'book-add:local' ? queries : []})},
        },
        playlistActivity:() => () => true,
        readMediaFolderRevision:() => ({revision:1}), watchMediaFolderRevision:subscribe,
        index:{rows:() => rows, watchRowList:() => () => false, on:subscribe,isReady:true,scopedFolderPath:() => undefined,isMediaPending:(_medium:string, verified?:unknown) => !!pending && verified !== pending},
    } as unknown as LibraryPlugin;
    const sheet = new SavedViews(plugin, () => true, () => undefined);
    const root = sheet.modalEl;
    try {
        sheet.onOpen();
        await vi.waitFor(() => expect(root.querySelector('.saved-query')).toBeTruthy());
        root.querySelector<HTMLButtonElement>('.saved-query')!.click();
        await vi.waitFor(() => expect(root.querySelectorAll('.saved-title')).toHaveLength(40));
        const input = root.querySelector<HTMLInputElement>('.saved-filter')!;
        input.value = 'Match';
        input.dispatchEvent(new Event('input'));
        const button = [...root.querySelectorAll('button')].find(item => item.textContent?.includes('Create playlist…'))!;
        button.click();
        await vi.waitFor(() => expect(openPlaylist).toHaveBeenCalledOnce());
        const [source, name, filter] = openPlaylist.mock.calls[0];
        expect(name).toBe('Shelf');
        expect(filter).toEqual({query:'Match', total:48});
        expect(source.files).toEqual(rows.slice(3, 48).map(row => row.file));
        expect(input.value).toBe('Match');
        expect(source.current()).toBe(true);
        const created = {path:'Library/Books/Playlists/Harbor stories.md'} as import('obsidian').TFile;
        pending = created;
        expect(source.current()).toBe(false);
        expect(source.failureReason?.()).toMatch(/indexing/u);
        expect(source.current(false, created)).toBe(true);
        expect(source.current(true, created)).toBe(true);
        const verified = new Set([source.files[0]]);
        missing.add(rows[3].file);
        expect(source.current(true, created)).toBe(false);
        expect(source.current(true, created, verified)).toBe(true);
        missing.add(rows[4].file);
        expect(source.current(true, created, verified)).toBe(false);
        missing.delete(rows[4].file);
        files.set(rows[3].file.path, new TFile(rows[3].file.path));
        expect(source.current(true, created, verified)).toBe(false);
        files.set(rows[3].file.path, rows[3].file);
        rows[3].frontmatter.Author = ['Other'];
        expect(source.current(true, created, verified)).toBe(false);
        rows[3].frontmatter.Author = ['Rivera'];
        missing.clear();
        pending = {...created};
        expect(source.current(true, created)).toBe(false);
        pending = undefined;
        input.value = 'Other';
        expect(source.current(true, created)).toBe(false);
        expect(source.failureReason?.()).toMatch(/title filter/u);
        input.value = 'Match';
        rows.reverse();
        expect(source.current(true, created)).toBe(false);
        expect(source.failureReason?.()).toMatch(/order/u);
        expect(source.current()).toBe(false);
    } finally {sheet.onClose(); root.remove();}
});

async function savedLists(notes: Record<string, Record<string, unknown>>, paths?: Record<string, string>) {
    installObsidianDom();
    const folders = new Map<string, TFolder>();
    const folder = (path: string) => {
        if (!folders.has(path)) folders.set(path, new TFolder(path));
        return folders.get(path)!;
    };
    const files = Object.keys(notes).map(path => {
        const file = new TFile(path);
        file.parent = folder(path.slice(0, path.lastIndexOf('/')));
        return file;
    });
    const openFile = vi.fn();
    const subscribe = () => () => undefined;
    const events = {on: () => ({}), offref: () => undefined};
    const plugin = {
        app: {
            vault: {...events, configDir: '.obsidian', getFolderByPath: folder, getMarkdownFiles: () => files,
                getFileByPath: (path: string) => files.find(file => file.path === path)},
            metadataCache: {...events, getFileCache: (file: TFile) => ({frontmatter: notes[file.path]})},
            store: {available: true, ready: async () => undefined, subscribe, for: () => ({list: () => []})},
            workspace: {getLeaf: () => ({openFile})},
        },
        readMediaFolderRevision: () => ({revision: 1, selection: paths && {version: 1, paths}}),
        watchMediaFolderRevision: subscribe, index: {on: subscribe},
    } as unknown as LibraryPlugin;
    const sheet = new SavedViews(plugin, () => true, () => undefined);
    const root = sheet.modalEl;
    sheet.onOpen();
    await vi.waitFor(() => expect(root.querySelector('.saved-playlist')).toBeTruthy());
    return {root, openFile, files, details: () => [...root.querySelectorAll('.saved-playlist .history-path')].map(row => row.textContent).sort(),
        dispose: () => {sheet.onClose(); root.remove();}};
}

it('discovers nested work playlists only in supported standard directories and rechecks stale rows', async () => {
    const work = {Type: 'Playlist'};
    const paths = ['Library/Movies/Playlists/Season/Part/A.md', 'Library/Books/Playlists/B/C.md',
        'Library/Video Games/Playlists/D/E.md', 'Library/TV/Playlists/Legacy.md'];
    const prefix = 'Library/Movies/Playlists/';
    const view = await savedLists({
        ...Object.fromEntries(paths.map(path => [path, work])),
        'Library/TV/Playlists/Season/Invalid.md': work,
        'Library/TV/Collections/Invalid.md': work,
        'Library/Movies/Other/Playlists/Invalid.md': work,
        'Library/Movies/Playlists extra/Playlists/Invalid.md': work,
        'Library/Podcast/Archive/Playlists/Invalid.md': work,
        [prefix + 'Academy Awards/Invalid.md']: work,
        [prefix + 'Year/RESUME_SESSION.md']: work,
        [prefix + '.hidden/Invalid.md']: work,
        [prefix + 'Year/Manual.md']: {Type: 'Collection'},
        [prefix + 'Year/Preview.md']: {...work, jack_preview_of: 'Other'},
        [prefix + 'Year/Annual.md']: {...work, 'Playlist Kind': 'Annual'},
        [prefix + 'Year/Editorial.md']: {...work, 'Playlist Kind': 'Editorial Source'},
        [prefix + 'Year/Conflict.md']: {...work, 'Media Type': 'TV'},
        [prefix + 'Year/Wrong.md']: {...work, 'Playlist Source Folder': 'Other'},
    });
    try {
        expect(view.details()).toEqual(paths.map(path => 'Playlist · ' + path).sort());
        view.files[0].stat.mtime++;
        [...view.root.querySelectorAll<HTMLButtonElement>('.saved-playlist')].find(row => row.textContent?.includes(paths[0]))!.click();
        await vi.waitFor(() => expect(view.root.textContent).toContain('The collection changed'));
        expect(view.openFile).not.toHaveBeenCalled();
    } finally {view.dispose();}
});

it('keeps direct custom and fixed lists without extending nested discovery to either after relocation', async () => {
    const work = {Type: 'Playlist'};
    const paths = ['Cinema/Playlists/A.md', 'Shows/Playlists/B.md', 'Library/Books/Playlists/C.md', 'Library/Video Games/Playlists/D.md'];
    const view = await savedLists(Object.fromEntries(paths.flatMap(path => [[path, work], [path.replace(/\/([^/]+)$/u, '/Season/$1'), work]])),
        {movie: 'Cinema', tv: 'Shows', book: 'Shelf', game: 'Games'});
    try {
        expect(view.details()).toEqual(paths.map(path => 'Playlist · ' + path).sort());
    } finally {view.dispose();}
});

it('distinguishes legacy TV lists from Plex playlists and refuses a role change before opening', async () => {
    const sync = 'Library/TV/Playlists/Sync.md', legacy = 'Library/TV/Playlists/Legacy.md';
    const fields = {Type: 'Playlist', 'Media Type': 'TV', plex_sync_kind: 'Collection'};
    const view = await savedLists({[sync]: fields, [legacy]: {Type: 'Collection', 'Media Type': 'TV'}});
    try {
        expect(view.root.querySelector('h3')?.textContent).toBe('Playlists');
        expect(view.details()).toEqual(['Playlist · ' + legacy + ' · No playlist controls', 'Playlist · ' + sync]);
        fields.Type = 'Collection';
        [...view.root.querySelectorAll<HTMLButtonElement>('.saved-playlist')].find(row => row.textContent?.includes(sync))!.click();
        await vi.waitFor(() => expect(view.root.textContent).toContain('The collection changed'));
        expect(view.openFile).not.toHaveBeenCalled();
        expect(view.details()).toContain('Playlist · ' + sync + ' · No playlist controls');
    } finally {view.dispose();}
});
