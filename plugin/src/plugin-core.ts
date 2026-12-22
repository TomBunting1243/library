import {vaultCharts} from './chart-source';
import {TvAiring} from './tv-airing';
import * as obsidian from 'obsidian';
import {TFile} from 'obsidian';
import {LibraryIndex} from './lens-index';
import {ViewRunner} from './view-shim';
import {LibrarySettingTab} from './settings';
import {ModuleLoader, loadChunk, startChunks} from './module-loader';
import {TemplaterCompat, type MomentFactory} from './templater-compat';
import {createApi} from './api';
import {packagedPageActions} from './plugin-deps';
import {MediaCommandController, type CommandRunOptions} from './media-commands';
import {QueueJournal} from './queue-journal';
import {CARD_HOVER_INFO, CARD_HOVER_SOURCE} from './card-preview';
import {mountChartCard} from './chart-card';
import {captureFolderPersonal} from './folder-personal';
import {bindOwnedRoot} from './mobile-sheet';
import {headerFailed, mountPageHeader} from './page-header-entry';
import {TvController} from './tv-controller';
import {mountTvEpisodeReview} from './tv-episode-review-view';
import {BookEdits} from './book-edits';
import {GameEdits} from './game-edits';
import {MovieEdits} from './movie-edits';
import {isDashboardView} from './dashboard-names';
import {isTrackingNote} from './tracking-write-retired';
import type LibraryPlugin from './main';

type LibraryViews = typeof import('./chunks/library-views');

/**
 * The plugin's core services, in load order: settings tab, hover source, provider global, the Library and awards
 * indexes, the native view runner, media commands, the queue journal,
 * the API bridge, TV airing, and the TV, edit and Add controllers.
 */
export function startCore(plugin: LibraryPlugin) {
    plugin.settingTab = new LibrarySettingTab(plugin.app, plugin);
    plugin.addSettingTab(plugin.settingTab);
    plugin.registerHoverLinkSource(CARD_HOVER_SOURCE, CARD_HOVER_INFO);
    // Avoid competing with the host's plugin/CSS load and verified-runtime reads.
    plugin.index = new LibraryIndex(plugin.app, {
        autoStart: false,
        selectedOnly: true,
        // Let the index distinguish pending host metadata from a cached note with no properties.
        movieScope: {path: undefined, problem: 'unavailable'}
    });
    const pendingFolder = {path: undefined, problem: 'unavailable'} as const;
    plugin.index.setMediaScopes({tv: pendingFolder, book: pendingFolder, game: pendingFolder});
    // Chart blocks belong to the selected title. A block path alone never authorizes a data lookup.
    const chartNote = (file: TFile) =>
        /^Library\/(?:Movies|Video Games)\//u.test(file.path) && plugin.admitsMediaEdit(file)
        && ['movie', 'game'].includes(plugin.api?.pages.kindOf(file) ?? '');
    plugin.runner = new ViewRunner(
        plugin.app,
        () => plugin.readyPromise ?? Promise.resolve(false),
        (root, file, view, scope, input) => {
            if (view === 'tv-episode-review') {
                mountTvEpisodeReview(root, file, scope, input, plugin);
                return true;
            }
            if (plugin.api && plugin.runtimeReady && isDashboardView(view)) {
                const deps = plugin.dashboardDeps(plugin.api), path = file.path;
                let mounted: obsidian.Component | undefined;
                let active = true;
                scope.register(() => {active = false;});
                const admitted = () => active && file.path === path && !isTrackingNote(plugin.app, file);
                return loadChunk<LibraryViews>('library-views')
                    .then(async dashboards => {
                        if (admitted()) {
                            mounted = scope.addChild(new obsidian.Component());
                            await dashboards.mountDashboardView(root, file, view, input, mounted, deps);
                        }
                        return true;
                    })
                    .catch(error => {
                        // Retire any partially mounted view before replacing it with an independent error.
                        mounted?.unload();
                        if (admitted()) {
                            if (mounted) root.empty();
                            const message = root.createDiv({
                                cls: 'library-dashboard-error',
                                text: 'Library couldn’t draw this view · ' + (error instanceof Error ? error.message : 'unavailable')
                            });
                            const release = bindOwnedRoot(plugin.app, message);
                            if (release) scope.register(release);
                        }
                        return true;
                    });
            }
            if (plugin.api && ['media-chart', 'Resources/Views/media-chart'].includes(view)) {
                const {path} = file, {vault} = plugin.app;
                const scoped = plugin.requiresScopedTitle(file);
                const title = scoped ? captureFolderPersonal(plugin.app, file, () => plugin.readMediaFolderRevision(), () => !plugin.disposed) : null;
                const kind = title?.kind;
                if (kind === 'tv-show' || (scoped ? !title : !chartNote(file))) return false;
                let active = true;
                scope.register(() => {active = false;});
                const current = () => active && file.path === path && vault.getFileByPath(path) === file
                    && !isTrackingNote(plugin.app, file) && (title && kind
                        ? title.active() && plugin.index.isReady && plugin.index.isScopedMember(kind, file)
                        : !plugin.requiresScopedTitle(file) && chartNote(file));
                const chart = root.createDiv();
                const bind = (target: HTMLElement) => {
                    if (!current() || chart.parentElement !== root) return;
                    const release = bindOwnedRoot(plugin.app, target);
                    if (release) scope.register(release);
                };
                const draw = async () => {
                    if (title && !plugin.index.isReady) await plugin.index.ready;
                    if (!current()) return false;
                    return mountChartCard(
                        chart,
                        file,
                        vaultCharts(plugin),
                        cleanup => {if (active) scope.register(cleanup); else cleanup();}
                    );
                };
                void draw().then(drew => {
                    if (drew && current()) bind(chart);
                    else chart.remove();
                }, error => {
                    if (!current()) {chart.remove(); return;}
                    chart.empty();
                    bind(chart.createDiv({
                        cls: 'library-chart-foot',
                        text: 'Library couldn’t draw this chart · ' + (error instanceof Error ? error.message : 'unavailable')
                    }));
                });
                return true;
            }
            if (plugin.api && plugin.admitsBook(file)
                && /^(?:Resources\/Views\/)?media-(?:header|hero)(?:\/view\.js)?$/u.test(view)) {
                const deps = plugin.headerDeps(), actions = plugin.productionActions(file);
                if (actions && plugin.settings.productionHeader) {
                    void mountPageHeader(root, file, scope, {...deps, actions}).catch((error: unknown) => headerFailed(root, error));
                }
                return true;
            }
            return false;
        }
    );
    const readMediaFolders = () => plugin.readMediaFolderRevision();
    const active = plugin.playlistActivity();
    plugin.compat = new TemplaterCompat(
        plugin.app, obsidian, obsidian.moment as unknown as MomentFactory,
        readMediaFolders, readMediaFolders, readMediaFolders, readMediaFolders, plugin.index,
        medium => plugin.openLibrarySetup(medium),
        root => active() ? plugin.folioAppearance?.bind(root) : undefined
    );
    const compat = plugin.compat;
    plugin.register(() => compat.disposeAddMedia());
    const modules = (plugin.modules = new ModuleLoader(plugin.app));
    startChunks(modules);
    plugin.mediaCommands = new MediaCommandController({
        app: plugin.app,
        compat: plugin.compat,
        ready: () => plugin.readyPromise ?? Promise.resolve(false)
    });
    const queueJournal = new QueueJournal(plugin.app, () => !plugin.disposed);
    plugin.register(() => queueJournal.dispose());
    const bridge = createApi(
        plugin.app,
        modules,
        plugin.index,
        plugin.compat,
        () => plugin.settings,
        (id: string, options?: CommandRunOptions) => plugin.mediaCommands.run(id, options),
        packagedPageActions(plugin)
    );
    compat.bindAddProviders(() => active() ? bridge.api.providers : undefined);
    plugin.api = bridge.api;
    plugin.tvAiring = new TvAiring({
        app: plugin.app,
        scope: plugin,
        index: plugin.index,
        readMediaFolders,
        ready: () => plugin.readyPromise ?? Promise.resolve(false),
        tmdb: bridge.api.providers.tmdb,
        showProgress: file => plugin.index.showProgress(file) as Promise<import('./tv-model').ShowProgress>,
        seasonNumber: file => bridge.api.pages.seasonNumber(file)
    });
    plugin.tvAiring.start();
    plugin.tv = new TvController(plugin.app, bridge.api, () => plugin.readyPromise ?? Promise.resolve(false),
        (file, action) => plugin.scopedTvLogAction(file, action));
    plugin.addChild(plugin.tv);
    plugin.tv.registerCommands(plugin);
    plugin.bookEdits = plugin.addChild(new BookEdits(plugin.app));
    plugin.gameEdits = plugin.addChild(new GameEdits(plugin.app));
    plugin.movies = plugin.addChild(new MovieEdits(plugin.app));
    return {modules, queueJournal, bridge};
}
