import { icon } from './icon.ts';
import type { Tone } from './card.ts';

/** Chips: a status (tinted by meaning, not a control), or a filter (outlined, opens a menu or toggles). */
export interface ChipOptions {
    label: string;
    icon?: string;
    tone?: Tone;
    /** A filter chip that opens a menu carries a chevron. */
    menu?: boolean;
    selected?: boolean;
    identity?: string;
    signal?: AbortSignal;
    onClick?: (event: MouseEvent) => void;
}

export function chips(parent: HTMLElement): HTMLElement {
    return parent.createDiv({ cls: 'fd-chips' });
}

export function chip(parent: HTMLElement, options: ChipOptions): HTMLElement {
    const interactive = !!options.onClick;
    const el: HTMLElement = interactive ? parent.createEl('button', { cls: 'fd-chip is-filter' }) : parent.createSpan({ cls: 'fd-chip is-status' });
    if (options.tone) el.addClass(`fd-tone-${options.tone}`, 'is-toned');
    if (options.icon) icon(el, options.icon, 'fd-icon fd-icon--s');
    el.createSpan({ text: options.label });
    if (options.menu) icon(el, 'chevron-down', 'fd-icon fd-icon--s fd-chip__chevron');
    if (interactive && el.tagName === 'BUTTON') {
        el.setAttr('type', 'button');
        el.setAttr('aria-pressed', options.selected ? 'true' : 'false');
        el.toggleClass('is-on', !!options.selected);
        if (options.identity) el.dataset.fdControl = options.identity;
        if (options.onClick) el.addEventListener('click', options.onClick, options.signal ? { signal: options.signal } : undefined);
    }
    return el;
}
