import { icon } from './icon.ts';
import { measure } from './stat.ts';
import type { Measure } from './format.ts';
import type { Tone } from './card.ts';

/** A list row: leading tile or date, title and meta, a trailing value, a chevron. Rows run edge to edge in a card. */
export type RowLeading =
    | { kind: 'icon'; icon: string; tone?: Tone }
    | { kind: 'date'; day: string; sub: string };

export interface RowOptions {
    leading?: RowLeading;
    title: string;
    /** The quiet line under the title. A short fact, never a sentence. */
    meta?: string;
    value?: readonly Measure[];
    /** A short word under the value, such as "short" or "at goal". */
    valueNote?: string;
    tone?: Tone;
    loading?: boolean;
    /**
     * An attention row: one grey line with its count, "How did these feel? · 38", as on the Movies hub.
     * Takes no leading part, meta or value. Every row in an attention list is one.
     */
    attention?: boolean;
    identity?: string;
    signal: AbortSignal;
    onClick?: (event: MouseEvent) => void;
}

export function list(parent: HTMLElement): HTMLElement {
    return parent.createDiv({ cls: 'fd-list' });
}

export function row(parent: HTMLElement, options: RowOptions): HTMLElement {
    const el: HTMLElement = options.onClick ? parent.createEl('button', { cls: 'fd-row' }) : parent.createDiv({ cls: 'fd-row' });
    if (options.tone) el.addClass(`fd-tone-${options.tone}`);
    if (options.loading) {
        el.addClass('is-loading');
        el.setAttr('aria-busy', 'true');
        // The loading row takes the final row's shape: the same leading part, two lines, and a value.
        if (options.leading?.kind === 'date') {
            const date = el.createSpan({ cls: 'fd-row__lead fd-date' });
            date.createSpan({ cls: 'fd-skel fd-skel--day' });
            date.createSpan({ cls: 'fd-skel fd-skel--sub' });
        } else if (options.leading?.kind === 'icon') el.createSpan({ cls: 'fd-row__lead fd-skel' });
        else el.addClass('is-bare');
        const body = el.createDiv({ cls: 'fd-row__body' });
        body.createSpan({ cls: 'fd-skel fd-skel--title' });
        body.createSpan({ cls: 'fd-skel fd-skel--line' });
        el.createDiv({ cls: 'fd-row__value' }).createSpan({ cls: 'fd-skel fd-skel--value' });
        el.createSpan({ cls: 'fd-row__spacer' });
        return el;
    }
    const leading = options.attention ? undefined : options.leading;
    if (options.attention) el.addClass('is-attention');
    if (leading?.kind === 'icon') {
        const tile = el.createSpan({ cls: ['fd-row__lead', 'fd-tile', `fd-tone-${leading.tone ?? options.tone ?? 'other'}`] });
        icon(tile, leading.icon);
    } else if (leading?.kind === 'date') {
        const date = el.createSpan({ cls: 'fd-row__lead fd-date' });
        date.createSpan({ text: leading.day, cls: 'fd-date__day' });
        date.createSpan({ text: leading.sub, cls: 'fd-date__sub' });
    } else el.addClass('is-bare');
    const body = el.createDiv({ cls: 'fd-row__body' });
    body.createSpan({ text: options.title, cls: 'fd-row__title' });
    if (options.meta && !options.attention) body.createSpan({ text: options.meta, cls: 'fd-row__meta' });
    if (!options.attention && (options.value?.length || options.valueNote)) {
        const trailing = el.createDiv({ cls: 'fd-row__value' });
        if (options.value?.length) measure(trailing.createDiv(), options.value);
        if (options.valueNote) trailing.createDiv({ text: options.valueNote, cls: 'fd-row__note' });
    }
    if (options.onClick && el.tagName === 'BUTTON') {
        el.setAttr('type', 'button');
        icon(el, 'chevron-right', 'fd-icon fd-row__chevron');
        if (options.identity) el.dataset.fdControl = options.identity;
        el.addEventListener('click', options.onClick, { signal: options.signal });
    }
    return el;
}
