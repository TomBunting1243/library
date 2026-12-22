


import type {App} from 'obsidian';

export const CARD_HOVER_SOURCE = 'jack-library-cards';
export const CARD_HOVER_INFO = {display: 'Library cards', defaultMod: true};

/** Hovering `el` asks Page preview for `path`'s preview; Page preview applies the source's modifier setting. */
export function cardPreview(app: App, el: HTMLElement, path: string, sourcePath = ''): void {
    el.addEventListener('mouseover', event => app.workspace.trigger('hover-link', {event, source: CARD_HOVER_SOURCE, hoverParent: el, targetEl: el, linktext: path, sourcePath}));
}
