import {END, START, gameHistoryTable, parseGameRuns, validDate, type GameRun} from './game-edits-core';
import {splitMediaFrontmatter} from './media-frontmatter';
import {resolveProperty} from './props';

const present = (value: unknown) => value != null && value !== '';
const day = (value: string) => !value.startsWith('0000-') && validDate(value);
const hundredths = (hours: number) => Math.round(hours * 100);
const session = /^#### Playthrough ([1-9]\d*) · (\d{4}-\d{2}-\d{2}) · (Started|Session · (\d+(?:\.\d{1,2})?) h)$/u;

/** A session may leave unrelated fields alone. Finish must own the progress,
 * status and completion slots, and must not close over a partial playthrough. */
export function folderFinishFrom(raw: Record<string, unknown>, runs: GameRun[], dates: unknown[], total: number,
    headings: string[] | undefined): string | undefined {
    const run = runs.at(-1);
    if (!headings || !run || run.status !== 'In Progress' || run.hours === null || present(raw['Queue Position'])
        || present(raw['In Progress Ended']) || raw.tags === 'Status/In Progress') return;
    if (Array.isArray(raw.tags) && raw.tags.filter(tag => tag === 'Status/In Progress').length > 1) return;
    const progress = raw['Completion Percentage'];
    if (present(progress) && ((typeof progress !== 'string' && typeof progress !== 'number')
        || !/^\d+(?:\.\d+)?$/u.test(String(progress)) || Number(progress) > 100)) return;
    const completion = resolveProperty(raw, 'Date Completed').present.filter(key => key !== 'In Progress Ended');
    if (completion.length > 1 || completion.some(key => key !== 'Date Completed' && key !== 'Date-Completed')) return;
    let ended = '', completed = '', recorded = 0;
    for (const [index, row] of runs.entries()) {
        if (row.id !== index + 1 || !day(row.started) || row.started < ended || row.hours === null) return;
        recorded += hundredths(row.hours);
        if (row === run) break;
        if (!day(row.ended)) return;
        ended = row.ended;
        if (row.status === 'Completed') completed = ended;
    }
    if (!Number.isSafeInteger(recorded) || recorded / 100 !== total
        || (completion.length && present(raw[completion[0]]) && raw[completion[0]] !== completed)) return;

    // The editor prepends each session. Last Session Date records the last
    // submission, which can be earlier than another played day.
    const played = new Set(dates), seen = new Set<string>();
    if (played.size !== dates.length) return;
    let earliest = run.started, last = '', logged = 0, sawStart = false;
    for (const text of headings) {
        const id = Number(/^#### Playthrough ([1-9]\d*) · /u.exec(text)?.[1]);
        if (id < run.id) continue;
        const match = session.exec(text);
        if (!match || id !== run.id || !day(match[2]) || match[2] < run.started) return;
        const [, , date, action, value] = match;
        if (action === 'Started') {
            if (sawStart || date !== run.started) return;
            sawStart = true;
            continue;
        }
        if (sawStart || !played.has(date) || !(Number(value) > 0) || String(Number(value)) !== value) return;
        last ||= date;
        seen.add(date);
        logged += hundredths(Number(value));
        if (date > earliest) earliest = date;
    }
    if (logged !== hundredths(run.hours) || (last && last !== raw['Last Session Date'])) return;
    for (const date of dates) {
        if (typeof date !== 'string' || !day(date) || (!seen.has(date) && !runs.some(prior =>
            prior !== run && prior.started <= date && date <= prior.ended))) return;
    }
    return earliest;
}

/** Check the editor's result against the single permitted history transition.
 * No new session, caption, title grade or personal prose belongs to this action. */
export function checkFolderFinish(before: string, after: string, date: string): void {
    const old = splitMediaFrontmatter(before), next = splitMediaFrontmatter(after);
    const runs = parseGameRuns(old.body, old.fm, date), run = runs.at(-1);
    const invalid = () => new Error('Library: the finished Game needs review');
    if (!run || run.status !== 'In Progress') throw invalid();
    run.status = 'Completed';
    run.ended = date;
    const table = gameHistoryTable(runs, before.includes('\r\n') ? '\r\n' : '\n');
    const body = old.body.slice(0, old.body.indexOf(START)) + table + old.body.slice(old.body.indexOf(END) + END.length);
    if (next.body !== body) throw invalid();
    const expected: Record<string, unknown> = {...old.fm, Status: 'Completed', 'Completion Percentage': 100};
    expected[Object.hasOwn(old.fm, 'Date-Completed') ? 'Date-Completed' : 'Date Completed'] = date;
    if (Object.hasOwn(old.fm, 'status')) expected.status = 'Completed';
    if (Object.hasOwn(old.fm, 'In Progress Ended')) expected['In Progress Ended'] = date;
    if (Array.isArray(old.fm.tags)) expected.tags = old.fm.tags.map((tag: unknown) => tag === 'Status/In Progress' ? 'Status/' + run.status : tag);
    for (const key of new Set([...Object.keys(expected), ...Object.keys(next.fm)])) {
        if (JSON.stringify(expected[key]) !== JSON.stringify(next.fm[key])) throw invalid();
    }
}
