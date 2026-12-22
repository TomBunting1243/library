import type {BasesViewConfig, QueryController} from 'obsidian';
import {posterColumns} from './bases-model';
import {skeleton} from './kit/state';

export type BasesKind = 'posters' | 'up-next' | 'timeline' | 'chart';

/** Reading view can rebuild a Base as it scrolls into view. Reserve its last measured height until it paints. */
const heights = new Map<string, number>();

export function basesHeightKey(controller: QueryController & {currentFile?: {path?: string} | null},
    config: BasesViewConfig | undefined, kind: BasesKind): string {
    const path = controller.currentFile?.path, name = config?.name;
    return path && name ? path + '|' + name + '|' + kind : '';
}

export function reserveBasesHeight(root: HTMLElement, key: string): void {
    const height = heights.get(key);
    if (!height) return;
    root.addClass('is-reserved');
    root.setCssProps({'--library-reserved': height + 'px'});
}

export function rememberBasesHeight(key: string, height: number): void {
    heights.delete(key);
    heights.set(key, height);
    if (heights.size > 64) heights.delete(heights.keys().next().value!);
}

export function releaseBasesHeight(root: HTMLElement): boolean {
    if (!root.hasClass('is-reserved')) return false;
    root.removeClass('is-reserved');
    root.setCssProps({'--library-reserved': ''});
    return true;
}

/** The initial and indexing states use the same sized shapes in their own host document. */
export function paintBasesSkeleton(root: HTMLElement, scroll: HTMLElement, kind: BasesKind): void {
    const win = root.ownerDocument.defaultView!;
    if (kind === 'posters') root.style.setProperty('--library-columns', String(posterColumns(root.clientWidth || 760)));
    for (let i = 0; i < 6; i++) {
        const card = win.createDiv();
        card.className = 'library-bases-skeleton';
        if (kind === 'posters') {
            card.addClass('library-poster', 'is-loading');
            card.setAttribute('aria-hidden', 'true');
            skeleton(card.createDiv({cls: 'library-poster-cover'}), 'block');
            const text = card.createDiv({cls: 'library-poster-text'});
            skeleton(text.createDiv({cls: 'library-poster-title'}), 'title');
            skeleton(text.createDiv({cls: 'library-poster-meta'}), 'line');
        }
        scroll.append(card);
    }
}
