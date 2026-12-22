import {documentSlots} from './review-order';
import {bindMovieReview} from './review-history';
import {connectionPlacement} from './connection-placement';
import {hasMovieGenres, linkMovieGenreFacts, type MovieGenreOpener} from './movie-genre';
import {isScopedMovieNote} from './movie-note-eligibility';
import {hasTrackingSource, isTrackingFrontmatter, isTrackingNote} from './tracking-write-retired';
import {isLocalBookMargins} from './production-edits';
import {mixedBookHighlights, type BookHighlightRange} from './book-highlight-ranges';
import type {ArticleBookMount} from './article-book-ui';
import {fullDocumentLink} from './article-book-document';
import {bookSections, companyRows} from './media-section-content';
import {isTrackingPath} from './tracking-fence';
import {qualifies} from './more-like-this-qualifies';
import type {MoreLikeDeps} from './more-like-this-view';
import {mountTitleWikipedia, qualifies as titleWikipediaQualifies, selectedWikipediaTarget, titleWikipediaHeight, type TitleWikipediaDeps} from './title-wikipedia-row';







import {loadChunk} from './module-loader';
import {MarkdownRenderer, MarkdownView, Component, parseYaml, editorInfoField, editorLivePreviewField, setIcon, type App, type TFile} from 'obsidian';
import {Prec, StateEffect, StateField, type EditorState, type Extension, type Range, type Transaction} from '@codemirror/state';
import {Decoration, type DecorationSet, EditorView, WidgetType} from '@codemirror/view';
import {episodeListEstimate, mountEpisodeList, mountSeasonGrid, seasonGridEstimate, type TvPageDeps} from './tv-page-widgets';
import {tvGuides} from './tv-guide-content';
import {mountPlaysList, parsePlays, playsListEstimate, type PlaysPageDeps, type ListenedDeps} from './plays-widgets';
import {linkNativeMovieGenres, movieDetails} from './movie-display-integrity';
import {MEDIA_TITLES as REVIEW_KINDS, HISTORY_HEADING, historyDates, sectionIsEmpty, cleanFigures, factsSkip, fieldSummary, renderFieldSummary, noteLines, headingAt, widgetHeading, hasMediaChart, notASummary, renderAwards, renderFacts, seasonImages, seasonYears, SUMMARY_KINDS, bindTitleControl, bindTitleWidget, newTitleRows} from './page-rhythm';
import {mountChartCard, type ChartDeps} from './chart-card';
import {enhanceCast, enhanceCrew, renderCompanies, type CompanyIndex} from './credits-widget';
import {enhancePlaythroughs} from './dossier-view';
import {enhanceGameSessions} from './game-note-body';
import {mountConnections, connectionsEstimate, type ConnectionKind, type ConnectionsDeps} from './connections-core';
import {connectionsLayout} from './section-layout';
import {wirePeople} from './person-links';
import {undoNotice} from './production-edits';
import {parsePlaythroughs, playthroughStats, totalsModel} from './widget-models';
import {hasQuickNoteContent, quickNoteBody, renderQuickNote} from './quick-note-callout';
import {renderReviewLine, reviewFacts} from './review-line';
import {editorViewOf} from './host-seams';
import {summaryCalloutOf} from './note-callouts';
import {holdHeight, BlockHeights} from './view-shim';
import {hiddenSummaryRange} from './summary-visibility';
import {isWorkPlaylist, playlistHiddenRanges} from './playlist-display';
import type {Highlight, SlotboxIndex} from './slotbox-note';
import {slotboxControl} from './slotbox-control';

export type LiveKind = 'history' | 'margins' | 'document-hide' | 'field-summary' | 'title-wiki' | 'more-like' | 'listened' | 'episodes' | 'seasons' | 'facts' | 'movie-genres' | 'awards' | 'boxoffice' | 'credits' | 'companies' | 'plays' | 'played' | 'quicknote' | 'review' | 'empty-section';
export interface LiveBlock {kind: LiveKind; from: number; to: number; source: string; count: number; companyRole?: 'Developer' | 'Publisher'; marginLine?: number; skip?: readonly string[]; personalConnections?: true; side?: number;}
// Share a single parsed Book revision across all of its visible widgets.
// Keep whole-note references out of the serializable LiveBlock description.
const bookPassages = new WeakMap<LiveBlock, BookHighlightRange>();
// One set of controls per guide. Subsequent generated runs stand aside
// independently so the editor owns every intervening paragraph and heading.
const tvRemainders = new WeakMap<LiveBlock, {from: number; to: number}[]>();
function foldTvRemainder(block: LiveBlock, state: EditorState, ranges: Range<Decoration>[]): void {
    for (const {from, to} of tvRemainders.get(block) ?? []) {
        if (!state.selection.ranges.some(r => r.to >= from && r.from <= to)) ranges.push(Decoration.replace({block: true}).range(from, to));
    }
}
export interface LiveWidgetDeps {
    bodies?: import('./media-note-bodies').MediaNoteBodies;
    articleBook?: ArticleBookMount;
    movieGenre?: MovieGenreOpener;
    titleWikipedia?: TitleWikipediaDeps;
    moreLike?(): MoreLikeDeps | null;
    app: App;
    slotbox?: SlotboxIndex;
    /** Existing header typography for already-loaded source; never performs a vault read. */
    headerClass?(file: TFile, text: string): string;
    enabled(): boolean;
    admitted?(file: TFile, fields?: Record<string, unknown> | null): boolean;
    plainMarkdown?(file: TFile): boolean;

    plays?(): PlaysPageDeps | null;
    kindOf(file: TFile): string;
    tv(): TvPageDeps | null;
    scopedTvKind?(file: TFile): string;
    chart: ChartDeps;
    isMobile(): boolean;
    companies: CompanyIndex;
    renderBlocks?(): boolean;
    connections?: ConnectionsDeps;
    cover(file: TFile): string;
    listened?(): ListenedDeps | null;
    /** Remembered heights (so the page doesn't jump while a widget draws). */
    height(key: string): number | undefined;
    remember(key: string, height: number): void;

    openLens?(query: string, from: TFile): void;
}

const HEADING = /^(#{1,6})\s+(.*?)\s*$/u;
const creditParts = (source: string) => source.split(/^(?=### )/mu);
const LISTENED_KINDS = new Set(['movie', 'tv-show', 'game']);
const EXCLUDED = new Set(['Library/Movies/RESUME_SESSION.md']);

/** The note's Library blocks: each a range of source lines (not the heading) and what draws there. Pure, for tests. */
/** Link-only paragraphs stay native, including aliases, formatted link rows,
 * Markdown destinations with parentheses, references and autolinks. */
function navigationLine(line: string): boolean {
    const text = line.trim().replace(/^>\s?/u, '');
    const rest = text.replace(/!?\[\[[^\]\n]+\]\]|!?\[[^\]\n]*\](?:\((?:[^()\\\n]|\\.|\([^()\n]*\))*\)|\[[^\]\n]*\])|<(?:https?:\/\/|mailto:|obsidian:\/\/)[^>\s]+>|(?:https?|obsidian):\/\/\S+/giu, '');
    return rest !== text && !/[^\s*_~·•|/→←»«–—-]/u.test(rest);
}


export function ledeLines(text: string): number[] {
    const lines = noteLines(text).lines, out: number[] = [];
    let at = 0, i = 0;
    if (lines[0] === '---') {i = 1; at = lines[0].length + 1; while (i < lines.length && lines[i] !== '---') {at += lines[i].length + 1; i++;} at += (lines[i]?.length ?? 0) + 1; i++;}
    // Quoted paragraphs (including lazy continuations), callouts and media stay native.
    let native = false, start = 0, linksOnly = true;
    const finishParagraph = () => {
        if (native || linksOnly) out.length = start;
        native = false;
        start = out.length;
        linksOnly = true;
    };
    for (; i < lines.length; i++) {
        const line = lines[i];
        if (HEADING.test(line) || /^\s*(?:```|~~~)/u.test(line)) break;
        if (line.trim() && !/^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u.test(line)) {
            out.push(at);
            native ||= /^ {0,3}>|!\[\[|!\[[^\]]*\](?:\(|\[)|<(?:audio|video|img|picture|iframe|embed|object|svg|blockquote)\b/iu.test(line);
            linksOnly &&= navigationLine(line);
        } else finishParagraph();
        at += line.length + 1;
    }
    finishParagraph();
    return out;
}



export function summaryLines(text: string): {lines: number[]; from: number; to: number} | null {
    const lineAt = (at: number) => text.slice(at, text.indexOf('\n', at) < 0 ? text.length : text.indexOf('\n', at));
    const lede = ledeLines(text).filter(at => {
        const line = lineAt(at).trim(), bare = line.replace(/^>\s?/u, '');
        return !/^\|/u.test(line) && !/^!\[[^\]]*\]\([^)]*\)$/u.test(bare) && !/^`+VIEW\[/u.test(bare) && !notASummary(bare);
    });
    if (!lede.length) return null;
    const lines: number[] = [];
    // Include only blank gaps between consecutive prose lines. Never pull a
    // skipped navigation paragraph back into the decorated range.
    for (const [i, at] of lede.entries()) {
        if (i) {
            const start = lede[i-1] + lineAt(lede[i-1]).length + 1;
            if (!text.slice(start, at).trim()) for (let gap = start; gap < at; gap += lineAt(gap).length + 1) lines.push(gap);
        }
        lines.push(at);
    }
    return {lines, from: lede[0], to: lede[lede.length - 1] + lineAt(lede[lede.length - 1]).length};
}


export function leadBlankLines(text: string): number[] {
    const lines = noteLines(text).lines, out: number[] = [];
    if (lines[0] !== '---') return out;
    let at = lines[0].length + 1, i = 1;
    while (i < lines.length && lines[i] !== '---') {at += lines[i].length + 1; i++;}
    if (i >= lines.length) return out;
    at += lines[i].length + 1;
    for (i++; i < lines.length && !lines[i].trim(); i++) {out.push(at); at += lines[i].length + 1;}
    return out;
}
/** Design 1 fix 5 (9 Nov): Reading view draws a run of blank lines as one paragraph gap, and nothing at all
 * between the header and the first block; Live Preview drew every blank source line at full height. The starts of the
 * lines that collapse: each such run keeps its first blank line, and the lead run under the frontmatter keeps none.
 * Keep editable paragraphs at native height even after the caret moves or a Review widget mounts. */
export function gapLines(text: string, kind: string): number[] {
    const note = noteLines(text), {lines} = note, out: number[] = [];
    const media = REVIEW_KINDS.has(kind);
    let at = 0, i = 0;
    if (lines[0] === '---') {at = lines[0].length + 1; i = 1; while (i < lines.length && lines[i] !== '---') {at += lines[i].length + 1; i++;} if (i >= lines.length) return out; at += lines[i].length + 1; i++;}
    const bodyStart = at, writingSlots = new Set<number>();
    if (media && text.includes('folio-slot:')) {
        try {
            for (const slot of documentSlots(text.slice(bodyStart))) {
                if (/^(?:review|notes|writing-.+)$/u.test(slot.name)) writingSlots.add(bodyStart + slot.start);
            }
        } catch { /* Incomplete delimiters still end a legacy section via note.edges. */ }
    }
    let writingLevel = 0, inWritingSlot = false;
    let fence = false, lead = true, kept = false, afterHeading = false;
    for (; i < lines.length; i++) {
        const line: string = lines[i], blank: boolean = !line.trim();
        if (/^\s*(?:```|~~~)/u.test(line)) fence = !fence;
        if (media && note.edges.has(i)) {
            writingLevel = 0;
            inWritingSlot = writingSlots.has(at);
        } else if (media && !inWritingSlot && !note.protected.has(i) && line.startsWith('#')) {
            const heading = headingAt(line);
            if (heading && (!writingLevel || heading.level <= writingLevel)) {
                writingLevel = /^(?:Review|Season Review|Series Review|Notes)$/u.test(heading.text) ? heading.level : 0;
            }
        }
        // A heading's own margin is the gap under it in Reading, so the blank lines right under a heading collapse too.
        if (!fence && blank) {
            if (i === lines.length - 1 && !line) break; // the note's last line is where typing at the end lands
            if (!(writingLevel || inWritingSlot) && (lead || kept || afterHeading)) out.push(at);
            else kept = true;
        } else {lead = false; kept = false; afterHeading = !fence && /^#{1,6}\s/u.test(line);}
        at += line.length + 1;
    }
    return out;
}
/** The sync's two marker lines around a transcript: Reading view hides comments, and Live Preview does too unless the cursor is on one. */
export function transcriptMarkers(text: string): Array<{from: number; to: number}> {
    return [...text.matchAll(/^<!-- folio-transcript: (?:begin|end) -->$/gmu)].map(match => ({from: match.index, to: match.index + match[0].length}));
}
export function liveBlocks(text: string, kind: string, renderBlocks = true, path = ''): LiveBlock[] {
    if (!SUMMARY_KINDS.has(kind)) return [];
    const placement = connectionPlacement(text, kind, path);
    const note = noteLines(text), {lines} = note, starts: number[] = [];
    let at = 0;
    for (const line of lines) {starts.push(at); at += line.length + 1;}
    const out: LiveBlock[] = [];
    const sourceFields = liveFrontmatter(text), likeFrontmatter = sourceFields ?? {}, showsLikes = qualifies(kind, likeFrontmatter);
    const summary = fieldSummary(lines, kind, likeFrontmatter);
    if (summary && kind !== 'article') out.push({kind: 'field-summary', from: starts[summary.line], to: starts[summary.line], source: summary.text, count: 0});
    let frontmatter = lines[0]?.trim() === '---';
    const heads: Array<{i: number; level: number; text: string}> = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (frontmatter) {if (i > 0 && line === '---') frontmatter = false; continue;}
        if (note.protected.has(i)) continue;
        const m = HEADING.exec(line);
        if (m) heads.push({i, level: m[1].length, text: widgetHeading(m[2])});
    }
    const edges = [...note.edges];
    const sectionEnd = (h: number): number => {
        const level = heads[h].level;
        const boundary = edges.find(i => i > heads[h].i) ?? lines.length;
        for (let k = h + 1; k < heads.length; k++) if (heads[k].level <= level) return Math.min(boundary, heads[k].i);
        return boundary;
    };
    const range = (first: number, last: number, kindOf: LiveKind, count = 0, skip?: readonly string[]) => {
        while (first < last && !lines[first].trim()) first++;
        while (last > first && !lines[last - 1].trim()) last--;
        if (last <= first) return;
        const from = starts[first], to = starts[last - 1] + lines[last - 1].length;
        out.push({kind: kindOf, from, to, source: lines.slice(first, last).join('\n'), count, ...(skip ? {skip} : {}),
            ...(kindOf === 'margins' ? {marginLine: first} : {})});
    };
    /** The first run of table lines ("| … |") inside [first, last). */
    const table = (first: number, last: number): [number, number] | null => {
        let a = -1;
        for (let i = first; i < last; i++) {
            const t = !note.protected.has(i) && /^ {0,3}\|/u.test(lines[i]);
            if (t && a < 0) a = i;
            if (!t && a >= 0) return [a, i];
        }
        return a >= 0 ? [a, last] : null;
    };
    const titleWiki = titleWikipediaQualifies(kind, text);
    for (let h = 0; h < heads.length; h++) {
        const head = heads[h];
        if (head.level !== 2) continue;
        const first = head.i + 1, last = sectionEnd(h);
        if (head.text === 'Credits' && kind === 'tv-show' && showsLikes && !out.some(block => block.kind === 'more-like')) out.push({kind: 'more-like', from: starts[head.i], to: starts[head.i], source: JSON.stringify(likeFrontmatter), count: 0});
        if (titleWiki && !out.some(block => block.kind === 'title-wiki') && ((head.text === 'Details' && kind !== 'tv-show') || (head.text === 'Credits' && kind === 'tv-show'))) {
            let end = last; while (end > first && (!lines[end - 1].trim() || /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u.test(lines[end - 1]))) end--;
            const at = kind === 'tv-show' ? starts[head.i] : starts[end - 1] + lines[end - 1].length;
            out.push({kind: 'title-wiki', from: at, to: at, source: text, count: 0, side: kind === 'tv-show' ? -2 : 1});
        }
        if (kind === 'book' && head.text === 'Highlights') {
            if (bookSections(note).has(head.i)) range(head.i, last, 'margins');
            else for (const part of mixedBookHighlights(note).sections.get(head.i) ?? []) {
                if (part.last >= last) continue;
                range(part.first, part.last + 1, 'margins');
                bookPassages.set(out[out.length - 1], part);
            }
        } else if (kind === 'article' && head.text === 'Highlights' && lines.slice(first, last).some(line => /^>/u.test(line))) range(head.i, last, 'margins');
        else if (kind === 'article' && head.text === 'Full Document' && fullDocumentLink(text)) range(head.i, last, 'document-hide');
        else if (head.text === 'Quick note') {const body = quickNoteBody(lines, head.i); if (body?.text.trim()) range(head.i, Math.min(body.end, last), 'quicknote');}

        else if (/^(?:Review|Season Review|Series Review)$/u.test(head.text) && REVIEW_KINDS.has(kind) && (!sectionIsEmpty(lines, head.i, kind) || reviewFacts(likeFrontmatter, kind, lines))) {const after = starts[head.i] + lines[head.i].length, fm = lines[0] === '---' ? lines.slice(0, lines.indexOf('---', 1) + 1).join('\n') : ''; out.push({kind: 'review', from: after, to: after, source: fm + '\n' + lines.filter(l => /^\|\s*\d{4}-\d{2}-\d{2}\s*\|\s*Rewatch\s*\|/u.test(l)).join('\n'), count: 0});}
        else if (kind === 'tv-season' && head.text === 'Episodes' || kind === 'tv-show' && head.text === 'Seasons') {
            const guide = tvGuides(note, kind).headings.get(head.i);
            if (!guide || !guide.runs.length && !lines.slice(first, last).some(line => line.trim())) continue;
            const at = starts[head.i] + lines[head.i].length;
            const runs = guide.runs.map(part => ({from: starts[part.first], to: starts[part.last] + lines[part.last].length}));
            // A sparse guide can resolve real rows from related notes. Let
            // the controls occupy zero Markdown when no run can stand aside.
            const block: LiveBlock = {kind: kind === 'tv-season' ? 'episodes' : 'seasons', count: guide.count,
                ...(runs[0] ?? {from: at, to: at}), source: runs.map(run => text.slice(run.from, run.to)).join('\n')};
            if (runs.length > 1) tvRemainders.set(block, runs.slice(1));
            out.push(block);
        }


        else if ((kind === 'podcast-show' || kind === 'youtube-channel') && head.text === 'Episodes' && lines.slice(first, last).some(l => l.includes('folio-plays: begin'))) {
            const a = lines.findIndex((l, i) => i >= first && i < last && l.includes('folio-plays: begin')), z = lines.findIndex((l, i) => i > a && i < last && l.includes('folio-plays: end'));
            range(a, z < 0 ? last : z + 1, 'played', parsePlays(lines.slice(first, last)).length);
        }
        else if (head.text === 'Details' && ['movie', 'game', 'book'].includes(kind)) {
            const t = table(first, last);
            if (t) range(t[0], t[1], 'facts', 0, factsSkip(kind, lines, likeFrontmatter, note));
            else if (kind === 'book') {
                // Keep paragraph Markdown in the same facts widget: it also reserves the author shelf's height.
                let a = first, z = last;
                const empty = (line: string) => !line.trim() || /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u.test(line);
                while (a < z && empty(lines[a])) a++;
                while (z > a && empty(lines[z - 1])) z--;
                range(a, z, 'facts');
            }
            if (t && showsLikes && !out.some(block => block.kind === 'more-like')) {
                let end = last;
                while (end > first && (!lines[end - 1].trim() || /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u.test(lines[end - 1]))) end--;
                const offset = starts[end - 1] + lines[end - 1].length;
                out.push({kind: 'more-like', from: offset, to: offset, source: JSON.stringify(likeFrontmatter), count: 0});
            }
        } else if (head.text === 'Awards' && kind === 'movie') range(first, last, 'awards');
        // Box Office: the chart card, with the record folded under Figures (a note with its own chart block keeps it).
        // Credits (films and shows): the cast grid and the crew's label column. Games keep their lines (companies need the index).
        else if (head.text === 'Credits' && ['movie', 'tv-show', 'tv-season'].includes(kind) && !lines.slice(first, last).some((line, i) => note.protected.has(first + i) && /^### /u.test(line))
            && lines.slice(first, last).some(l => /^### (?:Cast|Crew|Production)\s*$/u.test(l))) range(first, last, 'credits');
        // Games: the companies rows (from the note's Developer and Publisher) and the playthrough stats over their table.
        else if (head.text === 'Credits' && kind === 'game' && companyRows(lines.slice(0, last), first, sourceFields ?? undefined)) {
            for (let j = h + 1; j < heads.length && heads[j].i < last; j++) {
                const role = heads[j];
                if (role.level !== 3 || !['Developers', 'Publishers'].includes(role.text)) continue;
                const before = out.length;
                range(role.i + 1, sectionEnd(j), 'companies');
                if (out.length > before) out[before].companyRole = role.text === 'Developers' ? 'Developer' : 'Publisher';
            }
        }
        else if (head.text === 'Playthroughs' && kind === 'game' && lines.slice(first, last).some(l => l.includes('folio-game-history: begin'))) range(first, last, 'plays');
        else if (head.text === 'Supporting Material' && (LISTENED_KINDS.has(kind) || kind === 'book')) {
            const read = lines.findIndex((l, i) => i >= first && i < last && !note.protected.has(i) && /^### Read\s*$/u.test(l));
            if (LISTENED_KINDS.has(kind)) {
                // Anchor after the original Supporting Material, before Read, without replacing any of its Markdown.
                let end = read >= 0 ? read : last;
                while (end > first && !lines[end - 1].trim()) end--;
                const line = end > first ? end - 1 : head.i;
                const at = starts[line] + lines[line].length;
                out.push({kind: 'listened', from: at, to: at, source: '', count: 0});
            }
        }
        // A chart owns a single table at most. Leave headings, paragraphs and
        // subsequent tables in the editor, including when no figures are known.
        else if (head.text === 'Box Office' && kind === 'movie' && !hasMediaChart(note)) {
            const t = table(first, last);
            if (t && t[1] - t[0] >= 2 && /^\s*\|[\s:|-]+$/u.test(lines[t[0] + 1])) {
                if (boxOfficeHasFigures(likeFrontmatter, lines.slice(...t))) range(...t, 'boxoffice');
            } else if (boxOfficeHasFigures(likeFrontmatter, []) || (!sourceFields && !t)) {
                const after = starts[head.i] + lines[head.i].length;
                out.push({kind: 'boxoffice', from: after, to: after, source: '', count: 0});
            }
        }
    }

    if (kind === 'movie' || kind === 'book') for (let h = 0; h < heads.length; h++) {
        const head = heads[h];
        if ((head.level !== 2 && head.level !== 3) || !HISTORY_HEADING[kind].test(head.text)) continue;
        const t = table(head.i + 1, sectionEnd(h));
        if (t && t[1] - t[0] >= 3 && !lines.slice(head.i + 1, t[0]).some(line => /^\s*(```|~~~)/u.test(line))) range(t[0], t[1], 'history', t[1] - t[0] - 2);
    }
    for (let h=0;h<heads.length;h++) {
        const head=heads[h];
        // A heading is editable structure, even when a media title has no prose yet.
        if (REVIEW_KINDS.has(kind) || !sectionIsEmpty(lines, head.i, kind)) continue;
        const last=sectionEnd(h),from=starts[head.i],to=last<lines.length?Math.max(from,starts[last]-1):text.length;
        if (out.some(block=>block.from>=from&&block.from<to)) continue;
        if (out.some(block=>block.kind==='empty-section'&&block.from<=from&&block.to>=to)) continue;
        out.push({kind:'empty-section',from,to,source:'',count:0});
    }
    // An authored shelf changes the owning widget even when its source range is unchanged.
    if ((renderBlocks && placement) || heads.some(head => head.level === 2 && head.text === 'Connections')) {
        // Rendered H3 text can lose Markdown such as **Crew**. Only plain Cast throughout is unambiguous.
        const credits = kind === 'movie' || kind === 'tv-show';
        for (const block of out) {
            if (block.kind === 'facts' && kind === 'book' ||
                block.kind === 'companies' && block.companyRole === 'Developer' ||
                block.kind === 'credits' && credits && creditParts(block.source).some(part =>
                    part.trim() && !/^### Cast[ \t]*(?:\r?\n|$)/u.test(part.trim()))) block.personalConnections = true;
        }
    }
    return out;
}

/** A stale status must not suppress totals, Figures or a chart the asynchronous loader still owns. */
function boxOfficeHasFigures(fm: Record<string, unknown>, lines: readonly string[]): boolean {
    if (totalsModel(fm).stats.length) return true;
    // Only the loader can resolve these files (or show its read error); no filesystem work during decoration building.
    if (['sales_data', 'box_office_data'].some(key => typeof fm[key] === 'string' && fm[key].trim())) return true;
    const rows = lines.filter(line => /^\s*\|/u.test(line));
    // Preserve header/separator positions; only a Coverage body row is bookkeeping rather than a figure.
    const body = rows.slice(2).filter(row => !/^\s*\|\s*\**Coverage\**\s*\|/iu.test(row));
    return body.some(row => row.split('|').slice(2, -1).some(cell => !/^(?:N\/?A|—|–|-|Unknown|TBA)?$/iu.test(cell.trim())));
}

/** The editor's own frontmatter (fresher than the metadata cache while you type). */
function liveFrontmatter(source: string): Record<string, unknown> | null {
    const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(source);
    if (!m) return null;
    try {const fm: unknown = parseYaml(m[1]); return fm && typeof fm === 'object' ? fm as Record<string, unknown> : null;} catch {return null;}
}

/** Identify separators without decorating or replacing them. */
export function loneRules(text: string): Array<{from: number; to: number}> {
    const out: Array<{from: number; to: number}> = [], lines = text.split('\n');
    let at = 0, fence = false, frontmatter = lines[0] === '---';
    lines.forEach((line, i) => {
        if (frontmatter) {if (i > 0 && line === '---') frontmatter = false;}
        else if (/^\s*(?:```|~~~)/u.test(line)) fence = !fence;
        else if (!fence && /^(?:-{3,}|\*{3,}|_{3,})\s*$/u.test(line) && !lines[i - 1]?.trim()) out.push({from: at, to: at + line.length});
        at += line.length + 1;
    });
    return out;
}
/** A channel's "## Episodes" reads as Videos (Reading view's is in page-rhythm); the source returns with the cursor. */
export function channelEpisodesHeading(text: string): {from: number; to: number} | null {
    let at = 0, fence: {char: string; length: number} | null = null;
    for (const line of text.split('\n')) {
        const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
        if (fence) {
            if (mark && mark[1][0] === fence.char && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
        } else if (mark && (mark[1][0] !== '`' || !mark[2].includes('`'))) {
            fence = {char: mark[1][0], length: mark[1].length};
        } else if (/^## Episodes[ \t]*$/u.test(line)) {
            return {from: at + 3, to: at + 3 + 'Episodes'.length};
        }
        at += line.length + 1;
    }
    return null;
}
class VideosHeading extends WidgetType {
    constructor(private readonly text='Videos'){super();}
    eq(other: VideosHeading): boolean {return other.text===this.text;}
    toDOM(): HTMLElement {return createSpan({cls: 'cm-header cm-header-2', text: this.text});}
    ignoreEvent(): boolean {return false;}
}

// CodeMirror can retain a DOM node across equal widget instances. The node owns the original teardown.
const widgetCleanup = new WeakMap<HTMLElement, () => void>();
function retireWidget(dom: HTMLElement): void {
    widgetCleanup.get(dom)?.();
    widgetCleanup.delete(dom);
}

class LiveWidget extends WidgetType {
    constructor(private readonly block: LiveBlock, private readonly file: TFile, private readonly deps: LiveWidgetDeps, private readonly retained?: {held: boolean}, private readonly bookRevision?: symbol) {super();}
    private get key(): string {return `${this.file.path}::live:${this.block.kind}`;}
    eq(other: LiveWidget): boolean {
        // Margin actions capture absolute line numbers even when the passage itself stays identical.
        return other.file === this.file && other.block.kind === this.block.kind && other.block.source === this.block.source
            // Whole Highlights owns its live getter and any unacknowledged drafts.
            // Only mixed passages are tied to an immutable editor revision.
            && (other.bookRevision === this.bookRevision || (!!this.bookRevision && !!other.bookRevision && !bookPassages.has(this.block)))
            && bookPassages.get(other.block) === bookPassages.get(this.block)
            && (!this.deps.connections || other.block.personalConnections === this.block.personalConnections)
            && other.block.companyRole === this.block.companyRole
            && other.block.marginLine === this.block.marginLine && other.block.skip?.join() === this.block.skip?.join();
    }
    get estimatedHeight(): number {
        if (this.block.kind === 'field-summary') return -1;
        if (this.block.kind === 'more-like') return this.deps.isMobile() ? 234 : 246;
        if (this.block.kind === 'title-wiki') return titleWikipediaHeight(this.file.path, this.deps.height(`${this.file.path}::wikipedia`));
        if (this.block.kind === 'empty-section' || this.block.kind === 'document-hide') return 0;
        if (bookPassages.has(this.block)) return -1;
        if (this.block.kind === 'margins') return this.deps.height(`${this.file.path}::margins`) ?? 400;
        const remembered = this.deps.height(this.key);
        if (remembered) return remembered;
        if (this.block.kind === 'movie-genres') return 160;
        const n = Math.max(1, this.block.count);
        const kind = this.deps.kindOf(this.file) as ConnectionKind;
        if (['movie', 'tv-show', 'book', 'game'].includes(kind) && (this.block.kind === 'credits' || this.block.kind === 'companies' || (this.block.kind === 'facts' && kind === 'book'))) {
            const fm = this.deps.app.metadataCache.getFileCache(this.file)?.frontmatter ?? {};
            return (this.block.kind === 'credits' ? 420 : 160) + connectionsEstimate(fm, kind, this.deps.isMobile(), connectionsLayout(this.deps.app));
        }
        return this.block.kind === 'listened' ? 0 : this.block.kind === 'review' ? 26 : this.block.kind === 'quicknote' ? 84 : this.block.kind === 'episodes' ? episodeListEstimate(n) + 16 : this.block.kind === 'played' ? playsListEstimate(n) + 16 : this.block.kind === 'seasons' ? seasonGridEstimate(this.deps.isMobile() ? 358 : 700, n, this.deps.isMobile()) : this.block.kind === 'boxoffice' ? 220 : this.block.kind === 'credits' ? 420 : this.block.kind === 'history' ? 36 + this.block.count * 36 : 160;
    }
    toDOM(view: EditorView): HTMLElement {
        if (this.block.kind === 'field-summary') {
            const host = createDiv({cls: 'library-field-summary markdown-rendered'});
            host.appendChild(renderFieldSummary(this.block.source));
            return host;
        }
        const wrap = createDiv({cls: `library-live-widget is-${this.block.kind}`});
        const scope = new Component();
        scope.load();
        widgetCleanup.set(wrap, () => scope.unload());
        const reserved = bookPassages.has(this.block) ? undefined : this.deps.height(this.key);
        if (reserved) {wrap.setCssProps({'--library-reserve': `${reserved}px`}); wrap.addClass('is-reserving');}


        if (this.block.from !== this.block.to && this.block.kind !== 'review' && this.block.kind !== 'margins' && this.block.kind !== 'listened' && this.block.kind !== 'more-like' && this.block.kind !== 'title-wiki') {
        const edit = wrap.createEl('button', {cls: 'edit-block-button clickable-icon library-live-edit', attr: {type: 'button'}});
        setIcon(edit, 'pencil');
        edit.createSpan({cls: 'library-visually-hidden', text: 'Edit the Markdown'});
        edit.addEventListener('mousedown', evt => evt.preventDefault());
        edit.addEventListener('click', evt => {
            evt.preventDefault();


            const pos = Math.max(0, view.posAtDOM(wrap));
            view.dispatch({effects: revealBlock.of({from: pos, to: pos + this.block.to - this.block.from}), selection: {anchor: pos > 0 ? pos - 1 : pos}, scrollIntoView: false});
            view.focus();
        });
        }
        if (this.block.kind === 'margins') wrap.addEventListener('click', event => {
            // A segment or inline editor can replace its own DOM before the click bubbles.
            // Stop at the widget because CodeMirror marks the wrapper contenteditable=false.
            for (const node of event.composedPath()) {
                if (node === wrap) break;
                if ((node as Element).matches?.('button,input,textarea,a,select,[contenteditable]')) return;
            }
            const pos = view.posAtDOM(wrap);
            view.dispatch({effects: revealBlock.of({from: pos, to: pos + this.block.to - this.block.from}), selection: {anchor: pos}, scrollIntoView: false});
            view.focus();
        });
        const body = wrap.createDiv({cls: 'library-live-body'});
        const done = () => {
            wrap.removeClass('is-reserving');
            const h = wrap.getBoundingClientRect().height;
            if (h > 0 && !bookPassages.has(this.block)) this.deps.remember(this.key, h);
        };
        if (this.bookRevision) {
            // CodeMirror inserts a widget after toDOM. Resolve even synchronous failures
            // outside that update, and never send a retired mount into a newer editor.
            const path = this.file.path;
            const finish = (ok: boolean) => {
                const state = view.state, fallback = state.field(bookFallback, false);
                if (!widgetCleanup.has(wrap) || !fallback || !this.deps.enabled() || this.file.path !== path
                    || state.field(editorInfoField, false)?.file !== this.file || !state.field(editorLivePreviewField, false)) return;
                let from = this.block.from;
                if (fallback.revision !== this.bookRevision) {
                    // An edit earlier on the page may move a retained whole section.
                    // Never reveal an old offset or transfer a failed mount to a sibling.
                    const {marginLine, source} = this.block;
                    if (bookPassages.has(this.block) || marginLine === undefined || marginLine >= state.doc.lines
                        || !view.contentDOM.contains(wrap)) return;
                    from = state.doc.line(marginLine + 1).from;
                    if (view.posAtDOM(wrap) !== from || state.doc.sliceString(from, from + source.length) !== source) return;
                }
                if (ok && wrap.isConnected && body.querySelector('.library-ab-entry')) done();
                else view.dispatch({effects: showBookSource.of(from)});
            };
            void this.render(body, scope, view).then(() => finish(true), () => finish(false));
        } else void this.render(body, scope, view).then(done, done);
        return wrap;
    }
    private async mountListened(body: HTMLElement, scope: Component): Promise<boolean> {
        const listened = this.deps.listened?.();
        if (listened && LISTENED_KINDS.has(this.deps.kindOf(this.file))) {
            const root = body.createDiv({cls: 'library-listened'});
            let alive = true; scope.register(() => {alive = false;});
            const heights = new BlockHeights({load: () => ({[`${this.file.path}::listened`]: this.deps.height(`${this.file.path}::listened`)}), save: values => {for (const [key, height] of Object.entries(values)) this.deps.remember(key, height);}});
            const drawn = holdHeight(root, `${this.file.path}::listened`, heights, scope);
            const mount = await loadChunk<typeof import('./chunks/library-views')>('library-views').then(m => alive ? m.mountListened(root, this.file, listened, () => alive) : null).catch(() => {root.remove(); return null;});
            if (mount) {scope.register(() => mount.destroy()); drawn(); return true;}
        }
        return false;
    }
    private async render(body: HTMLElement, scope: Component, view: EditorView): Promise<void> {
        const {kind, source, count} = this.block;
        const wrap = body.parentElement!, path = this.file.path;
        let mounted = true;
        scope.register(() => {mounted = false;});
        const own = (root: HTMLElement, shelf?: HTMLElement) => {
            if (!mounted || !this.deps.enabled() || view.state.field(editorInfoField, false)?.file !== this.file || this.file.path !== path) return;
            if (kind === 'episodes' || kind === 'seasons') {
                const current = path.startsWith('Library/') ? this.deps.kindOf(this.file) : this.deps.scopedTvKind?.(this.file);
                if (current !== (kind === 'episodes' ? 'tv-season' : 'tv-show')) return;
            } else if (kind !== 'title-wiki' && (!REVIEW_KINDS.has(this.deps.kindOf(this.file)) || (!path.startsWith('Library/') && !isLocalBookMargins(this.deps.app, this.file)))) return;
            bindTitleWidget(this.deps.app, this.file, root, scope, shelf);
        };
        const ownRows = (rows: () => HTMLElement[]) => {
            for (const row of rows()) own(row, row.hasClass('library-connections') ? row : undefined);
        };
        if (kind === 'margins') {
            const root = body.createDiv();
            const part = bookPassages.get(this.block), doc = part ? view.state.doc : undefined;
            const key = `${this.file.path}::margins`;
            const drawn = part ? undefined : holdHeight(root, key, new BlockHeights({
                load: () => ({[key]: this.deps.height(key)}),
                save: values => {for (const [name, height] of Object.entries(values)) this.deps.remember(name, height);}
            }), scope);
            let alive = true; scope.register(() => {alive = false;});
            const win = root.ownerDocument.defaultView;
            for (let frame = 0; win && alive && !root.isConnected && frame < 2; frame++) await new Promise<void>(resolve => win.requestAnimationFrame(() => resolve()));
            if (!alive) return;
            if (!root.isConnected) {
                if (!this.bookRevision) view.dispatch({effects: revealBlock.of({from: this.block.from, to: this.block.to})});
                return;
            }
            const current = () => alive && view.state.field(editorInfoField, false)?.file === this.file
                && (!this.bookRevision || (this.deps.enabled() && this.file.path === path
                    && (!part || (view.state.doc === doc && view.state.field(bookFallback, false)?.revision === this.bookRevision))));
            if (!current()) return;
            const source = () => current() ? part?.text ?? view.state.doc.toString() : undefined;
            await this.deps.articleBook?.(root, this.file, scope, part ?? 'margins', source);
            if (current()) drawn?.();
            return;
        }
        if (kind === 'title-wiki') {
            if (this.deps.titleWikipedia) {
                const heights = new BlockHeights({load: () => ({[`${this.file.path}::wikipedia`]: this.deps.height(`${this.file.path}::wikipedia`)}), save: values => {for (const [key, height] of Object.entries(values)) this.deps.remember(key, height);}});
                mountTitleWikipedia(body, this.file, this.deps.titleWikipedia, scope, source, heights);
                if (body.firstElementChild) own(wrap);
            }
            return;
        }
        if (kind === 'more-like') {
            const deps = this.deps.moreLike?.(); if (!deps) return;
            const root = body.createDiv({cls: 'library-more-like library-ui'});
            let alive = true; scope.register(() => {alive = false; root.remove();});
            const heights = new BlockHeights({load: () => ({[`${this.file.path}::more-like`]: this.deps.height(`${this.file.path}::more-like`)}), save: values => {for (const [key, height] of Object.entries(values)) this.deps.remember(key, height);}});
            const drawn = holdHeight(root, `${this.file.path}::more-like`, heights, scope);
            const chunk = await loadChunk<typeof import('./chunks/more-like-this')>('more-like-this');
            if (alive) {const mount = chunk.mountMoreLikeThis(root, this.file, {...deps, retained: this.retained}); scope.register(() => mount.destroy()); own(wrap, root); drawn();}
            return;
        }
        if (kind === 'listened') {if (!await this.mountListened(body, scope)) body.parentElement?.addClass('library-section-hidden'); return;}
        if (kind === 'review') {
            const host = body.createDiv({cls: 'library-review-host'}), medium = this.deps.kindOf(this.file);
            const facts = reviewFacts(liveFrontmatter(source) ?? this.deps.app.metadataCache.getFileCache(this.file)?.frontmatter ?? {}, medium, source.split('\n'));
            const draw = (value: typeof facts) => renderReviewLine(host, value, query => this.deps.openLens?.(query, this.file));
            if (medium === 'movie') bindMovieReview(host, this.file, scope, () => facts, draw);
            else draw(facts);
            own(wrap);
            return;
        }
        if (kind === 'episodes' || kind === 'seasons') {
            const tv = this.deps.tv();
            if (!tv) return;
            const root = body.createDiv();
            if (kind === 'episodes') await mountEpisodeList(root, this.file, tv, count);
            else {const lines = source.split('\n'); await mountSeasonGrid(root, this.file, tv, count, seasonImages(lines), seasonYears(lines));}
            if (root.parentElement === body) own(wrap);
        } else if (kind === 'companies') {
            const host = body.createDiv({cls: 'library-live-companies'});
            host.createEl('p');
            const companies = newTitleRows(host);
            if (!renderCompanies(host, this.file, {app: this.deps.app, index: this.deps.companies, connections: this.deps.connections, cover: file => this.deps.cover(file), compact: this.deps.isMobile()}, 'game', this.block.companyRole)) {
                host.empty();
                await MarkdownRenderer.render(this.deps.app, source, host.createDiv({cls: 'markdown-rendered'}), this.file.path, scope);
            } else ownRows(companies);
            if (this.block.companyRole === 'Developer' && mounted && this.deps.connections && !this.block.personalConnections) {
                const rows = newTitleRows(host);
                mountConnections(host, this.file, this.deps.connections, scope);
                ownRows(rows);
            }
        } else if (kind === 'played') {
            const plays = this.deps.plays?.();
            if (!plays) return;
            mountPlaysList(body.createDiv(), this.file, source.split('\n'), plays, scope);
        } else if (kind === 'plays') {
            const md = body.createDiv({cls: 'markdown-rendered'});
            await MarkdownRenderer.render(this.deps.app, source, md, this.file.path, scope);
            const rows = newTitleRows(md);
            enhancePlaythroughs(md, playthroughStats(parsePlaythroughs(source)));
            ownRows(rows);
            const note = view.state.doc.toString();
            enhanceGameSessions(md, note, liveFrontmatter(note) ?? {});
        } else if (kind === 'quicknote') {
            const note = quickNoteBody(source.split('\n'), 0);
            if (note) {
                own(wrap);
                const host = body.createDiv();
                try {
                    await renderQuickNote(host, note.text, this.deps.app, this.file.path, scope);
                    if (hasQuickNoteContent(host, note.text)) return;
                } catch { /* A partial render needs the same fallback as an empty one. */ }
                if (!mounted) return;
                body.empty();
                body.createDiv({cls: 'library-live-quick-fallback', text: note.text});
            }
        } else if (kind === 'credits') {
            // One block per sub-section, so each widget sees its heading and paragraph as Reading view does.
            for (const part of creditParts(source)) {
                if (!part.trim()) continue;
                const section = body.createDiv({cls: 'markdown-rendered library-live-credits'});
                await MarkdownRenderer.render(this.deps.app, part.trim(), section, this.file.path, scope);
                const title = section.querySelector(':scope > h3')?.textContent?.trim() ?? '';
                const lines = part.trim().split('\n').slice(1);
                const rows = newTitleRows(section);
                if (title === 'Cast') enhanceCast(section, this.deps.isMobile(), lines);
                else if (title === 'Crew' || title === 'Production') enhanceCrew(section, lines);
                const medium = this.deps.kindOf(this.file);
                if (title === 'Crew' && this.deps.kindOf(this.file) === 'movie') renderCompanies(section, this.file, {app: this.deps.app, index: this.deps.companies, connections: this.deps.connections, cover: f => this.deps.cover(f), compact: this.deps.isMobile()}, 'movie');
                if (mounted && this.deps.connections && !this.block.personalConnections && ((title === 'Crew' && medium === 'movie') || (title === 'Production' && medium === 'tv-show'))) mountConnections(section, this.file, this.deps.connections, scope);
                if (title === 'Cast' || title === 'Crew' || title === 'Production') wirePeople(section, {app: this.deps.app, sourcePath: this.file.path, notice: undoNotice});
                ownRows(rows);
            }
        } else if (kind === 'boxoffice') {
            const chart = body.createDiv({cls: 'library-chart library-note-chart'});
            const card = await mountChartCard(chart, this.file, this.deps.chart, cleanup => scope.register(cleanup)).catch(() => false);
            if (!card) chart.remove(); else own(chart);
            const table = /^\s*\|[\s\S]*$/mu.exec(source.split('\n').filter(l => /^\s*\|/u.test(l)).join('\n'))?.[0];

            const real = table ? table.split('\n').slice(2).some(row => row.split('|').slice(2, -1).some(cell => !/^(?:N\/?A|—|–|-|Unknown|TBA)?$/iu.test(cell.trim()))) : false;
            if (table && real) {
                const details = body.createEl('details', {cls: 'library-figures library-ui'});
                const summary = details.createEl('summary', {text: 'Figures'});
                const md = details.createDiv({cls: 'markdown-rendered'});
                await MarkdownRenderer.render(this.deps.app, table, md, this.file.path, scope);
                const figures = md.querySelector('table');
                if (figures) {
                    cleanFigures(figures, {card});
                    const remains = [...figures.querySelectorAll('tbody tr')].some(row => [...row.children].slice(1).some(cell => !/^(?:N\/?A|—|–|-|Unknown|TBA)?$/iu.test(cell.textContent?.trim() ?? '')));
                    if (remains) {renderFacts(figures); own(summary);} else details.remove();
                } else details.remove();
            }
        } else if (kind === 'history') {
            const md = body.createDiv({cls: 'markdown-rendered'});
            await MarkdownRenderer.render(this.deps.app, source, md, this.file.path, scope);
            const table = md.querySelector('table');
            if (table) historyDates(table, this.deps.kindOf(this.file) === 'movie');
        } else {
            const md = body.createDiv({cls: 'markdown-rendered'});
            await MarkdownRenderer.render(this.deps.app, source, md, this.file.path, scope);
            if (kind === 'facts' || kind === 'movie-genres') {
                const table = md.querySelector('table');
                const titleKind = kind === 'movie-genres' ? 'movie' : this.deps.kindOf(this.file);
                if (table) {
                    const genres = (list: HTMLElement, nativeTable = false) => (nativeTable ? linkNativeMovieGenres : linkMovieGenreFacts)(list, this.file, this.deps.movieGenre,
                        () => mounted && this.deps.enabled() && this.file.path === path && !this.deps.plainMarkdown?.(this.file)
                            && view.state.field(editorLivePreviewField, false) === true && view.state.field(editorInfoField, false)?.file === this.file,
                        dispose => scope.register(dispose));
                    if (kind === 'movie-genres') {if (mounted) genres(table); return;}
                    if (titleKind === 'movie') movieDetails(table);
                    const converted = renderFacts(table, this.block.skip, list => {
                        if (titleKind === 'movie') movieDetails(list);
                        own(list);
                        if (mounted && titleKind === 'movie') genres(list);
                    });
                    if (!converted && mounted && titleKind === 'movie') genres(table, true);
                }
                if (titleKind === 'book' && mounted && this.deps.connections && !this.block.personalConnections) {
                    const rows = newTitleRows(md);
                    mountConnections(md, this.file, this.deps.connections, scope);
                    ownRows(rows);
                }
            }
            else {md.addClass('library-awards', 'library-awards-head'); renderAwards(md);}
        }
    }
    destroy(dom: HTMLElement): void {retireWidget(dom);}
    ignoreEvent(): boolean {return true;}
}

const refresh = StateEffect.define<null>();
/** The existing Reading-view Readwise glyph, at the same position in Live Preview. */
class HighlightLinkWidget extends WidgetType {
    constructor(private url: string) {super();}
    eq(other: HighlightLinkWidget): boolean {return this.url === other.url;}
    toDOM(view: EditorView): HTMLElement {
        const win = view.dom.ownerDocument.win as Window & Pick<typeof window, 'createEl'>;
        const link = win.createEl('a', {cls: 'external-link library-view-highlight', attr: {href: this.url, target: '_blank', rel: 'noopener'}});
        setIcon(link.createSpan({cls: 'library-view-highlight-icon'}), 'external-link');
        link.createSpan({cls: 'library-visually-hidden', text: 'View highlight'});
        return link;
    }
    ignoreEvent(): boolean {return true;}
}
class HighlightWidget extends WidgetType {
    private readonly path: string;
    constructor(private file: TFile, private highlight: Highlight, private deps: LiveWidgetDeps) {super(); this.path = file.path;}
    eq(other: HighlightWidget): boolean {
        return this.file === other.file && this.path === other.path
            && this.highlight.lineStart === other.highlight.lineStart && this.highlight.lineEnd === other.highlight.lineEnd
            && this.highlight.quote === other.highlight.quote && this.highlight.readwise === other.highlight.readwise;
    }
    toDOM(view: EditorView): HTMLElement {
        const control = slotboxControl(this.deps.app, this.file, this.highlight, this.deps.slotbox!, view.dom.ownerDocument);
        const release = this.deps.kindOf(this.file) === 'book' ? bindTitleControl(this.deps.app, this.file, control.el) : undefined;
        widgetCleanup.set(control.el, () => {release?.(); control.destroy();});
        return control.el;
    }
    destroy(dom: HTMLElement): void {retireWidget(dom);}
    ignoreEvent(): boolean {return true;}
}
// Unlike an Edit gesture, a failed Book replacement must stay native even
// when the caret is elsewhere. Keep only positions for this editor revision.
const showBookSource = StateEffect.define<number>();
const freshBookFallback = () => ({revision: Symbol(), starts: new Set<number>()});
const bookFallback = StateField.define({
    create: freshBookFallback,
    update: (value, tr) => {
        if (tr.docChanged || tr.startState.field(editorInfoField, false)?.file !== tr.state.field(editorInfoField, false)?.file
            || tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false)) return freshBookFallback();
        // An explicit refresh can retry failed blocks without evicting successful siblings.
        let next = value.starts.size && tr.effects.some(effect => effect.is(refresh))
            ? {revision: value.revision, starts: new Set<number>()} : value;
        for (const effect of tr.effects) if (effect.is(showBookSource)) {
            next = {revision: value.revision, starts: new Set(next.starts).add(effect.value)};
        }
        return next;
    }
});

const revealBlock = StateEffect.define<{from: number; to: number}>();
const revealed = StateField.define<ReadonlyArray<{from: number; to: number}>>({
    create: () => [],
    update: (value, tr) => {
        let next = tr.docChanged ? value.map(r => ({from: tr.changes.mapPos(r.from, 1), to: tr.changes.mapPos(r.to, -1)})) : [...value];
        for (const effect of tr.effects) if (effect.is(revealBlock)) next.push(effect.value);
        const doc = tr.state.doc;
        next = next.filter(r => {const head = doc.lineAt(Math.max(0, r.from - 1)).from; return tr.state.selection.ranges.some(s => s.to >= head && s.from <= r.to);});
        return next.length === value.length && next.every((r, i) => r.from === value[i].from && r.to === value[i].to) ? value : next;
    },
});
/** One editor recomputes Library's widgets. */
export function refreshLiveEditor(view: EditorView, scroll?: ReturnType<EditorView['scrollSnapshot']>): void {
    const effect = refresh.of(null);
    view.dispatch({effects: scroll ? [effect, scroll] : effect});
}
/** Recompute Library widgets for editors admitted by both metadata and the open buffer. */
export function refreshLiveWidgets(app: App): void {
    app.workspace.iterateAllLeaves(({view}) => {
        if (!(view instanceof MarkdownView) || !view.file || isTrackingNote(app, view.file)) return;
        const editor = editorViewOf(view);
        if (editor && !hasTrackingSource(editor.state.doc.toString())) refreshLiveEditor(editor);
    });
}

export function liveWidgets(deps: LiveWidgetDeps): Extension {
    // Admission belongs to the editor's note lifetime, not a decoration rebuild on cursor movement.
    const admission = (state: EditorState, previous?: {file: TFile | null; path: string; allowed: boolean; held: boolean}) => {
        const file = state.field(editorInfoField, false)?.file ?? null, path = file?.path ?? '';
        const fm = file && !deps.plainMarkdown?.(file) && !isTrackingNote(deps.app, file) ? liveFrontmatter(state.doc.toString()) ?? {} : null;
        const moreLike = fm && !isTrackingFrontmatter(fm) ? deps.moreLike?.() : null;
        const same = previous?.file === file && previous.path === path;
        const allowed = !!file && !!moreLike && qualifies(deps.kindOf(file), fm || {}) && (same && previous.allowed || !moreLike.session.empty.has(file.path));
        return same && previous.allowed === allowed ? previous
            : {file, path, allowed, held: same ? previous?.held ?? false : false};
    };
    const moreLikeAdmission = StateField.define({
        create: state => admission(state),
        update: (value, tr) => {
            const file = tr.state.field(editorInfoField, false)?.file ?? null;
            const same = value.file === file && value.path === (file?.path ?? '');
            return same && !tr.docChanged && !tr.effects.some(effect => effect.is(refresh)) ? value : admission(tr.state, value);
        }
    });
    let cacheText = '', cacheKind = '', cachePath = '', cacheRender = true, cacheBlocks: LiveBlock[] = [];
    let cacheEmptySummary: ReturnType<typeof hiddenSummaryRange> = null;
    let cacheGaps: number[] = [], calloutSpacers: number[] = [];
    let cacheRules: Array<{from: number; to: number}> = [];
    const build = (state: EditorState): DecorationSet => {
        if (state.field(editorLivePreviewField, false) !== true) return Decoration.none;
        const enabled = deps.enabled();
        const file = state.field(editorInfoField, false)?.file;
        if (!file || deps.plainMarkdown?.(file) || !enabled || isTrackingPath(file.path) || EXCLUDED.has(file.path)) return Decoration.none;
        const cached = deps.app?.metadataCache?.getFileCache?.(file)?.frontmatter;
        if (isTrackingFrontmatter(cached)) return Decoration.none;
        const text = state.doc.toString(), fm = liveFrontmatter(text);
        if (isTrackingFrontmatter(fm ?? undefined) || deps.admitted?.(file, fm) === false) return Decoration.none;
        const legacy = file.path.startsWith('Library/');
        const scopedTv = !legacy ? deps.scopedTvKind?.(file) : '';
        if (scopedTv === 'tv-episode') {
            // Selected external episodes only suppress an empty generated placeholder.
            const summary = summaryCalloutOf(text);
            if (!summary || !notASummary(summary.value)) return Decoration.none;
            const {start: from, end: to} = summary;
            if (state.selection.ranges.some(r => r.to >= from && r.from <= to)
                || state.field(revealed, false)?.some(r => r.from <= from && r.to >= to)) return Decoration.none;
            return Decoration.set([Decoration.replace({block: true}).range(from, to)]);
        }
        const book = !legacy && isLocalBookMargins(deps.app, file);
        const kind = legacy || book ? deps.kindOf(file) : '';
        const wiki = !legacy && fm && deps.titleWikipedia && /^## (?:Details|Credits)\s*$/mu.test(text)
            ? selectedWikipediaTarget(file, deps.titleWikipedia, fm) : undefined;
        if (!legacy && !kind) {
            // Each grant is independent. In particular, the zero-length Wikipedia row must
            // not replace an authored table or activate any other Library transforms.
            const tv = scopedTv && deps.tv() ? scopedTv : '';
            const genres = fm && deps.movieGenre && isScopedMovieNote(fm, file.path) && hasMovieGenres(text) && deps.movieGenre(file);
            const margins = book && deps.slotbox && deps.articleBook;
            const role = tv || (genres ? 'movie' : margins ? 'book' : wiki?.kind);
            if (!role) return Decoration.none;
            const ranges = [];
            for (const block of liveBlocks(text, role)) {
                if (block.kind === 'title-wiki' && wiki?.kind === role) {
                    ranges.push(Decoration.widget({widget: new LiveWidget(block, file, deps), block: true, side: block.side ?? 1}).range(block.from));
                    continue;
                }
                if (!(tv && (block.kind === 'episodes' || block.kind === 'seasons') || margins && block.kind === 'margins'
                    || genres && block.kind === 'facts' && hasMovieGenres(block.source))) continue;
                if (state.selection.ranges.some(r => r.to >= block.from && r.from <= block.to)
                    || state.field(revealed, false)?.some(r => r.from <= block.from && r.to >= block.from)) continue;
                if (block.kind === 'episodes' || block.kind === 'seasons') {
                    foldTvRemainder(block, state, ranges);
                    if (block.from === block.to) {
                        ranges.push(Decoration.widget({widget: new LiveWidget(block, file, deps), block: true, side: 1}).range(block.from));
                        continue;
                    }
                }
                if (block.kind === 'margins' && state.field(bookFallback).starts.has(block.from)) continue;
                const widget = new LiveWidget(block.kind === 'facts' ? {...block, kind: 'movie-genres'} : block, file, deps,
                    undefined, block.kind === 'margins' ? state.field(bookFallback).revision : undefined);
                ranges.push(Decoration.replace({widget, block: true}).range(block.from, block.to));
            }
            return Decoration.set(ranges, true);
        }
        if (!kind) return Decoration.none;
        if (kind !== 'playlist' && !SUMMARY_KINDS.has(kind)) return Decoration.none;
        if (kind === 'playlist') {
            if (!isWorkPlaylist(deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, file.path)) return Decoration.none;
            const mounted = [...document.querySelectorAll<HTMLElement>('.library-playlist-header')].some(el => el.dataset.playlistPath === file.path);
            return mounted ? Decoration.set(playlistHiddenRanges(text).map(range => Decoration.replace({block: true}).range(range.from, range.to)), true) : Decoration.none;
        }
        const render = deps.renderBlocks?.() !== false;
        if (text !== cacheText || kind !== cacheKind || cachePath !== file.path || render !== cacheRender) {
            cacheText = text; cacheKind = kind; cachePath = file.path; cacheRender = render;
            cacheBlocks = liveBlocks(text, kind, render, file.path);
            cacheGaps = gapLines(text, kind);
            // A DOM line containing text can also have a trailing br. Check the actual
            // CodeMirror line before permitting a callout join or hiding a spacer.
            calloutSpacers = [];
            for (const match of text.matchAll(/^ {0,3}>[ \t]*\[!(?:quick-note|summary)(?:\||\])/gimu)) {
                if (!match.index) continue;
                const before = state.doc.lineAt(match.index - 1);
                if (before.to === match.index - 1 && !before.text.trim()) calloutSpacers.push(before.from);
            }
            cacheEmptySummary = hiddenSummaryRange(text, []); cacheRules = transcriptMarkers(text);
        }
        let blocks = cacheBlocks;
        if (!legacy && wiki?.kind !== kind) blocks = blocks.filter(block => block.kind !== 'title-wiki');
        if ((blocks.some(b => b.kind === 'episodes' || b.kind === 'seasons')) && !deps.tv()) blocks = blocks.filter(b => b.kind !== 'episodes' && b.kind !== 'seasons');
        if (blocks.some(b => b.kind === 'played') && !deps.plays?.()) blocks = blocks.filter(b => b.kind !== 'played');
        if (blocks.some(b => b.kind === 'listened') && !deps.listened?.()) blocks = blocks.filter(b => b.kind !== 'listened');
        if (!deps.articleBook) blocks = blocks.filter(b => b.kind !== 'margins' && b.kind !== 'document-hide');
        if (kind === 'book' && state.field(bookFallback).starts.size) {
            const failed = state.field(bookFallback).starts;
            blocks = blocks.filter(block => block.kind !== 'margins' || !failed.has(block.from));
        }
        const moreLike = deps.moreLike?.(), fmLike = fm ?? {};
        if (!moreLike || !state.field(moreLikeAdmission).allowed) blocks = blocks.filter(block => block.kind !== 'more-like');
        else if (deps.app.workspace.containerEl.ownerDocument.defaultView?.navigator.onLine === false) {
            const medium = kind === 'tv-show' ? 'tv' : kind === 'game' ? 'game' : 'movie', id = Number(fmLike[medium === 'game' ? 'IGDB ID' : 'tmdb_id']);
            if (!moreLike.session.sources.has(`${medium}:${id}`)) blocks = blocks.filter(block => block.kind !== 'more-like');
        }
        const ranges: Range<Decoration>[] = [];
        if (deps.slotbox && (kind === 'article' || kind === 'book')) {
            const highlights = deps.slotbox.source(file, text, kind === 'book' ? 'file' : 'all');
            // Mixed Books own only the exact blocks above. Never decorate unsupported
            // quotations, or remove a link from their source under the caret.
            const native = kind === 'book' && deps.articleBook && !blocks.some(b => b.kind === 'margins' && !bookPassages.has(b));
            for (const highlight of native ? [] : highlights) {
                const quoteStart = state.doc.line(highlight.lineStart + 1).from;
                if (blocks.some(b => b.kind === 'margins' && quoteStart >= b.from && quoteStart <= b.to && !state.selection.ranges.some(r => r.to >= b.from && r.from <= b.to) && !state.field(revealed, false)?.some(r => r.from <= b.from && r.to >= b.from))) continue;
                const line = state.doc.line(highlight.lineEnd + 1);
                // The source remains editable under the caret; elsewhere its export suffix reads as in Reading view.
                if (!state.selection.ranges.some(r => r.to >= line.from && r.from <= line.to)) {
                    const suffix = /\(?\[View Highlight\]\(https:\/\/read\.readwise\.io\/read\/[\w-]+\)\)?(?:\*\*)?/iu.exec(line.text);
                    const tail = /\S+\s*$/u.exec(line.text.slice(0, suffix?.index ?? line.text.length));
                    // Include the line break so CodeMirror's side: 1 widget and cursor buffer share the final word's span.
                    if (tail) ranges.push(Decoration.mark({class: 'library-slotbox-tail', inclusiveEnd: true}).range(line.from + tail.index, Math.min(line.to + 1, state.doc.length)));
                    if (suffix && highlight.readwise) ranges.push(Decoration.replace({widget: new HighlightLinkWidget(highlight.readwise)}).range(line.from + suffix.index, line.from + suffix.index + suffix[0].length));
                    else if (/\*\*\s*$/u.test(line.text)) ranges.push(Decoration.replace({}).range(line.to - (line.text.match(/\*\*\s*$/u)?.[0].length ?? 2), line.to));
                }
                ranges.push(Decoration.widget({widget: new HighlightWidget(file, highlight, deps), side: 1}).range(line.to));
            }
        }
        for (const rule of cacheRules) if (!blocks.some(block=>(block.kind==='empty-section'||block.kind==='margins'||block.kind==='document-hide')&&block.from<=rule.from&&block.to>=rule.to) && !state.selection.ranges.some(r => r.to >= rule.from && r.from <= rule.to)) ranges.push(Decoration.replace({block: true}).range(rule.from, rule.to));
        const videos = kind === 'youtube-channel' ? channelEpisodesHeading(text) : null;
        if (videos && !state.selection.ranges.some(r => r.to >= videos.from - 3 && r.from <= videos.to)) ranges.push(Decoration.replace({widget: new VideosHeading()}).range(videos.from, videos.to));

        const emptySummary = cacheEmptySummary;
        if (emptySummary && !state.selection.ranges.some(selection => selection.to >= emptySummary.from && selection.from <= emptySummary.to)) {
            ranges.push(Decoration.replace({block: true}).range(emptySummary.from, emptySummary.to));
        }
        for (const block of blocks) {
            // A bare heading may have cached chart data while its properties are loading.
            if (block.kind === 'boxoffice' && block.from === block.to && !boxOfficeHasFigures(fm ?? cached ?? {}, [])) continue;
            // The shelf renders cached properties, which can lag the open document.
            if (block.kind === 'companies' && !companyRows(block.source.split('\n'), 0, cached ?? {}, 0, block.companyRole)) continue;
            // A property fallback owns no source range: keep the heading editable and the summary visible under its caret.
            if (block.kind === 'field-summary') {ranges.push(Decoration.widget({widget: new LiveWidget(block, file, deps), block: true, side: -1}).range(block.from)); continue;}
            if (block.kind === 'more-like') {ranges.push(Decoration.widget({widget: new LiveWidget(block, file, deps, state.field(moreLikeAdmission)), block: true, side: kind === 'tv-show' ? -1 : 2}).range(block.from)); continue;}
            // Live Preview's rule: the source shows while the selection is in it.
            if (block.kind !== 'title-wiki' && state.selection.ranges.some(r => r.to >= block.from && r.from <= block.to)) continue;
            if (state.field(revealed, false)?.some(r => r.from <= block.from && r.to >= block.from)) continue;
            if (block.kind === 'episodes' || block.kind === 'seasons') foldTvRemainder(block, state, ranges);
            if (block.kind === 'empty-section' || block.kind === 'document-hide') {ranges.push(Decoration.replace({block: true}).range(block.from, block.to)); continue;}
            if (block.from === block.to) ranges.push(Decoration.widget({widget: new LiveWidget(block, file, deps), block: true, side: block.side ?? 1}).range(block.from));
            else {
                const revision = kind === 'book' && block.kind === 'margins' ? state.field(bookFallback).revision : undefined;
                ranges.push(Decoration.replace({widget: new LiveWidget(block, file, deps, undefined, revision), block: true}).range(block.from, block.to));
            }
        }


        for (const at of ledeLines(text)) {
            const line = state.doc.lineAt(at);
            if (state.selection.ranges.some(r => r.to >= line.from && r.from <= line.to)) continue;
            ranges.push(Decoration.line({class: 'library-lp-lede'}).range(line.from));
        }


        const summary = SUMMARY_KINDS.has(kind) ? summaryLines(text) : null;
        if (summary && !state.selection.ranges.some(r => r.to >= summary.from && r.from <= summary.to)) {
            const quick = blocks.find(b => b.kind === 'quicknote' && b.from > summary.to && !/\S/u.test(text.slice(summary.to, b.from)));
            const joined = quick !== undefined && !state.selection.ranges.some(r => r.to >= summary.to && r.from <= quick.to);
            summary.lines.forEach((at, i) => {
                const line = state.doc.lineAt(at), parts = ['library-lp-summary'];
                if (i === 0) parts.push('is-first');
                if (i === summary.lines.length - 1) parts.push(joined ? 'is-last is-joined' : 'is-last');
                if (!line.text.trim()) parts.push('is-gap');
                ranges.push(Decoration.line({class: parts.join(' ')}).range(line.from));
            });
            if (joined) for (let at = state.doc.lineAt(summary.to).to + 1; at < quick.from; at = state.doc.lineAt(at).to + 1) ranges.push(Decoration.line({class: 'library-lp-summary-join'}).range(at));
        }


        for (const at of leadBlankLines(text)) ranges.push(Decoration.line({class: 'library-lp-lead'}).range(at));
        for (const at of calloutSpacers) ranges.push(Decoration.line({class: 'library-lp-callout-spacer'}).range(at));
        for (const at of cacheGaps) if (at < state.doc.length || state.doc.length === 0) ranges.push(Decoration.line({class: 'library-lp-gap'}).range(Math.min(at, state.doc.length)));
        return Decoration.set(ranges, true);
    };
    // Highest precedence: on a table, Obsidian's own table widget claims the same range.
    const typography=EditorView.editorAttributes.of((view):Record<string,string>=>{
        const file=view.state.field(editorInfoField,false)?.file;
        if (!file || deps.plainMarkdown?.(file)) return {};
        if(!deps.slotbox||!deps.headerClass||!deps.enabled()||view.state.field(editorLivePreviewField,false)!==true||!file.path.startsWith('Library/')||isTrackingNote(deps.app,file)||EXCLUDED.has(file.path)||deps.kindOf(file)!=='book')return {};
        const text=view.state.doc.toString();if(isTrackingFrontmatter(liveFrontmatter(text)??undefined) || deps.admitted?.(file, liveFrontmatter(text)) === false)return {};
        const cls=deps.headerClass(file,text);return cls?{class:cls}:{};
    });
    return [typography, revealed, bookFallback, moreLikeAdmission, deps.bodies?.extension(refresh) ?? [], Prec.highest(StateField.define<DecorationSet>({
        create: state => build(state),
        update: (value, tr: Transaction) => {
            // On plugin enable an open editor's previous configuration has no Library fields.
            const noteChanged = tr.startState.field(moreLikeAdmission, false) !== tr.state.field(moreLikeAdmission);
            const modeChanged = tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false);
            return noteChanged || modeChanged || tr.docChanged || tr.selection || tr.effects.some(e => e.is(refresh) || e.is(revealBlock) || e.is(showBookSource)) ? build(tr.state) : value;
        },
        provide: field => EditorView.decorations.from(field),
    }))];
}
