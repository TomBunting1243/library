import {unchangedPlaylistHeader} from './playlist-header-lifetime';
import {motionClass} from './motion-runtime';


import {Component, MarkdownView, Platform, type App, type TFile, type WorkspaceLeaf} from 'obsidian';
import {CM_CONTENT_CONTAINER, CM_LIVE_SIZER, CM_SIZER} from './host-seams';
import {syncPresentationClasses} from './early-cssclasses';
import {sourceMode} from './plain-markdown';
import {applyFinishDate} from './finish-date-state';
import type {BlockHeights} from './view-shim';
import {LIBRARY_RUN} from './library-run';
import {hasTrackingSource, isTrackingNote} from './tracking-write-retired';

interface HeaderSources extends Set<string> {
    /** A previously guide-only episode can acquire a note while the page is open. */
    joins?: (file: TFile) => boolean;
}
const affects = (sources: HeaderSources, file: TFile) => sources.has(file.path) || sources.joins?.(file);

export interface AutoHeaderDeps {
    app: App;
    /** True for notes that should get a header (preview Media Pages with a media Type). */
    eligible(file: TFile): boolean;
    plainMarkdown?(file: TFile): boolean;
    /** Record the paths used by this draw, without another model read. */
    mount(root: HTMLElement, file: TFile, scope: Component, sources: HeaderSources): Promise<void>;
    /** Keep a temporary copy in sync while its interactive replacement is built. */
    bindAppearance?(root: HTMLElement): (() => void) | undefined;
    /** False until the runtime is verified. Before that, eligible notes get a skeleton at the header's size, so nothing shifts at launch. */
    ready(): boolean;
    /** A successful adopted surface may replace generated host decoration, scoped to this main view only. */
    adoptedClass?(file: TFile): string | undefined;
    /** Eligibility that needs no runtime (path and a Type property). */
    likely(file: TFile): boolean;

    heights?: BlockHeights;
}
const HOST = 'library-auto-header';
/** On a view that shows a Library header (title and properties yield to it). */
export const HAS = 'library-has-header';
const heightKey = (file: TFile): string => `${file.path}::header`;
const BLOCK = /```library\s*\n\s*view\s+(?:Resources\/Views\/)?media-header\b/u;

type HeaderHost = {
    path: string; scope: Component; view: MarkdownView;
    releaseShown?: () => void;
    sources?: HeaderSources;
    dirty?: boolean;
    pending?: {root: HTMLElement; scope: Component; changed?: Set<TFile>};
};

export class AutoHeader extends Component {
    private hosts = new Map<HTMLElement, HeaderHost>();
    private adoptions = new Map<MarkdownView, {root: HTMLElement; path: string; cls: string}>();
    private hasBlock = new Map<string, {mtime: number; block: boolean}>();
    private queued = false;
    private disposed = false;
    private refreshing = false;
    private refreshAgain = false;
    private watched = new WeakSet<HTMLElement>();
    private homeObservers = new Map<HTMLElement, MutationObserver>();
    private sizerObservers = new Map<HTMLElement, MutationObserver>();
    private nativeViews = new WeakSet<MarkdownView>();
    private sourceObservers = new Map<HTMLElement, MutationObserver>();
    /** Each container's header host, so a header Reading view virtualised away is put back rather than rebuilt. */
    private homes = new WeakMap<HTMLElement, HTMLElement>();

    private modSizers = new WeakSet<HTMLElement>();
    /** Built headers whose .mod-header Reading view has scrolled away, by the sizer that will rebuild it: kept, not dropped. */
    private parked = new Map<HTMLElement, HTMLElement>();
    private retries = 0;
    /** The last header shown for a note, so a container rebuilt by Obsidian (Reading view re-render) shows it instantly, then morphs. */
    private last = new Map<string, {node: HTMLElement; states: Map<string, string>; at: number}>();
    private pruning = 0;

    private holding = new Map<HTMLElement, () => void>();
    constructor(private deps: AutoHeaderDeps) {super();}

    willDraw(file: TFile): boolean {return !this.deps.plainMarkdown?.(file) && !isTrackingNote(this.deps.app, file) && (this.deps.ready() ? this.deps.eligible(file) : this.deps.likely(file));}
    /** Release even detached/parked hosts. Obsidian may reattach a retained
     * mod-header long after the user changes the presentation. */
    updatePresentation(view: MarkdownView, file: TFile): boolean {
        const root = view.containerEl, plain = !!this.deps.plainMarkdown?.(file);
        if (plain !== root.hasAttribute('data-library-plain')) root.toggleAttribute('data-library-plain', plain);
        const native = plain || sourceMode(view);
        if (native !== this.nativeViews.has(view)) {
            if (native) this.nativeViews.add(view);
            else this.nativeViews.delete(view);
            syncPresentationClasses(this.deps.app, view, file, native);
        }
        if (!native) return false;
        this.releaseView(view, file);
        return true;
    }
    private releaseView(view: MarkdownView, file: TFile): void {
        const root = view.containerEl;
        this.clearAdoption(view);
        if (root.hasClass(HAS)) root.removeClass(HAS);
        for (const mode of root.querySelectorAll<HTMLElement>('.markdown-reading-view, .markdown-source-view')) {
            if (mode.hasClass(HAS)) mode.removeClass(HAS);
        }
        for (const [host, entry] of this.hosts) if (entry.view === view) this.drop(host);
        for (const orphan of root.querySelectorAll<HTMLElement>(`.${HOST}`)) orphan.remove();
        this.last.delete(file.path);
        for (const pending of root.querySelectorAll<HTMLElement>('.library-awaiting-header')) pending.removeClass('library-awaiting-header');
        for (const title of root.querySelectorAll<HTMLElement>('.library-title-held')) title.removeClass('library-title-held', 'library-title-held-empty');
    }





    beforeLoad(view: MarkdownView, file: TFile): void {
        if (this.disposed || this.updatePresentation(view, file)) return;
        if (isTrackingNote(this.deps.app, file)) {
            this.releaseView(view, file);
            return;
        }
        // Reading view stays as it was: doing this there let the note's sections paint before its header (0.001 to 0.06-0.12 at 1280).
        if (view.getMode() !== 'source' || !this.deps.ready() || !this.deps.eligible(file) || this.hasBlock.get(file.path)?.block) return;
        for (const root of [...view.containerEl.querySelectorAll<HTMLElement>('.markdown-reading-view, .markdown-source-view'), view.containerEl]) if (!root.classList.contains(HAS)) root.addClass(HAS);
        const cm = view.containerEl.querySelector<HTMLElement>(CM_SIZER);

        if (!cm || view.getState().source || cm.querySelector(`:scope > .${HOST}`)) return;
        const host = this.addHost(cm, cm.querySelector(CM_CONTENT_CONTAINER), file, view), height = this.deps.heights?.get(heightKey(file));
        host.dataset.skeleton = 'true';
        if (height) {
            host.setCssProps({'--library-header-reserve': `${height}px`}); host.addClass('library-header-reserving');
            this.holding.set(host, () => undefined);
            return;
        }
        const show = () => {window.clearTimeout(safety); cm.removeClass('library-awaiting-header');};
        const safety = window.setTimeout(show, 1500);
        cm.addClass('library-awaiting-header');
        this.hosts.get(host)!.scope.register(show);
        this.holding.set(host, show);
    }
    private addHost(parent: HTMLElement, before: Element | null, file: TFile, view: MarkdownView): HTMLElement {
        const host = createDiv({cls: `${HOST} library-ui`, attr: {'data-library-run': LIBRARY_RUN}});
        parent.insertBefore(host, before && before.parentElement === parent ? before : null);
        this.homes.set(parent, host);
        const scope = new Component(); scope.load(); this.hosts.set(host, {path: file.path, scope, view});
        return host;
    }
    /** A host added as its note loaded keeps waiting, unless the view has since moved on or turned out to be in Source mode. */
    private waiting(host: HTMLElement): boolean {
        const entry = this.hosts.get(host);
        return Boolean(entry) && this.holding.has(host) && host.isConnected && entry!.view.file?.path === entry!.path && !entry!.view.getState().source;
    }

    private remember(root: HTMLElement, file: TFile): void {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
            const host = root.closest<HTMLElement>(`.${HOST}`), height = host?.getBoundingClientRect().height ?? 0;
            if (height > 0 && host?.parentElement?.matches(CM_LIVE_SIZER)) this.deps.heights?.set(heightKey(file), height);
        }));
    }
    /** The editor already has this text: settle its existing typography before the async header read/mount. */
    classForLoadedSource(file: TFile, text: string): string {return this.willDraw(file) && !BLOCK.test(text) ? HAS : '';}
    onload(): void {
        this.disposed = false;
        const {workspace, metadataCache} = this.deps.app;
        const refresh = () => this.schedule();
        if (typeof workspace.on !== 'function') return;
        this.registerEvent(workspace.on('layout-change', refresh));
        this.registerEvent(workspace.on('file-open', refresh));
        this.registerEvent(workspace.on('active-leaf-change', refresh));
        // TV-QA-4: a saved edit or Undo changes this note's fields; rebuild its header in place, not just re-check placement.
        if (typeof metadataCache.on === 'function') this.registerEvent(metadataCache.on('changed', (file: TFile, data: string) => {
            for (const [host, entry] of this.hosts) {
                if (entry.path === file.path) {
                    if (!host.isConnected) entry.dirty = true;
                } else if (entry.sources && affects(entry.sources, file)) entry.dirty = true;
                else if (entry.pending) (entry.pending.changed ??= new Set()).add(file);
            }
            if (!applyFinishDate(file, data)) this.rebuild(file, undefined, data);
            refresh();
        }));
        workspace.onLayoutReady?.(refresh);
    }
    onunload(): void {
        this.disposed = true;
        for (const view of [...this.adoptions.keys()]) this.clearAdoption(view);
        for (const observer of this.homeObservers.values()) observer.disconnect();
        this.homeObservers.clear();
        for (const observer of this.sizerObservers.values()) observer.disconnect();
        this.sizerObservers.clear();
        for (const observer of this.sourceObservers.values()) observer.disconnect();
        this.sourceObservers.clear();
        window.clearTimeout(this.pruning); this.pruning = 0;
        for (const host of [...this.hosts.keys()]) this.drop(host);
        this.parked.clear();
        this.last.clear();

        const ws = this.deps.app.workspace as Partial<App['workspace']>;
        if (typeof ws.getLeavesOfType === 'function') for (const leaf of ws.getLeavesOfType('markdown')) {
            leaf.view.containerEl.removeAttribute('data-library-plain');
            for (const el of leaf.view.containerEl.querySelectorAll<HTMLElement>(`.${HOST}`)) el.remove();
        }
    }
    private clearAdoption(view: MarkdownView): void {const current = this.adoptions.get(view); if (current) {current.root.removeClass(current.cls); this.adoptions.delete(view);}}
    private async mount(root: HTMLElement, file: TFile, host: HTMLElement): Promise<void> {
        const entry = this.hosts.get(host)!, {view} = entry;
        // The container survives many metadata updates. Retire a superseded draw
        // immediately, keeping the last successful header live until the swap.
        const prior = entry.pending, scope = new Component(), sources = new Set<string>();
        scope.load();
        entry.dirty = false;
        entry.pending = {root, scope};
        prior?.scope.unload();
        prior?.root.remove();
        try {
            await this.deps.mount(root, file, scope, sources);
            if (entry.pending?.scope !== scope || this.hosts.get(host) !== entry || root.parentElement !== host ||
                view.file !== file || entry.path !== file.path || sourceMode(view) || this.deps.plainMarkdown?.(file)) throw Error('Header was replaced');
            // Reading can park the host while the renderer is awaiting a guide.
            // Keep the prior controls instead of swapping in an aborted skeleton.
            if (!host.isConnected) {entry.dirty = true; throw Error('Header was detached');}
        } catch (error) {
            if (entry.pending?.scope === scope) entry.pending = undefined;
            scope.unload();
            if (!this.hosts.size || !view.containerEl.querySelector('.library-header-title')) this.clearAdoption(view);
            throw error;
        }
        // The first draw may still have been reading the guide when its child changed.
        // Replace subscriptions only after the same draw has won the mount.
        entry.sources = sources;
        if (entry.pending.changed && [...entry.pending.changed].some(item => affects(sources, item))) {
            entry.dirty = true;
            this.schedule();
        }
        entry.pending = undefined;
        entry.releaseShown?.();
        entry.releaseShown = () => scope.unload();
        this.remember(root, file);
        const cls = this.deps.adoptedClass?.(file);
        if (!cls || this.disposed || view.file?.path !== file.path || !root.isConnected) return;
        // Pretty Properties owns the same wrapper whose direct children are the two main Markdown modes.
        // Requiring both siblings excludes nested embeds and popovers without assuming containerEl is that wrapper.
        const reading = view.containerEl.querySelector<HTMLElement>('.markdown-reading-view'), source = view.containerEl.querySelector<HTMLElement>('.markdown-source-view');
        const wrapper = reading?.parentElement;
        if (!wrapper || source?.parentElement !== wrapper || wrapper.closest('.markdown-embed')) return;
        const current = this.adoptions.get(view); if (current && current.root !== wrapper) this.clearAdoption(view);
        wrapper.addClass(cls); this.adoptions.set(view, {root: wrapper, path: file.path, cls});
    }
    /** Native title nodes can arrive after the retained host on a Reading reattach. Move only our host. */
    private orderReadingHost(parent: HTMLElement, host: HTMLElement): void {
        const title = parent.querySelector<HTMLElement>(':scope > .title-wrapper, :scope > .inline-title');
        if (title) {if (title.nextElementSibling !== host) parent.insertBefore(host, title.nextSibling); return;}
        const metadata = parent.querySelector<HTMLElement>(':scope > .metadata-container');
        if (metadata && host.nextElementSibling !== metadata) parent.insertBefore(host, metadata);
    }
    private watchHome(parent: HTMLElement): void {
        if (this.watched.has(parent)) return;
        this.watched.add(parent);
        const observer = new MutationObserver(() => {
            const host = parent.querySelector<HTMLElement>(`:scope > .${HOST}`);
            if (!host) this.schedule();
            else if (parent.classList.contains('mod-header')) this.orderReadingHost(parent, host);
        });
        observer.observe(parent, {childList: true});
        this.homeObservers.set(parent, observer);
    }
    /** Re-attach after re-renders: post-processors call this too. */
    schedule(delay = 0): void {if (this.disposed || this.queued) return; this.queued = true; window.setTimeout(() => {this.queued = false; if (!this.disposed) void this.refresh();}, delay);}
    /** A derived page (Theater) also changes when one of its source movie notes changes. */
    invalidate(matches: (path: string) => boolean): void {
        for (const path of new Set([...this.hosts.values()].map(entry => entry.path))) {
            if (!matches(path)) continue;
            const file = this.deps.app.vault.getFileByPath(path);
            if (file) this.rebuild(file);
        }
    }
    private async blockIn(file: TFile): Promise<boolean> {
        const known = this.hasBlock.get(file.path);
        if (known && known.mtime === file.stat.mtime) return known.block;
        const path = file.path, mtime = file.stat.mtime;
        const text = await this.deps.app.vault.cachedRead(file);
        if (hasTrackingSource(text) || isTrackingNote(this.deps.app, file)) return true;
        const block = BLOCK.test(text);
        if (file.path !== path || file.stat.mtime !== mtime) return block;
        this.hasBlock.set(path, {mtime, block});

        if (this.hasBlock.size > 200) this.hasBlock.delete(this.hasBlock.keys().next().value!);
        return block;
    }
    /** Rebuilds every mounted header for `file` hidden, then swaps it in, so the page never collapses or flickers. */
    private rebuild(file: TFile, only?: HTMLElement, source?: string): void {
        if (this.disposed || this.deps.plainMarkdown?.(file) || isTrackingNote(this.deps.app, file) || !this.deps.ready()) return;
        for (const [host, entry] of this.hosts) {
            if ((only && host !== only) || entry.path !== file.path || sourceMode(entry.view) || host.dataset.skeleton === 'true' || !host.isConnected) continue;
            if (source !== undefined && !entry.pending && !entry.dirty && entry.view.file === file && unchangedPlaylistHeader(host, file, source)) continue;
            const old = [...host.children] as HTMLElement[], real = host.createDiv({attr: {style: 'display:none'}});

            const before = badgeStates(host);
            void this.mount(real, file, host).then(() => {
                // Focus may have moved while the replacement was being built. Only
                // follow the same control in this pane, including the exact source URL.
                const active = host.ownerDocument.activeElement;
                const target = old.some(el => el.parentElement === host && el.contains(active)) ? active as HTMLElement : null;
                const focused = badgeKey(target);
                const buttons = badgeElements(real);
                let restore = focused ? buttons.get(focused) : undefined;
                if (target?.matches('.library-header-links a[href]')) {
                    restore = [...real.querySelectorAll<HTMLAnchorElement>('.library-header-links a[href]')].find(a =>
                        a.getAttribute('href') === target.getAttribute('href') && a.textContent === target.textContent);
                } else if (target?.matches('button.lh-record-lead')) {
                    const lead = real.querySelector<HTMLButtonElement>('button.lh-record-lead');
                    if (lead && lead.textContent === target.textContent) restore = lead;
                }
                for (const el of old) el.remove(); real.removeAttribute('style');
                for (const [key, el] of buttons) {const was = before.get(key); if (was !== undefined && was !== badgeState(el)) settle(el);}
                restore?.focus({preventScroll: true});
            }, () => {real.remove();});
        }
    }
    private expire = (): void => {this.pruning = 0; this.pruneLast(); if (this.last.size && !this.disposed) this.pruning = window.setTimeout(this.expire, 5000);};
    private pruneLast(): void {const now = Date.now(); for (const [path, recent] of this.last) if (now - recent.at >= 5000) this.last.delete(path);}
    private drop(host: HTMLElement): void {
        const entry = this.hosts.get(host), root = host.querySelector<HTMLElement>(':scope > .library-header');
        if (!this.disposed && entry && root && host.dataset.skeleton !== 'true' && root.querySelector('.library-header-title')) {

            this.pruneLast();
            const node = root.cloneNode(true) as HTMLElement;
            this.last.delete(entry.path); this.last.set(entry.path, {node, states: badgeStates(host), at: Date.now()});
            while (this.last.size > 8) this.last.delete(this.last.keys().next().value!);
            // Nothing else may write for a while (the tab closed): expire it on time too.
            if (!this.pruning) this.pruning = window.setTimeout(this.expire, 5000);
        }
        this.hosts.delete(host);
        entry?.pending?.scope.unload();
        entry?.releaseShown?.();
        entry?.scope.unload();
        this.parked.delete(host); this.holding.delete(host); host.remove();
    }
    async refresh(): Promise<void> {
        if (this.disposed) return;
        if (this.refreshing) {this.refreshAgain = true; return;}
        this.refreshing = true;
        try {await this.refreshOnce();}
        finally {this.refreshing = false; if (this.refreshAgain && !this.disposed) {this.refreshAgain = false; this.schedule();}}
    }
    private async refreshOnce(): Promise<void> {
        const live = new Set<HTMLElement>();

        const showing = new Map<HTMLElement, string | undefined>();
        let pending = false;
        const workspace = this.deps.app.workspace as Partial<App['workspace']>;
        const leaves: WorkspaceLeaf[] = typeof workspace.getLeavesOfType === 'function' ? workspace.getLeavesOfType('markdown') : [];
        for (const leaf of leaves) {
            const view = leaf.view instanceof MarkdownView ? leaf.view : null, file = view?.file;
            if (view) {const adopted = this.adoptions.get(view); if (adopted && (!file || file.path !== adopted.path || isTrackingNote(this.deps.app, file) || !this.deps.eligible(file) || this.deps.adoptedClass?.(file) !== adopted.cls)) this.clearAdoption(view);}
            const shownIn = view?.containerEl.querySelector<HTMLElement>('.markdown-reading-view .markdown-preview-sizer');
            if (shownIn) showing.set(shownIn, file?.path);
            // Any header host this instance doesn't own is an orphan (an earlier instance's, mid-reload): remove it, even in views
            // this pass then skips (a note with its own header block), so a skeleton can never be left standing.
            for (const el of view?.containerEl.querySelectorAll<HTMLElement>(`.${HOST}`) ?? []) if (!this.hosts.has(el)) el.remove();
            // Live Preview gets its class after the editor exists: watch the source view's class so the header follows at once.
            const source = view?.containerEl.querySelector<HTMLElement>('.markdown-source-view');
            if (source && !this.sourceObservers.has(source)) {
                const observer = new MutationObserver(records => {
                    const livePreview = source.classList.contains('is-live-preview');
                    if (records.some(record => (record.oldValue ?? '').split(/\s+/u).includes('is-live-preview') !== livePreview)) this.schedule();
                });
                observer.observe(source, {attributes: true, attributeOldValue: true, attributeFilter: ['class']});
                this.sourceObservers.set(source, observer);
            }
            if (view && file && this.updatePresentation(view, file)) continue;
            const ready = this.deps.ready();
            const path = file?.path ?? '', tracking = Boolean(file && isTrackingNote(this.deps.app, file));
            const roots = [...(view?.containerEl.querySelectorAll<HTMLElement>('.markdown-reading-view, .markdown-source-view') ?? []), ...(view ? [view.containerEl] : [])];
            if (!view || !file || tracking || !(ready ? this.deps.eligible(file) : this.deps.likely(file)) || await this.blockIn(file)) {for (const root of roots) if (root.classList.contains(HAS)) root.removeClass(HAS); for (const el of view?.containerEl.querySelectorAll<HTMLElement>(`.${HOST}`) ?? []) this.holding.delete(el); continue;}
            if (this.disposed) return;
            if (view.file !== file || file.path !== path || !this.willDraw(file) || this.updatePresentation(view, file)) continue;


            for (const root of roots) if (!root.classList.contains(HAS)) root.addClass(HAS);
            const targets: Array<{parent: HTMLElement; before: Element | null}> = [];
            const sizer = view.containerEl.querySelector<HTMLElement>('.markdown-reading-view .markdown-preview-sizer');


            const modHeader = sizer?.querySelector<HTMLElement>(':scope > .mod-header') ?? null;
            if (sizer && modHeader) {
                targets.push({parent: modHeader, before: modHeader.querySelector(':scope > .metadata-container')});
            }
            if (sizer && (modHeader || this.modSizers.has(sizer))) {
                if (!this.sizerObservers.has(sizer)) {
                    this.modSizers.add(sizer);


                    let parked: HTMLElement | null = null;
                    const observer = new MutationObserver(records => {
                        // The header leaves inside the old .mod-header: keep it, already built.
                        for (const record of records) for (const node of Array.from(record.removedNodes)) {const el = node.nodeType === Node.ELEMENT_NODE ? node as HTMLElement : null; const left = el?.classList.contains('mod-header') ? el.querySelector<HTMLElement>(`:scope > .${HOST}`) : null; if (left) {parked = left; this.parked.set(left, sizer);}}
                        const mod = sizer.querySelector<HTMLElement>(':scope > .mod-header');
                        if (!mod) return;
                        this.watchHome(mod);

                        const inside = mod.querySelector<HTMLElement>(`:scope > .${HOST}`);
                        if (inside) {
                            const entry = this.hosts.get(inside);
                            if (entry?.path === view.file?.path) this.orderReadingHost(mod, inside);
                            if (entry?.path !== view.file?.path || entry?.dirty) this.schedule();
                            return;
                        }
                        const built = parked, current = view.file?.path;
                        if (built && !built.isConnected && current && this.hosts.get(built)?.path === current) {
                            this.parked.delete(built); parked = null;
                            mod.insertBefore(built, mod.querySelector(':scope > .metadata-container')); this.orderReadingHost(mod, built); this.homes.set(mod, built);
                            if (this.hosts.get(built)?.dirty) this.schedule();
                            return;
                        }
                        this.schedule();
                    });
                    observer.observe(sizer, {childList: true});
                    this.sizerObservers.set(sizer, observer);
                }


            } else if (sizer && !this.modSizers.has(sizer)) targets.push({parent: sizer, before: sizer.firstElementChild});
            const cm = view.containerEl.querySelector<HTMLElement>(CM_LIVE_SIZER);
            if (cm) targets.push({parent: cm, before: cm.querySelector(CM_CONTENT_CONTAINER)});
            // A fresh view can be asked before its editor or preview is built: retry briefly instead of waiting for the next event.
            const mode = view.getMode();
            if ((mode === 'preview' && !sizer) || (mode === 'source' && !cm && view.containerEl.querySelector('.markdown-source-view.is-live-preview'))) {pending = true; if (this.retries++ < 20) this.schedule(16); continue;}
            // The visible mode first; the hidden one follows so a mode switch is instant.
            if (view.getMode() === 'source') targets.reverse();
            for (const {parent, before} of targets) {
                // Obsidian can rebuild these containers without an event (theme or width changes): watch for the host leaving.
                this.watchHome(parent);
                let host = parent.querySelector<HTMLElement>(`:scope > .${HOST}`);


                if (!host) {const home = this.homes.get(parent); if (home && !home.isConnected && this.hosts.get(home)?.path === file.path) {parent.insertBefore(home, before && before.parentElement === parent ? before : null); host = home;}}


                let reserve = 0;
                if (host && this.hosts.get(host)?.path !== file.path) {reserve = host.getBoundingClientRect().height; this.drop(host); host = null;}
                if (host && ready && host.dataset.skeleton === 'true') {
                    // Upgrade in place: build the real header hidden, then swap, so the reserved space never collapses.
                    delete host.dataset.skeleton;
                    const placeholder = host.firstElementChild as HTMLElement | null;
                    const real = host.createDiv({attr: {style: 'display:none'}});
                    const held = host, show = this.holding.get(host);
                    this.holding.delete(host);

                    const reveal = () => {held.removeClass('library-header-reserving'); if (show) window.requestAnimationFrame(() => window.requestAnimationFrame(show));};
                    void this.mount(real, file, host).then(() => {placeholder?.remove(); real.removeAttribute('style'); reveal();}, () => {real.remove(); reveal();});
                }

                const navigated = reserve > 0 || Boolean(this.homes.get(parent) && this.hosts.get(this.homes.get(parent)!)?.path !== file.path);
                if (!host) {
                    host = this.addHost(parent, before, file, view);
                    const root = host.createDiv();
                    const recent = this.last.get(file.path);
                    if (ready && recent && Date.now() - recent.at < 5000) {
                        // Seamless: show the previous header at once, build the new one out of sight, swap, animate what changed.
                        this.last.delete(file.path); root.remove();
                        if (recent.node.hasAttribute('data-folio-appearance')) {
                            recent.node.removeAttribute('data-folio-appearance');
                            this.hosts.get(host)!.releaseShown = this.deps.bindAppearance?.(recent.node);
                        }
                        host.appendChild(recent.node);
                        const target = host, real = target.createDiv({attr: {style: 'display:none'}}), placeholder = recent.node;
                        void this.mount(real, file, host).then(() => {
                            placeholder.remove(); real.removeAttribute('style');
                            for (const [key, el] of badgeElements(target)) {const was = recent.states.get(key); if (was !== undefined && was !== badgeState(el)) settle(el);}
                        }, () => {real.remove();});
                    } else if (ready) {


                        const held = host, page = navigated ? held.closest<HTMLElement>('.markdown-preview-sizer, .cm-sizer') : null;
                        if (reserve > 0) {held.setCssProps({'--library-header-reserve': `${reserve}px`}); held.addClass('library-header-reserving');}
                        page?.addClass('library-awaiting-header');
                        const settle = () => {held.removeClass('library-header-reserving'); page?.removeClass('library-awaiting-header');};
                        const safety = window.setTimeout(settle, 1500);
                        // Release the old height while the page is hidden, then reveal it in the next frame; revealing and shrinking together moves retained paragraphs.
                        void this.mount(root, file, host).catch(() => {root.empty();}).finally(() => {window.requestAnimationFrame(() => {held.removeClass('library-header-reserving'); window.requestAnimationFrame(() => {window.clearTimeout(safety); page?.removeClass('library-awaiting-header');});});});
                    }
                    else {


                        host.dataset.skeleton = 'true';
                        const fm = this.deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
                        const banner = ['display_banner', 'Banner', 'banner'].some(key => typeof fm[key] === 'string' && fm[key].trim());
                        root.addClass('library-startup-header');

                        if (Platform.isMobile && file.path.startsWith('Library/') && !/playlist/iu.test(String(fm.Type ?? ''))) root.createDiv({cls: 'lh-start-crumbs'});
                        if (banner) root.createDiv({cls: 'lh-start-banner'});
                        const row = root.createDiv({cls: 'lh-start-row'});
                        row.createDiv({cls: 'lh-start-cover'});
                        const lines = row.createDiv({cls: 'lh-start-lines'});
                        for (let i = 0; i < 3; i++) lines.createDiv({cls: 'lh-start-line'});
                        root.createDiv({cls: 'lh-start-chips'});
                        root.createDiv({cls: 'lh-start-actions'});
                    }
                }
                if (this.hosts.get(host)?.dirty) this.rebuild(file, host);
                live.add(host);
            }
        }
        for (const view of [...this.adoptions.keys()]) if (!leaves.some(leaf => leaf.view === view)) this.clearAdoption(view);
        // A section Reading view has dropped comes back through watchHome if it's rebuilt.
        for (const [parent, observer] of this.homeObservers) if (!parent.isConnected) {observer.disconnect(); this.homeObservers.delete(parent); this.watched.delete(parent);}
        for (const [sizer, observer] of this.sizerObservers) if (!sizer.isConnected) {observer.disconnect(); this.sizerObservers.delete(sizer);}
        for (const [source, observer] of this.sourceObservers) if (!source.isConnected) {observer.disconnect(); this.sourceObservers.delete(source);}
        if (!pending) this.retries = 0;
        for (const host of [...this.hosts.keys()]) {
            if (this.waiting(host)) continue;
            // A parked header waits while its view is open (its sizer still in the page) and still shows its note; otherwise it
            // goes like any other.
            const sizer = this.parked.get(host);
            if (sizer?.isConnected && !host.isConnected && showing.get(sizer) === this.hosts.get(host)?.path) continue;
            if (!live.has(host) || !host.isConnected) {this.parked.delete(host); this.drop(host);}
        }
    }
}

// Badges are keyed by role so a rebuilt header can be compared with the one it replaces.
const BADGE_ROLES = ['is-status', 'is-grade', 'is-favorite', 'library-header-primary', 'library-header-more'];
function badgeKey(el: HTMLElement | null): string | null {
    if (!el) return null;
    const target = el.closest<HTMLElement>('.library-header-chip, .library-header-primary, .library-header-more, .library-header-tool');

    if (target?.dataset.tool) return 'tool:' + target.dataset.tool;
    return target ? BADGE_ROLES.find(role => target.classList.contains(role)) ?? (target.classList.contains('library-header-chip') ? 'chip:' + (target.textContent ?? '').replace(/[\d:]/gu, '') : null) : null;
}
function badgeElements(host: HTMLElement): Map<string, HTMLElement> {
    const map = new Map<string, HTMLElement>();
    for (const el of host.querySelectorAll<HTMLElement>('.library-header-chip, .library-header-primary, .library-header-more, .library-header-tool')) {const key = badgeKey(el); if (key && !map.has(key)) map.set(key, el);}
    return map;
}
/** A badge that changed settles once; the class comes off afterwards so a re-attached header doesn't replay it. */
const settle = (el: HTMLElement): void => motionClass(el, 'lh-changed', 500);
const badgeState = (el: HTMLElement) => `${el.textContent ?? ''}|${el.getAttribute('aria-pressed') ?? ''}|${el.className.replace(/\blh-changed\b/u, '')}`;
function badgeStates(host: HTMLElement): Map<string, string> {const map = new Map<string, string>(); for (const [key, el] of badgeElements(host)) map.set(key, badgeState(el)); return map;}
