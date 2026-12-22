/** ABE13: supplied-data arithmetic only. No clock, note access, date selection or writes.
 * Null means insufficient or invalid evidence; zero is a real observation.
 * Fractions and weeks are unrounded. bookProgressModel applies BOOK-START
 * clause 5 admission; the arithmetic helpers alone make no current-read claim.
 */
export interface BookPageProgress {page: number; pages: number; fraction: number}
export interface BookElapsed {days: number; weeks: number}
/** An in-memory view of an existing Reading log row, not a stored history schema. */
export interface BookReadingObservation {readonly date: string; readonly page: number}
export interface BookReadingPace extends BookElapsed {pagesRead: number; pagesPerWeek: number}

export const bookPages = (fm: Record<string, unknown>): number => {const n = Number(fm.Pages); return Number.isInteger(n) && n > 0 ? n : 0;};
function number(value: unknown): number | null {
    if (typeof value === 'string') {
        if (!/^\d+(?:\.\d+)?$/u.test(value)) return null;
        value = Number(value);
    }
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
function pageNumber(value: unknown): number | null {
    const n = number(value);
    return n !== null && Number.isSafeInteger(n) ? n : null;
}
/** Current Page / Pages. Missing counters never become zero or a guessed total. */
export function bookPageProgress(currentPage: unknown, pages: unknown): BookPageProgress | null {
    const page = pageNumber(currentPage), total = pageNumber(pages);
    return page === null || total === null || total === 0 || page > total ? null : {page, pages: total, fraction: page / total};
}
// Round for display and storage only. The last whole percent belongs to the final page.
export function bookPagePercent(page: number, pages: number): number {
    return page >= pages ? 100 : Math.min(99, Math.round(page / pages * 100));
}
/** Existing Progress is a percentage, not a date or a page observation. */
export function bookRecordedProgress(progress: unknown): number | null {
    const percent = number(progress);
    return percent === null || percent > 100 ? null : percent / 100;
}
function day(value: unknown): number | null {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
    const ms = Date.parse(value + 'T00:00:00Z');
    // Round trip rejects rollover dates (e.g. 29 February in a non-leap year).
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms / 86400000 : null;
}
/** Explicit calendar endpoints and reference day only; never infer a start or use today implicitly.
 * A caller may use a real finish date for read duration or a supplied as-of day
 * for elapsed time. This helper does not claim that an interval is a completed read.
 */
export function bookElapsed(startDate: unknown, endDate: unknown, asOf: unknown): BookElapsed | null {
    const start = day(startDate), end = day(endDate), reference = day(asOf);
    if (start === null || end === null || reference === null || end < start || end > reference) return null;
    const days = end - start;
    return {days, weeks: days / 7};
}
/** Pace between two explicitly selected observations in the same read.
 * No assumption of page zero on Date Started, no projection, no automatic row
 * selection across rereads. Same-day observations cannot establish a rate.
 */
export function bookReadingPace(from: BookReadingObservation, to: BookReadingObservation, asOf: unknown): BookReadingPace | null {
    const elapsed = bookElapsed(from.date, to.date, asOf), first = pageNumber(from.page), last = pageNumber(to.page);
    if (!elapsed || elapsed.days === 0 || first === null || last === null || last < first) return null;
    const pagesRead = last - first;
    return {...elapsed, pagesRead, pagesPerWeek: pagesRead / elapsed.weeks};
}

export interface BookProgressModel {
    progress: BookPageProgress | null;
    recordedProgress: number | null;
    duration: BookElapsed | null;
    pace: BookReadingPace | null;
}





export function bookProgressModel(
    fields: Readonly<Record<string, unknown>>,
    asOf: unknown,
    observations?: {readonly from: BookReadingObservation; readonly to: BookReadingObservation},
): BookProgressModel {
    const start = day(fields['Date Started']), reference = day(asOf);
    const hasStart = start !== null && reference !== null && start <= reference;
    const completed = fields.Status === 'Completed';
    const duration = hasStart && completed ? bookElapsed(fields['Date Started'], fields['Date Completed'], asOf) : null;
    let pace: BookReadingPace | null = null;
    if (hasStart && observations && (fields.Status === 'Reading' || duration !== null)) {
        const first = day(observations.from.date), last = day(observations.to.date);
        const finish = completed ? day(fields['Date Completed']) : reference;
        if (first !== null && last !== null && finish !== null && first >= start && last <= finish) {
            pace = bookReadingPace(observations.from, observations.to, asOf);
        }
    }
    return {
        progress: bookPageProgress(fields['Current Page'], fields.Pages),
        recordedProgress: bookRecordedProgress(fields.Progress),
        duration,
        pace,
    };
}
