import {connectionPlacement} from './connection-placement';
import {isTrackingPath} from './tracking-fence';
import {hasTrackingSource, isTrackingFrontmatter, isTrackingNote} from './tracking-write-retired';
import {qualifies} from './more-like-this-qualifies';
import type {MoreLikeDeps} from './more-like-this-view';
import {mountTitleWikipedia, qualifies as titleWikipediaQualifies, selectedWikipediaTarget, wikipediaTitleKind, type TitleWikipediaDeps} from './title-wikipedia-row';
import {readySections, sectionContext, sectionLocation, sectionProperties, type SectionReadiness} from './ready-section';








import {loadChunk} from './module-loader';
import {companyRows} from './media-section-content';
import {MarkdownRenderChild, type App, type MarkdownPostProcessorContext, type TFile} from 'obsidian';
import {enhancePlaythroughs} from './dossier-view';
import {mountChartCard, type ChartDeps} from './chart-card';
import {parsePlaythroughs, playthroughStats} from './widget-models';
import {enhanceCast, enhanceCrew, renderCompanies, type CompanyIndex} from './credits-widget';
import {mountConnections, type ConnectionsDeps} from './connections-core';
import {wirePeople} from './person-links';
import {undoNotice} from './production-edits';
import type {ListenedDeps} from './plays-widgets';
import {holdHeight, type BlockHeights} from './view-shim';
import {mountQuickNote, quickNoteBody, quickNoteHeadingOf} from './quick-note-callout';
import {mountReviewLine} from './review-line';
import {HISTORY_HEADING, historyDates, cleanFigures, renderFacts, noteLines, sectionAt, subSectionAt, widgetHeading, hasMediaChart, bindTitleWidget, newTitleRows} from './page-rhythm';
import {isWorkPlaylist, playlistHiddenRanges} from './playlist-display';

export interface NoteWidgetDeps {
    admitted?(file: TFile, fields?: Record<string, unknown> | null): boolean;
    plainMarkdown?(file: TFile, context: MarkdownPostProcessorContext): boolean;
    moreLike?(): MoreLikeDeps | null;
    titleWikipedia?: TitleWikipediaDeps;
    readiness?: SectionReadiness;
    app: App;
    /** The note's Library kind ('movie', 'game', …), or '' before Library is ready. */
    kindOf(file: TFile): string;
    chart: ChartDeps;
    isMobile(): boolean;
    wikipediaUrl(file: TFile, kind: string): string;
    companies: CompanyIndex;
    renderBlocks?(): boolean;
    connections?: ConnectionsDeps;
    admitBook?(file: TFile): boolean;
    cover(file: TFile): string;
    listened?(): ListenedDeps | null;
    listenedReady?(): Promise<ListenedDeps | null>;

    heights?: BlockHeights;

    openLens?(query: string, from: TFile): void;
}
const KINDS = new Set(['movie', 'game', 'book', 'tv-show', 'tv-season', 'tv-episode']);
const EXCLUDED = new Set(['Library/Movies/RESUME_SESSION.md']);
const titleWikiViews = new WeakMap<HTMLElement, Map<string, {host: HTMLElement; scope: MarkdownRenderChild}>>();
/** Reading blocks arrive detached and either feature may finish first. Move section siblings only in this preview. */
export function placeTitleWikipedia(host: HTMLElement, file: TFile, scope: MarkdownRenderChild, workspace: HTMLElement): void {
    let view: HTMLElement | null = null;
    const anchor = host.parentElement;
    const order = () => {
        const next = host.closest<HTMLElement>('.markdown-preview-sizer');
        if (!next) return;
        if (view !== next) {
            view = next;
            let mounts = titleWikiViews.get(view); if (!mounts) {mounts = new Map(); titleWikiViews.set(view, mounts);}
            const previous = mounts.get(file.path);
            if (previous && previous.host !== host) previous.scope.unload();
            mounts.set(file.path, {host, scope});
            observer.disconnect(); observer.observe(view, {childList: true, subtree: true});
        }
        const more = view.querySelector<HTMLElement>('.library-more-like');
        const section = more?.closest<HTMLElement>('.library-more-like-host') ?? more;
        const shelf = anchor?.querySelector(':scope > .library-people');
        if (!section && shelf && host.parentElement === anchor && host.compareDocumentPosition(shelf) & Node.DOCUMENT_POSITION_FOLLOWING) shelf.after(host);
        if (section && !host.contains(section) && !(host.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING)) section.before(host);
    };
    const observer = new MutationObserver(order);
    observer.observe(workspace, {childList: true, subtree: true}); order();
    scope.register(() => {observer.disconnect(); if (view && titleWikiViews.get(view)?.get(file.path)?.host === host) titleWikiViews.get(view)!.delete(file.path); host.remove();});
}
const LISTENED_KINDS = new Set(['movie', 'tv-show', 'game']);
/** A heading rendered during enable waits for this instance, rather than depending on a whole-note refresh. */
function listenedSection(el: HTMLElement, file: TFile, ctx: MarkdownPostProcessorContext, deps: NoteWidgetDeps, ready: () => Promise<ListenedDeps | null>): void {
    const root = el.createDiv({cls: 'library-listened'}), child = new MarkdownRenderChild(root);
    let alive = true; child.register(() => {alive = false; root.remove();}); ctx.addChild(child);
    const drawn = holdHeight(root, `${file.path}::listened`, deps.heights, child);
    void ready().then(async listened => {
        if (!alive || !listened || !LISTENED_KINDS.has(deps.kindOf(file))) {root.remove(); return null;}
        const views = await loadChunk<typeof import('./chunks/library-views')>('library-views');
        return alive ? views.mountListened(root, file, listened, () => alive) : null;
    }).then(mount => {if (mount) {child.register(() => mount.destroy()); drawn();}}).catch(() => root.remove());
}
function endsDetails(note: ReturnType<typeof noteLines>, last: number): boolean {
    for (let i = last + 1; i < note.lines.length; i++) {
        const line = note.lines[i];
        if (line.trim() && !/^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u.test(line)) return note.edges.has(i) || /^#{1,2} /u.test(line);
    }
    return true;
}
/** Legacy rendering route. Folder and type checks are separate. */
export const isLibraryNotePath = (path: string): boolean => path.startsWith('Library/') && path.endsWith('.md') && !EXCLUDED.has(path) && !isTrackingPath(path);
/** For the after-ready refresh: an open Library note with a section a widget draws on. */

export const libraryNoteNeedsWidgets = (text: string, path: string): boolean => isLibraryNotePath(path) && (/^## (?:Box [Oo]ffice|Playthroughs|Credits|Supporting [Mm]aterial|Details|Episodes|Seasons)\s*$|^#{2,3} (?:Completion History|Rewatches|Rereads|Reading [Ll]og)\s*$/mu.test(text));


export function hasFigures(table: HTMLTableElement): boolean {
    return [...table.querySelectorAll('tbody tr')].some(row => [...row.children].slice(1).some(cell => !/^(?:N\/?A|—|–|-|Unknown|TBA)?$/iu.test(cell.textContent?.trim() ?? '')));
}
export function noteWidgets(deps: NoteWidgetDeps) {
    const admitted = (el: HTMLElement, ctx: MarkdownPostProcessorContext, expected?: TFile): boolean => {
        if (isTrackingPath(ctx.sourcePath) || isTrackingFrontmatter(ctx.frontmatter ?? undefined)) return false;
        const file = deps.app.vault.getFileByPath(ctx.sourcePath);
        const info = ctx.getSectionInfo(el);
        return !!file && !deps.plainMarkdown?.(file, ctx) && (!expected || expected === file) && !isTrackingNote(deps.app, file) && !(info && hasTrackingSource(info.text));
    };
    // Only these read surfaces may enter from a selected folder outside Library. In
    // particular, a Book with authored Credits must never acquire person-note creation.
    const bookSection = (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
        const path = ctx.sourcePath;
        if (!deps.admitBook || !path.endsWith('.md') || path.toLowerCase().endsWith('/resume_session.md') || isTrackingPath(path)) return;
        const file = deps.app.vault.getFileByPath(path);
        if (!file || deps.plainMarkdown?.(file, ctx) || (deps.readiness?.ready() && !deps.admitBook(file))) return;
        const info = ctx.getSectionInfo(el);
        if (!info) return;
        const note = noteLines(info.text), section = sectionAt(note, info.lineStart);
        const rereads = (!section || HISTORY_HEADING.book.test(section)) && HISTORY_HEADING.book.test(subSectionAt(note, info.lineStart) || section) && el.querySelector('table');
        if (!quickNoteBody(note.lines, info.lineStart) && quickNoteHeadingOf(note.lines, info.lineStart) < 0 && section !== 'Review' && !rereads
            && !(section === 'Supporting Material' && el.querySelector(':scope > h3')?.textContent?.trim() === 'Read')) return;
        const compatible = (fm: Record<string, unknown> | null) => !!fm && !fm.jack_preview_of && ['Type', 'type'].every(key =>
            !Object.hasOwn(fm, key) || typeof fm[key] === 'string' && fm[key].trim().toLowerCase() === 'book');
        const fields = () => deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const source = sectionProperties(info.text), context = sectionContext(ctx);
        if (source !== undefined && !compatible(source) || !compatible(context) || !compatible(fields())) return;
        if (![source, context, fields()].some(fm => fm && (fm.Type || fm.type))) return;
        const location = sectionLocation(deps.app, file, 'book', deps.readiness);
        const initial = location();
        if (initial !== 'selected' && !(initial === 'pending' && !deps.readiness?.ready())) return;
        const current = () => ctx.sourcePath === path && location() === 'selected' && (!deps.readiness || deps.readiness.ready())
            && ctx.getSectionInfo(el)?.text === info.text && admitted(el, ctx, file) && compatible(sectionContext(ctx)) && compatible(fields())
            && deps.admitBook?.(file) === true && deps.kindOf(file) === 'book';
        return {onRuntime: location, current};
    };
    const wikiAnchor = (el: HTMLElement, kind: string, info: {text: string; lineStart: number; lineEnd: number}, note = noteLines(info.text)) => {
        if (!titleWikipediaQualifies(kind, info.text) || el.querySelector('.library-title-wiki-host, :scope > hr')) return;
        if (kind === 'tv-show') {
            const heading = el.querySelector(':scope > h2');
            return heading?.textContent?.trim() === 'Credits' ? heading : undefined;
        }
        if (sectionAt(note, info.lineStart) !== 'Details') return;
        return endsDetails(note, info.lineEnd) ? el : undefined;
    };
    const drawWiki = (el: HTMLElement, ctx: MarkdownPostProcessorContext, file: TFile, kind: string, wiki: TitleWikipediaDeps, note?: ReturnType<typeof noteLines>) => {
        const info = ctx.getSectionInfo(el);
        if (!info) return;
        const anchor = wikiAnchor(el, kind, info, note);
        if (!anchor) return;
        const host = createDiv({cls: 'library-title-wiki-host'});
        if (anchor === el) el.appendChild(host); else anchor.before(host);
        const child = new MarkdownRenderChild(host); ctx.addChild(child);
        mountTitleWikipedia(host, file, wiki, child, info.text, deps.heights);
        if (host.firstElementChild && !sectionContext(ctx)?.jack_preview_of) bindTitleWidget(deps.app, file, host, child);
        placeTitleWikipedia(host, file, child, deps.app.workspace.containerEl);
    };
    const selectedWiki = readySections((el, ctx) => {
        const file = deps.app.vault.getFileByPath(ctx.sourcePath);
        if (file && deps.titleWikipedia) drawWiki(el, ctx, file, deps.titleWikipedia.kindOf(file), deps.titleWikipedia);
    }, deps.readiness, deps.heights, 'selected-wiki');
    const queueWiki = (el: HTMLElement, ctx: MarkdownPostProcessorContext, wiki: TitleWikipediaDeps) => {
        const path = ctx.sourcePath;
        if (!wiki.readBookFolders || !path.endsWith('.md') || path.startsWith('Library/') || path.toLowerCase().endsWith('/resume_session.md')) return;
        const info = ctx.getSectionInfo(el);
        if (!info || !/^## (?:Details|Credits)\s*$/mu.test(info.text)) return;
        const file = deps.app.vault.getFileByPath(path);
        if (!file || !admitted(el, ctx, file)) return;
        const source = sectionProperties(info.text);
        const kind = wikipediaTitleKind(path, source);
        if (!source || !kind || !wikiAnchor(el, kind, info)) return;
        const capture = () => selectedWikipediaTarget(file, wiki, source);
        const pending = deps.readiness && !deps.readiness.ready();
        let target = pending ? undefined : capture();
        if (!pending && !target) return;
        void selectedWiki(el, ctx, {
            onRuntime: () => {target ??= capture();},
            current: () => {
                const context = sectionContext(ctx);
                target ??= capture();
                return !!context && (!context.Type && !context.type || wikipediaTitleKind(path, context) === kind)
                    && !context.jack_preview_of && !!target && target.original() && target.current(source)
                    && wiki.active?.() !== false && ctx.sourcePath === path && ctx.getSectionInfo(el)?.text === info.text && admitted(el, ctx, file);
            }
        });
    };
    const likeDocuments = new Map<string, {path: string; held: boolean}>();
    const process = readySections(async (el, ctx, selectedBook): Promise<void> => {
        if (!selectedBook && (!isLibraryNotePath(ctx.sourcePath) || !admitted(el, ctx))) return;
        const file = deps.app.vault.getFileByPath(ctx.sourcePath);
        if (!file || deps.admitted?.(file, sectionProperties(ctx.getSectionInfo(el)?.text ?? '') ?? null) === false) return;
        const stillAdmitted = selectedBook?.current ?? (() => file.path === ctx.sourcePath && admitted(el, ctx, file));
        // The hot-reload renderer can visit this heading before runtimeReady, while other Library UI is already present.
        // Keep its own cancellable mount so the generic "already drawn" refresh guard cannot strand Listened.
        if (deps.listenedReady && !deps.listened?.() && widgetHeading(el.querySelector(':scope > h2')?.textContent?.trim()) === 'Supporting Material' && !el.querySelector('.library-listened')) listenedSection(el, file, ctx, deps, () => deps.listenedReady!());
        const kind = deps.kindOf(file);
        if (kind === 'playlist' && isWorkPlaylist(deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, file.path)) {
            const info = ctx.getSectionInfo(el); if (!info) return;
            const lines = info.text.split('\n'), from = lines.slice(0, info.lineStart).reduce((n, line) => n + line.length + 1, 0), to = from + lines.slice(info.lineStart, info.lineEnd + 1).join('\n').length;
            if (!playlistHiddenRanges(info.text).some(r => r.from <= from && r.to >= to)) return;
            el.addClass('library-playlist-source');
            const child = new MarkdownRenderChild(el); ctx.addChild(child);
            let content: Element | null = null;
            const hide = () => {if (content?.querySelector('.library-playlist-header')) el.addClass('library-section-hidden');};
            // Postprocessors receive detached blocks. Attach to their actual view only once Obsidian inserts them.
            const attach = () => {content = el.closest('.workspace-leaf-content'); if (!content) return; hide(); content.addEventListener('library-playlist-ready', hide); observer.disconnect();};
            const observer = new MutationObserver(attach);
            observer.observe(deps.app.workspace.containerEl, {childList: true, subtree: true}); attach();
            child.register(() => {observer.disconnect(); content?.removeEventListener('library-playlist-ready', hide);});
            return;
        }
        if (!KINDS.has(kind)) return;
        const heading = el.querySelector(':scope > h2');
        const table = el.querySelector('table');
        const sub = el.querySelector(':scope > h3'), para = el.querySelector(':scope > p'), list = el.querySelector(':scope > ul');
        const entry = el.querySelector(':scope > :is(h4, h5, h6, blockquote, ol)');
        if (!heading && !table && !sub && !para && !list && !entry && !deps.titleWikipedia) return;
        const info = ctx.getSectionInfo(el);
        if (!info) return;
        const note = noteLines(info.text), lines = note.lines;
        const own = (root: HTMLElement, owner: MarkdownRenderChild | MarkdownPostProcessorContext = ctx, shelf?: HTMLElement) => {
            if (!sectionContext(ctx)?.jack_preview_of) bindTitleWidget(deps.app, file, root, owner, shelf);
        };
        const moreLike = deps.moreLike?.(), fmLike = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const previousLike = likeDocuments.get(ctx.docId), retainedLike = previousLike?.path === file.path ? previousLike : undefined;
        if (moreLike && qualifies(kind, fmLike) && (!moreLike.session.empty.has(file.path) || retainedLike?.held)) {
            // Use the final Details block, after any trailing prose/shelf. Wikipedia inserts before this host.
            const hasDetailsTable = lines.slice(note.h2[info.lineStart] + 1, info.lineEnd + 1).some(line => /^\s*\|/u.test(line));
            const anchor = kind === 'tv-show' ? heading?.textContent?.trim() === 'Credits' ? heading : null : !heading && hasDetailsTable && sectionAt(note, info.lineStart) === 'Details' && endsDetails(note, info.lineEnd) ? el : null;
            if (anchor && !el.querySelector('.library-more-like')) {
                const medium = kind === 'tv-show' ? 'tv' : kind === 'game' ? 'game' : 'movie', id = Number(fmLike[medium === 'game' ? 'IGDB ID' : 'tmdb_id']);
                if (el.ownerDocument.defaultView?.navigator.onLine !== false || moreLike.session.sources.has(`${medium}:${id}`)) {
                    const retained = retainedLike ?? {path: file.path, held: false};
                    likeDocuments.set(ctx.docId, retained);
                    while (likeDocuments.size > 400) likeDocuments.delete(likeDocuments.keys().next().value!);
                    const root = createDiv({cls: 'library-more-like library-ui'});
                    if (kind === 'tv-show') anchor.before(root); else anchor.append(root);
                    const child = new MarkdownRenderChild(root); ctx.addChild(child);
                    let alive = true; child.register(() => {alive = false; root.remove();});
                    const drawn = holdHeight(root, `${file.path}::more-like`, deps.heights, child);
                    void loadChunk<typeof import('./chunks/more-like-this')>('more-like-this').then(chunk => {
                        if (!alive) return;
                        if (!stillAdmitted()) {child.unload(); return;}
                        const mount = chunk.mountMoreLikeThis(root, file, {...moreLike, retained}); child.register(() => mount.destroy());
                        own(root, child, root);
                        drawn();
                    }).catch(() => root.remove());
                }
            }
        }
        // Only a single parsed Quick note may replace its own fragments.
        // CSS requires a successfully drawn sibling before hiding an original.
        const quick = heading && quickNoteBody(lines, info.lineStart);
        if (quick) {
            if (el.childElementCount !== 1 || !/^quick note(?:[ \t]+#+)?$/iu.test(heading.textContent?.trim() ?? '')
                || lines.slice(info.lineStart + 1, info.lineEnd + 1).some(line => line.trim())) return;
            const host = el.ownerDocument.createElement('div');
            host.className = 'library-quick-note-host';
            heading.after(host);
            const child = new MarkdownRenderChild(host);
            ctx.addChild(child);
            child.register(() => host.remove());
            mountQuickNote(el, host, file, deps.app, child, quick.text);
            own(host, child);
            return;
        }
        const owner = quickNoteHeadingOf(lines, info.lineStart);
        if (owner >= 0) {
            if (!heading && quickNoteHeadingOf(lines, info.lineEnd) === owner && !el.hasClass('library-quick-note-original')) {
                el.addClass('library-quick-note-original');
                const child = new MarkdownRenderChild(el);
                ctx.addChild(child);
                child.register(() => el.removeClass('library-quick-note-original'));
            }
            return;
        }

        if (heading && /^(?:Review|Season Review|Series Review)$/u.test(heading.textContent?.trim() ?? '')) {
            mountReviewLine(heading as HTMLElement, deps.app, file, kind, () => noteLines(info.text).lines, query => deps.openLens?.(query, file), child => {
                ctx.addChild(child);
                own(child.containerEl, child);
            });
        }
        if (kind === 'movie') {
            if (heading && widgetHeading(heading.textContent?.trim()) === 'Box Office' && !hasMediaChart(note) && !el.querySelector('.library-chart')) {
                const root = el.createDiv({cls: 'library-chart library-note-chart'});
                heading.after(root);
                const child = new MarkdownRenderChild(root);
                ctx.addChild(child);
                const drawn = holdHeight(root, `${file.path}::chart`, deps.heights, child);
                // Missing data omits the generated chart only. The heading belongs to the note.
                let alive = true;
                child.register(() => {alive = false;});
                await mountChartCard(root, file, deps.chart, cleanup => child.register(cleanup)).then(drew => {
                    if (!drew) {root.remove(); return;}
                    if (alive && root.parentElement === el && stillAdmitted()) own(root, child);
                    drawn();
                }, () => root.remove());
            }
            // A one-column list has no figures column. Keep its original table.
            if (table && sectionAt(note, info.lineStart) === 'Box Office' && table.rows[0]?.cells.length === 1) return;
            if (table && !table.closest('details') && sectionAt(note, info.lineStart) === 'Box Office') cleanFigures(table, {card: true});
            if (table && !table.closest('details') && sectionAt(note, info.lineStart) === 'Box Office' && !hasFigures(table)) el.addClass('library-section-hidden');
            else if (table && !table.closest('details') && sectionAt(note, info.lineStart) === 'Box Office') {
                const wrapper = table.closest('.table-wrapper') ?? table;
                const details = createEl('details', {cls: 'library-figures library-ui'});
                const summary = details.createEl('summary', {text: 'Figures'});
                wrapper.replaceWith(details);
                details.appendChild(wrapper);
                renderFacts(table);
                own(summary);
            }
        }

        if (table && !table.closest('.callout, .internal-embed') && (kind === 'movie' || kind === 'book') && HISTORY_HEADING[kind].test(subSectionAt(note, info.lineStart) || sectionAt(note, info.lineStart))) historyDates(table, kind === 'movie');
        const placement = () => connectionPlacement(info.text, kind, file.path);
        const ownsShelf = () => lines.some((line, i) => !note.protected.has(i) && /^## Connections[ \t]*\r?$/u.test(line))
            || (deps.renderBlocks?.() !== false && !!placement());
        if ((sub || para || list) && sectionAt(note, info.lineStart) === 'Credits') {
            const rows = newTitleRows(el);
            let connections: MarkdownRenderChild | undefined;
            const part = sub ? (sub.textContent ?? '').trim() : subSectionAt(note, info.lineStart);
            const boundary = kind === 'game' ? [...note.edges].find(i => i > info.lineEnd) : undefined;
            const companies = kind === 'game' && info.lineStart > note.h2[info.lineStart]
                && companyRows(boundary !== undefined ? lines.slice(0, boundary) : lines,
                    note.h2[info.lineStart] + 1, fmLike, info.lineEnd);
            if (companies && (part === 'Developers' || part === 'Publishers')) {
                if (!sub) renderCompanies(el, file, {app: deps.app, index: deps.companies, connections: deps.connections, cover: file => deps.cover(file), compact: deps.isMobile()}, 'game', part === 'Developers' ? 'Developer' : 'Publisher');
            } else if (para && part === 'Cast') enhanceCast(el, deps.isMobile(), lines.slice(info.lineStart, info.lineEnd + 1));
            else if (para && (part === 'Crew' || part === 'Production')) enhanceCrew(el, lines.slice(info.lineStart, info.lineEnd + 1));

            if (para && kind === 'movie' && part === 'Crew') renderCompanies(el, file, {app: deps.app, index: deps.companies, connections: deps.connections, cover: f => deps.cover(f), compact: deps.isMobile()}, 'movie');
            if (deps.connections && !ownsShelf() && ((para && ((kind === 'movie' && part === 'Crew') || (kind === 'tv-show' && part === 'Production'))) || (companies && !sub && part === 'Developers' && (para || list)))) {
                connections = new MarkdownRenderChild(el);
                ctx.addChild(connections);
                mountConnections(el, file, deps.connections, connections);
            }

            if (para && (part === 'Cast' || part === 'Crew' || part === 'Production')) wirePeople(el, {app: deps.app, sourcePath: file.path, notice: undoNotice});
            for (const row of rows()) {
                if (row.hasClass('library-connections')) own(row, connections, row);
                else own(row);
            }
        }
        if (kind === 'book' && (table || para) && sectionAt(note, info.lineStart) === 'Details') {
            // Section rules carry no Details content; the last paragraph/table still owns the shelf.
            if (endsDetails(note, info.lineEnd)) {
                const child = new MarkdownRenderChild(el); ctx.addChild(child);
                if (deps.connections && !ownsShelf()) {
                    const rows = newTitleRows(el);
                    mountConnections(el, file, deps.connections, child);
                    for (const row of rows()) own(row, child, row);
                }
            }
        }
        if (deps.titleWikipedia) drawWiki(el, ctx, file, kind, deps.titleWikipedia, note);
        const listened = deps.listened?.();
        if (listened && LISTENED_KINDS.has(kind) && widgetHeading(heading?.textContent?.trim()) === 'Supporting Material' && !el.querySelector('.library-listened')) listenedSection(el, file, ctx, deps, () => Promise.resolve(listened));
        if (kind === 'game' && table && sectionAt(note, info.lineStart) === 'Playthroughs') {
            const rows = newTitleRows(el);
            enhancePlaythroughs(el, playthroughStats(parsePlaythroughs(info.text)));
            for (const row of rows()) own(row);
        }
    }, deps.readiness, deps.heights, 'note-widgets');
    return (el: HTMLElement, ctx: MarkdownPostProcessorContext): void => {
        // Retired surfaces must not request even a section snapshot for the external-folder chooser.
        if (isTrackingPath(ctx.sourcePath) || isTrackingFrontmatter(ctx.frontmatter ?? undefined)) return;
        if (isLibraryNotePath(ctx.sourcePath)) {
            if (admitted(el, ctx)) void process(el, ctx);
        } else {
            const selectedBook = bookSection(el, ctx);
            if (selectedBook && admitted(el, ctx)) void process(el, ctx, selectedBook);
            else if (deps.titleWikipedia) queueWiki(el, ctx, deps.titleWikipedia);
        }
    };
}
