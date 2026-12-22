import {plainQuickNote as plainText} from './display-format';
import {END, START, gameHistoryTable, parseGameRuns, validDate, type GameRun} from './game-edits-core';
import {gameLiteral, visibleSessionLines, type EntryLine} from './game-folder-session-lines';
import {bodyLines} from './review-order';

type Row = {date: string; label: string; detail?: string; note?: string};
type Recordings = {run: GameRun; starts: string[]; sessions: Row[]; hundredths: number};
const day = (value: string) => !value.startsWith('0000-') && validDate(value);
const entry = /^#### Playthrough ([1-9]\d*) · (\d{4}-\d{2}-\d{2}) · (Started|Session · (\d+(?:\.\d{1,2})?) h)$/u;

// The writer puts one blank line before a thought and two before the next
// older caption. Only resume past a subheading inside such a session note.
function entryLines(lines: ReturnType<typeof bodyLines>): EntryLine[] {
    const entries = visibleSessionLines(lines);
    let notes = false, subheading = false;
    for (const [i, {raw, text}] of entries.entries()) {
        if (/^ {0,3}#{1,2}(?:[ \t]|$)/u.test(text)) return entries.slice(0, i);
        if (text.startsWith('#### Playthrough ')) {
            if (subheading && (entries[i - 1]?.raw !== '' || entries[i - 2]?.raw !== '')) return entries.slice(0, i);
            notes = Boolean(raw && entry.exec(raw)?.[4] && entries[i + 1]?.raw === '' && entries[i + 2]?.raw !== '');
            subheading = false;
        } else if (/^ {0,3}#{3,4}(?:[ \t]|$)/u.test(text)) {
            if (!notes) return entries.slice(0, i);
            subheading = true;
        }
    }
    return entries;
}

// Only the first paragraph directly attached to this heading belongs to the short preview.
function thought(lines: EntryLine[], heading: number): string {
    if (lines[heading + 1]?.raw !== '') return '';
    const parts: string[] = [];
    for (let i = heading + 2; i < lines.length; i++) {
        const {raw, text} = lines[i];
        if (!parts.length && /^ {0,3}#{3,6}[ \t]+/u.test(text) && !text.startsWith('#### Playthrough ')) {
            return plainText(text.replace(/^ {0,3}#{3,6}[ \t]+/u, '').replace(/[ \t]+#+[ \t]*$/u, ''));
        }
        if (!text.trim() || /^(?: {4}|\t| {0,3}(?:>|\||#{1,6}(?:\s|$)))/u.test(text)) break;
        parts.push(raw === undefined ? text.trim().replace(/[ \t]+/gu, ' ') : text.trim());
    }
    return plainText(parts.join(' '));
}

/** The writer prepends entries after the managed table. Its Start caption is optional,
 * so the table owns the start date and only a matching caption can supply its thought. */
export function gameTitleHistory(fm: Record<string, unknown>, body: string): Row[] {
    const lines = bodyLines(body);
    const visible = lines.filter(line => !line.fenced);
    const sections = visible.filter(line => /^ {0,3}##[ \t]+playthroughs\b/iu.test(line.text));
    const markers = visible.filter(line => /folio-game-history/iu.test(line.text));
    const [section] = sections, [begin, end] = markers;
    if (sections.length !== 1 || !/^## Playthroughs[ \t]*$/u.test(section.text) || markers.length !== 2
        || begin.text !== START || end.text !== END || begin.at < section.after || body.slice(section.after, begin.at).trim()) return [];
    const prefix = visible.filter(line => line.at < section.at).map(line => line.text).join('\n');
    if (gameLiteral.test(prefix.replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%|\$\$[\s\S]*?\$\$/gu, ''))) return [];

    // Never allow parseGameRuns' property-only or legacy fallbacks to manufacture a start.
    const table = body.slice(begin.at, end.at + END.length).replace(/\r\n/gu, '\n');
    if (!table.startsWith(gameHistoryTable([]).slice(0, -END.length))) return [];
    let runs: GameRun[];
    try {
        runs = parseGameRuns(table, fm, '');
    } catch {
        return [];
    }
    const history = new Map<number, Recordings>(runs.map(run => [run.id, {run, starts: [], sessions: [], hundredths: 0}]));
    const played = fm['Played On'];
    const dates = played == null ? null : new Set(Array.isArray(played) ? played : [played]);
    const entries = entryLines(lines.slice(lines.indexOf(end) + 1));
    for (const [i, {raw}] of entries.entries()) {
        const match = raw && entry.exec(raw);
        if (!match) continue;
        const [, id, date, action, hours] = match;
        const record = history.get(Number(id));
        if (!record || !day(date)) continue;
        const {run} = record;
        if (action === 'Started') {
            if (date === run.started) record.starts.push(thought(entries, i));
            continue;
        }
        const duration = Number(hours);
        if (!(duration > 0) || String(duration) !== hours || !Number.isSafeInteger(Math.round(duration * 100))
            || date < run.started || (run.ended && date > run.ended) || (dates && !dates.has(date))) continue;
        const note = thought(entries, i);
        record.hundredths += Math.round(duration * 100);
        record.sessions.push({date, label: 'Played', detail: `Playthrough ${id} · ${hours} h`, ...(note && {note})});
    }

    const rows: Row[] = [];
    const last = fm['Last Session Date'], total = fm['Time Played'];
    const totalHours = typeof total === 'number' || typeof total === 'string' ? Number(total) : NaN;
    // Stable ties keep newer runs first, then Finish, newest-first sessions and Start.
    for (const {run, starts, sessions, hundredths} of [...history.values()].reverse()) {
        const active = run.status === 'In Progress';
        if (!day(run.started) || (!active && !day(run.ended))) continue;
        if (active && (run.ended || run !== runs.at(-1) || (fm.Status != null && fm.Status !== run.status)
            || (fm['Date Started'] != null && fm['Date Started'] !== run.started)
            || (fm['In Progress Count'] != null && fm['In Progress Count'] !== run.id))) continue;
        // The dated row owns Finish. Its optional caption is neither a second finish nor a session.
        const detail = `Playthrough ${run.id}`;
        if (run.status === 'Completed') rows.push({date: run.ended, label: 'Finished playing', detail});
        // Excess hours could equally be a copied heading or a conflicting total. Don't pick a winner.
        if (run.hours !== null && hundredths <= Math.round(run.hours * 100)
            && (total == null || (Number.isFinite(totalHours) && totalHours >= run.hours))
            && (!active || last == null || last === sessions[0]?.date)) rows.push(...sessions);
        const note = starts.length === 1 && starts[0];
        rows.push({date: run.started, label: 'Started playing', detail, ...(note && {note})});
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date));
}
