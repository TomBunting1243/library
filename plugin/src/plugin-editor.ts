import {capturePosterTarget} from './scoped-current-poster';
import {vaultCharts} from './chart-source';
import {plainMediaPage} from './plain-markdown';
import {captureBookFolderScope} from './book-folder-scope';

import {completionMonthDraft, completionMonthRequests} from './completion-month';
import {registerTitleSectionJump} from './title-section-jump';
import {openNowSafely} from './library-media-commands';
import {reportError} from './error-report';
import {RECENT_KEY, recentPaths, renameRecent} from './recent-titles';
import {undoLast} from './undo-toast';
import {registerLibraryNav} from './library-nav';
import * as obsidian from 'obsidian';
import {TFile} from 'obsidian';
import {liveWidgets, refreshLiveWidgets} from './live-widgets';
import {MediaNoteBodies} from './media-note-bodies';
import {interactivePageKind} from './interactive-page-kind';
import {captureTitleDisplay} from './scoped-title-display';
import {EditorSurfaces, linkAtCursor} from './editor-surfaces';
import {editorMedia} from './editor-media';
import {captureFolderPersonal} from './folder-personal';
import {scopedTitleActions} from './scoped-title-actions';
import {LibraryEditorSuggest} from './editor-suggest';
import {createLinkDecorations} from './link-decorations';
import type {ProductionBridge} from './production-bridge';
import {MovieProductionBridge} from './production-bridge-movie';
import {tvToday} from './tv-writer';
import {ProductionEdits} from './production-edits';
import {hubTitleField} from './hub-title';
import {referenceBodyField} from './reference-body';
import {registerPersonalCommands} from './personal-commands';
import {captureReviewCommand} from './review-command';
import {capturePersonalFolderRoute} from './folder-command';
import {registerNoteCommands} from './note-commands';
import {useSourceHiding} from './source-hiding';
import type LibraryPlugin from './main';
import {movieGenreOpener} from './movie-genre';
import type {Extension} from '@codemirror/state';
import {createApi} from './api';
import {createImages} from './images';
import {ModuleLoader} from './module-loader';
import {AutoHeader} from './auto-header';

type LiveWidgetDeps = Parameters<typeof liveWidgets>[0];

/** What onload hands the commands and editor registration. */
export interface EditorContext {
    current: () => boolean;
    canCreateHub: () => boolean;
    bridge: ReturnType<typeof createApi>;
    modules: ModuleLoader;
    images: ReturnType<typeof createImages>;
    companies: LiveWidgetDeps['companies'];
    autoHeader: AutoHeader;
    autoHeaderExtension: Extension;
}

/**
 * Library's commands, the editor surfaces (Quick sheet, Log, completion month, menus, protocol handler), the editor
 * suggest, link decorations and the Live Preview widgets, registered as one deferred editor reconfiguration.
 */
export function registerEditorAndCommands(plugin: LibraryPlugin, context: EditorContext): MediaNoteBodies {
    const {current, bridge, modules, images, companies, autoHeader, autoHeaderExtension} = context;
    plugin.addCommand({
        id: 'undo-last-change',
        name: 'Undo last change',
        icon: 'undo-2',
        callback: () => {
            void undoLast();
        }
    });
    plugin.addCommand({id: 'recent-changes', name: 'Recent changes', icon: 'history', callback: () => plugin.openRecent()});
    let highlightRequest = 0, closeHighlight: (() => void) | undefined;
    plugin.register(() => {highlightRequest++; closeHighlight?.();});
    plugin.addCommand({id: 'add-book-highlight', name: 'Add book highlight', icon: 'highlighter', checkCallback: checking => {
        if (!current() || !plugin.runtimeReady) return false;
        const file = plugin.app.workspace.getActiveFile();
        if (!file || !plugin.admitsBook(file)) return false;
        if (checking) return true;
        const path = file.path, request = ++highlightRequest;
        const scope = captureBookFolderScope(plugin.app.vault, () => plugin.readMediaFolderRevision());
        const active = () => request === highlightRequest && current() && plugin.app.workspace.getActiveFile() === file
            && file.path === path && plugin.admitsBook(file);
        closeHighlight?.();
        closeHighlight = undefined;
        void import('./book-highlight-sheet').then(async ({openBookHighlight}) => {
            if (!active()) return;
            let released = false;
            const close = await openBookHighlight(plugin.app, file, path, scope, current, active, () => {
                released = true;
                if (request === highlightRequest) closeHighlight = undefined;
            });
            if (!released && active()) closeHighlight = close;
            else close();
        }).catch(() => {if (active()) new obsidian.Notice('Check this book and reopen Add book highlight.');});
        return true;
    }});

    let historyRequest = 0, closeHistory: (() => void) | undefined;
    const historyReady = () => current() && plugin.runtimeReady && !!plugin.librarySuggest && plugin.index.isReady;
    const showHistory = (timeline = false) => {
        if (!historyReady()) return;
        const request = ++historyRequest;
        const active = () => request === historyRequest && historyReady();
        closeHistory?.();
        closeHistory = undefined;
        void import('./title-history').then(({openTitleHistory}) => {
            if (active()) closeHistory = openTitleHistory(plugin, active, timeline);
        }).catch(() => {if (active()) new obsidian.Notice('Couldn’t open title history. Try again.');});
    };
    const showTimeline = () => showHistory(true);
    let savedRequest = 0, closeSaved: (() => void) | undefined;
    const showSaved = () => {
        if (!historyReady()) return;
        const request = ++savedRequest;
        const active = () => request === savedRequest && historyReady();
        closeSaved?.();
        closeSaved = undefined;
        void import('./saved-views').then(({SavedViews}) => {
            if (!active()) return;
            const sheet = new SavedViews(plugin, active, () => {if (request === savedRequest) closeSaved = undefined;});
            closeSaved = () => sheet.dispose();
            sheet.open();
        }).catch(() => {if (active()) new obsidian.Notice('Couldn’t open saved searches and playlists.');});
    };
    plugin.showSaved = showSaved;
    plugin.register(() => {
        savedRequest++;
        closeSaved?.();
        closeSaved = undefined;
        if (plugin.showSaved === showSaved) plugin.showSaved = undefined;
    });
    plugin.addCommand({id: 'browse-saved', name: 'Browse saved searches and playlists', icon: 'bookmark', checkCallback: checking => {
        if (!historyReady()) return false;
        if (!checking) showSaved();
        return true;
    }});
    plugin.showTitleHistory = showHistory;
    plugin.showTimeline = showTimeline;
    plugin.register(() => {
        historyRequest++;
        closeHistory?.();
        closeHistory = undefined;
        if (plugin.showTitleHistory === showHistory) plugin.showTitleHistory = undefined;
        if (plugin.showTimeline === showTimeline) plugin.showTimeline = undefined;
    });
    plugin.addCommand({id: 'view-title-history', name: 'View title history', icon: 'book-open', checkCallback: checking => {
        if (!historyReady()) return false;
        if (!checking) showHistory();
        return true;
    }});
    plugin.addCommand({id: 'view-timeline', name: 'View timeline', icon: 'calendar-days', checkCallback: checking => {
        if (!historyReady()) return false;
        if (!checking) showTimeline();
        return true;
    }});
    plugin.addCommand({id: 'set-up-library', name: 'Set up collections', icon: 'library',
        callback: () => {if (current()) plugin.openLibrarySetup();}});
    plugin.addCommand({
        id: 'checkup',
        name: 'Checkup',
        checkCallback: checking => {
            if (!plugin.runtimeReady || !plugin.index.isReady) return false;
            if (!checking) void plugin.openCheckup();
            return true;
        }
    });
    plugin.addCommand({
        id: 'open-now',
        name: 'Open Now',
        callback: () => {
            openNowSafely(plugin);
        }
    });
    registerLibraryNav(plugin, plugin.app, plugin.index, context.canCreateHub);
    registerTitleSectionJump(plugin, current);

    plugin.addCommand({
        id: 'search',
        name: 'Search',
        checkCallback: checking => {
            if (!plugin.runtimeReady || !plugin.librarySuggest) return false;
            if (!checking) plugin.openSearch();
            return true;
        }
    });
    plugin.editorSurfaces = new EditorSurfaces(
        plugin.app,
        modules,
        plugin.compat,
        () => plugin.readyPromise ?? Promise.resolve(false),
        () => plugin.settings,
        plugin.tv
    );
    plugin.editorSurfaces.bookFolders = () => plugin.readMediaFolderRevision();
    plugin.editorSurfaces.kindOf = file => plugin.api?.pages.kindOf(file) ?? '';
    const editorActions = (file: TFile) => {
        if (!current() || !plugin.runtimeReady) return null;
        const personal = captureFolderPersonal(plugin.app, file, () => plugin.readMediaFolderRevision(), current);
        return personal ? scopedTitleActions(plugin, file, personal) : plugin.productionActions(file);
    };
    plugin.editorSurfaces.production = editorActions;
    plugin.editorSurfaces.scopedTvEpisode = file => plugin.scopedTvEpisodeFields(file);
    plugin.addChild(plugin.editorSurfaces);
    plugin.editorSurfaces.openNow = () => plugin.openNow();
    plugin.editorSurfaces.openSearch = query => plugin.openSearch(query);
    let logRequest = 0, logPicker: import('./log-anything').LogAnythingModal | undefined;
    plugin.register(() => {
        logRequest++;
        logPicker?.dispose();
        logPicker = undefined;
    });
    plugin.editorSurfaces.openLog = () => {
        const request = ++logRequest;
        void import('./log-anything')
            .then(({LogAnythingModal, folderLogOffers}) => {
                if (!current() || request !== logRequest || !plugin.runtimeReady || !plugin.librarySuggest) return;
                logPicker?.dispose();
                const picker = new LogAnythingModal(
                    plugin.app,
                    plugin.librarySuggest,
                    () => ({
                        movie: plugin.index.rows('movie'),
                        tv: plugin.index.rows('tv'),
                        book: plugin.index.rows('book'),
                        game: plugin.index.rows('game')
                    }),
                    file => plugin.editorSurfaces.logTitle(file),
                    file => plugin.api!.pages.showProgress(file),
                    file => plugin.productionActions(file),
                    undefined,
                    () => plugin.readMediaFolderRevision(),
                    folderLogOffers(plugin, current)
                );
                picker.closed = () => {if (logPicker === picker) logPicker = undefined;};
                logPicker = picker;
                picker.open();
            })
            .catch(() => {if (current() && request === logRequest) new obsidian.Notice('Couldn’t open that · reopen it and try again');});
    };
    // FR001: dormant until the real movie-only consumer is composed; never substitute global Log.
    type MonthMovieBridge = MovieProductionBridge & {logWatchInMonth?: NonNullable<EditorSurfaces['movieCompletion']>};
    const monthBridge = (): MonthMovieBridge | undefined => plugin.movieBridge;
    plugin.editorSurfaces.movieCompletionReady = () => typeof monthBridge()?.logWatchInMonth === 'function';
    plugin.editorSurfaces.movieCompletion = (file, context) => {
        const current = monthBridge();
        if (typeof current?.logWatchInMonth !== 'function') return Promise.reject(new Error('Movie logging is unavailable'));
        return current.logWatchInMonth(file, context);
    };
    type MonthBookBridge = ProductionBridge & {logFinishedInMonth?: NonNullable<EditorSurfaces['bookCompletion']>};
    const bookMonth = (): MonthBookBridge | undefined => plugin.bookBridge;
    plugin.editorSurfaces.bookCompletionReady = () => typeof bookMonth()?.logFinishedInMonth === 'function';
    plugin.editorSurfaces.bookCompletion = (file, context) => {
        const current = bookMonth();
        if (typeof current?.logFinishedInMonth !== 'function') return Promise.reject(new Error('Book logging is unavailable'));
        return current.logFinishedInMonth(file, context);
    };
    const monthPickers = new Set<import('./log-anything').LogAnythingModal>();
    const monthRequests = completionMonthRequests(
        () => plugin.runtimeReady && !plugin.disposed && plugin.editorSurfaces.completionMonthAvailable
    );
    plugin.register(() => {
        monthRequests.cancel();
        for (const picker of monthPickers) picker.close();
        monthPickers.clear();
    });
    plugin.editorSurfaces.openCompletionMonth = context => {
        if (
            (context.medium !== 'movie' && context.medium !== 'book') ||
            !plugin.editorSurfaces.completionMonthFor(context.medium) ||
            !completionMonthDraft(context, tvToday())
        )
            return;
        const request = monthRequests.begin(context),
            surfaces = plugin.editorSurfaces;
        if (!request) return;
        const snapshot = request.context,
            current = () => request.isCurrent() && plugin.editorSurfaces === surfaces;
        for (const picker of monthPickers) picker.close();
        void import('./log-anything')
            .then(({LogAnythingModal}) => {
                if (!current() || !plugin.librarySuggest) return;
                const picker: import('./log-anything').LogAnythingModal = new LogAnythingModal(
                    plugin.app,
                    plugin.librarySuggest,
                    () => ({
                        movie: plugin.index.rows('movie'),
                        tv: plugin.index.rows('tv'),
                        book: plugin.index.rows('book'),
                        game: plugin.index.rows('game')
                    }),
                    file => surfaces.logTitle(file),
                    file => plugin.api!.pages.showProgress(file),
                    file => plugin.productionActions(file),
                    {
                        context: snapshot,
                        isCurrent: current,
                        closed: () => {
                            monthPickers.delete(picker);
                        },
                        choose: (file, month) => {
                            if (!current() || !picker.closeForCompletion())
                                return Promise.reject(new Error('Movie logging is unavailable'));
                            return surfaces.completeMonth(file, month);
                        }
                    },
                    () => plugin.readMediaFolderRevision()
                );
                monthPickers.add(picker);
                picker.open();
            })
            .catch(() => {
                if (current()) new obsidian.Notice('Couldn’t open that · reopen it and try again');
            });
    };
    registerPersonalCommands(
        plugin,
        plugin.app,
        () => plugin.readyPromise ?? Promise.resolve(false),
        plugin.editorSurfaces,
        () => plugin.runtimeReady && !plugin.disposed,
        file => plugin.productionActions(file),
        file => capturePersonalFolderRoute(plugin, file)
    );
    registerNoteCommands(plugin, plugin.app, {
        review: file => captureReviewCommand(plugin, file),
        highlight: async (file, active) => {
            const {openHighlightPicker} = await import('./slotbox-control');
            if (active()) return openHighlightPicker(plugin.app, file, plugin.slotbox, active);
        },
        folder: file => capturePersonalFolderRoute(plugin, file),
        tv: (file, action) => plugin.scopedTvLogAction(file, action),
        tvShow: file => plugin.api && plugin.scopedTvKind(file) === 'tv-show'
            ? plugin.tvLoggingBridge?.actions(plugin.headerDeps().actions, file) ?? null : null,
        tvSeason: file => plugin.api && plugin.scopedTvKind(file) === 'tv-season'
            ? plugin.tvLoggingBridge?.actions(plugin.headerDeps().actions, file) ?? null : null,
        seriesId: file => {
            const series = plugin.api?.pageModel.showOf(file);
            return series ? plugin.api?.pageModel.fmOf(series).tmdb_id : undefined;
        },
        downloadPoster: (file, kind, active) => capturePosterTarget(plugin.app, file, kind, () => plugin.readMediaFolderRevision(), active, plugin.artSources),
        art: (file, kind, role) => plugin.headerDeps().chooseArt!(file, kind, role),
        live: () => !plugin.disposed,
        readMediaFolders: () => plugin.readMediaFolderRevision(),
        production: editorActions,
        admitBook: file => plugin.admitsBook(file),
        scopedTvEpisode: file => plugin.scopedTvEpisodeFields(file),
        kindOf: file => plugin.api?.pages.kindOf(file) ?? '',
        quickSheet: file => plugin.editorSurfaces.quickSheet(file)
    });
    plugin.registerEvent(
        plugin.app.vault.on('rename', (file, from) => {
            const before = recentPaths(plugin.app.loadLocalStorage(RECENT_KEY)),
                after = renameRecent(before, from, file.path);
            if (before.length !== after.length || before.some((path, i) => path !== after[i]))
                plugin.app.saveLocalStorage(RECENT_KEY, after);
            void plugin.hidden
                .rename(from, file.path)
                .then(() => plugin.sorted.rename(from, file.path))
                .then(() => plugin.moreLikeHidden.rename(from, file.path))
                .then(() => plugin.titleWikipedia.rename(from, file.path))
                .catch(error => {
                    reportError('runtime', error);
                });
        })
    );
    plugin.register(useSourceHiding(plugin.hidden));
    {
        let previous = plugin.settings.moreLikeHidden;
        plugin.register(
            plugin.moreLikeHidden.subscribe(() => {
                const next = plugin.settings.moreLikeHidden;
                for (const path of new Set([...Object.keys(previous), ...Object.keys(next)]))
                    if (JSON.stringify(previous[path]) !== JSON.stringify(next[path])) plugin.moreLikeSession.empty.delete(path);
                previous = next;
            })
        );
    }
    plugin.registerEvent(
        plugin.app.workspace.on('file-menu', (menu, file) => {
            if (file instanceof TFile) plugin.editorSurfaces.fileMenu(menu, file);
        })
    );
    plugin.registerEvent(
        plugin.app.workspace.on('files-menu', (menu, files) => {
            if (files.every((file): file is TFile => file instanceof TFile)) plugin.editorSurfaces.filesMenu(menu, files);
        })
    );
    plugin.registerEvent(plugin.app.workspace.on('url-menu', (menu, url) => plugin.editorSurfaces.urlMenu(menu, url)));
    plugin.registerObsidianProtocolHandler('jack-library', params => {
        void plugin.editorSurfaces
            .dispatch(params, () => plugin.app.vault.getName())
            .catch(() => new obsidian.Notice("Library couldn't open that link · interface unavailable"));
    });
    const suggest = new LibraryEditorSuggest(plugin.app, plugin.index, {
        images: bridge.api.images,
        isMobile: () => obsidian.Platform.isMobile,
    });
    plugin.librarySuggest = suggest;
    plugin.registerEditorSuggest(suggest);
    plugin.register(() => suggest.dispose());
    const linkedTitle = (file: TFile) => {
        if (!current() || !plugin.runtimeReady || !plugin.index.isReady || plugin.api?.pages.isPreview(file)) return null;
        const media = editorMedia(plugin.app, file);
        return media && interactivePageKind(plugin, file) === media.kind ? media : null;
    };
    plugin.linkDecorations = createLinkDecorations({
        app: plugin.app,
        enabled: file => plugin.runtimeReady && plugin.settings.liveDecorations[obsidian.Platform.isMobile ? 'mobile' : 'desktop']
            && (!file || !plainMediaPage(plugin, file)),
        statusForPath: path => {
            const file = plugin.app.vault.getFileByPath(path),
                item = file ? linkedTitle(file) : null;
            return item ? item.status : null;
        },
        onIndexChanged: refresh => plugin.index.on('changed', () => refresh())
    });



    const liveHeights = plugin.blockHeights;
    const widgetDeps: LiveWidgetDeps = {
        movieGenre: movieGenreOpener(plugin),
        articleBook: plugin.articleBookMount,
        titleWikipedia: plugin.titleWikipediaDeps(),
        slotbox: plugin.slotbox,
        headerClass: (file, text) => autoHeader.classForLoadedSource(file, text),
        moreLike: () => plugin.moreLikeDeps(),
        app: plugin.app,
        openLens: (query, from) => plugin.openLens(query, from),
        enabled: () => plugin.runtimeReady && plugin.settings.productionHeader,
        plainMarkdown: file => plainMediaPage(plugin, file),
        kindOf: file => interactivePageKind(plugin, file),
        admitted: (file, fields) => !!interactivePageKind(plugin, file, fields),
        plays: () => plugin.playsPageDeps(),
        scopedTvKind: file => plugin.scopedTvKind(file),
        tv: () =>
            plugin.runtimeReady && plugin.index.isReady
                ? {
                      app: plugin.app,
                      actions: file => plugin.episodeActions(file),
                      seasons: file => plugin.seasonActions(file),
                      watch: plugin.episodeWatch,
                      episodes: season => plugin.index.episodesOf(season),
                      progress: show => plugin.index.showProgress(show) as Promise<import('./tv-model').ShowProgress>,
                      cover: file => {
                          const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
                          return images.display(fm.display_cover ?? fm.Cover ?? fm.cover ?? fm.poster_url, 'cover', file.path);
                      },
                      isMobile: () => obsidian.Platform.isMobile
                  }
                : null,
        companies,
        renderBlocks: () => plugin.settings.renderBlocks,
        connections: {
            readMediaFolders: () => plugin.readMediaFolderRevision(),
            app: plugin.app,
            index: plugin.index,
            search: () => plugin.librarySuggest,
            edits: new ProductionEdits(plugin.app),
            canCurate: file => !plugin.declaresBook(file),
            kindOf: file => plugin.api?.pages.kindOf(file) ?? '',
            cover: file => {
                const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
                return images.display(fm.display_cover ?? fm.Cover ?? fm.cover ?? fm.poster_url, 'cover', file.path);
            },
            isMobile: () => obsidian.Platform.isMobile,
            productionActions: file => plugin.productionActions(file)
        },
        cover: file => {
            const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
            return images.display(fm.display_cover ?? fm.Cover ?? fm.cover ?? fm.poster_url, 'cover', file.path);
        },
        isMobile: () => obsidian.Platform.isMobile,
        chart: vaultCharts(plugin),
        height: key => liveHeights.get(key),
        remember: (key, h) => liveHeights.set(key, h)
    };
    const bodies = plugin.addChild(new MediaNoteBodies({
        app: plugin.app,
        connections: widgetDeps.connections,
        movieGenre: file => captureTitleDisplay(plugin, file) ? undefined : widgetDeps.movieGenre?.(file),
        kind: file => {
            if (!current() || !widgetDeps.enabled() || !plugin.index.isReady || !autoHeader.willDraw(file)) return '';
            return plugin.scopedTvKind(file) || captureTitleDisplay(plugin, file)?.kind || widgetDeps.kindOf(file);
        },
        hubMarkers: () => current() && plugin.runtimeReady && plugin.settings.renderBlocks,
        placementKind: file => {
            if (!current() || !plugin.runtimeReady || !plugin.index.isReady || !plugin.settings.renderBlocks
                || plainMediaPage(plugin, file)) return '';
            return interactivePageKind(plugin, file);
        },
        bind: root => plugin.folioAppearance?.bind(root),
        tv: () => widgetDeps.tv(),
        seasonOfEpisode: file => plugin.api?.pages.seasonOfEpisode(file) ?? null,
        showOf: file => plugin.api?.pages.showOf(file) ?? null
    }));
    plugin.refreshNoteBodies = () => bodies.refresh();
    plugin.register(() => {plugin.refreshNoteBodies = undefined;});
    const liveWidgetsExtension = liveWidgets({...widgetDeps, bodies});
    void plugin.readyPromise?.then(ok => {
        if (ok && current()) refreshLiveWidgets(plugin.app);
    });
    // Reference body hiding belongs to the header group; keep the single deferred editor reconfiguration.
    const editorExtensions = [[autoHeaderExtension, referenceBodyField, hubTitleField], plugin.linkDecorations, liveWidgetsExtension];
    window.setTimeout(() => {
        if (!current()) return;
        plugin.registerEditorExtension(editorExtensions);
    }, 0);
    plugin.addCommand({
        id: 'show-card-for-link-under-cursor',
        name: 'Show card for link under cursor',
        editorCheckCallback: (checking, editor, view) => {
            const link = linkAtCursor(editor),
                file = view.file,
                target = link && file ? plugin.app.metadataCache.getFirstLinkpathDest(link, file.path) : null;
            if (!plugin.runtimeReady || !file || !target || !linkedTitle(target))
                return false;
            if (!checking) plugin.editorSurfaces.showCard(editor, file);
            return true;
        }
    });
    return bodies;
}
