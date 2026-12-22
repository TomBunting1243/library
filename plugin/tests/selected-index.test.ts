import {describe, expect, it, vi} from 'vitest';
import {createMockApp, TFile, TFolder} from './obsidian-mock';
import {MOVIE_PREVIEW_ROOT} from '../src/movie-writer';
import {LibraryIndex, type Frontmatter} from '../src/lens-index';
import {resolveMediaFolders} from '../src/media-folders';
import {vaultCharts} from '../src/chart-source';
import type LibraryPlugin from '../src/main';
import type {TFile as VaultFile} from 'obsidian';

function fixture() {
    const h = createMockApp();
    const metadata = new Map<TFile, Frontmatter>();
    const getFileCache = vi.fn((file: TFile) => ({frontmatter: metadata.get(file) ?? {}}));
    Object.assign(h.raw.metadataCache, {getFileCache, on: h.raw.vault.on, offref: h.raw.vault.offref});
    Object.assign(h.raw.vault, {configDir: '.obsidian', getFolderByPath: (path: string) => {
        const file = h.files.get(path);
        return file instanceof TFolder ? file : null;
    }});
    function add(path: string, fields: Frontmatter) {
        const parts = path.split('/').slice(0, -1);
        let owner = h.root;
        for (const part of parts) {
            const key = owner.path ? owner.path + '/' + part : part;
            let folder = h.files.get(key);
            if (!(folder instanceof TFolder)) {
                folder = new TFolder(key);
                h.files.set(key, folder);
                owner.children.push(folder);
            }
            owner = folder;
        }
        const file = h.addFile(path, '');
        owner.children.push(file);
        metadata.set(file, fields);
        return file;
    }
    const folders = (paths: Record<string, string>) => resolveMediaFolders(h.app.vault, {version: 1, paths});
    return {...h, metadata, getFileCache, add, folders};
}

describe('production index limits', () => {
    it('reads no unselected metadata, reprojects on selection and evicts on revocation', async () => {
        const h = fixture();
        const other = h.add('Private/Work.md', {Type: 'book'});
        const first = h.add('Shelf/One.md', {Type: 'book'});
        const second = h.add('Other/Two.md', {Type: 'book'});
        const nested = h.add('Shelf/Playlists/Books.md', {Type: 'Playlist'});
        const index = new LibraryIndex(h.app, {autoStart: false, selectedOnly: true});
        try {
            index.setMediaScopes(h.folders({}));
            await index.start();
            expect(h.getFileCache).not.toHaveBeenCalled();
            expect(index.indexedRecords()).toEqual([]);
            const scan = vi.spyOn(h.raw.vault, 'getMarkdownFiles');
            index.setMediaScopes(h.folders({book: 'Shelf'}));
            expect(index.rows('book').map(row => row.file)).toEqual([first]);
            expect(index.indexedRecords().map(record => record.file)).toEqual([first, nested]);
            h.emit('changed', other);
            h.emit('create', second);
            expect(h.getFileCache).not.toHaveBeenCalledWith(other);
            expect(h.getFileCache).not.toHaveBeenCalledWith(second);
            h.getFileCache.mockClear();
            index.setMediaScopes(h.folders({book: 'Other'}));
            expect(index.indexedRecords().map(record => record.file)).toEqual([second]);
            expect(index.rows('book').map(row => row.file)).toEqual([second]);
            expect(h.getFileCache).not.toHaveBeenCalledWith(first);
            expect(h.getFileCache).not.toHaveBeenCalledWith(nested);
            index.setMediaScopes(h.folders({}));
            expect(index.indexedRecords()).toEqual([]);
            expect(index.readwise()).toEqual([]);
            expect(scan).not.toHaveBeenCalled();
            h.emit('changed', first);
            expect(index.indexedRecords()).toEqual([]);
            expect(h.getFileCache).not.toHaveBeenCalledWith(first);
        } finally {index.dispose();}
    });

    it('honors only explicitly linked legacy game playlists without collecting the other folder', async () => {
        const h = fixture();
        const folder = 'Library/Video Games/Playlists';
        const fields = {Type: 'Playlist', 'Media Type': 'Game', 'Playlist Kind': 'Explicit', 'Playlist Source Folder': 'Shelf'};
        const link = h.add(folder + '/Chosen.md', fields);
        const other = h.add(folder + '/Unrelated.md', fields);
        const game = h.add('Shelf/A.md', {Type: 'game', Status: 'Queue', Playlists: ['[[' + folder + '/Chosen]]']});
        const index = new LibraryIndex(h.app, {autoStart: false, selectedOnly: true});
        try {
            index.setMediaScopes(h.folders({game: 'Shelf'}));
            await index.start();
            expect(h.getFileCache).not.toHaveBeenCalledWith(link);
            expect(index.rows('game')[0].playlists).toEqual(['Chosen']);
            expect(index.indexedRecords().map(record => record.file)).toEqual([game]);
            h.metadata.set(link, {...fields, 'Playlist Source Folder': 'Elsewhere'});
            h.emit('changed', link);
            expect(index.rows('game')[0].playlists).toEqual([]);
            expect(h.getFileCache).not.toHaveBeenCalledWith(other);
        } finally {index.dispose();}
    });

    it('refuses chart reads for an old preview or an unrelated note', async () => {
        const h = fixture();
        const preview = h.add(MOVIE_PREVIEW_ROOT + '/Title.md', {Type: 'movie', jack_preview_of: 'Shelf/Title.md'});
        const project = h.add('Shelf/Project.md', {Type: 'project'});
        const actual = h.add('Shelf/Title.md', {Type: 'movie'});
        h.addFile('Stats/totals.json', '{"total":42}');
        const state = {revision: 1, selection: {version: 1, paths: {movie: 'Shelf'}}};
        const chart = vaultCharts({app: h.app, runtimeReady: true, readMediaFolderRevision: () => state,
            requiresScopedTitle: () => false} as unknown as LibraryPlugin);
        if (!('capture' in chart)) throw Error('Expected per-note chart binding');
        const read = vi.spyOn(h.raw.vault, 'read');
        for (const file of [preview, project]) {
            await expect(chart.capture(file as unknown as VaultFile).readJson('Stats/totals.json')).rejects.toThrow();
        }
        expect(read).not.toHaveBeenCalled();
        const data = chart.capture(actual as unknown as VaultFile);
        await expect(data.readJson!('Stats/totals.json')).resolves.toEqual({total: 42});
        state.revision++;
        await expect(data.readJson!('Stats/totals.json')).rejects.toThrow();
        expect(read).toHaveBeenCalledTimes(1);
    });
});
