import {watchWishlist} from './wishlist';
import {hubControls} from './document-hub';
import {runtimeText} from './page-model';
import {followedPlaylistStates, type PlaylistState} from './playlist-model';
import type {TvAiring} from './tv-airing';
import type {Thumbnails} from './thumbnails';
import {Component, TFile, type App} from 'obsidian';
import type {LibraryIndex, MediaRow} from './lens-index';
import type {Medium} from './media-lens-schemas';
import type {ImageRole} from './images';
import type {CommandRunOptions} from './media-commands';
import {dashboardViewName} from './dashboard-names';
import {onHubShelf, hubSplit, isActiveHubStatus, mediaDef, type Frontmatter} from './dashboard-media';
import {renderHub} from './dashboard-hub';
import {capturePlaylistDestination} from './playlist-model';
import {captureLifecycleScope} from './native-hub-lifecycle';
import {clearYearWrapLines, renderYearWrap} from './year-wrap-view';
import {renderHome, withTvProgress} from './home-view';
import type {HiddenStore} from './hidden-store';
import {openStalledSheet, waitingLabel, type StalledActions, type StalledEntry} from './stalled-sheet';
import {keepUntil} from './engaged';
import {HOME_MEDIA} from './home-model';
import {renderYearHeader} from './year-header';
import {renderLensWidget, lensWidgetMedium, type LensWidgetArgs} from './dashboard-lens';
import {renderLibraryLens} from './library-lens';
import {savedStore, LENS_STORE} from './saved-lenses';
import {live} from './dashboard-ui';
import {isTrackingNote} from './tracking-write-retired';
import {bookAttention, startReading} from './book-catchup-sheet';
import type {MediaFolderRevision} from './media-folders';
import {captureBookFolderScope, checkCurrentBookFolder, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {gameAttention} from './game-sort-sheet';
import {seenAttention} from './seen-sheet';
import type {SlotboxIndex} from './slotbox-note';
export {isDashboardView} from './dashboard-names';





export interface DashboardApi {
    require?<T>(path: string): Promise<T>;
    commands: {run(id: string, options?: CommandRunOptions): Promise<void>};
    pages: {kindOf(file: TFile): string; sourceOf(file: TFile): TFile; isPreview(file: TFile): boolean};
    props: {frontmatter(file: TFile | null): Frontmatter};
    images: {display(raw: unknown, role?: ImageRole, from?: string): string; local?(raw: unknown, from?: string): TFile | null};
}
export interface DashboardIndex extends Partial<Pick<LibraryIndex, 'watchRowList' | 'scopedFolderPath' | 'on' | 'isScopedMember' | 'mediaScopeRevision'>> {
    isMediaPending?(medium: Medium, verifiedPlaylist?: TFile): boolean;
    ready: Promise<void>; rows(medium: Medium): MediaRow[]; premiseOf(file: TFile): Promise<string>;
}
export interface DashboardDeps {quickSheetDeps?:import('./seen-sheet').SeenDeps['quickDeps'];openSeenTheater?:import('./seen-sheet').SeenDeps['openTheater'];active?(): boolean; track?(work: Promise<unknown>): void; slotbox?: SlotboxIndex; openListAdd?(options: {medium: Medium}): void; openLens?(query: string, from: TFile, sort?: string): void; app: App; tvAiring?: TvAiring; api: DashboardApi; index: DashboardIndex; openLog?: () => void; openTimeline?: () => void; openSearch?: () => void; openSaved?: () => void; quickSheet?: (file: TFile) => void; sorted?: HiddenStore; stalled?: StalledActions; thumbnails?: Thumbnails; opened?: (file: TFile) => void;
    openCreatedPlaylist?: import('./dashboard-hub').HubDeps['openCreatedPlaylist'];
    historySource?: import('./title-history-data').HistorySource;
    readBookFolders?: () => MediaFolderRevision;
    bindAppearance?(root: HTMLElement): (() => void) | undefined;
    watchBookFolders?(listener: () => void): () => void;
}

export function createCoverFiles(_app: App, api: DashboardApi): (file: TFile) => TFile | null {
    return file => {
        const source = api.pages.sourceOf(file), fm = api.props.frontmatter(source);
        for (const raw of [fm.display_cover, fm.Cover, fm.poster_url, fm.Image, fm.image].flatMap(value => (Array.isArray(value) ? value as unknown[] : [value]))) {
            if (api.images.display(raw, 'cover', source.path)) return api.images.local?.(raw, source.path) ?? null;
        }
        return null;
    };
}

/** media-pages coverOf: display_cover, Cover, poster_url, Image (the linked original's for previews). */
export function createCovers(_app: App, api: DashboardApi): (file: TFile) => string {
    return file => {
        const source = api.pages.sourceOf(file), fm = api.props.frontmatter(source);
        for (const raw of [fm.display_cover, fm.Cover, fm.poster_url, fm.Image, fm.image].flatMap(value => (Array.isArray(value) ? value as unknown[] : [value]))) {
            const resolved = api.images.display(raw, 'cover', source.path);
            if (resolved) return resolved;
        }
        return '';
    };
}

// Only public section names belong in the note. A thrown message can include private content.
const failed = (root: HTMLElement, name: string) => {
    const section = name === 'library-home' ? 'Home' : name === 'library-reviews' ? 'Reviews' : 'this section';
    root.empty();
    root.createDiv({cls: 'library-dashboard-error', text: `Couldn’t load ${section}. Reopen the page.`});
};
const record = (input: unknown): Record<string, unknown> => (input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {});

/** A Keep watching hold (or its Undo, or one synced from another device) changes no note, so `live` won't see it. */
const redrawOnKeep = (deps: DashboardDeps, scope: Component, root: HTMLElement, name: string, draw: () => void) => { if (deps.sorted) scope.register(deps.sorted.subscribe(() => { try { draw(); } catch { failed(root, name); } })); };

export async function mountDashboardView(root: HTMLElement, file: TFile, view: string, input: unknown, scope: Component, deps: DashboardDeps): Promise<void> {
    const name = dashboardViewName(view);
    if (!name) throw new Error('Library: not a dashboard view');
    const {app, api, index} = deps;
    const path = file.path;
    let unloaded = false;
    scope.register(() => { unloaded = true; });
    await index.ready;
    if (unloaded || file.path !== path || isTrackingNote(app, file) || deps.active?.() === false) return;
    // The block owns this root through each redraw. The Markdown around it
    // belongs to the vault, including in a split pane or popout.
    const unbind = deps.bindAppearance?.(root);
    if (unbind) scope.register(unbind);
    const args = record(input);
    const cover = createCovers(app, api);
    const {sorted, stalled} = deps;
    const heldUntil = (path: string) => (sorted ? keepUntil(sorted.keys(path)) : '');
    const watchMedia = (media: readonly Medium[], redraw: () => void, extra = (_path: string) => false, delay = 600) => {
        const roots = () => media.map(medium => {
            const current = index.scopedFolderPath?.(medium);
            return current === undefined ? mediaDef(medium).folder : current;
        });
        const gameLists = media.includes('game') && mediaDef('game').folder + '/Playlists/';
        const depends = (path: string, folders = roots()) => extra(path) || !!gameLists && path.startsWith(gameLists) || folders.some(folder => folder !== null &&
            (path === folder || path.startsWith(folder + '/') || folder.startsWith(path + '/')));
        const watchIndex = index.on?.bind(index);
        const watch = watchIndex && ((schedule: () => void) => {
            let previous = roots();
            return watchIndex('changed', paths => {
                const current = roots();
                if (previous.some((folder, i) => folder !== current[i]) || paths.some(path => depends(path, current))) schedule();
                previous = current;
            });
        });
        live(app, scope, root, depends, redraw, {delay, watch});
    };
    const canOpen = (medium: Medium, file: TFile) => index.scopedFolderPath?.(medium) === undefined
        || index.isScopedMember?.(medium, file) === true;
    const openWaiting = sorted && stalled ? (entries: StalledEntry[]) => {
        const current = entries.filter(({medium, row}) => canOpen(medium, row.file));
        if (current.length) openStalledSheet(app, current, {...stalled, sorted, cover});
    } : undefined;
    if (name === 'library-margins') {
        const {renderMargins} = await import('./margins-view');
        const {isPublicBookMargin, MarginsIndex} = await import('./margins-index');
        if (unloaded) return;
        const {slotbox, readBookFolders} = deps;
        if (!slotbox) throw new Error('Library: Slotbox unavailable');
        let child: Component | undefined, mounted: BookFolderScope | null = null;
        const current = (book: BookFolderScope): boolean => {
            if (unloaded || deps.active?.() === false) return false;
            try {checkCurrentBookFolder(app.vault, book); return true;}
            catch {return false;}
        };
        const refresh = () => {
            if (unloaded || deps.active?.() === false || mounted && current(mounted)) return;
            let book: BookFolderScope | null = null;
            try {if (readBookFolders) book = captureBookFolderScope(app.vault, readBookFolders);}
            catch { /* An unavailable or unconfirmed selection produces an empty view. */ }
            if (child && !mounted && !book) return;
            child?.unload();
            mounted = book;
            const owner = child = new Component();
            owner.load();
            const active = () => !unloaded && child === owner && deps.active?.() !== false && (!book || current(book));
            const accepts = (candidate: TFile) => !!book && isScopedBookPath(candidate.path, book)
                && isPublicBookMargin(app.metadataCache.getFileCache(candidate)?.frontmatter ?? {});
            const census = new MarginsIndex(app, {folder: book?.folder ?? null, path: book?.path ?? null, current: active});
            owner.register(() => census.dispose());
            const onFailure = () => {if (active()) failed(root, name);};
            const margins = renderMargins(root, file, {app, scope: owner, slotbox, failed: onFailure, index: census, active, accepts});
            const changed = new Set<string>();
            if (book) live(app, owner, root, path => {
                if (!isScopedBookPath(path, book)) return false;
                changed.add(path);return true;
            }, () => {margins.refresh([...changed]);changed.clear();}, {delay: 600});
            void margins.ready.catch(onFailure);
        };
        scope.register(() => child?.unload());
        if (deps.watchBookFolders) scope.register(deps.watchBookFolders(refresh));
        // Index events also cover folder moves and same-path replacements without a settings edit.
        if (index.on) scope.register(index.on('changed', refresh));
        refresh();return;
    }
    if (name === 'library-reviews') {
        const {mountReviews} = await import('./reviews-view');
        if (!unloaded) mountReviews(root, file, scope, deps, cover, () => failed(root, name));
        return;
    }
    if (name === 'media-hub') {
        const def = mediaDef(args.medium);
        const section = args.section;
        const shelf = args.shelf;
        if (shelf !== undefined && shelf !== 'active' && shelf !== 'off') throw Error('Library: unknown media hub shelf');
        if (section !== undefined && (typeof section !== 'string' || args.medium !== def.key || !Object.hasOwn(hubControls(def.key), section))) {
            throw new Error('Library: unknown media hub section');
        }
        const attention = section === undefined || section === 'attention';
        const catchUpAttention = () => {
            if (!sorted) return [];
            if (def.key === 'game') return gameAttention({app, get rows() {return index.rows('game');}, cover, sorted,
                readGameFolders: deps.readBookFolders, active: () => deps.active?.() !== false, track: work => deps.track?.(work)});
            const rows = index.rows(def.key);
            return def.key === 'book' ? bookAttention({app, rows, cover, sorted, readBookFolders: deps.readBookFolders, active: () => deps.active?.() !== false, track: work => deps.track?.(work)}) : def.key === 'movie' ? seenAttention({app, rows, cover, sorted,quickDeps:deps.quickSheetDeps, openTheater:deps.openSeenTheater, active: () => deps.active?.() !== false, track: work => deps.track?.(work)}) : [];
        };
        const waitingAttention = (rows: MediaRow[]) => {
            const waiting = hubSplit(def, rows, Date.now(), heldUntil).waiting;
            return waiting.length && openWaiting ? [{text: waitingLabel(waiting.length), open: () => openWaiting(waiting.map(row => ({row, medium: def.key})))}] : [];
        };
        const draw = () => {
            const indexed = index.rows(def.key);
            const rows = def.key === 'tv' ? withTvProgress(app, indexed, deps.readBookFolders, canOpen) : indexed;
            return renderHub(root, file, def, {app, active: () => !unloaded && deps.active?.() !== false, openCreatedPlaylist: deps.openCreatedPlaylist, openListAdd: options => deps.openListAdd?.(options), openLens: deps.openLens ? (query, sort) => deps.openLens!(query, file, sort) : undefined, rows, heldUntil, attention: attention ? [...waitingAttention(rows), ...catchUpAttention()] : undefined, cover, coverFile: createCoverFiles(app, api), thumbnails: deps.thumbnails, isPreview: f => api.pages.isPreview(f), runCommand: (id, options) => api.commands.run(id, options), quickSheet: deps.quickSheet,
            capturePlaylist: () => deps.readBookFolders && args.medium === def.key
                ? capturePlaylistDestination(app, def.key, deps.readBookFolders) : undefined,
            captureLifecycle: () => deps.readBookFolders && args.medium === def.key
                ? captureLifecycleScope(app, def.key, index, deps.readBookFolders, candidate => api.pages.isPreview(candidate)) : undefined,
            canOpen: title => canOpen(def.key, title)}, section, shelf);
        };
        draw();
        if ((def.key === 'book' || def.key === 'game') && (section === undefined || section === 'counts')) {
            scope.register(watchWishlist(app, () => {
                if (unloaded || file.path !== path || deps.active?.() === false) return;
                try {draw();} catch {failed(root, name);}
            }));
        }
        if ((section === undefined || def.key === 'book') && deps.watchBookFolders) scope.register(deps.watchBookFolders(() => {
            if (!unloaded && deps.active?.() !== false) draw();
        }));
        if (attention || section === 'counts' || section === 'now') redrawOnKeep(deps, scope, root, name, draw);
        watchMedia([def.key], () => { try { draw(); } catch { failed(root, name); } });
        return;
    }
    if (name === 'library-year') {

        const def = mediaDef(args.medium);
        const draw = () => renderYearHeader(root, file, args, {app, rows: medium => index.rows(medium), runCommand: (id, options) => api.commands.run(id, options)});
        draw();
        watchMedia([def.key], () => { try { draw(); } catch { failed(root, name); } }, path => path === file.path);
        return;
    }
    if (name === 'library-wrap') {
        const rows = () => ({movie: index.rows('movie'), tv: index.rows('tv'), book: index.rows('book'), game: index.rows('game')});
        const readRevision = () => {
            try {return deps.readBookFolders?.().revision;}
            catch {return null;}
        };
        const draw = () => {
            // A click can arrive before watchMedia redraws, even after switching away and back.
            const revision = readRevision(), generation = index.mediaScopeRevision;
            renderYearWrap(root, file, args, {app, rows, cover, historySource: deps.historySource, canOpen: (medium, target) =>
                !unloaded && deps.active?.() !== false && generation === index.mediaScopeRevision
                && revision !== null && revision === readRevision() && canOpen(medium, target)});
        };
        draw();
        watchMedia(HOME_MEDIA, () => {try {clearYearWrapLines(Number(args.year ?? file.basename.replace(/^Your /u, ''))); draw();} catch {failed(root, name);}}, path => path === file.path);
        return;
    }
    if (name === 'library-home') {

        const rows = () => ({movie: index.rows('movie'), tv: index.rows('tv'), book: index.rows('book'), game: index.rows('game')});
        const readSelection = deps.readBookFolders;
        const followed = new Set<string>();
        let releaseHome: (() => void) | undefined;
        scope.register(() => releaseHome?.());
        const currentPlaylists = () => {
            followed.clear();
            const states = followedPlaylistStates(app, sorted?.followingPaths() ?? [], readSelection);
            for (const state of states) followed.add(state.file.path);
            const pending = states.filter(state => state.next);
            if (pending.length < 2) return pending;
            // Home has always shown these in vault order, which can differ from the order of the marks.
            const byFile = new Map(pending.map(state => [state.file, state]));
            const ordered: PlaylistState[] = [];
            for (const handle of app.vault.getMarkdownFiles()) {
                const state = byFile.get(handle);
                if (state) ordered.push(state);
                if (ordered.length === pending.length) break;
            }
            return ordered;
        };
        const draw = () => {
            if (unloaded || deps.active?.() === false) return;
            let revision: number | undefined;
            if (readSelection) {
                try {revision = readSelection().revision;}
                catch { /* Pending settings cannot grant a Home write. */ }
            }
            const paths = readSelection ? new Map(index.rows('book').map(row => [row.file, row.file.path])) : undefined;
            const start = readSelection
                ? (row: MediaRow) => startReading(app, row, {
                    readSelection: () => {
                        const current = readSelection();
                        if (current.revision !== revision) throw new Error('Library: the Books folder changed; reopen Home');
                        return current;
                    },
                    active: () => !unloaded && deps.active?.() !== false && paths?.get(row.file) === row.file.path,
                })
                : (row: MediaRow) => startReading(app, row);
            releaseHome = renderHome(root, file, {app, historySource: deps.historySource, readMediaFolders: readSelection, openSearch: deps.openSearch, openSaved: deps.openSaved, followed: currentPlaylists,
                isMediaPending: index.isMediaPending?.bind(index),
                tvAiring: deps.tvAiring, rows, cover, heldUntil, openWaiting, openLog: deps.openLog, openTimeline: deps.openTimeline, runCommand: (id, options) => api.commands.run(id, options), startReading: start, canOpen, active: () => !unloaded && deps.active?.() !== false, receiptActive: () => deps.active?.() !== false});
        };
        draw();
        redrawOnKeep(deps, scope, root, name, draw);
        if (deps.tvAiring) scope.register(deps.tvAiring.onChange(() => { try { draw(); } catch { failed(root, name); } }));
        watchMedia(HOME_MEDIA, () => { try { draw(); } catch { failed(root, name); } }, path => followed.has(path));
        return;
    }
    if (name === 'media-lens') {
        const lensArgs = args as LensWidgetArgs, {key} = lensWidgetMedium(lensArgs);
        const def = mediaDef(key);
        const status = def.statuses.find(entry => entry.status === lensArgs.hubStatus);
        const inMotion = !!status && isActiveHubStatus(def, status.status);
        const rows = () => {
            const current = index.rows(key);
            if (lensArgs.hubStatus === undefined) return current;
            if (!status) return [];
            return inMotion ? hubSplit(def, current, Date.now(), heldUntil).active
                : current.filter(row => onHubShelf(row, key, status.status));
        };
        let paint = 0;
        const active = () => !unloaded && (!lensArgs.saved || deps.active?.() !== false);
        const draw = async () => { const mine = ++paint; await renderLensWidget(root, lensArgs,
            {app, rows, canOpen: file => canOpen(key, file),
                pending: () => index.isMediaPending?.(key) === true,
                unavailable: () => index.scopedFolderPath?.(key) === null}, () => mine === paint && active()); };
        const redraw = () => { draw().catch(() => { if (active()) failed(root, name); }); };
        // A queued save or removal can commit while the first read is in flight.
        if (lensArgs.saved && active()) {
            scope.register(savedStore(app).subscribe((id, entry) => { if (id === def.sheet && entry === lensArgs.saved) redraw(); }));
            // Synced legacy changes arrive through the vault, outside this App's save callbacks.
            scope.registerEvent(app.vault.on('modify', changed => { if (changed instanceof TFile && changed.path === LENS_STORE) redraw(); }));
        }
        await draw();
        if (!active()) return;
        if (inMotion) redrawOnKeep(deps, scope, root, name, redraw);
        watchMedia([key], redraw, path => path === LENS_STORE, 700);
        return;
    }
    const def = mediaDef(args.medium);
    const store = savedStore(app);
    await store.ready();
    if (unloaded) return;
    renderLibraryLens(root, file, def, args, {app, scope, rows: () => index.rows(def.key), cover, coverFile: createCoverFiles(app, api), thumbnails: deps.thumbnails, premise: f => index.premiseOf(f), runtimeText, saved: store.for(def.sheet), opened: deps.opened,
        active: () => deps.active?.() !== false,
        pending: created => index.isMediaPending?.(def.key, created) === true,
        folder: () => index.scopedFolderPath?.(def.key), folderRevision: () => index.mediaScopeRevision,
        read: deps.readBookFolders, unchanged: () => index.watchRowList?.(def.key),
        canOpen: file => canOpen(def.key, file),
        watchRows: index.on ? refresh => watchMedia([def.key], refresh, undefined, 800) : undefined});
}
