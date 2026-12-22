import { formatNumber } from './format.ts';
import type { Tone } from './card.ts';

/** Count with label: the coloured number and the grey word, as on Library's Movies hub. */
export interface CountItem {
    count: number;
    label: string;
    tone?: Tone;
    /** A count that filters or opens is a button; on a phone each becomes a 44-point ledger row. */
    onClick?: (event: MouseEvent) => void;
    identity?: string;
}

export function counts(parent: HTMLElement, items: readonly CountItem[], signal: AbortSignal): HTMLElement {
    const ledger = parent.createDiv({ cls: 'fd-counts' });
    for (const item of items) {
        const el: HTMLElement = item.onClick ? ledger.createEl('button', { cls: 'fd-count' }) : ledger.createDiv({ cls: 'fd-count' });
        el.addClass(`fd-tone-${item.tone ?? 'other'}`);
        if (item.count === 0) el.addClass('is-zero');
        el.createSpan({ text: formatNumber(item.count), cls: 'fd-count__value' });
        el.createSpan({ text: item.label, cls: 'fd-count__label' });
        if (item.onClick && el.tagName === 'BUTTON') {
            el.setAttr('type', 'button');
            if (item.identity) el.dataset.fdControl = item.identity;
            el.addEventListener('click', item.onClick, { signal });
        }
    }
    return ledger;
}
