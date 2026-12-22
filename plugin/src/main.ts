import {TvProductionBridge} from './production-bridge-tv';
import {enableDocument, previousRuntime, reserveSetup} from './first-enable';
import {startReadiness} from './plugin-readiness';
import {registerEditorAndCommands} from './plugin-editor';
import {plainMediaPage} from './plain-markdown';
import {registerPageWidgets} from './plugin-page-widgets';
import {registerPageChrome, registerPlainMarkdown} from './plugin-page-chrome';
import {registerHubViews} from './plugin-hub-views';
import {registerSheetAppearance} from './mobile-sheet';
import {LIBRARY_RUN} from './library-run';
import {captureBookFolderScope, isScopedBookNote, isScopedBookPath} from './book-folder-scope';
import {captureMediaEdit, capturePlaylistEdit, captureQueueTitle, requiresScopedTitle} from './media-edit-scope';
import {wikipediaTitleKind} from './title-wikipedia-row';
import {startCore} from './plugin-core';
import {
    dashboardDeps,
    episodeActions,
    headerDeps,
    playsPageDeps,
    seasonActions,
} from './plugin-deps';
import {creationWriter, openListAdd, productionAdd, productionAddMany} from './plugin-creation';
import {createSortedStoreHost} from './sorted-store-host';
import type {ArticleBookMount} from './article-book-ui';
import {mountLoadedArticleBook} from './article-book-lifetime';
import {formatAwareActions} from './properties-format-error';
import {quickNoteActions} from './quick-note-actions';
import {installErrorReporting, reportError} from './error-report';
import {TvAiring} from './tv-airing';
import {stringValue} from './lens';
import {clearRecentChanges, registerToastAppearance} from './undo-toast';
import {openRecentChanges, type RecentChangesSheet} from './recent-changes';
import type {ArtSources} from './art-chooser';
import * as obsidian from 'obsidian';
import {Plugin} from 'obsidian';
import {isLibraryNotePath} from './note-widgets';
import {EpisodeWatch} from './tv-page-widgets';
import {refreshLiveWidgets} from './live-widgets';
import {CompanyIndex} from './credits-widget';
import {PeopleIndex, peopleOf, type PeopleMedium} from './people-history';
import {isTrackingPath} from './tracking-fence';
import {hasTrackingSource, isTrackingKind, isTrackingNote, trackingWriteRetired} from './tracking-write-retired';
import {LibrarySearchModal} from './library-search';
import {LensSheet, lensOfQuery} from './lens-sheet';
import {LibraryIndex} from './lens-index';
import {BlockHeights, ViewHost, ViewRunner} from './view-shim';
import {DEFAULT_SETTINGS, LibrarySettings, LibrarySettingTab} from './settings';
import {registerHubSectionCommands} from './hub-section-commands';
import {normalizeSettings} from './settings-model';
import {MediaFolderSettings} from './media-folder-settings';
import {connectLibraryMotion, type LibraryMotionPreference} from './motion-preference';
import {connectFolioAppearancePreference, type FolioAppearancePreference} from './folio-appearance-preference';
import {resolveMediaFolders, type MediaFolderRevision, type MediaFolderSelection} from './media-folders';
import {ModuleLoader, loadChunk} from './module-loader';
import {bindFinishDateDefault} from './finish-date-default';
import {bindWishlist, refreshWishlist} from './wishlist';
import {bindDocumentDefaults} from './document-defaults';
import {TemplaterCompat} from './templater-compat';
import {createApi} from './api';
import {MediaCommandController} from './media-commands';
import {resetQueueAllocations} from './status-change';
import {Thumbnails} from './thumbnails';
type LibraryViews = typeof import('./chunks/library-views');
import {EditorSurfaces} from './editor-surfaces';
import {LibraryEditorSuggest} from './editor-suggest';
import {createLinkDecorations} from './link-decorations';
import {NOW_VIEW, type NowDependencies} from './now-view';
import type {ProductionBridge} from './production-bridge';
import {MovieProductionBridge} from './production-bridge-movie';
import {ProductionEdits} from './production-edits';
import {type HeaderDeps, type HeaderActions} from './page-header';
import {TvController} from './tv-controller';
import {BookEdits} from './book-edits';
import {GameEdits} from './game-edits';
import {MovieEdits} from './movie-edits';
import {attachFileMenu} from './file-menu';
import {HiddenStore} from './hidden-store';
import {rerenderReading} from './host-seams';
import {SlotboxIndex} from './slotbox-note';
import {registerLibraryBlocks} from './library-blocks';
import {registerLibraryMediaCommands} from './library-media-commands';

export type LibraryGlobal = {version: string; api: {v1: ReturnType<typeof createApi>['published']}};
declare global {
    var JackLibrary: LibraryGlobal | undefined;
}

export default class LibraryPlugin extends Plugin {

    productionBridge?: ProductionBridge;
    movieBridge?: MovieProductionBridge;
    bookBridge?: ProductionBridge;
    gameBridge?: import('./production-bridge-game').GameProductionBridge;
    /** The production bridge whose medium and verification cover this note (TV, movies). */
    readonly quickNoteSectionVersion = 1;
    readonly slotbox = new SlotboxIndex(this.app);
    motionPreference?: LibraryMotionPreference;
    private appearancePreference?: FolioAppearancePreference;
    /** One preference per app session. Opening a sheet must not read device storage. */
    get folioAppearance(): FolioAppearancePreference | undefined {
        if (this.disposed) return;
        if (!this.appearancePreference) {
            const preference = connectFolioAppearancePreference(this.app, 'jack-library');
            this.appearancePreference = preference;
            this.register(() => {
                if (this.appearancePreference === preference) this.appearancePreference = undefined;
                preference.dispose();
            });
        }
        return this.appearancePreference;
    }
    /** Share one metadata listener across episode lists and the corresponding season cards. */
    readonly episodeWatch = new EpisodeWatch(file =>
        this.api?.pages.kindOf(file) === 'tv-episode' ? this.api.pages.seasonOfEpisode(file) : null);

    readonly blockHeights = new BlockHeights({
        load: () => {
            try {
                return this.app.loadLocalStorage('jack-library-block-heights') as unknown;
            } catch {
                return null;
            }
        },
        save: value => {
            try {
                this.app.saveLocalStorage('jack-library-block-heights', value);
            } catch {
                /* best effort */
            }
        }
    });
    /** Row actions use the same title checks and writer as the note header. */
    rowStatus(file: obsidian.TFile, status: string): Promise<unknown> {
        if (!this.admitsMediaEdit(file) || this.requiresScopedTitle(file)) return Promise.reject(new Error('Library: check the selected media folder'));
        if (this.declaresBook(file)) {
            const actions = this.productionActions(file);
            return actions ? actions.setStatus(file, status) : Promise.reject(new Error('Library: this Book is outside the selected folder'));
        }
        const bridge = this.api ? this.bridgeFor(this.api.pages.kindOf(file) ?? '', file.path) : undefined;
        return bridge
            ? Promise.resolve(formatAwareActions(this.app, bridge.actions(this.headerDeps().actions, file)).setStatus(file, status))
            : this.editorSurfaces.setStatus([file], status);
    }
    declaresBook(file: obsidian.TFile): boolean {
        return !isTrackingPath(file.path) && !file.path.toLowerCase().endsWith('/resume_session.md') && isScopedBookNote(this.app.metadataCache.getFileCache(file)?.frontmatter ?? {});
    }
    admitsBook(file: obsidian.TFile): boolean {
        if (!this.runtimeReady || this.disposed || !this.declaresBook(file) || this.api?.pages.isPreview(file)) return false;
        try {
            const scope = captureBookFolderScope(this.app.vault, () => this.readMediaFolderRevision());
            return isScopedBookPath(file.path, scope) && this.app.vault.getFileByPath(file.path) === file;
        } catch {
            return false; // expected: pending or revoked settings close the Book production routes
        }
    }
    admitsMediaEdit(file: obsidian.TFile): boolean {
        return captureMediaEdit(this.app, file, () => this.readMediaFolderRevision())();
    }
    requiresScopedTitle(file: obsidian.TFile): boolean {
        return requiresScopedTitle(file.path, () => this.readMediaFolderRevision());
    }
    /** Real Library notes share personal Quick note actions; other capabilities stay with their kind's bridge. */
    productionActions(file: obsidian.TFile): HeaderActions | null {
        if (this.disposed || !this.api || !this.runtimeReady || this.requiresScopedTitle(file)) return null;
        const book = this.declaresBook(file);
        const kind = book ? 'book' : this.api.pages.kindOf(file) ?? '';
        const read = () => this.readMediaFolderRevision();
        if (book) {
            if (!this.admitsBook(file)) return null;
        } else if (kind === 'playlist') {
            if (!capturePlaylistEdit(this.app, file, read)()) return null;
        } else if (!['movie', 'game', 'tv-show', 'tv-season', 'tv-episode'].includes(kind)
            || !captureQueueTitle(this.app, file, read)()) return null;
        if (trackingWriteRetired(this.app, file, kind)) return null;
        const bridge = this.bridgeFor(kind, file.path);
        if (book && !bridge) return null;
        const actions = bridge
            ? formatAwareActions(this.app, bridge.actions(this.headerDeps().actions, file))
            : {...this.headerDeps().actions, supports: () => false};
        return quickNoteActions(this.app, actions, f => this.api?.pages.kindOf(f) ?? '', file);
    }
    get tvLoggingBridge(): TvProductionBridge | undefined {
        return this.runtimeReady && !this.disposed && this.productionBridge instanceof TvProductionBridge ? this.productionBridge : undefined;
    }
    scopedTvKind(file: obsidian.TFile): string {
        return this.tvLoggingBridge?.scopedTvTarget(file)?.kind ?? '';
    }
    scopedTvEpisodeFields(file: obsidian.TFile) {
        return this.api ? this.tvLoggingBridge?.scopedEpisodeFields(file, this.headerDeps().actions) ?? null : null;
    }
    scopedTvLogAction(file: obsidian.TFile, action: string): (() => Promise<unknown>) | null {
        const bridge = this.tvLoggingBridge;
        return bridge && this.api ? bridge.command(file, action, () => this.headerDeps().actions) : null;
    }
    bridgeFor(kind: string, path: string): ProductionBridge | undefined {
        if (isTrackingKind(kind)) return undefined;
        return [this.productionBridge, this.movieBridge, this.bookBridge, this.gameBridge].find(
            bridge => bridge?.covers(kind, path)
        );
    }
    companies: CompanyIndex | null = null;
    people: PeopleIndex | null = null;
    peopleHistoryFact(value: unknown, medium: PeopleMedium | 'game'): Array<[string, string]> {
        for (const person of peopleOf(value)) {
            if (medium === 'game') {
                const seen =
                    this.companies
                        ?.titlesOf(person.key, 'game')
                        .filter(file => this.app.metadataCache.getFileCache(file)?.frontmatter?.Status === 'Completed').length ?? 0;
                if (seen) return [['Your history', `You've played ${seen} by ${person.name}`]];
            } else {
                const history = this.people?.of(person.key, medium);
                if (history?.seen)
                    return [['Your history', `You've ${medium === 'book' ? 'read' : 'seen'} ${history.seen} by ${person.name}`]];
            }
        }
        return [];
    }

    readonly hidden = new HiddenStore({
        read: () => this.settings.hidden,
        write: next => {
            this.settings.hidden = next;
            return this.saveSettings();
        }
    });
    // The catch-up sheets' answers that aren't the note's to hold, in synced plugin data.
    readonly moreLikeHidden = new HiddenStore({
        read: () => this.settings.moreLikeHidden,
        write: next => {
            this.settings.moreLikeHidden = next;
            return this.saveSettings();
        }
    });
    readonly moreLikeSession: import('./more-like-this-view').MoreLikeDeps['session'] = {
        sources: new Map(),
        pending: new Map(),
        empty: new Set(),
        painted: new Set()
    };
    moreLikeDeps(): import('./more-like-this-view').MoreLikeDeps | null {
        const api = this.api;
        if (!api || !this.runtimeReady || !this.index.isReady) return null;
        return {
            app: this.app,
            kindOf: file => api.pages.kindOf(file) ?? '',
            providers: api.providers,
            rows: medium => this.index.rows(medium),
            hidden: this.moreLikeHidden,
            session: this.moreLikeSession,
            cover: file => {
                const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
                return api.images.display(fm.display_cover ?? fm.Cover ?? fm.cover ?? fm.poster_url, 'cover', file.path);
            },
            openAdd: (medium, title) => this.editorSurfaces.openAdd(medium, title)
        };
    }
    readonly titleWikipedia = new HiddenStore({
        read: () => this.settings.titleWikipedia,
        write: next => {
            this.settings.titleWikipedia = next;
            return this.saveSettings();
        }
    });
    titleWikipediaDeps(): import('./title-wikipedia-row').TitleWikipediaDeps {
        return {
            app: this.app,
            store: this.titleWikipedia,
            readBookFolders: () => this.readMediaFolderRevision(),
            active: this.playlistActivity(),
            kindOf: file => this.api && !file.path.startsWith('Library/')
                ? wikipediaTitleKind(file.path, this.app.metadataCache.getFileCache(file)?.frontmatter)
                : this.api?.pages.kindOf(file) ?? '',
            providers: () => this.api?.providers ?? null,
            isMobile: () => obsidian.Platform.isMobile
        };
    }
    readonly sortedHost = createSortedStoreHost({
        read: () => this.settings.sorted,
        set: next => {
            this.settings.sorted = next;
        },
        adapter: () => this.app.vault.adapter,
        path: () => `${this.app.vault.configDir}/plugins/jack-library/data.json`,
        active: () => !this.disposed,
        ready: () => this.requireReady(),
        initialize: () => this.saveSettings(),
        refresh: () => this.onExternalSettingsChange(true),
        refreshFailed: error => {
            if (!this.disposed) reportError('runtime', error);
        }
    });
    readonly sorted = new HiddenStore(this.sortedHost);
    private settingsRefreshStarted = 0;
    private settingsRefreshSettled = 0;
    private readonly mediaFolderSettings = new MediaFolderSettings({
        vault: () => this.app.vault,
        path: () => `${this.app.vault.configDir}/plugins/jack-library/data.json`,
        active: () => !this.disposed,
        ready: () => this.requireReady(),
        settings: () => this.settings,
        initialize: data => this.saveData(data),
        publish: selection => {
            if (selection === undefined) delete this.settings.mediaFolders;
            else this.settings.mediaFolders = selection;
        },
    });
    nowDeps?: NowDependencies;
    tv!: TvController;
    tvAiring!: TvAiring;
    bookEdits!: BookEdits;
    gameEdits!: GameEdits;
    movies!: MovieEdits;
    editorSurfaces!: EditorSurfaces;
    librarySuggest!: LibraryEditorSuggest;

    thumbnails = new Thumbnails(this.app);
    linkDecorations!: ReturnType<typeof createLinkDecorations>;
    index!: LibraryIndex;
    runner!: ViewRunner;
    modules!: ModuleLoader;
    compat!: TemplaterCompat;
    settings: LibrarySettings = structuredClone(DEFAULT_SETTINGS);
    timings: Array<{path: string; view: string; ms: number}> = [];
    loadMs = 0;
    disposed = false;
    private startupGeneration = 0;
    private recentSheet?: RecentChangesSheet;
    showTitleHistory?: () => void;
    showTimeline?: () => void;
    showSaved?: () => void;
    private priorRuntime = true;
    private enableRequested = false;
    private startupAbsence?: Promise<void>;
    private librarySetup?: {dispose?: () => void};
    runtimeReady = false;
    /** Replaceable source boundary; its implementation stays in the lazy views chunk. */
    artSources: ArtSources = {
        readMediaFolders: () => this.readMediaFolderRevision(),
        load: async (...args) => (await this.defaultArtSources()).load(...args),
        fetch: async url => (await this.defaultArtSources()).fetch(url)
    };
    private artSourcePromise?: Promise<ArtSources>;
    private defaultArtSources(): Promise<ArtSources> {
        return (this.artSourcePromise ??= loadChunk<LibraryViews>('library-views').then(chunk => {
            if (!this.api) throw new Error('Library is still loading');
            return chunk.createArtSources(this.app, this.api.providers);
        }));
    }
    readonly readiness = {layoutDelayMs: 0, readyMs: 0, phases: {} as Record<string, number>, completed: false};
    settingTab?: LibrarySettingTab;
    refreshSectionCommands?: () => void;
    refreshMediaPages?: () => void;
    refreshNoteBodies?: () => void;
    bindMediaTitle?: HeaderDeps['bindTitle'];
    private hosts = new Set<ViewHost>();
    selectionBars = new Set<() => void>();
    readyPromise?: Promise<boolean>;
    mediaCommands!: MediaCommandController;
    api?: ReturnType<typeof createApi>['api'];
    onunload(): void {
        ProductionEdits.dispose(this.app);
        resetQueueAllocations();
        this.startupGeneration++;
    }
    onload() {
        ProductionEdits.beginSession(this.app, {scopedBooks: true, readMediaFolders: () => this.readMediaFolderRevision()});
        const startup = ++this.startupGeneration;
        this.disposed = false;
        const current = () => !this.disposed && this.startupGeneration === startup;
        this.register(bindFinishDateDefault(this.app, () => this.settings.defaultFinishDate));
        this.register(bindWishlist(this.app, () => !this.disposed && this.settings.wishlistEnabled === true));
        this.register(bindDocumentDefaults(this.app, () => this.settings.documentTemplates, () => this.settings.markdownOnlyNewNotes, () => this.settings.writeMarkdownGrade !== false));
        this.register(installErrorReporting(window));
        const motion = this.motionPreference = connectLibraryMotion(this.app, this.app.workspace);
        this.register(() => {
            if (this.motionPreference === motion) this.motionPreference = undefined;
            motion.dispose();
        });
        const appearance = this.folioAppearance;
        this.register(registerSheetAppearance(this.app, root => current() ? appearance?.bind(root) : undefined));
        this.register(registerToastAppearance(this.app.workspace, root => current() ? appearance?.bind(root) : undefined));
        const start = performance.now();
        this.register(this.slotbox.watch(listener => this.watchMediaFolderRevision(listener)));
        const measure = async <T>(name: string, operation: () => Promise<T>): Promise<T> => {
            const since = performance.now();
            try {
                return await operation();
            } finally {
                if (current()) this.readiness.phases[name] = performance.now() - since;
            }
        };
        const {modules, queueJournal, bridge} = startCore(this);
        registerHubViews(this, {current, bridge, modules, queueJournal, readBookFolders: () => this.readMediaFolderRevision()});
        const {autoHeader, autoHeaderExtension, needsLibrary} = registerPageChrome(this);
        const {images, companies} = registerPageWidgets(this, {autoHeader, needsLibrary});
        let hubsVerified = false;
        const setSectionCommands = registerHubSectionCommands(this, this.app);
        this.refreshSectionCommands = () => {
            if (current() && hubsVerified) setSectionCommands(this.settings.collectionSectionCommands === true);
        };
        const documentBlocks = registerEditorAndCommands(this, {
            current,
            canCreateHub: () => hubsVerified && current() && this.runtimeReady,
            bridge,
            modules,
            images,
            companies,
            autoHeader,
            autoHeaderExtension
        });
        const instance: LibraryGlobal = {version: this.manifest.version, api: {v1: bridge.published}};
        this.thumbnails.warm();
        this.register(() => {
            this.disposed = true;
            this.settingTab?.hide();
            void this.sortedHost.close();
            this.recentSheet?.dispose();
            this.librarySetup?.dispose?.();
            this.librarySetup = undefined;
            clearRecentChanges();
            this.runtimeReady = false;
            this.thumbnails.dispose();
            this.mediaCommands.dispose();
            for (const host of this.hosts) host.unload();
            this.hosts.clear();
            bridge.dispose();
            this.index.dispose();
            this.runner.clear();
            modules.clear();
            if (globalThis.JackLibrary === instance) delete globalThis.JackLibrary;
        });
        this.priorRuntime = previousRuntime(this.app);
        this.enableRequested = false;
        this.startupAbsence = undefined;
        this.readyPromise = startReadiness(this, {current, start, measure, bridge, modules, instance, needsLibrary});
        void this.readyPromise.then(ok => {
            if (ok && current()) {
                hubsVerified = true;
                refreshWishlist(this.app);
                this.refreshSectionCommands?.();
                this.refreshMediaPages?.();
                refreshLiveWidgets(this.app);
            }
        });
        const refreshBlocks = registerLibraryBlocks(this, needsLibrary, {
            documentBlocks,
            plainMarkdown: file => plainMediaPage(this, file),
            disposed: () => this.disposed,
            runner: this.runner,
            ready: () => this.readyPromise ?? Promise.resolve(false),
            enabled: () => this.settings.renderBlocks,
            heights: this.blockHeights,
            hosts: this.hosts,
            timings: this.timings
        });
        registerPlainMarkdown(this, autoHeader, refreshBlocks);
        registerLibraryMediaCommands(
            this,
            () => this.mediaCommands,
            () => this.runtimeReady,
            () => this.openListAdd(),
            () => {
                new obsidian.Notice('Library: could not open this interface. Try again.');
            }
        );
        this.loadMs = performance.now() - start;
    }
    // Lazy creation backend: one writer per medium and target.
    creationWriters = new Map<string, Promise<import('./media-creation').MediaCreationWriter>>();
    /** Always true. The vault runtime still asks it (movieAddLens.js, before offering Add without lookup), so it stays. */
    g10Approved(): boolean {
        return true;
    }
    /** The catalog Add sheets' production creator for one medium, or null once the plugin has unloaded.
     *  New notes only; a note you already have keeps its own route. Returns the created file and the writer's exact Undo. */
    async productionAdd(
        medium: import('./media-creation').CreationMedium
    ): ReturnType<typeof productionAdd> {
        return productionAdd(this, medium);
    }
    /** Prepares the whole list before the writer's atomic batch and duplicate-provider check. */
    async productionAddMany(
        medium: import('./media-creation').CreationMedium
    ): Promise<import('./list-add-writer').ListBatchWriter | null> {
        return productionAddMany(this, medium);
    }
    async openListAdd(options: import('./list-add').ListAddOptions = {}): Promise<void> {
        return openListAdd(this, options, () => this.readMediaFolderRevision(), () => this.readMediaFolderRevision());
    }
    creationWriter(
        medium: import('./media-creation').CreationMedium,
        target: import('./media-creation').CreationTarget = 'preview'
    ): Promise<import('./media-creation').MediaCreationWriter> {
        if (medium === 'book' && target === 'production' && ProductionEdits.usesScopedBooks(this.app)) return Promise.reject(new Error('Library: use a scoped Book writer'));
        return creationWriter(this, medium, target);
    }


    episodeActions(file?: obsidian.TFile): import('./tv-page-widgets').EpisodeActions | null {
        return episodeActions(this, file);
    }

    seasonActions(file?: obsidian.TFile): import('./tv-page-widgets').SeasonActions | null {
        return seasonActions(this, file);
    }

    playsPageDeps(): import('./plays-widgets').PlaysPageDeps | null {
        return playsPageDeps(this);
    }
    private articleBookChunk: Promise<LibraryViews> | undefined;
    articleBookMount: ArticleBookMount = async (root, file, scope, part, text) => {
        if (isTrackingNote(this.app, file)) return;
        const owner =
            text === undefined
                ? this.app.workspace
                      .getLeavesOfType('markdown')
                      .map(leaf => leaf.view)
                      .find(
                          (view): view is obsidian.MarkdownView =>
                              view instanceof obsidian.MarkdownView && view.file === file && view.containerEl.contains(root)
                      )
                : undefined;
        const source = () =>
            typeof text === 'function'
                ? text()
                : (text ?? (owner?.file === file && owner.containerEl.contains(root) ? owner.getViewData() : undefined));
        const load = () =>
            (this.articleBookChunk ??= loadChunk<LibraryViews>('library-views').then(chunk => {
                if (!this.disposed) {
                    chunk.getMarginsIndex(this.app).watch(this);
                    this.register(() => chunk.disposeMarginsIndex(this.app));
                }
                return chunk;
            }));
        const active = this.playlistActivity();
        await mountLoadedArticleBook(root, file, scope, part, {
            app: this.app,
            slotbox: this.slotbox,
            source,
            load,
            active: () => active() && !isTrackingNote(this.app, file)
        });
    };
    playlistActivity(): () => boolean {
        const startup = this.startupGeneration;
        return () => !this.disposed && this.startupGeneration === startup;
    }
    headerDeps(): HeaderDeps {
        return headerDeps(this, () => this.readMediaFolderRevision(), () => this.readMediaFolderRevision());
    }

    attachFileMenu(el: HTMLElement, file: obsidian.TFile): void {
        attachFileMenu(this.app, el, () => file);
    }
    openSearch(query = ''): void {
        if (this.librarySuggest) new LibrarySearchModal(this.app, this.librarySuggest, query).open();
    }
    dashboardDeps(api: NonNullable<typeof this.api>) {
        return dashboardDeps(this, api);
    }

    openLens(query: string, from: obsidian.TFile, sort?: string): void {
        const lens = lensOfQuery(query),
            api = this.api;
        if (!lens || !api || !this.runtimeReady) {
            this.openSearch(query);
            return;
        }
        const deps = {...this.dashboardDeps(api), opened: () => sheet.close()},
            height = Math.max(320, Math.round(Math.min(680, activeWindow.innerHeight - (obsidian.Platform.isMobile ? 150 : 220))));
        const sheet = new LensSheet(this.app, (root, scope) => {
            void loadChunk<LibraryViews>('library-views')
                .then(dashboards =>
                    dashboards.mountDashboardView(
                        root,
                        from,
                        'media-library-lens',
                        {medium: lens.medium, lens: lens.lens, sort, height},
                        scope,
                        deps
                    )
                )
                .catch(error => {
                    root.empty();
                    root.createDiv({
                        cls: 'library-dashboard-error',
                        text: 'Library couldn’t draw this lens · ' + (error instanceof Error ? error.message : 'unavailable')
                    });
                });
        });
        sheet.open();
    }
    onUserEnable(): void {
        if (this.disposed || this.enableRequested || this.librarySetup || !this.readyPromise) return;
        this.enableRequested = true;
        const current = this.playlistActivity();
        const ready = this.readyPromise;
        void reserveSetup(this.app, this.priorRuntime, current).then(async attempt => {
            if (!attempt || !await ready || !current() || !this.startupAbsence) return;
            try {
                await this.startupAbsence;
                if (!current() || Object.keys(this.readMediaFolderRevision().selection?.paths ?? {}).length) return;
            } catch {
                // A failed, unconfirmed or superseded read cannot establish a fresh installation.
                return;
            }
            this.launchSetup(undefined, attempt);
        });
    }
    openLibrarySetup(missing?: import('./media-lens-schemas').Medium): void {
        this.launchSetup(missing);
    }
    private launchSetup(missing?: import('./media-lens-schemas').Medium, attempt?: Awaited<ReturnType<typeof reserveSetup>>): void {
        if (this.disposed || this.librarySetup) return;
        const startup = this.startupGeneration;
        const alive = () => !this.disposed && startup === this.startupGeneration;
        const owner: NonNullable<LibraryPlugin['librarySetup']> = {};
        this.librarySetup = owner;
        const release = () => {if (this.librarySetup === owner) this.librarySetup = undefined;};
        const origin = typeof activeDocument !== 'undefined' ? activeDocument : this.app.workspace.containerEl.ownerDocument;
        void this.requireReady().then(() => import('./library-setup')).then(async ({mountLibrarySetup}) => {
            if (attempt && !await attempt.eligible()) {release(); return;}
            const doc = attempt ? enableDocument(this.app) : origin;
            if (!alive() || this.librarySetup !== owner || !doc.body.isConnected || doc.defaultView?.closed) {release(); return;}
            owner.dispose = mountLibrarySetup(doc.body, this, alive, release, missing, !!attempt);
            attempt?.shown();
        }).catch(() => {
            if (alive() && (!this.librarySetup || this.librarySetup === owner)) new obsidian.Notice('Couldn’t open Library setup. Try again.');
            release();
        });
    }
    openRecent(): void {
        this.recentSheet?.dispose();
        this.recentSheet = openRecentChanges(this.app, this.runtimeReady && this.index.isReady ? this.showTitleHistory : undefined);
    }
    async openCheckup(readBookFolders: () => MediaFolderRevision = () => this.readMediaFolderRevision()): Promise<void> {
        const active = this.playlistActivity();
        await this.requireReady();
        if (!this.runtimeReady || this.disposed || !this.api) return;
        await this.index.ready;
        const chunk = await loadChunk<LibraryViews>('library-views');
        if (!active()) return;
        chunk.openCheckup(this.app, {
            watchMediaFolders: listener => this.watchMediaFolderRevision(listener),
            bookFolder: {readSelection: readBookFolders, alive: active},
            notes: admitMedia =>
                this.index
                    .indexedRecords(file => !file.path.split('/').some(part => part.toLowerCase() === 'resume_session.md'))
                    .flatMap(({file, fm}) => {
                        const book = isScopedBookNote(fm);
                        const kind = book ? 'book' : this.api!.pages.kindOf(file) ?? '';
                        const scopedMedia = kind === 'movie' || kind === 'game' || kind.startsWith('tv-');
                        if (book ? !this.admitsBook(file)
                            : !scopedMedia || this.api!.pages.isPreview(file) || !admitMedia(file, fm, kind)) return [];
                        return [chunk.checkupNote({
                            path: file.path,
                            kind,
                            title: stringValue(fm.Title ?? file.basename),
                            fm,
                            hub: false
                        })];
                    }),
            sorted: this.sorted,
            artSources: this.artSources,
            cover: file => {
                const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
                return this.api!.images.display(fm.display_cover ?? fm.Cover ?? fm.cover ?? fm.poster_url, 'cover', file.path);
            }
        });
    }
    async openNow(): Promise<void> {
        await this.requireReady();
        if (!this.nowDeps) return;
        const existing = this.app.workspace.getLeavesOfType(NOW_VIEW)[0],
            leaf = existing ?? this.app.workspace.getRightLeaf(false);
        if (!leaf) return;
        await leaf.setViewState({type: NOW_VIEW, active: true});
        this.app.workspace.rightSplit.expand();
        await this.app.workspace.revealLeaf(leaf);
    }
    refreshSlotboxViews(): void {
        refreshLiveWidgets(this.app);
        // A quiet reload may retain a Reading view drawn by the previous plugin instance.
        // Hydrate from its already-loaded Markdown, then replace only stale highlight controls.
        for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
            const view = leaf.view;
            if (!(view instanceof obsidian.MarkdownView) || view.getMode() !== 'preview') continue;
            const file = view.file;
            if (!file || plainMediaPage(this, file) || isTrackingNote(this.app, file) || (!isLibraryNotePath(file.path) && !this.admitsBook(file))
                || this.api?.pages.kindOf(file) !== 'book') continue;
            const source = view.getViewData();
            if (hasTrackingSource(source) || !this.slotbox.source(file, source, 'file').length) continue;
            const reading = view.containerEl.querySelector('.markdown-reading-view');
            if (
                !reading?.querySelector(`.library-slotbox-control[data-slotbox-run="${LIBRARY_RUN}"]`) ||
                reading.querySelector(`.library-slotbox-control:not([data-slotbox-run="${LIBRARY_RUN}"])`)
            )
                rerenderReading(view);
        }
    }
    private async requireReady() {
        if (!(await (this.readyPromise ?? Promise.resolve(false))) || !this.runtimeReady || this.disposed)
            throw new Error('Library: runtime is not ready');
    }
    async onExternalSettingsChange(sortedOnly = false) {
        const refresh = sortedOnly ? 0 : ++this.settingsRefreshStarted;
        const folderSnapshot = sortedOnly ? undefined : this.mediaFolderSettings.beginSnapshot();
        try {
            await this.requireReady();
            const token = this.sortedHost.beginSnapshot();
            const saved: unknown = await this.loadData();
            await this.requireReady();
            if (folderSnapshot !== undefined) await this.mediaFolderSettings.applySnapshot(folderSnapshot, saved);
            if (this.disposed || (!sortedOnly && refresh < this.settingsRefreshSettled)) return;
            const next = normalizeSettings(saved);
            this.sortedHost.applySnapshot(token, next.sorted);
            if (sortedOnly) {
                this.sorted.changed();
                return;
            }
            if (this.settings.mediaFolders === undefined) delete next.mediaFolders;
            else next.mediaFolders = this.settings.mediaFolders;
            this.settings = {...next, sorted: this.settings.sorted};
            refreshWishlist(this.app);
            this.tvAiring?.setEnabled(this.settings.checkTvEpisodes === true);
            this.refreshSectionCommands?.();
            this.hidden.changed();
            this.sorted.changed();
            this.moreLikeHidden.changed();
            this.titleWikipedia.changed();
            if (this.settingTab?.containerEl.isConnected) this.settingTab.refresh();
        } finally {
            if (folderSnapshot !== undefined) this.mediaFolderSettings.finishSnapshot(folderSnapshot);
            this.settingsRefreshSettled = Math.max(refresh, this.settingsRefreshSettled);
        }
    }
    /** Reserve the startup snapshot before layout. A full refresh begun later supersedes it. */
    beginStartupMediaFolderSnapshot(): (saved: unknown) => Promise<void> {
        const snapshot = this.mediaFolderSettings.beginSnapshot();
        const current = this.playlistActivity();
        return async saved => {
            try {
                const pending = this.mediaFolderSettings.applySnapshot(snapshot, saved);
                if (current() && saved === null) this.startupAbsence = pending;
                await pending;
            } finally {
                this.mediaFolderSettings.finishSnapshot(snapshot);
            }
            // Seed the time-sliced build with confirmed paths. A newer reload,
            // an unreadable settings file or a pending write keeps discovery closed.
            if (!current() || this.runtimeReady) return;
            let revision: MediaFolderRevision;
            try {revision = this.mediaFolderSettings.readRevision();}
            catch {return;}
            this.index.setMediaScopes(resolveMediaFolders(this.app.vault, revision.selection));
        };
    }
    /** Live reader for configured media scopes. Undefined selection represents an absent folder setting. */
    readMediaFolderRevision(): MediaFolderRevision {
        if (!this.runtimeReady) throw new Error('Library: runtime is not ready');
        return this.mediaFolderSettings.readRevision();
    }
    watchMediaFolderRevision(listener: () => void): () => void {
        return this.mediaFolderSettings.watchRevision(listener);
    }
    saveSettings(): Promise<void> {
        return this.mediaFolderSettings.saveOrdinary();
    }
    readMediaFolders(): Promise<MediaFolderSelection | undefined> {
        return this.mediaFolderSettings.read();
    }
    saveMediaFolders(expected: MediaFolderSelection | undefined, next: MediaFolderSelection, ownerActive: () => boolean,
        diskPreflight?: () => Promise<boolean>) {
        return this.mediaFolderSettings.save(expected, next, ownerActive, diskPreflight);
    }
}
