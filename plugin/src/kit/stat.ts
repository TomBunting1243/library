import { icon } from './icon.ts';
import type { Measure } from './format.ts';
import type { Tone } from './card.ts';

/** A stat tile: label, figure and unit, and a note. The figure never truncates; the unit may wrap under it. */
export interface StatOptions {
    label: string;
    icon?: string;
    /** One or more figure–unit pairs: [{value: '4', unit: 'h'}, {value: '48', unit: 'min'}]. */
    value?: readonly Measure[];
    note?: string;
    /** A change against a comparison, drawn with a trend arrow. */
    delta?: { text: string; direction: 'up' | 'down' | 'flat'; good?: boolean };
    /** Colours the figure: green for a goal met, or the workout family. */
    tone?: Tone;
    /** No value yet: the tile keeps its final size and shows shapes, never the word Loading. */
    loading?: boolean;
    /** A designed empty value, such as "None yet". Drawn quiet, never as a figure. */
    empty?: string;
}

export function stat(parent: HTMLElement, options: StatOptions): HTMLElement {
    const el = parent.createDiv({ cls: 'fd-stat' });
    if (options.tone) el.addClass(`fd-tone-${options.tone}`, 'is-toned');
    const label = el.createDiv({ cls: 'fd-stat__label' });
    if (options.icon) icon(label, options.icon, 'fd-icon fd-icon--s');
    label.createSpan({ text: options.label });
    if (options.loading) {
        el.addClass('is-loading');
        el.setAttr('aria-busy', 'true');
        el.createDiv({ cls: 'fd-stat__value' }).createSpan({ cls: 'fd-skel fd-skel--figure' });
        el.createDiv({ cls: 'fd-stat__note' }).createSpan({ cls: 'fd-skel fd-skel--line' });
        return el;
    }
    const value = el.createDiv({ cls: 'fd-stat__value' });
    if (options.empty || !options.value?.length) value.createSpan({ text: options.empty ?? 'None yet', cls: 'fd-stat__empty' });
    else measure(value, options.value);
    if (options.delta) {
        const delta = el.createDiv({ cls: ['fd-stat__delta', options.delta.good === undefined ? 'is-plain' : options.delta.good ? 'is-good' : 'is-warn'] });
        icon(delta, options.delta.direction === 'up' ? 'trending-up' : options.delta.direction === 'down' ? 'trending-down' : 'minus', 'fd-icon fd-icon--s');
        delta.createSpan({ text: options.delta.text });
    }
    if (options.note) el.createDiv({ text: options.note, cls: 'fd-stat__note' });
    return el;
}

/** Writes figure–unit pairs so the figure is strong and the unit quiet. */
export function measure(parent: HTMLElement, parts: readonly Measure[]): void {
    for (const part of parts) {
        const group = parent.createSpan({ cls: 'fd-measure' });
        group.createSpan({ text: part.value, cls: 'fd-measure__value' });
        if (part.unit) group.createSpan({ text: part.unit, cls: 'fd-measure__unit' });
    }
}

/** Tiles in a grid with hairlines between them, edge to edge inside a card. Two across on a phone. */
export function statGrid(parent: HTMLElement, columns: 2 | 3 | 4 = 4): HTMLElement {
    const el = parent.createDiv({ cls: ['fd-stats', `is-${columns}`] });
    return el;
}

/** The big figure at the top of a lead card: "42 min at 170+ bpm". */
export function leadFigure(parent: HTMLElement, options: { label: string; value: readonly Measure[]; caption?: string | readonly string[]; loading?: boolean }): HTMLElement {
    const el = parent.createDiv({ cls: 'fd-lead' });
    el.createDiv({ text: options.label, cls: 'fd-lead__label' });
    const figure = el.createDiv({ cls: 'fd-lead__figure' });
    if (options.loading) figure.createSpan({ cls: 'fd-skel fd-skel--lead' });
    else measure(figure, options.value);
    if (options.caption) caption(el.createDiv({ cls: 'fd-lead__caption' }), options.caption);
    return el;
}

/**
 * A line of short facts joined by " · ". Each fact stays whole, so a narrow screen breaks the line between
 * facts, never inside one ("Wed, Nov" / "11").
 */
export function caption(parent: HTMLElement, facts: string | readonly string[]): HTMLElement {
    const parts = typeof facts === 'string' ? facts.split(' · ') : facts;
    parts.forEach((fact, i) => {
        if (i) parent.createSpan({ text: ' · ', cls: 'fd-caption__sep' });
        parent.createSpan({ text: fact, cls: 'fd-caption__fact' });
    });
    return parent;
}
