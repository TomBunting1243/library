import {setIcon} from 'obsidian';
import type {FinishSpec} from './finish-sheet';

export function finishArt(art: HTMLElement, image: string | undefined, icon: string, onMissing?: () => void): void {
    const missing = () => {
        art.addClass('is-empty');
        setIcon(art, icon);
        onMissing?.();
    };
    if (!image?.trim()) {missing(); return;}
    const img = art.createEl('img', {attr: {alt: ''}});
    img.addEventListener('error', () => {
        if (img.parentElement !== art || img.getAttribute('src') !== image) return;
        img.remove();
        if (!art.querySelector('img')) missing();
    }, {once: true});
    img.src = image;
}

export function finishIdentity(root: HTMLElement, spec: FinishSpec): HTMLElement {
    const item = root.createDiv({cls: 'library-finish-item' + (spec.wide ? ' is-episode' : '')}), art = item.createDiv({cls: 'library-finish-art'});
    finishArt(art, spec.image, spec.icon ?? 'film');
    const identity = item.createDiv({cls: 'library-finish-identity'});
    const title = identity.createEl('h3', {text: String(spec.title ?? '').replace(/\s*\((?:19|20)\d{2}\)\s*$/u, '')});
    if (spec.year) title.createSpan({cls: 'library-finish-year', text: ' ' + spec.year});
    return identity.createDiv({cls: 'library-finish-meta', text: spec.meta ?? ''});
}
