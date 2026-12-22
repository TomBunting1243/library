import type {App, TFile} from 'obsidian';
import {claimReturn, leavingView, navigationVisits, returnToView} from './bases-navigation';

type Place = {key: string; interrupted?: boolean; left?: number; top?: number; expanded: boolean};
const visits = navigationVisits<Place>();

/** Capture the clicked item in its own scrollport, not a percentage of the note. */
export function openCollectionItem(app: App, target: TFile, item: HTMLElement, key: string, tab: boolean, expanded = false): void {
    const leaf = app.workspace.getLeaf(tab);
    const strip = item.closest<HTMLElement>('.fp-flow');
    const page = item.closest<HTMLElement>('.markdown-preview-view');
    if (tab || (!strip && !page)) {void leaf.openFile(target); return;}
    // A strip scrolls horizontally inside a separately scrolling Reading view.
    const rect = item.getBoundingClientRect();
    const left = strip ? rect.left - strip.getBoundingClientRect().left : undefined;
    const top = page ? rect.top - page.getBoundingClientRect().top : undefined;
    const saved = leavingView(visits, app, leaf, item, key, target, {key, left, top, expanded});
    void leaf.openFile(target).then(saved);
}

type FindItem = (target: TFile, expanded: boolean) => HTMLElement | undefined;
const strips = new WeakMap<HTMLElement, {key: string; find: FindItem}>();

function alignStrip(strip: HTMLElement, page: HTMLElement | null, item: HTMLElement, place: Place): boolean {
    const rect = item.getBoundingClientRect();
    if (!rect.width || !rect.height || !strip.clientWidth || (page && !page.clientHeight)) return false;
    let stable = true;
    if (place.left !== undefined) {
        const delta = rect.left - strip.getBoundingClientRect().left - place.left;
        const left = Math.max(0, Math.min(strip.scrollWidth - strip.clientWidth, strip.scrollLeft + delta));
        if (Math.abs(left - strip.scrollLeft) >= 0.5) {
            strip.scrollTo({left, behavior: 'instant'});
            stable = false;
        }
    }
    if (page && place.top !== undefined) {
        const delta = rect.top - page.getBoundingClientRect().top - place.top;
        const top = Math.max(0, Math.min(page.scrollHeight - page.clientHeight, page.scrollTop + delta));
        if (Math.abs(top - page.scrollTop) >= 0.5) {
            page.scrollTo({top, behavior: 'instant'});
            stable = false;
        }
    }
    return stable;
}

// Reading view can replace the whole strip when applying its own scroll.
// Only a registered renderer in this same page and section may take over.
function restoreStrip(app: App, root: HTMLElement, key: string, find: FindItem): () => void {
    strips.set(root, {key, find});
    const unregister = () => {strips.delete(root);};
    const leaf = app.workspace?.getMostRecentLeaf?.();
    if (!leaf) return unregister;
    const pending = visits.get(leaf)?.at(-1);
    if (!pending || pending.inset.key !== key || pending.inset.interrupted) return unregister;
    const win = root.ownerDocument.defaultView!;
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    let frame = 0, timer = 0;
    const interrupt = () => {
        pending.inset.interrupted = true;
        cancel();
    };
    const cancel = () => {
        win.cancelAnimationFrame(frame);
        win.clearTimeout(timer);
        for (const type of events) win.removeEventListener(type, interrupt, true);
    };
    const start = () => {
        if (visits.get(leaf)?.at(-1) !== pending || pending.inset.interrupted) {cancel(); return;}
        if (!root.isConnected || !root.getClientRects().length) {
            frame = win.requestAnimationFrame(start);
            return;
        }
        const claim = claimReturn(visits, app, root, key);
        if (!claim) {cancel(); return;}
        const page = root.closest<HTMLElement>('.markdown-preview-view');
        let stableSince: number | undefined;
        const settle = (now: number) => {
            if (!claim.valid() || (page && !page.isConnected)) {cancel(); return;}
            const candidates = page ? page.querySelectorAll<HTMLElement>('.fp-flow') : [root];
            let stable = false;
            for (const strip of candidates) {
                const renderer = strips.get(strip);
                if (renderer?.key !== key || !claim.matches(strip) || !strip.getClientRects().length ||
                    strip.closest('.markdown-preview-view') !== page) continue;
                const item = renderer.find(claim.visit.file, claim.visit.inset.expanded);
                if (!item || !strip.contains(item)) continue;
                stable = alignStrip(strip, page, item, claim.visit.inset);
                break;
            }
            if (!stable) stableSince = undefined;
            else if (stableSince === undefined) stableSince = now;
            else if (now - stableSince >= 180) {cancel(); return;}
            frame = win.requestAnimationFrame(settle);
        };
        frame = win.requestAnimationFrame(settle);
    };
    for (const type of events) win.addEventListener(type, interrupt, {passive: true, capture: true});
    timer = win.setTimeout(interrupt, 500);
    frame = win.requestAnimationFrame(start);
    return () => {unregister(); cancel();};
}

export function restoreCollection(app: App, root: HTMLElement, key: string,
    find: FindItem): () => void {
    if (root.matches('.fp-flow')) return restoreStrip(app, root, key, find);
    const win = root.ownerDocument.defaultView!;
    let stop: (() => void) | undefined;
    // The page header is assembled offscreen, and Reading view can mount a
    // hidden copy beside the visible widget. Only the shown one owns Back.
    const frame = win.requestAnimationFrame(() => {
        if (!root.isConnected || !root.getClientRects().length) return;
        stop = returnToView(visits, app, root, key, (file, {expanded, top}) => {
            if (!root.getClientRects().length) return;
            const item = find(file, expanded);
            if (!item || !root.contains(item)) return;
            const page = item.closest<HTMLElement>('.markdown-preview-view');
            const rect = item.getBoundingClientRect();
            if (page && top !== undefined) page.scrollTop += rect.top - page.getBoundingClientRect().top - top;
        }, true);
    });
    return () => {win.cancelAnimationFrame(frame); stop?.();};
}
