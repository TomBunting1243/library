import {inspectMarkdown} from './markdown-regions';







export const SUMMARY_CALLOUT = '> [!summary]';
export const QUICK_NOTE_CALLOUT = '> [!quick-note] Quick note';
// Custom metadata is still a boundary for neighbouring writers. Only Library's
// own metadata can be changed by a template's visibility switch.
const QUICK_OPEN = /^ {0,3}>[ \t]*\[!quick-note(?:\|[^\]\r\n]*)?\]/iu;
const SUMMARY_OPEN = /^ {0,3}>[ \t]*\[!summary(?:\|[^\]\r\n]*)?\]/iu;
const managedOpening = /^ {0,3}>[ \t]*\[!(?:quick-note|summary)(?:\|folio-hidden(?:-auto)?)?\]$/iu;

/** Text that stands in for a summary without being one (TMDB's placeholder, a Readwise field left empty, "None"). */
export const notASummary = (text: string): boolean => !text.replace(/[*_]/gu, '').trim() || /^(?:No overview available\.?|No summary yet\.?|None)$/iu.test(text.replace(/[*_]/gu, '').trim());

/** Lines of Markdown as a callout's body (a blank line stays inside as a bare `>`). */
export const calloutLines = (text: string): string[] => text.split(/\r?\n/u).map(line => line.trim() ? '> ' + line : '>');
/** The summary as callout Markdown. */
export const summaryCallout = (text: string, nl = '\n'): string => [SUMMARY_CALLOUT, ...calloutLines(text.trim())].join(nl);
/** The Quick note as callout Markdown: the title line, and the words under it when there are any. */
const quickLines = (text: string) => text.trim() ? calloutLines(text.replace(/\r\n/gu, '\n').replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/gu, '')) : [];
export const quickNoteCallout = (text: string, nl = '\n'): string => [QUICK_NOTE_CALLOUT, ...quickLines(text)].join(nl);
/** A callout's body line without its `>` (one level). */
export const uncallout = (line: string): string => line.replace(/^> ?/u, '');

export interface CalloutRange {
    /** Offset of the callout's title line. */
    start: number;
    /** Offset just after its last line (before that line's line break). */
    end: number;
    /** Line indexes: the title line, and one past the last line. */
    first: number;
    last: number;
    /** The words inside, unquoted and trimmed of blank lines. */
    value: string;
    /** A clear must leave this title in place so an empty copy in Notes never becomes the target. */
    hasEmptyCopies?: boolean;
    hidden?: boolean;
    /** A visibility placeholder has no authority over a legacy Quick Note property. */
    autoQuick?: boolean;
}

/** Callouts of one type that open a top-level line of `body` (fenced code skipped). Pure, for tests. */
function callouts(body: string, open: RegExp): CalloutRange[] {
    const lines = body.split('\n'), out: CalloutRange[] = [];
    if (open === QUICK_OPEN ? !/\[!quick-note/iu.test(body) : !/\[!summary/iu.test(body)) return out;
    const hidden = new Set<number>();
    inspectMarkdown(body, (line, offset, protectedLine) => {
        if (protectedLine && open.test(line)) hidden.add(offset);
    }, {standaloneDollar: true, standaloneDetailsClose: true});
    let at = 0;
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i].replace(/\r$/u, '');
        if (open.test(raw) && !hidden.has(at)) {
            let j = i + 1, end = at + raw.length, offset = at + lines[i].length + 1;
            const quoted = /^ {0,3}>/u;
            while (j < lines.length && quoted.test(lines[j])) {end = offset + lines[j].replace(/\r$/u, '').length; offset += lines[j].length + 1; j++;}
            const inner = lines.slice(i + 1, j).map(l => uncallout(l.replace(/\r$/u, '').replace(/^ {1,3}(?=>)/u, '')));
            while (inner.length && !inner[0].trim()) inner.shift();
            while (inner.length && !inner.at(-1)!.trim()) inner.pop();
            const range: CalloutRange = {start: at, end, first: i, last: j, value: inner.join('\n')};
            if (/^ {0,3}>[ \t]*\[![^|\]]+\|folio-hidden(?:-auto)?\]/iu.test(raw)) range.hidden = true;
            if (open === QUICK_OPEN && /^> ?\[!quick-note\|folio-hidden-auto\]/u.test(raw)) range.autoQuick = true;
            out.push(range);
            for (; i < j - 1; i++) at += lines[i].length + 1;
        }
        at += lines[i].length + 1;
    }
    return out;
}
/** A legacy Book import repeated the empty template inside Notes. Only the
 * isolated lead callout can own text. A second real value or a stray callout
 * elsewhere stays ambiguous, even when it happens to match the first. */
function emptyCopiesInNotes(body: string, all: CalloutRange[]): boolean {
    const lines = body.split(/\r?\n/u);
    if (all.some(({first, last}, index) => (index === 0 ? lines[first].replace('|folio-hidden]', ']') : lines[first]) !== QUICK_NOTE_CALLOUT
        || lines[first - 1]?.trim() || lines[last]?.trim() || (index > 0 && last !== first + 1))) return false;
    let beforeHeadings = true, notes = false, found = 0;
    inspectMarkdown(body, (line, offset, hidden) => {
        if (hidden) return;
        if (/^ {0,3}#{1,2}(?:[ \t]|$)/u.test(line)) {
            beforeHeadings = false;
            notes = line === '## Notes';
        }
        if (offset === all[found]?.start && (found === 0 ? beforeHeadings : notes)) found++;
    });
    return found === all.length;
}

/** The note's Quick note callout, or null. Never choose between competing drafts. */
export function quickNoteCalloutOf(body: string): CalloutRange | null {
    const all = callouts(body, QUICK_OPEN);
    if (all.length <= 1) return all[0] ?? null;
    if (!emptyCopiesInNotes(body, all)) throw Error('More than one Quick note section needs review.');
    return {...all[0], hasEmptyCopies: true};
}
/** The note's summary callout, or null. */
export const summaryCalloutsOf = (body: string): CalloutRange[] => callouts(body, SUMMARY_OPEN);
export const summaryCalloutOf = (body: string): CalloutRange | null => summaryCalloutsOf(body)[0] ?? null;
/** Whether a line opens a callout of this type. */
export const opensQuickNote = (line: string): boolean => QUICK_OPEN.test(line.replace(/\r$/u, ''));
export const opensSummary = (line: string): boolean => SUMMARY_OPEN.test(line.replace(/\r$/u, ''));

/** Replaces a Quick note callout's words, keeping its title line as written (only the words change). */
export function replaceQuickNoteCallout(body: string, range: CalloutRange, value: string, nl: string): string {
    const title = body.slice(range.start).split('\n')[0].replace(/\r$/u, '');
    const block = [title, ...quickLines(value)].join(nl);
    return body.slice(0, range.start) + block + body.slice(range.end);
}

export const AUTO_QUICK = '> [!quick-note|folio-hidden-auto] Quick note';
const AUTO_SUMMARY = '> [!summary|folio-hidden-auto]';

/** Mark existing openers in place. Missing Quick notes and TV fallbacks
 * get a reversible empty title until the user supplies their own content. */
export function setOpeningVisibility(body: string, quickHidden: boolean, summaryHidden: boolean, suppressTvFallback = false,
    nl = body.includes('\r\n') ? '\r\n' : '\n'): string {
    const quick = quickNoteCalloutOf(body), summaries = summaryCalloutsOf(body);
    const summary = summaries[0], at = quick?.end ?? 0;
    if (summaries.length > 1 || (quick && body.slice(0, quick.start).trim())
        || (summary && (summary.start < at || body.slice(at, summary.start).trim()))) {
        throw Error('Check the Quick note and Summary at the top of this note before arranging it.');
    }
    const toggle = (range: CalloutRange, hide: boolean) => {
        if (!!range.hidden === hide) return;
        const end = body.indexOf(']', range.start);
        if (!managedOpening.test(body.slice(range.start, end + 1))) {
            throw Error('This callout uses custom metadata. Keep it visible or edit its title in Markdown.');
        }
        body = body.slice(0, range.start) + body.slice(range.start, end).replace(/\|folio-hidden(?:-auto)?$/iu, '')
            + (hide ? '|folio-hidden' : '') + body.slice(end);
    };
    // Work backwards to keep offsets valid. Never remove a changed title or even a blank quoted line.
    if (!summary && summaryHidden && suppressTvFallback) {
        body = quick ? body.slice(0, at) + nl + nl + AUTO_SUMMARY + body.slice(at) : AUTO_SUMMARY + nl + nl + body;
    } else if (summary) {
        if (!summaryHidden && body.slice(summary.start, summary.end) === AUTO_SUMMARY) {
            if (quick && body.slice(at, summary.start) === nl + nl) body = body.slice(0, at) + body.slice(summary.end);
            else body = body.slice(0, summary.start) + body.slice(summary.end).replace(/^(?:\r?\n){2}/u, '');
        } else toggle(summary, summaryHidden);
    }
    if (!quick && quickHidden) {
        // An unsupported spelling or custom metadata could already render as a Quick note.
        inspectMarkdown(body, (line, _offset, protectedLine) => {
            if (!protectedLine && /^ {0,3}>[ \t]*\[!quick-note[|\]]/iu.test(line)) {
                throw Error('Check the Quick note callout before arranging this note.');
            }
        }, {standaloneDollar: true, standaloneDetailsClose: true});
        body = AUTO_QUICK + nl + nl + body;
    } else if (quick) {
        if (!quickHidden && body.slice(quick.start, quick.end) === AUTO_QUICK) {
            body = body.slice(0, quick.start) + body.slice(quick.end).replace(/^(?:\r?\n){2}/u, '');
        } else toggle(quick, quickHidden);
    }
    return body;
}
