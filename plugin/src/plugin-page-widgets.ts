import {vaultCharts} from './chart-source';
import {sectionProperties} from './ready-section';
import {interactivePageKind} from './interactive-page-kind';
import {isTrackingPath} from './tracking-fence';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {slideSegmentOnClick} from './segment-motion';
import {installMotion} from './motion';
import * as obsidian from 'obsidian';
import {registerPostProcessorQuietly} from './quiet-processors';
import {isLibraryNotePath, noteWidgets} from './note-widgets';
import {pageRhythm} from './page-rhythm';
import {CompanyIndex} from './credits-widget';
import {PeopleIndex} from './people-history';
import {createImages} from './images';
import {ProductionEdits} from './production-edits';
import {externalLinks, type Kind} from './page-header-entry';
import type LibraryPlugin from './main';
import {movieGenreOpener} from './movie-genre';
import type {AutoHeader} from './auto-header';

/** What onload hands the page widgets. */
export interface PageWidgetsContext {
    autoHeader: AutoHeader;
    needsLibrary: (text: string, path: string) => boolean;
}

/**
 * The page widgets on real Library notes in Reading view (people and companies, note widgets),
 * keyboard focus rings and the page's rhythm. The Markdown stays the record.
 */
export function registerPageWidgets(plugin: LibraryPlugin, context: PageWidgetsContext) {
    const {autoHeader, needsLibrary} = context;

    const people = (plugin.people = new PeopleIndex(plugin.app)),
        companies = (plugin.companies = new CompanyIndex(plugin.app)),
        images = createImages(plugin.app);
    plugin.registerEvent(
        plugin.app.metadataCache.on('changed', file => {
            if (/^Library\/(?:Video Games|Movies)\//u.test(file.path)) companies.invalidate();
            if (/^Library\/(?:Movies|TV|Books)\//u.test(file.path)) people.invalidate();
        })
    );
    plugin.registerEvent(
        plugin.app.vault.on('delete', () => {
            companies.invalidate();
            people.invalidate();
        })
    );
    plugin.registerEvent(
        plugin.app.vault.on('rename', () => {
            companies.invalidate();
            people.invalidate();
        })
    );
    const plainMarkdown = () => plugin.settings.plainMarkdown || !plugin.settings.productionHeader;
    const admitted = (file: obsidian.TFile, fields?: Record<string, unknown> | null) =>
        !!interactivePageKind(plugin, file, fields);
    const sectionReadiness = {
        ready: () => plugin.runtimeReady && plugin.index.isReady,
        active: () => !plugin.disposed,
        readSelection: () => plugin.readMediaFolderRevision(),
        wait: async (onRuntime?: () => void) => {
            if (!(await plugin.readyPromise)) return false;
            onRuntime?.();
            await plugin.index.ready;
            return !plugin.disposed && plugin.runtimeReady && plugin.index.isReady;
        }
    };
    // The shared section queue stamps and reserves its host immediately. Keep
    // unverified notes outside that queue until their folder and type agree.
    const owned = (processor: obsidian.MarkdownPostProcessor): obsidian.MarkdownPostProcessor => (el, ctx) => {
        if (isTrackingFrontmatter(ctx.frontmatter)) return;
        if (!isLibraryNotePath(ctx.sourcePath)) return processor(el, ctx);
        const file = plugin.app.vault.getFileByPath(ctx.sourcePath);
        if (!file || plainMarkdown()) return;
        const draw = () => {
            if (!sectionReadiness.active() || file.path !== ctx.sourcePath || plainMarkdown()) return;
            if (!admitted(file, sectionProperties(ctx.getSectionInfo(el)?.text ?? '') ?? null)) return;
            return processor(el, ctx);
        };
        if (sectionReadiness.ready()) return draw();
        const child = new obsidian.MarkdownRenderChild(el);
        let active = true;
        child.register(() => {active = false;});
        ctx.addChild(child);
        void sectionReadiness.wait().then(ok => {if (ok && active) return draw();});
    };
    registerPostProcessorQuietly(
        plugin,
        owned(noteWidgets({
            plainMarkdown, admitted,
            titleWikipedia: plugin.titleWikipediaDeps(),
            admitBook: file => plugin.admitsBook(file),
            moreLike: () => plugin.moreLikeDeps(),
            readiness: sectionReadiness,
            heights: plugin.blockHeights,
            openLens: (query, from) => plugin.openLens(query, from),
            companies,
            renderBlocks: () => plugin.settings.renderBlocks,
            connections: {
                readMediaFolders: () => plugin.readMediaFolderRevision(),
                app: plugin.app,
                index: plugin.index,
                search: () => plugin.librarySuggest,
                edits: new ProductionEdits(plugin.app),
                canCurate: file => !plugin.declaresBook(file),
                kindOf: file => interactivePageKind(plugin, file),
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
            app: plugin.app,
            kindOf: file => interactivePageKind(plugin, file),
            isMobile: () => obsidian.Platform.isMobile,
            chart: vaultCharts(plugin),
            wikipediaUrl: (file, kind) => {
                const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {},
                    title = typeof fm.Title === 'string' ? fm.Title : file.basename;
                return (
                    externalLinks(
                        kind as Kind,
                        fm,
                        title,
                        typeof fm.Year === 'number' || typeof fm.Year === 'string' ? String(fm.Year) : ''
                    ).find(l => l.text === 'Wikipedia')?.url ?? ''
                );
            }
        })),
        needsLibrary
    );


    plugin.registerDomEvent(
        document,
        'keydown',
        evt => {
            if (evt.key === 'Tab' || evt.key.startsWith('Arrow')) document.body.addClass('library-keyboard');
        },
        {capture: true}
    );
    plugin.registerDomEvent(document, 'pointerdown', () => document.body.removeClass('library-keyboard'), {capture: true});
    plugin.registerDomEvent(document, 'click', slideSegmentOnClick, {capture: true});

    installMotion(plugin, document);
    plugin.register(() => document.body.removeClass('library-keyboard'));


    plugin.registerEvent(plugin.app.metadataCache.on('changed', file => {
        if (!isTrackingPath(file.path)) plugin.episodeWatch.changed(file);
    }));
    registerPostProcessorQuietly(
        plugin,
        owned(pageRhythm({
            movieGenre: movieGenreOpener(plugin),
            plainMarkdown, admitted,
            articleBook: plugin.articleBookMount,
            slotbox: plugin.slotbox,
            headerClass: (file, text) => autoHeader.classForLoadedSource(file, text),
            readiness: sectionReadiness,
            heights: plugin.blockHeights,
            app: plugin.app,
            kindOf: file => interactivePageKind(plugin, file),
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
            plays: () => plugin.playsPageDeps()
        })),
        needsLibrary
    );
    return {images, companies};
}
