import * as obsidian from 'obsidian';
import {refreshLiveWidgets} from './live-widgets';
import {loadChunk} from './module-loader';
import {confirmDelete} from './confirm-delete';
import {ProductionEdits} from './production-edits';
import {type HeaderDeps} from './page-header';
import {createReferenceNames} from './reference-names';
import {resolveMediaFolder} from './media-folders';
import type LibraryPlugin from './main';
import {movieGenreOpener} from './movie-genre';
import type {TheaterServices} from './theater-create';
import type {OpenTheaterChild} from './watch-source';
type LibraryViews = typeof import('./chunks/library-views');

// The dependency objects the plugin hands its widgets, sheets and panels. Each reads the plugin's live state when called.

export function episodeActions(plugin: LibraryPlugin, file?: obsidian.TFile): import('./tv-page-widgets').EpisodeActions | null {
    if (!plugin.runtimeReady || !plugin.settings.productionHeader) return null;
    const bridge = plugin.tvLoggingBridge;
    if (!bridge) return null;
    const bound = file ? bridge.scopedTvTarget(file) : null;
    const legacy = !file || file.path.startsWith('Library/TV/');
    if (!legacy && !bound) return null;
    const actions = bridge.actions(plugin.headerDeps().actions, file);
    const pick = (season: obsidian.TFile, n: number) => plugin.index.episodesOf(season).then(list => {
        const ep = list.find(e => e.n === n);
        if (!ep) throw new Error('This episode isn’t in its season’s guide');
        return ep;
    });
    const episode = bound?.kind === 'tv-episode';
    const episodeFields = !file || actions.supports?.('rate', 'tv-episode');
    const seasonFields = !file || actions.supports?.('tv:season-watched', 'tv-season');
    function checkSeason(season: obsidian.TFile): void {
        if (file && file !== season) throw new Error('Library: the TV season changed');
        bound?.check();
    }
    return {
        rowField: episode && episodeFields ? actions.rowField : undefined,
        bindWatch: file && bound && (episode || bound.kind === 'tv-season')
            ? (season, shown, current) => bridge.bindRowWatch(file, season, shown, current, bound.check)
            : undefined,
        watched: !file || episode ? (target, on) => actions.tv(on ? 'watched' : 'unwatched', target) : undefined,
        rate: episodeFields ? (target, grade, shownGrade) => actions.rate(target, grade, shownGrade) : undefined,
        favorite: episodeFields ? (target, on) => actions.favorite(target, on) : undefined,
        review: !file || actions.supports?.('tv:review', 'tv-episode') ? (target, current) => actions.tv('review', target, current) : undefined,
        onSeason: {
            watched: !file || bound?.kind === 'tv-season' ? async (season, n, on) => {
                checkSeason(season);
                return bridge.seasonEpisode(season, n, {watched: on});
            } : undefined,
            rate: seasonFields ? async (season, n, grade, shown) => {
                checkSeason(season);
                return bridge.seasonEpisode(season, n, {grade: grade ?? null}, bound?.check, shown);
            } : undefined,
            favorite: seasonFields ? async (season, n, on, shown) => {
                checkSeason(season);
                return bridge.seasonEpisode(season, n, {favorite: on}, bound?.check, shown);
            } : undefined,
            review: !file || actions.supports?.('tv:review-pick', 'tv-season') ? async (season, n, shown, current) => {
                checkSeason(season);
                const ep = await pick(season, n);
                checkSeason(season);
                if (ep.note || (shown && (shown.title !== ep.title || shown.aired !== ep.aired || shown.code !== ep.code))) {
                    throw new Error('Library: the TV episode changed · reopen the action');
                }
                return bridge.reviewEpisode(season, ep, () => checkSeason(season), current);
            } : undefined
        }
    };
}

export function seasonActions(plugin: LibraryPlugin, file?: obsidian.TFile): import('./tv-page-widgets').SeasonActions | null {
    if (!plugin.runtimeReady || !plugin.settings.productionHeader) return null;
    const bridge = plugin.tvLoggingBridge;
    if (!bridge) return null;
    const actions = bridge.actions(plugin.headerDeps().actions, file);
    const can = (name: string) => actions.supports?.(name, 'tv-season') === true;
    const watched = !file || can('tv:season-mark'), dates = !file || can('tv:dates');
    if (!watched && !dates) return null;
    return {
        watched: watched ? season => actions.tv('season-mark', season) : undefined,
        finish: file && can('tv:season-finish') ? season => actions.tv('season-finish', season) : undefined,
        dates: dates ? season => actions.tv('dates', season) : undefined,
        rate: file && can('rate') ? (season, grade, shown) => actions.rate(season, grade, shown) : undefined,
        favorite: file && can('favorite') ? (season, on) => actions.favorite(season, on) : undefined,
        reviewEpisode: file && can('tv:review-pick') ? (season, current) => actions.tv('review-pick', season, current) : undefined,
    };
}

export function playsPageDeps(plugin: LibraryPlugin): import('./plays-widgets').PlaysPageDeps | null {
    if (!plugin.runtimeReady || !plugin.api) return null;
    const images = plugin.api.images;
    return {
        app: plugin.app,
        cover: file => {
            const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
            return images.display(fm.display_cover ?? fm.Cover ?? fm.cover, 'cover', file.path) ?? '';
        },
        isMobile: () => obsidian.Platform.isMobile
    };
}

export function headerDeps(plugin: LibraryPlugin, readBookFolders?: () => import('./media-folders').MediaFolderRevision,
    readGameFolders?: () => import('./media-folders').MediaFolderRevision): HeaderDeps {
    const api = plugin.api!,
        app = plugin.app;
    const playlistActive = plugin.playlistActivity();
    const unavailable = () => Promise.reject(new Error('This older Library block is unavailable.'));
    return {
        app,
        openLens: (query, from) => plugin.openLens(query, from),
        bindAppearance: root => playlistActive() ? plugin.folioAppearance?.bind(root) : undefined,
        bindTitle: (root, update) => plugin.bindMediaTitle?.(root, update),
        movieGenre: movieGenreOpener(plugin),
        heights: plugin.blockHeights,
        slotbox: plugin.slotbox,
        articleBook: plugin.articleBookMount,
        playlist: {
            active: playlistActive,
            readMovieFolders: () => plugin.readMediaFolderRevision(),
            ...(readBookFolders ? {readBookFolders} : {}),
            ...(readGameFolders ? {readGameFolders} : {}),
            register: cleanup => plugin.register(cleanup),
            providers: api.providers,
            openAdd: async (medium, playlist) => {
                if (!playlistActive()) return;
                const {openPlaylistAdd} = await import('./playlist-add');
                await openPlaylistAdd(plugin, playlistActive, medium, playlist);
            },
            sorted: plugin.sorted,
            edits: new ProductionEdits(app),
            quickSheet: file => {
                void plugin.editorSurfaces.quickSheet(file);
            },
            ready: () => refreshLiveWidgets(app)
        },
        pages: async () => ({...api.pageModel, open: (target, from) => {
            void api.pageHelpers.open(target, from);
        }}),
        images: api.images,
        chooseArt: async (file, kind, role) => {
            if (readBookFolders && kind === 'book') return false;
            const chunk = await loadChunk<LibraryViews>('library-views');
            return chunk.chooseArt(app, file, kind, role, plugin.artSources, new ProductionEdits(app, () => {}));
        },
        nextAiring: file => plugin.tvAiring.nextFact(file, new Date()),
        studio: file => plugin.companies?.studioOf(file) ?? null,
        references: createReferenceNames(app),
        actions: {
            setStatus: (file, value) => plugin.editorSurfaces.setStatus([file], value),
            rate: unavailable,
            log: unavailable,
            tv: unavailable,
            // Each production bridge supplies its own scoped editors and playlist actions.
            change: unavailable, noteControls: unavailable, addToPlaylist: unavailable, game: unavailable,
            deleteNote: file => confirmDelete(app, file, readBookFolders
                ? {readSelection: readBookFolders, alive: playlistActive} : undefined),
        }
    };
}

export async function openWatchTheater(plugin: LibraryPlugin, file: obsidian.TFile, ...[signal, admit]: Parameters<OpenTheaterChild>) {
    const path = file.path;
    const ownsSession = ProductionEdits.sessionGuard(plugin.app);
    const runtimeActive = () => !plugin.disposed && ownsSession();
    if (!runtimeActive() || signal.aborted) return null;
    const forward = ProductionEdits.forwardGuard(plugin.app, file);
    const active = () => {
        if (!runtimeActive() || signal.aborted || file.path !== path || plugin.app.vault.getFileByPath(path) !== file) return false;
        try {forward(); return admit?.() !== false;}
        catch {return false;}
    };
    if (!active()) return null;
    const tp = await plugin.compat.create('MovieTheaterUtils', file);
    const user = tp.user as unknown as Record<string, (app: obsidian.App, tp: unknown) => unknown>;
    if (!active()) return null;
    const picker = await plugin.modules.chunk<typeof import('./chunks/theater-picker')>('theater-picker');
    if (!active()) return null;
    const assertActive = () => {
        if (!active()) throw new Error('The film changed. Close and reopen this sheet.');
    };
    const receipt = await picker.openTheaterPicker(plugin.app, scopedApp => {
        assertActive();
        const services = user.MovieTheaterUtils(scopedApp, tp) as TheaterServices;
        if (typeof services?.searchTheaters !== 'function' || typeof services?.createOrUpdateTheaterNote !== 'function') {
            throw new Error('Theater creation is unavailable.');
        }
        return {
            searchTheaters: async query => {
                assertActive();
                const results = await services.searchTheaters(query);
                assertActive();
                return results;
            },
            createOrUpdateTheaterNote: async (seed, options) => {
                assertActive();
                // The creator's scoped Vault port rechecks admission at the actual write.
                return services.createOrUpdateTheaterNote(seed, options);
            }
        };
    }, signal, active, () => {
        if (!active()) return;
        const {selection} = plugin.readMediaFolderRevision();
        if (!selection) return;
        const movies = resolveMediaFolder(plugin.app.vault, 'movie', selection);
        return 'folder' in movies ? movies.path : undefined;
    });
    return active() ? receipt : null;
}

export function dashboardDeps(plugin: LibraryPlugin, api: NonNullable<typeof plugin.api>) {
    const active = plugin.playlistActivity();
    return {
        bindAppearance: (root: HTMLElement) => active() ? plugin.folioAppearance?.bind(root) : undefined,
        quickSheetDeps: (f: obsidian.TFile) => plugin.editorSurfaces.quickSheetDeps(f),
        openSeenTheater: (file: obsidian.TFile, ...args: Parameters<OpenTheaterChild>) => openWatchTheater(plugin, file, ...args),
        active,
        readBookFolders: () => plugin.readMediaFolderRevision(),
        watchBookFolders: (listener: () => void) => plugin.watchMediaFolderRevision(listener),
        track: (work: Promise<unknown>) => plugin.sortedHost.track(work),
        slotbox: plugin.slotbox,
        openListAdd: (options: {medium: import('./list-add').ListMedium}) => {
            void plugin.openListAdd(options);
        },
        openCreatedPlaylist: (file: obsidian.TFile, path: string, sameFolder: () => boolean, expected: string) => {
            const {app} = plugin;
            const current = () => active() && sameFolder() && file.path === path && app.vault.getFileByPath(path) === file
                && app.workspace.getActiveFile() === file;
            const open = async () => {
                const [{addPlaylistTitle, canAddPlaylistTitles, configuredGamePlaylistFolder}, {playlistState}] =
                    await Promise.all([import('./playlist-page'), import('./playlist-model')]);
                const playlist = plugin.headerDeps().playlist;
                if (!current() || !playlist) return;
                const cache = app.metadataCache;
                // The creation receipt owns the file. Wait briefly for its first metadata pass so the
                // regular Add route can validate the new playlist in the same way as an older note.
                const ready = await new Promise<boolean>(resolve => {
                    if (cache.getFileCache(file)?.frontmatter) {resolve(true); return;}
                    const win = activeWindow;
                    const finish = (success: boolean) => {
                        win.clearTimeout(timer);
                        cache.offref(ref);
                        resolve(success);
                    };
                    const ref = cache.on('changed', changed => {if (changed === file) finish(true);});
                    const timer = win.setTimeout(() => finish(false), 2500);
                });
                if (!current()) return;
                const page = {
                    ...playlist, app,
                    cover: (item: obsidian.TFile) => api.images.display(api.props.frontmatter(item).Cover, 'cover', item.path) ?? '',
                    runtime: (value: unknown) => typeof value === 'number' ? String(value) : '',
                };
                if (!ready || !canAddPlaylistTitles(file, page) || await app.vault.adapter.read(path) !== expected || !current()) {
                    new obsidian.Notice('Playlist created · check the note and selected folder before adding titles');
                    return;
                }
                const folder = configuredGamePlaylistFolder(file, page);
                if (folder === null) return;
                const state = playlistState(app, file, folder);
                addPlaylistTitle(state, page, current, true);
            };
            void open().catch(() => {if (current()) new obsidian.Notice('Playlist created · check the note and selected folder before adding titles');});
        },
        openLens: (query: string, from: obsidian.TFile, sort?: string) => plugin.openLens(query, from, sort),
        app: plugin.app,
        api,
        index: plugin.index,
        tvAiring: plugin.tvAiring,
        thumbnails: plugin.thumbnails,
        sorted: plugin.sorted,
        stalled: {
            setStatus: (file: obsidian.TFile, status: string) => plugin.rowStatus(file, status),
            shelve: (file: obsidian.TFile, status: string, edits: ProductionEdits) => {
                const shelve = plugin.productionActions(file)?.shelve;
                return shelve ? shelve(file, status, edits) : plugin.rowStatus(file, status);
            }
        },
        openLog: () => plugin.editorSurfaces.openLog?.(),
        openTimeline: () => plugin.showTimeline?.(),
        openSearch: () => plugin.openSearch(),
        openSaved: () => plugin.showSaved?.(),
        quickSheet: (f: obsidian.TFile) => plugin.editorSurfaces.quickSheet(f)
    };
}

/** Resolve supported command names through the current production bridge. */
export function packagedPageActions(plugin: LibraryPlugin): import('./bundled-page-helpers').PackagedPageActions {
    type Actions = import('./page-header').HeaderActions;
    type Operation = {capability: string; run(actions: Actions, file: obsidian.TFile): unknown};
    const operations = new Map<string, Operation>([
        ['Add Movie Review', {capability: 'log', run: (actions, file) => actions.log(file)}],
        ['Add Rewatch', {capability: 'log', run: (actions, file) => actions.log(file)}],
        ['Movie Quick Note', {capability: 'note:note', run: (actions, file) => actions.noteControls?.(file, 'note')}],
        ['Update Series', {capability: 'tv:update-series', run: (actions, file) => actions.tv('update-series', file)}],
        ['Set Season Status', {capability: 'tv:season-mark', run: (actions, file) => actions.tv('season-mark', file)}],
        ['Book Update Progress', {capability: 'note:progress', run: (actions, file) => actions.noteControls?.(file, 'progress')}],
        ['Game Log Session', {capability: 'game', run: (actions, file) => actions.game(file, 'session')}],
        ['Game Start Playthrough', {capability: 'game', run: (actions, file) => actions.game(file, 'start')}],
    ]);
    return {
        active: plugin.playlistActivity(),
        has: name => operations.has(name),
        run(name, file) {
            const operation = operations.get(name), actions = plugin.productionActions(file);
            const kind = plugin.api?.pages.kindOf(file);
            if (!operation || !actions || !kind || actions.supports?.(operation.capability, kind) === false) return;
            return Promise.resolve().then(() => operation.run(actions, file));
        }
    };
}
