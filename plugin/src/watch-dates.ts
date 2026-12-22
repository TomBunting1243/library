import {monthDate} from './display-format';

/** Current queue position and download availability are independent of viewing history.
 * Dates and service counts can describe the same watches. Never sum the sources. */
export function movieViewCount(fm: Record<string, unknown>): number {
    const count = (value: unknown) => {
        const n = typeof value === 'string' && /^\d+$/u.test(value.trim()) ? Number(value) : value;
        return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0;
    };
    return Math.max(fm.Status === 'Completed' ? 1 : 0, count(fm.TimesCompleted), count(fm.plex_play_count), watchDates(fm).length);
}

/** Calendar dates retain the recorded day; no local timezone or fallback date. */
export function calendarDate(value:unknown):string|null {
    if(value instanceof Date) return Number.isFinite(value.getTime())?calendarDate(value.toISOString()):null;
    if(typeof value!=='string')return null;
    const raw=value.trim();
    if(!/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/u.test(raw))return null;
    const day=raw.slice(0,10),date=new Date(`${day}T00:00:00Z`);
    if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day)return null;
    if(raw.length>10&&!Number.isFinite(Date.parse(raw.replace(' ', 'T'))))return null;
    return day;
}
export interface WatchDate {date:string;rewatch:boolean;}
const list=(value:unknown):unknown[]=>Array.isArray(value)?value:value==null?[]:[value];
const recorded = (value: unknown): string | null => {
    const date = calendarDate(value) ?? monthDate(value);
    return date?.startsWith('0000-') ? null : date;
};
/** Rewatches stores the full history. Only the primary field's one mirrored occurrence is excluded. */
export function watchDates(fm:Record<string,unknown>,dateProperty='Date Completed',historyProperty='Rewatches'):WatchDate[]{
    const primary=recorded(list(fm[dateProperty])[0]);
    const dates=list(fm[historyProperty]).map(recorded).filter((date):date is string=>date!==null);
    if(primary&&!dates.includes(primary))dates.push(primary);
    dates.sort();
    const undatedFirst=Number(fm.TimesCompleted)>dates.length;
    return dates.map((date,index)=>({date,rewatch:undatedFirst||index>0}));
}

/** A title grade can describe a single watch. Extra spellings can disqualify it, never add events. */
export function canGradeWatch(fm: Record<string, unknown>, date: string): boolean {
    if (movieViewCount(fm) > 1) return false;
    if (fm.Rating !== undefined && fm.rating !== undefined && fm.Rating !== fm.rating) return false;
    for (const count of [fm.TimesCompleted, fm.timescompleted]) {
        if (count != null && count !== '' && count !== 1 && count !== '1') return false;
    }
    // A single mirror of this date is normal. Two entries, even on the same day, are two watches.
    for (const value of [fm['Date Completed'], fm['Date-Completed'], fm['date completed'], fm['date-completed'], fm.Rewatches, fm.rewatches]) {
        if (value == null || value === '') continue;
        const values = list(value);
        if (values.length > 1 || (values.length === 1 && recorded(values[0]) !== date)) return false;
    }
    return true;
}

/** A cache-only reading event has no table grade. Never borrow a later read's grade. */
export function canGradeRead(fm: Record<string, unknown>, date: string): boolean {
    for (const key of ['TimesCompleted', 'timescompleted']) {
        const count = fm[key];
        if (count != null && count !== '' && count !== 1 && count !== '1') return false;
    }
    for (const key of ['Date Completed', 'Date-Completed', 'Finished', 'Date Finished', 'Rereads', 'rereads']) {
        const values = list(fm[key]);
        if (values.length > 1 || (values.length && values[0] !== '' && recorded(values[0]) !== date)) return false;
    }
    return fm.Rating === undefined || fm.rating === undefined || fm.Rating === fm.rating;
}
