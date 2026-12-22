import {afterEach, describe, expect, it, vi} from 'vitest';
import type {BasesEntry, BasesPropertyId, QueryController} from 'obsidian';
import {LibraryBasesView, type BasesServices} from '../src/bases-views';
import {createImages} from '../src/images';
import {ModuleLoader} from '../src/module-loader';
import {createMockApp, installObsidianDom, NullValue, Value, type TFile} from './obsidian-mock';

installObsidianDom();
const originalSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
const views: LibraryBasesView[] = [];
afterEach(() => {
    views.splice(0).forEach(view => view.unload());
    Object.defineProperty(HTMLImageElement.prototype, 'src', originalSrc);
    document.body.replaceChildren();
});

type Kind = 'posters' | 'up-next' | 'timeline';
type Props = Record<string, unknown>;
const remote = 'https://image.tmdb.org/t/p/w342/cover.jpg';

function fixture(kind: Kind, supported = true) {
    // Record every attempted assignment, including any transient image removed before settled().
    // Never invoke the browser's src setter or create a thumbnail service with network access.
    const assigned: string[] = [];
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
        configurable: true,
        get(this: HTMLImageElement) {return this.dataset.fixtureSrc ?? '';},
        set(this: HTMLImageElement, src: string) {assigned.push(src); this.dataset.fixtureSrc = src;},
    });
    const h = createMockApp(), container = document.body.createDiv();
    const fm = new Map<object, Props>(), links = new Map<object, {link: string}[]>();
    Object.assign(h.raw.workspace, {containerEl: container});
    Object.assign(h.raw.metadataCache, {
        getFileCache: (file: object) => fm.has(file) ? {frontmatter: fm.get(file), links: links.get(file) ?? []} : null,
        on: (event: string, listener: () => void) => {
            const ref = h.raw.vault.on(event, listener);
            return {dispose: () => h.raw.vault.offref(ref)};
        },
    });
    const resource = vi.fn((file: TFile) => 'app://fixture/' + file.path);
    Object.assign(h.raw.vault, {getResourcePath: resource});
    const known = vi.fn((_source: TFile | string, _width: number): string | undefined => undefined);
    const get = vi.fn(async (_source: TFile | string, _width: number): Promise<string | null> => null);
    const services = {
        app: h.app, index: {isReady: true, on: () => () => {}, rows: () => []},
        images: createImages(h.app), thumbnails: {supported, width: () => 240, known, get},
        modules: new ModuleLoader(h.app), ready: async () => true,
    } as unknown as BasesServices;
    const controller = {
        app: h.app, config: {name: 'Mixed shelf', get: () => undefined},
        data: {data: [], groupedData: []}, allProperties: [],
    } as unknown as QueryController;
    const view = new LibraryBasesView(controller, container, kind, services);
    views.push(view);
    view.load();
    Object.defineProperty(view.root, 'clientWidth', {value: 390});
    Object.defineProperty(view.root.querySelector('.library-bases-scroll')!, 'clientHeight', {value: 720});

    function add(path: string, properties: Props, formula: Record<string, string> = {}) {
        const file = h.addFile(path, 'Synthetic body');
        const raw: Props = {Title: file.basename, 'Queue Position': fm.size + 1, ...properties};
        fm.set(file, raw);
        const entry = {file, getValue: (key: BasesPropertyId) => {
            const value = key.startsWith('formula.') ? formula[key.slice(8)] : raw[key.slice(5)];
            return value == null ? new NullValue() : new Value(value);
        }} as unknown as BasesEntry;
        return {file, raw, entry, formula};
    }
    type Row = ReturnType<typeof add>;
    async function show(...rows: Row[]) {
        const entries = rows.map(row => row.entry);
        view.data = {data: entries, groupedData: [{key: null, hasKey: () => false, entries}]} as unknown as typeof view.data;
        view.allProperties = [...new Set(rows.flatMap(({raw, formula}) => [
            ...Object.keys(raw).map(key => 'note.' + key), ...Object.keys(formula).map(key => 'formula.' + key),
        ]))] as BasesPropertyId[];
        view.onDataUpdated();
        await view.settled();
        await Promise.resolve();
        expect(h.writes).toEqual([]);
    }
    function card(row: Row) {
        const selector = {posters: '.library-poster', 'up-next': '.library-queue-row', timeline: '.library-timeline-row'}[kind];
        const node = [...view.root.querySelectorAll<HTMLElement>(selector)].find(el =>
            (kind === 'timeline' ? el.getAttribute('href') : el.dataset.path) === row.file.path);
        expect(node?.isConnected).toBe(true);
        expect(node?.textContent).toContain(row.file.basename);
        return node!;
    }
    function missing(row: Row) {
        const node = card(row);
        expect(node.querySelector('img')).toBeNull();
        expect(node.querySelector('.is-art-missing')).not.toBeNull();
    }
    function noAttempts() {
        expect({assigned, lookups: known.mock.calls, requests: get.mock.calls}).toEqual({
            assigned: [], lookups: [], requests: [],
        });
    }
    return {add, show, links, fm, card, missing, assigned, known, get, noAttempts, resource, addFile: h.addFile};
}

describe.each(['posters', 'up-next'] as const)('ordinary %s artwork in mixed Bases', kind => {
    it.each([
        ['Library/Articles/A.md', {Type: 'movie', Cover: remote}],
        ['Library/Podcast/B.md', {display_cover: remote}],
        ['Library/Podcasts/C.md', {Cover: remote}],
        ['Library/YouTube/D.md', {Type: 'movie', Cover: remote}],
        ['Elsewhere/E.md', {Type: 'article', Cover: '![[http://image.tmdb.org/t/p/w342/article.jpg|Poster]]'}],
        ['Elsewhere/F.md', {type: ' Podcast-Show ', display_cover: remote}],
        ['Elsewhere/Unsupported.md', {Type: 'movie', Cover: 'https://art.invalid/cover.jpg'}],
        ['Elsewhere/G.md', {Type: 'movie', type: 'youtube-channel', Cover: remote}],
    ] as const)('blocks both image and thumbnail attempts for %s', async (path, raw) => {
        const h = fixture(kind), row = h.add(path, raw);
        await h.show(row);
        h.noAttempts();
        h.missing(row);
    });

    it('honours either a raw tracking type hidden by a Movie formula or a projected tracking type', async () => {
        const h = fixture(kind);
        const masked = h.add('Elsewhere/Masked.md', {Type: 'podcast-episode', Cover: remote}, {Type: 'movie'});
        const projected = h.add('Elsewhere/Projected.md', {Type: 'movie'}, {Type: 'youtube-video', display_cover: remote});
        await h.show(masked, projected);
        h.noAttempts();
        h.missing(masked);
        h.missing(projected);
    });

    it('uses the retained note.Type before a Movie formula override when the metadata cache is absent', async () => {
        const h = fixture(kind);
        const row = h.add('Elsewhere/Uncached.md', {Type: 'article', Cover: remote}, {Type: 'movie'});
        h.fm.delete(row.file);
        await h.show(row);
        h.noAttempts();
        h.missing(row);
    });

    it('refuses a resolved SVG and malformed wiki path even when a similarly named raster file exists', async () => {
        const h = fixture(kind);
        h.addFile('Art/Vector.svg', 'fixture');
        h.addFile('Art/Real.png', 'fixture');
        const svg = h.add('Elsewhere/Vector.md', {Type: 'article', Cover: '[[Art/Vector.svg]]'});
        const malformed = h.add('Elsewhere/Unclosed.md', {Type: 'podcast', Cover: '[[Art/Real.png|Alias'});
        await h.show(svg, malformed);
        h.noAttempts();
        h.missing(svg);
        h.missing(malformed);
    });

    it('keeps a local aliased file while refusing remote, malformed and missing artwork without thumbnails', async () => {
        const h = fixture(kind, false), file = h.addFile('Art/Local.jpg', 'fixture');
        const local = h.add('Elsewhere/Local.md', {Type: 'article', display_cover: '![[Art/Local.jpg|Alias]]', Cover: remote});
        const blocked = h.add('Elsewhere/Blocked.md', {Type: 'podcast', display_cover: remote});
        const bad = h.add('Elsewhere/Bad.md', {Type: 'article', Cover: 'https://'});
        const bare = h.add('Elsewhere/Bare.md', {Type: 'youtube-video'});
        await h.show(local, blocked, bad, bare);
        expect(h.resource).toHaveBeenCalledWith(file);
        expect(h.card(local).querySelector('img')?.src).toBe('app://fixture/Art/Local.jpg');
        expect(h.assigned).toEqual(['app://fixture/Art/Local.jpg']);
        expect(h.get).not.toHaveBeenCalled();
        [blocked, bad, bare].forEach(h.missing);
    });

    it('uses a file thumbnail for a local legacy cover and preserves a current Movie URL in the same query', async () => {
        const h = fixture(kind), file = h.addFile('Art/Still.png', 'fixture');
        const local = h.add('Library/YouTube/Local.md', {Cover: '[[Art/Still.png]]'});
        const movie = h.add('Library/Movies/Current.md', {Type: 'movie', Cover: 'http://image.tmdb.org/t/p/w342/cover.jpg'});
        h.get.mockImplementation(async source => source === file ? 'blob:fixture-local' : null);
        await h.show(local, movie);
        expect(h.get).toHaveBeenCalledWith(file, 240);
        expect(h.get).toHaveBeenCalledWith(remote, 240);
        expect(h.card(local).querySelector('img')?.src).toBe('blob:fixture-local');
        expect(h.card(movie).querySelector('img')?.src).toBe(remote);
        expect(h.assigned.slice().sort()).toEqual(['blob:fixture-local', remote]);
    });

    it('reuses unchanged Movie artwork but removes it if only the underlying type becomes restricted', async () => {
        const h = fixture(kind);
        const row = h.add('Elsewhere/Same.md', {Type: 'movie', Cover: remote}, {Type: 'movie'});
        await h.show(row);
        const original = h.card(row).querySelector('img');
        expect(original?.src).toBe(remote);
        h.assigned.length = 0;
        h.known.mockClear();
        h.get.mockClear();
        row.file.stat.mtime++;
        await h.show(row);
        expect(h.card(row).querySelector('img')).toBe(original);
        h.noAttempts();
        row.raw.Type = 'article';
        row.file.stat.mtime++;
        await h.show(row);
        h.noAttempts();
        h.missing(row);
        expect(original?.isConnected).toBe(false);
        row.raw.Type = 'movie';
        row.file.stat.mtime++;
        await h.show(row);
        expect(h.card(row).querySelector('img')?.src).toBe(remote);
    });
});

it('keeps Timeline rows visible with local legacy art and normal Movie art while refusing remote tracking art', async () => {
    const h = fixture('timeline');
    h.addFile('Art/Local.jpg', 'fixture');
    const day = {'Date Completed': '2026-03-14'};
    const blocked = h.add('Library/Article/Old.md', {...day, Type: 'movie', display_cover: 'https://image.tmdb.org/t/p/w342/blocked.jpg'});
    const local = h.add('Elsewhere/Local.md', {...day, type: 'podcast', Cover: '[[Art/Local.jpg|Thumbnail]]'});
    const movie = h.add('Library/Movies/Current.md', {...day, Type: 'movie', Cover: remote});
    await h.show(blocked, local, movie);
    expect(h.assigned.slice().sort()).toEqual(['app://fixture/Art/Local.jpg', remote]);
    h.missing(blocked);
    expect(h.card(local).querySelector('img')?.src).toBe('app://fixture/Art/Local.jpg');
    expect(h.card(movie).querySelector('img')?.src).toBe(remote);
    expect(h.get).not.toHaveBeenCalled();
});

describe('ordinary Posters playlist faces', () => {
    const editorial = {Type: 'playlist', 'Playlist Kind': 'Editorial Source'};
    it('filters remote tracking faces before the four-face cap and keeps a later local tracking file', async () => {
        const h = fixture('posters');
        const playlist = h.add('Library/Movies/Playlists/Mixed.md', editorial);
        const faces = ['article', 'podcast-show', 'youtube-video', 'podcast-episode'].map((Type, i) =>
            h.add('Elsewhere/Face' + i + '.md', {Type, display_cover: 'https://image.tmdb.org/t/p/w342/' + i + '.jpg'}));
        const file = h.addFile('Art/Face.webp', 'fixture');
        const local = h.add('Library/Articles/Local.md', {Cover: '![[Art/Face.webp|Alias]]'});
        h.links.set(playlist.file, [...faces, local].map(row => ({link: row.file.path})));
        await h.show(playlist);
        expect(h.known.mock.calls).toEqual([[file, 240]]);
        expect(h.get.mock.calls).toEqual([[file, 240]]);
        expect(h.assigned).toEqual(['app://fixture/Art/Face.webp']);
        expect(h.card(playlist).querySelector('img')?.src).toBe('app://fixture/Art/Face.webp');
        expect(h.card(playlist).querySelector('.library-poster-mosaic')).toBeNull();
    });

    it('does not borrow a remote Movie cover for a playlist in a tracking path', async () => {
        const h = fixture('posters');
        const playlist = h.add('Library/YouTube/Mixed.md', editorial);
        const face = h.add('Library/Movies/Current.md', {Type: 'movie', Cover: remote});
        h.links.set(playlist.file, [{link: face.file.path}]);
        await h.show(playlist);
        h.noAttempts();
        h.missing(playlist);
    });

    it.each(['article', 'playlist'] as const)('checks formula.Type=%s before displaying a remote Editorial Source face', async projected => {
        const h = fixture('posters');
        // Both canonical notes pass the initial face filter. Only the evaluated parent type differs.
        const playlist = h.add('Library/Movies/Playlists/Editorial.md', editorial, {Type: projected});
        const face = h.add('Library/Movies/Current.md', {Type: 'movie', Cover: remote});
        h.links.set(playlist.file, [{link: face.file.path}]);
        await h.show(playlist);
        if (projected === 'article') {
            h.noAttempts();
            expect(h.card(playlist).querySelector('img')).toBeNull();
        } else {
            expect(h.known.mock.calls).toEqual([[remote, 240]]);
            expect(h.get.mock.calls).toEqual([[remote, 240]]);
            expect(h.assigned).toEqual([remote]);
            expect(h.card(playlist).querySelector('img')?.src).toBe(remote);
        }
    });

    it('rechecks the face after the member is retyped and the playlist itself refreshes', async () => {
        const h = fixture('posters');
        const playlist = h.add('Library/Movies/Playlists/Mixed.md', editorial);
        const face = h.add('Elsewhere/Member.md', {Type: 'movie', Cover: remote});
        h.links.set(playlist.file, [{link: face.file.path}]);
        await h.show(playlist);
        expect(h.card(playlist).querySelector('img')?.src).toBe(remote);
        h.assigned.length = 0;
        h.known.mockClear();
        h.get.mockClear();
        face.raw.Type = 'article';
        face.file.stat.mtime++;
        playlist.file.stat.mtime++;
        await h.show(playlist);
        h.noAttempts();
        h.missing(playlist);
    });
});
