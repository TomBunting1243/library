import {historyPlacement} from './history-placement';
import {inspectMarkdown} from './markdown-regions';
import {GRADES} from './media-lens-schemas';
import {escapeWatchCell, parseHistory, validWatchDate, type HistoryEntry} from './movie-rewatch';

export const review = (): never => {throw new Error('Library: Movie watch history needs review before logging.');};
export const day = (value: unknown, today: string): value is string =>
    typeof value === 'string' && validWatchDate(value) && !value.startsWith('0000-') && value <= today;
export const grade = (value: unknown): value is string => typeof value === 'string' && (value === '' || GRADES.includes(value));

/** Use physical Markdown lines to verify the permissive reader's heading before trusting its offsets. */
export function historyBoundary(body: string) {
    let at: number | undefined, headers = 0, personal = false;
    const {fence, closing} = inspectMarkdown(body, (text, index, protectedLine) => {
        // A nested example is indistinguishable from legacy history written into personal prose.
        if (!protectedLine && /^ {0,3}#{1,2}(?:[ \t]|$)/u.test(text)) {
            personal = /^ {0,3}#{1,2}[ \t]+[*_~]*(?:Review|Quick[ \t]+note)\b/iu.test(text);
        }
        if (/#(?:[ \t]*)(?:rewatches|completion[ \t]+history)\b/iu.test(text)) {
            if (at !== undefined || personal || protectedLine || !/^#{2,3} (?:Completion History|Rewatches)[ \t]*$/u.test(text)) return review();
            at = index;
        }
        if (text.includes('|') && /(?:^|\|)\s*date\s*(?:\||$)/iu.test(text)
            && /(?:^|\|)\s*(?:grade|rating)\s*(?:\||$)/iu.test(text)) {
            if (at === undefined || protectedLine || ++headers > 1) return review();
        }
    });
    if (fence || closing === '-->' || closing === '%%' || closing === '$$') return review();
    // Appending history inserts a blank line, so only delimited raw HTML can swallow it at EOF.
    return {start: at, appendSafe: !closing};
}

/** Count real cells, including empty ones the production reader would otherwise fill or drop. */
function width(line: string): number {
    let count = 0, linked = false;
    for (let i = 1; i < line.length; i++) {
        if (line[i] === '\\') {i++; continue;}
        if (line.startsWith('[[', i)) {if (linked) return review(); linked = true; i++; continue;}
        if (line.startsWith(']]', i)) {if (!linked) return review(); linked = false; i++; continue;}
        if (!linked && line[i] === '|') {
            count++;
            if (i === line.length - 1) return count;
        }
    }
    return review();
}

/** The action label can use a legacy watch even when its table lacks columns required for a new log. */
export function checkedTable(body: string, before: string, today: string, start: number | undefined, purpose: 'full' | 'label') {
    const parsed = parseHistory(body), whole = parseHistory(before);
    if (start === undefined && !whole && !parsed) return;
    if (start === undefined || !parsed || parsed.start !== start || !whole || whole.start !== before.length - body.length + start) return review();
    if (parsed.end < body.length && body[parsed.end - 1] !== '\n') return review();
    const lines = [...body.slice(start, parsed.end).matchAll(/^\|[^\r\n]+/gmu)];
    if (lines.length < 3 || lines.length !== parsed.rows.length + 2) return review();
    const cells = (line: string) => line.trimEnd().slice(1, -1).split('|').map(value => value.trim().toLowerCase());
    const keys = cells(lines[0][0]).map(key => key === 'grade' ? 'rating' : key);
    const rated = keys.includes('rating');
    const separator = purpose === 'label' ? /^:?-+:?$/u : /^:?-{3,}:?$/u;
    if (new Set(keys).size !== keys.length || !keys.includes('date') ||
        (purpose === 'full' && (!rated || !keys.includes('notes'))) ||
        keys.some(key => !['date', 'rating', 'theater', 'notes'].includes(key)) ||
        cells(lines[1][0]).some(cell => !separator.test(cell))) return review();
    if (lines.some(line => width(line[0].trimEnd()) !== keys.length)) return review();
    const tail = body.slice(parsed.end,historyPlacement(body,'history').end(start,body.length)).split(/^#{1,6}[ \t]/mu, 1)[0];
    if (tail.split(/\r?\n/u).some(line => /^(?:\||\d{4}-\d)|\|.*\|/u.test(line.trim()))) return review();
    const dates = parsed.rows.map(row => row.date);
    if (parsed.rows.some(({date, rating}, i) => !day(date, today) || (i && date > dates[i - 1]) ||
        (rated && rating !== '-' && !grade(rating)))) return review();
    return {start, parsed, lines, keys, dates};
}

export function tableOf(body: string, before: string, today: string, offset: number | undefined) {
    const checked = checkedTable(body, before, today, offset, 'full');
    if (!checked) return;
    const {start, parsed, lines, keys, dates} = checked;

    // An offset splice preserves every old row, its spelling, links, alignment and final newline.
    const insert = (entry: HistoryEntry) => {
        const index = dates.findIndex(date => date <= entry.date);
        const position = index < 0 ? parsed.end : start + lines[index + 2].index;
        if (entry.theater !== '-' && !parsed.hasTheater) return review();
        const fields: Record<string, string> = {...entry, rating: entry.rating || '-', theater: escapeWatchCell(entry.theater), notes: escapeWatchCell(entry.notes)};
        const row = '| ' + keys.map(key => fields[key]).join(' | ') + ' |';
        const nl = body.startsWith('\r\n', body.indexOf('\n', start) - 1) ? '\r\n' : '\n';
        return body.slice(0, position) + (body[position - 1] === '\n' ? row + nl : nl + row) + body.slice(position);
    };
    return {dates, insert, rows: parsed.rows};
}

/** Project only the rows of a table that also passes the writer's Markdown and shape checks. */
export function readMovieHistoryTable(body: string): Record<string, string>[] | undefined {
    return tableOf(body, body, '9999-12-31', historyBoundary(body).start)?.rows;
}
