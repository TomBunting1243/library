import type {App, TFile, WorkspaceLeaf} from 'obsidian';
import {adjacentNavigation} from './host-seams';

interface Place<T> {
    source: TFile;
    sourcePath: string;
    file: TFile;
    path: string;
    key: string;
    inset: T;
    history: object;
    depth: number;
    below?: object;
    entry: object;
}

// These are per-visit coordinates, never a last position by path. A new tab,
// command open, or host lacking a recognizable transition uses native behavior.
export function navigationVisits<T>() { return new WeakMap<WorkspaceLeaf, Place<T>[]>(); }
const visits = navigationVisits<number>();

const readingPage = (root: HTMLElement) => root.closest<HTMLElement>('.markdown-preview-view');

function signature(root: HTMLElement, key: string): string {
    return JSON.stringify([key, Boolean(readingPage(root)), root.closest('.internal-embed')?.getAttribute('src')]);
}

/** Return an acknowledgement for the existing openFile operation. Record a
 * point only if that operation pushed this exact source on the original tab. */
export function leavingBase(app: App, leaf: WorkspaceLeaf, root: HTMLElement,
    key: string, file: TFile, inset: number): (() => void) | undefined {
    return leavingView(visits, app, leaf, root, key, file, inset);
}

export function leavingView<T>(visits: WeakMap<WorkspaceLeaf, Place<T>[]>, app: App, leaf: WorkspaceLeaf,
    root: HTMLElement, key: string, file: TFile, inset: T): (() => void) | undefined {
    const before = adjacentNavigation(leaf);
    if (!before || !root.isConnected || !leaf.view.containerEl.contains(root) || (typeof inset === 'number' && !Number.isFinite(inset))) return;
    const source = app.workspace.getActiveFile();
    if (!source || source === file || app.workspace.getMostRecentLeaf() !== leaf) return;
    const sourcePath = source.path, path = file.path, id = signature(root, key);
    return () => {
        const after = adjacentNavigation(leaf);
        if (!after || after.history !== before.history || after.next || !after.top || after.top === before.top ||
            after.previousFile !== sourcePath || after.below !== before.top || app.workspace.getActiveFile() !== file) return;
        const earlier = visits.get(leaf)?.filter(v => v.depth < after.depth) ?? [];
        earlier.push({source, sourcePath, file, path, key: id, inset, history: after.history,
            depth: after.depth, below: after.below, entry: after.top});
        visits.set(leaf, earlier.slice(-16));
    };
}

export function returnToBase(app: App, root: HTMLElement, key: string,
    restore: (file: TFile, inset: number) => void): (() => void) | undefined {
    return returnToView(visits, app, root, key, restore, true);
}

// Claim once. A settling widget can outlive its original DOM node, but
// never the exact adjacent history transition or either file identity.
export function claimReturn<T>(visits: WeakMap<WorkspaceLeaf, Place<T>[]>, app: App, root: HTMLElement, key: string) {
    const leaf = app.workspace.getMostRecentLeaf?.();
    const places = leaf && visits.get(leaf);
    if (!leaf || !places?.length || !root.isConnected || !leaf.view.containerEl.contains(root)) return;
    const visit = places.at(-1)!;
    const here = adjacentNavigation(leaf);
    if (!here || here.history !== visit.history || here.top === visit.entry || here.depth + 1 !== visit.depth ||
        app.workspace.getActiveFile() !== visit.source || signature(root, key) !== visit.key) return;
    places.pop();
    const current = () => app.workspace.getMostRecentLeaf() === leaf && app.workspace.getActiveFile() === visit.source
        && app.vault.getFileByPath(visit.sourcePath) === visit.source && visit.source.path === visit.sourcePath
        && app.vault.getFileByPath(visit.path) === visit.file && visit.file.path === visit.path;
    if (here.top !== visit.below || here.nextFile !== visit.path || !here.next || !current()) return;

    const valid = () => {
        const nav = adjacentNavigation(leaf);
        return !!nav && nav.next === here.next && nav.history === visit.history && nav.top === visit.below
            && nav.depth === here.depth && nav.nextFile === visit.path && current();
    };
    const matches = (node: HTMLElement) => node.isConnected && leaf.view.containerEl.contains(node)
        && signature(node, key) === visit.key;
    return {visit, valid, matches};
}

export function returnToView<T>(visits: WeakMap<WorkspaceLeaf, Place<T>[]>, app: App, root: HTMLElement, key: string,
    restore: (file: TFile, inset: T) => void, settlePage = false): (() => void) | undefined {
    const claim = claimReturn(visits, app, root, key);
    if (!claim) return;
    const {visit} = claim;
    // Wait through the host's initial layout and ephemeral scroll. Relinquish
    // the position on the first gesture, even before the new rows have painted.
    const win = root.ownerDocument.defaultView!;
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    let frame = 0;
    const cancel = () => {
        win.cancelAnimationFrame(frame);
        for (const type of events) win.removeEventListener(type, cancel, true);
    };
    for (const type of events) win.addEventListener(type, cancel, {passive: true, capture: true});
    const page = readingPage(root);
    const valid = () => claim.valid() && claim.matches(root) && readingPage(root) === page;
    const afterLayout = (run: () => void) => {
        frame = win.requestAnimationFrame(() => { frame = win.requestAnimationFrame(run); });
    };
    afterLayout(() => {
        if (!valid()) { cancel(); return; }
        restore(visit.file, visit.inset);
        if (!settlePage || !page) { cancel(); return; }
        // Reading view can recycle the entire embed in response to that first
        // scroll, briefly collapsing the page. Allow one settling pass only.
        const applied = page.scrollTop;
        afterLayout(() => {
            cancel();
            if (page.scrollTop !== applied && valid()) restore(visit.file, visit.inset);
        });
    });
    return cancel;
}
