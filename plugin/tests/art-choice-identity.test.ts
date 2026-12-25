import {createProviders, MemoryProviderCache} from '../src/providers';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {stringifyYaml} from 'obsidian';
import {createMockApp, installObsidianDom, TFolder, TFile as MockFile} from './obsidian-mock';
import LibraryPlugin from '../src/main';
import {ModuleLoader, startChunks} from '../src/module-loader';
import {MobileModal} from '../src/mobile-sheet';
import {ProductionEdits} from '../src/production-edits';
import {artFolder, chooseArt} from '../src/art-chooser';
import {LEGACY_MEDIA_FOLDERS, type MediaFolderRevision} from '../src/media-folders';

const request = vi.hoisted(() => vi.fn());
vi.mock('obsidian', async original => ({...await original<typeof import('obsidian')>(), requestUrl: request}));
type Fields = Record<string, unknown>;
type Kind = 'movie' | 'tv-show' | 'tv-season' | 'game' | 'book';
const text = (fm: Fields) => '---\n' + stringifyYaml(fm) + '---\n## Review\nMy own words.\n![[photo.jpg]]\n';
const tile = () => document.querySelector<HTMLButtonElement>('.library-art-modal button[data-id]');
const save = () => document.querySelector<HTMLButtonElement>('.library-art-modal .mod-cta')!;
const cancel = () => document.querySelector<HTMLButtonElement>('.library-art-modal .modal-button-container button:not(.mod-cta)')!.click();
const drawn = async (timeout = 1000) => vi.waitFor(() => expect(tile() ?? document.querySelector('.library-shots-empty')).toBeTruthy(), {timeout});
const denied = () => {
    expect(document.querySelector('.library-art-modal')?.textContent).toMatch(/reopen/iu);
    expect(document.querySelector('.library-art-modal')?.textContent).not.toMatch(/try again/iu);
    expect(save().disabled).toBe(true);
    expect(tile()?.disabled ?? true).toBe(true);
};
beforeEach(() => {
    installObsidianDom();
    request.mockReset().mockResolvedValue({status: 200, json: {key: '/works/OL5W', title: 'Book', covers: [12], docs: [{cover_i: 7}]}});
    vi.stubGlobal('URL', class extends URL {static createObjectURL = () => 'blob:mock'; static revokeObjectURL = vi.fn();});
    vi.stubGlobal('Image', class {naturalWidth = 2; naturalHeight = 1; decode = async () => {};});
    vi.spyOn(MobileModal.prototype, 'open').mockImplementation(function (this: MobileModal) {
        const modal = document.body.createDiv();
        modal.addClasses = names => modal.classList.add(...names);
        Object.assign(this, {modalEl: modal, contentEl: modal.createDiv(), setTitle: () => {},
            close: () => {this.onClose(); modal.remove();}});
        this.onOpen();
    });
});
afterEach(() => {document.body.replaceChildren(); vi.unstubAllGlobals();});

function fixture(kind: Kind, custom = false) {
    const f = createMockApp(), {app, files, raw, texts} = f, cache = new Map<TFile, Fields>();
    const medium = kind.startsWith('tv-') ? 'tv' : kind as 'movie' | 'game' | 'book';
    const root = LEGACY_MEDIA_FOLDERS[medium] + (custom ? '/Selected' : '');
    const add = (path: string, fm: Fields) => {
        const directory = path.slice(0, path.lastIndexOf('/'));
        if (!files.has(directory)) files.set(directory, new TFolder(directory));
        const file = f.addFile(path, text(fm));
        file.parent!.children.push(file);
        cache.set(file as unknown as TFile, fm);
        return file as unknown as TFile;
    };
    files.set(root, new TFolder(root));
    const show = add(root + '/Tide/Tide.md', {Type: 'tv', Title: 'Tide', Series: true, tmdb_id: 5});
    const file = kind === 'tv-season' ? add(root + '/Tide/Tide (Season 0).md',
        {Type: 'tv', Season: 0, Show: '[[' + show.path.slice(0, -3) + '|Tide]]'})
        : kind === 'tv-show' ? show : add(root + '/Title.md', {Type: kind, Title: 'Title',
            ...(kind === 'game' ? {'IGDB ID': 5} : kind === 'book' ? {Author: 'Author', 'Google Books ID': 'abc', 'Open Library Key': '/works/OL5W'} : {tmdb_id: 5})});
    const cached = cache.get(file)!;
    const other = add(root + '/Other/Other.md', {Type: 'tv', Title: 'Other', Series: true, tmdb_id: 6});
    const imageFolder = new TFolder(artFolder(file));
    files.set(artFolder(file), imageFolder);
    const binary = new Map<MockFile, ArrayBuffer>();
    const createBinary = vi.fn(async (path: string, data: ArrayBuffer) => {
        const image = f.addFile(path, '');
        image.stat.size = data.byteLength;
        imageFolder.children.push(image); binary.set(image, data.slice(0));
        return image;
    });
    const trashFile = vi.fn(async (image: MockFile) => {
        binary.delete(image); files.delete(image.path); texts.delete(image.path);
        imageFolder.children = imageFolder.children.filter(entry => entry !== image);
    });
    const reads: string[] = [], scan = vi.fn(() => {throw Error('Unexpected vault scan');});
    const read = (path: string) => {reads.push(path); return texts.get(path)!;};
    Object.assign(raw.vault.adapter, {read: async (path: string) => read(path)});
    Object.assign(raw.vault, {
        configDir: '.obsidian', getFolderByPath: (path: string) => files.get(path) instanceof TFolder ? files.get(path) : null,
        read: async (target: TFile) => read(target.path), cachedRead: async (target: TFile) => read(target.path),
        readBinary: async (target: MockFile) => binary.get(target)?.slice(0) ?? new TextEncoder().encode(read(target.path)).buffer,
        createBinary, getFiles: scan, getMarkdownFiles: scan,
    });
    Object.assign(raw.metadataCache, {getFileCache: (target: TFile) => ({frontmatter: cache.get(target)}), resolvedLinks: {}});
    Object.assign(raw.fileManager, {trashFile});
    const plugin = new LibraryPlugin(app, {id: 'jack-library', name: 'Library', version: '0.8.0',
        minAppVersion: '1.11.4', description: 'Fixture', author: 'Fixture'});
    const loader = new ModuleLoader(app);
    startChunks(loader);
    const images = vi.fn(async () => ({posters: [{file_path: '/fixture.jpg'}], backdrops: [{file_path: '/banner.jpg'}]}));
    const art = vi.fn(async () => ({cover: 'fixture', artworks: []}));
    const {openLibrary} = createProviders({get: () => null}, () => ({cacheMinutes: {metadata: 1}}), {
        request, cache: new MemoryProviderCache(), hash: async text => text,
    });
    Object.assign(plugin, {api: {providers: {openLibrary, tmdb: {images}, igdb: {art}}}});
    let revision = 1, selection: MediaFolderRevision['selection'] = custom ? {version: 1, paths: {[medium]: root}} : undefined;
    const readSelection = () => ({revision, selection});
    vi.spyOn(plugin, 'readMediaFolderRevision').mockImplementation(readSelection);
    ProductionEdits.beginSession(app, {scopedBooks: true, readMediaFolders: readSelection});
    const fetch = vi.spyOn(plugin.artSources, 'fetch').mockResolvedValue(Uint8Array.of(1, 2, 3).buffer);
    const open = (role: 'poster' | 'banner' = 'poster') =>
        chooseArt(app, file, kind, role, plugin.artSources, new ProductionEdits(app, () => {}), {returnUndo: true});
    const untouched = () => {
        expect(images).not.toHaveBeenCalled(); expect(art).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled(); expect(createBinary).not.toHaveBeenCalled(); expect(f.writes).toEqual([]);
    };
    return {...f, show, file, other, root, add, cache, cached, plugin, open, untouched, loader, images, art, fetch, scan,
        reads, createBinary, trashFile, cycle: () => {revision += 2;}, unassign: () => {selection = {version: 1, paths: {}};}};
}

describe('art chooser through the lazy Library source', () => {
    it.each([
        ['movie', 'tmdb_id', 9], ['tv-show', 'tmdb_id', 9], ['game', 'IGDB ID', 9],
        ['book', 'Open Library Key', '/works/OL9W'], ['book', 'Google Books ID', 'other'],
        ['book', 'Title', 'Changed'], ['book', 'Author', 'Someone else'],
        ['tv-season', 'Season', 1], ['tv-season', 'Show', '[[Other]]'],
    ] as const)('refuses stale %s %s before looking up art', async (kind, key, fresh) => {
        const f = fixture(kind);
        f.texts.set(f.file.path, text({...f.cached, [key]: fresh}));
        const before = new Map(f.texts), choice = f.open();
        await drawn();
        f.untouched(); denied();
        expect(f.reads.every(path => path === f.file.path)).toBe(true);
        expect(f.texts).toEqual(before);
        cancel(); await expect(choice).resolves.toBeNull();
    });

    it('rechecks identity inside the actual lazy loader before requesting a Movie banner', async () => {
        const f = fixture('movie'), load = f.loader.chunk.bind(f.loader);
        vi.spyOn(f.loader, 'chunk').mockImplementation(<T>(name: string) => { f.cached.tmdb_id = 9; return load<T>(name); });
        const choice = f.open('banner');
        await drawn(8000);
        expect(f.loader.chunk).toHaveBeenCalledWith('library-views');
        f.untouched(); denied(); cancel(); await choice;
    }, 12000);

    it.each([['movie', 'tv-show'], ['tv-show', 'movie'], ['book', 'movie'], ['game', 'book']] as const)
    ('rejects a retained %s action when the note and cache now agree on %s', async (action, kind) => {
        const f = fixture(kind);
        const choice = chooseArt(f.app, f.file, action, 'poster', f.plugin.artSources, new ProductionEdits(f.app));
        await drawn();
        f.untouched(); denied(); cancel(); await expect(choice).resolves.toBe(false);
    });

    it('leaves a dismissed sheet closed when the lazy chunk becomes ready', async () => {
        const f = fixture('movie'), load = f.loader.chunk.bind(f.loader), source = vi.spyOn(f.plugin.artSources, 'load');
        vi.spyOn(f.loader, 'chunk').mockImplementation(<T>(name: string) => {cancel(); return load<T>(name);});
        await expect(f.open()).resolves.toBeNull();
        await expect(source.mock.results[0].value).rejects.toThrow(/reopen/iu);
        f.untouched();
        expect(document.querySelector('.library-art-modal')).toBeNull();
    });

    it.each(['reply', 'error'])('discards a stale provider %s when the Movie changes during lookup', async outcome => {
        const f = fixture('movie');
        f.images.mockImplementationOnce(async () => {
            f.texts.set(f.file.path, text({...f.cached, tmdb_id: 9}));
            if (outcome === 'error') throw Error('offline');
            return {posters: [{file_path: '/old.jpg'}], backdrops: []};
        });
        const choice = f.open();
        await drawn();
        expect(f.images).toHaveBeenCalledOnce();
        expect(tile()).toBeNull(); denied();
        expect(f.fetch).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
        cancel(); await choice;
    });

    it.each(['movie', 'tv-show', 'game', 'book'] as const)('uses the captured %s source on an unchanged title', async kind => {
        const f = fixture(kind), choice = f.open();
        await drawn();
        expect(tile()).toBeTruthy();
        if (kind === 'game') expect(f.art).toHaveBeenCalledWith(5);
        else if (kind === 'book') expect(request).toHaveBeenCalledWith(expect.objectContaining({url: 'https://openlibrary.org/works/OL5W.json'}));
        else expect(f.images).toHaveBeenCalledWith(kind === 'movie' ? 'movie' : 'tv', 5, undefined);
        expect(new Set(f.reads)).toEqual(new Set([f.file.path]));
        cancel(); await choice;
        expect(f.writes).toEqual([]);
    });

    it.each([
        [{ 'Google Books ID':'abc' }, 'doesn’t download covers for Google Books volumes'],
        [{ URL:'[Volume](https://books.google.com/books?id=abc)' }, 'saved book source is invalid or conflicting'],
    ] as const)('explains why Find poster cannot download for the saved book source %#', async (fields, message) => {
        const f = fixture('book');
        delete f.cached['Open Library Key']; delete f.cached['Google Books ID'];
        Object.assign(f.cached, fields); f.texts.set(f.file.path, text(f.cached));
        const choice = f.open(); await drawn(); f.untouched();
        expect(document.querySelector('.library-art-modal')?.textContent).toContain(message);
        expect(save().disabled).toBe(true); expect(tile()).toBeNull();
        cancel(); expect(await choice).toBeNull(); f.untouched();
    });
    it('never falls through to a new Book search after the original author changes during lookup', async () => {
        const f = fixture('book');
        delete f.cached['Google Books ID'];
        f.texts.set(f.file.path, text(f.cached));
        request.mockImplementationOnce(async () => {f.cached.Author = 'Other'; return {status: 200, json: {key: '/works/OL5W', title: 'Book', covers: []}};});
        const choice = f.open();
        await drawn();
        expect(request).toHaveBeenCalledTimes(1);
        denied(); cancel(); await choice;
    });
});

describe('bounded season art lookup', () => {
    it.each(['wrong series', 'sibling series', 'out of scope', 'non-show', 'unassigned', 'contradictory link'])
    ('refuses the link before reading the parent when the evidence is %s', async scenario => {
        const f = fixture('tv-season', true);
        if (scenario === 'unassigned') f.unassign();
        if (scenario === 'wrong series') f.cached.Show = '[[Other]]';
        if (scenario === 'sibling series') f.cached.Show = '[[' + f.add(f.root + '/Tide/Other.md', {Type: 'tv', tmdb_id: 5}).path + ']]';
        if (scenario === 'out of scope') f.cached.Show = '[[' + f.add(f.root + ' sibling/Tide.md', {Type: 'tv', tmdb_id: 5}).path + ']]';
        if (scenario === 'non-show') f.cache.set(f.show, {Type: 'movie', tmdb_id: 5});
        if (scenario === 'contradictory link') f.cached.Series = '[[Other]]';
        f.texts.set(f.file.path, text(f.cached));
        const choice = f.open();
        await drawn();
        f.untouched(); denied();
        expect(f.reads.every(path => path === f.file.path)).toBe(true);
        expect(f.scan).not.toHaveBeenCalled();
        cancel(); await choice;
    });

    it('never falls back to the legacy root when only the lazy source reports unavailable settings', async () => {
        const f = fixture('tv-season');
        vi.mocked(f.plugin.readMediaFolderRevision).mockReturnValue({revision: 1, selection: {version: 1, paths: {}}});
        const choice = f.open();
        await drawn();
        f.untouched(); denied();
        expect(new Set(f.reads)).toEqual(new Set([f.file.path]));
        cancel(); await choice;
    });

    it('accepts the importer’s season fraction on a nested guide and keeps its year-qualified Show', async () => {
        const f = fixture('tv-season', true), folder = f.root + '/Tide (2020)';
        const show = f.add(folder + '/Tide (2020).md', {Type: 'tv', Series: true, tmdb_id: 7});
        const guide = f.add(folder + '/Tide (Season 1)/Tide (Season 1).md', {Show: '[[' + show.path + '|Tide]]', Season: '1/5'});
        const choice = chooseArt(f.app, guide, 'tv-season', 'poster', f.plugin.artSources, new ProductionEdits(f.app));
        await drawn();
        expect(f.images).toHaveBeenCalledWith('tv', 7, 1); expect(tile()).toBeTruthy();
        expect(new Set(f.reads)).toEqual(new Set([guide.path, show.path]));
        expect(f.scan).not.toHaveBeenCalled();
        cancel(); await expect(choice).resolves.toBe(false);
    });

    it.each(['stale TMDB', 'wrong raw kind'])('verifies one linked Show with %s before the first lookup', async scenario => {
        const f = fixture('tv-season', true);
        f.texts.set(f.show.path, text(scenario === 'stale TMDB' ? {...f.cache.get(f.show), tmdb_id: 9} : {Type: 'movie', tmdb_id: 5}));
        const choice = f.open();
        await drawn();
        f.untouched(); denied();
        expect(new Set(f.reads)).toEqual(new Set([f.file.path, f.show.path]));
        cancel(); await choice;
    });

    it.each(['saved ID', 'cached ID', 'replaced parent', 'round trip'])('refuses a changed %s at Save without downloading', async scenario => {
        const f = fixture('tv-season', true), choice = f.open();
        await drawn(); tile()!.click();
        expect(f.images).toHaveBeenCalledWith('tv', 5, 0);
        if (scenario === 'saved ID') f.texts.set(f.show.path, text({...f.cache.get(f.show), tmdb_id: 9}));
        if (scenario === 'cached ID') f.cache.get(f.show)!.tmdb_id = 9;
        if (scenario === 'replaced parent') f.add(f.show.path, {...f.cache.get(f.show)});
        if (scenario === 'round trip') f.cycle();
        const before = new Map(f.texts);
        save().click();
        await vi.waitFor(() => expect(!tile() || !!document.querySelector('.library-art-error')?.textContent).toBe(true));
        expect(f.fetch).not.toHaveBeenCalled();
        expect(f.texts).toEqual(before); expect(f.writes).toEqual([]);
        expect(new Set(f.reads)).toEqual(new Set([f.file.path, f.show.path]));
        denied(); cancel(); await choice;
    });

    it.each(['saved identity', 'parent handle'])('retains the image for inspection after a late change to the %s', async scenario => {
        const f = fixture('tv-season', true), before = f.texts.get(f.file.path), choice = f.open();
        await drawn(); tile()!.click();
        if (scenario === 'saved identity') {
            f.fetch.mockImplementationOnce(async () => {
                f.texts.set(f.show.path, text({...f.cache.get(f.show), tmdb_id: 9}));
                return Uint8Array.of(4, 5, 6).buffer;
            });
        } else {
            const process = f.raw.vault.process;
            f.raw.vault.process = (file, transform) => {
                f.add(f.show.path, {...f.cache.get(f.show)});
                return process(file, transform);
            };
        }
        save().click();
        await vi.waitFor(() => expect(document.querySelector('.library-art-error')?.textContent).toContain(f.file.parent!.path + '/Artwork'));
        denied();
        expect(f.texts.get(f.file.path)).toBe(before);
        expect(f.writes).toEqual([]); expect(f.createBinary).toHaveBeenCalledOnce();
        expect(f.trashFile).not.toHaveBeenCalled();
        expect(new Set(f.reads)).toEqual(new Set([f.file.path, f.show.path]));
        cancel(); await expect(choice).resolves.toBeNull();
    });

    it.each([false, true])('keeps exact season and Show bytes through Save and Undo with custom root %s', async custom => {
        const f = fixture('tv-season', custom), before = new Map(f.texts), choice = f.open();
        await drawn(); tile()!.click();
        expect(f.images).toHaveBeenCalledWith('tv', 5, 0);
        const initialReads = f.reads.filter(path => path === f.show.path).length;
        expect(initialReads).toBeGreaterThan(0);
        save().click();
        await vi.waitFor(() => expect(tile()).toBeNull());
        const undo = await choice;
        expect(f.reads.filter(path => path === f.show.path).length).toBeGreaterThan(initialReads);
        expect(f.createBinary).toHaveBeenCalledOnce();
        expect(f.texts.get(f.file.path)).toContain('display_cover: ' + f.file.parent!.path + '/Artwork');
        expect(f.texts.get(f.show.path)).toBe(before.get(f.show.path));
        f.cycle(); await undo!();
        expect(f.texts).toEqual(before);
        expect(f.trashFile).toHaveBeenCalledOnce();
        expect(new Set(f.reads)).toEqual(new Set([f.file.path, f.show.path]));
        expect(f.scan).not.toHaveBeenCalled();
    });
});
