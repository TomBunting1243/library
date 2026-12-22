import {afterMotion} from './motion-runtime';
import {libraryMotionReduced} from './motion-preference';




import {Menu, Notice} from 'obsidian';
import type {HiddenStore} from './hidden-store';
import type {SourceRow} from './dossier-view';
import {undoNotice} from './production-edits';
import {longPress} from './tv-page-widgets';

const KEY = 'src:';
let store: HiddenStore | null = null;
const revealed = new Set<string>();
const sections = new Map<string, Set<WeakRef<HTMLElement>>>();
const listeners = new Set<(path: string) => void>();

/** main.ts hands over the store once; until then (and in tests without it) sources draw as they always did. */
export function useSourceHiding(next: HiddenStore | null): () => void {
    store = next;
    const off = next?.subscribe(() => {for (const path of sections.keys()) sync(path);});
    return () => {off?.(); if (store === next) store = null; revealed.clear(); sections.clear();};
}
export const sourceKey = (url: string): string => KEY + url;
export const isRevealed = (path: string): boolean => revealed.has(path);
/** The research row listens, so its count and menu follow a hide made further down the page. */
export function onSourcesChanged(listener: (path: string) => void): () => void {listeners.add(listener); return () => {listeners.delete(listener);};}

/** The source URLs a note's dossier lists (heading entries, picks and list items), read from its Markdown. */
export function sourceUrls(text: string): string[] {
    const urls = new Set<string>();
    for (const match of text.matchAll(/^(?:#{3,6}\s+(?:★\s*)?|>\s*\[!pick\][+-]?\s*(?:★\s*)?|\s*[-*]\s+\*\*)\[[^\]]+\]\((https?:\/\/[^)\s]+)\)/gmu)) urls.add(match[1]);
    return [...urls];
}
/** How many of the dossier's sources are hidden on this note (only ones the dossier still lists, so the count is honest). */
export function hiddenCount(path: string, text: string): number {
    const keys = store?.keys(path);
    return keys?.size ? sourceUrls(text).filter(url => keys.has(sourceKey(url))).length : 0;
}
export function setRevealed(path: string, on: boolean): void {
    if (on) revealed.add(path); else revealed.delete(path);
    sync(path);
}

/** Puts each drawn source of the note in its state: hidden (folded away), shown dimmed while revealed, or as normal. */
function sync(path: string): void {
    const set = sections.get(path), keys = store?.keys(path) ?? new Set<string>();
    if (set) for (const ref of [...set]) {
        const el = ref.deref();
        if (!el?.isConnected) {set.delete(ref); continue;}
        const off = keys.has(sourceKey(el.dataset.librarySource ?? ''));
        el.toggleClass('library-section-hidden', off && !revealed.has(path));
        el.toggleClass('is-source-hidden', off && revealed.has(path));
    }
    for (const listener of [...listeners]) {try {listener(path);} catch {/* one row failing doesn't stop the others */}}
}

/** Gives one drawn source (its section and its row) the hide menu: right-click on a desk, a long press on the phone. */
export function hideableSource(section: HTMLElement, rowEl: HTMLElement, row: SourceRow, path: string): void {
    if (!store || !row.url || section.dataset.librarySource) return;
    section.dataset.librarySource = row.url;
    let set = sections.get(path);
    if (!set) sections.set(path, set = new Set());
    set.add(new WeakRef(section));
    const keys = store.keys(path), off = keys.has(sourceKey(row.url));
    if (off) section.addClass(revealed.has(path) ? 'is-source-hidden' : 'library-section-hidden');
    const open = (url: string) => {section.ownerDocument.defaultView?.open(url, '_blank', 'noopener');};
    const menuAt = (at: {x: number; y: number}) => {
        const current = store;
        if (!current) return;
        const hidden = current.keys(path).has(sourceKey(row.url)), menu = new Menu();
        menu.addItem(item => item.setTitle(hidden ? 'Show this source' : 'Hide this source').setIcon(hidden ? 'eye' : 'eye-off').onClick(() => {void toggle(current, !hidden);}));
        menu.addSeparator();
        menu.addItem(item => item.setTitle('Open').setIcon('external-link').onClick(() => open(row.url)));
        if (row.archive) {const archive = row.archive; menu.addItem(item => item.setTitle('Open archived copy').setIcon('archive').onClick(() => open(archive)));}
        menu.showAtPosition(at, section.ownerDocument);
    };
    const toggle = async (current: HiddenStore, hide: boolean) => {
        // The source fades out (opacity only), then folds away; Reduce Motion skips the fade.
        const win = section.ownerDocument.defaultView;
        if (hide && !revealed.has(path) && win && !libraryMotionReduced(section)) {
            section.addClass('is-source-leaving');
            await new Promise<void>(resolve => {afterMotion(section, 140, resolve);});
        }
        try {
            const undo = await current.set(path, sourceKey(row.url), hide);
            undoNotice(`${hide ? 'Source hidden' : 'Source shown'} · ${row.outlet}`, undo);
        } catch {new Notice(hide ? 'Couldn’t hide that source · try again' : 'Couldn’t show that source · try again');}
        finally {section.removeClass('is-source-leaving'); sync(path);}
    };
    // The outlet and archive links keep Obsidian's own link menu.
    rowEl.addEventListener('contextmenu', evt => {const target = evt.targetNode; if (target?.instanceOf(Element) && target.closest('a')) return; evt.preventDefault(); evt.stopPropagation(); menuAt({x: evt.clientX, y: evt.clientY});});
    longPress(rowEl, menuAt);
}
