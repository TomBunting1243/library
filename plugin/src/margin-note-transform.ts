import {highlightsIn, type Highlight} from './slotbox-note';
import {marginsIn} from './margins-model';
import {marginFormatError, marginSpan, quotePrefix} from './margin-note-span';

export interface MarginNoteLine {readonly line: number; readonly sourceLine: string;}
export type MarginNoteHighlight = Readonly<Highlight> & {sourceLines: readonly string[]; noteLine: number | null; noteLines: readonly MarginNoteLine[]};
type Attachment = {line: number; highlight: Readonly<Highlight> | null};

// The opening line identifies the selection. Snapshot every physical line of
// every sibling too, even when the annotation lies outside the quoted run.
function attachedLines(lines: readonly string[], notes: readonly Attachment[], highlight: Readonly<Highlight>): MarginNoteLine[] {
    const result: MarginNoteLine[] = [];
    for (const note of notes) {
        if (note.highlight?.lineStart !== highlight.lineStart || note.highlight.lineEnd !== highlight.lineEnd) continue;
        const end = marginSpan(lines, note.line)?.end ?? note.line;
        for (let line = note.line; line <= end; line++) result.push({line, sourceLine: lines[line]});
    }
    return result;
}
export function captureMarginNote(text: string, highlight: Readonly<Highlight>, noteLine: number | null, notes: readonly Attachment[] = marginsIn(text)): MarginNoteHighlight {
    const lines = text.split(/\r?\n/u);
    return {...highlight, sourceLines: lines.slice(highlight.lineStart, highlight.lineEnd + 1), noteLine, noteLines: attachedLines(lines, notes, highlight)};
}
export type MarginNoteChange = {text: string; kind: 'added' | 'saved' | 'removed' | 'none'};
function refuse(): never {throw new Error(marginFormatError);}

/** Exact draw-time source identity; only the selected annotation's bytes can change. */
export function withMarginNote(text: string, highlight: MarginNoteHighlight, next: string): MarginNoteChange {
    const lines = text.split(/\r?\n/u), {lineStart, lineEnd, sourceLines, noteLine, noteLines} = highlight;
    if (!Number.isInteger(lineStart) || !Number.isInteger(lineEnd) || lineStart < 0 || lineEnd < lineStart || lineEnd >= lines.length || sourceLines.length !== lineEnd - lineStart + 1 || sourceLines.some((line, i) => line !== lines[lineStart + i])) throw new Error('Library: newer edits · try again');
    const passages = highlightsIn(text), target = passages.find(row => row.lineStart === lineStart && row.lineEnd === lineEnd);
    if (!target || target.quote !== highlight.quote || target.readwise !== highlight.readwise) throw new Error('Library: newer edits · try again');
    const notes = marginsIn(text, passages), current = attachedLines(lines, notes, highlight);
    if (current.length !== noteLines.length || current.some((row, i) => row.line !== noteLines[i].line || row.sourceLine !== noteLines[i].sourceLine)) throw new Error('Library: newer edits · try again');
    if (noteLine === null && current.length) throw new Error('Library: select one annotation');
    const note = notes.find(row => row.highlight === target && row.line === noteLine);
    if (noteLine !== null && !note) throw new Error('Library: newer edits · try again');

    const starts: number[] = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
    const end = (line: number) => starts[line] + lines[line].length;
    const eol = (line: number) => text.slice(end(line), starts[line + 1]) || (text.includes('\r\n') ? '\r\n' : '\n');
    const clean = next.replace(/\r\n/gu, '\n');
    if (/[\r\u2028\u2029]/u.test(clean) || clean.includes('\n') && clean.split('\n').some(line => !line.trim())) refuse();
    // Reparse even on removal: deleting a separator can join two quotations
    // or cause a sibling to attach to a different occurrence of the same text.
    const checked = (updated: string, kind: 'saved' | 'added' | 'removed'): MarginNoteChange => {
        const after = highlightsIn(updated), rows = marginsIn(updated, after), raw = updated.split(/\r?\n/u);
        const line = noteLine ?? lineEnd + 2;
        const read = kind === 'removed' ? undefined : rows.find(row => row.line === line);
        if (kind !== 'removed' && (read?.note !== clean || read.highlight?.lineStart !== lineStart || !marginSpan(raw, line)?.closed)) refuse();
        const shift = (at?: number) => at !== undefined && at > (noteLine ?? lineEnd) ? at + raw.length - lines.length : at;
        if (after.length !== passages.length || passages.some((row, i) => after[i].lineStart !== shift(row.lineStart)
            || row.quote !== after[i].quote || row.readwise !== after[i].readwise)) refuse();
        const siblings = notes.filter(row => row !== note), remaining = rows.filter(row => row !== read);
        if (siblings.length !== remaining.length || siblings.some((row, i) => remaining[i].line !== shift(row.line)
            || remaining[i].note !== row.note || remaining[i].highlight?.lineStart !== shift(row.highlight?.lineStart))) refuse();
        return {text: updated, kind};
    };
    if (note) {
        const span = marginSpan(lines, note.line);
        if (!span?.closed) refuse();
        if (!clean.trim()) {
            const from = end(note.line - (lines[note.line - 1] === '' ? 2 : 1));
            return checked(text.slice(0, from) + text.slice(end(span.end)), 'removed');
        }
        if (span.note === clean) return {text, kind: 'none'};
        const from = starts[note.line] + span.prefix.length, to = starts[span.end] + lines[span.end].trimEnd().length - 2;
        const body = clean.split('\n').map((part, i) => {
            if (!i) return part;
            const at = note.line + i;
            return at <= span.end ? eol(at - 1) + quotePrefix(lines[at]) + part : eol(note.line) + quotePrefix(span.prefix) + part;
        }).join('');
        return checked(text.slice(0, from) + body + text.slice(to), 'saved');
    }
    if (!clean.trim()) return {text, kind: 'none'};
    const nl = eol(lineEnd), at = end(lineEnd);
    return checked(text.slice(0, at) + nl + nl + '**Note: ' + clean.replaceAll('\n', nl) + '**' + text.slice(at), 'added');
}
