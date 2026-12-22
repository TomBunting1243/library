import {playlistDestinationRole, playlistTarget} from './playlist-target';
import {isScopedBookNote, isScopedBookPath} from './book-folder-scope';
import {freezeCacheGraph, freezeCachedResults, type DeepReadonly} from './readonly-cache';
import {copyMetadata} from './copy-metadata';
import {App, EventRef, TAbstractFile, TFile, TFolder} from 'obsidian';
import {stringValue} from './lens';
import {resolveFrontmatter} from './props';
import type {Medium} from './media-lens-schemas';
import {LEGACY_MEDIA_FOLDERS as FOLDERS, type MediaFolder} from './media-folders';
import {createTvModel, type Episode, type ShowProgress} from './tv-model';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {hasTrackingSource, isTrackingFrontmatter} from './tracking-write-retired';
import {isScopedMovieChild, isScopedMovieNote} from './movie-note-eligibility';
import {isScopedGameChild, isScopedGameNote} from './game-note-eligibility';
import {isScopedTvPath, tvImportSeriesIdentity} from './tv-import-scope';
import {clean} from './dashboard-media-core';
import {premiseProperty,premiseText,researchText} from './page-records';
export type {Episode, SeasonProgress, ShowProgress} from './tv-model';

export type Frontmatter = Record<string, unknown>;
export interface MediaRow {playlists?: string[]; file: TFile; frontmatter: Frontmatter; title: string; year: unknown; status?: unknown;}
export interface ReaderDocument {id: string | number; title: string; summary: string; author: string; site: string; saved: string; words: number; tags: string[]; location: string; url?: string; source?: string;}
export interface ReaderSnapshot {at?: string; docs: ReaderDocument[];}
export interface ReadwiseRow {kind: 'book' | 'article' | 'podcast' | 'reader'; file?: TFile; doc?: ReaderDocument; title: string; summary: string; authors: string[]; site: string; topics: string[]; tags: string[]; date: string; year: number | null; minutes: number | null; favorite: boolean; linked: boolean; where: string;}
export interface ReadwiseMatch {note: TFile; fm: Frontmatter; linked: boolean; hits: string[]; book: boolean;}
export interface ReadwisePageOptions {terms: string[]; topics?: string[]; sourcePath?: string; limit?: number;}
export interface ReadwiseMatchPage {total: number; counts: Record<string, number>; matches: ReadwiseMatch[];}
export interface ResearchRequest {note: TFile; fm: Frontmatter;}
export interface ResearchState {source: TFile; requests: ResearchRequest[]; request: ResearchRequest | null; status: string | null; dossier: {date: string; items: number} | null;}
const SLICE_MS = 8;
export type MovieIndexScope = MediaFolder;
type ResolvedFolder = Extract<MediaFolder, {folder: TFolder}>;
type FolderStates = Partial<Record<Medium, ResolvedFolder | null>>;
type ReadScopes = Partial<Record<Medium, MediaFolder | undefined>>;
export interface IndexOptions {
    /** Host may defer the initial build until its runtime/settings guard passes. */
    autoStart?: boolean;
    /** Only inspect the current, confirmed collection folders. Production always enables this. */
    selectedOnly?: boolean;
    /** Omit for legacy Movie membership. Pass the resolver's Movie result to opt in, even if unavailable. */
    movieScope?: MovieIndexScope;
    /** Test/host scheduler seam. Defaults to one task (scheduler.yield or a MessageChannel), including hidden renderers. */
    yieldSlice?: () => Promise<void>;

    now?: () => number;
    /** Test/benchmark override; development bundles freeze by default, production does not. */
    freezeCachedResults?: boolean;
    /** Legacy host options. The public index uses Book notes only and never invokes these. */
    readerStorage?: Pick<Storage, 'getItem'>;
    readerSnapshot?: () => ReaderSnapshot | null;
    frontmatter?: (file: TFile) => Frontmatter;
}
interface IndexedFile {cachePending: boolean; file: TFile; fm: Frontmatter; order: number; row: MediaRow | null; medium: Medium | null; readwise: ReadwiseRow | null;}
const listOf = (value: unknown): string[] => (Array.isArray(value) ? value : value == null || value === '' ? [] : [value]).map(entry => stringValue(entry ?? '').replace(/^\[\[|\]\]$/gu, '').split('|').pop()!.replace(/^"|"$/gu, '').trim()).filter(Boolean);
const inPath = (path: string, parent: string) => path === parent || path.startsWith(parent + '/');
const outsideIndex = (path: string) => isTrackingPath(path) || isResearchRunPath(path);
const cloneFm = (fm: Frontmatter): Frontmatter => structuredClone(fm);

function displayMediaTitle(file: TFile, fm: Frontmatter): string {
    return stringValue(fm.Title ?? file.basename).replace(/\s*\(\d{4}\)\s*$/u, '');
}

type ClassifiedMedia = {medium: Medium; row: MediaRow} | null;

function classifyMediaRow(file: TFile, fm: Frontmatter, folders: FolderStates = {}, configDir?: string): ClassifiedMedia {
    const {movie: movieFolder, tv, book, game} = folders;
    // Explicitly closed scopes have no media rows. Undefined still admits legacy paths.
    if (movieFolder === null && tv === null && book === null && game === null) return null;
    if (book !== undefined && isScopedBookNote(fm)) {
        return book && isScopedBookPath(file.path, book)
            ? {medium: 'book', row: {file, frontmatter: fm, title: stringValue(fm.Title ?? file.basename), year: stringValue(fm['Publish Year'] ?? '').slice(0, 4)}}
            : null;
    }
    const inMovieScope = movieFolder === undefined ? undefined : !!movieFolder && isScopedMovieChild(file, movieFolder);
    const movie = inMovieScope === undefined
        ? file.parent?.path === FOLDERS.movie && (fm.tmdb_id || stringValue(fm.Type ?? '').toLowerCase() === 'movie')
        : inMovieScope && isScopedMovieNote(fm, file.path);
    if (movie) return {medium: 'movie', row: {file, frontmatter: fm, title: displayMediaTitle(file, fm), year: fm.Year ?? '', status: fm.Status}};
    const declared = stringValue(fm.Type ?? '').trim().toLowerCase();
    const tvSeries = tv === undefined
        ? file.path.startsWith(FOLDERS.tv + '/') && !file.path.startsWith(FOLDERS.tv + '/Playlists/')
            && (fm.Series === true || stringValue(fm.Series).toLowerCase() === 'true') && fm.Season === undefined && fm.Episode === undefined
        : tv && isScopedTvPath(tv.path, file.path, configDir) && tvImportSeriesIdentity(fm, file.path);
    if (tvSeries) return {medium: 'tv', row: {file, frontmatter: fm, title: displayMediaTitle(file, fm), year: stringValue(fm['First Aired'] ?? '').slice(0, 4)}};
    const bookPath = book === undefined ? FOLDERS.book : undefined;
    if (bookPath && file.path.startsWith(bookPath + '/') && declared === 'book') return {medium: 'book', row: {file, frontmatter: fm, title: stringValue(fm.Title ?? file.basename), year: stringValue(fm['Publish Year'] ?? '').slice(0, 4)}};
    const gameChild = game === undefined ? file.parent?.path === FOLDERS.game : !!game && isScopedGameChild(file, game);
    const gameNote = game !== null && isScopedGameNote(fm, game?.path ?? FOLDERS.game);
    if (gameChild && gameNote) return {medium: 'game', row: {file, frontmatter: fm, title: displayMediaTitle(file, fm), year: stringValue(fm['Release Year'] ?? '').slice(0, 4)}};
    return null;
}

/** Exact legacy media-library.rowsFor membership and shape. */
export function mediaRow(file: TFile, fm: Frontmatter): ClassifiedMedia {
    return classifyMediaRow(file, fm);
}
const PLAYS_TYPES: ReadonlySet<string> = new Set(['podcast-show', 'youtube-channel', 'podcast-episode', 'youtube-video']);
export function vaultReadwiseRow(file: TFile, fm: Frontmatter, bookFolder = FOLDERS.book): ReadwiseRow | null {
    if (file.path === 'Library/Articles/Articles.md') return null;
    const article = file.path.startsWith('Library/Articles/'), podcast = file.path.startsWith('Library/Podcasts/') || file.path.startsWith('Library/Podcast/'), book = file.path.startsWith(bookFolder + '/');
    if (!article && !podcast && !book || book && !isScopedBookNote(fm)) return null;

    if (PLAYS_TYPES.has(stringValue(fm.Type ?? '').toLowerCase())) return null;
    const date = stringValue(fm['Date Last Read'] ?? fm['Date Completed'] ?? fm['Date Added'] ?? '').slice(0, 10);
    return {kind: book ? 'book' : podcast ? 'podcast' : 'article', file, title: stringValue(fm.Title ?? file.basename), summary: stringValue(fm.Summary ?? fm.Brief ?? ''), authors: listOf(fm.Author), site: listOf(fm.Outlet)[0] ?? '', topics: listOf(fm.Topic), tags: [], date, year: Number(date.slice(0, 4)) || null, minutes: null, favorite: fm.Favorite === true, linked: false, where: book ? 'Books' : 'Library'};
}
/** Prompt 1.0 compatibility: count only source link headings within its bounded dossier. */
export function olderDossierSummary(text: string): {date: string; items: number} | null {
    const lines = text.split('\n');
    let start = lines.findIndex(line => /^### .*(Criticism Dossier|Deep Research)/u.test(line));
    const status = lines.findIndex(line => /^Status: \*\*(Complete|Queued|Running|Failed|Published with coverage gaps)\*\*/u.test(line));
    if (start < 0 || status >= 0 && status < start - 3) start = status;
    if (start < 0) return null;
    let end = start + 1;
    while (end < lines.length && !(/^#{1,3} /u.test(lines[end]) && !/Dossier|Deep Research/u.test(lines[end]))) end++;
    const block = lines.slice(start, end), read = block.findIndex(line => /^#{3,6}\s+Read\s*$/iu.test(line));
    const items = (read < 0 ? block : block.slice(0, read)).filter(line => /^#{3,6}\s+(★\s*)?\[[^\]]+\]\([^)]+\)/u.test(line)).length;
    const date = block.join('\n').match(/^Status: \*\*[^*]+\*\* · (\d{4}-\d{2}-\d{2})/mu)?.[1] ?? '';
    return items ? {date, items} : null;
}

/** App-owned incremental index. start()/ready completes after public layout readiness + sliced build. */
const folderOf = (path: string): string => {const at = path.lastIndexOf('/'); return at < 0 ? '' : path.slice(0, at);};
export class LibraryIndex {
    readonly ready: Promise<void>;
    private cache = new Map<string, {deps: string[]; value: Promise<unknown>}>();
    private records = new Map<string, IndexedFile>();
    private pendingMedia: Record<Medium, Set<string>> = {movie: new Set(), tv: new Set(), book: new Set(), game: new Set()};
    private byMedium = new Map<Medium, Map<string, MediaRow>>();
    private readwiseFiles = new Map<string, ReadwiseRow>();
    private rowLists = new Map<Medium, MediaRow[]>();
    private readwiseList: ReadwiseRow[] | null = null;
    private readwiseMatchesCache = new Map<string, ReadwiseMatch[]>();
    private readwiseCounts = new WeakMap<ReadwiseMatch[], Record<string,number>>();
    private readwiseTreeOrder: Map<string,number> | undefined;
    private readwiseDateOrder: Map<string,number> | undefined;
    private readwiseSearch = new Map<string, {text: string; topics: string[]; words: string[]}>();
    private readwiseWords = new Map<string, Set<string>>();
    private readwiseTopics = new Map<string, Set<string>>();
    private unsearched = new Map<string, Frontmatter>();
    private searchTask: Promise<void> | null = null;
    private identityOrder = new WeakMap<TFile, number>();
    private nextOrder = 0;
    private refs: Array<{owner: App['vault'] | App['metadataCache']; ref: EventRef}> = [];
    private batchListeners = new Set<(paths: string[]) => void>();

    private pending = new Set<string>();
    private flushing: (() => void) | null = null;

    private byFolder = new Map<string, Set<string>>();
    // Undefined keeps the legacy contract. Null closes discovery until the folder is usable.
    private mediaFolders: FolderStates = {};
    private movieScopeVersion = 0;
    private mediaScopeVersion = 0;
    private canceledSlices = new Set<() => void>();
    private started = false;
    private layoutObserved = false;
    private startRequested = false;
    private complete = false;
    private disposed = false;
    private tv: ReturnType<typeof createTvModel>;
    private finishReady!: () => void;
    private initialize!: () => void;
    private layoutTimer: number | undefined;
    private get timerWindow(): Window { return this.app.workspace.containerEl?.ownerDocument.defaultView ?? window; }

    constructor(private app: App, private options: IndexOptions = {}) {
        if (options.movieScope !== undefined) this.mediaFolders.movie = this.currentFolder(options.movieScope);
        this.tv = createTvModel(app, {frontmatter: file => this.fm(file), readText: file => this.readAdmittedText(file),
            admit: file => !this.excluded(file),
            libraryRoot: () => this.scopedFolderPath('tv')});
        this.ready = new Promise<void>((resolve, reject) => {
            this.finishReady = resolve;
            const initialize = this.initialize = () => {
                if (this.started) return;
                if (this.disposed) { resolve(); return; }
                this.started = true;
                if (this.layoutTimer !== undefined) { this.timerWindow.clearTimeout(this.layoutTimer); this.layoutTimer = undefined; }
                this.watch(app.vault, app.vault.on('create', file => this.change(file)));
                void this.build().then(resolve, reject);
            };
            app.workspace.onLayoutReady(() => {
                this.layoutObserved = true;
                if (options.autoStart !== false || this.startRequested) initialize();
            });
            if (options.autoStart !== false) queueMicrotask(() => this.observeLayout());
        });
        this.watch(app.metadataCache, app.metadataCache.on('changed', file => this.change(file)));
        // Body-only changes invalidate derived TV/dossier caches without re-indexing stale metadata.
        this.watch(app.vault, app.vault.on('modify', file => {
            if (!(file instanceof TFile) || !this.admitsPath(file.path)) return;
            if (file.extension === 'md') this.invalidate([file.path]);
        }));
        this.watch(app.vault, app.vault.on('delete', file => this.change(file, file.path, true)));
        this.watch(app.vault, app.vault.on('rename', (file, oldPath) => this.change(file, oldPath)));
    }
    start(): Promise<void> { this.startRequested = true; this.observeLayout(); return this.ready; }
    private observeLayout() {
        if (this.started || this.disposed) return;
        if (this.layoutObserved || this.app.workspace.layoutReady) { this.initialize(); return; }
        if (this.layoutTimer === undefined) this.layoutTimer = this.timerWindow.setTimeout(() => { this.layoutTimer = undefined; this.observeLayout(); }, 50);
    }
    get isReady(): boolean { return this.complete && !this.disposed; }
    /** A new Book playlist can still await its first cache event when the writer has verified its bytes. */
    isMediaPending(medium: Medium, verifiedPlaylist?: TFile): boolean {
        if (!this.isReady || this.scopedFolderPath(medium) === null) return false;
        for (const path of this.pendingMedia[medium]) {
            const file = this.records.get(path)?.file;
            if (file !== verifiedPlaylist && file?.path === path && this.app.vault.getAbstractFileByPath(path) === file) return true;
        }
        return false;
    }
    private updatePendingMedia(path: string, file: TFile | null) {
        const {movie, tv, book, game} = this.mediaFolders;
        const pending = this.pendingMedia;
        for (const paths of Object.values(pending)) paths.delete(path);
        if (!file || file.extension !== 'md' || /(?:^|\/)resume_session\.md$/iu.test(path)) return;
        // Match the path-only gates in classifyMediaRow. Metadata may still rule a file out.
        if (movie === undefined ? file.parent?.path === FOLDERS.movie : movie && isScopedMovieChild(file, movie)) pending.movie.add(path);
        if (game === undefined ? file.parent?.path === FOLDERS.game : game && isScopedGameChild(file, game)) pending.game.add(path);
        if (book === undefined ? path.startsWith(FOLDERS.book + '/') : book && isScopedBookPath(path, book)) pending.book.add(path);
        if (tv === undefined ? path.startsWith(FOLDERS.tv + '/') && !path.startsWith(FOLDERS.tv + '/Playlists/')
            : tv && isScopedTvPath(tv.path, path, this.app.vault.configDir)) pending.tv.add(path);
    }
    /** Undefined retains legacy membership. Null means the explicit choice is unavailable. */
    get scopedMovieFolderPath(): string | null | undefined {
        return this.scopedFolderPath('movie');
    }
    /** Changes on scope replacement even when the configured path stays the same. */
    get movieScopeRevision(): number { return this.movieScopeVersion; }
    get mediaScopeRevision(): number { return this.mediaScopeVersion; }
    scopedFolderPath(medium: Medium): string | null | undefined {
        const selected = this.mediaFolders[medium];
        if (selected === undefined) return undefined;
        return selected && this.isCurrentFolder(selected) ? selected.path : null;
    }
    isScopedMovieMember(file: TFile): boolean {
        return this.isScopedMember('movie', file);
    }
    isScopedMember(medium: Medium, file: TFile): boolean {
        const folder = this.mediaFolders[medium];
        if (this.disposed || !folder || !this.isCurrentFolder(folder) || outsideIndex(file.path)
            || this.byMedium.get(medium)?.get(file.path)?.file !== file || this.app.vault.getFileByPath(file.path) !== file) return false;
        if (medium === 'movie') return isScopedMovieChild(file, folder);
        if (medium === 'game') return file.parent === folder.folder && folderOf(file.path) === folder.path;
        return file.path.startsWith(folder.path + '/');
    }
    private watch(owner: App['vault'] | App['metadataCache'], ref: EventRef) { this.refs.push({owner, ref}); }
    private admitsPath(path: string): boolean {
        if (outsideIndex(path)) return false;
        if (!this.options.selectedOnly) return true;
        for (const folder of Object.values(this.mediaFolders)) {
            if (folder && inPath(path, folder.path) && this.isCurrentFolder(folder)) return true;
        }
        return false;
    }
    private rawFrontmatter(file: TFile): Frontmatter {
        return this.cachedFrontmatter(file) ?? {};
    }
    private cachedFrontmatter(file: TFile): Frontmatter | null {
        const override = this.options.frontmatter?.(file);
        if (override != null) return override;
        const cache = this.app.metadataCache.getFileCache(file);
        return cache == null ? null : cache.frontmatter ?? {};
    }
    private excluded(file: TFile): boolean {return !this.admitsPath(file.path) || isTrackingFrontmatter(this.rawFrontmatter(file));}
    private fm(file: TFile | null): Frontmatter {
        if (!file || !this.admitsPath(file.path)) return {};
        const fm = this.records.get(file.path)?.fm ?? this.rawFrontmatter(file);
        return isTrackingFrontmatter(fm) ? {} : fm;
    }
    private isCurrentFolder({path, folder}: ResolvedFolder): boolean {
        return folder.path === path && this.app.vault.getFolderByPath(path) === folder;
    }
    private currentFolder(scope: MediaFolder): ResolvedFolder | null {
        if (!('folder' in scope) || outsideIndex(scope.path) || !this.isCurrentFolder(scope)) return null;
        // TFolder.path is mutable. Remember the configured path independently of the handle.
        return {path: scope.path, folder: scope.folder};
    }
    private mediaFor(file: TFile, fm: Frontmatter): ClassifiedMedia {
        const media = classifyMediaRow(file, fm, this.mediaFolders, this.app.vault.configDir);
        const folder = media && this.mediaFolders[media.medium];
        return folder && !this.isCurrentFolder(folder) ? null : media;
    }
    /** Pass undefined when the explicit setting disappears to restore legacy membership. */
    setMovieScope(scope: MovieIndexScope | undefined): void {
        this.setMediaScopes({movie: scope});
    }
    /** Update all supplied scopes together so moves across media cannot expose an intermediate projection. */
    setMediaScopes(scopes: ReadScopes): void {
        if (this.disposed) return;
        const roots = new Set<string>(), candidates = new Set<string>();
        for (const [medium, scope] of Object.entries(scopes) as Array<[Medium, MediaFolder | undefined]>) {
            const previous = this.mediaFolders[medium];
            const next = scope === undefined ? undefined : this.currentFolder(scope);
            if (previous === next || (previous && next && previous.folder === next.folder && previous.path === next.path)) continue;
            this.mediaFolders[medium] = next;
            if (medium === 'movie') this.movieScopeVersion++;
            for (const folder of [previous, next]) {
                const root = folder === undefined ? FOLDERS[medium] : folder?.path;
                if (!root) continue;
                roots.add(root);
                const paths = !this.options.selectedOnly && (medium === 'movie' || medium === 'game') ? this.byFolder.get(root) ?? [] : this.under(root);
                for (const path of paths) candidates.add(path);
            }
        }
        if (!roots.size) return;
        this.mediaScopeVersion++;
        if (this.options.selectedOnly) {
            if (!this.started) return;
            // Purge the old selection including subfolders, then resolve the new
            // handles together. Only changed roots need fresh metadata.
            for (const path of candidates) this.remove(path);
            for (const folder of Object.values(this.mediaFolders)) {
                if (!folder || !roots.has(folder.path) || !this.isCurrentFolder(folder)) continue;
                const pending: TFolder[] = [folder.folder];
                while (pending.length) {
                    for (const entry of pending.pop()!.children) {
                        if (!inPath(entry.path, folder.path) || outsideIndex(entry.path)) continue;
                        if (entry instanceof TFolder) pending.push(entry);
                        else if (entry instanceof TFile && entry.extension === 'md') {
                            this.upsert(entry, true);
                            candidates.add(entry.path);
                        }
                    }
                }
            }
            this.invalidate([...roots, ...candidates]);
            return;
        }
        for (const path of candidates) {
            const record = this.records.get(path)!;
            const live = record.file.path === path && this.app.vault.getFileByPath(path) === record.file;
            if (record.cachePending) this.updatePendingMedia(path, live ? record.file : null);
            const media = live ? this.mediaFor(record.file, record.fm) : null;
            this.setMedia(path, record, media);
            if (Object.hasOwn(scopes, 'book') && (record.readwise?.kind === 'book' || media?.medium === 'book')) {
                this.setReadwise(path, record, live ? this.readingFor(record.file, record.fm, media) : null);
            }
        }
        this.invalidate([...roots, ...candidates]);
    }
    private async build() {
        // Filter the host's file roster before consulting the metadata cache.
        const closed = this.options.selectedOnly && !Object.values(this.mediaFolders).some(Boolean);
        const files = closed ? [] : this.app.vault.getMarkdownFiles().filter(file => file.extension === 'md' && this.admitsPath(file.path));
        // Preserve getMarkdownFiles ordering even when events arrive during an asynchronous build.
        files.forEach(file => this.orderOf(file));

        const now = this.options.now ?? (() => performance.now());
        let sliceStart = now();
        for (let i = 0; i < files.length && !this.disposed; i++) {
            this.upsert(files[i], true);
            if (i + 1 < files.length && now() - sliceStart >= SLICE_MS) { await this.nextSlice(); sliceStart = now(); }
        }
        if (!this.disposed) { this.complete = true; this.queueSearch(); this.notify([...this.records.keys()]); }
    }
    private orderOf(file: TFile) { const previous = this.identityOrder.get(file); if (previous !== undefined) return previous; const order = this.nextOrder++; this.identityOrder.set(file, order); return order; }
    private nextSlice(): Promise<void> {
        if (this.options.yieldSlice) return this.options.yieldSlice();
        // One task: scheduler.yield() where the renderer has it, else a MessageChannel message (it runs in hidden windows too).
        const scheduler = (window as unknown as {scheduler?: {yield?: () => Promise<void>}}).scheduler;
        if (typeof scheduler?.yield === 'function') return scheduler.yield();
        return new Promise(resolve => {
            let done = false, channel: MessageChannel | undefined;
            const finish = () => { if (done) return; done = true; channel?.port1.close(); channel?.port2.close(); this.canceledSlices.delete(finish); resolve(); };
            this.canceledSlices.add(finish);
            if (typeof MessageChannel === 'undefined') { void Promise.resolve().then(finish); return; }
            channel = new MessageChannel(); channel.port1.onmessage = finish; channel.port2.postMessage(null);
        });
    }
    private remove(path: string) {
        const prior = this.records.get(path); if (!prior) return;
        if (prior.cachePending) this.updatePendingMedia(path, null);
        this.records.delete(path);
        const folder = folderOf(path), inFolder = this.byFolder.get(folder); inFolder?.delete(path); if (inFolder && !inFolder.size) this.byFolder.delete(folder);
        this.setMedia(path, prior, null);
        this.setReadwise(path, prior, null);
    }
    private readingFor(file: TFile, fm: Frontmatter, media: ClassifiedMedia): ReadwiseRow | null {
        const book = this.mediaFolders.book;
        if (book === undefined) return vaultReadwiseRow(file, fm);
        return book && media?.medium === 'book' ? vaultReadwiseRow(file, fm, book.path) : null;
    }
    private setReadwise(path: string, record: IndexedFile, next: ReadwiseRow | null) {
        if (record.readwise) {
            this.unsearched.delete(path);
            const search = this.readwiseSearch.get(path);
            for (const [map, keys] of [[this.readwiseWords, search?.words ?? []], [this.readwiseTopics, search?.topics ?? []]] as const) for (const key of keys) { const paths = map.get(key); paths?.delete(path); if (!paths?.size) map.delete(key); }
            this.readwiseFiles.delete(path);
            this.readwiseSearch.delete(path);
        }
        if (record.readwise || next) {
            this.readwiseList = null; this.readwiseMatchesCache.clear(); this.readwiseTreeOrder = undefined; this.readwiseDateOrder = undefined;
        }
        record.readwise = next;
        if (next) {
            this.readwiseFiles.set(path, next);
            this.unsearched.set(path, record.fm);
            this.queueSearch();
        }
    }
    private setMedia(path: string, record: IndexedFile, media: ClassifiedMedia) {
        if (record.medium) {
            this.byMedium.get(record.medium)?.delete(path);
            this.rowLists.delete(record.medium);
        }
        record.medium = media?.medium ?? null;
        record.row = media?.row ?? null;
        if (media) {
            let rows = this.byMedium.get(media.medium);
            if (!rows) this.byMedium.set(media.medium, rows = new Map<string, MediaRow>());
            rows.set(path, media.row);
            this.rowLists.delete(media.medium);
        }
    }
    private upsert(file: TFile, fromRoster = false) {
        // Roster handles can move during a yield. Exclude private paths before any vault lookup.
        const path = file.path;
        if (!this.admitsPath(path)) return;
        if (fromRoster && (this.app.vault.getAbstractFileByPath(path) !== file || file.path !== path)) return;
        this.remove(file.path);
        const snapshot = this.cachedFrontmatter(file);
        const raw = snapshot ?? {};
        if (isTrackingFrontmatter(raw)) return;
        const fm = resolveFrontmatter(raw);
        const media = this.mediaFor(file, fm);
        const record: IndexedFile = {cachePending: snapshot === null, file, fm, order: this.orderOf(file), medium: null, row: null, readwise: null};
        this.records.set(file.path, record);
        if (record.cachePending) this.updatePendingMedia(file.path, file);
        {const folder = folderOf(file.path); let inFolder = this.byFolder.get(folder); if (!inFolder) this.byFolder.set(folder, inFolder = new Set()); inFolder.add(file.path);}
        this.setMedia(file.path, record, media);
        // Search words stay off both startup and the first note's synchronous render.
        this.setReadwise(file.path, record, this.readingFor(file, fm, media));
    }
    /** Search readiness is independent of startup readiness; callers hold their existing surface while waiting. */
    async whenSearchReady(): Promise<void> {
        await this.ready;
        while (!this.disposed && this.unsearched.size) { this.queueSearch(); await this.searchTask; }
    }
    private queueSearch(): void {
        if (!this.complete || this.disposed || this.searchTask || !this.unsearched.size) return;
        this.searchTask = this.buildSearch();
    }
    private searchIdle(): Promise<void> {
        return new Promise(resolve => {
            const win = this.timerWindow;
            let idle: number | undefined, timer: number | undefined;
            const finish = () => {
                if (idle !== undefined) win.cancelIdleCallback(idle);
                if (timer !== undefined) win.clearTimeout(timer);
                this.canceledSlices.delete(finish); resolve();
            };
            this.canceledSlices.add(finish);
            if (typeof win.requestIdleCallback === 'function') idle = win.requestIdleCallback(finish, {timeout: 1000});
            else timer = win.setTimeout(finish, 0);
        });
    }
    private async buildSearch(): Promise<void> {
        await this.searchIdle();
        const now = this.options.now ?? (() => performance.now());
        const changed = new Set<string>();
        let sliceStart = now();
        for (const [path, fm] of this.unsearched) {
            if (this.disposed) break;
            this.indexSearch(path, fm);
            changed.add(path);
            this.unsearched.delete(path);
            if (this.unsearched.size && now() - sliceStart >= SLICE_MS) { await this.nextSlice(); sliceStart = now(); }
        }
        this.searchTask = null;
        if (!this.disposed) { this.readwiseMatchesCache.clear(); this.notify([...changed]); }
    }
    /** Index one current metadata snapshot; the owner yields between bounded slices. */
    private indexSearch(path: string, fm: Frontmatter) {
        const names = (value: unknown) => (Array.isArray(value) ? value : stringValue(value ?? '').split(/,(?![^[]*\]\])/u)).map(clean).map(entry => {const link = entry.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/u); return link ? clean(link[2] || link[1].split('/').pop()) : entry;}).filter(entry => entry && entry.toUpperCase() !== 'N/A' && entry !== 'Unknown');
        const topics = ([] as unknown[]).concat(fm.Topic ?? []).map(topic => names(topic)[0] ?? clean(topic)).filter(Boolean);
        const text = [fm.Title, fm.Summary, fm.Brief, ...topics, ...names(fm.Author), fm.Outlet].filter(Boolean).join(' • ').normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase();
        const words = [...new Set(text.match(/[\p{L}\p{N}]+/gu) ?? [])];
        this.readwiseSearch.set(path, {text, topics, words});
        for (const [map, keys] of [[this.readwiseWords, words], [this.readwiseTopics, topics]] as const) for (const key of keys) { let paths = map.get(key); if (!paths) map.set(key, paths = new Set()); paths.add(path); }
    }
    private change(file: TAbstractFile, oldPath = file.path, deleted = false) {
        if (this.disposed) return;
        const wasPublic = !outsideIndex(oldPath);
        const isPublic = !outsideIndex(file.path);
        if (!wasPublic && !isPublic) return;
        const affected = new Set<string>();
        if (wasPublic) affected.add(oldPath);
        if (isPublic) affected.add(file.path);
        if (wasPublic) {
            if (this.started && (deleted || oldPath !== file.path)) {
                for (const path of this.under(oldPath)) {
                    const record = this.records.get(path)!;
                    // A late event for the old handle can arrive after its replacement was indexed.
                    if (record.file === file || this.app.vault.getAbstractFileByPath(path) !== record.file) {
                        this.remove(path);
                        affected.add(path);
                    }
                }
            }
        }
        if (this.started && isPublic && !deleted) {
            const visit = (node: TAbstractFile) => {
                if (outsideIndex(node.path)) return;
                if (node instanceof TFile && node.extension === 'md') {
                    if (this.app.vault.getAbstractFileByPath(node.path) === node) this.upsert(node);
                    affected.add(node.path);
                } else if (node instanceof TFolder) node.children.forEach(visit);
            };
            visit(file);
        }
        // Playlist roles and names can change without a title metadata event.
        for (const path of affected) {
            const games = this.scopedFolderPath('game');
            if (games !== null && (inPath(path, FOLDERS.game + '/Playlists') || (games && inPath(path, games + '/Playlists')))) this.rowLists.delete('game');
            if (inPath(path, (this.scopedFolderPath('tv') ?? FOLDERS.tv) + '/Playlists')) this.rowLists.delete('tv');
        }
        this.invalidate([...affected]);
    }
    /** The indexed notes at `path` or under it (a note, or a folder's notes at any depth). */
    private under(path: string): string[] {
        const out = this.records.has(path) ? [path] : [];
        for (const [folder, paths] of this.byFolder) if (folder === path || folder.startsWith(path + '/')) out.push(...paths);
        return out;
    }
    private assertReady() { if (!this.isReady) throw new Error(this.disposed ? 'Library: index disposed' : 'Library: index is not ready'); }
    private playlistNames(row: MediaRow, medium: 'tv' | 'game', directory: string) {
        const names = new Set<string>(), value = row.frontmatter.Playlists;
        for (const link of Array.isArray(value) ? value : [value]) {
            if (typeof link !== 'string') continue;
            const file = playlistTarget(this.app, link, row.file.path);
            if (!file || this.app.vault.getFileByPath(file.path) !== file) continue;
            const parent = folderOf(file.path);
            const legacy = medium === 'game' && parent === FOLDERS.game + '/Playlists' && parent !== directory;
            if (parent !== directory && !legacy) continue;
            const target = this.records.get(file.path);
            // An older playlist may have an explicit link from the chosen title.
            // Resolve just that link without indexing any of its siblings.
            const fm = target?.file === file ? target.fm : legacy && this.options.selectedOnly && !outsideIndex(file.path)
                ? this.rawFrontmatter(file) : null;
            if (!fm || isTrackingFrontmatter(fm) || fm.jack_preview_of || !playlistDestinationRole(fm, medium)) continue;
            if (medium === 'game') {
                const source = fm['Playlist Source Folder'];
                if (source !== undefined && source !== folderOf(directory)) continue;
                if (parent !== directory && !(parent === FOLDERS.game + '/Playlists' && source === folderOf(directory)
                    && stringValue(fm['Media Type']).trim().toLowerCase() === 'game'
                    && ['explicit', 'curated'].includes(stringValue(fm['Playlist Kind']).trim().toLowerCase()))) continue;
            } else if (fm['Playlist Source Folder'] !== undefined && fm['Playlist Source Folder'] !== folderOf(directory)) continue;
            names.add(file.basename);
        }
        return [...names];
    }
    /** Invalidated synchronously, before the batched changed event. */
    watchRowList(medium: Medium) {
        const list = this.rowLists.get(medium);
        return () => !!list && this.rowLists.get(medium) === list;
    }
    rows(medium: Medium): MediaRow[] {
        this.assertReady();
        if (!(medium in FOLDERS)) throw new Error('Library: unknown medium');
        const root = this.scopedFolderPath(medium);
        if (root === null) return [];
        let rows = this.rowLists.get(medium);
        if (!rows) { rows = [...this.byMedium.get(medium)?.values() ?? []].sort((a, b) => this.orderOf(a.file) - this.orderOf(b.file)); this.rowLists.set(medium, rows); }
        // Bulk defensive metadata copies keep immutable scalar payloads and live file identities.
        const frontmatter = copyMetadata(rows.map(row => row.frontmatter));
        const directory = (root ?? FOLDERS[medium]) + '/Playlists';
        // Movie projections may themselves be arrays/objects. Reuse the defensive
        // metadata values so these fields cannot leak the index's internal snapshot.
        return rows.map((row, i) => ({...row, frontmatter: frontmatter[i],
            ...((medium === 'tv' || medium === 'game') && row.frontmatter.Playlists != null
                ? {playlists: this.playlistNames(row, medium, directory)} : {}),
            ...(medium === 'movie' ? {year: frontmatter[i].Year ?? '', status: frontmatter[i].Status} : {})}));
    }
    indexedRecords(include: (file:TFile)=>boolean = ()=>true): Array<{file:TFile;fm:Frontmatter}> {this.assertReady();return [...this.records.values()].filter(record=>this.admitsPath(record.file.path) && include(record.file)).map(record=>({file:record.file,fm:cloneFm(record.fm)}));}
    /** Compatibility for Read next's article projection during the tracking handoff. */
    articles(): readonly {file: TFile; fm: Frontmatter}[] { return []; }
    /** API v1 compatibility: local Book rows only. */
    readwise(topicNames: string[] = []): ReadwiseRow[] {
        this.assertReady();
        this.readwiseList ??= [...this.readwiseFiles.values()].sort((a, b) => this.orderOf(a.file!) - this.orderOf(b.file!));
        return this.readwiseList.map(row => ({...row, authors: [...row.authors], topics: [...row.topics], tags: [...row.tags], linked: row.topics.some(topic => topicNames.includes(topic))}));
    }
    /** Preserve Marginalia word boundaries, topics, and ordering for local Book matches. */
    private readwiseCandidates(terms: string[], topicNames: string[], sourcePath: string): ReadwiseMatch[] {
        this.assertReady();
        // Never synchronously finish indexing or cache a partial result on a note render.
        if (this.unsearched.size) return [];
        const key = JSON.stringify([terms, topicNames, sourcePath]);
        let result = this.readwiseMatchesCache.get(key);
        if (!result) {
            const fold = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase();
            const matchers = terms.map(term => {const literal = fold(term); return {term, literal, simple: /^[\p{L}\p{N}]+$/u.test(literal), postings: this.readwiseWords.get(literal), re: new RegExp('(^|[^\\p{L}\\p{N}])' + literal.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&') + '($|[^\\p{L}\\p{N}])', 'u')};});
            // A boundary-matched term beginning with a word must contain that exact
            // first word. Postings narrow the scan; the original regex remains
            // authoritative for phrases, punctuation and Unicode boundaries.
            const candidates = new Set<string>();
            let fullScan = false;
            for (const {literal} of matchers) {
                const word = literal.match(/^[\p{L}\p{N}]+/u)?.[0];
                if (!word) { fullScan = true; break; }
                for (const path of this.readwiseWords.get(word) ?? []) candidates.add(path);
            }
            for (const topic of topicNames) for (const path of this.readwiseTopics.get(topic) ?? []) candidates.add(path);
            result = [];
            for (const path of fullScan ? this.readwiseSearch.keys() : candidates) {
                const search = this.readwiseSearch.get(path)!;
                if (path === sourcePath) continue;
                const linked = search.topics.some(topic => topicNames.includes(topic));
                const hits = matchers.filter(({literal,re,simple,postings}) => simple ? postings?.has(path) : search.text.includes(literal) && re.test(search.text)).map(({term}) => term);
                if (linked || hits.length) { const record = this.records.get(path)!; result.push({note:record.file,fm:record.fm,linked,hits,book:record.readwise!.kind === 'book'}); }
            }
            if (!this.readwiseTreeOrder) {
                this.readwiseTreeOrder = new Map();
                const visit = (node: TAbstractFile | null) => {if (node instanceof TFile) this.readwiseTreeOrder!.set(node.path,this.readwiseTreeOrder!.size); else if (node instanceof TFolder) node.children.forEach(visit);};
                visit(this.app.vault.getAbstractFileByPath(FOLDERS.book));
            }
            if (!this.readwiseDateOrder) {
                const dates = [...new Set([...this.readwiseFiles.keys()].map(path => stringValue(this.records.get(path)!.fm['Date Last Read'] ?? '')))];
                dates.sort((a,b) => a.localeCompare(b));
                this.readwiseDateOrder = new Map();
                let rank = 0;
                dates.forEach((date,i) => { if (i && dates[i-1].localeCompare(date)) rank++; this.readwiseDateOrder!.set(date,rank); });
            }
            result = result.map(row => ({row, linked: Number(row.linked), hits: row.hits.length,
                date: this.readwiseDateOrder!.get(stringValue(row.fm['Date Last Read'] ?? ''))!,
                order: this.readwiseTreeOrder!.get(row.note.path) ?? Infinity}))
                .sort((a,b) => b.linked-a.linked || b.hits-a.hits || b.date-a.date || a.order-b.order)
                .map(entry => entry.row);
            if (this.readwiseMatchesCache.size >= 16) this.readwiseMatchesCache.delete(this.readwiseMatchesCache.keys().next().value!);
            this.readwiseMatchesCache.set(key,result);
        }
        return result;
    }
    readwiseMatches(terms: string[], topicNames: string[], sourcePath: string): ReadwiseMatch[] {
        return this.copyMatches(this.readwiseCandidates(terms,topicNames,sourcePath));
    }
    readwiseMatchPage({terms, topics: topicNames = [], sourcePath = '', limit = 8}: ReadwisePageOptions): ReadwiseMatchPage {
        if (!Number.isInteger(limit) || limit < 0 || limit > 10000) throw new Error('Library: invalid Readwise page limit');
        const rows = this.readwiseCandidates(terms,topicNames,sourcePath);
        let counts = this.readwiseCounts.get(rows);
        if (!counts) {
            counts = Object.fromEntries(terms.map(term => [term,0]));
            for (const row of rows) for (const term of new Set(row.hits)) counts[term]++;
            this.readwiseCounts.set(rows,counts);
        }
        return {total:rows.length,counts:{...counts},matches:this.copyMatches(rows.slice(0,limit))};
    }
    private copyMatches(rows: ReadwiseMatch[]): ReadwiseMatch[] {
        // Clone metadata/hits in one traversal; keep live TFile identities outside it.
        const copies = structuredClone(rows.map(row => ({fm: row.fm, hits: row.hits})));
        return rows.map((row, i) => ({...row, ...copies[i]}));
    }
    research(source: TFile): Promise<DeepReadonly<ResearchState>> {
        this.assertReady();
        if (this.excluded(source)) return Promise.resolve({source, requests: [], request: null, status: null, dossier: null});
        const originalSource = this.options.selectedOnly ? source : this.tv.sourceOf(source);
        const sourcePath = originalSource.path;
        if (this.excluded(originalSource)) return Promise.resolve({source: originalSource, requests: [], request: null, status: null, dossier: null});
        return this.getBorrowed(`research:${sourcePath}`, [sourcePath], async () => {
            const original = this.app.vault.getFileByPath(sourcePath) ?? source;
            const dossier = await this.researchOf(original) ?? olderDossierSummary(await this.readText(original));
            return {source: original, requests: [], request: null, status: dossier ? 'complete' : null, dossier};
        });
    }
    private getBorrowed<T>(key: string, deps: string[], compute: () => Promise<T>): Promise<DeepReadonly<T>> {
        return this.get(key,deps,async () => {
            const value = await compute();
            return (this.options.freezeCachedResults ?? freezeCachedResults) ? freezeCacheGraph(value) : value as DeepReadonly<T>;
        });
    }
    /** Legacy memo interface retained; late rejection cannot evict a newer generation. */
    get<T>(key: string, deps: string[], compute: () => Promise<T>): Promise<T> {
        if (this.disposed) return Promise.reject(new Error('Library: index disposed'));
        const hit = this.cache.get(key); if (hit) return hit.value as Promise<T>;
        const value = Promise.resolve().then(() => { if (this.disposed) throw new Error('Library: index disposed'); return compute(); }), entry = {deps: [...deps], value};
        this.cache.set(key, entry);
        void value.catch(() => { if (this.cache.get(key) === entry) this.cache.delete(key); });
        return value;
    }
    private async readAdmittedText(file: TFile): Promise<string | null> {
        if (this.excluded(file)) return null;
        const path = file.path;
        const text = await this.app.vault.cachedRead(file);
        return file.path !== path || this.excluded(file) || hasTrackingSource(text) ? null : text;
    }
    private async readText(file: TFile): Promise<string> {return (await this.readAdmittedText(file)) ?? '';}
    async episodesOf(season: TFile): Promise<DeepReadonly<Episode[]>> {
        if (this.excluded(season)) return [];
        const path = season.path;
        const rows = await this.getBorrowed(`episodes:${path}`, [season.parent?.path ?? path], () => this.tv.episodesOf(season));
        return season.path !== path || this.excluded(season) || rows.some(({note}) => note && this.excluded(note)) ? [] : rows;
    }
    episodes(season: TFile): Promise<DeepReadonly<Episode[]>> { return this.episodesOf(season); }
    async showProgress(show: TFile): Promise<DeepReadonly<ShowProgress>> {
        const empty = () => ({seasons: [], watched: 0, total: 0, next: null});
        if (this.excluded(show)) return empty();
        const path = show.path;
        const progress = await this.getBorrowed(`progress:${path}`, [show.parent?.path ?? path], () => this.tv.showProgress(show));
        return show.path !== path || this.excluded(show) || progress.seasons.some(({season, episodes}) =>
            this.excluded(season) || episodes.some(({note}) => note && this.excluded(note))) ? empty() : progress;
    }
    premiseOf(file: TFile): Promise<string> { return this.excluded(file) ? Promise.resolve('') : this.get(`premise:${file.path}`, [file.path], async () => this.excluded(file) ? '' : premiseProperty(this.fm(file)) || premiseText(await this.readText(file))); }
    researchOf(file: TFile): Promise<{date: string; items: number} | null> { return this.excluded(file) ? Promise.resolve(null) : this.get(`dossier:${file.path}`, [file.path], async () => researchText(await this.readText(file))); }
    on(event: 'changed', listener: (paths: string[]) => void): () => void { if (event !== 'changed') throw new Error('Library: unknown index event'); this.batchListeners.add(listener); return () => { this.batchListeners.delete(listener); }; }
    private notify(paths: string[]) {
        if (this.disposed) return;
        for (const path of paths) this.pending.add(path);
        if (!this.flushing) this.flushing = this.schedule(() => this.flush());
    }
    private flush() {
        this.flushing = null;
        if (this.disposed || !this.pending.size) return;
        const unique = [...this.pending]; this.pending.clear();
        this.batchListeners.forEach(listener => listener(unique));
    }

    private schedule(run: () => void): () => void {
        const doc = this.app.workspace.containerEl?.ownerDocument, win = doc?.defaultView;
        if (win && typeof win.requestAnimationFrame === 'function' && doc?.visibilityState !== 'hidden') {const frame = win.requestAnimationFrame(run); return () => win.cancelAnimationFrame(frame);}
        if (typeof MessageChannel !== 'undefined') {const channel = new MessageChannel(); channel.port1.onmessage = () => {channel.port1.close(); run();}; channel.port2.postMessage(null); return () => channel.port1.close();}
        let live = true; void Promise.resolve().then(() => {if (live) run();}); return () => {live = false;};
    }

    refreshFrontmatter(paths: string[]): void {
        if (!this.isReady || this.disposed) return;
        const admitted = paths.filter(path => !outsideIndex(path));
        for (const path of admitted) {
            const file = this.app.vault.getFileByPath(path);
            if (file) this.upsert(file);
        }
        if (admitted.length) this.invalidate(admitted);
    }
    private invalidate(paths: string[]) { for (const [key, entry] of this.cache) if (entry.deps.some(dep => paths.some(path => inPath(path, dep) || inPath(dep, path)))) this.cache.delete(key); this.notify(paths); }
    dispose() {
        if (this.disposed) return; this.disposed = true;
        if (this.layoutTimer !== undefined) { this.timerWindow.clearTimeout(this.layoutTimer); this.layoutTimer = undefined; }
        this.refs.forEach(({owner, ref}) => owner.offref(ref)); this.refs = [];
        this.canceledSlices.forEach(cancel => cancel()); this.canceledSlices.clear(); this.finishReady();
        for (const paths of Object.values(this.pendingMedia)) paths.clear();
        this.cache.clear(); this.records.clear(); this.byMedium.clear(); this.readwiseFiles.clear(); this.unsearched.clear(); this.rowLists.clear(); this.readwiseList = null; this.readwiseSearch.clear(); this.readwiseWords.clear(); this.readwiseTopics.clear(); this.readwiseMatchesCache.clear(); this.readwiseCounts = new WeakMap(); this.readwiseTreeOrder = undefined; this.readwiseDateOrder = undefined; this.batchListeners.clear(); this.flushing?.(); this.flushing = null; this.pending.clear(); this.byFolder.clear();
    }
}
