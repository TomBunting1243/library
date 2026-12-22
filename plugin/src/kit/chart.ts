import { formatCompact } from './format.ts';
import type { Measure } from './format.ts';
import { measure } from './stat.ts';
import type { Tone } from './card.ts';
import { labelIndexes, niceTicks, ticksClearOf } from './chart-scale.ts';

/**
 * Chart parts: a baseline, gutter ticks, a labelled reference line, direct labels on the bars that matter,
 * a legend, and a selected bar that changes colour (never an outline). Built from plain elements.
 */
export interface ChartBar {
    key: string;
    /** The x label, in words: "Nov 9", "Mo". */
    label: string;
    /** null is a missing week or day, drawn as a dotted stub; 0 is a real zero. */
    value: number | null;
    /** Read aloud for the bar, which has no visible words of its own: "Week of Nov 9, 4 h 48 min". */
    name: string;
    /** A bar that met its goal turns green. */
    good?: boolean;
    /** A value that looks wrong, such as a day with almost no steps: hatched in the warning colour at a visible height. */
    short?: boolean;
    /** A day or week that hasn't happened yet: a small ring on the baseline, not the dotted no-data mark. */
    future?: boolean;
    /** A short label drawn above the bar. The selected bar always shows its own. */
    direct?: string;
}

export interface BarChartOptions {
    bars: readonly ChartBar[];
    tone?: Tone;
    /** A dashed line with its value in the gutter, such as a goal. */
    reference?: { value: number; label: string };
    selected?: string;
    /** Gutter ticks in the data's own unit: a step such as 120 for every two hours, and its words. */
    ticks?: { step?: number; label?: (value: number) => string };
    /** Labels to show at most, on a wide pane and on a phone. */
    maxLabels?: { wide: number; narrow: number };
    /** Text for the selected bar's direct label. Defaults to the compact value. */
    directLabel?: (bar: ChartBar) => string;
    /** The line under the chart that reads the selected bar in words. */
    readout?: (bar: ChartBar) => { label: string; value: readonly Measure[] };
    loading?: boolean;
    signal: AbortSignal;
    onSelect?: (bar: ChartBar) => void;
}

export interface BarChart { element: HTMLElement; select(key: string): void }

const LOADING_SHAPE = [38, 52, 30, 64, 46, 58, 34, 70, 50, 42, 60, 48];

export function barChart(parent: HTMLElement, options: BarChartOptions): BarChart {
    const el = parent.createDiv({ cls: ['fd-chart', `fd-tone-${options.tone ?? 'other'}`] });
    const n = options.loading ? LOADING_SHAPE.length : options.bars.length;
    el.setCssProps({ '--fd-chart-n': String(Math.max(1, n)) });
    const plot = el.createDiv({ cls: 'fd-chart__plot' });
    const lines = plot.createDiv({ cls: 'fd-chart__lines' });
    const columns = plot.createDiv({ cls: 'fd-chart__bars' });
    const axis = el.createDiv({ cls: 'fd-chart__x' });
    const readout = options.readout ? el.createDiv({ cls: 'fd-chart__readout' }) : undefined;
    if (options.loading) {
        el.addClass('is-loading');
        el.setAttr('aria-busy', 'true');
        lines.createDiv({ cls: 'fd-chart__line is-base' }).setCssProps({ '--fd-at': '0%' });
        for (const h of LOADING_SHAPE) columns.createDiv({ cls: 'fd-chart__col' }).createSpan({ cls: 'fd-chart__fill fd-skel' }).setCssProps({ '--fd-h': `${h}%` });
        axis.createSpan({ cls: 'fd-skel fd-skel--line' });
        if (readout) readout.createSpan({ cls: 'fd-skel fd-skel--line' });
        return { element: el, select: () => undefined };
    }
    const values = options.bars.map(b => b.value ?? 0), dataMax = Math.max(0, ...values, options.reference?.value ?? 0);
    const step = options.ticks?.step;
    const ticks = step ? Array.from({ length: Math.ceil((dataMax || step) / step) + 1 }, (_, i) => i * step) : niceTicks(dataMax || 1, 3), top = ticks[ticks.length - 1];
    const tickText = options.ticks?.label ?? formatCompact;
    const at = (value: number) => `${Math.min(100, Math.max(0, (value / top) * 100))}%`;
    for (const tick of ticksClearOf(ticks, top, options.reference?.value)) {
        const line = lines.createDiv({ cls: ['fd-chart__line', tick === 0 ? 'is-base' : 'is-grid'] });
        line.setCssProps({ '--fd-at': at(tick) });
        line.createSpan({ text: tickText(tick), cls: 'fd-chart__tick' });
    }
    if (options.reference) {
        const line = lines.createDiv({ cls: 'fd-chart__line is-reference' });
        line.setCssProps({ '--fd-at': at(options.reference.value) });
        line.createSpan({ text: options.reference.label, cls: 'fd-chart__tick' });
    }
    let selected = options.bars.findIndex(b => b.key === options.selected);
    if (selected < 0) selected = options.bars.length - 1;
    const direct = options.directLabel ?? ((bar: ChartBar) => bar.value === null ? '' : formatCompact(bar.value));
    const cells = options.bars.map((bar, index) => {
        const col = columns.createEl('button', { cls: 'fd-chart__col' });
        col.type = 'button';
        col.setAttr('aria-label', bar.name);
        col.dataset.fdValue = bar.key;
        if (index === 0) col.addClass('is-first');
        if (index === options.bars.length - 1) col.addClass('is-last');
        const fill = col.createSpan({ cls: 'fd-chart__fill' });
        if (bar.future) col.addClass('is-future');
        else if (bar.value === null) col.addClass('is-missing');
        else if (bar.value === 0) col.addClass('is-zero');
        else fill.setCssProps({ '--fd-h': at(bar.value) });
        if (bar.good) col.addClass('is-good');
        if (bar.short) col.addClass('is-short');
        const label = col.createSpan({ cls: 'fd-chart__direct' });
        label.setCssProps({ '--fd-h': at(bar.value ?? 0) });
        col.addEventListener('click', () => { paint(index); options.onSelect?.(bar); }, { signal: options.signal });
        return { col, label };
    });
    const ticksOf = (max: number, cls: string, chosen: number) => {
        for (const i of labelIndexes(options.bars.length, max, chosen)) labels[i]?.addClass(cls);
    };
    const labels = options.bars.map((bar, index) => {
        const span = axis.createSpan({ text: bar.label, cls: 'fd-chart__label' });
        if (index === 0) span.addClass('is-first');
        if (index === options.bars.length - 1) span.addClass('is-last');
        if (bar.value === null) span.addClass('is-missing');
        return span;
    });
    const paint = (index: number) => {
        selected = index;
        cells.forEach(({ col, label }, i) => {
            const bar = options.bars[i], on = i === index;
            col.toggleClass('is-selected', on);
            col.setAttr('aria-pressed', on ? 'true' : 'false');
            const text = on ? direct(bar) : bar.direct ?? '';
            label.setText(text);
            label.toggleClass('is-shown', !!text);
        });
        labels.forEach(span => span.removeClass('is-wide', 'is-narrow', 'is-selected'));
        ticksOf(options.maxLabels?.wide ?? 8, 'is-wide', index);
        ticksOf(options.maxLabels?.narrow ?? 4, 'is-narrow', index);
        labels[index]?.addClass('is-selected');
        if (readout && options.readout) {
            readout.empty();
            const words = options.readout(options.bars[index]);
            readout.createSpan({ text: words.label, cls: 'fd-chart__readout-label' });
            measure(readout.createSpan({ cls: 'fd-chart__readout-value' }), words.value);
        }
    };
    if (options.bars.length) paint(selected);
    return { element: el, select(key) { const i = options.bars.findIndex(b => b.key === key); if (i >= 0) paint(i); } };
}

/**
 * The legend. Use it whenever a chart has more than one series or a reference line.
 * Selection is a state, not a series: the bold x label and the readout name it, so it has no entry.
 */
export type LegendMark = 'bar' | 'good' | 'short' | 'zero' | 'future' | 'line' | 'dash' | 'dot' | 'missing';
export function legend(parent: HTMLElement, items: readonly { label: string; mark: LegendMark; tone?: Tone }[]): HTMLElement {
    const el = parent.createDiv({ cls: 'fd-legend' });
    for (const item of items) {
        const entry = el.createSpan({ cls: 'fd-legend__item' });
        if (item.tone) entry.addClass(`fd-tone-${item.tone}`);
        entry.createSpan({ cls: ['fd-legend__mark', `is-${item.mark}`] }).setAttr('aria-hidden', 'true');
        entry.createSpan({ text: item.label });
    }
    return el;
}
