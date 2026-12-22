import {App, Component, MarkdownRenderChild, TFile, normalizePath} from 'obsidian';
import type {NativeView} from './built-in-views';
import {renderLibraryUnavailable} from './unavailable-state';
import {isRetiredPlexView, isRetiredTrackingView, renderLiteralFence} from './tracking-fence';
import {isTrackingNote} from './tracking-write-retired';

/** Hosts exact built-in views, with a separate lifecycle for each render. */
export class ViewRunner {
    private generation = 0;
    constructor(private app: App, private ready?: () => Promise<boolean>, private native?: NativeView) {}
    clear() { this.generation++; }
    get size() { return 0; }
    async run(container: HTMLElement, file: TFile, viewPath: string, input: unknown, component: Component): Promise<void | false> {
        const path = normalizePath(viewPath.startsWith('Resources/') ? viewPath : `Resources/Views/${viewPath}`);
        const filename = path.endsWith('.js') ? path : `${path}/view.js`;
        // The fence processor preserves literal source. Direct callers have only the parsed request.
        if (isRetiredPlexView(viewPath) || isRetiredPlexView(filename)) throw new Error('Library: Plex views are unavailable');
        if (isRetiredTrackingView(viewPath.trim()) || isRetiredTrackingView(filename) || isTrackingNote(this.app, file)) {
            throw new Error('Library: tracking view unavailable');
        }
        const focused=container.contains(container.ownerDocument.activeElement),doc=container.ownerDocument;
        const generation = this.generation;
        let unloaded=false;component.register(()=>{unloaded=true;});
        if(this.ready){const ready=await this.ready();if(unloaded || generation !== this.generation)return;if(!ready){renderLibraryUnavailable(container,focused&&(doc.activeElement===doc.body||container.contains(doc.activeElement)));return;}}
        if (isTrackingNote(this.app, file)) throw new Error('Library: tracking view unavailable');
        const native = this.native?.(container, file, viewPath, component, input);
        const handled = typeof native === 'object' ? await native : native;
        if (handled || unloaded) return;
        if (isTrackingNote(this.app, file)) throw new Error('Library: tracking view unavailable');
        // Only native renderers own blocks. The host preserves the original source otherwise.
        return false;
    }
}

export interface BlockPolicy {
    ready(): Promise<boolean>;
    enabled(): boolean;
    source: string;
    fallback?: (root: HTMLElement) => void;
    tracking?: () => boolean;
}



export class BlockHeights {
    private map = new Map<string, number>();
    private loaded = false;
    constructor(private readonly store?: {load(): unknown; save(value: Record<string, number>): void}, private readonly limit = 400) {}
    private load(): void {
        if (this.loaded) return; this.loaded = true;
        try {const raw = this.store?.load(); if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'number' && v > 0) this.map.set(k, v);} catch {/* none */}
    }
    get(key: string): number | undefined {this.load(); return this.map.get(key);}
    set(key: string, height: number): void {
        this.load();
        if (!(height > 0) || this.map.get(key) === Math.round(height)) return;
        this.map.delete(key); this.map.set(key, Math.round(height));
        while (this.map.size > this.limit) this.map.delete(this.map.keys().next().value!);
        try {this.store?.save(Object.fromEntries(this.map));} catch {/* best effort */}
    }
}






export function holdHeight(el: HTMLElement, key: string, heights: BlockHeights | undefined, scope: {register(cb: () => void): void}, waitForDraw = false): () => void {
    const win = el.ownerDocument.defaultView;
    if (!heights || !win || typeof win.ResizeObserver !== 'function') return () => {};
    const reserved = heights.get(key);
    if (reserved) {el.setCssProps({'--library-reserved-height': `${reserved}px`}); el.addClass('library-reserved');}
    let settled = false, frame = 0, timer: number | undefined;
    const measure = () => {
        const box = el.getBoundingClientRect();
        let h = box.height;
        if (waitForDraw) {
            // A widget's bottom margin can collapse outside its Markdown section. min-height contains that margin
            // while waiting, so reserve the same full footprint that returns when the reservation is released.
            const last = [...el.children].reverse().find(child => child.getBoundingClientRect().height > 0);
            if (last?.classList.contains('library-ui')) h += Math.max(0, last.getBoundingClientRect().bottom + (parseFloat(win.getComputedStyle(last).marginBottom) || 0) - box.bottom);
        }
        if (h > 0 && el.isConnected) heights.set(key, h);
    };
    const settle = () => {if (settled) return; settled = true; if (waitForDraw) timer = win.setTimeout(() => {measure(); observer.disconnect();}, 4000); frame = win.requestAnimationFrame(() => {el.removeClass('library-reserved'); measure();});};
    // Content inside the reservation means the widget has drawn (the reservation alone is an empty box).
    const filled = () => Array.from(el.children).some(child => child.getBoundingClientRect().height > 0);
    const observer = new win.ResizeObserver(() => {if (!settled) {if (!waitForDraw && filled()) settle();} else if (!el.hasClass('library-reserved')) measure();});
    observer.observe(el);
    timer = waitForDraw ? undefined : win.setTimeout(() => {if (!settled) {settled = true; el.removeClass('library-reserved');} measure(); observer.disconnect();}, 4000);
    scope.register(() => {observer.disconnect(); if (timer !== undefined) win.clearTimeout(timer); win.cancelAnimationFrame(frame); el.removeClass('library-reserved');});
    return settle;
}
export const blockHeightKey = (path: string, view: string, input: unknown): string => {let s = ''; try {s = JSON.stringify(input) ?? '';} catch {s = '';} return `${path}::${view}::${s}`;};

/** A new child scope per paint cancels old listeners and detached async work. */
export class ViewHost extends MarkdownRenderChild {
    private paintScope?: Component;
    private revision = 0;
    private timer?: number;
    constructor(el: HTMLElement, private runner: ViewRunner, private file: TFile, private viewPath: string, private input: unknown, private onTiming?: (ms: number) => void, private block?: BlockPolicy, private heights?: BlockHeights) { super(el); }
    onload() { void this.paint(); this.register(() => { this.revision++; this.paintScope?.unload(); if (this.timer) this.containerEl.ownerDocument.defaultView?.clearTimeout(this.timer); }); }
    schedule() { if (this.timer) this.containerEl.ownerDocument.defaultView?.clearTimeout(this.timer); this.timer = this.containerEl.ownerDocument.defaultView?.setTimeout(() => { void this.paint(); }, 300); }
    /** Hold the last height until the block fills it (or a few seconds pass), and remember the new one. */
    private reserveHeight(root: HTMLElement, scope: Component): () => void {
        const heights = this.heights, win = this.containerEl.ownerDocument.defaultView;
        if (!heights || !win || typeof win.ResizeObserver !== 'function') return () => {};
        const key = blockHeightKey(this.file.path, this.viewPath, this.input), reserved = heights.get(key);
        if (reserved) {this.containerEl.setCssProps({'--library-reserved-height': `${reserved}px`}); this.containerEl.addClass('library-reserved');}
        const release = () => {this.containerEl.removeClass('library-reserved');};


        let finished = false;
        const observer = new win.ResizeObserver(() => {const h = root.getBoundingClientRect().height; if (h > 0) {heights.set(key, h); if (!reserved || h >= reserved || finished) release();}});
        observer.observe(root);
        const timer = win.setTimeout(() => {release(); observer.disconnect();}, 4000);
        scope.register(() => {observer.disconnect(); win.clearTimeout(timer); release();});


        return () => win.requestAnimationFrame(() => {finished = true; const h = root.getBoundingClientRect().height; if (h > 0) {release(); heights.set(key, h);}});
    }
    async paint(input = this.input) {
        this.input = input;
        const revision = ++this.revision;
        this.paintScope?.unload();
        const focused=this.containerEl.contains(this.containerEl.ownerDocument.activeElement);
        this.containerEl.empty();
        this.containerEl.setAttribute('aria-busy','true');
        const root = this.containerEl.createDiv();
        const scope = this.paintScope = new Component();
        const drawn = this.reserveHeight(root, scope);
        let cancelled = false;
        scope.register(() => { cancelled = true; });
        scope.load();
        const current = () => !cancelled && revision === this.revision;
        const showLiteral = (): boolean => {
            if (!this.block?.tracking?.()) return false;
            scope.unload();
            renderLiteralFence(root, this.block.source);
            this.containerEl.setAttribute('aria-busy', 'false');
            return true;
        };
        const start = performance.now();
        try {
            if (this.block) {
                const ready = await this.block.ready();
                if (!current() || showLiteral()) return;
                if (!ready) {const doc=this.containerEl.ownerDocument;renderLibraryUnavailable(root,focused&&(doc.activeElement===doc.body||this.containerEl.contains(doc.activeElement)));this.containerEl.removeClass('library-reserved');this.containerEl.setCssProps({'--library-reserved-height':''});this.containerEl.setAttribute('aria-busy','false');return;}
                // Saved settings are available only after readiness; don't use
                // the startup defaults to decide whether this block can render.
                if (!this.block.enabled()) { root.createEl('pre').createEl('code', {text: this.block.source});this.containerEl.setAttribute('aria-busy','false'); return; }
                if (this.block.fallback) { this.block.fallback(root);this.containerEl.setAttribute('aria-busy','false'); return; }
            }
            const known = await this.runner.run(root, this.file, this.viewPath, input, scope);
            if (known === false && current() && this.block) renderLiteralFence(root, this.block.source);
            if (current() && !showLiteral()) {this.containerEl.setAttribute('aria-busy','false');const doc=this.containerEl.ownerDocument;if(focused&&(doc.activeElement===doc.body||this.containerEl.contains(doc.activeElement)))root.querySelector<HTMLElement>('.library-unavailable')?.focus({preventScroll:true});drawn();}
        }
        catch { if (current() && showLiteral()) return; const active = current(); scope.unload(); if (active) {this.containerEl.setAttribute('aria-busy','false');root.empty(); root.createEl('p', {text: `Library couldn’t show ${this.viewPath.replace(/^Resources\/Views\//u, '')}`}); console.error('Library: view failed', {view: this.viewPath, phase: 'render'}); } }
        if (current()) this.onTiming?.(performance.now() - start);
    }
}

export async function runView(app: App, container: HTMLElement, file: TFile, viewPath: string, input: unknown, component: Component) {
    return new ViewRunner(app).run(container, file, viewPath, input, component);
}
