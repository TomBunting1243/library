import {createProviders, MemoryProviderCache} from '../src/providers';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {stringifyYaml, type TFile} from 'obsidian';
import {createMockApp, TFolder} from './obsidian-mock';
import {captureAttachmentNote} from '../src/attachment-ownership';
import {artIdentity, captureArtLookup, createArtSources} from '../src/art-sources';
const request = vi.hoisted(() => vi.fn());
vi.mock('obsidian', async original => ({...await original<typeof import('obsidian')>(), requestUrl: request}));
function fixture(fm: Record<string, unknown>, show?: Record<string, unknown>) {
    const {app, files, addFile} = createMockApp();
    const root = show ? 'Library/TV/Show' : 'Library/Books';
    const folder = new TFolder(root);
    files.set('Library/TV', new TFolder('Library/TV')); files.set(root, folder);
    const add = (name: string, fields: Record<string, unknown>) => {
        const file = addFile(root + '/' + name + '.md', '---\n' + stringifyYaml(fields) + '---\n');
        folder.children.push(file);
        return file as unknown as TFile;
    };
    const parent = show && add('Show', show);
    const file = add(show ? 'Show (Season 0)' : 'Book', fm);
    Object.assign(app.vault, {getFolderByPath: (path: string) => files.get(path) ?? null});
    Object.assign(app.metadataCache, {getFileCache: (target: TFile) => ({frontmatter: target === parent ? show : fm})});
    const tmdb = {images: vi.fn(async () => ({posters: []}))}, igdb = {art: vi.fn(async () => ({cover: 'cover', artworks: ['art']}))};
    let now = 0;
    const {openLibrary} = createProviders({get: () => null}, () => ({cacheMinutes: {metadata: 1}}), {
        now: () => now, sleep: async ms => {now += ms;}, request, cache: new MemoryProviderCache(), hash: async text => text,
    });
    const sources = createArtSources(app, {openLibrary, tmdb, igdb} as unknown as ReturnType<typeof createProviders>);
    const load = async (kind: string) => sources.load(file, kind, 'poster', captureArtLookup(await captureAttachmentNote(app, file), kind));
    return {app, file, tmdb, igdb, sources, load, elapsed: () => now};
}
beforeEach(() => request.mockReset());
describe('note art sources', () => {
    it('resolves a season through its Show link and includes season zero', async () => {
        const f = fixture({Show: '[[Show|The show]]', Season: 0}, {Type: 'tv', Series: true, tmdb_id: '19'});
        expect(artIdentity(f.app, f.file, 'tv-season')).toEqual({id: 19, season: 0});
        await f.load('tv-season');
        expect(f.tmdb.images).toHaveBeenCalledWith('tv', 19, 0);
        const missing = fixture({Show: '[[Show]]'});
        expect(artIdentity(missing.app, missing.file, 'tv-season')).toBeNull();
    });
    it('reads Open Library covers despite a legacy Google ID, and downloads with requestUrl', async () => {
        request.mockResolvedValue({status: 200, json: {key: '/works/OL12W', title: 'Book', covers: [6, 6, 7]}, arrayBuffer: new ArrayBuffer(2)});
        const f = fixture({'Open Library Key': '/works/OL12W', 'Google Books ID': 'google'});
        expect((await f.load('book')).map(o => o.id)).toEqual(['ol:6', 'ol:7']);
        expect(request).toHaveBeenCalledWith(expect.objectContaining({url: 'https://openlibrary.org/works/OL12W.json'}));
        expect((await f.sources.fetch('https://covers.openlibrary.org/b/id/5-M.jpg')).byteLength).toBe(2);
    });
    it.each(['/books/OL12M', '/works/OL12W'])('ignores mismatched covers for %s even with a legacy ID', async key => {
        request.mockResolvedValueOnce({status: 200, json: {key: '/works/OL99W', title: 'Book', covers: [99]}})
            .mockResolvedValueOnce({status: 200, json: {docs: []}});
        const f = fixture({'Open Library Key': key, 'Google Books ID': 'legacy', Title: 'Book'});
        expect(await f.load('book')).toEqual([]);
        expect(request.mock.calls.map(([req]) => req.url.split('?')[0])).toEqual([
            'https://openlibrary.org' + key + '.json', 'https://openlibrary.org/search.json',
        ]);
    });
    it('searches by title and author only for an unlinked book', async () => {
        request.mockResolvedValue({status: 200, json: {docs: [{cover_i: 9}, {cover_i: 9}, {cover_i: 10}]}});
        const f = fixture({Title: 'Book & title', Author: 'Author'});
        expect((await f.load('book')).map(o => o.id)).toEqual(['ol:9', 'ol:10']);
        const url = new URL(request.mock.calls[0][0].url as string);
        expect(url.pathname).toBe('/search.json'); expect(url.searchParams.get('title')).toBe('Book & title'); expect(url.searchParams.get('limit')).toBe('12');
    });
    it.each([
        {'Google Books ID':'Volume_1'}, {'Google Books ID':false}, {'Google Books URL':['bad']},
        {URL:'//books.google.com/books?id=Google_1'}, {release_date_source:'[volume](https://books.google.com/books?id=Google_1)'},
        {URL:'https://www.googleapis.com/books/v1/volumes/Google_1'}, {'Google Books URL':'https://books.google.com/books?id=one','Open Library Key':'OL1M'},
    ])('cannot request a different provider’s artwork for %#', async fields => {
        const f = fixture({Type:'Book',Title:'Never send this title',Author:'Private',...fields});
        await expect(f.load('book')).rejects.toThrow(/doesn’t download|invalid or conflicting/);
        expect(request).not.toHaveBeenCalled();
    });
    it('paces an edition and its title fallback together and reuses both cached responses', async () => {
        request.mockResolvedValueOnce({status: 200, json: {key: '/books/OL12M', title: 'Book', covers: []}})
            .mockResolvedValueOnce({status: 200, json: {docs: [{cover_i: 16}]}});
        const f = fixture({'Open Library Key': '/books/OL12M', Title: 'Book', Author: 'Author'});
        expect((await f.load('book')).map(o => o.id)).toEqual(['ol:16']);
        expect(f.elapsed()).toBe(1000);
        expect((await f.load('book')).map(o => o.id)).toEqual(['ol:16']);
        expect(request).toHaveBeenCalledTimes(2);
        expect(new URL(request.mock.calls[1][0].url as string).searchParams.get('author')).toBe('Author');
    });
    it('uses IGDB art and maps missing credentials to the exact settings message', async () => {
        const f = fixture({'IGDB ID': 8});
        expect((await f.load('game')).map(o => o.id)).toEqual(['cover', 'art']);
        f.igdb.art.mockRejectedValue({code: 'credentials'});
        await expect(f.load('game')).rejects.toThrow('IGDB isn’t set up in Library’s settings');
        const movie = fixture({tmdb_id: 9}); movie.tmdb.images.mockRejectedValue({code: 'credentials'});
        await expect(movie.load('movie')).rejects.toThrow('TMDB isn’t set up in Library’s settings');
    });
});
