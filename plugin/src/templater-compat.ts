import {assertWishlistDestination, watchWishlist, wishlistEnabled} from './wishlist';
import {withMovieHistoryPicker} from './people-history';
import type {AddSheetAppearance} from './add-sheet-class';
import {withMobileSheetApi} from './mobile-sheet';
import type * as Obsidian from 'obsidian';
import type { App, TFile } from 'obsidian';
import type {UserScriptRegistry} from './script-loader';
import type {createProviders} from './providers';
import {createProps} from './props';
import {initialFinishDate, prefersReleaseDate, validReleaseDay} from './finish-date-default';
import {MEDIA_COMMANDS} from './media-commands';
import {resolveMediaFolder, type MediaFolderRevision} from './media-folders';
import type {Medium} from './media-lens-schemas';
import type {MovieAddCreationHost} from './movie-add-creation';
import type {BookFolderScope} from './book-folder-scope';
import type {GameAddCreationHost} from './game-add-creation';
import type {BookAddCreationHost} from './book-add-creation';
import type {TvStatusImporter} from './list-add-tv';
import type {TvListAccess} from './tv-list-review';
import type {ManualTitleIndex, ManualTitleScope} from './manual-title-matches';
export type MomentFactory = () => { format(format: string): string };
export interface TemplaterContext {
    obsidian: typeof Obsidian; app: App;
    date: { now(format?: string): string };
    config: { target_file: TFile | null };
    user: UserScriptRegistry;
}
function guarded<T extends object>(object: T, prefix: string): T {
    return new Proxy(object, { get(target, property, receiver) {
        if (property === 'then' && prefix === 'tp') return undefined;
        if (typeof property !== 'string') return Reflect.get(target, property, receiver);
        if (!Object.prototype.hasOwnProperty.call(target, property)) throw new Error(`Library: ${prefix}.${property} isn't available`);
        return Reflect.get(target, property, receiver);
    } });
}
type AddServices = ReturnType<(typeof import('./bundled-add-media'))['createBundledAddServices']>;

// Editor intents, previews, playlist handoffs and internal search modes all carry additional options.
function ordinaryAdd(options: unknown): boolean {
    if (!options || typeof options !== 'object' || Object.getPrototypeOf(options) !== Object.prototype
        || Reflect.ownKeys(options).some(key => key !== 'medium' && key !== 'targetStatus')) return false;
    const {medium, targetStatus} = options as {medium?: unknown; targetStatus?: unknown};
    return MEDIA_COMMANDS.some(command => command.medium === medium && command.targetStatus === targetStatus);
}

type PasteHandlers = WeakMap<object, (text: string) => unknown>;
/** Retain the sheet's existing paste handler for an explicit cross-medium transfer only. */
function withCommandPaste(picker: unknown, handlers: PasteHandlers) {
    if (!picker || typeof picker !== 'object' || !('openSheet' in picker) || typeof picker.openSheet !== 'function') return picker;
    type Sheet = {onPaste?(text: string, sheet: object): unknown};
    const open = picker.openSheet as (app: App, spec: Sheet) => object;
    return {...picker, openSheet(app: App, spec: Sheet) {
        const sheet = open.call(picker, app, spec);
        if (sheet && spec.onPaste) handlers.set(sheet, text => spec.onPaste?.(text, sheet));
        return sheet;
    }};
}

export class TemplaterCompat {
    private addServices?: AddServices;
    private addAppearance?: AddSheetAppearance;
    private releaseAddUI?: () => void;
    private readonly theaterLifetime = new AbortController();
    private addDisposed = false;
    private readProviders?: () => ReturnType<typeof createProviders> | undefined;
    bindAddProviders(read: () => ReturnType<typeof createProviders> | undefined) {
        if (this.addDisposed || this.readProviders) throw new Error('Library: Add provider owner already set or closed');
        this.readProviders = read;
    }
    private addSession = 0;
    private movieCreation?: MovieAddCreationHost;
    private bookCreation?: BookAddCreationHost;
    private gameCreation?: GameAddCreationHost;
    disposeAddMedia(): void {
        this.addDisposed = true;
        this.readProviders = undefined;
        this.theaterLifetime.abort();
        this.releaseAddUI?.();
        this.releaseAddUI = undefined;
        this.addAppearance?.dispose();
        this.addServices?.dispose();
        this.addServices = undefined;
        this.movieCreation?.dispose();
        this.movieCreation = undefined;
        this.bookCreation?.dispose();
        this.bookCreation = undefined;
        this.gameCreation?.dispose();
        this.gameCreation = undefined;
    }
    constructor(
        private readonly app: App,
        private readonly obsidian: typeof Obsidian,
        private readonly moment: MomentFactory,
        private readonly readMovieFolderRevision?: () => MediaFolderRevision,
        private readonly readBookFolderRevision?: () => MediaFolderRevision,
        private readonly readGameFolderRevision?: () => MediaFolderRevision,
        private readonly readTvFolderRevision?: () => MediaFolderRevision,
        private readonly manualIndex?: ManualTitleIndex,
        private readonly setupMissingFolder?: (medium: Medium) => void,
        private readonly bindAddAppearance?: (root: HTMLElement) => (() => void) | undefined,
    ) {}
    /** Only an ordinary command and its own switches can hand off to setup. The writer still captures its own scope. */
    private commandFolders(setup: (medium: Medium) => void) {
        const session = ++this.addSession;
        const active = () => !this.addDisposed && session === this.addSession;
        const readers = {movie: this.readMovieFolderRevision, book: this.readBookFolderRevision,
            game: this.readGameFolderRevision, tv: this.readTvFolderRevision};
        return (medium: Medium) => {
            const read = readers[medium];
            if (!active() || !read) throw new Error('Library: Add folder settings are unavailable');
            const {selection, revision} = read();
            const original = resolveMediaFolder(this.app.vault, medium, selection);
            const current = () => {
                if (!active()) return false;
                const latest = read();
                if (latest.revision !== revision) return false;
                const next = resolveMediaFolder(this.app.vault, medium, latest.selection);
                return original.path === next.path && ('folder' in original
                    ? 'folder' in next && original.folder === next.folder
                    : 'problem' in next && original.problem === next.problem);
            };
            const missing = 'problem' in original && (original.problem === 'unassigned' || original.problem === 'unavailable');
            return {active, current, setup: missing ? () => {
                if (!current()) throw new Error('Library: Add folder settings changed');
                setup(medium);
            } : undefined};
        };
    }
    tvListAccess(ownsListSession = () => true): TvListAccess | undefined {
        const readSelection = this.readTvFolderRevision;
        if (!readSelection) return undefined;
        const active = () => !this.addDisposed && ownsListSession();
        return {readSelection, active, importShows: async (tp, status, shows, scopedImport) => {
            if (!active() || tp.app !== this.app) throw new Error('Library: TV import context changed');
            const {bundledAddScripts} = await import('./bundled-add-media');
            if (!active()) throw new Error('Library: Add Media closed');
            const importer = bundledAddScripts.tvAddShowByStatus as unknown as TvStatusImporter;
            return importer.importShowsToStatus(tp, status, [...shows], {suppressOpen: true, scopedImport});
        }};
    }
    async create(entries: string | readonly string[], targetFile?: TFile | null): Promise<TemplaterContext> {
        if (this.addDisposed) throw new Error('Library: Add Media closed');
        const target = targetFile === undefined ? this.app.workspace.getActiveFile() : targetFile;
        const requested = typeof entries === 'string' ? [entries] : entries;
        if (this.readBookFolderRevision && requested.includes('bookAddByStatus')) {
            throw new Error('Library: use Add Book for configured Books folders');
        }
        const directBookAdd = requested.includes('bookAddLens');
        const addMedia = requested.includes('mediaAddLens') || directBookAdd;
        const movieTheaters = requested.includes('MovieTheaterUtils');
        const movieReviews = requested.includes('MovieReviewUtils');
        const bundled = addMedia || movieTheaters || movieReviews;
        const user: UserScriptRegistry = {};
        const userContext = guarded(user, 'tp.user');
        let pastes: PasteHandlers | undefined;
        if (bundled) {
            const {bundledAddScripts, bundledAddWriters, createBundledAddServices,
                createTvAddHost, scopedTvAddLens} = await import('./bundled-add-media');
            if (this.addDisposed) throw new Error('Library: Add Media closed');
            const ui = bundledAddScripts.mediaModalUIV2 as {retainLibraryUI(): () => void};
            this.releaseAddUI ??= ui.retainLibraryUI();
            if (addMedia) {
                const index = this.manualIndex;
                if (index) {
                    const {manualTitleMatches} = await import('./manual-title-form');
                    Object.assign(user, {manualTitleMatches: (scope: ManualTitleScope) => manualTitleMatches(this.app, index, scope)});
                }
                Object.assign(user, bundledAddScripts, bundledAddWriters, {
                    addFrontmatter: createProps(this.app).frontmatter,
                    addProviders: () => {
                        if (this.addDisposed) throw new Error('Library: Add Media closed');
                        return this.readProviders?.();
                    },
                    prefersReleaseDate: () => prefersReleaseDate(this.app),
                    initialFinishDate: (today: string, release: unknown) => initialFinishDate(this.app, today, release),
                    bookAddOwnership: bundledAddWriters,
                    JackMediaServices: (obsidian = this.obsidian) => {
                        if (this.addDisposed) throw new Error('Library: Add Media closed');
                        return this.addServices ??= createBundledAddServices(this.app, obsidian, this.bindAddAppearance);
                    },
                });
                const setup = this.setupMissingFolder, dispatch = user.mediaAddLens;
                if (setup && entries === 'mediaAddLens' && typeof dispatch === 'function') {
                    user.mediaAddLens = async (input: unknown, options: unknown = {}) => {
                        const tp = input as TemplaterContext;
                        // commandContext wraps the app and preserves this exact user registry and workspace.
                        if (tp.app === this.app || !ordinaryAdd(options)) return dispatch(tp, options);
                        if (tp.user !== userContext || tp.app.workspace !== this.app.workspace) {
                            throw new Error('Library: Add command context changed');
                        }
                        const handlers = pastes ??= new WeakMap();
                        return dispatch(tp, options, {select: this.commandFolders(setup),
                            paste: (sheet: object, text: string) => handlers.get(sheet)?.(text)});
                    };
                }
                const movieAdd = user.movieAddLens;
                if (this.readMovieFolderRevision && typeof movieAdd === 'function') {
                    const {createMovieAddCreationHost} = await import('./movie-add-creation');
                    if (this.addDisposed) throw new Error('Library: Add Media closed');
                    const host = this.movieCreation ??= createMovieAddCreationHost(this.app, this.readMovieFolderRevision);
                    user.movieAddLens = (tp: unknown, options: unknown) => movieAdd(tp, options, () => host.open());
                }
                const bookAdd = user.bookAddLens;
                if (this.readBookFolderRevision && typeof bookAdd === 'function') {
                    const {createBookAddCreationHost} = await import('./book-add-creation');
                    if (this.addDisposed) throw new Error('Library: Add Media closed');
                    const host = this.bookCreation ??= createBookAddCreationHost(this.app, this.readBookFolderRevision);
                    user.bookAddByStatus = () => {
                        throw new Error('Library: use Add Book for configured Books folders');
                    };
                    user.bookAddLens = (tp: unknown, input: unknown) => {
                        const options = input as {target?: string; playlist?: {bookScope?: BookFolderScope}} | undefined;
                        if (options?.playlist && options.target !== 'preview' && !options.playlist.bookScope) {
                            throw new Error('Library: reopen Add titles to confirm the Books folder');
                        }
                        return bookAdd(tp, options, (pinned?: BookFolderScope) => host.open(pinned));
                    };
                }
                const readTvFolderRevision = this.readTvFolderRevision;
                if (readTvFolderRevision) {
                    const active = () => !this.addDisposed;
                    const tvImport = bundledAddScripts.tvAddShowByStatus;
                    const {currentDates} = await import('./tv-season-review');
                    const {resolveProperty} = await import('./props');
                    if (this.addDisposed) throw new Error('Library: Add Media closed');
                    Object.assign(user, {
                        tvFinishDates: (today: string, aired: unknown, fm?: Record<string, unknown>) => {
                            const {started, finished} = currentDates('tv-show', fm ?? {});
                            const exact = fm?.release_date_precision == null || fm.release_date_precision === 'day';
                            const release = exact ? (fm ? resolveProperty(fm, 'First Aired').value : aired) : undefined;
                            const date = validReleaseDay(finished, today) ? finished : finished || fm?.Status === 'Completed'
                                ? today : initialFinishDate(this.app, today, release, started);
                            return {date, releaseDate: validReleaseDay(release, today) ? release : undefined};
                        },
                    });
                    user.tvAddLens = (input: unknown, options: unknown) => {
                        if (!input || typeof input !== 'object' || !('user' in input) || input.user !== userContext) {
                            throw new Error('Library: TV import context changed');
                        }
                        const tp = input as TemplaterContext;
                        return scopedTvAddLens(tp, options, () => createTvAddHost(this.app, tp.app, readTvFolderRevision, active), tvImport);
                    };
                    // The scoped list has its own confirmed import port. Unscoped callers
                    // and the separate Completed modal have no TV write grant.
                    const held = () => Promise.reject(new Error('Library: separate TV Add is unavailable for the selected TV folder'));
                    user.tvAddShowByStatus = Object.assign(held, {importShowsToStatus: held});
                }
                const gameAdd = user.gameAddLens;
                if (this.readGameFolderRevision && typeof gameAdd === 'function') {
                    const {createGameAddCreationHost} = await import('./game-add-creation');
                    if (this.addDisposed) throw new Error('Library: Add Media closed');
                    const host = this.gameCreation ??= createGameAddCreationHost(this.app, this.readGameFolderRevision);
                    const readSelection = this.readGameFolderRevision;
                    user.gameAddLens = (tp: unknown, options: unknown) => {
                        const handoff = options as {playlist?: {active?(): boolean; gameScope?: import('./media-folders').GameCreationScope}} | undefined;
                        if (!handoff?.playlist) return gameAdd(tp, options, () => host.open());
                        const pinned = handoff.playlist.gameScope;
                        if (pinned !== undefined) return gameAdd(tp, options, () => host.open(pinned));
                        const opening = readSelection();
                        if (opening.selection) return gameAdd(tp, options, () => host.open());
                        const owns = () => {
                            if (this.addDisposed || handoff.playlist?.active?.() === false) return false;
                            try {
                                const current = readSelection();
                                return current.revision === opening.revision && current.selection === undefined;
                            } catch {return false;}
                        };
                        return gameAdd(tp, {...handoff, playlist: {...handoff.playlist, active: owns,
                            wishlistEnabled: () => wishlistEnabled(this.app),
                            watchWishlist: (refresh: () => void) => watchWishlist(this.app, refresh),
                            checkDestination: (status: string) => assertWishlistDestination(this.app, 'game', status)}});
                    };
                }
            } else {
                if (movieTheaters) {
                    user.MovieTheaterUtils = bundledAddScripts.MovieTheaterUtils;
                    user.mediaModalUIV2 = bundledAddScripts.mediaModalUIV2;
                }
                if (movieReviews) user.MovieReviewUtils = bundledAddScripts.MovieReviewUtils;
            }
        }
        for (const entry of requested) {
            if (!Object.hasOwn(user, entry)) throw new Error(`Library: tp.user.${entry} isn't bundled`);
        }
        const theaters = user.MovieTheaterUtils;
        if (typeof theaters === 'function') user.MovieTheaterUtils = (app, tp) => theaters(app, tp, this.theaterLifetime.signal);
        const picker = user.JackPicker;
        if (typeof picker === 'function') {
            const {AddSheetAppearance, withAddSheetClass} = await import('./add-sheet-class');
            if (this.addDisposed) throw new Error('Library: Add Media closed');
            if (addMedia && this.bindAddAppearance) this.addAppearance ??= new AddSheetAppearance(this.bindAddAppearance);
            user.JackPicker = (...args: unknown[]) => {
                const wrapped = withAddSheetClass(withMovieHistoryPicker(this.app, picker(...args)), addMedia ? this.addAppearance : undefined);
                return pastes ? withCommandPaste(wrapped, pastes) : wrapped;
            };
        }
        return guarded({ obsidian: withMobileSheetApi(this.obsidian), app: this.app, date: guarded({ now: (...args: [format?: string, ...unsupported: unknown[]]) => {
            if (args.length > 1) throw new Error('Library: tp.date.now supports only an optional format argument; offset and reference arguments are not available.');
            const [format = 'YYYY-MM-DD'] = args;
            return this.moment().format(format);
        } }, 'tp.date'), config: guarded({ target_file: target }, 'tp.config'), user: userContext }, 'tp');
    }
}
