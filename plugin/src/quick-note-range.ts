import {inspectMarkdown} from './markdown-regions';
import {opensSummary} from './note-callouts';
import {listScope} from './markdown-list';

interface Boundary {at: number; line: number}
export interface QuickNoteRange {
    heading: number;
    start: number;
    end: number;
    limit: number;
}

export class QuickNoteCalloutLocationError extends Error {
    constructor() {
        super('Check the location of the Quick note callout.');
        this.name = 'QuickNoteCalloutLocationError';
    }
}

// Legacy headings have no closing marker. Stop before independent renderers,
// generated history and receipts even if no separate H2 precedes them.
const managedMarker = /^ {0,3}<!--[ \t]*\/?[ \t]*(?:folio-slot|folio-game-history|folio-transcript|jack-movie-log)\b/iu;
const renderer = /^ {0,3}(?:`{3,}|~{3,})[ \t]*(?:library|base|dataview(?:js)?|tasks|charts?)\b/iu;
const historyHeading = /^ {0,3}#{3,6}[ \t]+(?:notes|rewatches|rereads|completion history)(?:[ \t]+#+)?[ \t]*$/iu;
const reviewTask = /^- \[[ xX]\] Add Review of \[\[/u;
const label = /^ {0,3}##[ \t]+quick note(?:[ \t]+#+)?[ \t]*$/iu;
const atx = /^ {0,3}(#{1,6})(?:[ \t]|$)/u;
const rule = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u;
const setext = /^ {0,3}(?:=+|-+)[ \t]*$/u;

/** The page and the writer must stop at the same physical line. A Setext
 * underline belongs to the entire preceding paragraph, not just its last line. */
export function quickNoteRange(body: string, calloutAt = -1): QuickNoteRange | null {
    if (calloutAt < 0 && !/quick note/iu.test(body)) return null;
    const range = scanQuickNote(body, calloutAt, true);
    if (range && /^ {0,3}\$[ \t]*\r?$/mu.test(body)) {
        // A dollar pair could also be prose. Never extend an edit across
        // a heading that would be visible under that interpretation.
        const plain = scanQuickNote(body, calloutAt, false);
        if (range.start !== plain?.start || range.end !== plain.end) throw Error('Check the section breaks in your Quick note.');
    }
    return range;
}

function scanQuickNote(body: string, calloutAt: number, standaloneDollar: boolean) {
    let found: QuickNoteRange | undefined, paragraph: Boundary | undefined;
    let index = 0;
    const list = listScope();
    const {fence, closing} = inspectMarkdown(body, (text, at, hidden) => {
        const line = index++;
        if (hidden || !text.trim()) {paragraph = undefined; return;}
        const item = list(text, !!paragraph);
        const reminder = item === 'item' && reviewTask.test(text);
        if (item && !reminder) {paragraph = undefined; return;}
        const hashes = atx.exec(text)?.[1].length;
        const underline = setext.test(text);
        const heading = hashes && hashes <= 2 || underline && paragraph;
        // A callout in another section or joined to a preceding quote can be
        // an example. Never give it ownership of the surrounding prose.
        if (at < calloutAt && (heading || /^ {0,3}>/u.test(text) && body.indexOf('\n', at) + 1 === calloutAt)) {
            throw new QuickNoteCalloutLocationError();
        }
        if (found && found.end === body.length && (heading || rule.test(text) || opensSummary(text) || reminder ||
            managedMarker.test(text) || renderer.test(text) || historyHeading.test(text))) {
            const boundary = underline && paragraph ? paragraph : {at, line};
            found.end = boundary.at;
            found.limit = boundary.line;
        }
        if (label.test(text)) {
            if (found) throw Error('More than one Quick note section needs review.');
            const newline = body.indexOf('\n', at);
            found = {heading: line, start: newline < 0 ? body.length : newline + 1, end: body.length, limit: Infinity};
        }
        if (hashes || underline || rule.test(text) || /^(?: {4}|\t| {0,3}(?:>|[-+*]\s|\d+[.)]\s|~~~|```|<!--|%%))/u.test(text)) {
            paragraph = undefined;
        } else paragraph ??= {at, line};
    }, {standaloneDollar, standaloneDetailsClose: true});
    if (found && found.end === body.length && (fence || closing)) {
        throw Error('An unclosed fence or comment in Quick note needs review.');
    }
    return found ?? null;
}
