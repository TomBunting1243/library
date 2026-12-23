import { icon } from './icon.ts';

/** A text field for filtering. 16 px on a phone so iOS never zooms, 44 points tall. */
export interface FieldOptions {
    placeholder: string;
    /** Read by screen readers; the placeholder is a hint, not a label. */
    name: string;
    value?: string;
    icon?: string;
    identity?: string;
    signal: AbortSignal;
    onInput: (value: string) => void;
}

export function field(parent: HTMLElement, options: FieldOptions): HTMLInputElement {
    const wrap = parent.createDiv({ cls: 'fd-field' });
    if (options.icon) icon(wrap, options.icon, 'fd-icon fd-icon--s fd-field__icon');
    else wrap.addClass('is-bare');
    const input = wrap.createEl('input', { cls: 'fd-field__input', type: 'search', placeholder: options.placeholder, value: options.value ?? '' });
    input.setAttr('aria-label', options.name);
    if (options.name === options.placeholder) input.style.setProperty('--no-tooltip', 'true');
    if (options.identity) input.dataset.fdControl = options.identity;
    input.addEventListener('input', () => options.onInput(input.value), { signal: options.signal });
    return input;
}
