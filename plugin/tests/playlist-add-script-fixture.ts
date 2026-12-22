import {vi, expect} from 'vitest';
import {createRequire} from 'node:module';
import {createMockApp, Notice} from './obsidian-mock';
const requireBundle = createRequire(import.meta.url);
export function load(name: string): any {return requireBundle('../vendor/add-media/index.js')[name] ?? requireBundle('../vendor/add-media/' + name + '.js');}
export function fixture(medium: 'movie' | 'book' | 'game', playlist: boolean, deferred = false, native?: (app: any) => any, nativeSelection = false) {
    const m = createMockApp(), jobs: any[] = [];
    const file = m.addFile('Library/Movies/New.md', 'new');
    const cleanups: (() => void)[] = [];
    const add = vi.fn(async (..._args: unknown[]) => ({files: [file], undo: async () => {}})), plugin = {productionAdd: vi.fn(async () => ({add})), register: (fn: () => void) => cleanups.push(fn)};
    let current: any = plugin;
    Object.assign(m.raw, {plugins: {getPlugin: (id: string) => id === "jack-library" ? current : null}});
    const meta: Record<string, any> = {movie: {id: 940600, title: 'Movie', release_date: '2026-01-01'}, game: {id: 940601, slug: 'game', name: 'Game'}, book: {key: '/works/OL940602W', title: 'Book', author_name: ['Author']}};
    let resolveDetails!: (value: any) => void;
    const pending = new Promise(done => {resolveDetails = done;});
    const details = vi.fn(async () => deferred ? pending : meta[medium]);
    const request = vi.fn(async (endpoint: string) => endpoint.startsWith('genre/') ? {genres: []} : deferred ? pending : medium === 'game' ? [meta.game] : meta.movie);
    const providers = {tmdb: {details, request}, igdb: {details, request}, openLibrary: {details, document: details, search: async () => ({docs: [meta.book]})}};
    vi.stubGlobal('app', m.app); vi.stubGlobal('moment', () => ({format: () => '2026-11-09'}));
    const base = native?.(m.app), modalEl = base?.modalEl ?? document.body.createDiv(), select = vi.fn(), pin = vi.fn(), nativeClose = base?.close.bind(base), close = vi.fn(() => {if (nativeClose) nativeClose(); else modalEl.remove();});
    let sheet = Object.assign(base ?? {}, {selected: new Map(), pick: vi.fn(), modalEl, contentEl: base?.contentEl ?? modalEl, close, select, source: medium === 'book' ? 'search' : medium === 'movie' ? 'tmdb' : 'igdb', added: [], picker: {pin, refresh() {}}, lensBySource: {}});
    let spec: any;
    const services = {saved: {ready: async () => {}, for: () => ({})}, queue: {enqueue: (job: any) => jobs.push(job), toast: vi.fn()}, index: {rows: () => []}};
    const tp: any = {app: m.app, file: {create_new: vi.fn()}, date: {now: () => '2026-11-09'}, obsidian: {Notice}, user: {
        addProviders: () => providers, JackLens: () => ({}), MediaLensSchemas: () => new Proxy({}, {get: () => () => ({})}), JackPicker: () => ({form: () => ({}), openSheet: (_app: unknown, value: any) => {
            spec = value;
            if (nativeSelection) {
                // Actual JackPicker selection/commit methods, with only native opening/rendering suppressed.
                class Modal {modalEl = modalEl; contentEl = modalEl; open() {} close() {modalEl.remove();}}
                const current = load('JackPicker')().openSheet(m.app, {...value, obsidian: {Notice, Modal}});
                select.mockImplementation(current.select.bind(current));
                sheet = Object.assign(current, {close, select, picker: {pin, refresh() {}, refreshFooter() {}}});
            } else sheet.open?.();
            return sheet;
        }}),
        JackMediaServices: () => services, MovieUtils: () => ({}), MovieGeneratorClasses: () => ({}), MovieNoteGenerator: () => ({}), MovieLibraryUtils: () => ({buildMovieLibraryIndex: () => ({entries: []}), annotateTMDBResults: (rows: any[]) => rows, findExistingMovieMatch: () => null}),
        gameLibraryUtils: () => ({}), mediaNoteCreationSchema: () => ({}), ProviderConfig: () => ({igdb: {}, tmdb: {}}),
        bookHelpers: load('bookHelpers'), bookIdentity: load('bookIdentity'), bookAddOwnership: {},
        bookSearchProvider: (app: any, context: any, options: any) => load('bookSearchProvider')(app, context, options)
    }};
    const handoff = {title: 'Work', pick: {source: medium === 'movie' ? 'tmdb' : medium === 'game' ? 'igdb' : 'openlibrary', medium, id: medium === 'game' ? 'game' : medium === 'book' ? meta.book.key : String(meta[medium].id), ...(medium === 'book' ? {title: meta.book.title, authors: meta.book.author_name} : {})}, added: vi.fn()};
    const bookScope = {path: 'Library/Books'};
    if (medium === 'book' && playlist) Object.assign(handoff, {bookScope});
    const bookScan = vi.fn(async () => ({rows: [], verify() {}}));
    const openBook = medium === 'book' ? vi.fn((pinned: unknown) => {
        expect(pinned).toBe(playlist ? bookScope : undefined);
        return {check() {}, rows: () => [], scan: bookScan, add};
    }) : undefined;
    const options = playlist ? {playlist: handoff} : {};
    const openGame = medium === 'game' && !playlist ? () => ({
        destinations: ['Queue', 'Backlog', 'Wishlist', 'Index'], check() {}, add, rows: () => [], localRows: () => [], providerId: String
    }) : undefined;
    if (openGame) sheet.onClose = vi.fn();
    const open = async () => {await load(medium + 'AddLens')(tp, options, openBook ?? openGame); expect(spec).toBeDefined(); return spec;};
    return {m, tp, plugin, bookScan, openBook, unload: () => cleanups.forEach(fn => fn()), replaceRuntime: (runtime: any) => {current = runtime;}, open, get sheet() {return sheet;}, jobs, add, details, request, resolveDetails, meta, services, select, pin, close, handoff};
}
