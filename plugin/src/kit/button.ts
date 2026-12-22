import { icon } from './icon.ts';

/** The four buttons. Nothing else in a Folio view is a button that looks like a button. */
export type ButtonKind = 'primary' | 'secondary' | 'quiet' | 'link';

export interface ButtonOptions {
    label: string;
    kind: ButtonKind;
    icon?: string;
    /** A trailing chevron, for a link or row that opens somewhere else. */
    chevron?: boolean;
    /** Quiet buttons only: span the card, as "Show 20 more" does. */
    block?: boolean;
    disabled?: boolean;
    /** A stable key for focus restore and tests. */
    identity?: string;
    signal: AbortSignal;
    onClick: (event: MouseEvent) => void;
}

export function button(parent: HTMLElement, options: ButtonOptions): HTMLButtonElement {
    const el = parent.createEl('button', { cls: ['fd-btn', `fd-btn--${options.kind}`] });
    el.type = 'button';
    if (options.block) el.addClass('is-block');
    if (options.icon) icon(el, options.icon);
    el.createSpan({ text: options.label, cls: 'fd-btn__label' });
    if (options.chevron) icon(el, 'chevron-right', 'fd-icon fd-btn__chevron');
    if (options.disabled) el.disabled = true;
    if (options.identity) el.dataset.fdControl = options.identity;
    el.addEventListener('click', options.onClick, { signal: options.signal });
    return el;
}

/** A row of actions. On a phone the primary grows to fill the row. */
export function actions(parent: HTMLElement): HTMLElement {
    return parent.createDiv({ cls: 'fd-actions' });
}
