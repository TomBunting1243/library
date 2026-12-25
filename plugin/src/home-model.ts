import {dayKey, type EpisodeRef} from './tv-airing-model';
export {dayKey} from './tv-airing-model';
import {GRADES, type Medium} from './media-lens-schemas';
import type {MediaRow} from './lens-index';
import {byLastEngaged, clean, fmOf, hubNow, hubRowStatus, isWatched, letterGrade, MEDIA} from './dashboard-media';
import {isStalled, lastEngaged, localTime} from './engaged';
import {calendarDate,watchDates} from './watch-dates';
import {monthDate} from './display-format';





export const HOME_MEDIA: readonly Medium[] = ['movie', 'tv', 'book', 'game'];
/** The medium in a meta line ("Movie · 16 Oct"). */
export const MEDIUM_NOUN: Record<Medium, string> = {movie: 'Movie', tv: 'Show', book: 'Book', game: 'Game'};
export type HomeRows = Record<Medium, MediaRow[]>;
export interface HomeRow {row: MediaRow; medium: Medium;}
export interface ContinueRow extends HomeRow {when: number | null;}
export interface Finish extends HomeRow {date: string; rewatch: boolean; movieHistoryIndex?: number;}
export interface YearStat {medium: Medium; count: number; lastYear: number;}
export interface MonthBar {key: string; counts: Record<Medium, number>; total: number;}
export interface Upcoming extends HomeRow {date: string; label?: string;}
type Keeps = (path: string) => string;
type LastWatch = (row: MediaRow) => string | undefined;

const zero = (): Record<Medium, number> => ({movie: 0, tv: 0, book: 0, game: 0});
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : value == null || value === '' ? [] : [value]);

/** Home alone adds dated episode and play activity. Compute it once per active
 * title for the tile, shelf and waiting sheet, keeping the original row. */
export function homeMotion(rows: HomeRows, today: Date, keeps: Keeps, watched?: LastWatch) {
    const moving: ContinueRow[] = [], waiting: ContinueRow[] = [], counts = zero();
    const day = dayKey(today);
    for (const medium of ['tv', 'book', 'game'] as const) {
        for (const row of hubNow(MEDIA[medium], rows[medium])) {
            const fm = fmOf(row);
            let when = lastEngaged(fm);
            const dates = medium === 'game' ? [fm['Date Started'], fm['Last Session Date']] : medium === 'tv' ? [watched?.(row)] : [];
            for (const value of dates) {
                const date = calendarDate(value);
                if (!date || date.startsWith('0000-') || date > day) continue;
                const time = localTime(date);
                if (time !== null && (when === null || time > when)) when = time;
            }
            const stalled = medium !== 'book' && isStalled(fm, keeps(row.file.path), today.getTime(), when);
            (stalled ? waiting : moving).push({row, medium, when});
            if (!stalled) counts[medium]++;
        }
    }
    const order = (a: ContinueRow, b: ContinueRow) => byLastEngaged(a.row, b.row, a.when, b.when);
    moving.sort(order);
    waiting.sort(order);
    for (const row of hubNow(MEDIA.movie, rows.movie)) {
        moving.push({row, medium: 'movie', when: lastEngaged(fmOf(row))});
        counts.movie++;
    }
    return {moving, waiting, counts};
}

/** Standalone model callers can still ask for a single part of Home. */
export function inMotion(rows: HomeRows, today: Date, keeps: Keeps, watched?: LastWatch): HomeRow[] {
    return homeMotion(rows, today, keeps, watched).moving;
}

export function waitingOnYou(rows: HomeRows, today: Date, keeps: Keeps, watched?: LastWatch): HomeRow[] {
    return homeMotion(rows, today, keeps, watched).waiting;
}

export function inMotionCount(medium: Medium, rows: MediaRow[], today: Date, keeps: Keeps, watched?: LastWatch): number {
    const input: HomeRows = {movie: [], tv: [], book: [], game: []};
    input[medium] = rows;
    return homeMotion(input, today, keeps, watched).counts[medium];
}

/** Newest first by Date Added; the day's ties (and notes without one) by when the note was made. */
export function recentlyAdded(rows: HomeRows, limit = 16, except: ReadonlySet<string> = new Set()): Array<HomeRow & {date: string}> {
    const all = HOME_MEDIA.flatMap(medium => rows[medium].map(row => {
        const date = calendarDate(clean(listOf(fmOf(row)['Date Added'])[0])) ?? dayKey(new Date(row.file.stat.ctime));
        return {row, medium, date};
    }));
    all.sort((a, b) => b.date.localeCompare(a.date) || b.row.file.stat.ctime - a.row.file.stat.ctime || a.row.title.localeCompare(b.row.title));
    return all.filter(entry => !except.has(entry.row.file.path)).slice(0, limit);
}

/** Every finish with its day: Date Completed, and every movie rewatch or book reread. Newest first. */
export function finishes(rows: HomeRows): Finish[] {
    const out: Finish[] = [];
    for (const medium of HOME_MEDIA) for (const row of rows[medium]) {
        // A month is a finish too ("2022-03"): it counts in its year and month, and sorts after that month's dated finishes.
        const fm = fmOf(row), raw = clean(listOf(fm['Date Completed'])[0]), date = calendarDate(raw) ?? monthDate(raw);
        if (medium === 'movie' || medium === 'book') {
            const history = medium === 'movie' ? 'Rewatches' : 'Rereads';
            const watches = watchDates(fm, 'Date Completed', history);
            // Match history's newest-first insertion order when several watches share one date.
            if (medium === 'movie') watches.reverse().forEach((watch, movieHistoryIndex) => out.push({row, medium, movieHistoryIndex, ...watch}));
            else for (const watch of watches) out.push({row, medium, ...watch});
        } else if (date) out.push({row, medium, date, rewatch: false});
    }
    return out.sort((a, b) => b.date.localeCompare(a.date) || a.row.title.localeCompare(b.row.title));
}

/** Finishes in today's calendar month from earlier years: each title once, at its latest such finish.
 *  Highest grade first, ungraded last, then newest, then title. */
export function pastThisMonth(all: Finish[], today: Date): Finish[] {
    const month = dayKey(today).slice(5, 7), latest = new Map<string, Finish>();
    for (const entry of all) {
        if (entry.date.slice(5, 7) !== month || Number(entry.date.slice(0, 4)) >= today.getFullYear()) continue;
        const previous = latest.get(entry.row.file.path);
        if (!previous || entry.date > previous.date) latest.set(entry.row.file.path, entry);
    }
    const rank = (entry: Finish): number => {
        const index = GRADES.indexOf(gradeOf(entry.row));
        return index < 0 ? GRADES.length : index;
    };
    return [...latest.values()].sort((a, b) => rank(a) - rank(b) || b.date.localeCompare(a.date) || a.row.title.localeCompare(b.row.title));
}

/** This year so far per medium, against last year up to the same day. */
export function yearStats(all: Finish[], today: Date): YearStat[] {
    const year = today.getFullYear(), through = dayKey(today).slice(4);
    return HOME_MEDIA.map(medium => {
        const mine = all.filter(entry => entry.medium === medium);
        return {
            medium,
            count: mine.filter(entry => entry.date.startsWith(`${year}-`) && entry.date.slice(4) <= through).length,
            lastYear: mine.filter(entry => entry.date.startsWith(`${year - 1}-`) && entry.date.slice(4) <= through).length,
        };
    });
}

/** "2h 50m", "1h", "95 min", "95" → minutes, or 0. */
export function runtimeMinutes(value: unknown): number {
    const text = clean(listOf(value)[0]).toLowerCase();
    if (/^\d+(\.\d+)?$/u.test(text)) return Math.round(Number(text));
    const hours = /(\d+(?:\.\d+)?)\s*h/u.exec(text), minutes = /(\d+(?:\.\d+)?)\s*m/u.exec(text);
    return Math.round((hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0));
}
/** Hours of film this year (rewatches count), rounded. */
export function filmHours(all: Finish[], today: Date): number {
    const year = `${today.getFullYear()}-`, through = dayKey(today);
    const minutes = all.filter(entry => entry.medium === 'movie' && entry.date.startsWith(year) && entry.date <= through)
        .reduce((sum, entry) => sum + runtimeMinutes(fmOf(entry.row).Runtime), 0);
    return Math.round(minutes / 60);
}

export function monthAt(x: number, left: number, width: number, count: number): number {
    return Math.max(0, Math.min(count - 1, Math.floor((x - left) / (width / count))));
}

/** The last twelve months, oldest first, ending with this one. */
export function monthBars(all: Finish[], today: Date): MonthBar[] {
    const bars: MonthBar[] = [];
    for (let back = 11; back >= 0; back--) {
        const at = new Date(today.getFullYear(), today.getMonth() - back, 1);
        bars.push({key: dayKey(at).slice(0, 7), counts: zero(), total: 0});
    }
    const byKey = new Map(bars.map(bar => [bar.key, bar]));
    for (const entry of all) {
        const bar = byKey.get(entry.date.slice(0, 7));
        if (bar && entry.date <= dayKey(today)) { bar.counts[entry.medium]++; bar.total++; }
    }
    return bars;
}

/** Releases due from today through `days` ahead, soonest first: the old Upcoming table's rule (not finished or
 *  dropped, not suppressed; a show's first air date, everything else its release date). */
export function comingUp(rows: HomeRows, today: Date, days = 30, airing: Array<{row: MediaRow; ref: EpisodeRef}> = []): Upcoming[] {
    const from = dayKey(today), to = dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days));
    const out: Upcoming[] = airing.map(({row, ref}) => ({row, medium: 'tv', date: ref.date, label: ref.e === 1 ? `Season ${ref.s} premiere` : `S${ref.s} E${ref.e}`}));
    const airingPaths = new Set(airing.map(entry => entry.row.file.path));
    for (const medium of HOME_MEDIA) for (const row of rows[medium]) {
        if (medium === 'tv' && airingPaths.has(row.file.path)) continue;
        const fm = fmOf(row), status = clean(fm.Status).replace(/^"|"$/gu, '');
        if (status === 'Completed' || status === 'Abandoned' || fm['Suppress From Upcoming'] === true) continue;
        const raw = medium === 'tv' ? fm['First Aired'] ?? fm['First Air Date'] : fm['Release Date'];
        const date = calendarDate(clean(listOf(raw)[0]));
        if (date && date >= from && date <= to) out.push({row, medium, date});
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.row.title.localeCompare(b.row.title));
}

/** "13 movies, 1 show" for a month; "Nothing finished" when empty. */
export function monthBreakdown(bar: MonthBar): string {
    const parts = HOME_MEDIA.filter(medium => bar.counts[medium]).map(medium => { const n = bar.counts[medium], [one, many] = MEDIA[medium].noun; return `${n} ${n === 1 ? one : many}`; });
    return parts.length ? parts.join(', ') : 'Nothing finished';
}
export const gradeOf = (row: MediaRow): string => letterGrade(fmOf(row).Rating);



export function unviewedCount(medium: Medium, rows: MediaRow[]): number {
    const waiting = new Set(MEDIA[medium].statuses.filter(s => s.tone !== 'green').map(s => s.status));
    let n = 0;
    for (const row of rows) {
        if (!waiting.has(hubRowStatus(row))) continue;
        // Requeued Movies remain in Continue but have already been watched.
        if (medium === 'movie' && isWatched(fmOf(row), medium)) continue;
        n++;
    }
    return n;
}
