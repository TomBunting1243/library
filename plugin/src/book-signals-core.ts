import {calendarDate} from './watch-dates';
import {monthDate} from './display-format';
import {clean} from './dashboard-media-core';

const FINISHED_KEYS = ['Date Completed', 'Date-Completed', 'Finished', 'Date Finished'];
const first = (value: unknown): unknown => (Array.isArray(value) ? (value as unknown[])[0] : value);
/** The note's finish as written: a day or a month ("2022-03"), or nothing. */
export function finishedValue(fm: Record<string, unknown>): string {
    for (const key of FINISHED_KEYS) {const text = clean(first(fm[key])); if (calendarDate(text) ?? monthDate(text)) return text.slice(0, 10);}
    return '';
}

/** First finish must never consume a prior read, even one with an unrecognised date. */
export function canLogFirstBookFinish(status: string, fm: Record<string, unknown>): boolean {
    if (status !== 'Reading' && status !== 'Queue') return false;
    const empty = (value: unknown) => value == null || value === '' || Array.isArray(value) && !value.length;
    return FINISHED_KEYS.every(key => empty(fm[key])) && empty(fm.Rereads)
        && (empty(fm.TimesCompleted) || fm.TimesCompleted === 0 || fm.TimesCompleted === '0');
}
