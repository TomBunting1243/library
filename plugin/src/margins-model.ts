import {highlightsIn, passageLines, plainQuote, type Highlight} from './slotbox-note';
import {marginSpan} from './margin-note-span';

export interface MarginEntry {path: string; line: number; note: string; quote: string; highlight: Highlight | null; title: string; outlet: string; topic: string; date: string; book: boolean;}
export interface MarginFilter {query: string; year: string; outlet: string; topic: string; questions: boolean;}
export const BOOKS = '@books';

/** Only the note's own words are prose; the original Highlight remains intact for Slotbox identity. */
export function marginsIn(text: string, highlights: readonly Highlight[] = highlightsIn(text)): Array<Pick<MarginEntry, 'line' | 'note' | 'quote' | 'highlight'>> {
    const lines = passageLines(text), entries: Array<Pick<MarginEntry, 'line' | 'note' | 'quote' | 'highlight'>> = [];
    let boundary = -1, highlightAt = -1;
    const quoted: string[] = [];
    for (let line = 0; line < lines.length; line++) {
        const raw = lines[line];
        if (/^#{1,2}\s/u.test(raw)) {boundary = /^##\s+.*highlights/iu.test(raw) ? line : -1;quoted.length = 0;continue;}
        if (boundary < 0) continue;
        const span = marginSpan(lines, line);
        if (!span) {
            if (raw.startsWith('>')) {
                // An unannotated passage ends before the next quotation starts.
                if (!lines[line - 1]?.startsWith('>')) quoted.length = 0;
                quoted.push(raw.replace(/^>\s?/u, ''));
            }
            else if (raw.trim()) {quoted.length = 0; boundary = line;}
            continue;
        }
        const quote = plainQuote(quoted.join('\n').replace(/\(?\[View Highlight\]\([^)]*\)\)?/giu, '').replace(/\(Location\s+\d+(?:-\d+)?\)/giu, '').replace(/!?\[\]\([^)]*\)/gu, '')).trim();
        quoted.length = 0;
        while (highlightAt + 1 < highlights.length && highlights[highlightAt + 1].lineStart <= line) highlightAt++;
        const highlight = highlights[highlightAt]?.lineStart > boundary ? highlights[highlightAt] : null;
        entries.push({line, note: span.note, quote, highlight});
        line = span.end;
    }
    return entries;
}
export function isQuestion(note: string): boolean {return /\?['"”’»\s]*$/u.test(note);}
export function filteredMargins(entries: MarginEntry[], filter: MarginFilter): MarginEntry[] {
    const words = filter.query.toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean);
    return entries.filter(entry => (!filter.year || entry.date.slice(0, 4) === filter.year)
        && (!filter.outlet || (filter.outlet === BOOKS ? entry.book : entry.outlet === filter.outlet))
        && (!filter.topic || entry.topic === filter.topic) && (!filter.questions || isQuestion(entry.note))
        && words.every(word => entry.note.toLocaleLowerCase().includes(word)));
}
