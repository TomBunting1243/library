import { icon } from './icon.ts';
import { button } from './button.ts';

/** Empty and failed states: one line, and the next step when there is one. */
export interface StateOptions {
    kind: 'empty' | 'failed';
    text: string;
    action?: { label: string; onClick: () => void; identity?: string };
    signal: AbortSignal;
}

export function stateLine(parent: HTMLElement, options: StateOptions): HTMLElement {
    const el = parent.createDiv({ cls: ['fd-state', `is-${options.kind}`] });
    if (options.kind === 'failed') el.setAttr('role', 'status');
    icon(el, options.kind === 'failed' ? 'circle-alert' : 'circle-dashed', 'fd-icon fd-icon--s');
    el.createSpan({ text: options.text, cls: 'fd-state__text' });
    if (options.action) {
        const action = options.action;
        button(el, { kind: 'link', label: action.label, chevron: true, identity: action.identity, signal: options.signal, onClick: () => action.onClick() });
    }
    return el;
}

/** A shape at its final size, for a value that has not arrived. */
export function skeleton(parent: HTMLElement, cls: 'line' | 'title' | 'figure' | 'lead' | 'block' = 'line'): HTMLElement {
    return parent.createSpan({ cls: ['fd-skel', `fd-skel--${cls}`] });
}
