import {afterEach, describe, expect, it, vi} from 'vitest';
import {LibraryEditorSuggest} from '../src/editor-suggest';
import {LibraryIndex, type Frontmatter} from '../src/lens-index';
import {LibrarySearchModal} from '../src/library-search';
import LibraryPlugin from '../src/main';
import {bindMovieReadScope} from '../src/movie-read-scope';
import * as chunks from '../src/module-loader';
import {idleSuggestions} from '../src/search-idle';
import {normalizeSettings} from '../src/settings-model';
import {createMockApp, installObsidianDom, TFile, TFolder} from './obsidian-mock';

vi.mock('../src/mobile-sheet', async importOriginal => ({
    ...await importOriginal<typeof import('../src/mobile-sheet')>(),
    MobileSuggestModal: class {
        modalEl = document.createElement('div');
        inputEl = document.createElement('input');
        emptyStateText = '';
        scope = {register: vi.fn()};
        constructor(public app: LibraryPlugin['app']) {}
        setPlaceholder() {}
        setInstructions() {}
        onOpen() {}
    },
}));

const cinema = 'Archive/Cinema';
const explicit = (movie: string | undefined) => ({mediaFolders: {version: 1, paths: movie ? {movie} : {}}});
const cleanup: Array<() => void> = [];

installObsidianDom();
afterEach(() => {
    cleanup.splice(0).reverse().forEach(dispose => dispose());
    document.body.replaceChildren();
});

async function setup(saved: object | null = null, optIn = true, legacyExtras = false) {
    const h = createMockApp();
    const metadata = new Map<TFile, Frontmatter>();
    const folder = (path: string) => {
        const next = new TFolder(path);
        h.files.set(path, next);
        return next;
    };
    const add = (parent: TFolder, title: string, frontmatter: Frontmatter) => {
        const file = h.addFile(parent.path + '/' + title + '.md', '');
        metadata.set(file, {Title: title, ...frontmatter});
        parent.children.push(file);
        return file;
    };
    const legacyFolder = folder('Library/Movies');
    const legacy = add(legacyFolder, 'Legacy Film', {Type: 'movie'});
    const imdbOnly = legacyExtras ? add(legacyFolder, 'IMDb Film', {'IMDB ID': ' TT1234567 '}) : undefined;
    if (legacyExtras) {
        add(legacyFolder, 'Not A Film', {Type: 'book', tmdb_id: 802});
        add(folder('Library/Movies/Archive'), 'Nested Film', {Type: 'movie'});
    }
    const selectedFolder = folder(cinema);
    const selected = add(selectedFolder, 'Selected Film', {Type: 'movie'});
    const tv = add(folder('Library/TV'), 'Other Show', {Series: true, Status: 'Watching'});
    const book = add(folder('Library/Books'), 'Other Book', {Type: 'book'});
    const game = add(folder('Library/Video Games'), 'Other Game', {Type: 'game', Status: 'Queue'});
    const recent = [legacy.path, selected.path, book.path, game.path];
    const getFolderByPath = vi.fn((path: string) => {
        const node = h.files.get(path);
        return node instanceof TFolder ? node : null;
    });
    const loadData = vi.fn<() => Promise<unknown>>(async () => saved);
    const exists = vi.fn(async () => saved !== null);
    const read = vi.fn(async () => JSON.stringify(saved));
    const process = vi.fn();
    const saveData = vi.fn();
    Object.assign(h.raw.vault, {configDir: 'fixture-config', getFolderByPath, adapter: {exists, process, read}});
    Object.assign(h.raw.metadataCache, {
        on: h.raw.vault.on,
        offref: h.raw.vault.offref,
        getFileCache: (file: TFile) => ({frontmatter: metadata.get(file) ?? {}}),
    });
    Object.assign(h.app, {loadLocalStorage: () => recent});
    const plugin = new LibraryPlugin(h.app, {
        id: 'jack-library', name: 'Library', author: 'Fixture', description: 'Fixture', version: '0.0.0', minAppVersion: '1.11.4',
    });
    plugin.settings = normalizeSettings(saved);
    const index = plugin.index = new LibraryIndex(h.app, {readerSnapshot: () => null});
    cleanup.push(() => index.dispose());
    Object.assign(plugin, {loadData, saveData, runtimeReady: true, readyPromise: Promise.resolve(true)});
    if (optIn) cleanup.push(bindMovieReadScope(plugin));
    await index.ready;

    vi.spyOn(chunks, 'loadChunk').mockResolvedValue({idleSuggestions});
    const suggest = new LibraryEditorSuggest(h.app, index);
    cleanup.push(() => suggest.dispose());
    const modal = new LibrarySearchModal(h.app, suggest);
    document.body.append(modal.modalEl);
    modal.onOpen();

    async function render(query: string) {
        modal.inputEl.value = query;
        const items = await modal.getSuggestions(query);
        const rows = items.map(item => {
            const row = document.createElement('div');
            modal.renderSuggestion(item, row);
            return row;
        });
        return {
            items,
            titles: rows.map(row => row.querySelector('.library-editor-suggest-title')?.textContent),
            empty: items.length ? undefined : modal.emptyStateText,
        };
    }
    function roots() {
        return index.rows('movie').map(row => row.file);
    }
    async function refresh(next: object | null) {
        loadData.mockResolvedValueOnce(next);
        exists.mockResolvedValue(next !== null);
        await plugin.onExternalSettingsChange();
    }
    function expectReadOnly() {
        expect(saveData).not.toHaveBeenCalled();
        expect(process).not.toHaveBeenCalled();
        expect(h.writes).toEqual([]);
    }
    return {
        ...h, index, plugin, folder, add, modal, render, roots, refresh, loadData, read, selectedFolder,
        legacy, imdbOnly, selected, tv, book, game, getFolderByPath, expectReadOnly,
    };
}

describe('opt-in Movie scope at the Library host', () => {
    it('leaves the ordinary host on legacy membership even with explicit settings', async () => {
        const h = await setup(explicit(cinema), false);
        expect(h.roots()).toEqual([h.legacy]);
        expect((await h.render('kind:movie')).titles).toEqual(['Legacy Film']);
        expect(h.getFolderByPath).not.toHaveBeenCalled();
        h.expectReadOnly();
    });

    it('keeps a missing store unassigned and inherits legacy membership only for existing settings', async () => {
        const h = await setup(explicit(cinema), true, true);
        expect(h.roots()).toEqual([h.selected]);
        await h.refresh(null);
        expect(h.roots()).toEqual([]);
        expect((await h.render('kind:movie')).titles).toEqual([]);
        expect(h.index.scopedMovieFolderPath).toBeNull();
        await h.refresh({});
        expect.soft(h.roots()).toEqual([h.legacy, h.imdbOnly]);
        expect.soft((await h.render('kind:movie')).titles.sort()).toEqual(['IMDb Film', 'Legacy Film']);
        expect(h.index.scopedMovieFolderPath).toBe('Library/Movies');
        h.expectReadOnly();
    });

    it('updates warm Search, mixed kinds, recents and counts on confirmed revisions', async () => {
        const h = await setup();
        expect((await h.render('film')).titles).toEqual(['Legacy Film']);
        expect((await h.render('')).titles).toEqual(['Legacy Film', 'Other Book', 'Other Game', 'Other Show']);
        expect(h.roots()).toEqual([h.legacy]);

        await h.refresh(explicit(cinema));
        expect((await h.render('film')).titles).toEqual(['Selected Film']);
        expect((await h.render('kind:movie,tv,book,game')).titles).toEqual(['Selected Film', 'Other Show', 'Other Book', 'Other Game']);
        expect((await h.render('')).titles).toEqual(['Selected Film', 'Other Book', 'Other Game', 'Other Show']);
        expect(h.roots()).toEqual([h.selected]);

        await h.refresh(explicit(undefined));
        expect(await h.render('kind:movie')).toMatchObject({titles: [], empty: 'The Movies folder is unavailable. Check Media folders in Settings → Library.'});
        expect((await h.render('')).titles).toEqual(['Other Book', 'Other Game', 'Other Show']);
        expect(h.roots()).toEqual([]);

        await h.refresh(null);
        expect((await h.render('film')).titles).toEqual([]);
        expect(h.roots()).toEqual([]);
        await h.refresh({});
        expect((await h.render('kind:movie')).titles).toEqual(['Legacy Film']);
        expect(h.roots()).toEqual([h.legacy]);
        expect(h.index.rows('tv').map(row => row.file)).toEqual([h.tv]);
        expect(h.index.rows('book').map(row => row.file)).toEqual([h.book]);
        expect(h.index.rows('game').map(row => row.file)).toEqual([h.game]);
        h.expectReadOnly();
    });

    it('revokes warm rows synchronously during an unconfirmed full refresh and retains the hold after failure', async () => {
        const h = await setup(explicit(cinema));
        expect((await h.render('film')).titles).toEqual(['Selected Film']);
        const revision = h.plugin.readMediaFolderRevision().revision;
        let reject!: (reason: Error) => void;
        h.loadData.mockImplementationOnce(() => new Promise((_, fail) => {reject = fail;}));
        const refresh = h.plugin.onExternalSettingsChange();

        expect(h.roots()).toEqual([]);
        expect(await h.render('film')).toMatchObject({titles: [], empty: 'No matching titles.'});
        expect((await h.render('')).titles).toEqual(['Other Book', 'Other Game', 'Other Show']);

        reject(new Error('fixture refresh failed'));
        await expect(refresh).rejects.toThrow('fixture refresh failed');
        expect(h.roots()).toEqual([]);
        h.loadData.mockResolvedValueOnce(explicit(cinema));
        await h.plugin.onExternalSettingsChange(true);
        expect(h.roots()).toEqual([]);

        // Obsidian may report a null load for a damaged store. It is still present.
        h.loadData.mockResolvedValueOnce(null);
        await h.plugin.onExternalSettingsChange();
        expect(h.roots()).toEqual([]);

        await h.refresh(explicit(cinema));
        expect(h.plugin.readMediaFolderRevision().revision).toBe(revision);
        expect((await h.render('kind:movie')).titles).toEqual(['Selected Film']);
        expect(h.roots()).toEqual([h.selected]);
        h.expectReadOnly();
    });

    it('keeps an obsolete refresh from reopening scope and adopts a confirmed settings readback', async () => {
        const h = await setup(explicit(cinema));
        let resolveOlder!: (settings: unknown) => void;
        let started!: () => void;
        const entered = new Promise<void>(resolve => {started = resolve;});
        h.loadData.mockImplementationOnce(() => new Promise(resolve => {resolveOlder = resolve; started();}));
        const older = h.plugin.onExternalSettingsChange();
        await entered;
        h.loadData.mockRejectedValueOnce(new Error('newer refresh failed'));
        await expect(h.plugin.onExternalSettingsChange()).rejects.toThrow('newer refresh failed');
        resolveOlder(explicit(cinema));
        await older;
        expect(h.roots()).toEqual([]);

        h.read.mockResolvedValueOnce('{}');
        await h.plugin.readMediaFolders();
        expect(h.roots()).toEqual([h.legacy]);
        expect((await h.render('kind:movie')).titles).toEqual(['Legacy Film']);
        h.expectReadOnly();
    });

    it('reprojects with an exact folder identity across rename, delete, and same-path replacement', async () => {
        const h = await setup(explicit(cinema));
        expect((await h.render('film')).titles).toEqual(['Selected Film']);

        const moved = 'Archive/Moved';
        h.files.delete(cinema);
        h.files.delete(h.selected.path);
        h.selectedFolder.path = moved;
        h.selected.path = moved + '/Selected Film.md';
        h.files.set(moved, h.selectedFolder);
        h.files.set(h.selected.path, h.selected);
        h.emit('rename', h.selectedFolder, cinema);
        expect(h.roots()).toEqual([]);
        expect((await h.render('film')).titles).toEqual([]);

        const replacement = h.folder(cinema);
        const remade = h.add(replacement, 'Selected Film', {Type: 'movie'});
        const misleading = h.add(replacement, 'Wrong Folder Handle', {Type: 'movie'});
        misleading.parent = h.selectedFolder;
        const before = h.index.movieScopeRevision;
        h.emit('create', replacement);
        expect(h.index.movieScopeRevision).toBeGreaterThan(before);
        expect(h.roots()).toEqual([remade]);
        const {items} = await h.render('');
        const recent = items.find(item => item.kind === 'link' && item.medium === 'movie');
        expect(recent?.kind === 'link' && recent.row.file).toBe(remade);
        if (!recent) throw new Error('Expected a Movie recent');
        h.modal.onChooseSuggestion(recent, new MouseEvent('click'));
        expect(h.opened[0]?.file).toBe(remade);

        h.files.delete(cinema);
        h.files.delete(remade.path);
        h.files.delete(misleading.path);
        h.emit('delete', replacement);
        expect(h.roots()).toEqual([]);
        expect((await h.render('')).titles).toEqual(['Other Book', 'Other Game', 'Other Show']);

        // Replacing the handle at the same path must invalidate warm ranked rows without a settings change.
        const previous = h.folder(cinema);
        const previousFile = h.add(previous, 'Original Film', {Type: 'movie'});
        h.emit('create', previous);
        expect((await h.render('film')).titles).toEqual(['Original Film']);
        const next = h.folder(cinema);
        const nextFile = h.add(next, 'Replacement Film', {Type: 'movie'});
        h.files.delete(previousFile.path);
        expect(h.roots()).toEqual([]);
        expect((await h.render('film')).titles).toEqual([]);
        h.emit('create', next);
        expect(h.roots()).toEqual([nextFile]);
        expect((await h.render('film')).titles).toEqual(['Replacement Film']);
        h.expectReadOnly();
    });

    it('rejects tracking roots and their ancestor before any folder lookup', async () => {
        const h = await setup();
        for (const path of ['Library', 'Library/Article', 'Library/Articles', 'Library/Podcast/Shows', 'Library/Podcasts', 'LIBRARY/YouTube/Channels']) {
            const folder = h.folder(path);
            const selection = {mediaFolders: {version: 1, paths: {movie: path, game: 'Library/Articles/Games'}}};
            h.getFolderByPath.mockClear();
            await h.refresh(selection);
            h.emit('create', folder);
            expect(h.roots()).toEqual([]);
            expect((await h.render('kind:movie')).titles).toEqual([]);
            expect(h.getFolderByPath).not.toHaveBeenCalled();
        }
        const prefix = 'Library/Podcast Archive';
        const accepted = h.add(h.folder(prefix), 'Separate Film', {Type: 'movie'});
        h.emit('create', h.files.get(prefix));
        await h.refresh(explicit(prefix));
        expect(h.roots()).toEqual([accepted]);
        h.expectReadOnly();
    });
});
