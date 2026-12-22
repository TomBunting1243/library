


export interface ChartPoint {t: number; v: number; label?: string; estimate?: boolean;}
export interface ChartSeries {id: string; label: string; tone: 'accent'|'blue'|'faint'; style: 'solid'|'dashed'|'step'; points: ChartPoint[];}
export interface ChartStat {label: string; value: string; series?: string;}
export interface ChartWeek {t: number; week: number; weekend: number; cumulative: number; theaters?: number;}
export interface ChartModel {note?: string; kind: 'box-office'|'sales'; stats: ChartStat[]; series: ChartSeries[]; weeks: ChartWeek[]; max: number; start: number; end: number; asOf: string; source?: {label: string; url: string}; totalsOnly: boolean; estimate: boolean;}

const DAY = 86_400_000;
const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const time = (value: unknown): number | null => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/u.test(value)) return null;
    const t = Date.parse(value.slice(0, 10) + 'T00:00:00Z');
    return Number.isFinite(t) ? t : null;
};
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value as unknown[] : [];

/** "$983.1M", "$1.45B", "$19M", "$2.5M", "$840K". */
export function money(value: number): string {
    const abs = Math.abs(value);
    const [div, unit, places] = abs >= 1e9 ? [1e9, 'B', 2] : abs >= 1e6 ? [1e6, 'M', 1] : abs >= 1e3 ? [1e3, 'K', 0] : [1, '', 0];
    return `$${Number((value / div).toFixed(places)).toString()}${unit}`;
}
/** "35M", "4.3M", "980K". */
export function units(value: number): string {
    const abs = Math.abs(value);
    const [div, unit] = abs >= 1e6 ? [1e6, 'M'] : abs >= 1e3 ? [1e3, 'K'] : [1, ''];
    const scaled = value / div;
    return `${scaled.toFixed(unit && Math.round(scaled * 10) % 10 ? 1 : 0)}${unit}`;
}
/** A round axis maximum at or above `value`: 1, 2, 2.5, 5 × 10ⁿ. */
export function niceMax(value: number): number {
    if (!(value > 0)) return 1;
    const power = 10 ** Math.floor(Math.log10(value));
    for (const step of [1, 2, 2.5, 5, 10]) if (step * power >= value) return step * power;
    return 10 * power;
}
/** Up to `count` month or year ticks between two times. The first tick carries the year; later ones only when the year changes. */
export function timeTicks(start: number, end: number, count: number): Array<{t: number; label: string}> {
    if (!(end > start) || count < 2) return [{t: start, label: monthLabel(start, true)}];
    const span = (end - start) / DAY;
    if (span > 365 * 2.5) {
        const first = new Date(start).getUTCFullYear() + 1, last = new Date(end).getUTCFullYear();
        const years: number[] = [];
        for (let y = first; y <= last; y += 1) years.push(y);
        const step = Math.max(1, Math.ceil(years.length / count));
        return years.filter((_, i) => i % step === 0).map(y => ({t: Date.UTC(y, 0, 1), label: String(y)}));
    }
    const ticks: Array<{t: number; label: string}> = [];
    let lastYear = -1;
    for (let i = 0; i < count; i += 1) {
        const t = start + (end - start) * i / (count - 1), year = new Date(t).getUTCFullYear();
        ticks.push({t, label: span < 120 ? dayLabel(t).replace(/ \d{4}$/u, year !== lastYear ? ` ${year}` : '') : monthLabel(t, year !== lastYear)});
        lastYear = year;
    }
    return ticks;
}
function monthLabel(t: number, withYear: boolean): string {
    const d = new Date(t), month = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()];
    return withYear ? `${month} ${d.getUTCFullYear()}` : month;
}
/** The index of the week nearest `t` (for scrubbing), or -1. */
export function nearestWeek(weeks: ChartWeek[], t: number): number {
    let best = -1, distance = Infinity;
    weeks.forEach((week, i) => {const d = Math.abs(week.t - t); if (d < distance) {best = i; distance = d;}});
    return best;
}

/** Nearest observed point within three days, without carrying a previous value. */
export function nearbyPoint(points: ChartPoint[], t: number): ChartPoint | undefined {
    return points.reduce<ChartPoint | undefined>((best, point) => Math.abs(point.t - t) <= 3 * DAY && (!best || Math.abs(point.t - t) < Math.abs(best.t - t)) ? point : best, undefined);
}

/** Box office (schema 1.1, `Resources/Box Office/Data`). Domestic is weekly; worldwide is drawn only where observed. */
export function boxOfficeModel(data: unknown): ChartModel {
    const root = record(data), totals = record(root.totals), budget = record(root.budget);
    const weeks: ChartWeek[] = [];
    for (const row of list(root.weekly).map(record)) {
        const t = time(row.weekend_ending), cumulative = num(row.domestic_cumulative), weekend = num(row.domestic_weekend);
        if (t === null || cumulative === null) continue;
        weeks.push({t, week: num(row.week) ?? weeks.length + 1, weekend: weekend ?? 0, cumulative, theaters: num(row.theaters) ?? undefined});
    }
    weeks.sort((a, b) => a.t - b.t);
    // The axis follows the continuous run. A re-release after a long gap would stretch it by a year, so it's named in the note instead.
    let cut = weeks.length;
    for (let i = 1; i < weeks.length; i += 1) if (weeks[i].t - weeks[i - 1].t > 120 * DAY) {cut = i; break;}
    const later = weeks.splice(cut);
    const note = later.length ? `Later re-release: ${later.length} weekend${later.length === 1 ? '' : 's'} in ${[...new Set(later.map(w => new Date(w.t).getUTCFullYear()))].join(', ')}` : undefined;
    const worldwide = new Map<number, {v: number; estimate: boolean}>();
    for (const row of list(root.weekly).map(record)) {const t = time(row.weekend_ending), v = num(row.worldwide_cumulative); if (t !== null && v !== null) worldwide.set(t, {v, estimate: row.kind === 'estimate'});}
    for (const row of list(root.milestones).map(record)) {const t = time(row.date), v = num(row.gross); if (t !== null && v !== null && row.market === 'worldwide') worldwide.set(t, {v, estimate: row.kind === 'estimate'});}
    const asOf = typeof totals.as_of === 'string' ? totals.as_of : typeof root.as_of === 'string' ? root.as_of : '';
    const total = num(totals.worldwide), domestic = num(totals.domestic), international = num(totals.international), budgetAmount = num(budget.amount);
    const lastWeek = weeks.at(-1)?.t ?? null;
    // The lifetime total sits at the end of the chart, not at a far-later "as of" date.
    if (total !== null && worldwide.size && ![...worldwide.values()].some(point => point.v === total)) worldwide.set(lastWeek ?? Math.max(...worldwide.keys()), {v: total, estimate: totals.kind === 'estimate'});
    // A lifetime total observed after the run sits at the run's end (the footnote carries its date).
    const ww = [...worldwide].sort((a, b) => a[0] - b[0]).map(([t, point]) => ({t: lastWeek !== null ? Math.min(t, lastWeek) : t, ...point}));
    const series: ChartSeries[] = [];
    if (ww.length) series.push({id: 'worldwide', label: 'Worldwide', tone: 'accent', style: 'dashed', points: ww});
    if (weeks.length) series.push({id: 'domestic', label: 'Domestic', tone: 'blue', style: 'solid', points: weeks.map(w => ({t: w.t, v: w.cumulative}))});
    const stats: ChartStat[] = [];
    if (total !== null) stats.push({label: totals.kind === 'estimate' ? 'Worldwide (estimate)' : 'Worldwide', value: money(total), series: ww.length ? 'worldwide' : undefined});
    if (domestic !== null) stats.push({label: 'Domestic', value: money(domestic), series: weeks.length ? 'domestic' : undefined});
    if (international !== null) stats.push({label: 'International', value: money(international)});
    if (budgetAmount !== null) stats.push({label: 'Budget', value: money(budgetAmount)});
    const all = series.flatMap(s => s.points);
    const totalsOnly = weeks.length < 2;
    const sourceUrl = list(totals.sources).find(chartCitation) ?? '';
    return {kind: 'box-office', stats: stats.slice(0, 4), series: totalsOnly ? [] : series, weeks: totalsOnly ? [] : weeks,
        max: niceMax(Math.max(0, ...all.map(p => p.v))), start: Math.min(...all.map(p => p.t)), end: Math.max(...all.map(p => p.t)),
        asOf, source: sourceUrl ? {label: sourceLabel(sourceUrl), url: sourceUrl} : undefined, totalsOnly, note, estimate: totals.kind === 'estimate'};
}
/** Game sales (`video-game-commercial-performance` 1.0). Each series holds its last disclosure until the next one. */
export function salesModel(data: unknown): ChartModel {
    const root = record(data), defs = list(root.series).map(record);
    const tones: ChartSeries['tone'][] = ['accent', 'blue', 'faint'];
    const text = (value: unknown, fallback: string) => typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
    const series: ChartSeries[] = defs.map((def, i) => ({id: text(def.id, String(i)), label: text(def.label, text(def.id, '')), tone: tones[i] ?? 'faint', style: 'step', points: []}));
    const sources = new Map<string, string>();
    for (const row of list(root.milestones).map(record)) {
        const target = series.find(s => s.id === row.series), t = time(row.asOf), v = num(row.cumulativeUnits);
        if (!target || t === null || v === null) continue;
        target.points.push({t, v});
        const url = list(row.sources).find(chartCitation);
        if (url) sources.set(target.id, url);
    }
    for (const s of series) s.points.sort((a, b) => a.t - b.t);
    const shown = series.filter(s => s.points.length);
    const all = shown.flatMap(s => s.points), asOf = typeof root.dataAsOf === 'string' ? root.dataAsOf : '';
    const end = Math.max(time(asOf) ?? 0, ...all.map(p => p.t));
    const url = sources.get(shown[0]?.id ?? '') ?? '';
    return {kind: 'sales', stats: shown.map(s => ({label: s.label, value: units(s.points.at(-1)!.v), series: s.id})), series: shown, weeks: [],
        max: niceMax(Math.max(0, ...all.map(p => p.v))), start: Math.min(...all.map(p => p.t)), end, asOf, source: url ? {label: sourceLabel(url), url} : undefined, totalsOnly: all.length < 2, estimate: false};
}
export function chartCitation(value: unknown): value is string {
    if (typeof value !== 'string' || !/^https?:\/\/[^/\\?#]/iu.test(value) || /[\s\\\p{Cc}]/u.test(value)) return false;
    try {
        const url = new URL(value);
        return !!url.hostname && !url.username && !url.password;
    } catch {return false;}
}
function sourceLabel(url: string): string {
    const host = new URL(url).hostname.replace(/^www\./u, '');
    const known: Record<string, string> = {'the-numbers.com': 'The Numbers', 'boxofficemojo.com': 'Box Office Mojo', 'cdprojekt.com': 'CD Projekt'};
    return known[host] ?? host;
}

// ---- Playthroughs (C22) ----
export interface Playthrough {n: number; outcome: string; started: string; finished: string; days: number | null; hours: number | null; grade: string;}
export interface PlaythroughStats {count: number; completed: number; finished: number; hours: number | null; gaps: Array<number | null>; meanGap: number | null;}
const dash = (value: string): string => {const v = value.trim(); return !v || /^unknown$/iu.test(v) ? '—' : v;};

export function parsePlaythroughs(text: string): Playthrough[] {
    const block = /<!-- folio-game-history: begin -->([\s\S]*?)<!-- folio-game-history: end -->/u.exec(text)?.[1];
    if (!block) return [];
    const rows = block.split('\n').map(l => l.trim()).filter(l => l.startsWith('|'));
    if (rows.length < 3) return [];
    const cells = (line: string) => line.replace(/^\||\|$/gu, '').split('|').map(c => c.trim());
    const head = cells(rows[0]).map(h => h.toLowerCase());
    const col = (...names: string[]) => head.findIndex(h => names.some(n => h.startsWith(n)));
    const at = {n: col('#', 'playthrough'), outcome: col('outcome'), started: col('started'), finished: col('finished'), days: col('days', 'elapsed'), hours: col('hours'), grade: col('grade')};
    return rows.slice(2).map(cells).map((c, i) => {
        const pick = (k: keyof typeof at) => at[k] >= 0 ? c[at[k]] ?? '' : '';
        const number = (k: keyof typeof at) => {const v = Number(pick(k).replace(/[^\d.]/gu, '')); return pick(k).trim() && Number.isFinite(v) && /\d/u.test(pick(k)) ? v : null;};
        return {n: number('n') ?? i + 1, outcome: dash(pick('outcome')), started: dash(pick('started')), finished: dash(pick('finished')), days: number('days'), hours: number('hours'), grade: dash(pick('grade'))};
    });
}
/** Count, completions out of finished runs, total hours, and per-run gaps with their rounded mean. */
export function playthroughStats(runs: Playthrough[]): PlaythroughStats {
    const finished = runs.filter(r => /completed|abandoned|dropped/iu.test(r.outcome));
    const hours = runs.map(r => r.hours).filter((h): h is number => h !== null);
    const gaps = runs.map((run, i): number | null => {
        if (i === 0) return null;
        const end = time(runs[i - 1].finished), start = time(run.started);
        return end !== null && start !== null && start >= end ? Math.round((start - end) / DAY) : null;
    });
    const knownGaps = gaps.filter((gap): gap is number => gap !== null);
    const meanGap = knownGaps.length ? Math.round(knownGaps.reduce((a, b) => a + b, 0) / knownGaps.length) : null;
    return {count: runs.length, completed: runs.filter(r => /completed/iu.test(r.outcome)).length, finished: finished.length, hours: hours.length ? hours.reduce((a, b) => a + b, 0) : null, gaps, meanGap};
}


export function totalsModel(fm: Record<string, unknown>): ChartModel {
    const amount = (value: unknown): number | null => {const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/[^\d.]/gu, '')) : NaN; return Number.isFinite(n) && n > 0 ? n : null;};
    const stats: ChartStat[] = [];
    const ww = amount(fm.worldwide_gross_usd) ?? amount(fm['Box Office']), dom = amount(fm.domestic_gross_usd), budget = amount(fm.production_budget_usd) ?? amount(fm.Budget);
    if (ww !== null) stats.push({label: 'Worldwide', value: money(ww)});
    if (dom !== null) stats.push({label: 'Domestic', value: money(dom)});
    if (budget !== null) stats.push({label: 'Budget', value: money(budget)});
    return {kind: 'box-office', stats, series: [], weeks: [], max: 1, start: 0, end: 0, asOf: '', totalsOnly: true, estimate: false};
}
/** The value a series holds at time t: the last observed point at or before t (never interpolated), or null before its first point. */
export function valueAt(series: ChartSeries, t: number): number | null {
    let value: number | null = null;
    for (const point of series.points) {if (point.t <= t) value = point.v; else break;}
    return value;
}
/** "23 Aug 2026". */
export function dayLabel(t: number): string {
    const d = new Date(t);
    return `${d.getUTCDate()} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
export function isoTime(value: string): number | null {return time(value);}
