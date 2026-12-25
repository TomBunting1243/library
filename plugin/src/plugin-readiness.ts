import {completionMonthSheet} from './completion-month';
import {reportError} from './error-report';
import {openWatchTheater} from './plugin-deps';
import * as obsidian from 'obsidian';
import {missingSelectedTvGuide} from './page-rhythm';
import {refreshViewsThatNeedUs} from './quiet-processors';
import {normalizeSettings} from './settings-model';
import {bindMediaReadScopes} from './movie-read-scope';
import {STALLED_DAYS, keepMark} from './engaged';
import {ModuleLoader, loadChunk, isModuleLoadCancellation} from './module-loader';
import {createApi} from './api';
import {digestCache, verifyRuntime} from './runtime-proof';
import {AutoHeader} from './auto-header';
import {TvProductionBridge} from './production-bridge-tv';
import {MovieProductionBridge, type MovieLogOptions} from './production-bridge-movie';
import {BookProductionBridge} from './production-bridge-book';
import {GameProductionBridge} from './production-bridge-game';
import {tvToday} from './tv-writer';
import {buildTvGuidePlan} from './tv-guide-plan';
import {ProductionEdits} from './production-edits';
import type LibraryPlugin from './main';
import {startLive} from './plugin-live';
import type {LibraryGlobal} from './main';

/** What onload hands the readiness path. */
export interface ReadinessContext {
    current: () => boolean;
    start: number;
    measure: <T>(name: string, operation: () => Promise<T>) => Promise<T>;
    bridge: ReturnType<typeof createApi>;
    modules: ModuleLoader;
    instance: LibraryGlobal;
    needsLibrary: (text: string, path: string) => boolean;
}

/**
 * The plugin's readiness promise: after layout is ready, settings and the verified runtime, provider config,
 * core modules, live services and the production bridges, then the live and sync state files.
 */
export function startReadiness(plugin: LibraryPlugin, context: ReadinessContext): Promise<boolean> {
    const {current, start, measure, bridge, modules, instance, needsLibrary} = context;
    const applyStartupFolderSnapshot = plugin.beginStartupMediaFolderSnapshot();
    return new Promise(resolve => {
        plugin.register(() => resolve(false));
        let initialized = false;
        let readinessTimer: number | undefined;
        const initialize = () => {
            if (initialized) return;
            initialized = true;
            if (readinessTimer !== undefined) window.clearInterval(readinessTimer);
            void (async () => {
                if (!current()) return false;
                plugin.readiness.layoutDelayMs = performance.now() - start;
                const [saved, verified] = await Promise.all([
                    measure('settings', () => plugin.loadData() as Promise<unknown>),
                    measure('runtimeHashes', () => verifyRuntime(plugin.app, undefined, digestCache(plugin.app)))
                ]);
                if (!current()) return false;
                if (!verified) {
                    new obsidian.Notice(
                        'Library couldn’t verify its files. Let Obsidian Sync finish, then fully close and reopen Obsidian.',
                        12000
                    );
                    return false;
                }
                const settings = normalizeSettings(saved);
                // Only the snapshot owner can publish folder settings, including on a same-instance reload.
                if (plugin.settings.mediaFolders === undefined) delete settings.mediaFolders;
                else settings.mediaFolders = plugin.settings.mediaFolders;
                plugin.settings = settings;
                // A null load can require an independent I/O check. Leave scoped discovery closed while it runs.
                const snapshot = applyStartupFolderSnapshot(saved).catch(error => reportError('runtime', error));
                if (saved !== null) await snapshot;
                if (plugin.settingTab?.containerEl.isConnected) plugin.settingTab.refresh();
                if (!current()) return false;
                await measure('coreModules', () => bridge.ready());
                if (!current()) return false;
                await measure('liveServices', () => startLive(plugin, bridge.api, current));
                if (!current()) return false;

                const bridgesStart = performance.now();
                // TV.
                plugin.productionBridge = new TvProductionBridge({
                    app: plugin.app,
                    scopedLogging: {readSelection: () => plugin.readMediaFolderRevision(), active: current},
                    edits: new ProductionEdits(plugin.app),
                    resumed: file => {
                        void plugin.sorted.set(file.path, keepMark(Date.now(), STALLED_DAYS), true).catch(error => {
                            reportError('runtime', error);
                        });
                    },
                    showProgress: file => plugin.api!.pages.showProgress(file),
                    showOf: file => plugin.api!.pages.showOf(file),
                    seasonOfEpisode: file => plugin.api!.pages.seasonOfEpisode(file),
                    seasonsOf: show => plugin.api!.pages.seasonsOf(show),
                    seasonNumber: season => plugin.api!.pages.seasonNumber(season),
                    episodesOf: season => plugin.api!.pages.episodesOf(season),
                    isAired: episode => plugin.api!.pages.isAired(episode as never),
                    guidePlan: (file, seasonOnly, scope) =>
                        buildTvGuidePlan({app: plugin.app, model: plugin.api!.pages, tmdb: plugin.api!.providers.tmdb}, file, seasonOnly, {
                            library: true, root: scope?.root, active: () => {scope?.checkCurrent(); return current();}
                        }),
                    kindOf: file => plugin.api!.pages.kindOf(file) ?? ''
                });
                // Movies.
                plugin.movieBridge = new MovieProductionBridge({
                    playlistFolder: {readSelection: () => plugin.readMediaFolderRevision(), alive: current},
                    app: plugin.app,
                    edits: new ProductionEdits(plugin.app),
                    kindOf: file => plugin.api!.pages.kindOf(file) ?? '',
                    logSheet: async (file, rewatch, theater, confirm, back, draft, options?: MovieLogOptions) => {
                        const [{openMovieLogSheet}, {finishSheet}] = await Promise.all([import('./movie-log-sheet'), import('./finish-sheet')]);
                        if (!current()) return null;
                        options?.checkForward?.();
                        return completionMonthSheet(
                            openMovieLogSheet,
                            [
                                plugin.app,
                                finishSheet,
                                plugin.api!.pageModel,
                                file,
                                rewatch,
                                tvToday(),
                                theater,
                                confirm,
                                back,
                                draft,
                                async (signal, admit) => {
                                    options?.checkForward?.();
                                    return openWatchTheater(plugin, file, signal, () => {
                                        options?.checkForward?.();
                                        return admit?.() !== false;
                                    });
                                }
                            ],
                            options
                        );
                    },
                    metadata: {
                        details: id => plugin.api!.providers.tmdb.details('movie', id),
                        search: query => plugin.api!.providers.tmdb.search('movie', query),
                        images: id => plugin.api!.providers.tmdb.images('movie', id)
                    }
                });

                const bookSheets = () => Promise.all([import('./book-sheets'), import('./finish-sheet')]);
                plugin.bookBridge = new BookProductionBridge({
                    googleBooks: {
                        configured: () => plugin.api!.providers.googleBooks.configured(),
                        volume: id => plugin.api!.providers.googleBooks.volume(id),
                    },
                    bookFolder: {readSelection: () => plugin.readMediaFolderRevision(), alive: current},
                    openLibrary: {
                        details: key => plugin.api!.providers.openLibrary.details(key),
                        document: key => plugin.api!.providers.openLibrary.document(key),
                        search: (query, options) => plugin.api!.providers.openLibrary.search(query, options),
                        isbn: isbn => plugin.api!.providers.openLibrary.isbn(isbn),
                    },
                    app: plugin.app,
                    edits: new ProductionEdits(plugin.app),
                    kindOf: file => plugin.api!.pages.kindOf(file) ?? '',
                    progressSheet: async (file, note, frontmatter) => {
                        const [{openBookProgressSheet}, {finishSheet: S}] = await bookSheets();
                        if (!current()) return null;
                        const M = plugin.api!.pageModel;
                        return openBookProgressSheet(plugin.app, S, M, file, {note, frontmatter});
                    },
                    confirmProgressSheet: async (file, frontmatter, confirm) => {
                        const [{openBookProgressSheet}, {finishSheet: S}] = await bookSheets();
                        if (!current()) return null;
                        const M = plugin.api!.pageModel;
                        return openBookProgressSheet(plugin.app, S, M, file, {note: true, frontmatter, confirm});
                    },
                    finishSheet: async (file, review, mode, confirm, monthOptions, frontmatter) => {
                        const [{openBookFinishSheet}, {finishSheet: S}] = await bookSheets();
                        if (!current()) return null;
                        const M = plugin.api!.pageModel;
                        return monthOptions === undefined
                            ? openBookFinishSheet(plugin.app, S, M, file, tvToday(), {review, mode, confirm, frontmatter})
                            : openBookFinishSheet(plugin.app, S, M, file, tvToday(), {review, mode, confirm, frontmatter}, monthOptions);
                    },
                    // The typed writer: Reading log row and Review section.
                    typed: () => true
                });
                // Games.
                plugin.gameBridge = new GameProductionBridge({
                    playlistFolder: {readSelection: () => plugin.readMediaFolderRevision(), alive: current},
                    screenshotProvider: () => current() ? plugin.api?.providers?.igdb : undefined,
                    app: plugin.app,
                    edits: new ProductionEdits(plugin.app),
                    kindOf: file => plugin.api!.pages.kindOf(file) ?? '',
                    metadata: {
                        details: id => plugin.api!.providers.igdb.details(id),
                        search: query => plugin.api!.providers.igdb.search(query)
                    },
                    playSheet: async (file, mode, context, checkBeforeOpen) => {
                        const {finishSheet: S} = await import('./finish-sheet');
                        if (!current()) return null;
                        const M = plugin.api!.pageModel;
                        const game = await modules.chunk<typeof import('./chunks/add-flows')>('add-flows');
                        if (!current()) return null;
                        checkBeforeOpen?.();
                        return game.openGameSheet(plugin.app, S, M, file, mode, tvToday(), context);
                    },
                    today: () => tvToday(),
                    alive: current
                });
                plugin.readiness.phases.productionBridges = performance.now() - bridgesStart;
                if (!current()) return false;
                plugin.runtimeReady = true;
                plugin.tvAiring?.setEnabled(plugin.settings.checkTvEpisodes === true);
                const autoHeader = (plugin as unknown as {autoHeader?: AutoHeader}).autoHeader;
                plugin.register(bindMediaReadScopes(plugin, ['movie', 'tv', 'book', 'game'], () => autoHeader?.invalidate(path => {
                    const file = plugin.app.vault.getFileByPath(path);
                    return !!file && plugin.declaresBook(file);
                })));
                plugin.readiness.readyMs = performance.now() - start;
                plugin.readiness.completed = true;
                Object.freeze(instance.api);
                bridge.bindPublication(() => current() && plugin.runtimeReady && globalThis.JackLibrary === instance);
                globalThis.JackLibrary = Object.freeze(instance);
                void plugin.index.ready
                    .then(() => {
                        if (current()) {
                            autoHeader?.schedule();
                            plugin.refreshSlotboxViews();
                            plugin.refreshNoteBodies?.();
                            refreshViewsThatNeedUs(plugin.app, needsLibrary, () => !current(), false,
                                (file, text, reading) => missingSelectedTvGuide(plugin, file, text, reading));
                        }
                    })
                    .catch(error => {
                        reportError('runtime', error);
                    });

                window.setTimeout(() => {
                    if (current())
                        for (const name of ['library-views','quick-sheet','hub-batch']) {
                            const pending = loadChunk(name);
                            void pending.catch(error => {
                                // expected: the owning loader rejected a successful import after its generation was cleared.
                                if (!isModuleLoadCancellation(error, modules, pending)) reportError('runtime', error);
                            });
                        }
                }, 1500);
                autoHeader?.schedule();
                return true;
            })()
                .then(resolve)
                .catch(() => {
                    if (current()) new obsidian.Notice('Library: foundation modules could not load');
                    resolve(false);
                });
        };
        plugin.app.workspace.onLayoutReady(initialize);
        // Mobile reload can expose layoutReady before its queued callback is delivered.
        // Defer out of onload, then use the public readiness flag without a rendered frame.
        queueMicrotask(() => {
            if (plugin.app.workspace.layoutReady) initialize();
        });
        // The flag may become ready after that microtask while the host callback is still queued.
        // A temporary registered timer observes readiness; it never waits for painted frames.
        if (!initialized)
            readinessTimer = plugin.registerInterval(
                window.setInterval(() => {
                    if (plugin.app.workspace.layoutReady) initialize();
                }, 50)
            );
    });
}
