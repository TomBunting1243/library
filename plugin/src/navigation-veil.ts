





import type {MarkdownView, TFile} from 'obsidian';

export const VEIL = 'library-navigating';
const MAX_MS = 800, STILL_FRAMES = 3, MEASURED = 40;
const PARTS = ':is(.markdown-preview-sizer, .cm-sizer, .mod-header) > *';

export interface VeilDeps {
    /** Whether a swap between these two notes is veiled (Library notes only). */
    applies(from: string, to: string): boolean;
    /** Called once the page has held still; true when it changed something, so the veil waits for it to hold again. */
    settle?(root: HTMLElement): boolean;
}

export class NavigationVeil {
    private shown = new WeakMap<MarkdownView, string>();
    private active = new Map<HTMLElement, () => void>();
    constructor(private deps: VeilDeps) {}

    /** As `file` loads into `view`: veils the page if the view was showing another note. */
    loading(view: MarkdownView, file: TFile, allowed = true): void {
        const from = this.shown.get(view);
        this.shown.set(view, file.path);
        const root = view.containerEl;
        if (!allowed) {this.active.get(root)?.(); return;}
        if (!from || from === file.path) return;
        this.active.get(root)?.();
        if (!root.isConnected || !this.deps.applies(from, file.path)) return;
        const win = root.win, t0 = win.performance.now();
        let last = '', still = 0, stopped = false;
        const stop = (): void => {stopped = true; if (this.active.get(root) === stop) {this.active.delete(root); root.removeClass(VEIL);}};
        this.active.set(root, stop);
        root.addClass(VEIL);
        const tick = (): void => {
            if (stopped) return;
            if (!root.isConnected || win.performance.now() - t0 >= MAX_MS) {stop(); return;}
            const now = signature(root);
            still = now === last ? still + 1 : 0; last = now;
            if (still >= STILL_FRAMES) {
                if (this.deps.settle?.(root)) still = 0;
                else {stop(); return;}
            }
            win.requestAnimationFrame(tick);
        };
        win.requestAnimationFrame(tick);
    }

    /** Shows every veiled page (Library unloading). */
    clear(): void {for (const stop of [...this.active.values()]) stop();}
}

function signature(root: HTMLElement): string {
    const parts = root.querySelectorAll<HTMLElement>(PARTS);
    let out = '';
    for (let i = 0; i < parts.length && i < MEASURED; i++) {
        const b = parts[i].getBoundingClientRect();
        out += `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)},${Math.round(b.height)}|`;
    }
    return out;
}
