import {resolveMediaFolder} from './media-folders';
import {refreshLiveEditor} from './live-widgets';
import {hasMovieGenres} from './movie-genre';
import {isScopedMovieNote} from './movie-note-eligibility';
import {sectionProperties} from './ready-section';
import {wikipediaTitleKind} from './title-wikipedia-row';
import {plainMediaPage, sourceMode} from './plain-markdown';
import {interactivePageKind} from './interactive-page-kind';
import {RECENT_KEY, recentPaths, recordRecent} from './recent-titles';
import {isSelectedWorkPage, isWorkPlaylist} from './playlist-display';
import * as obsidian from 'obsidian';
import {registerPostProcessorQuietly} from './quiet-processors';
import {classesBeforeLoad, classesOnOpen, earlyCssClasses, settleHeldTitle} from './early-cssclasses';
import {NavigationVeil} from './navigation-veil';
import {libraryNoteNeedsWidgets} from './note-widgets';
import {hasTrackingSource, isTrackingKind, isTrackingNote} from './tracking-write-retired';
import {loadChunk} from './module-loader';
import {AutoHeader} from './auto-header';
import {captureTitleDisplay, displayHeader} from './scoped-title-display';
import {ViewPlugin} from '@codemirror/view';
import {mountPageHeader} from './page-header-entry';
import {isPublicReferenceFile} from './reference-eligibility';
import {mountReferenceHeader} from './reference-header';
import {referenceBodyProcessor} from './reference-body';
import {hubTitleProcessor} from './hub-title';
import {isTheaterFile} from './theater-model';
import {openWatchTheater} from './plugin-deps';
import type * as TheaterChunk from './theater';
import {beforeMarkdownLoad, editorViewOf} from './host-seams';
import type LibraryPlugin from './main';

export function watchTheaterChanges(plugin: Pick<LibraryPlugin, 'app' | 'register' | 'registerEvent' | 'readMediaFolderRevision'>, autoHeader: Pick<AutoHeader, 'invalidate'>) {
    // Derived Theater pages refresh only for relevant movie/place changes, once per event batch.
    let theaterRefresh = 0;
    const refreshTheaters = (path: string) => {
        // Use the same confirmed collection as the index. No saved selection means the default
        // Movies folder; an explicit selection without Movies is intentionally disconnected.
        try {
            const movies = resolveMediaFolder(plugin.app.vault, 'movie', plugin.readMediaFolderRevision().selection);
            if (!('folder' in movies) || (path !== movies.path && !path.startsWith(movies.path + '/'))) return;
        } catch {return;} // Settings may be reloading; their confirmed revision invalidates open headers.
        window.clearTimeout(theaterRefresh);
        theaterRefresh = window.setTimeout(() => autoHeader.invalidate(candidate => {
            const file = plugin.app.vault.getFileByPath(candidate);
            return !!file && isTheaterFile(plugin.app, file);
        }), 120);
    };
    plugin.registerEvent(plugin.app.metadataCache.on('changed', file => refreshTheaters(file.path)));
    plugin.registerEvent(plugin.app.vault.on('delete', file => refreshTheaters(file.path)));
    plugin.registerEvent(
        plugin.app.vault.on('rename', (file, old) => {
            refreshTheaters(old);
            refreshTheaters(file.path);
        })
    );
    plugin.register(() => window.clearTimeout(theaterRefresh));
}

/**
 * The page chrome on Library notes: the header that draws itself, Theater refreshes, episode invalidation, the
 * reference body and early cssclasses, the navigation veil, recent titles, and title presentation.
 */
export function registerPageChrome(plugin: LibraryPlugin) {
    const selectedWorkPage = (file: obsidian.TFile) => plugin.settings.productionHeader
        && isSelectedWorkPage(plugin.app, file, () => plugin.readMediaFolderRevision());
    // A Work playlist remains a page if Movies is reassigned to its directory.
    // The page's controls and Quick note each require their own write permission.
    const scopedTitle = (file: obsidian.TFile) => plugin.requiresScopedTitle(file)
        && !(file.path.startsWith('Library/Movies/Playlists/')
            && isWorkPlaylist(plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, file.path));
    const eligible = (file: obsidian.TFile) => {
        if (!plugin.runtimeReady || !plugin.settings.productionHeader || plugin.settings.plainMarkdown
            || plugin.disposed || isTrackingNote(plugin.app, file)) return false;
        if (isTheaterFile(plugin.app, file) || isPublicReferenceFile(plugin.app, file)) return true;
        const kind = interactivePageKind(plugin, file);
        if (!kind) return false;
        if (kind === 'playlist' || kind.startsWith('tv-') || kind === 'book') return true;
        if (scopedTitle(file)) return !!captureTitleDisplay(plugin, file);
        return plugin.api?.pages.kindOf(file) === kind && !!plugin.bridgeFor(kind, file.path);
    };
    const ownsPage = (path: string) => {
        const file = plugin.app.vault.getFileByPath(path);
        return !!file && eligible(file);
    };
    const autoHeader = plugin.addChild(
        new AutoHeader({
            app: plugin.app,
            bindAppearance: root => plugin.folioAppearance?.bind(root),
            heights: plugin.blockHeights,
            plainMarkdown: file => plainMediaPage(plugin, file),
            adoptedClass: file => (isTheaterFile(plugin.app, file) ? 'library-theater-adopted' : undefined),
            eligible,
            mount: async (root, file, scope, sources) => {
                if (!eligible(file)) return;
                if (isPublicReferenceFile(plugin.app, file)) {
                    const deps = plugin.headerDeps();
                    mountReferenceHeader(root, file, {
                        app: plugin.app,
                        images: deps.images,
                        kindOf: f => plugin.api?.pages.kindOf(f) ?? '',
                        deleteNote: f => deps.actions.deleteNote(f)
                    });
                    return;
                }
                if (isTheaterFile(plugin.app, file))
                    return loadChunk<typeof TheaterChunk>('theater').then(m =>
                        eligible(file) && isTheaterFile(plugin.app, file) ? m.mountTheaterHeader(root, file, scope, {
                            app: plugin.app,
                            readMediaFolders: () => plugin.readMediaFolderRevision(),
                            openTheater: (movie, ...args) => openWatchTheater(plugin, movie, ...args),
                            logWatch: (movie, theater, back, draft) => {
                                if (!plugin.movieBridge) throw new Error('Movie logging is unavailable');
                                return plugin.movieBridge.logWatchAt(movie, theater, back, draft);
                            }
                        }) : undefined
                    );
                if (isTrackingKind(plugin.api?.pages.kindOf(file)) || !plugin.admitsMediaEdit(file)) return;
                if (selectedWorkPage(file) && plugin.api?.pages.kindOf(file) === 'playlist') {
                    return mountPageHeader(root, file, scope, {...plugin.headerDeps(), chooseArt: undefined, allowDelete: false});
                }
                const display = captureTitleDisplay(plugin, file);
                if (display) return mountPageHeader(root, file, scope, displayHeader(file, display, plugin.headerDeps()));
                const deps = plugin.headerDeps(), actions = plugin.productionActions(file);
                if (plugin.declaresBook(file) && !actions) return;
                // Follow exactly the guides and episode notes the page model used.
                const watch = (note: obsidian.TFile | null) => {
                    if (note && note !== file) sources.add(note.path);
                    return note;
                };
                const pages: typeof deps.pages = async () => {
                    const model = await deps.pages();
                    const guides = new Set<obsidian.TFile>();
                    const folders = new Set<obsidian.TFolder>();
                    const follow = (season: obsidian.TFile) => {
                        watch(season);
                        guides.add(season);
                        if (season.parent) folders.add(season.parent);
                        sources.joins ??= candidate => {
                            if (!candidate.parent || !folders.has(candidate.parent) || model.kindOf(candidate) !== 'tv-episode') return false;
                            const parent = model.seasonOfEpisode(candidate);
                            return !!parent && guides.has(parent);
                        };
                    };
                    return {
                        ...model,
                        showOf: f => watch(model.showOf(f)),
                        episodesOf: async season => {
                            follow(season);
                            const episodes = await model.episodesOf(season);
                            for (const episode of episodes) watch(episode.note);
                            return episodes;
                        },
                        showProgress: async show => {
                            watch(show);
                            const progress = await model.showProgress(show) as import('./tv-model').ShowProgress;
                            for (const {season, episodes} of progress.seasons) {
                                follow(season);
                                for (const episode of episodes) watch(episode.note);
                            }
                            return progress;
                        }
                    };
                };
                if (!file.path.startsWith('Library/TV/') || scopedTitle(file)) {
                    const tv = plugin.tvLoggingBridge, kind = plugin.scopedTvKind(file);
                    if (tv && (kind === 'tv-show' || kind === 'tv-season' || kind === 'tv-episode')) {
                        return mountPageHeader(root, file, scope, {
                            ...deps, actions: tv.actions(deps.actions, file), chooseArt: undefined, allowDelete: false,
                            pages: async () => {
                                const model = await pages();
                                return {...model, kindOf: candidate => candidate === file ? kind : model.kindOf(candidate)};
                            }
                        });
                    }
                    if (scopedTitle(file) || (!actions && !file.path.startsWith('Library/'))) return;
                }
                return mountPageHeader(
                    root,
                    file,
                    scope,
                    {...deps, pages, actions: actions ?? deps.actions}
                );
            },
            ready: () => plugin.runtimeReady && Boolean(plugin.api),
            likely: () => false
        })
    );
    (plugin as unknown as {autoHeader?: AutoHeader}).autoHeader = autoHeader;
    plugin.register(plugin.watchMediaFolderRevision(() => queueMicrotask(() => {
        if (plugin.disposed || !plugin.runtimeReady) return;
        plugin.refreshMediaPages?.();
        // Invalidate open media and theater headers, including a folder that was
        // assigned at startup and is no longer returned by the current index.
        autoHeader.invalidate(path => {
            const file = plugin.app.vault.getFileByPath(path);
            return !file || !isPublicReferenceFile(plugin.app, file);
        });
        autoHeader.schedule();
    })));


    const autoHeaderExtension = ViewPlugin.define(() => {
        autoHeader.schedule();
        let loaded = false;
        return {
            update: (update: {docChanged: boolean}) => {
                if (update.docChanged && !loaded) {
                    loaded = true;
                    autoHeader.schedule();
                }
            }
        };
    });
    watchTheaterChanges(plugin, autoHeader);

    registerPostProcessorQuietly(plugin, referenceBodyProcessor(plugin.app), () => false);
    registerPostProcessorQuietly(plugin, hubTitleProcessor, () => false);

    registerPostProcessorQuietly(plugin, earlyCssClasses(plugin.app, ownsPage), () => false);
    // 0.1.46: a tab swapping Library notes is drawn hidden until the new page holds still (navigation-veil.ts).
    const veil = new NavigationVeil({applies: (_from, to) => ownsPage(to), settle: settleHeldTitle});
    plugin.register(() => veil.clear());
    plugin.registerEvent(
        plugin.app.workspace.on('file-open', file => {
            const tracking = file && isTrackingNote(plugin.app, file);
            if (file)
                plugin.app.workspace.iterateAllLeaves(leaf => {
                    if (leaf.view instanceof obsidian.MarkdownView && leaf.view.file === file) {
                        const native = autoHeader.updatePresentation(leaf.view, file);
                        veil.loading(leaf.view, file, !tracking && !native);
                        if (tracking) autoHeader.beforeLoad(leaf.view, file);
                    }
                });
            classesOnOpen(plugin.app, file, f => autoHeader.willDraw(f));
            if (file && !tracking && eligible(file)) {
                const before = recentPaths(plugin.app.loadLocalStorage(RECENT_KEY)),
                    after = recordRecent(before, file.path);
                if (before.length !== after.length || before.some((path, i) => path !== after[i]))
                    plugin.app.saveLocalStorage(RECENT_KEY, after);
            }
        })
    );
    plugin.register(
        beforeMarkdownLoad((view, file) => {
            const tracking = isTrackingNote(plugin.app, file);
            autoHeader.beforeLoad(view, file);
            const native = sourceMode(view) || plainMediaPage(plugin, file);
            veil.loading(view, file, !tracking && !native);
            classesBeforeLoad(plugin.app, view, file, eligible(file));
        })
    );
    const needsLibrary = (text: string, path: string) => {
        if (!text.includes('```library') && !ownsPage(path)) return false;
        // Refresh an already-open custom Movie at startup from its existing source, without scanning its folder.
        const genres = !path.startsWith('Library/') && plugin.settings.mediaFolders?.paths.movie === path.slice(0, path.lastIndexOf('/'))
            && /^## Details\s*$/mu.test(text) && hasMovieGenres(text) && isScopedMovieNote(sectionProperties(text) ?? {}, path);
        const kind = !path.startsWith('Library/') && plugin.settings.mediaFolders && /^## (?:Details|Credits)\s*$/mu.test(text)
            && wikipediaTitleKind(path, sectionProperties(text));
        const folder = kind && plugin.settings.mediaFolders?.paths[kind === 'tv-show' ? 'tv' : kind];
        const wiki = folder && path.startsWith(folder + '/') && (kind === 'tv-show' ? /^## Credits\s*$/mu : /^## Details\s*$/mu).test(text);
        if (!(wiki || genres || text.includes('```library') || libraryNoteNeedsWidgets(text, path))) return false;
        // The mode change already rerendered these leaves. They deliberately
        // have no Library section stamps for the quiet reload check to find.
        const file = plugin.settings.plainMarkdown && plugin.app.vault.getFileByPath(path);
        return !file || !plainMediaPage(plugin, file);
    };
    return {autoHeader, autoHeaderExtension, needsLibrary};
}

/** Loading, external settings snapshots and successful local edits converge here.
 * Keep the existing MarkdownView and its buffer, history, caret and scroll anchor. */
export function registerPlainMarkdown(plugin: LibraryPlugin, header: AutoHeader, refreshBlocks: () => void) {
    // Update the existing cards, including popouts, without re-rendering the
    // Markdown view, losing a draft or waiting for the next metadata event.
    const titles = new Map<HTMLElement, () => void>();
    plugin.bindMediaTitle = (element, update) => {
        const sync = () => {
            element.toggleClass('is-inline-title-only', plugin.settings.showMediaTitles === false);
            update(plugin.settings);
        };
        titles.set(element, sync);
        sync();
        return () => {
            titles.delete(element);
            element.removeClass('is-inline-title-only');
        };
    };
    let previousHeader = plugin.settings.productionHeader;
    let previousRender = plugin.settings.renderBlocks;
    let previous: Pick<LibraryPlugin['settings'], 'plainMarkdown' | 'mediaFolders'> = {plainMarkdown: false, mediaFolders: plugin.settings.mediaFolders};
    const refresh = () => {
        if (plugin.disposed || !plugin.runtimeReady) return;
        titles.forEach(sync => sync());
        plugin.refreshNoteBodies?.();
        const {plainMarkdown, mediaFolders, productionHeader} = plugin.settings, before = previous;
        const headerChanged = previousHeader !== productionHeader;
        const foldersChanged = JSON.stringify(before.mediaFolders) !== JSON.stringify(mediaFolders);
        const plainChanged = before.plainMarkdown !== plainMarkdown || plainMarkdown && foldersChanged;
        const renderChanged = previousRender !== plugin.settings.renderBlocks;
        if (!headerChanged && !plainChanged && !renderChanged && !foldersChanged) return;
        try {plugin.readMediaFolderRevision();} catch {return;} // Wait for a confirmed snapshot.
        previousHeader = productionHeader;
        previousRender = plugin.settings.renderBlocks;
        previous = {plainMarkdown, mediaFolders};
        for (const {view} of plugin.app.workspace.getLeavesOfType('markdown')) {
            if (!(view instanceof obsidian.MarkdownView) || !view.file) continue;
            const file = view.file;
            if (plugin.app.vault.getFileByPath(file.path) !== file) continue;
            const plain = plainMediaPage(plugin, file);
            if (plainMediaPage(plugin, file, before) === plain) {
                if (plain || (!foldersChanged && !headerChanged) || isTrackingNote(plugin.app, file)) continue;
                const active = interactivePageKind(plugin, file);
                const retained = view.containerEl.querySelector('.library-has-header,.library-live-widget,[data-library-section]');
                if (!active && !retained) continue;
                if (view.getMode() === 'source' && hasTrackingSource(editorViewOf(view)?.state.doc.toString() ?? '')) continue;
            }
            const preview = view.getMode() === 'preview' ? view.previewMode : undefined;
            // Capture both anchors before removing a header can clamp the scroll position.
            const scroll = preview?.getScroll?.();
            const editor = !preview && !sourceMode(view) ? editorViewOf(view) : null;
            const anchor = editor?.scrollSnapshot?.();
            header.updatePresentation(view, file);
            if (preview) {
                preview.rerender(true);
                if (scroll !== undefined && view.file === file && view.previewMode === preview) preview.applyScroll(scroll);
            } else if (editor?.state.field(obsidian.editorInfoField, false)?.file === file) {
                refreshLiveEditor(editor, anchor);
            }
        }
        if (plainChanged || renderChanged) refreshBlocks();
        header.schedule();
    };
    plugin.refreshMediaPages = refresh;
    plugin.register(() => {
        plugin.refreshMediaPages = undefined;
        plugin.bindMediaTitle = undefined;
        titles.clear();
    });
}
