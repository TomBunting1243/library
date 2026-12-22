

type Frontmatter = Record<string, unknown>;
const clean = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '').trim();
const fmOf = (row: {frontmatter?: Frontmatter}): Frontmatter => row.frontmatter ?? {};


export const ENGAGED_KEYS = ['Last Engaged', 'Last Watched', 'Last Played', 'Date Last Read', 'Date Last Played'] as const;
/** A date or date-time property in local time ("2026-10-20", "2026-10-20 19:24", ISO), or null. */
export function localTime(value: unknown): number | null {
    const text = clean(Array.isArray(value) ? value[0] : value);
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/u.exec(text);
    if (!match) return null;
    const [, y, mo, d, h = '0', mi = '0', se = '0'] = match;
    const time = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se)).getTime();
    return Number.isFinite(time) ? time : null;
}

export function lastEngaged(fm: Frontmatter): number | null {
    let best: number | null = null;
    for (const key of ENGAGED_KEYS) {const time = localTime(fm[key]); if (time !== null && (best === null || time > best)) best = time;}
    return best;
}
type Engaged = {frontmatter?: Frontmatter; title?: string; file?: {basename: string}};
const titleOf = (row: Engaged) => clean(row.title ?? fmOf(row).Title ?? row.file?.basename ?? '');
/** Newest first; titles with no date last, alphabetically. */
export function byLastEngaged(a: Engaged, b: Engaged, x = lastEngaged(fmOf(a)), y = lastEngaged(fmOf(b))): number {
    if (x !== null && y !== null && x !== y) return y - x;
    if ((x === null) !== (y === null)) return x === null ? 1 : -1;
    return titleOf(a).localeCompare(titleOf(b));
}
/** Calendar-relative age: Today, Yesterday, N days ago (to 13), N weeks ago, N months ago; "Not started" with no date. */
export function engagedAge(time: number | null, now = Date.now()): string {
    if (time === null) return 'Not started';
    const day = (t: number) => {const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5;};
    const days = Math.max(0, day(now) - day(time));
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    if (days <= 13) return `${days} days ago`;
    if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
    const then = new Date(time), at = new Date(now);
    const months = Math.max(2, (at.getFullYear() - then.getFullYear()) * 12 + at.getMonth() - then.getMonth());
    return `${months} months ago`;
}



export const STALLED_DAYS = 30, KEEP_DAYS = 60;
const STARTED_KEYS = ['Last Session Date', 'Date Started', 'SeriesStarted', 'StartedWatching', 'Started', 'Date Added'] as const;
/** Local calendar day, "2026-10-23". */
export const dayStamp = (time: number): string => {const d = new Date(time); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;};
/** `days` after `time`, as a local calendar day. */
export const daysAfter = (time: number, days: number): string => {const d = new Date(time); return dayStamp(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime());};
/** A Keep watching hold, in the catch-up sheets' synced marks: "keep-until:2026-12-29". */
export const KEEP_MARK = 'keep-until:';
export const keepMark = (now: number, days: number): string => KEEP_MARK + daysAfter(now, days);
/** The last day a title's marks hold it, or '' with none. */
export const keepUntil = (keys: Iterable<string>): string => [...keys].filter(key => key.startsWith(KEEP_MARK)).map(key => key.slice(KEEP_MARK.length)).sort().at(-1) ?? '';
export function isStalled(fm: Frontmatter, heldUntil: string, now: number, latest = lastEngaged(fm)): boolean {
    if (heldUntil >= dayStamp(now)) return false;
    for (const key of STARTED_KEYS) {const time = localTime(fm[key]); if (time !== null && (latest === null || time > latest)) latest = time;}
    return latest === null || dayStamp(latest) < daysAfter(now, -STALLED_DAYS);
}
