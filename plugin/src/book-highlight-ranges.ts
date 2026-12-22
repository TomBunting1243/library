import {prepareArticleBookMargins, type HighlightMargins} from './article-book-margins';
import {marginSpan} from './margin-note-span';
import {marginsIn} from './margins-model';
import type {NoteLines} from './page-rhythm';
import {highlightsIn, passageLines, quoteLink} from './slotbox-note';

/** The range is inclusive. The row retains *all* sibling annotations for the
 * existing writer, even when Reading gives one of them its own paragraph. */
export interface BookHighlightRange {
    first: number;
    last: number;
    index: number;
    row: HighlightMargins;
    lines: readonly string[];
    text: string;
}

export function supportedBookLines(lines: readonly string[], start: number, end: number): boolean {
    let passage = false, quotedNote = false;
    for (let i = start; i < end; i++) {
        const line = lines[i];
        if (!line.trim()) {quotedNote = false; continue;}
        const note = marginSpan(lines, i);
        if (note) {
            if (!note.closed || note.end >= end || /<|!\[|https?:\/\//iu.test(note.note)
                || note.note.replace(/\[\[[^[\]\n]+\]\]/gu, '').includes('[')) return false;
            quotedNote = line.startsWith('>');
            i = note.end;
            continue;
        }
        // An annotation in the middle of a quote must never move to its end.
        const quote = line.replace(/\(?\[View Highlight\]\(https:\/\/read\.readwise\.io\/read\/[\w-]+\)\)?(?:\*\*)?\s*$/iu, '');
        if (quotedNote || !quote.startsWith('>') || quote.includes('![')
            || /<|\[|https?:\/\/|^>\s*>|\x60{3}|~~~|%%|\$\$/iu.test(quote.replace(quoteLink, '$1'))) return false;
        if (quote.slice(1).replace(/\*\*/gu, '').trim()) passage = true;
    }
    return passage;
}

interface MixedHighlights {
    sections: Map<number, BookHighlightRange[]>;
    starts: Map<number, BookHighlightRange>;
}
const mixed = new WeakMap<NoteLines, MixedHighlights>();

/** Index the original runs once per revision. Never parse a slice as a new
 * Book, renumber its lines, or join passages across other Markdown. */
export function mixedBookHighlights(note: NoteLines): MixedHighlights {
    const known = mixed.get(note);
    if (known) return known;
    const {text} = note, lines = passageLines(text), highlights = highlightsIn(text);
    const sections = new Map<number, BookHighlightRange[]>(), starts = new Map<number, BookHighlightRange>();
    const rows = prepareArticleBookMargins(highlights, marginsIn(text, highlights)).all;
    rows.forEach((row, index) => {
        const {lineStart: first, lineEnd} = row.highlight;
        const heading = note.h2[first];
        if (!/^## Highlights\s*$/iu.test(lines[heading]) || lines[first - 1]?.startsWith('>')) return;
        // Multiple Reader destinations in one run, block syntax and inline
        // examples cannot be attributed to a single editable quotation.
        let reader = false;
        for (let i = first; i <= lineEnd; i++) {
            const line = lines[i];
            if (/^>\s*(?:#{1,6}\s|(?:[-+*]|\d+[.)])\s|\||[-=_]{3,}\s*$)|\x60|\\\[/u.test(line)) return;
            const links = line.match(/https:\/\/read\.readwise\.io\/read\/[\w-]+/gu);
            if (links && (reader || links.length > 1)) return;
            if (links) reader = true;
        }
        // In a mixed section a lone unannotated quotation could be part of
        // the surrounding prose. Preserve its original Markdown and links.
        if (rows.length === 1 && !row.notes.length) return;
        const boundaries = [first];
        let last = lineEnd;
        for (const entry of row.notes) {
            const span = marginSpan(lines, entry.line);
            if (!span?.closed || span.note !== entry.note || entry.note.includes('[')) return;
            if (entry.line <= lineEnd) continue;
            for (let i = last + 1; i < entry.line; i++) if (lines[i].trim()) return;
            boundaries.push(entry.line);
            last = span.end;
        }
        // A lazy continuation, reference definition or setext underline can
        // belong to the preceding paragraph even without a quote prefix.
        if (lines[last + 1]?.trim() && !/^#{1,6}\s/u.test(lines[last + 1])) return;
        if (!supportedBookLines(lines, first, last + 1)) return;
        const range = {first, last, index, row, lines, text};
        const group = sections.get(heading) ?? [];
        group.push(range);
        sections.set(heading, group);
        for (const start of boundaries) starts.set(start, range);
    });
    const result = {sections, starts};
    mixed.set(note, result);
    return result;
}

/** Reading can separate the quote and its annotations or deliver them in
 * one block. Require complete source units at both ends of the host. */
export function readingBookHighlight(note: NoteLines, first: number, last: number): BookHighlightRange | undefined {
    while (first < last && !note.lines[first]?.trim()) first++;
    while (last > first && !note.lines[last]?.trim()) last--;
    const range = mixedBookHighlights(note).starts.get(first);
    if (!range || last > range.last || last < first) return;
    const {row, lines} = range;
    if (last !== row.highlight.lineEnd && !row.notes.some(n => n.line > row.highlight.lineEnd
        && n.line >= first && marginSpan(lines, n.line)?.end === last)) return;
    return {...range, first, last};
}

/** Only claim the expected blockquote and/or complete annotation paragraphs.
 * A combined host containing another rendered block or link stays native. */
export function readingBookOriginals(el: HTMLElement, part: BookHighlightRange): Element[] | undefined {
    const {row, lines, first, last} = part;
    const blocks = row.notes.filter(n => n.line > row.highlight.lineEnd && n.line >= first && n.line <= last).map(n => n.line);
    if (first === row.highlight.lineStart) blocks.unshift(first);
    const original = Array.from(el.children);
    if (original.length !== blocks.length || original.some((node, i) => node.tagName !== (lines[blocks[i]].startsWith('>') ? 'BLOCKQUOTE' : 'P'))
        || el.querySelector('.callout, .internal-embed, img, pre, table, blockquote blockquote, ul, ol, .internal-link')) return;
    const links = el.querySelectorAll('a');
    if (links.length) {
        const source = lines.slice(first, last + 1).join('\n');
        const urls = [...source.matchAll(quoteLink)].map(match => match[2]);
        if (links.length !== urls.length || Array.from(links).some((link, i) => link.getAttribute('href') !== urls[i])) return;
    }
    return original;
}
