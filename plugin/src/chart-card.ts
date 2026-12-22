


import {SALES_EMPTY, SALES_UNAVAILABLE} from './chart-data';
import type {App, TFile} from 'obsidian';
import {boxOfficeModel, salesModel, totalsModel, money, units, timeTicks, nearestWeek, nearbyPoint, valueAt, dayLabel, isoTime, type ChartModel, type ChartSeries} from './widget-models';

interface ChartReader {app: App; readJson(path: string): Promise<unknown>; current?(): boolean;}
export type ChartDeps = ChartReader | {app: App; capture(file: TFile): ChartReader};
type FM = Record<string, unknown>;
const NS = 'http://www.w3.org/2000/svg';
const svg = <K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
    const el = parent.ownerDocument.createElementNS<K>(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    parent.appendChild(el);
    return el;
};

export async function loadChartModel(fm: FM, deps: ChartReader): Promise<ChartModel> {
    const path = (key: string) => typeof fm[key] === 'string' && (fm[key]).trim() ? (fm[key]).trim() : '';
    if (fm.sales_data != null && fm.sales_data !== '') {
        if (typeof fm.sales_data !== 'string' || !fm.sales_data.trim()) throw Error(SALES_UNAVAILABLE);
        return salesModel(await deps.readJson(fm.sales_data));
    }
    if (path('box_office_data')) {const m = boxOfficeModel(await deps.readJson(path('box_office_data'))); if (m.stats.length) return m;}
    return totalsModel(fm);
}


export async function mountChartCard(root: HTMLElement, file: TFile, deps: ChartDeps, register: (cleanup: () => void) => void): Promise<boolean> {
    root.empty(); root.addClass('library-chart', 'library-ui');
    const fm = (deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {});
    const reader = 'capture' in deps ? deps.capture(file) : deps;
    let active = true;
    register(() => {active = false;});
    const current = () => active && reader.current?.() !== false;
    if (!current()) return false;
    const message = (text: string) => {
        root.createDiv({cls: 'library-chart-foot', attr: {role: 'status'}, text});
        return true;
    };
    let model: ChartModel;
    try {model = await loadChartModel(fm, reader);}
    catch {
        if (!current()) return false;
        return message(fm.sales_data != null && fm.sales_data !== '' ? SALES_UNAVAILABLE : 'Library couldn’t read this chart’s data. Choose a visible JSON file in this vault.');
    }
    if (!current()) return false;
    if (model.kind === 'sales' && !model.series.length) return message(SALES_EMPTY);

    if (!model.stats.length && !model.series.length) {root.empty(); return false;}
    const fmt = model.kind === 'sales' ? units : money;

    const caption = model.totalsOnly || !model.series.length ? null : root.createDiv({cls: 'library-chart-caption'});
    const stats = root.createDiv({cls: 'library-chart-stats'});
    const paintStats = (rows: Array<{label: string; value: string; series?: string}>, title = '') => {
        caption?.setText(title); caption?.toggleClass('is-empty', !title); stats.empty();
        for (const row of rows) {
            const stat = stats.createDiv({cls: 'library-chart-stat'});
            const label = stat.createDiv({cls: 'library-chart-stat-label'});
            if (row.series) label.createSpan({cls: 'library-chart-swatch is-' + (model.series.find(s => s.id === row.series)?.tone ?? 'faint')});
            label.createSpan({text: row.label});
            stat.createDiv({cls: 'library-chart-stat-value', text: row.value});
        }
    };
    paintStats(model.stats);

    if (model.totalsOnly || !model.series.length) return true;
    const hidden = new Set<string>();
    const plot = root.createDiv({cls: 'library-chart-plot'});
    const strip = model.kind === 'box-office' && model.weeks.length ? root.createDiv({cls: 'library-chart-strip'}) : null;
    const legend = root.createDiv({cls: 'library-chart-legend'});
    for (const series of model.series) {
        const chip = legend.createEl('button', {cls: 'library-chart-chip', attr: {type: 'button', 'aria-pressed': 'true'}});
        chip.createSpan({cls: 'library-chart-swatch is-' + series.tone}); chip.createSpan({text: series.label});
        chip.addEventListener('click', () => {
            if (hidden.has(series.id)) hidden.delete(series.id); else if (hidden.size < model.series.length - 1) hidden.add(series.id);
            chip.setAttr('aria-pressed', String(!hidden.has(series.id))); draw();
        });
    }
    const foot = root.createDiv({cls: 'library-chart-foot'});
    const through = isoTime(model.asOf);
    if (through !== null) foot.appendText((model.estimate ? 'Estimate through ' : 'Data through ') + dayLabel(through));
    if (model.kind === 'sales') foot.appendText(' · publisher-disclosed totals, held until the next disclosure');
    if (model.note) foot.appendText(' · ' + model.note);
    if (model.source && /^https?:\/\//iu.test(model.source.url)) {foot.appendText(' · '); foot.createEl('a', {cls: 'external-link', text: model.source.label, href: model.source.url, attr: {target: '_blank', rel: 'noopener'}});}

    let width = 0;
    const draw = () => {
        const full = Math.round(plot.clientWidth); if (!full) return; width = full;
        const narrow = full < 430, gutter = 44, W = full - gutter, H = narrow ? 150 : 200, top = 10, bottom = H - 22;
        const span = Math.max(1, model.end - model.start), x = (t: number) => (t - model.start) / span * W, y = (v: number) => bottom - v / model.max * (bottom - top);
        plot.empty();
        const s = svg(plot, 'svg', {viewBox: `0 0 ${full} ${H}`, width: full, height: H, role: 'img'});
        svg(s, 'title').textContent = model.series.map(series => series.label).join(' and ') + ' chart';
        for (const v of [0, model.max / 2, model.max]) {
            svg(s, 'line', {x1: 0, x2: W, y1: y(v), y2: y(v), class: 'lc-grid'});
            const label = svg(s, 'text', {x: full, y: y(v) + 4, 'text-anchor': 'end', class: 'lc-axis'}); label.textContent = v ? fmt(v) : '0';
        }
        const ticks = timeTicks(model.start, model.end, narrow ? 3 : 5);
        ticks.forEach((tick, i) => {const label = svg(s, 'text', {x: Math.min(W, Math.max(0, x(tick.t))), y: H - 4, 'text-anchor': i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle', class: 'lc-axis'}); label.textContent = tick.label;});
        for (const series of model.series) {
            if (hidden.has(series.id)) continue;
            const pts = series.points, tone = 'is-' + series.tone;
            if (series.style === 'step') {
                const d = pts.map((p, i) => i ? `H${x(p.t).toFixed(1)}V${y(p.v).toFixed(1)}` : `M${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('') + `H${W}`;
                svg(s, 'path', {d, class: 'lc-line ' + tone});
                for (const p of pts) svg(s, 'circle', {cx: x(p.t), cy: y(p.v), r: 3, class: 'lc-dot ' + tone});
            } else {
                const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
                if (series.style === 'solid') svg(s, 'path', {d: d + `L${x(pts.at(-1)!.t).toFixed(1)} ${bottom}L${x(pts[0].t).toFixed(1)} ${bottom}Z`, class: 'lc-area ' + tone});
                svg(s, 'path', {d, class: 'lc-line ' + tone + (series.style === 'dashed' ? ' is-dashed' : '')});
                if (series.style === 'dashed') for (const p of pts) svg(s, 'circle', {cx: x(p.t), cy: y(p.v), r: 3.5, class: 'lc-dot ' + tone + (p.estimate ? ' is-estimate' : '')});
            }
        }
        const scrub = svg(s, 'g', {class: 'lc-scrub'});
        let bars: SVGRectElement[] = [];
        if (strip) {
            strip.empty();

            strip.createDiv({cls: 'library-chart-strip-label', text: 'Domestic weekends'});
            const sh = 36, maxWeekend = Math.max(1, ...model.weeks.map(w => w.weekend)), band = W / model.weeks.length;
            const ss = svg(strip, 'svg', {viewBox: `0 0 ${full} ${sh}`, width: full, height: sh, 'aria-hidden': 'true'});
            bars = model.weeks.map((w, i) => {const h = Math.max(1, w.weekend / maxWeekend * (sh - 2)); return svg(ss, 'rect', {x: i * band + 1, y: sh - h, width: Math.max(1, band - 2), height: h, rx: 1.5, class: 'lc-bar'});});
        }
        const restore = () => {scrub.empty(); bars.forEach(b => b.removeClass('is-on')); paintStats(model.stats);};
        const at = (event: PointerEvent) => {
            const box = s.getBoundingClientRect(), px = Math.min(W, Math.max(0, event.clientX - box.left)), t = model.start + px / W * span;
            scrub.empty(); bars.forEach(b => b.removeClass('is-on'));
            if (model.kind === 'box-office' && model.weeks.length) {
                const i = nearestWeek(model.weeks, t), week = model.weeks[i]; if (!week) return;
                svg(scrub, 'line', {x1: x(week.t), x2: x(week.t), y1: top, y2: bottom, class: 'lc-hair'});
                if (!hidden.has('domestic')) svg(scrub, 'circle', {cx: x(week.t), cy: y(week.cumulative), r: 4, class: 'lc-dot is-blue'});
                bars[i]?.addClass('is-on');
                const worldwide = model.series.find(series => series.id === 'worldwide');
                const point = worldwide && !hidden.has('worldwide') ? nearbyPoint(worldwide.points, week.t) : undefined;
                if (point) svg(scrub, 'circle', {cx: x(point.t), cy: y(point.v), r: 4, class: 'lc-dot is-accent' + (point.estimate ? ' is-estimate' : '')});
                paintStats([...(point ? [{label: point.estimate ? 'Worldwide (estimate)' : 'Worldwide', value: money(point.v), series: 'worldwide'}] : []), {label: 'Domestic', value: money(week.cumulative), series: 'domestic'}, {label: 'Weekend', value: money(week.weekend)}, ...(week.theaters ? [{label: 'Theaters', value: week.theaters.toLocaleString('en-US')}] : [])], `Weekend of ${dayLabel(week.t)} · week ${week.week}`);
            } else {
                const all = model.series.flatMap(series => series.points), snap = all.reduce((best, p) => Math.abs(p.t - t) < Math.abs(best.t - t) ? p : best, all[0]);
                svg(scrub, 'line', {x1: x(snap.t), x2: x(snap.t), y1: top, y2: bottom, class: 'lc-hair'});
                const rows = model.series.filter((series: ChartSeries) => !hidden.has(series.id)).map(series => {const v = valueAt(series, snap.t); if (v !== null) svg(scrub, 'circle', {cx: x(snap.t), cy: y(v), r: 4, class: 'lc-dot is-' + series.tone}); return {label: series.label, value: v === null ? '—' : fmt(v), series: series.id};});
                paintStats(rows, 'As of ' + dayLabel(snap.t));
            }
        };
        s.addEventListener('pointermove', at); s.addEventListener('pointerdown', at);
        s.addEventListener('pointerleave', restore); s.addEventListener('pointerup', event => {if (event.pointerType !== 'mouse') restore();});
    };
    const observer = new ResizeObserver(() => {if (Math.round(plot.clientWidth) !== width) draw();});
    observer.observe(plot); register(() => observer.disconnect());
    draw();
    return true;
}
