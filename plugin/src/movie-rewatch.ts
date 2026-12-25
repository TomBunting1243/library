import {validWatchDate} from './watch-date-valid';
export {validWatchDate} from './watch-date-valid';
import {historyPlacement} from './history-placement';
import {movieHistoryAnchor, placeMovieHistory} from './movie-history-placement';
// The history row owns the viewing grade, place and note. The title keeps its personal grade.
// Rewatches lists all dates, including the first watch and any repeated day.
export interface HistoryEntry {date: string; rating: string; theater: string; notes: string}
export interface ParsedHistory {start: number; end: number; rows: Record<string, string>[]; hasTheater: boolean; gradeHeader: 'Grade' | 'Rating'}
const fields = ['date', 'rating', 'theater', 'notes'] as const;

// splitRow decodes both escape sequences. An authored backslash must not consume the next pipe's escape.
export const escapeWatchCell = (value: string) => String(value || '').replace(/\\/gu, '\\\\').replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ').trim();
function splitRow(row: string): string[] {
    let trimmed = String(row || '').trim();
    if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
    if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
    const cells: string[] = [];
    let current = '', escaped = false, linked = false;
    for (let i = 0; i < trimmed.length; i++) {
        const character = trimmed[i];
        if (escaped) {current += character; escaped = false; continue;}
        if (character === '\\') {escaped = true; current += character; continue;}
        if (character === '[' && trimmed[i + 1] === '[') linked = true;
        if (character === ']' && trimmed[i + 1] === ']') linked = false;
        if (character === '|' && !linked) {cells.push(current.trim()); current = ''; continue;}
        current += character;
    }
    cells.push(current.trim());
    return cells.map(cell => cell.replace(/\\\|/gu, '|').replace(/\\\\/gu, '\\'));
}
/** The note's "### Completion History" or "### Rewatches" table, as Add Rewatch reads it. */
export function parseHistory(content: string): ParsedHistory | null {
    // Add Rewatch wrote its table straight under the heading but only read one after a blank line; read both.
    const match = /^#{2,3} (?:Completion History|Rewatches)[ \t]*\r?\n(?:\r?\n)?((?:\|.*\|[ \t]*(?:\r?\n)?)+)/mu.exec(content);
    if (!match) return null;
    const lines = match[1].trimEnd().split(/\r?\n/u).map(line => line.trim()).filter(line => line.startsWith('|'));
    if (lines.length < 2) return null;
    const rawHeaders = splitRow(lines[0]).map(header => header.toLowerCase());
    const headers = rawHeaders.map(k => k === 'grade' ? 'rating' : k);
    const rows = lines.slice(2).map(line => {
        const cells = splitRow(line), entry: Record<string, string> = {};
        headers.forEach((header, i) => {
            // Empty extra columns remain in the authored table but carry no watch data.
            if (cells[i] || fields.some(field => field === header)) entry[header] = cells[i] || '';
        });
        return entry;
    }).filter(entry => entry.date);
    return {start: match.index, end: match.index + match[0].length, rows, hasTheater: headers.includes('theater'), gradeHeader: rawHeaders.includes('rating') ? 'Rating' : 'Grade'};
}
export function renderHistory(entries: readonly HistoryEntry[], gradeHeader: 'Grade' | 'Rating' = 'Grade'): string {
    const rows = entries.map(e => `| ${escapeWatchCell(e.date)} | ${escapeWatchCell(e.rating || '-')} | ${escapeWatchCell(e.theater || '-')} | ${escapeWatchCell(e.notes || '')} |`).join('\n');
    return `### Rewatches\n| Date | ${gradeHeader} | Theater | Notes |\n| ---- | ${'-'.repeat(gradeHeader.length)} | ------- | ----- |\n${rows}\n`;
}
/** History arrives newest first within each day. Preserve that order when adding backdated events. */
export function sortHistory(entries: readonly HistoryEntry[]): HistoryEntry[] {
    return [...entries].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}
/** A rewatch grade belongs to the new history row. Only an explicit title edit changes Rating. */
export function rewatchFields(fm: Record<string, unknown>, date: string, favorite: boolean): Record<string, unknown> {
    const list = Array.isArray(fm.Rewatches) ? fm.Rewatches.map(String) : [];
    const first = typeof fm['Date Completed'] === 'string' ? fm['Date Completed'] : '';
    if (!list.length && first) list.push(first);
    list.push(date);
    list.sort((a, b) => Date.parse(b) - Date.parse(a));
    return {Rewatches: list, 'Date Completed': date, Favorite: favorite, TimesCompleted: list.length};
}
export interface RewatchBody {
    /** The note body before this rewatch's frontmatter change (Add Rewatch reads the history from it). */
    content: string;
    original: {date: string; rating: string; theater: string; notes: string};
    entry: HistoryEntry;
    theaterCell?: (value: string) => string;
    preserveUnknownTheaters?: boolean;
    /** Keep new history independent of authored sections in the production log. */
    standalone?: boolean;
}
const needsReview = (): never => {throw new Error('Watch history needs review before logging here.');};
function matchesWatch(row: Record<string, string> | undefined, watch: HistoryEntry): boolean {
    return fields.every(key => {
        const value = watch[key] || (key === 'rating' || key === 'theater' ? '-' : '');
        return row?.[key] === value.replace(/\r?\n/gu, ' ').trim();
    });
}

/** Insert the submitted event and preserve every previous Markdown cell verbatim. */
function insertWatch(content: string, parsed: ParsedHistory, entry: HistoryEntry): string {
    const start = content.indexOf('\n|', parsed.start) + 1;
    const block = content.slice(start, parsed.end);
    const lines = Array.from(block.matchAll(/^\|[^\r\n]*(?:\r?\n|$)/gmu), match => match[0]);
    if (!start || lines.join('') !== block || lines.length !== parsed.rows.length + 2 ||
        (parsed.end < content.length && !block.endsWith('\n'))) return needsReview();

    const keys = splitRow(lines[0]).map(header => header.toLowerCase()).map(key => key === 'grade' ? 'rating' : key);
    const rule = splitRow(lines[1]);
    if (!keys.includes('date') || new Set(keys).size !== keys.length || rule.length !== keys.length ||
        rule.some(cell => !/^:?-+:?$/u.test(cell)) || parsed.rows.some((row, i) =>
            !validWatchDate(row.date) || (i > 0 && row.date > parsed.rows[i - 1].date))) return needsReview();

    // A legacy table may omit a column. Extend it at the right, leaving each
    // existing cell in place. A row of uncertain width cannot be extended safely.
    const missing = fields.filter(key => !keys.includes(key));
    if (missing.length) {
        const names = {date: 'Date', rating: 'Grade', theater: 'Theater', notes: 'Notes'};
        for (const [index, line] of lines.entries()) {
            if (splitRow(line).length !== keys.length) return needsReview();
            const cells = missing.map(key => index === 0 ? names[key] : index === 1 ? '---' : key === 'notes' ? '' : '-');
            lines[index] = line.replace(/\|([ \t]*(?:\r?\n)?)$/u, (_, tail: string) => '| ' + cells.join(' | ') + ' |' + tail);
        }
        keys.push(...missing);
    }
    const newer = parsed.rows.findIndex(row => row.date <= entry.date);
    const at = newer < 0 ? lines.length : newer + 2;
    const nl = lines[0].endsWith('\r\n') ? '\r\n' : '\n';
    const cells = new Map<string, string>(fields.map(key => [key, escapeWatchCell(entry[key] || (key === 'rating' || key === 'theater' ? '-' : ''))]));
    const row = '| ' + keys.map(key => cells.get(key) ?? '').join(' | ') + ' |';
    const appendAtEof = at === lines.length && !block.endsWith('\n');
    lines.splice(at, 0, appendAtEof ? nl + row : row + nl);
    const after = content.slice(0, start) + lines.join('') + content.slice(parsed.end);
    const check = parseHistory(after)?.rows;
    if (check?.length !== parsed.rows.length + 1 || !matchesWatch(check[at - 2], entry)) return needsReview();
    return after;
}

/** The old default appended this precise Markdown at EOF. On an explicit log only,
 * move the updated table as a single slice, never its surrounding prose or a custom table. */
export function placeUpdatedMovieHistory(before: string, after: string): string {
    const parsed = parseHistory(before);
    if (!parsed || parsed.end !== before.length || !before.startsWith('## Rewatches', parsed.start) ||
        !parsed.rows.length || parsed.gradeHeader !== 'Grade') return after;
    const nl = before.includes('\r\n') ? '\r\n' : '\n';
    const entries = parsed.rows.map(({date,rating,theater,notes}) => ({date,rating,theater,notes}));
    const stock = renderHistory(entries).slice(1).replace(/\n/gu,nl);
    const original = before.slice(parsed.start);
    if (original !== stock && original !== stock.slice(0,-nl.length)) return after;
    const head = before.slice(0,parsed.start);
    if (!after.startsWith(head)) return after;
    const at = movieHistoryAnchor(head, true);
    if (at === undefined) return after;
    const updated = parseHistory(after);
    if (!updated || updated.start !== parsed.start || updated.end !== after.length) return after;
    const table = after.slice(updated.start).replace(/\r?\n$/u,'');
    return placeMovieHistory(head,table,nl,at) ?? after;
}

/** The note with this rewatch added, placed where Add Rewatch places it. */
export function withRewatchHistory({content, original, entry, theaterCell, preserveUnknownTheaters, standalone}: RewatchBody): string {
    const prefix = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u.exec(content)?.[0] ?? '';
    const placement = historyPlacement(content.slice(prefix.length),'history');
    const parsed = parseHistory(content);
    if (parsed) placement.end(parsed.start - prefix.length, content.length - prefix.length);
    if (parsed && preserveUnknownTheaters) {
        if (!parsed.rows.length && original.date) {
            const seeded = insertWatch(content, parsed, original);
            return insertWatch(seeded, parseHistory(seeded)!, entry);
        }
        const edited = insertWatch(content, parsed, entry);
        return standalone ? prefix + placeUpdatedMovieHistory(content.slice(prefix.length), edited.slice(prefix.length)) : edited;
    }
    let entries: HistoryEntry[] = [];
    if (parsed?.rows.length) {
        entries = parsed.rows.map(row => {
            let theater = parsed.hasTheater ? (theaterCell?.(row.theater) ?? row.theater) : '-';
            if (!preserveUnknownTheaters && (theater === '-' || !theater) && row.date === original.date && original.theater !== '-') theater = original.theater;
            return {date: row.date, rating: row.rating || '-', theater, notes: row.notes || ''};
        });
    } else if (original.date) {
        // Keep the legacy placeholder out of new Log records.
        entries.push({...original, notes: original.notes || (preserveUnknownTheaters ? '' : 'First Watch')});
    }
    entries.unshift(entry);
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    const ordered = sortHistory(entries);
    const table = renderHistory(ordered, parsed?.gradeHeader ?? 'Grade').replace(/\n/gu, nl);
    const check = parseHistory(table)?.rows;
    if (check?.length !== ordered.length || ordered.some((watch, i) => !matchesWatch(check[i], watch))) return needsReview();
    if (parsed) {
        const headingEnd = content.indexOf('\n', parsed.start) + 1;
        return content.slice(0, headingEnd) + table.slice(table.indexOf('\n') + 1) + content.slice(parsed.end);
    }
    const placed = placement.replace(table.slice(1).trimEnd());
    if (placed !== undefined) return prefix + placed;
    // Keep hard breaks, indentation and every authored blank line. Add only
    // the missing newline(s) needed to separate the heading from prose.
    const separate = (prefix: string) => prefix + (/\n\r?\n$/u.test(prefix) ? '' : prefix.endsWith('\n') ? nl : nl + nl);
    if (standalone) {
        const anchored = placeMovieHistory(content.slice(prefix.length),table.slice(1).trimEnd(),nl);
        return anchored === undefined ? separate(content) + table.slice(1) : prefix + anchored;
    }

    const review = /^## Review[ \t]*$/mu.exec(content);
    if (review) {
        const next = /^## /gmu; next.lastIndex = review.index + review[0].length;
        const end = next.exec(content)?.index ?? content.length, before = content.slice(0, end);
        return separate(before) + table + nl + content.slice(end);
    }
    const notes = /\n### Notes\s*\n/u.exec(content);
    if (notes) return `${content.slice(0, notes.index + 1)}${table}${nl}${content.slice(notes.index + 1)}`;
    return separate(content) + table + nl;
}

/** A prior watch remains a watch when the film is queued again. */
export function priorMovieWatch(fm: Record<string, unknown>, content: string): boolean {
    return validWatchDate(fm['Date Completed']) || Boolean(parseHistory(content)?.rows.some(row => validWatchDate(row.date)));
}
