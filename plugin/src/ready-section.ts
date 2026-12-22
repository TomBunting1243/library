import {MarkdownRenderChild, type App, type MarkdownPostProcessorContext, type TFile, type TFolder} from 'obsidian';
import {isScopedBookPath} from './book-folder-scope';
import {resolveMediaFolder, type MediaFolderRevision} from './media-folders';
import {splitMediaFrontmatter} from './media-frontmatter';
import {isScopedTvPath} from './tv-import-scope';
import {holdHeight, type BlockHeights} from './view-shim';
import {LIBRARY_RUN} from './library-run';

export interface SectionReadiness {
    ready(): boolean;
    wait(onRuntime?: () => void): Promise<boolean>;
    active(): boolean;
    readSelection?(): MediaFolderRevision;
}

/** Section text can precede the metadata cache. An invalid declaration is not a missing one. */
export function sectionProperties(text: string): Record<string, unknown> | null | undefined {
    if (!/^\uFEFF?---\r?\n/u.test(text)) return undefined;
    try {return splitMediaFrontmatter(text).fm;} catch {return null;}
}

export function sectionContext(ctx: MarkdownPostProcessorContext): Record<string, unknown> | null {
    const fields: unknown = ctx.frontmatter ?? {};
    return typeof fields === 'object' && !Array.isArray(fields) ? fields as Record<string, unknown> : null;
}

/** Pin the first confirmed folder and file. During startup the selection may not exist yet.
 * A previously admitted section cannot become current again after a switch away and back. */
export function sectionLocation(app: App, file: TFile, medium: 'book' | 'tv', readiness?: SectionReadiness) {
    const {path, parent} = file;
    let original: {revision: number; folder?: TFolder; inside: boolean} | undefined;
    return (): 'selected' | 'outside' | 'pending' | 'stale' => {
        if (readiness && !readiness.active() || file.path !== path || file.parent !== parent || app.vault.getFileByPath(path) !== file) return 'stale';
        if (!readiness?.readSelection) return 'selected'; // The caller still requires its media-specific admission.
        try {
            const {selection, revision} = readiness.readSelection();
            const selected = resolveMediaFolder(app.vault, medium, selection);
            const folder = 'folder' in selected ? selected.folder : undefined;
            const inside = !!selected.path && (medium === 'book'
                ? isScopedBookPath(path, {path: selected.path}) : isScopedTvPath(selected.path, path, app.vault.configDir));
            original ??= {revision, folder, inside};
            if (!inside && !original.inside) return 'outside';
            if (!folder || !inside || !original.inside || revision !== original.revision || folder !== original.folder) return 'stale';
            if (!parent || app.vault.getFolderByPath(parent.path) !== parent || path !== parent.path + '/' + file.name) return 'stale';
            return 'selected';
        } catch {return 'pending';} // The startup load or a settings readback is still in flight.
    };
}

interface SelectedBookSection {
    onRuntime: () => void;
    current: () => boolean;
}
type SectionProcessor = (el: HTMLElement, ctx: MarkdownPostProcessorContext, selectedBook?: SelectedBookSection) => void | Promise<void>;
interface PendingSection {
    add(name: string, run: () => Promise<void>, prepare: () => void | (() => void)): void;
}
const sections = new WeakMap<SectionReadiness, WeakMap<HTMLElement, PendingSection>>();

/** Both processors share one render-child reservation; a header cannot suppress their startup repair. */
export function readySections(process: SectionProcessor, readiness: SectionReadiness | undefined, heights: BlockHeights | undefined, name: string, prepare?: (el: HTMLElement, ctx: MarkdownPostProcessorContext) => void | (() => void)): SectionProcessor {
    return (el, ctx, selectedBook): void => {
        const run = () => selectedBook ? process(el, ctx, selectedBook) : process(el, ctx);
        if (!readiness) {if (!selectedBook || selectedBook.current()) void run(); return;}
        if (!readiness.active() || (!selectedBook && !ctx.sourcePath.startsWith('Library/')) || ctx.sourcePath.endsWith('/RESUME_SESSION.md')) return;
        const info = ctx.getSectionInfo(el);
        if (!info) return;
        let pending = sections.get(readiness);
        if (!pending) {pending = new WeakMap(); sections.set(readiness, pending);}
        let section = pending.get(el);
        if (!section) {
            const scope = new MarkdownRenderChild(el), names = new Set<string>();
            let alive = true, running = 0;
            const cache = pending;
            // Unconfirmed external candidates must not stamp or resize an unrelated note.
            if (!selectedBook) stampReadingSection(el);
            scope.register(() => {alive = false; if (cache.get(el) === section) cache.delete(el);});
            ctx.addChild(scope);
            const width = el.ownerDocument.defaultView?.innerWidth ?? 0;
            // Ordinary headings keep their native margin collapse. Only a widget heading or snapshot table reserves.
            const heading = el.querySelector(':scope > h2, :scope > h3');
            const reservesWidget = !selectedBook && (heading && /^(?:Episodes|Seasons|Supporting Material|Read|Box Office)$/u.test(heading.textContent?.trim() ?? '') || el.querySelector(':scope table'));
            const drawn = reservesWidget ? holdHeight(el, `${ctx.sourcePath}::section:${width}:${info.lineStart}`, heights, scope, true) : () => {};
            const gate = readiness.ready() ? Promise.resolve(true) : selectedBook
                ? readiness.wait(() => {if (alive) selectedBook.onRuntime();}) : readiness.wait();
            // Design 1 fix 5: once Library is ready, a section's reserved height is released within 4 s even when one of
            // its widgets is still waiting (a lookup that never settles left a stale reservation as a blank area).
            const win = el.ownerDocument.defaultView;
            if (reservesWidget && win) void gate.then(ok => {if (!ok || !alive) return; const timer = win.setTimeout(() => {if (alive) drawn();}, 4000); scope.register(() => win.clearTimeout(timer));});
            section = {add: (key, run, before) => {
                if (names.has(key)) return;
                names.add(key); running++;
                const restore = !readiness.ready() ? before() : undefined;
                if (restore) scope.register(restore);
                let completed = false;
                // Each registration subscribes separately, including processors delivered in a later microtask.
                void gate.then(async ok => {
                    if (ok && alive && readiness.active() && readiness.ready()) {restore?.(); await run(); completed = true;}
                }).catch(() => undefined).finally(() => {if (!completed) restore?.(); running--; if (alive && running === 0) drawn();});
            }};
            pending.set(el, section);
        }
        section.add(name, async () => {
            if (selectedBook) {
                if (!selectedBook.current()) {pending.delete(el); return;}
                stampReadingSection(el);
            }
            await run();
        }, () => prepare?.(el, ctx));
    };
}

export function stampReadingSection(el: HTMLElement): void {
    el.setAttribute('data-library-section', '');
    el.setAttribute('data-library-run', LIBRARY_RUN);
}
