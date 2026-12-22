import {bookPageProgress} from './book-progress-model';
import {finishedValue} from './book-signals-core';
import {resolveProperty} from './props';
import {bodyLines} from './review-order';
import type {BookReadTable} from './media-add-writer-core';
import {splitUnescapedPipes} from './table-cells';
import {calendarDate, watchDates} from './watch-dates';

type HistoryRow = {date: string; label: string; detail?: string; note?: string};

const escapes: Record<string, string> = {'&#124;': '|', '&amp;': '&', '&lt;': '<', '&gt;': '>', '<br>': '\n'};
const day = (value: string) => !value.startsWith('0000-') && calendarDate(value) === value;

/** A previous finish survives starting a reread. Require a primary finish that agrees with the recorded list. */
function finishDay(fm: Record<string, unknown>) {
    const {present, conflict} = resolveProperty(fm, 'Date Completed');
    if (!present.length || conflict) return;
    let date = '';
    for (const key of present) {
        const raw = fm[key];
        if (raw == null || raw === '') continue;
        const value: unknown = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
        if (typeof value !== 'string') return;
        const recorded = finishedValue({Finished: value});
        if (!recorded || recorded.startsWith('0000-') || date && date !== recorded) return;
        date = recorded;
    }
    const rereads = fm.Rereads ?? [], count = fm.TimesCompleted;
    if (!date || !Array.isArray(rereads)) return;
    if (rereads.length) {
        const dates = rereads.map(value => typeof value === 'string' ? finishedValue({Finished: value}) : '');
        if (!dates.includes(date) || dates.some(item => !item || item > date || item.startsWith('0000-'))) return;
    }
    if (count != null && count !== '') {
        const n = typeof count === 'string' && /^\d+$/u.test(count) ? Number(count) : count;
        if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < Math.max(1, rereads.length)) return;
    }
    return date;
}

/** Only a single top-level heading outside examples can identify the writer's table. */
function logStart(lines: ReturnType<typeof bodyLines>) {
    let start = -1, end = '';
    for (const [index, {text, fenced}] of lines.entries()) {
        if (fenced || /^ {0,3}>/u.test(text)) continue;
        for (const marker of text.matchAll(/<!--|-->|%%|<\/?(?:pre|code|script|style|textarea|xmp|details|div|table)(?=[ \t>])/giu)) {
            const token = marker[0].toLowerCase();
            if (end) {if (token === end) end = '';}
            else if (token === '%%' || token === '<!--') end = token === '%%' ? token : '-->';
            else if (/^<[a-z]/u.test(token) && marker.index <= 3 && /^ *$/u.test(text.slice(0, marker.index))) end = '</' + token.slice(1);
        }
        if (end || !/^## Reading log[ \t]*$/u.test(text)) continue;
        if (start !== -1) return -1;
        start = index + 1;
    }
    return start;
}

/** The progress writer appends rows, including backdated entries. */
function progress(body: string, total: unknown): HistoryRow[] {
    const lines = bodyLines(body);
    let i = logStart(lines);
    if (i === -1) return [];
    while (lines[i] && !lines[i].text.trim()) i++;
    if (lines[i++]?.text !== '| Date | Page | Note |' || lines[i++]?.text !== '| --- | --- | --- |') return [];
    const rows: HistoryRow[] = [];
    for (; i < lines.length && lines[i].text.startsWith('|'); i++) {
        const cells = /^\| (\d{4}-\d{2}-\d{2}) \| (0|[1-9]\d*) \| ([^|]*) \|$/u.exec(lines[i].text);
        if (!cells || !day(cells[1]) || !Number.isSafeInteger(Number(cells[2]))) continue;
        if (total != null && total !== '' && !bookPageProgress(cells[2], total)) continue;
        const note = cells[3].replace(/&#124;|&amp;|&lt;|&gt;|<br>/gu, token => escapes[token]);
        rows.push({date: cells[1], label: 'Read', detail: 'Page ' + cells[2], ...(note ? {note} : {})});
    }
    return rows;
}

/**
 * A mirror includes the primary once. Equal dates are separate reads.
 * Use grades only when the writer's table accounts for the entire ordered history.
 */
export function bookTitleHistory(fm: Record<string, unknown>, body: string, readTable?: (body: string) => BookReadTable | null): HistoryRow[] {
    const rows = progress(body, fm.Pages).reverse(), date = finishDay(fm);
    if (!date) return rows.sort((a, b) => b.date.localeCompare(a.date));
    const dates = watchDates({...fm, 'Date Completed': date}, 'Date Completed', 'Rereads').reverse();
    const finishes: HistoryRow[] = dates.map(item => ({date: item.date, label: item.rewatch ? 'Reread' : 'Finished reading'}));
    if (readTable && Array.isArray(fm.Rereads) && fm.Rereads.length) {
        try {
            const table = readTable(body);
            const dated = table?.rows.filter(row => row.date !== '—');
            if (table && table.rows.length === Number(fm.TimesCompleted) && dated?.length === dates.length &&
                dated.every((row, i) => row.date === dates[i].date)) {
                for (const [i, row] of dated.entries()) {
                    const grade = splitUnescapedPipes(row.raw.trim().slice(1, -1))[1].trim();
                    if (grade !== '-') finishes[i].detail = grade;
                }
            }
        } catch { /* Unverified tables cannot contribute grades. */ }
    }
    return [...finishes, ...rows].sort((a, b) => b.date.localeCompare(a.date));
}
