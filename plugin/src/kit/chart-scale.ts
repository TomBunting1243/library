/** Pure chart arithmetic, kept apart from the DOM so it can be tested. */

/** Round tick values from zero: niceTicks(287) → [0, 100, 200, 300]. At most `count` + 1 ticks. */
export function niceTicks(max: number, count = 3): number[] {
    if (!(max > 0) || !Number.isFinite(max)) return [0, 1];
    const raw = max / count, power = 10 ** Math.floor(Math.log10(raw)), fraction = raw / power;
    const step = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10) * power;
    const ticks: number[] = [];
    for (let value = 0; value < max + step * 0.999; value += step) ticks.push(Math.round(value * 1e6) / 1e6);
    return ticks;
}

/**
 * Which x labels to draw so they never collide: every k-th, always the selected one, and never a label
 * closer than one step to the selected one.
 */
export function labelIndexes(n: number, max: number, selected?: number): Set<number> {
    const shown = new Set<number>();
    if (n <= 0) return shown;
    const step = Math.max(1, Math.ceil(n / Math.max(1, max)));
    for (let i = n - 1; i >= 0; i -= step) shown.add(i);
    if (selected !== undefined && selected >= 0 && selected < n) {
        for (const i of [...shown]) if (i !== selected && Math.abs(i - selected) < step) shown.delete(i);
        shown.add(selected);
    }
    return shown;
}

/** Drop the gutter ticks that would sit on top of a reference line's label. */
export function ticksClearOf(ticks: readonly number[], top: number, reference: number | undefined, gap = 0.12): number[] {
    if (reference === undefined || top <= 0) return [...ticks];
    return ticks.filter(t => Math.abs(t - reference) / top >= gap);
}
