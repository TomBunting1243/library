import type {MediaRow} from './lens-index';
import {finishedValue} from './book-signals-core';
import {clean, fmOf} from './dashboard-media';
import {localTime} from './engaged';
import {GRADES} from './media-lens-schemas';




export const DATE_UNKNOWN = 'date-unknown', NO_GRADE = 'no-grade';
export type Marks = (path: string) => ReadonlySet<string>;
export interface BookNeeds {row: MediaRow; date: boolean; grade: boolean}
export {finishedValue} from './book-signals-core';

export function bookNeeds(row: MediaRow, marks: Marks): BookNeeds | null {
    const fm = fmOf(row);
    if (clean(fm.Status) !== 'Completed') return null;
    const said = marks(row.file.path), date = !finishedValue(fm) && !said.has(DATE_UNKNOWN), grade = !GRADES.includes(clean(fm.Rating)) && !said.has(NO_GRADE);
    return date || grade ? {row, date, grade} : null;
}
const lastRead = (row: MediaRow) => localTime(fmOf(row)['Date Last Read']) ?? 0;
/** Books Readwise saw most recently first (the sheet has a date to offer), then by title. */
export function bookQueue(rows: readonly MediaRow[], marks: Marks): BookNeeds[] {
    return rows.flatMap(row => bookNeeds(row, marks) ?? []).sort((a, b) => lastRead(b.row) - lastRead(a.row) || a.row.title.localeCompare(b.row.title));
}
/** "19 need a date, 37 need a grade". */
export function bookQueueLine(queue: readonly BookNeeds[]): string {
    const dates = queue.filter(need => need.date).length, grades = queue.filter(need => need.grade).length;
    const say = (n: number, what: string) => `${n} ${n === 1 ? 'needs' : 'need'} a ${what}`;
    return [dates ? say(dates, 'date') : '', grades ? say(grades, 'grade') : ''].filter(Boolean).join(', ');
}
/** Highlighted in the last `days` but not marked as being read or finished: newest first. */
export function recentHighlights(rows: readonly MediaRow[], today: Date, days = 30): Array<{row: MediaRow; time: number}> {
    const now = today.getTime(), from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days).getTime();
    return rows.flatMap(row => {
        const status = clean(fmOf(row).Status), time = localTime(fmOf(row)['Date Last Read']);
        return time !== null && time >= from && time <= now && status !== 'Reading' && status !== 'Completed' ? [{row, time}] : [];
    }).sort((a, b) => b.time - a.time || a.row.title.localeCompare(b.row.title));
}
