




import {MarkdownView, type App, type MarkdownPostProcessorContext, type TFile} from 'obsidian';
import {readingContainer} from './host-seams';
import {isTrackingPath} from './tracking-fence';
import {hasTrackingSource, isTrackingFrontmatter, isTrackingNote} from './tracking-write-retired';

const added = new WeakMap<HTMLElement, Set<string>>();
const trackingHosts = new WeakSet<HTMLElement>();
const nativeOnly = (host: HTMLElement) => !!host.closest('[data-library-plain]') || host.matches('.markdown-source-view:not(.is-live-preview)');

/** A retained editor may change modes without a new file-open event. Restore
 * only the author's cssclasses while Library yields its header and toolbar. */
export function syncPresentationClasses(app: App, view: MarkdownView, file: TFile, native: boolean): void {
    if (isTrackingNote(app, file)) return;
    const fields = app.metadataCache.getFileCache(file)?.frontmatter;
    for (const host of view.containerEl.querySelectorAll<HTMLElement>('.markdown-preview-view, .markdown-source-view')) {
        if (host.closest('.markdown-embed')) continue;
        applyNoteClasses(host, native ? noteClasses(fields) : viewClasses(fields));
    }
}

function releaseNoteClasses(host: HTMLElement): void {
    trackingHosts.add(host);
    for (const name of added.get(host) ?? []) host.classList.remove(name);
    added.delete(host);
    for (const title of host.querySelectorAll<HTMLElement>('.library-title-held')) titleReleases.get(title)?.();
}

export function noteClasses(frontmatter: unknown): string[] {
    const fm = (frontmatter ?? {}) as Record<string, unknown>, raw = fm.cssclasses ?? fm.cssclass;
    const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,]+/u) : [];
    return list.filter((c): c is string => typeof c === 'string' && /^[\w-]+$/u.test(c));
}

/** Only the author's explicit classes belong on a note. */
export const viewClasses = noteClasses;

/** Puts `classes` on the Reading view `host`, and takes off the ones Library put there for another note. */
export function applyNoteClasses(host: HTMLElement, classes: string[]): void {
    const want = new Set(classes), mine = added.get(host) ?? new Set<string>();
    // Preserve the old title's geometry before changing title ownership on a retained Reading page.
    if (!nativeOnly(host) && host.matches('.markdown-preview-view') && host.classList.contains('library-page-title') !== want.has('library-page-title') && host.querySelector('.library-auto-header')) {
        holdTitle(host);
        const title = host.querySelector<HTMLElement>(':scope > .markdown-preview-sizer > .mod-header > .inline-title');
        if (title) {
            titleHolds.get(title)?.();
            const header = host.querySelector<HTMLElement>('.library-auto-header');
            if (header && !header.hasClass('library-title-switch-header')) {
                const heading = header.querySelector<HTMLElement>('.library-header-title');
                header.setCssProps({'--library-title-switch-height': `${header.getBoundingClientRect().height}px`, '--library-title-switch-display': heading ? title.win.getComputedStyle(heading).display : 'none'});
                header.addClass('library-title-switch-header');
                title.win.setTimeout(() => header.removeClass('library-title-switch-header'), 600);
            }
        }
    }
    for (const c of mine) if (!want.has(c)) {host.classList.remove(c); mine.delete(c);}
    for (const c of want) if (!host.classList.contains(c)) {host.classList.add(c); mine.add(c);}
    added.set(host, mine);
}

/** A post-processor: the section's Reading view gets its note's cssclasses before the section paints. */
export function earlyCssClasses(app: App, owns?: (path: string) => boolean): (el: HTMLElement, ctx: MarkdownPostProcessorContext) => void {
    return (el, ctx) => {


        const find = (): HTMLElement | null => ((ctx as unknown as {containerEl?: HTMLElement}).containerEl ?? el).closest<HTMLElement>('.markdown-preview-view');
        const tracking = () => {
            if (isTrackingPath(ctx.sourcePath) || isTrackingFrontmatter(ctx.frontmatter) || owns?.(ctx.sourcePath) === false) return true;
            const file = app.vault?.getFileByPath?.(ctx.sourcePath), info = ctx.getSectionInfo?.(el);
            return !!(file && isTrackingNote(app, file) || info && hasTrackingSource(info.text));
        };
        if (tracking() || ctx.frontmatter == null) return;
        const host = find();
        if (host) {
            if (trackingHosts.has(host)) return;
            applyNoteClasses(host, viewClasses(ctx.frontmatter));
            watchHost(app, host);
            holdTitle(host);
            el.win.requestAnimationFrame(() => {if (!tracking()) holdTitle(host);});
            return;
        }
        if (!viewClasses(ctx.frontmatter).length) return;
        el.win.requestAnimationFrame(() => {const later = find(); if (later && !trackingHosts.has(later) && !tracking()) {applyNoteClasses(later, viewClasses(ctx.frontmatter)); watchHost(app, later);}});
    };
}

/** Obsidian strips the old note's cssclasses the moment a tab navigates, a frame before the new note renders, so the old
 *  page paints once without them (a hub loses its gutter). A class change on a Reading view puts its current note's
 *  classes straight back, in the same task, before anything paints. */
const watched = new WeakSet<HTMLElement>();
function watchHost(app: App, host: HTMLElement): void {
    const Observer = (host.win as Window & {MutationObserver?: typeof MutationObserver}).MutationObserver;
    if (watched.has(host) || typeof Observer !== 'function') return;
    watched.add(host);
    const observer: MutationObserver = new Observer(() => {
        if (!host.isConnected) {observer.disconnect(); return;}
        if (trackingHosts.has(host)) return;
        let shown: TFile | null = null;
        app.workspace.iterateAllLeaves(leaf => {
            if (!shown && leaf.view instanceof MarkdownView && readingContainer(leaf.view)?.contains(host)) shown = leaf.view.file;
        });
        const file = shown as TFile | null;
        if (!file) return;
        if (isTrackingNote(app, file)) {releaseNoteClasses(host); return;}
        const fields = app.metadataCache.getFileCache(file)?.frontmatter;
        applyNoteClasses(host, viewClasses(fields));
    });
    observer.observe(host, {attributes: true, attributeFilter: ['class']});
}



export function classesBeforeLoad(app: App, view: MarkdownView, file: TFile, owned = false): void {
    const tracking = !owned || isTrackingNote(app, file);
    const fields = tracking ? undefined : app.metadataCache.getFileCache(file)?.frontmatter;
    for (const host of view.containerEl.querySelectorAll<HTMLElement>('.markdown-preview-view, .markdown-source-view')) {
        if (tracking) {releaseNoteClasses(host); continue;}
        trackingHosts.delete(host);
        applyNoteClasses(host, viewClasses(fields));
        if (host.matches('.markdown-preview-view')) watchHost(app, host);
    }
}

/** On file-open (before the Reading view's first, still empty frame paints its header), every view showing `file` gets
 *  its cssclasses, so the header doesn't move sideways when Obsidian applies them a few hundred milliseconds later. */
export function classesOnOpen(app: App, file: TFile | null, willDraw: (file: TFile) => boolean = () => false): void {
    if (!file) return;
    const tracking = !willDraw(file) || isTrackingNote(app, file);
    const fields = tracking ? undefined : app.metadataCache.getFileCache(file)?.frontmatter;
    app.workspace.iterateAllLeaves(leaf => {
        const view = leaf.view;
        if (!(view instanceof MarkdownView) || view.file !== file) return;
        const reading = readingContainer(view), host = reading?.matches('.markdown-preview-view') ? reading : reading?.querySelector<HTMLElement>('.markdown-preview-view') ?? null;
        const source = view.containerEl.querySelector<HTMLElement>('.markdown-source-view');
        if (tracking) {
            if (host) releaseNoteClasses(host);
            if (source) releaseNoteClasses(source);
            return;
        }
        if (host) {trackingHosts.delete(host); applyNoteClasses(host, viewClasses(fields)); watchHost(app, host); holdTitle(host);}
        if (source) {trackingHosts.delete(source); applyNoteClasses(source, viewClasses(fields));}
        holdEditorTitle(view, willDraw);
    });
}





const titled = new WeakSet<HTMLElement>();
const titleHolds = new WeakMap<HTMLElement, () => void>();
const titleReleases = new WeakMap<HTMLElement, () => void>();
/** 0.1.46 open jump: as a veiled page settles (navigation-veil.ts). Live Preview swaps its lines in the same task as the load,
 *  often before the title changes, so its hold would only end on the 600 ms timer, after the page shows (a wrapping title then
 *  pushes it down): it ends now, out of sight. Reading view's ends with its section swap, which the veil waits for. True when
 *  the page may still change. */
export function settleHeldTitle(root: HTMLElement): boolean {
    const reading = root.querySelector<HTMLElement>('.markdown-preview-sizer > .mod-header > .inline-title.library-title-held');
    if (reading && reading.getBoundingClientRect().width > 0) return true;
    const live = root.querySelector<HTMLElement>('.markdown-source-view .cm-sizer > .inline-title.library-title-held');
    if (!live || live.getBoundingClientRect().width === 0) return false;
    titleReleases.get(live)?.();
    return true;
}
function holdTitle(host: HTMLElement): void {
    const title = host.querySelector<HTMLElement>(':scope > .markdown-preview-sizer > .mod-header > .inline-title');
    const sizer = title?.closest<HTMLElement>('.markdown-preview-sizer');
    // The old page's sections leaving is the swap (the pusher, header and footer change around it and don't count).
    if (title && sizer && !nativeOnly(host)) holdUntil(title, host, sizer, records => records.some(r => [...r.removedNodes].some(n => n.instanceOf(HTMLElement) && /(?:^| )el-/u.test(n.className))));
}
/** Live Preview: the editor keeps the old note's lines (and Library's header) in place while the title changes, then swaps
 *  them in a later frame, and the new header draws after that. So when the title changes, the page under it goes unseen
 *  (the title held) until the new lines are in and, for a note with a Library header, that header has drawn (auto-header
 *  clears the class); 1.5 s at most. */
function holdEditorTitle(view: MarkdownView, willDraw: (file: TFile) => boolean): void {
    const root = view.containerEl.querySelector<HTMLElement>('.markdown-source-view');
    const title = root?.querySelector<HTMLElement>('.cm-sizer > .inline-title'), content = root?.querySelector<HTMLElement>('.cm-content'), sizer = title?.parentElement;
    if (!root || !title || !content || !sizer || nativeOnly(root)) return;
    let safety = 0;
    const show = () => {sizer.removeClass('library-awaiting-header'); title.win.clearTimeout(safety);};
    holdUntil(title, root, content, records => records.some(r => r.removedNodes.length > 0), () => {
        sizer.addClass('library-awaiting-header'); title.win.clearTimeout(safety); safety = title.win.setTimeout(show, 1500);
    }, () => {const file = view.file; if (!file || !willDraw(file)) title.win.requestAnimationFrame(() => title.win.requestAnimationFrame(show));});
}
function holdUntil(title: HTMLElement, host: HTMLElement, swapped: HTMLElement, isSwap: (records: MutationRecord[]) => boolean, onHold?: () => void, onSwap?: () => void): void {
    const win = title.win as Window & {MutationObserver?: typeof MutationObserver; ResizeObserver?: typeof ResizeObserver};
    if (titled.has(title) || typeof win.MutationObserver !== 'function' || typeof win.ResizeObserver !== 'function') return;
    titled.add(title);
    let height = title.getBoundingClientRect().height, timer = 0;
    const release = () => {if (!title.hasClass('library-title-held')) return; title.removeClass('library-title-held', 'library-title-held-empty'); win.clearTimeout(timer);};
    new win.ResizeObserver(() => {if (!title.hasClass('library-title-held')) height = title.getBoundingClientRect().height;}).observe(title);
    const hold = () => {
        if (nativeOnly(host) || trackingHosts.has(host) || title.hasClass('library-title-held') || title.contains(title.doc.activeElement)) return;
        title.setCssProps({'--library-title-hold': `${height}px`}); title.addClass('library-title-held'); title.toggleClass('library-title-held-empty', height === 0);
        timer = win.setTimeout(release, 600); onHold?.();
    };
    titleHolds.set(title, hold); titleReleases.set(title, release);
    new win.MutationObserver(hold).observe(title, {childList: true, characterData: true, subtree: true});
    new win.MutationObserver(records => {if (isSwap(records) && title.hasClass('library-title-held')) {release(); onSwap?.();}}).observe(swapped, {childList: true});
}
