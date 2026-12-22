import type {App} from 'obsidian';
import {describe, expect, it, vi} from 'vitest';
import {LibraryIndex} from '../src/lens-index';
import {previewMediaFolders} from '../src/media-folder-preview';
import {LEGACY_MEDIA_FOLDERS, resolveMediaFolders, type MediaFolderSelection} from '../src/media-folders';
import {createMockApp, TFile, TFolder} from './obsidian-mock';

const paths = {movie: 'Media/Cinéma', tv: 'Media/Cinéma Archive', book: 'Shelves', game: 'Play/Games'};
const draft = {version: 1, paths};
const empty = {kind: 'ready', count: 0, episodes: 0, samples: [], skipped: 0, reasons: {unrecognized: 0, season: 0}, pending: 0};
const unavailable = (problem: string) => ({kind: 'unavailable', problem});

/** Allow only exact handle lookups and the metadata cache. Record even attempted, caught access. */
function fixture() {
    const handles = new Map<string, TFile | TFolder>();
    const cache = new Map<TFile, unknown>();
    const bodies = new Map<string, string>();
    const forbidden = vi.fn((key: PropertyKey) => { throw new Error(String(key)); });
    const limited = <T extends object>(value: T) => new Proxy(value, {
        get(target, key, receiver) {
            if (!Object.hasOwn(target, key)) return forbidden(key);
            return Reflect.get(target, key, receiver) as unknown;
        },
        set: (_target, key) => forbidden(key),
    });
    const getFolderByPath = vi.fn((path: string) => handles.get(path) ?? null);
    const getFileByPath = vi.fn((path: string) => handles.get(path) ?? null);
    const getFileCache = vi.fn((file: TFile) => cache.get(file));
    const app = limited({
        vault: limited({configDir: 'My Vault/Config', getFolderByPath, getFileByPath}),
        metadataCache: limited({getFileCache}),
    }) as unknown as App;
    function folder(path: string, parent?: TFolder) {
        const child = new TFolder(parent ? parent.path + '/' + path : path);
        if (parent) {
            Object.assign(child, {parent});
            parent.children.push(child);
        }
        handles.set(child.path, child);
        return child;
    }
    function note(parent: TFolder, name: string, frontmatter: unknown) {
        const file = new TFile(parent.path + '/' + name);
        file.parent = parent;
        parent.children.push(file);
        handles.set(file.path, file);
        cache.set(file, {frontmatter});
        bodies.set(file.path, '# Untouched\n\nPersonal writing about ' + name + '\n');
        return file;
    }
    function preimage() {
        return structuredClone({draft, bodies, metadata: [...cache].map(([file, entry]) => [file.path, entry]),
            handles: [...handles].map(([path, handle]) => [path, handle.path, handle instanceof TFile
                ? [handle.parent?.path, handle.stat] : handle.children.map(child => child.path)])});
    }
    function preview(selection: MediaFolderSelection = draft) {
        const result = previewMediaFolders(app, selection);
        expect(forbidden).not.toHaveBeenCalled();
        return result;
    }
    return {app, folder, note, handles, cache, getFolderByPath, getFileByPath, getFileCache, preimage, preview, forbidden};
}

describe('existing collection preview', () => {
    it('agrees with the scoped Library index on the same fully cached synthetic collection', async () => {
        const f = fixture(), movies = f.folder(paths.movie), tv = f.folder(paths.tv);
        const books = f.folder(paths.book), games = f.folder(paths.game);
        f.note(movies, 'A.md', {type: 'movie', title: 'A (2008)'});
        f.note(movies, 'B.md', {IMDBId: 'tt1111111'});
        f.note(movies, 'C.md', {'TMDB ID': '7'});
        f.note(movies, 'D.md', {tmdb_id: null, TMDBId: 11, 'TMDB ID': 22});
        f.note(movies, 'E.md', {Type: 'movie', type: 'article'});
        f.note(movies, 'F - S02E01 - Episode.md', {Type: 'movie'});
        f.note(tv, 'G.md', {type: 'tv', title: 'G (2013)'});
        f.note(f.folder('H', tv), 'H.md', {Type: 'tv-show', tags: ['TV/Series']});
        f.note(tv, 'I.md', {Type: 'tv', Code: 'S01E01'});
        f.note(f.folder('Shelf', books), 'J.md', {type: 'book', Title: 'J (1970)'});
        f.note(books, 'K.md', {Type: '', type: 'book'});
        f.note(games, 'L.md', {type: 'game', status: 'Queue'});
        f.note(games, 'M.md', {Status: 'Backlog'});
        f.note(games, 'N.md', {Type: 'game', type: 'movie', Status: 'Queue'});
        f.note(games, 'O.md', {Type: 'game', Status: 'Queue', tags: ['TV/Episode']});
        f.note(games, 'P.md', {Type: 'game', Status: 'Queue', Episode: 2});
        f.note(games, 'Q.md', {Type: 'game', Status: 'Queue', Series: true});
        f.note(games, 'R.md', {Type: 'game', Status: 'Queue', jack_preview_of: 'Other'});
        f.note(games, 'S.md', {Status: 'Queue', 'IGDB ID': 42});
        const before = f.preimage();
        const result = f.preview();

        // Only the independent control has an index roster. Its entire vault is the four selected trees.
        const control = createMockApp();
        for (const [path, handle] of f.handles) control.files.set(path, handle);
        Object.assign(control.raw.vault, {configDir: f.app.vault.configDir, getFolderByPath: f.getFolderByPath,
            read: f.forbidden, cachedRead: f.forbidden});
        Object.assign(control.raw.metadataCache, {on: control.raw.vault.on, offref: control.raw.vault.offref, getFileCache: f.getFileCache});
        const index = new LibraryIndex(control.app, {autoStart: false});
        try {
            index.setMediaScopes(resolveMediaFolders(control.app.vault, draft));
            await index.start();
            for (const medium of ['movie', 'tv', 'book', 'game'] as const) {
                const rows = index.rows(medium).map(({file, title}) => ({title, path: file.path}));
                expect(rows.length).toBeGreaterThan(0);
                expect(result[medium]).toMatchObject({kind: 'ready', count: rows.length, samples: rows});
            }
        } finally { index.dispose(); }
        expect(f.forbidden).not.toHaveBeenCalled();
        expect(control.opened).toEqual([]);
        expect(control.writes).toEqual([]);
        expect(f.preimage()).toEqual(before);
    });

    it('uses explicit scoped discovery, preserves preimages and never reads other folders, bodies, settings or services', () => {
        const f = fixture();
        const movies = f.folder(paths.movie), books = f.folder(paths.book), games = f.folder(paths.game);
        f.note(movies, 'Zed.md', {type: 'Movie', title: 'Zed (2020)'});
        f.note(movies, 'B.md', {'TMDB ID': '123'});
        f.note(movies, 'D.md', {TMDBId: 44});
        f.note(movies, 'A.md', {'IMDB ID': ' TT123 ', Title: 'Apple (2001)', title: 'Ignored'});
        f.note(movies, 'Other.md', {Type: 'book', tmdb_id: 99});
        f.note(movies, 'Retired.md', {Type: 'movie', type: 'podcast-episode'});
        f.note(movies, 'Preview.md', {Type: 'movie', jack_preview_of: 'Original'});
        f.note(movies, 'Show.md', {Type: 'movie', Series: true});
        f.note(movies, 'Zero.md', {tmdb_id: 0});
        f.note(movies, 'cover.jpg', {Type: 'movie'});
        f.note(f.folder('Archive', movies), 'Nested.md', {Type: 'movie'});
        const book = f.note(f.folder('Essays', books), 'A book.md', {type: 'Book', title: 'Spring (1989)'});
        f.note(books, 'Unrelated.md', {Type: 'game'});
        f.note(books, 'Untyped.md', {});
        const game = f.note(games, 'Orbit (2010).md', {type: 'video game', status: 'Queue'});
        f.note(games, 'No status.md', {Type: 'game', Status: '', status: 'Queue'});
        f.note(games, 'Untyped.md', {Status: 'Playing'});
        f.note(f.folder('Old', games), 'Nested.md', {Type: 'game', Status: 'Queue'});
        f.note(f.folder(LEGACY_MEDIA_FOLDERS.movie), 'Other.md', {Type: 'movie'});
        const before = f.preimage();
        const result = f.preview();
        expect(result).toEqual({
            movie: {...empty, count: 4, skipped: 5, reasons: {unrecognized: 5, season: 0}, samples: [
                {title: 'Apple', path: paths.movie + '/A.md'}, {title: 'B', path: paths.movie + '/B.md'},
                {title: 'D', path: paths.movie + '/D.md'},
            ]},
            tv: unavailable('unavailable'),
            book: {...empty, count: 1, skipped: 2, reasons: {unrecognized: 2, season: 0}, samples: [{title: 'Spring (1989)', path: book.path}]},
            game: {...empty, count: 1, skipped: 2, reasons: {unrecognized: 2, season: 0}, samples: [{title: 'Orbit', path: game.path}]},
        });
        expect(f.preimage()).toEqual(before);
        expect(new Set(f.getFolderByPath.mock.calls.flat())).toEqual(new Set([...Object.values(paths), 'Shelves/Essays']));
        expect(f.getFileCache).toHaveBeenCalledTimes(15);
        expect(f.getFileByPath.mock.calls.flat().join(' ')).not.toMatch(/Nested|cover|Library/u);
    });

    it('counts series and episode notes separately and skips seasons without inferring any guide totals', () => {
        const f = fixture(), tv = f.folder(paths.tv), series = f.folder('Orbit', tv), season = f.folder('Season 1', series);
        const flat = f.note(tv, 'Flat.md', {type: 'TV', 'Total Episodes': 99});
        const nested = f.note(series, 'Orbit.md', {Series: true, title: 'Orbit (1993)'});
        f.note(season, 'Orbit (Season 1).md', {Show: '[[Orbit]]', Series: true, Season: 1, Episodes: 42});
        f.note(season, 'One.md', {Episode: 1, Series: true});
        f.note(season, 'Two.md', {Type: 'tv', Code: ' S01E02 ', Series: true});
        f.note(tv, 'Flat - S00E01 - Special.md', {Type: 'tv-episode'});
        f.note(tv, 'Wrong role.md', {Type: 'book', Series: true});
        f.note(tv, 'Wrong episode.md', {Type: 'movie', Code: 'S01E01'});
        f.note(f.folder('PLAYLISTS', tv), 'Hidden.md', {Type: 'tv'});
        expect(f.preview().tv).toEqual({...empty, count: 2, episodes: 3, skipped: 3, reasons: {unrecognized: 2, season: 1},
            samples: [{title: 'Flat', path: flat.path}, {title: 'Orbit', path: nested.path}]});
        expect(f.getFileCache).toHaveBeenCalledTimes(8);
        expect(f.getFolderByPath).not.toHaveBeenCalledWith(paths.tv + '/PLAYLISTS');
    });

    it('leaves contradictory TV numbers pending without losing a valid series or a tagged episode', () => {
        const f = fixture(), tv = f.folder(paths.tv);
        const show = f.note(tv, 'Orbit.md', {Series: true});
        f.note(tv, 'Special.md', {tags: ['TV/Episode']});
        f.note(tv, 'One.md', {Code: 'S01E01', Season: 2});
        f.note(tv, 'Two.md', {Code: 'S01E02', 'Episode Number': 2, Episode: 9});
        f.note(tv, 'Three.md', {Season: 'bad', Episode: 3});
        f.note(tv, 'Orbit - S01E04 - Four.md', {Code: 'S01E05'});
        f.note(tv, 'Five.md', {'Episode Number': 5, Episode: 10});
        expect(f.preview().tv).toEqual({...empty, kind: 'partial', count: 1, episodes: 1, pending: 5,
            samples: [{title: 'Orbit', path: show.path}]});
    });

    it('omits generated index notes without frontmatter from all four stock folder previews', () => {
        const f = fixture();
        for (const path of Object.values(LEGACY_MEDIA_FOLDERS)) {
            const name = path.slice(path.lastIndexOf('/') + 1);
            const file = f.note(f.folder(path), name + '.md', undefined);
            f.cache.set(file, {headings: [{heading: name, level: 1}]});
        }
        expect(f.preview({version: 1, paths: LEGACY_MEDIA_FOLDERS})).toEqual({movie: empty, tv: empty, book: empty, game: empty});
    });

    it.each([
        ['movie', 'Movies.md', {Type: 'movie'}],
        ['tv', 'TV.md', {Series: true}],
        ['game', 'Video Games.md', {Type: 'game', Status: 'Queue'}],
    ] as const)('keeps identifiable %s titles at a stock path and refuses stale handles', (medium, name, fm) => {
        const f = fixture(), root = f.folder(LEGACY_MEDIA_FOLDERS[medium]);
        const file = f.note(root, name, fm);
        const preview = () => f.preview({version: 1, paths: LEGACY_MEDIA_FOLDERS})[medium];
        expect(preview()).toMatchObject({kind: 'ready', count: 1, samples: [{path: file.path}]});
        f.cache.set(file, {frontmatter: {Type: [medium]}});
        expect(preview()).toMatchObject({kind: 'partial', pending: 1});
        f.cache.set(file, {});
        f.handles.set(file.path, new TFile(file.path));
        expect(preview()).toEqual(unavailable('unavailable'));
    });

    it('keeps nested and custom TV.md candidates and genuine pending notes visible', () => {
        const f = fixture(), standard = f.folder(LEGACY_MEDIA_FOLDERS.tv), custom = f.folder(paths.tv);
        const stock = f.note(standard, 'TV.md', undefined);
        f.cache.set(stock, {});
        const nested = f.note(f.folder('Show', standard), 'TV.md', {Type: 'tv'});
        const own = f.note(custom, 'TV.md', {Type: 'tv'});
        f.note(standard, 'Pending.md', undefined);
        expect(f.preview({version: 1, paths: LEGACY_MEDIA_FOLDERS}).tv).toMatchObject({
            kind: 'partial', count: 1, pending: 1, samples: [{path: nested.path}]});
        expect(f.preview().tv).toMatchObject({kind: 'ready', count: 1, samples: [{path: own.path}]});
        f.cache.set(own, {});
        expect(f.preview().tv).toMatchObject({kind: 'partial', pending: 1});
    });

    it('omits the legacy Books hub before reading metadata and accepts a like-named note on a nested shelf', () => {
        const f = fixture(), books = f.folder(LEGACY_MEDIA_FOLDERS.book);
        f.note(books, 'Books.md', {Type: 'book'});
        const book = f.note(f.folder('Reference', books), 'Books.md', {Type: 'book'});
        expect(f.preview({version: 1, paths: {book: books.path}}).book)
            .toEqual({...empty, count: 1, samples: [{title: 'Books', path: book.path}]});
        expect(f.getFileCache.mock.calls.map(([file]) => file.path)).toEqual([book.path]);
    });

    it('requires an ID for untyped games even in the explicit legacy root and never infers defaults', () => {
        const f = fixture();
        for (const path of Object.values(LEGACY_MEDIA_FOLDERS)) f.folder(path);
        const folder = f.folder(LEGACY_MEDIA_FOLDERS.game);
        f.note(folder, 'Journal.md', {status: 'Queue'});
        f.note(folder, 'Ambiguous.md', {Status: 'Queue', status: 'Backlog', 'IGDB ID': 42});
        f.note(folder, 'Season.md', {Season: 1, Status: 'Queue', 'IGDB ID': 42});
        const game = f.note(folder, 'Old.md', {status: 'Queue', 'IGDB ID': 42,
            get Summary() { return f.forbidden('unrelated game metadata'); }});
        for (const value of [undefined, null, {version: 2, paths: LEGACY_MEDIA_FOLDERS}]) {
            const result = previewMediaFolders(f.app, value as unknown as MediaFolderSelection);
            expect(Object.values(result)).toEqual(Array(4).fill(unavailable('unsupported')));
        }
        const inherited = Object.create(LEGACY_MEDIA_FOLDERS) as MediaFolderSelection['paths'];
        expect(Object.values(f.preview({version: 1, paths: inherited}))).toEqual(Array(4).fill(unavailable('unassigned')));
        expect(f.getFolderByPath).not.toHaveBeenCalled();
        const result = f.preview({version: 1, paths: {game: LEGACY_MEDIA_FOLDERS.game}});
        expect(result.game).toEqual({...empty, count: 1, samples: [{path: game.path, title: 'Old'}],
            skipped: 3, reasons: {unrecognized: 3, season: 0}});
        expect(f.forbidden).not.toHaveBeenCalled();
        expect(result.movie).toEqual(unavailable('unassigned'));
        expect(new Set(f.getFolderByPath.mock.calls.flat())).toEqual(new Set([LEGACY_MEDIA_FOLDERS.game]));
    });

    it('shows lower bounds for unresolved or malformed metadata and recomputes from a warm cache', () => {
        const f = fixture(), books = f.folder(paths.book);
        const warm = f.note(books, 'A.md', {Type: 'book'});
        f.note(books, 'Other.md', {Type: 'playlist'});
        const bad = [undefined, null, {}, {frontmatter: null}, {frontmatter: []}, {frontmatter: 'Type: book'},
            {frontmatter: {Type: ['book']}}, {frontmatter: {Type: 'book', Title: {label: 'private'}}},
            Object.create({frontmatter: {Type: 'book'}}) as unknown,
            {get frontmatter() {throw new Error('private');}},
        ].map((value, i) => {
            const file = f.note(books, 'Pending ' + i + '.md', {});
            f.cache.set(file, value);
            return file;
        });
        const result = f.preview().book;
        expect(result).toEqual({...empty, kind: 'partial', count: 1, samples: [{title: 'A', path: warm.path}],
            skipped: 1, reasons: {unrecognized: 1, season: 0}, pending: bad.length});
        for (const file of bad) f.cache.set(file, {frontmatter: {Type: 'book'}});
        expect(f.preview().book).toMatchObject({kind: 'ready', count: bad.length + 1, skipped: 1, pending: 0});
        expect(result).toMatchObject({kind: 'partial', count: 1});
    });

    it('reads only discovery and title fields and keeps paths from cached links out of sample labels', () => {
        const f = fixture(), movies = f.folder(paths.movie), books = f.folder(paths.book);
        const film = f.note(movies, 'Film.md', {type: 'movie', title: '[[.private/Hidden|Film]]',
            get Summary() { return f.forbidden('unrelated cached metadata'); }});
        const book = f.note(books, 'A book.md', {type: 'book', Title: 1984});
        const result = f.preview();
        expect(result.movie).toEqual({...empty, count: 1, samples: [{title: 'Film', path: film.path}]});
        expect(result.book).toEqual({...empty, count: 1, samples: [{title: '1984', path: book.path}]});
    });

    it('keeps malformed admission fields and invalid cache containers out of exact counts across media', () => {
        const f = fixture(), movies = f.folder(paths.movie), games = f.folder(paths.game), tv = f.folder(paths.tv);
        const malformed = f.note(movies, 'Not a cache.md', {});
        f.cache.set(malformed, Object.assign([], {frontmatter: {Type: 'movie'}}));
        f.note(movies, 'Object ID.md', {TMDBId: {value: 10}});
        f.note(games, 'No status.md', {Type: 'game', Status: ['Queue']});
        f.note(tv, 'Code.md', {Type: 'tv', Code: {number: 1}});
        f.note(tv, 'Episode.md', {Type: 'tv', Episode: 'bad'});
        f.note(tv, 'Tags.md', {tags: [{}]});
        const result = f.preview();
        expect(result.movie).toEqual({...empty, kind: 'partial', pending: 2});
        expect(result.game).toEqual({...empty, kind: 'partial', pending: 1});
        expect(result.tv).toEqual({...empty, kind: 'partial', pending: 3});
    });

    it('isolates a throwing cache from other rows and never treats a failed lookup as an empty folder', () => {
        const f = fixture();
        f.note(f.folder(paths.movie), 'Cold.md', {Type: 'movie'});
        f.folder(paths.game);
        f.getFileCache.mockImplementationOnce(() => { throw new Error('secret path'); });
        const result = f.preview();
        expect(result.movie).toEqual({...empty, kind: 'partial', pending: 1});
        expect(result.game).toEqual(empty);
        f.getFolderByPath.mockImplementationOnce(() => { throw new Error('secret path'); });
        expect(f.preview().movie).toEqual(unavailable('unavailable'));
        expect(f.preview().movie).toMatchObject({kind: 'ready', count: 1});
    });

    it.each(['Library', 'Library/Article', 'library/PODCASTS/Old', 'Library/YouTube',
        'My Vault', 'My Vault/config/Books', 'Library/Articles/Archive', 'Library/Podcasts',
        'Library/YouTube/Archive'])('rejects protected selection %s before lookup or display', path => {
        const f = fixture();
        f.note(f.folder(path), 'Hidden.md', {Type: 'movie'});
        expect(f.preview({version: 1, paths: {movie: path}}).movie).toEqual(unavailable('protected'));
        expect(f.getFolderByPath).not.toHaveBeenCalled();
        expect(f.getFileCache).not.toHaveBeenCalled();
    });

    it('rejects case and Unicode equivalent nested roots, traversal and hidden folders before lookup', () => {
        const f = fixture();
        const result = f.preview({version: 1, paths: {
            movie: paths.movie, tv: 'MEDIA/Cine\u0301ma/TV', book: 'Books/../Private', game: '.private/Games',
        }});
        expect(result).toEqual({movie: unavailable('overlap'), tv: unavailable('overlap'),
            book: unavailable('invalid'), game: unavailable('invalid')});
        expect(f.getFolderByPath).not.toHaveBeenCalled();
    });

    it('refuses stale, moved or replaced handles and does not retain a previous sample', () => {
        const f = fixture(), books = f.folder(paths.book), nested = f.folder('Shelf', books);
        const file = f.note(nested, 'Name.md', {Type: 'book'});
        f.handles.set(nested.path, new TFolder(nested.path));
        expect(f.preview().book).toEqual(unavailable('unavailable'));
        f.handles.set(nested.path, nested);
        f.handles.set(file.path, new TFile(file.path));
        expect(f.preview().book).toEqual(unavailable('unavailable'));
        expect(f.getFileCache).not.toHaveBeenCalled();
        f.handles.set(file.path, file);
        expect(f.preview().book).toMatchObject({kind: 'ready', count: 1});
        f.getFileCache.mockImplementationOnce(() => {
            f.handles.set(file.path, new TFile(file.path));
            return {frontmatter: {Type: 'book'}};
        });
        expect(f.preview().book).toEqual(unavailable('unavailable'));
        f.handles.set(file.path, file);
        f.getFileCache.mockImplementationOnce(() => {
            f.handles.set(books.path, new TFolder(books.path));
            return {frontmatter: {Type: 'book'}};
        });
        expect(f.preview().book).toEqual(unavailable('unavailable'));
        expect(f.preview().book).toEqual(empty);
        f.handles.set(books.path, new TFolder('Shelves Archive'));
        expect(f.preview().book).toEqual(unavailable('unavailable'));
    });

    it('refuses ambiguous siblings and keeps just three deterministic samples in a large collection', () => {
        const f = fixture(), root = f.folder(paths.movie);
        for (let i = 350; i > 0; i--) f.note(root, String(i).padStart(3, '0') + '.md', {Type: 'movie'});
        const result = f.preview().movie;
        expect(result).toEqual({...empty, count: 350, samples: ['001', '002', '003'].map(title =>
            ({title, path: root.path + '/' + title + '.md'}))});
        root.children.reverse();
        expect(f.preview().movie).toEqual(result);
        f.note(root, 'Film é.md', {Type: 'movie'});
        f.note(root, 'FILM e\u0301.md', {Type: 'movie'});
        expect(f.preview().movie).toEqual(unavailable('unavailable'));
    });
});
