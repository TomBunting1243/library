import {documentBlockId} from './document-blocks';
import {documentSlots} from './review-order';
import {hasMovieGenres, linkMovieGenreFacts, type MovieGenreOpener} from './movie-genre';
import {isScopedMovieNote} from './movie-note-eligibility';
import {isTrackingPath} from './tracking-fence';
import {hasTrackingSource, isTrackingFrontmatter, isTrackingNote} from './tracking-write-retired';
import {fullDocumentLink} from './article-book-document';
import {bookSections, companyRows} from './media-section-content';
import {isLocalBookMargins} from './production-edits';
import {readingBookHighlight, readingBookOriginals} from './book-highlight-ranges';
import type {ArticleBookMount} from './article-book-ui';
import {readySections, sectionContext, sectionProperties, stampReadingSection, type SectionReadiness} from './ready-section';










import {displayDate} from './display-format';
import {MarkdownRenderChild, setIcon, type App, type Component, type MarkdownPostProcessorContext, type MarkdownSectionInformation, type TFile} from 'obsidian';
import {mountEpisodeList, mountSeasonGrid, standIn, type TvPageDeps} from './tv-page-widgets';
import type LibraryPlugin from './main';
import {isScopedTvPath} from './tv-import-scope';
import {tvGuideOriginals, tvGuides} from './tv-guide-content';
import {mountPlaysList, parsePlays, playsListEstimate, type PlaysPageDeps} from './plays-widgets';
import {holdHeight, type BlockHeights} from './view-shim';
import {notASummary} from './note-callouts';
import {linkNativeMovieGenres, movieDetails} from './movie-display-integrity';
import type {SlotboxIndex} from './slotbox-note';
import {appendHighlightControl, slotboxControl} from './slotbox-control';
import {HAS} from './auto-header';
import {inspectMarkdown} from './markdown-regions';
import {enhanceGameSessions} from './game-note-body';
import {bindOwnedRoot} from './mobile-sheet';

/** The renderer admits the title. A late control must still belong to that file. */
export function bindTitleControl(app: App, file: TFile, root: HTMLElement): (() => void) | undefined {
    if (app.vault.getFileByPath(file.path) !== file) return;
    const fields = app.metadataCache.getFileCache(file)?.frontmatter;
    if (fields?.jack_preview_of || isTrackingFrontmatter(fields)) return;
    return bindOwnedRoot(app, root);
}

/** Only call at a title widget's creation site. Never infer ownership from authored Markdown. */
export function bindTitleWidget(app: App, file: TFile, root: HTMLElement, owner: Component | MarkdownPostProcessorContext, shelf?: HTMLElement): void {
    const parent = shelf?.parentElement;
    if (shelf && !parent) return;
    const release = bindTitleControl(app, file, root);
    if (!release) return;
    const register = (dispose: () => void) => {
        if ('sourcePath' in owner) {
            const child = new MarkdownRenderChild(root);
            child.register(dispose);
            owner.addChild(child);
        } else owner.register(dispose);
    };
    if (!shelf || !parent) {register(release); return;}
    // More Like This and Connections can withdraw themselves while their section stays mounted.
    const observer = new MutationObserver(() => {if (shelf.parentElement !== parent) stop();});
    let active = true;
    const stop = () => {if (active) {active = false; observer.disconnect(); release();}};
    observer.observe(parent, {childList: true});
    register(stop);
}

/** These synchronous renderers replace a paragraph or insert siblings. Ignore pre-existing lookalikes. */
export function newTitleRows(host: HTMLElement): () => HTMLElement[] {
    const before = new Set(host.children);
    return () => Array.from(host.children).filter((el): el is HTMLElement => !before.has(el) && el.matches(
        '.library-credits-cast, .library-credits-crew, .library-credits-more, .library-companies, .library-connections, .library-plays-stats-wrap'));
}


export const HISTORY_HEADING: Record<'movie' | 'book', RegExp> = {movie: /^(?:Completion History|Rewatches)$/u, book: /^(?:Rereads|Reading [Ll]og)$/u};
/** Show page dates at render time; the Markdown keeps its ISO dates. */
export function historyDates(table: HTMLTableElement, movie = false): void {
    const head = [...table.querySelectorAll('thead th')].map(th => th.textContent?.trim().toLowerCase() ?? '');
    // Only the generated four-column movie layout can use the compact grid.
    // Keep the native header and cell nodes, including links, in reading order.
    if (movie && /^date\|(?:grade|rating)\|theater\|notes$/u.test(head.join('|')) && head.length === 4 &&
        [...table.querySelectorAll('tbody tr')].every(row => row.children.length === 4) &&
        !table.querySelector('[colspan], [rowspan], table')) {
        table.classList.add('library-rewatches');
        // Empty venue/notes cells remain in the table for assistive technology.
        for (const cell of table.querySelectorAll('tbody tr > td:nth-child(n+3)')) {
            cell.classList.toggle('library-watch-empty', !cell.children.length && /^(?:-|)$/u.test(cell.textContent?.trim() ?? ''));
        }
        // Explicit roles retain table navigation when CSS changes display to grid.
        table.setAttribute('role', 'table');
        for (const node of table.querySelectorAll('thead, tbody, tr, th, td')) {
            node.setAttribute('role', node.matches('tr') ? 'row' : node.matches('th') ? 'columnheader' : node.matches('td') ? 'cell' : 'rowgroup');
        }
    }
    const at = head.indexOf('date');
    if (at < 0) return;
    for (const row of table.querySelectorAll('tbody tr')) {
        const cell = row.children[at];
        if (!cell || (cell.tagName !== 'TD' && cell.tagName !== 'TH') || cell.children.length) continue;
        const raw = cell.textContent?.trim() ?? '';
        if (!/^\d{4}-\d{2}(?:-\d{2})?$/u.test(raw)) continue;
        const shown = displayDate(raw);
        if (shown && shown !== raw) cell.textContent = shown;
    }
}

export const MEDIA_TITLES = new Set(['movie', 'book', 'game', 'tv-show', 'tv-season', 'tv-episode']);
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/u;
// Blank, a rule, a comment, or a template's lone label ("***Notes***", "Overall Rating",
// "Finished:") with nothing after it.
const QUIET = /^\s*(?:(?:-{3,}|\*{3,}|_{3,})\s*|%%.*%%\s*|<!--.*-->\s*)?$/u;
const TEMPLATE_LABEL = /^\s*(?:\*{1,3}[\w ]{1,24}\*{1,3}|Overall Rating|Notes|Review|[A-Z][\w ]{0,20}:)\s*$/u;
/** Sections a Library widget mounts on under the heading itself: never folded, even with no Markdown under them. */
const WIDGET_HEADINGS = new Set(['Box Office', 'Supporting Material', 'Episodes', 'Seasons']);

// Preserve the authored heading. Only the two generated variants have aliases.
export const widgetHeading = (value = '') => value === 'Box office' ? 'Box Office'
    : value === 'Supporting material' ? 'Supporting Material' : value;

export const headingAt = (line: string): {level: number; text: string} | null => {
    const m = HEADING.exec(line);
    return m ? {level: m[1].length, text: widgetHeading(m[2])} : null;
};

/** True when the heading on `index` has nothing under it: blank lines, rules, comments and empty sub-headings only. */
export function sectionIsEmpty(lines: readonly string[], index: number, kind?: string): boolean {
    const head = headingAt(lines[index] ?? '');
    if (!head || WIDGET_HEADINGS.has(head.text)) return false;
    // These sections have no template labels. A short bold paragraph is still writing.
    const prose = kind && MEDIA_TITLES.has(kind);
    for (let i = index + 1; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*(```|~~~)/u.test(line)) return false;
        const next = headingAt(line);
        if (next) {if (next.level <= head.level) return true; if (WIDGET_HEADINGS.has(next.text)) return false; continue;}
        if (prose ? !!line.trim() : !QUIET.test(line) && !TEMPLATE_LABEL.test(line)) return false;
    }
    return true;
}

/** The nearest heading line at or above `index`, or -1. */
export function headingAbove(lines: readonly string[], index: number): number {
    for (let i = Math.min(index, lines.length - 1); i >= 0; i--) if (headingAt(lines[i])) return i;
    return -1;
}

// Turning a table into a definition list discards the column headings. Only
// the generated heading pair (or an empty pair) can safely stand aside.
function factColumns(table: HTMLTableElement): boolean {
    if (table.querySelector('caption,tfoot,table,thead :is(th,td) *')) return false;
    const heads = [...table.querySelectorAll('thead tr')];
    if (!heads.length) return true;
    if (heads.length !== 1 || heads[0].children.length !== 2) return false;
    const [label, value] = [...heads[0].children].map(cell => cell.textContent?.trim() ?? '');
    return !label && !value || /^(?:Field|Property|Detail|Metric)$/iu.test(label) && /^Value$/iu.test(value);
}

function factName(label: Element): string {
    return label.textContent?.trim().replace(/^\*\*(.*)\*\*$/u, '$1').trim() ?? '';
}

/** A Details table: every body row has two cells, a label and a value. */
export function factsOf(table: HTMLTableElement): Array<{label: Node[]; value: Node[]}> | null {
    if (!factColumns(table)) return null;
    const rows = [...table.querySelectorAll('tbody tr')];
    if (!rows.length) return null;
    const out: Array<{label: Node[]; value: Node[]}> = [];
    for (const row of rows) {
        const cells = [...row.children].filter(c => c.tagName === 'TD' || c.tagName === 'TH');
        if (cells.length !== 2) return null;
        const [label, value] = cells;
        if (!label.children.length && !value.children.length && !label.textContent?.trim() && !value.textContent?.trim()) continue;


        if (!value.children.length && !label.querySelector(':not(strong)')
            && /^(?:IMDb|TMDB|IGDB|Rotten Tomatoes|Metacritic|Release(?: Date)?|Rating|Score|Runtime|Seasons|Episodes|Budget|Domestic|International|Worldwide)(?: Rating| Gross)?$/iu.test(factName(label))
            && /^(?:(?:N\/?A|None|Unknown|TBA|—|–|-)?(?:\s*\/\s*(?:10|100|5))?|0\/(?:10|100))$/iu.test(value.textContent?.trim() ?? '')) continue;
        // A bold label reads as plain label text; links (TMDB Rating, IGDB Rating) stay links.
        const strong = label.children.length === 1 && label.firstElementChild?.tagName === 'STRONG' && label.textContent?.trim() === label.firstElementChild.textContent?.trim();
        out.push({label: strong ? [...label.firstElementChild.childNodes] : [...label.childNodes], value: [...value.childNodes]});
    }
    return out.length ? out : null;
}

/** Remove import bookkeeping and facts already owned by the chart, preserving multi-column figures. */
export function cleanFigures(table: HTMLTableElement, {card}: {card: boolean}): void {
    const rows = [...table.querySelectorAll('tr')];
    if (!factColumns(table) || !rows.length || rows.some(row => row.children.length !== 2)) return;
    for (const row of table.querySelectorAll('tbody tr')) {
        const [key, cell] = [...row.children];
        if (key.querySelector(':not(strong)') || cell.children.length) continue;
        const label = factName(key), value = cell.textContent?.trim() ?? '';
        if (/^Coverage$/iu.test(label) && /^(?:partial|complete|No box-office figure was supplied by the initial import\.)$/iu.test(value)
            || /^Initial source$/iu.test(label) && /^import$/iu.test(value)
            || card && /^(?:Budget|Imported total|Worldwide gross)$/iu.test(label) && /^\$?[\d,]+(?:\.\d+)?[KMB]?$/iu.test(value)) row.remove();
    }
}

/** The facts another surface already shows, left out of Details in both views. */
export function factsSkip(kind: string, lines: readonly string[], fields?: Record<string, unknown>, note?: NoteLines): string[] {

    const credits = kind === 'game' ? lines.findIndex((line, i) => !note?.protected.has(i) && /^## Credits\s*$/u.test(line)) : -1;
    const end = note && credits >= 0 ? [...note.edges].find(i => i > credits) : undefined;
    const shelf = credits >= 0 && companyRows(end === undefined ? lines : lines.slice(0, end), credits + 1, fields ?? sectionProperties(lines.join('\n')) ?? {});
    // The header shows a game's scores whenever the note carries them.
    const scored = (pattern: RegExp) => kind === 'game' && lines.some(line => pattern.test(line));
    return [...(kind === 'movie' ? ['Runtime', 'Rotten Tomatoes'] : []), ...(shelf ? ['Developer', 'Publisher'] : []), ...(scored(/^Metacritic(?: Rating)?:\s*[1-9]/u) ? ['Metacritic'] : []), ...(scored(/^IGDB Rating:\s*[1-9]/u) ? ['IGDB Rating'] : [])];
}

/** Fact labels as the interface words them; the note keeps its own (the skip list above reads the note's). */
const FACT_LABELS = new Map([['Release Date', 'Release date'], ['TMDB Rating', 'TMDB rating'], ['IMDB Rating', 'IMDb rating'], ['IMDb Rating', 'IMDb rating'], ['IMDB', 'IMDb'], ['IGDB Rating', 'IGDB rating'], ['Time to Beat', 'Time to beat'], ['Box Office (WW)', 'Box office (WW)'], ['Box Office (US)', 'Box office (US)'], ['Box Office (Intl)', 'Box office (Intl)']]);
function wordLabel(node: Node): void {
    if (node.nodeType === 3) {const text = node.textContent?.trim() ?? ''; if (FACT_LABELS.has(text)) node.textContent = FACT_LABELS.get(text) ?? text;}
    else node.childNodes.forEach(wordLabel);
}

export function renderFacts(table: HTMLTableElement, skip: readonly string[] = [], created?: (list: HTMLElement) => void): boolean {

    const facts = factsOf(table)?.filter(f => {
        const label = f.label.map(n => n.textContent ?? '').join('').trim();
        if (!skip.includes(label) || [...f.label, ...f.value].some(n => n.nodeType !== 3)) return true;
        const value = f.value.map(n => n.textContent ?? '').join('').trim();
        if (label === 'Runtime') return !/^(?:\d+h(?: \d+m)?|\d+ ?(?:m|min|minutes))$/u.test(value);
        if (label === 'Rotten Tomatoes') return !/^\d{1,3}%$/u.test(value);
        if (label === 'Metacritic' || label === 'IGDB Rating') return !/^\d{1,3}(?:\.\d+)?(?:\/100)?$/u.test(value);
        return true;
    });
    if (!facts?.length) return false;
    const dl = createEl('dl', {cls: 'library-credits-crew library-facts library-ui'});
    for (const fact of facts) {
        const row = dl.createDiv({cls: 'library-credits-row'});
        const dt = row.createEl('dt');
        dt.append(...fact.label);
        wordLabel(dt);
        const dd = row.createEl('dd');
        dd.append(...fact.value);
        // A bare ISO date reads as a date ("15 Dec 1995"); the Markdown keeps its ISO form.
        const iso = /^\s*(\d{4}-\d{2}-\d{2})\s*$/u.exec(dd.textContent ?? '');
        if (iso && dd.children.length === 0) dd.textContent = displayDate(iso[1]);
    }
    (table.closest('.table-wrapper') ?? table).replaceWith(dl);
    created?.(dl);
    return true;
}


export const PLAYS_SHOWN = 10;
export const smallerImage = (src: string): string => src.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)original\//u, '$1w300/');

export interface RhythmContext {
    note?: NoteLines;
    /** The note's whole text (from getSectionInfo). */
    lines: readonly string[];
    lineStart: number;
    /** The level-2 heading this section sits under. */
    section: string;
    /** The level-3 heading this section sits under, inside its level-2 section. */
    sub: string;
    kind: string;
    /** Does a link resolve to a note? (Reading view passes the metadata cache; tests pass their own.) */
    resolves?(link: string): boolean;
    /** A frontmatter field of the note (Reading view passes the metadata cache). */
    field?(name: string): unknown;
}


export const SUMMARY_KINDS = new Set(['movie', 'tv-show', 'tv-season', 'tv-episode', 'book', 'game', 'article', 'podcast', 'podcast-show', 'youtube-channel', 'podcast-episode', 'youtube-video']);
export {notASummary};

export function labelSummary(el: HTMLElement): void {
    el.addClass('library-summary');
    if (!el.querySelector(':scope > .library-summary-label')) el.prepend(el.createDiv({cls: 'library-summary-label', text: 'Summary'}));
}

/** Reading and Live Preview share the property fallback only when the body has no lede of its own. */
export function fieldSummary(lines: readonly string[], kind: string, fm: Record<string, unknown>): {line: number; text: string} | null {
    if (kind !== 'article' && kind !== 'podcast') return null;
    const start = lines[0] === '---' ? lines.indexOf('---', 1) + 1 : 0;
    const first = lines.findIndex((line, i) => i >= start && /^#{1,6}\s/u.test(line));
    if (first < 0 || !/^##\s/u.test(lines[first]) || !lines.slice(start, first).every(line => !line.trim() || /^>\s*\[!note-toolbar/u.test(line) || /^>/u.test(line) && /note-toolbar|data-ntb/u.test(line))) return null;
    const text = [fm.Summary, fm.Brief].find((v): v is string => typeof v === 'string' && !notASummary(v))?.trim();
    return text ? {line: first, text} : null;
}

/** The same label, inset and long-summary control in both surfaces; this never renders or writes Markdown. */
export function renderFieldSummary(text: string): HTMLElement {
    const lede = createDiv({cls: 'library-lede library-lede-summary'});
    lede.createEl('p', {text});
    labelSummary(lede);
    if (text.length > 520) {
        lede.addClass('is-folded');
        const more = lede.createEl('button', {cls: 'library-lede-more', text: 'More', attr: {type: 'button'}});
        more.addEventListener('click', () => {lede.removeClass('is-folded'); more.remove();});
    }
    return lede;
}







export function noteCallout(el: HTMLElement, callout: HTMLElement): string {
    const type = callout.getAttribute('data-callout');
    if (type !== 'summary' && type !== 'quick-note') return '';
    const content = callout.querySelector<HTMLElement>(':scope > .callout-content'), text = content?.textContent?.trim() ?? '';
    const embedded = Boolean(content?.querySelector('img, .internal-embed, iframe'));
    const empty = !text && !embedded;
    if (type === 'quick-note') {
        el.addClass('library-quick-note-callout');
        el.toggleClass('library-section-hidden', empty);
        return empty ? 'empty-quick-note' : 'quick-note';
    }
    el.addClass('library-summary-callout');
    const p = content?.querySelector(':scope > p');
    if (p) {
        for (const node of [...p.childNodes]) if (node.nodeType === 3 && /^\s*(?:Document Note|Summary)::/u.test(node.textContent ?? '')) node.textContent = (node.textContent ?? '').replace(/^\s*(?:Document Note|Summary)::\s*/u, '');
        const meaningful = [...p.childNodes].filter(n => !(n.nodeType === 3 && !n.textContent?.trim()) && n.nodeName !== 'BR');
        if (meaningful.length === 1 && meaningful[0].nodeName === 'EM') p.addClass('is-plain');
    }
    if (empty || !embedded && notASummary(content?.textContent ?? '')) {el.addClass('library-section-hidden'); return 'no-summary';}
    el.removeClass('library-section-hidden');
    if (text.length > 520 && !callout.querySelector(':scope > .library-lede-more')) {
        el.addClass('is-folded');
        const more = callout.createEl('button', {cls: 'library-lede-more', text: 'More', attr: {type: 'button'}});
        more.addEventListener('click', () => {el.removeClass('is-folded'); more.remove();});
    }
    return 'summary';
}

/** Leave an opening link or row of links in Obsidian's hands. Inspect a copy
 * so aliases, formatting and the original anchors' handlers stay intact. */
function navigationParagraph(el: Element): boolean {
    if (!el.querySelector('a')) return false;
    const copy = el.cloneNode(true) as Element;
    for (const anchor of copy.querySelectorAll('a')) anchor.remove();
    return !/[^\s·•|/→←»«–—-]/u.test(copy.textContent ?? '');
}

/** Applies display-only styling to a rendered section. */
export function applyRhythm(el: HTMLElement, c: RhythmContext, createdFacts?: (list: HTMLElement) => void): string[] {
    const did: string[] = [];
    const only = el.children.length === 1 ? el.firstElementChild : null;
    if (c.kind === 'game' && c.section === 'Playthroughs' && only?.classList.contains('library-game-session')) return did;
    const above = headingAbove(c.lines, c.lineStart);
    // Existing media headings belong to the user, even if the next line is blank.
    if (!MEDIA_TITLES.has(c.kind) && above >= 0 && sectionIsEmpty(c.lines, above, c.kind)) {el.addClass('library-section-hidden'); did.push('empty');}
    if (c.section === 'Details' && (c.kind === 'movie' || c.kind === 'game' || c.kind === 'book')) {
        const table = el.querySelector<HTMLTableElement>(':scope table');
        if (table) {
            if (c.kind === 'movie') movieDetails(table);
            if (renderFacts(table, factsSkip(c.kind, c.lines, undefined, c.note), list => {
                if (c.kind === 'movie') movieDetails(list);
                createdFacts?.(list);
            })) did.push('facts');
        }
    }
    if (c.kind === 'movie' && c.section === 'Box Office') {
        const line = (c.lines[c.lineStart] ?? '').trim();
        if (only?.tagName === 'P' && /^Box-office status: \*\*(?:Imported|No data)\*\*$/u.test(line) && only.textContent?.trim() === line.replace(/\*\*/gu, '')) {el.addClass('library-section-hidden'); did.push('box-office');}
    }
    // Only an opening text paragraph can be a generated lede. Media may have
    // empty text while an embed loads, or a caption that looks like a placeholder.
    if (!c.section && above < 0 && only?.tagName === 'P'
        && !only.querySelector('img, picture, video, audio, iframe, object, embed, svg, canvas, .internal-embed, .external-embed, .media-embed')
        && !navigationParagraph(only)) {
        // The summary written by the Readwise book template: its field labels step aside.
        for (const node of [...only.childNodes]) {
            if (node.nodeType === 3 && /^\s*(?:Document Note|Summary)::\s*$/u.test(node.textContent ?? '')) {node.textContent = ''; did.push('readwise-label');}
            else if (node.nodeType === 3 && /^\s*(?:Document Note|Summary)::/u.test(node.textContent ?? '')) {node.textContent = (node.textContent ?? '').replace(/^\s*(?:Document Note|Summary)::\s*/u, ''); did.push('readwise-label');}
        }
        while (only.firstChild && (only.firstChild.nodeName === 'BR' || (only.firstChild.nodeType === 3 && !only.firstChild.textContent?.trim()))) only.firstChild.remove();
        el.addClass('library-lede');
        const meaningful = [...only.childNodes].filter(n => !(n.nodeType === 3 && !n.textContent?.trim()) && n.nodeName !== 'BR');
        if (meaningful.length === 1 && meaningful[0].nodeName === 'EM') only.addClass('is-plain');
        if ((only.textContent ?? '').length > 520 && !el.querySelector('.library-lede-more')) {
            el.addClass('is-folded');
            const more = el.createEl('button', {cls: 'library-lede-more', text: 'More', attr: {type: 'button'}});
            more.addEventListener('click', () => {el.removeClass('is-folded'); more.remove();});
        }
        did.push('lede');
        if (SUMMARY_KINDS.has(c.kind)) {


            const view = /^`+VIEW\[\{([^}]+)\}\]/u.exec((c.lines[c.lineStart] ?? '').trim())?.[1];
            const shown = view !== undefined ? c.field?.(view) : only.textContent;
            if (notASummary(typeof shown === 'string' ? shown : '')) {el.addClass('library-section-hidden'); did.push('no-summary');}
            else {labelSummary(el); did.push('summary');}
        }
    }
    if (!c.section && above < 0 && only?.hasClass('callout')) {const what = noteCallout(el, only as HTMLElement); if (what) did.push(what);}
    if (c.section === 'Highlights' && (c.kind === 'article' || c.kind === 'podcast' || c.kind === 'book')) {
        // Only the terminal Readwise citation owns the literal closing **.
        for (const a of el.querySelectorAll<HTMLAnchorElement>('p > a[href]')) {
            if (a.textContent !== 'View Highlight' || !/^https:\/\/(?:read\.)?readwise\.io\//iu.test(a.getAttribute('href') ?? '')) continue;
            const before = a.previousSibling, after = a.nextSibling;
            if (before?.nodeType !== 3 || !before.textContent?.endsWith('(') || after?.nodeType !== 3 || after.nextSibling) continue;
            const suffix = after.textContent ?? '';
            if (!/^\)(?:\*\*)?\s*$/u.test(suffix)) continue;
            if (suffix.startsWith(')**')) {after.textContent = suffix.replace('**', ''); did.push('readwise-bold');}
            if (!a.hasClass('external-link')) continue;
            before.textContent = before.textContent.slice(0, -1);
            after.textContent = suffix.replace(/^\)(?:\*\*)?/u, '');
            a.empty(); a.addClass('library-view-highlight'); setIcon(a.createSpan({cls: 'library-view-highlight-icon'}), 'external-link'); a.createSpan({cls: 'library-visually-hidden', text: 'View highlight'});
            did.push('view-highlight');
        }
    }
    if (c.kind === 'article' || c.kind === 'podcast') {


        const at = headingAbove(c.lines, c.lineStart);
        if (at >= 0 && /^## Full Document\s*$/u.test(c.lines[at]) && c.resolves) {
            let end = at + 1; while (end < c.lines.length && !headingAt(c.lines[end])) end++;
            const body = c.lines.slice(at + 1, end).filter(line => line.trim());
            const targets = body.flatMap(line => [...line.matchAll(/\[\[([^\]|#]+)/gu)].map(m => m[1]));
            if (targets.length && targets.every(t => /Full Document Contents\//u.test(t) && !c.resolves!(t)) && body.every(line => /\[\[/u.test(line))) {el.addClass('library-section-hidden'); did.push('dead-document');}
        }
        // The export repeats "Full Document" after the highlights: the second copy steps aside.
        const head = headingAbove(c.lines, c.lineStart);
        if (head >= 0 && /^## Full Document\s*$/u.test(c.lines[head]) && c.lines.slice(0, head).some(line => /^## Full Document\s*$/u.test(line))) {el.addClass('library-section-hidden'); did.push('duplicate');}
    }
    // A channel's Episodes are videos. The heading stays in the note; both views word it (Live Preview in live-widgets).
    if (c.kind === 'youtube-channel' && only?.tagName === 'H2' && /^## Episodes\s*$/u.test(c.lines[c.lineStart] ?? '')) {
        for (const node of [...only.childNodes]) if (node.nodeType === 3 && node.textContent?.trim() === 'Episodes') {node.textContent = 'Videos'; did.push('videos');}
    }
    if ((c.kind === 'podcast-show' || c.kind === 'youtube-channel') && c.section === 'Episodes') {

        const list = el.querySelector(':scope > ul');
        const items = list ? list.querySelectorAll(':scope > li').length : 0;
        if (list && items > PLAYS_SHOWN && !el.querySelector('.library-plays-more')) {
            el.addClass('library-plays', 'is-folded');
            const more = el.createEl('button', {cls: 'library-plays-more', text: `Show all ${items}`, attr: {type: 'button'}});
            more.addEventListener('click', () => {el.removeClass('is-folded'); more.remove();});
            did.push('plays-fold');
        }
    }
    for (const img of el.querySelectorAll('img')) {
        const src = img.getAttribute('src') ?? '';
        const small = smallerImage(src);
        if (small !== src) {img.setAttribute('src', small); did.push('image');}
    }
    return did;
}

/** The show note's season callouts: each season's link target → its poster (a 342px rendition). */
export function seasonImages(lines: readonly string[]): Map<string, string> {
    const out = new Map<string, string>();
    for (let i = 0; i < lines.length; i++) {
        const link = /^>\s*\[![\w-]+\][-+]?\s*\*\*\[\[([^\]|#]+)/u.exec(lines[i]);
        if (!link) continue;
        const img = /^>\s*!\[[^\]]*\]\((https?:[^)\s]+)\)/u.exec(lines[i + 1] ?? '');
        if (img) out.set(link[1].trim().replace(/\.md$/u, ''), img[1].replace(/\/t\/p\/original\//u, '/t/p/w342/'));
    }
    return out;
}


export function seasonYears(lines: readonly string[]): Map<string, string> {
    const out = new Map<string, string>();
    for (let i = 0; i < lines.length; i++) {
        const link = /^>\s*\[![\w-]+\][-+]?\s*\*\*\[\[([^\]|#]+)/u.exec(lines[i]);
        if (!link) continue;
        for (const line of lines.slice(i + 1, i + 4)) {const year = /^>\s*\*((?:19|20)\d{2})\b/u.exec(line); if (year) {out.set(link[1].trim().replace(/\.md$/u, ''), year[1]); break;}}
    }
    return out;
}

export interface PageRhythmDeps {
    admitted?(file: TFile, fields?: Record<string, unknown> | null): boolean;
    plainMarkdown?(file: TFile, context: MarkdownPostProcessorContext): boolean;
    articleBook?: ArticleBookMount;
    movieGenre?: MovieGenreOpener;
    readiness?: SectionReadiness;
    app: App;
    slotbox?: SlotboxIndex;
    /** The settled header typography, derived from this already-loaded source. */
    headerClass?(file: TFile, text: string): string;
    /** The note's Library kind, or '' before Library is ready. */
    kindOf(file: TFile): string;
    /** Null until Library's index is ready. */
    tv(): TvPageDeps | null;
    scopedTvKind?(file: TFile): string;

    plays?(): PlaysPageDeps | null;
    heights?: BlockHeights;
}
const EXCLUDED = new Set(['Library/Movies/RESUME_SESSION.md']);


export interface NoteLines {readonly text: string; readonly lines: string[]; readonly h2: Int32Array; readonly h3: Int32Array; readonly protected: ReadonlySet<number>; readonly edges: ReadonlySet<number>;}
let lastNote: NoteLines = {text: '', lines: [''], h2: Int32Array.of(-1), h3: Int32Array.of(-1), protected: new Set(), edges: new Set()};
export function noteLines(text: string): NoteLines {
    if (text === lastNote.text) return lastNote;
    const lines = text.split('\n'), h2 = new Int32Array(lines.length), h3 = new Int32Array(lines.length);
    let two = -1, three = -1;
    const literal = new Set<number>();
    // Start after YAML so quoted examples in properties cannot open a fence.
    const offset = /^(?:\uFEFF)?---\r?\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*\r?(?:\n|$)/u.exec(text)?.[0] ?? '';
    let row = offset.split('\n').length - 1;
    const body = text.slice(offset.length), edges = new Set<number>();
    let slots: Set<number> | undefined;
    try {slots = new Set(documentSlots(body).flatMap(slot => [slot.start, slot.to]));}
    catch { /* During an incomplete edit, still keep each marker outside replacements. */ }
    inspectMarkdown(body, (value, at, protectedLine) => {
        if (protectedLine) literal.add(row);
        else if ((slots ? slots.has(at) : /^<!-- \/?folio-slot:/u.test(value))
            || (value === '```library' && lines[row + 2]?.replace(/\r$/u, '') === '```' && documentBlockId(lines[row + 1].replace(/\r$/u, '')))) edges.add(row);
        row++;
    }, {standaloneDollar: true, standaloneDetailsClose: true});
    for (let i = 0; i < lines.length; i++) {
        if (edges.has(i)) {two = -1; three = -1;}
        const line = literal.has(i) ? '' : lines[i];
        if (line.startsWith('## ')) {three = -1; if (/^## (.+?)\s*$/u.test(line)) two = i;} else if (/^### (.+?)\s*$/u.test(line)) three = i;
        h2[i] = two; h3[i] = three;
    }
    return lastNote = {text, lines, h2, h3, protected: literal, edges};
}
// Only this run's actual render can claim the heading. Empty guides keep
// native Markdown, so a missing list alone does not imply a missed mount.
const selectedGuides = new WeakMap<Element, {file: TFile; path: string; kind: string; root: HTMLElement | null}>();

/** A custom guide rendered before readiness can have a fresh header but no list.
 * Use the same admission and Markdown parser as drawTv, without queuing old sections. */
export function missingSelectedTvGuide(plugin: Pick<LibraryPlugin, 'app' | 'settings' | 'scopedTvKind'>,
    file: TFile, text: string, reading: HTMLElement): boolean {
    const {path} = file, root = plugin.settings.mediaFolders?.paths.tv;
    if (!root || plugin.settings.plainMarkdown || path.startsWith('Library/') || !path.endsWith('.md')
        || !reading.isConnected || !isScopedTvPath(root, path, plugin.app.vault.configDir)
        || plugin.app.vault.getFileByPath(path) !== file) return false;
    const kind = plugin.scopedTvKind(file);
    if (kind !== 'tv-show' && kind !== 'tv-season') return false;
    for (const heading of reading.querySelectorAll('h2')) {
        const owner = selectedGuides.get(heading);
        if (owner?.file !== file || owner.path !== path || owner.kind !== kind
            || heading.closest('.markdown-embed, .markdown-embed-content, .internal-embed')) continue;
        if (!owner.root || owner.root.parentElement === heading.parentElement) return false;
    }
    return tvGuides(noteLines(text), kind).headings.size > 0;
}

/** An explicit chart owns the card in both modes. Fenced examples do not. */
export function hasMediaChart(note: NoteLines): boolean {
    return note.lines.some((line, i) => /^```library\s*$/u.test(line) && !note.protected.has(i)
        && /^\s*view\s+media-chart(?:\s|$)/u.test(note.lines[i + 1] ?? ''));
}

/** The level-2 heading the line at `index` sits under, or ''. */
export function sectionAt(note: NoteLines, index: number): string {
    const at = note.h2[Math.max(0, Math.min(index, note.lines.length - 1))];
    return at < 0 ? '' : widgetHeading(/^## (.+?)\s*$/u.exec(note.lines[at])?.[1]);
}
/** The level-3 heading the line at `index` sits under inside its level-2 section, or ''. */
export function subSectionAt(note: NoteLines, index: number): string {
    const at = note.h3[Math.max(0, Math.min(index, note.lines.length - 1))];
    return at < 0 ? '' : /^### (.+?)\s*$/u.exec(note.lines[at])?.[1] ?? '';
}
function enclosing(note: NoteLines, index: number, level: number): string {
    const {lines} = note;
    for (let i = Math.min(index, lines.length - 1); i >= 0; i--) {
        if (note.edges.has(i)) break;
        if (note.protected.has(i)) continue;
        const h = headingAt(lines[i]);
        if (h && h.level < level) return '';
        if (h?.level === level) return h.text;
    }
    return '';
}

/** Awards: "[[…#Best Actor|Best Actor]] · Won" list items become rows, a gold trophy for a win, a quiet award for a nomination. */
export function renderAwards(el: HTMLElement): number {
    let n = 0;
    for (const li of el.querySelectorAll<HTMLElement>(':scope > ul > li')) {
        if (li.hasClass('library-award')) continue;
        const last = li.lastChild;
        const m = last?.nodeType === 3 ? /\s*·\s*(Won|Nominated)\s*$/u.exec(last.textContent ?? '') : null;
        if (!m) continue;
        last!.textContent = (last!.textContent ?? '').slice(0, m.index);
        const won = m[1] === 'Won';
        li.addClass('library-award', won ? 'is-won' : 'is-nominated');
        const icon = createSpan({cls: 'library-award-icon'});
        setIcon(icon, won ? 'trophy' : 'award');
        li.prepend(icon);
        li.createSpan({cls: 'library-award-result', text: won ? 'Won' : 'Nominated'});
        n++;
    }
    if (n) el.addClass('library-awards');


    const markHead = (): void => {for (let prev = el.previousElementSibling, i = 0; prev && i < 3; prev = prev.previousElementSibling, i++) {
        if (prev.querySelector(':scope > h2') || prev.querySelector(':scope > ul')) break;
        if (prev.querySelector(':scope > :is(h3,h4)')) {prev.addClass('library-awards-head'); break;}
    }};
    if (n) {if (el.isConnected) markHead(); else el.ownerDocument.defaultView?.requestAnimationFrame(markHead);}
    return n;
}

export function foldWhenEmpty(el: HTMLElement, tag = 'h3', title = 'Read'): void {
    const heading = (): HTMLElement | null => {
        let prev = el.previousElementSibling;
        for (let i = 0; prev && i < 3; i++, prev = prev.previousElementSibling) if (prev.querySelector(`:scope > ${tag}`)?.textContent?.trim() === title) return prev as HTMLElement;
        return null;
    };
    const check = () => {
        const count = el.querySelector('.bases-toolbar-result-count')?.textContent?.trim() ?? '';
        if (!count) return;
        const empty = /^0\b/u.test(count) && !el.ownerDocument.contains(heading()?.querySelector('.library-marginalia') ?? null);
        el.toggleClass('library-section-hidden', empty);
        heading()?.toggleClass('library-section-hidden', empty);
    };
    const win = el.ownerDocument.defaultView;
    if (!win) return;
    const observer = new win.MutationObserver(check);
    observer.observe(el, {childList: true, subtree: true, characterData: true});
    win.setTimeout(check, 0);
    win.setTimeout(() => observer.disconnect(), 15000);
}

function nativeBookContent(note: NoteLines, info: MarkdownSectionInformation, section: string): boolean {
    if (!/^(?:Highlights|Full Document)$/iu.test(section)) return false;
    const at = note.h2[info.lineStart];
    return note.h2[info.lineEnd] !== at || !bookSections(note).has(at);
}

export function pageRhythm(deps: PageRhythmDeps) {
    // A Details table can be converted before readiness. Keep that exact list for the admitted render.
    const earlyFacts = new WeakMap<HTMLElement, {file: TFile; list: HTMLElement}>();
    const drawTv = async (el: HTMLElement, ctx: MarkdownPostProcessorContext, file: TFile,
        kind: string, info: MarkdownSectionInformation): Promise<void> => {
        if (kind !== 'tv-season' && kind !== 'tv-show') return;
        const note = noteLines(info.text), guides = tvGuides(note, kind);
        if (!guides.headings.has(note.h2[info.lineStart])) return;
        const guide = guides.headings.get(info.lineStart);
        const path = file.path;
        const tv = deps.tv();
        if (!tv) return;
        for (const original of tvGuideOriginals(el, note, guides, info.lineStart, info.lineEnd)) standIn(path, original);
        if (!guide) return;
        const heading = el.querySelector(':scope > h2');
        if (!heading) return;
        if (el.querySelector(':scope > .library-ep-rows, :scope > .library-season-grid')) return;
        const root = el.createDiv();
        // A selected-folder guide bypasses readySections. Its actions still belong to this
        // plugin instance, even when Obsidian retains the guide beside a new header on reload.
        stampReadingSection(root);
        heading.after(root);
        const scope = new MarkdownRenderChild(root);
        ctx.addChild(scope);
        let alive = true;
        const owner = {file, path, kind, root: root as HTMLElement | null};
        if (!path.startsWith('Library/')) selectedGuides.set(heading, owner);
        const empty = () => {if (alive && root.parentElement === el) owner.root = null;};
        scope.register(() => {
            alive = false;
            if (selectedGuides.get(heading) === owner) selectedGuides.delete(heading);
        });
        const drawn = holdHeight(root, `${path}::${kind === 'tv-season' ? 'episodes' : 'seasons'}`, deps.heights, scope);
        const {count} = guide, lines = kind === 'tv-show' ? guide.runs.flatMap(run => note.lines.slice(run.first, run.last + 1)) : [];
        await (kind === 'tv-season' ? mountEpisodeList(root, file, tv, count, empty) : mountSeasonGrid(root, file, tv, count, seasonImages(lines), seasonYears(lines), empty)).then(drawn);
        if (alive && root.parentElement === el && file.path === path && ctx.sourcePath === path
            && (path.startsWith('Library/') ? deps.kindOf(file) : deps.scopedTvKind?.(file)) === kind) {
            bindTitleWidget(deps.app, file, root, scope);
        }
    };
    const process = async (el: HTMLElement, ctx: MarkdownPostProcessorContext): Promise<void> => {
        const path = ctx.sourcePath;
        if (!path.endsWith('.md') || EXCLUDED.has(path)) return;
        const info = ctx.getSectionInfo(el);
        if (!info || hasTrackingSource(info.text)) return;
        const file = deps.app.vault.getFileByPath(path);
        if (!file || deps.plainMarkdown?.(file, ctx) || isTrackingNote(deps.app, file)
            || deps.admitted?.(file, sectionProperties(info.text) ?? null) === false) return;
        const legacy = path.startsWith('Library/');
        const scopedTv = !legacy ? deps.scopedTvKind?.(file) : '';
        if (scopedTv) {
            await drawTv(el, ctx, file, scopedTv, info);
            return;
        }
        const kind = legacy || isLocalBookMargins(deps.app, file) ? deps.kindOf(file) : '';
        const localBook = kind === 'book' || (!kind && !!deps.articleBook && isLocalBookMargins(deps.app, file));
        const genres = (list: HTMLElement, nativeTable = false) => (nativeTable ? linkNativeMovieGenres : linkMovieGenreFacts)(list, file, deps.movieGenre,
            () => el.contains(list) && file.path === path && ctx.sourcePath === path && !deps.plainMarkdown?.(file, ctx),
            dispose => {const owner = new MarkdownRenderChild(list); owner.register(dispose); ctx.addChild(owner);});
        if (!legacy && !localBook) {
            const table = deps.movieGenre && el.querySelector<HTMLTableElement>(':scope table');
            if (table && sectionAt(noteLines(info.text), info.lineStart) === 'Details' && hasMovieGenres(info.text)) {
                const source = sectionProperties(info.text);
                if (isScopedMovieNote((source === undefined ? sectionContext(ctx) : source) ?? {}, path)) genres(table);
            }
            return;
        }
        const note = noteLines(info.text), {lines} = note;
        if (legacy && !SUMMARY_KINDS.has(kind)) return;
        const section = enclosing(note, info.lineStart, 2), sub = enclosing(note, info.lineStart, 3);
        if(deps.slotbox&&deps.headerClass&&(kind==='article'||kind==='book'))el.toggleClass(HAS,deps.headerClass(file,info.text)===HAS);
        const native = localBook && nativeBookContent(note, info, section);
        if (kind === 'game' && section === 'Playthroughs')
            enhanceGameSessions(el, info.text, deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, info.lineStart);
        if (legacy && (!native || sectionIsEmpty(lines, note.h2[info.lineStart], kind))) {
            const early = earlyFacts.get(el);
            earlyFacts.delete(el);
            let facts = early?.file === file ? early.list : undefined;
            applyRhythm(el, {note, lines, lineStart: info.lineStart, section, sub, kind, resolves: link => deps.app.metadataCache.getFirstLinkpathDest(link, path) !== null, field: (name): unknown => deps.app.metadataCache.getFileCache(file)?.frontmatter?.[name] as unknown}, list => {facts = list;});
            if (facts && el.contains(facts) && section === 'Details' && ['movie', 'book', 'game'].includes(kind)) {
                bindTitleWidget(deps.app, file, facts, ctx);
                if (kind === 'movie' && !sectionContext(ctx)?.jack_preview_of) genres(facts);
            } else if (kind === 'movie' && section === 'Details' && deps.movieGenre && !sectionContext(ctx)?.jack_preview_of) {
                const table = el.querySelector<HTMLTableElement>(':scope table');
                if (table) genres(table, true);
            }
        }
        if (native) {
            if (!deps.slotbox || !deps.articleBook || section.toLowerCase() !== 'highlights') return;
            const part = readingBookHighlight(note, info.lineStart, info.lineEnd);
            if (!part) return;
            const original = readingBookOriginals(el, part);
            if (!original) return;
            const host = el.createDiv(), child = new MarkdownRenderChild(host);
            let active = true;
            child.register(() => {
                active = false;
                for (const node of original) node.classList.remove('library-book-highlight-original');
                host.remove();
            });
            ctx.addChild(child);
            await deps.articleBook(host, file, child, part, info.text);
            // Do not hide anything until the exact replacement has actually rendered.
            if (!active) return;
            const current = ctx.getSectionInfo(el);
            if (host.parentElement !== el || !host.querySelector('.library-ab-entry') || current?.text !== info.text
                || current.lineStart !== info.lineStart || current.lineEnd !== info.lineEnd || deps.plainMarkdown?.(file, ctx)
                || original.some(node => node.parentElement !== el)) {child.unload(); return;}
            for (const node of original) node.classList.add('library-book-highlight-original');
            return;
        }
        if (section === 'Full Document' && kind === 'article' && fullDocumentLink(info.text)) {
            el.addClass('library-ab-document-original');
            const child = new MarkdownRenderChild(el); child.register(() => el.removeClass('library-ab-document-original')); ctx.addChild(child); return;
        }
        if (deps.slotbox && deps.articleBook && (kind === 'article' || localBook) && section.toLowerCase() === 'highlights') {
            if (!localBook) deps.slotbox.source(file, info.text);
            const heading = el.querySelector<HTMLElement>('h2');
            const host = heading ? el.createDiv() : null;
            if (!host) el.addClass('library-ab-original');
            const original = Array.from(el.children).filter(child => child !== host) as HTMLElement[];
            for (const child of original) child.addClass('library-ab-original');
            const child = new MarkdownRenderChild(host ?? el);
            child.register(()=>{el.removeClass('library-ab-original');for(const node of original)node.removeClass('library-ab-original');host?.remove();});
            ctx.addChild(child);
            if(host)await deps.articleBook(host,file,child,'margins',info.text);
            return;
        }
        if (!legacy) return;
        if (deps.slotbox && (kind === 'article' || kind === 'book')) {
            const index = deps.slotbox, highlights = index.source(file, info.text, kind === 'book' ? 'file' : 'all').filter(h => h.lineEnd >= info.lineStart && h.lineStart <= info.lineEnd);
            const quotes = Array.from(el.querySelectorAll<HTMLElement>('blockquote')).filter(q => !q.closest('.callout'));
            quotes.forEach((quote, i) => {
                const highlight = highlights[i], end = quote.querySelector<HTMLParagraphElement>('p:last-of-type');
                if (!highlight || !end || end.querySelector('.library-slotbox-control')) return;
                const control = slotboxControl(deps.app, file, highlight, index, el.ownerDocument);
                appendHighlightControl(end, control.el);
                const child = new MarkdownRenderChild(control.el); child.register(control.destroy); ctx.addChild(child);
                if (kind === 'book') bindTitleWidget(deps.app, file, control.el, child);
            });
        }
        if (section === 'Awards' && kind === 'movie') renderAwards(el);


        if (kind === 'podcast' && el.querySelector(':scope > h2') && !el.querySelector('.library-lede')) {
            const summary = fieldSummary(lines, kind, deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {});
            if (summary?.line === info.lineStart) el.prepend(renderFieldSummary(summary.text));
        }
        // An empty "Read" base (no articles tagged here, no Readwise matches) folds with its heading, and returns if one arrives.
        if (!MEDIA_TITLES.has(kind) && section === 'Supporting Material' && sub === 'Read' && /^```base/u.test(lines[info.lineStart] ?? '')) foldWhenEmpty(el);

        if ((kind === 'podcast-show' || kind === 'youtube-channel') && section === 'Episodes') {
            const plays = deps.plays?.();
            if (!plays) return;
            const heading = el.querySelector(':scope > h2');
            if (!heading) {if (el.querySelector(':scope > ul')) standIn(path, el); return;}
            if (el.querySelector('.library-plays-rows')) return;
            const root = el.createDiv();
            heading.after(root);
            const scope = new MarkdownRenderChild(root);
            ctx.addChild(scope);
            const drawn = holdHeight(root, `${path}::plays`, deps.heights, scope), count = parsePlays(lines).length;
            if (count) {root.setCssProps({'--library-reserve': `${playsListEstimate(count)}px`}); root.addClass('is-reserving');}
            mountPlaysList(root, file, lines, plays, scope);
            drawn();
            return;
        }
        await drawTv(el, ctx, file, kind, info);
    };
    const regular = readySections(process, deps.readiness, deps.heights, 'page-rhythm', (el, ctx) => {
        // The eventual widget already owns this Markdown. Fold it before the first paint, not when readiness lands.
        const info = ctx.getSectionInfo(el), file = deps.app.vault.getFileByPath(ctx.sourcePath);
        if (!info || !file || hasTrackingSource(info.text)) return;
        if (deps.admitted?.(file, sectionProperties(info.text) ?? null) === false) return;
        const kind = deps.kindOf(file);
        if (!MEDIA_TITLES.has(kind)) return;
        const note = noteLines(info.text), section = sectionAt(note, info.lineStart), sub = subSectionAt(note, info.lineStart);
        if (kind === 'book' && nativeBookContent(note, info, section)) return;
        applyRhythm(el, {note, lines: note.lines, lineStart: info.lineStart, section, sub, kind, resolves: link => deps.app.metadataCache.getFirstLinkpathDest(link, ctx.sourcePath) !== null, field: name => deps.app.metadataCache.getFileCache(file)?.frontmatter?.[name] as unknown}, list => earlyFacts.set(el, {file, list}));
        if (kind === 'tv-season' || kind === 'tv-show') {
            const originals = tvGuideOriginals(el, note, tvGuides(note, kind), info.lineStart, info.lineEnd)
                .filter(node => !node.hasClass('library-section-hidden'));
            if (!originals.length) return;
            for (const node of originals) standIn(ctx.sourcePath, node);
            return () => {for (const node of originals) node.removeClass('library-section-hidden');};
        }
        if (el.querySelector(':scope > h2')) return;
        const plays = (kind === 'podcast-show' || kind === 'youtube-channel') && section === 'Episodes' && el.querySelector(':scope > ul');
        if (!plays) return;
        const hidden = el.hasClass('library-section-hidden');
        standIn(ctx.sourcePath, el);
        return () => {if (!hidden) el.removeClass('library-section-hidden');};
    });
    return (el: HTMLElement, ctx: MarkdownPostProcessorContext): void => {
        if (isTrackingPath(ctx.sourcePath) || isTrackingFrontmatter(ctx.frontmatter ?? undefined)) return;
        const file = deps.app.vault.getFileByPath(ctx.sourcePath);
        if (file && (deps.plainMarkdown?.(file, ctx) || isTrackingNote(deps.app, file))) return;
        if (ctx.sourcePath.startsWith('Library/')) void regular(el, ctx);
        else if (!deps.readiness || deps.readiness.active()) {
            if (!deps.readiness || deps.readiness.ready()) void process(el, ctx);
        }
    };
}
