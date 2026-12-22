import { setIcon } from 'obsidian';

/** Draws a Lucide icon through Obsidian's own setIcon. The span is decorative; the control next to it carries the words. */
export function icon(parent: HTMLElement, name: string, cls = 'fd-icon'): HTMLElement {
    const span = parent.createSpan({ cls });
    span.setAttr('aria-hidden', 'true');
    setIcon(span, name);
    return span;
}
