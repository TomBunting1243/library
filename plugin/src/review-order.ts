


import {preserveMediaFrontmatter,splitMediaFrontmatter} from './media-frontmatter';
import {quickNoteCallout, quickNoteCalloutOf, summaryCalloutsOf} from './note-callouts';
import {validWatchDate} from './watch-date-valid';
import {inspectMarkdown, type MarkdownRegions} from './markdown-regions';
import {listContent, listScope} from './markdown-list';

export const TOP_SECTIONS = ['Quick note', 'Review', 'Notes'] as const;
export type TopSection = typeof TOP_SECTIONS[number];
type ReviewTitle = 'Review' | 'Season Review' | 'Series Review';



export function bodyLines(body: string): Array<{text: string; at: number; after: number; fenced: boolean}> {
    const lines = []; let at = 0, fence: string | undefined;
    for (const raw of body.match(/[^\n]*\n|[^\n]+$/gu) ?? []) {
        const text = raw.replace(/\r?\n$/u, ''), match = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(text);
        const marker = match && match[1][0] === '`' && match[2].includes('`') ? null : match;
        const fenced = Boolean(fence || marker);
        if (fence) {
            if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
        } else if (marker) fence = marker[1];
        lines.push({text, at, after: at + raw.length, fenced});
        at += raw.length;
    }
    return lines;
}
interface Heading {title: string; level: number; at: number; after: number; end: number;}
const atxHeading = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/u;
const setextUnderline = /^ {0,3}(=+|-+)[ \t]*$/u;
const legacySection = /^(?:notes|rewatches|rereads|completion history)$/iu;
const thematicBreak = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u;
const reviewError = (): never => {throw new Error('Review section needs review');};
const frontmatter = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u;
const reviewWriteRegions: MarkdownRegions = {standaloneDollar: true, standaloneDetailsClose: true};

interface DocumentSlot {name: string; start: number; from: number; to: number; end: number;}
const slotMarker = /^<!-- (\/?)folio-slot:([a-z][a-z0-9-]*) -->$/u;
const slotLike = /^ {0,3}<!--[ \t]*\/?[ \t]*folio-slot\b/iu;
const blankStart = /^[ \t]*\r?\n/u;
const blankEnd = /\r?\n[ \t]*\r?\n$/u;
const reviewPlaceholder = /^```library\r?\nview document-block \{"block":"review"\}\r?\n```$/u;

function isReviewPlaceholder(payload: string): boolean {
    return reviewPlaceholder.test(payload.replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/gu, ''));
}

/** Only exact standalone top-level comments can own an editable document block. */
export function documentSlots(body: string, regions: MarkdownRegions = reviewWriteRegions): DocumentSlot[] {
    if (!/folio-slot/iu.test(body)) return [];
    const slots: DocumentSlot[] = [];
    const inList = listScope();
    let open: Pick<DocumentSlot, 'name' | 'start' | 'from'> | undefined;
    inspectMarkdown(body, (line, at, hidden) => {
        if (hidden || inList(line) || !slotLike.test(line)) return;
        const marker = slotMarker.exec(line);
        if (!marker) return reviewError();
        const [,closing,name] = marker;
        const newline = body.indexOf('\n', at), after = newline < 0 ? body.length : newline + 1;
        if (closing) {
            if (open?.name !== name) return reviewError();
            const payload = body.slice(open.from, at);
            if (payload.trim() && !(blankStart.test(payload) && blankEnd.test(payload))) return reviewError();
            slots.push({...open, to: at, end: after});
            open = undefined;
        } else {
            if (open || slots.some(slot => slot.name === name)) return reviewError();
            open = {name, start: at, from: after};
        }
    }, regions);
    if (open) return reviewError();
    return slots;
}

function containingSlot(slots: readonly DocumentSlot[], at: number): boolean {
    return slots.some(slot => at >= slot.start && at < slot.end);
}

// A legacy subheading ends an existing Review, but inserting a new H2 just
// above a standalone H3 would turn the user's history into a Review example.
export function reviewHeadings(body: string, includeLegacy = true, depth = 2, strict = true, regions?: MarkdownRegions): Heading[] {
    const all: Omit<Heading, 'end'>[] = [];
    let paragraph: {at: number; text: string} | undefined;
    const inList = listContent();
    const {fence, closing} = inspectMarkdown(body, (text, at, hidden) => {
        if (hidden || !text.trim()) {paragraph = undefined; return;}
        if (inList(text, !!paragraph)) {paragraph = undefined; return;}
        const newline = body.indexOf('\n', at);
        const after = newline < 0 ? body.length : newline + 1;
        const marker = atxHeading.exec(text);
        if (marker) {
            const title = (marker[2] ?? '').replace(/(?:^|[ \t]+)#+[ \t]*$/u, '').trim();
            const level = marker[1].length;
            if (level <= depth || (includeLegacy && legacySection.test(title))) all.push({title: level === 2 ? title : '', level, at, after});
            paragraph = undefined;
            return;
        }
        const underline = setextUnderline.exec(text);
        if (underline && paragraph) {
            const level = underline[1][0] === '=' ? 1 : 2;
            all.push({title: level === 2 ? paragraph.text.trim() : '', level, at: paragraph.at, after});
            paragraph = undefined;
            return;
        }
        if (underline || thematicBreak.test(text) || /^(?:[ \t]{4}|\t| {0,3}(?:>|<!(?:--|\[CDATA\[|[a-zA-Z])|<\?|%%|\$\$|`{3,}|~{3,}))/u.test(text)) {
            paragraph = undefined;
            return;
        }
        paragraph = paragraph ? {...paragraph, text: paragraph.text + '\n' + text} : {at, text};
    }, regions);
    if (strict && (fence || closing)) return reviewError();
    return sectionEnds(body, all);
}

function sectionEnds(body: string, all: Omit<Heading, 'end'>[]): Heading[] {
    const callout = quickNoteCalloutOf(body);
    if (callout) {
        all.push({title: 'Quick note', level: 0, at: callout.start, after: callout.start});
        all.sort((a, b) => a.at - b.at);
    }
    return all.map((heading, i) => ({...heading, end: all[i + 1]?.at ?? body.length}));
}

const anyHeading = /^ {0,3}#{1,6}(?:[ \t]|$)/u;

/** Read a lead Summary, including one immediately within the first Review of a legacy note. */
export function leadPlotSummary(body: string): string {
    const first = reviewHeadings(body, false, 6, false, reviewWriteRegions).filter(heading => heading.level > 0);
    const [callout] = summaryCalloutsOf(body);
    if (callout && (!first.length || callout.start < first[0].at ||
        isReview(first[0].title) && first[0].after <= callout.start && callout.start < first[0].end)) return callout.value;
    const summary = first[0];
    if (summary?.title.toLowerCase() !== 'summary') return '';
    const plot: string[] = [];
    for (const line of bodyLines(body.slice(summary.after, summary.end))) {
        if (line.fenced || anyHeading.test(line.text) || /^>/u.test(line.text)) break;
        if (line.text.trim()) plot.push(line.text);
        else if (plot.length) break;
    }
    return plot.join(' ');
}

/** Only a complete, contiguous Markdown draft can be a retry. A blank
 * line inside a comment, fence or math block is never a paragraph break. */
function containsReviewDraft(text: string, draft: string): boolean {
    const source = text.replace(/\r\n/gu, '\n'), value = draft.replace(/\r\n/gu, '\n');
    if (!source.includes(value)) return false;
    const breaks = new Set<number>();
    inspectMarkdown(source, (line, at, hidden) => {
        if (!hidden && !line.trim()) breaks.add(at);
    });
    const lines = source.split('\n');
    let at = 0, start = true;
    for (const line of lines) {
        if (start && source.startsWith(value, at)) {
            const end = at + value.length;
            if (end === source.length || source[end] === '\n' && (end + 1 === source.length || breaks.has(end + 1))) return true;
        }
        start = breaks.has(at);
        at += line.length + 1;
    }
    return false;
}

const reviewReminderLine = /^- \[ \] Add Review of \[\[([^|#^[\]\\\p{Cc}]+)(?:\|([^|[\]\\\p{Cc}]+))?\]\] 📅 (\d{4}-\d{2}-\d{2})[ \t]*$/u;
const ambiguousReminderLink = /%%|\$\$|[<>\x60\u2028\u2029]/u;
export function isReviewReminder(line: string, path: string): boolean {
    const match = reviewReminderLine.exec(line), target = path.replace(/\.md$/u, '');
    return Boolean(match && match[1] === target && !ambiguousReminderLink.test(match[1]) &&
        (match[2] === undefined || match[2].trim() && !ambiguousReminderLink.test(match[2])) &&
        !match[3].startsWith('0000-') && validWatchDate(match[3]));
}

/** Exact pending ranges, never text inside a literal example. A lone dollar
 * line might delimit math: treat it as a stop for insertion and scanning
 * until its mate, without changing the display parser's heading rules. */
export function reviewReminders(body: string, path: string) {
    let loneDollar: number | undefined;
    const dollar = /^ {0,3}\$[ \t]*$/u;
    if (/^ {0,3}\$[ \t]*\r?$/mu.test(body)) {
        inspectMarkdown(body, (line, at, hidden) => {
            if (!hidden && dollar.test(line)) loneDollar ??= at;
        }, {standaloneDetailsClose: true});
    }
    const slots = documentSlots(body);
    const pending: Array<{at: number; after: number}> = [];
    inspectMarkdown(body, (line, at, hidden) => {
        if (!hidden && isReviewReminder(line, path) && !containingSlot(slots, at)) {
            const newline = body.indexOf('\n', at);
            pending.push({at, after: newline < 0 ? body.length : newline + 1});
        }
    }, reviewWriteRegions);
    return {pending, loneDollar};
}

function removableReviewReminder(body: string, path: string) {
    const {pending} = reviewReminders(body, path);
    if (pending.length !== 1) return;
    // In an arranged document we generate the pending task in the lead,
    // never below a heading or among a user's arranged sections.
    const first = documentSlots(body)[0];
    if (first && (pending[0].at >= first.start ||
        reviewHeadings(body,true,6).some(h => h.level > 0 && h.at < pending[0].at))) return;
    const tail = body.slice(pending[0].after);
    // Keep explicit nesting and lazy lines unless a blank or a new block makes ownership clear.
    if (/^(?:[ \t]*\r?\n)*(?: {2}|\t)/u.test(tail) ||
        (tail && !/^(?:[ \t]*\r?\n| {0,1}(?:#{1,6}|[-+*]|\d{1,9}[.)])(?:[ \t]|\r?\n|$))/u.test(tail))) return;
    return pending[0];
}

/** Retire one unambiguous reminder. Keep duplicates and authored list continuations. */
export function clearReviewReminder(content: string, path: string): string {
    const fm = frontmatter.exec(content)?.[0] ?? '', body = content.slice(fm.length);
    const task = removableReviewReminder(body, path);
    return task ? fm + body.slice(0, task.at) + body.slice(task.after) : content;
}


const rankOf = (title: string): number => TOP_SECTIONS.indexOf((/^(?:Season|Series) Review$/u.test(title) ? 'Review' : title) as TopSection);

/** Where a missing top section goes, outside any block that belongs to another section. */
export function topSectionOffset(body: string, title: TopSection, regions?: MarkdownRegions): number {
    const slots = documentSlots(body, regions);
    if (title === 'Quick note' && slots.length) return 0;
    const assigned = slots.find(slot => slot.name === title.toLowerCase());
    if (assigned) return assigned.from;
    const all = (title !== 'Quick note' ? reviewHeadings(body, false, 2, true, regions) : sectionEnds(body, bodyLines(body).flatMap(line => {
        const marker = line.fenced ? null : atxHeading.exec(line.text);
        if (!marker || marker[1].length > 2) return [];
        const level = marker[1].length;
        const title = (marker[2] ?? '').replace(/(?:^|[ \t]+)#+[ \t]*$/u, '').trim();
        return [{title: level === 2 ? title : '', level, at: line.at, after: line.after}];
    }))).filter(heading => !containingSlot(slots, heading.at));
    for (const slot of slots) all.push({title: '', level: 0, at: slot.start, after: slot.start, end: slot.start});
    all.sort((a,b) => a.at - b.at);
    const [summary] = title === 'Quick note' ? summaryCalloutsOf(body) : [];
    const firstHeading = all.find(h => h.level > 0)?.at;
    if (summary && (firstHeading === undefined || summary.start < firstHeading)) return summary.start;
    const rank = TOP_SECTIONS.indexOf(title);
    const top = all.filter(h => rankOf(h.title) >= 0);
    const before = top.filter(h => rankOf(h.title) < rank).at(-1);
    if (before) {
        const next = all.find(h => h.at > before.at);
        return next?.title.toLowerCase() === 'summary' ? (all.find(h => h.at > next.at)?.at ?? body.length) : (next?.at ?? body.length);
    }
    const after = top.find(h => rankOf(h.title) > rank);
    if (after && !slots.some(slot => slot.start < after.at)) return after.at;
    const lead = all[0]?.title.toLowerCase() === 'summary' ? all[1] : all[0];
    return lead?.at ?? body.length;
}

/** Insert the section with native Markdown and preserve surrounding note bytes. */
export function insertTopSection(body: string, title: TopSection | ReviewTitle, text = '', nl = body.includes('\r\n') ? '\r\n' : '\n'): string {
    const kind = title === 'Series Review' || title === 'Season Review' ? 'Review' : title;
    const slots = documentSlots(body);
    const assigned = slots.find(slot => slot.name === kind.toLowerCase());
    const block = title === 'Quick note' ? quickNoteCallout(text.replace(/\r?\n/gu, '\n'), nl) :
        '## ' + title + (text.trim() ? nl + nl + (kind === 'Review' ? reviewText(text) : text.trim()).replace(/\r?\n/gu, nl) : '');
    if (assigned) {
        const payload = body.slice(assigned.from, assigned.to);
        if (payload.trim() && !(kind === 'Review' && isReviewPlaceholder(payload))) return reviewError();
        const result = body.slice(0, assigned.from) + nl + block + nl + nl + body.slice(assigned.to);
        documentSlots(result);
        return result;
    }
    const at = title === 'Quick note' ? /^(?:[ \t]*\r?\n)*/u.exec(body)![0].length : topSectionOffset(body, kind);
    const head = body.slice(0, at), tail = body.slice(at);
    const lead = head === '' || head === nl || head.endsWith(nl + nl) ? '' : head.endsWith(nl) ? nl : nl + nl;
    const result = head + lead + block + nl + nl + (kind === 'Review' ? tail : tail.replace(/^(?:\r?\n)+/u, ''));
    if (slots.length) documentSlots(result);
    return result;
}

const isReview = (title: string) => /^(?:(?:series|season) )?review$/iu.test(title);

// The Movie writer appends its retry receipt even when Review is the last heading.
// Only a standalone receipt outside a literal example can end editable prose.
export const movieLogReceipt = /<!-- jack-movie-log: ([a-zA-Z0-9_-]+) ([0-9a-f]{16}) -->/gu;
const receiptLine = new RegExp('^' + movieLogReceipt.source + '[ \\t]*$', 'u');
function firstMovieReceipt(text: string, regions?: MarkdownRegions) {
    if (!text.includes('<!-- jack-movie-log: ')) return;
    let first: number | undefined;
    inspectMarkdown(text, (line, at, hidden) => {
        if (first === undefined && !hidden && receiptLine.test(line)) first = at;
    }, regions);
    return first;
}

// A rendered block after Review is separate content. Protect every Library command
// (including legacy paths) and native Base, even when the note lacks a heading for it.
export const embeddedSection = /^ {0,3}(?:\x60{3,}|~{3,})[ \t]*(?:library|base|dataview(?:js)?|tasks|charts?)(?:[ \t]|$)/iu;
function firstPlacedSection(text: string, regions?: MarkdownRegions) {
    if (!text.includes('```') && !text.includes('~~~')) return;
    let first: number | undefined;
    inspectMarkdown(text, (line, at, hidden) => {
        if (first === undefined && !hidden && embeddedSection.test(line)) first = at;
    }, regions);
    return first;
}

export function reviewSection(body: string, regions?: MarkdownRegions) {
    const slots = documentSlots(body, regions), slot = slots.find(value => value.name === 'review');
    const source = slot ? body.slice(slot.from, slot.to) : body;
    const targets = reviewHeadings(source, true, 2, true, regions).filter(heading =>
        (slot || !containingSlot(slots, heading.at)) &&
        isReview(heading.title.replace(/[*_~=`]/gu, '').replace(/[ \t]+\^[\w-]+$/u, '').trim()));
    if (targets.length > 1 || targets.some(heading => !isReview(heading.title))) return reviewError();
    const target = targets[0];
    if (!target) {
        if (slot && source.trim() && !isReviewPlaceholder(source)) return reviewError();
        return;
    }
    if (slot && source.slice(0, target.at).trim()) return reviewError();
    const nextSlot = slots.find(value => value.start > target.at);
    const summary = summaryCalloutsOf(source).find(callout => callout.start >= target.after);
    const end = Math.min(target.end, slot ? source.length : (nextSlot?.start ?? source.length), summary?.start ?? source.length);
    const prose = source.slice(target.after, end);
    const receipt = Math.min(firstMovieReceipt(prose, regions) ?? prose.length, firstPlacedSection(prose, regions) ?? prose.length);
    const offset = slot?.from ?? 0;
    return {...target, at: target.at + offset, after: target.after + offset,
        end: offset + target.after + receipt};
}

/** Make no edits if the display range is not the same range the writer owns. */
function writableReviewSection(body: string) {
    const shown = reviewSection(body), guarded = reviewSection(body, reviewWriteRegions);
    if (shown?.at !== guarded?.at || shown?.after !== guarded?.after || shown?.end !== guarded?.end) return reviewError();
    return guarded;
}

function insertWritableReview(body: string, title: ReviewTitle, value: string, nl: string): string {
    if (topSectionOffset(body, 'Review') !== topSectionOffset(body, 'Review', reviewWriteRegions)) return reviewError();
    const after = insertTopSection(body, title, value, nl);
    if (writableReviewSection(after)?.title !== title) return reviewError();
    return after;
}

// Blank lines separate the Review from adjacent sections. Indentation of
// the first and last code lines belongs to the draft, even at those edges.
export function reviewText(text: string): string {
    const value = text.replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/gu, '');
    if (!value.trim()) return '';
    const indented = /^(?: {4}| {0,3}\t)/u;
    const start = indented.test(value) ? value : value.trimStart();
    return indented.test(start.slice(start.lastIndexOf('\n') + 1)) ? start : start.trimEnd();
}

export class ReviewTableError extends Error {
    constructor() {
        super('A table could belong to another section. Move it under a separate heading or put the example in a fenced code block.');
    }
}

export function reviewDraft(text: string, nl: string): string {
    const value = reviewText(text).replace(/\r?\n/gu, nl);
    if (hasUnscopedTable(value)) throw new ReviewTableError();
    if (value && (reviewHeadings(value).length || documentSlots(value).length || summaryCalloutsOf(value).length ||
        firstMovieReceipt(value) !== undefined || firstPlacedSection(value) !== undefined)) return reviewError();
    return value;
}

// A table without a named section can belong to the note independently of the
// adjoining Review. Leave it alone until its scope is clear in the Markdown.
function hasUnscopedTable(raw: string): boolean {
    let header = false, table = false;
    inspectMarkdown(raw, (line, _at, hidden) => {
        // A one-column table can have just a leading or trailing pipe. A plain
        // horizontal rule has no pipe and must not make prose uneditable.
        if (!hidden && header && line.includes('|') && /^ {0,3}\|?[ \t]*:?-+:?(?:[ \t]*\|[ \t]*:?-+:?)*[ \t]*\|?[ \t]*$/u.test(line)) table = true;
        header = !hidden && line.includes('|') && /^ {0,3}\S/u.test(line);
    });
    return table;
}

function verifyReviewTail(body: string, tail: string): string {
    if (writableReviewSection(body)?.end !== body.length - tail.length) return reviewError();
    return body;
}

// The YAML closer may itself be the final line when adding the first section.
function reviewPrefix(prefix: string, nl: string) {
    return prefix && !prefix.endsWith('\n') ? prefix + nl : prefix;
}

/** Append a new review without rewriting existing paragraphs or adjacent sections. */
export function appendReview(content: string, review: string, title: ReviewTitle = 'Review'): string {
    if (!review.trim()) return content;
    const nl = content.includes('\r\n') ? '\r\n' : '\n', value = reviewDraft(review, nl);
    const prefix = frontmatter.exec(content)?.[0] ?? '', body = content.slice(prefix.length);
    const target = writableReviewSection(body);
    if (!target) return reviewPrefix(prefix, nl) + insertWritableReview(body, title, value, nl);
    const existing = body.slice(target.after, target.end);
    if (containsReviewDraft(existing, value)) return content;
    if (hasUnscopedTable(existing)) return reviewError();
    const head = body.slice(0, target.end), tail = body.slice(target.end);
    const separator = head.endsWith(nl + nl) ? '' : head.endsWith(nl) ? nl : nl + nl;
    return prefix + verifyReviewTail(head + separator + value + nl + nl + tail, tail);
}

function replaceReviewProse(body: string, target: Heading, value: string, nl: string, ending: string): string {
    const raw = body.slice(target.after, target.end);
    const head = body.slice(0, target.after), tail = body.slice(target.end);
    if (hasUnscopedTable(raw)) return reviewError();
    const lead = /^(?:[ \t]*\r?\n)*/u.exec(raw)![0];
    const trail = /(?:\r?\n[ \t]*)*$/u.exec(raw.slice(lead.length))![0];
    if (value && raw.trim()) return verifyReviewTail(head + lead + value + trail + tail, tail);
    if (!value) return verifyReviewTail(head.replace(/(?:\r?\n)+$/u, '') + (tail ? nl + nl : ending) + tail, tail);
    if (tail) return verifyReviewTail(head + (head.endsWith(nl) ? nl : nl + nl) + value + nl + nl + tail, tail);
    return verifyReviewTail(head.replace(/(?:\r?\n)+$/u, '') + nl + nl + value + ending, tail);
}

/** TV historically uses one newline between its Review heading and prose. */
export function replaceTvReviewBody(body: string, review: string, content: string): string {
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    const section = writableReviewSection(body);
    if (section) {
        const prior = reviewText(body.slice(section.after, section.end)).replace(/\r\n/gu, '\n');
        const draft = reviewText(review).replace(/\r\n/gu, '\n');
        if (prior === draft) return body;
    }
    const value = reviewDraft(review, nl);
    if (documentSlots(body).some(slot => slot.name === 'review')) {
        if (section) return replaceReviewProse(body, section, value, nl, '');
        return value ? insertWritableReview(body, 'Review', value, nl) : body;
    }
    if (section) {
        if (!/^review$/iu.test(section.title)) return reviewError();
        const raw = body.slice(section.after, section.end);
        if (value && raw.trim()) return replaceReviewProse(body, section, value, nl, '');
        if (hasUnscopedTable(raw)) return reviewError();
        const tail = body.slice(section.end);
        return verifyReviewTail(body.slice(0, section.after) + (section.after === body.length && !body.endsWith('\n') ? nl : '') +
            value + nl + nl + tail, tail);
    }
    if (!value) return body;
    if (topSectionOffset(body, 'Review') !== topSectionOffset(body, 'Review', reviewWriteRegions)) return reviewError();
    const at = topSectionOffset(body, 'Review'), head = body.slice(0, at), tail = body.slice(at);
    const separator = !body && content && !content.endsWith('\n') ? nl : '';
    const gap = !head || head.endsWith(nl + nl) ? '' : head.endsWith(nl) ? nl : nl + nl;
    return verifyReviewTail(separator + head + gap + '## Review' + nl + value + nl + nl + tail, tail);
}

/** The Review's absolute positions in the full note, including frontmatter. */
export function reviewContentRange(content: string): Heading | undefined {
    const prefix = frontmatter.exec(content)?.[0].length ?? 0;
    const target = reviewSection(content.slice(prefix));
    if (!target) return;
    return {...target, at: target.at + prefix, after: target.after + prefix, end: target.end + prefix};
}

/** The displayed Review and the exact heading/body bytes from which it was loaded. */
export function reviewSource(content: string): {value: string; owned?: string} {
    const target = reviewContentRange(content);
    if (!target) return {value: ''};
    return {value: reviewText(content.slice(target.after, target.end)), owned: content.slice(target.at, target.end)};
}

/** The single Review section, including Season/Series Review, without its heading. */
export function reviewBody(content: string): string {
    return reviewSource(content).value;
}

/** Replace only Review prose; preserve the heading and all unrelated bytes. */
export function setReview(content: string, text: string, path: string): string {
    const nl = content.includes('\r\n') ? '\r\n' : '\n', value = reviewDraft(text, nl);
    const prefix = frontmatter.exec(content)?.[0] ?? '';
    const original = content.slice(prefix.length), source = writableReviewSection(original);
    if (source ? reviewText(original.slice(source.after, source.end)) === value : !value) return content;
    // Only a reminder outside all protected document slots can be retired.
    const task = value ? removableReviewReminder(original, path) : undefined;
    let body = task ? original.slice(0, task.at) + original.slice(task.after) : original;
    const ending = /(?:\r?\n)*$/u.exec(original)![0], target = task ? writableReviewSection(body) : source;
    if (task) {
        const moved = (at: number) => at <= task.at ? at : Math.max(task.at, at - (task.after - task.at));
        if (Boolean(target) !== Boolean(source) || (target && source &&
            (target.at !== moved(source.at) || target.after !== moved(source.after) || target.end !== moved(source.end)))) return reviewError();
    }
    if (!target) {
        body = insertWritableReview(body, 'Review', value, nl);
        if (writableReviewSection(body)?.end === body.length) body = body.replace(/(?:\r?\n)+$/u, '') + ending;
    } else {
        body = replaceReviewProse(body, target, value, nl, ending);
    }
    let after = reviewPrefix(prefix, nl) + body;
    if (value) {
        const parsed = splitMediaFrontmatter(after);
        if (parsed.fm['Review Added'] !== true) after = preserveMediaFrontmatter(after, {...parsed.fm, 'Review Added': true}, parsed.body);
    }
    return after;
}
