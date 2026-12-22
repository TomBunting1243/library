/** Words for numbers and dates. The kit never shows a machine identifier such as 2026-W46 or 2026-11-09. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** 12345.6 → "12,346". */
export function formatNumber(value: number): string {
    return Math.round(value).toLocaleString('en-US');
}

/** Axis and gutter labels: 950 → "950", 10000 → "10k", 1250000 → "1.3M". */
export function formatCompact(value: number): string {
    const sign = value < 0 ? '−' : '', n = Math.abs(value);
    if (n >= 1e6) return `${sign}${trim(n / 1e6)}M`;
    if (n >= 1e4) return `${sign}${trim(n / 1e3)}k`;
    return sign + formatNumber(n);
}
const trim = (n: number) => (Math.round(n * 10) / 10).toString();

/** 288 → "4 h 48 min"; 60 → "1 h"; 42 → "42 min". */
export function formatMinutes(minutes: number): string {
    const total = Math.round(minutes), h = Math.floor(total / 60), m = total % 60;
    if (!h) return `${m} min`;
    return m ? `${h} h ${m} min` : `${h} h`;
}

/** A value split into the figure and its unit, so they can differ in weight or colour. */
export interface Measure { value: string; unit?: string }
export function minutesMeasure(minutes: number): Measure[] {
    const total = Math.round(minutes), h = Math.floor(total / 60), m = total % 60;
    if (!h) return [{ value: String(m), unit: 'min' }];
    return m ? [{ value: String(h), unit: 'h' }, { value: String(m), unit: 'min' }] : [{ value: String(h), unit: 'h' }];
}

function parseDate(date: string): Date {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
    if (!match) throw new Error(`Not a calendar date: ${date}`);
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

/** "2026-11-09" → "Nov 9". */
export function formatDay(date: string): string {
    const d = parseDate(date);
    return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** "2026-11-09" → "Mon, Nov 9". */
export function formatWeekday(date: string): string {
    const d = parseDate(date);
    return `${WEEKDAYS[d.getUTCDay()]}, ${formatDay(date)}`;
}

/** The Monday that starts an ISO week, as "YYYY-MM-DD". */
export function isoWeekStart(week: string): string {
    const match = /^(\d{4})-W(\d{2})$/u.exec(week);
    if (!match) throw new Error(`Not an ISO week: ${week}`);
    const year = Number(match[1]), n = Number(match[2]);
    const jan4 = new Date(Date.UTC(year, 0, 4)), day = jan4.getUTCDay() || 7;
    const monday = new Date(jan4.getTime() + ((n - 1) * 7 - (day - 1)) * 86400000);
    return monday.toISOString().slice(0, 10);
}

/** "2026-W46" → "Week of Nov 9". */
export function formatWeek(week: string): string {
    return `Week of ${formatDay(isoWeekStart(week))}`;
}
