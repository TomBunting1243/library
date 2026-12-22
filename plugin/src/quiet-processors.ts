






import {MarkdownView, type App, type MarkdownPostProcessor, type MarkdownPostProcessorContext, type Plugin, type TFile} from 'obsidian';
import {editorViewOf, quietRenderer, readingContainer, rerenderReading} from './host-seams';
import {refreshLiveEditor} from './live-widgets';
import {LIBRARY_RUN} from './library-run';
import {reportError} from './error-report';
import {hasTrackingSource, isTrackingNote} from './tracking-write-retired';

/** True when this Obsidian has the static calls the quiet path needs; otherwise callers use the public methods. */
export const quietSupported = (): boolean => quietRenderer() !== null;

export type Needs = (text: string, path: string) => boolean;
export function registerPostProcessorQuietly(plugin: Plugin, pp: MarkdownPostProcessor, needs: Needs): void {
    const r = quietRenderer();
    if (!r) {plugin.registerMarkdownPostProcessor(pp); return;}
    r.registerPostProcessor(pp);
    plugin.register(() => {r.unregisterPostProcessor(pp); refreshViewsThatNeedUs(plugin.app, needs, () => false, true);});
}
export function registerCodeBlockQuietly(plugin: Plugin, needs: Needs, language: string, handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => Promise<unknown> | void): void {
    const r = quietRenderer();
    if (!r) {plugin.registerMarkdownCodeBlockProcessor(language, handler); return;}
    const pp = r.createCodeBlockPostProcessor(language, handler);
    r.registerPostProcessor(pp);
    r.registerCodeBlockPostProcessor(language, handler);
    plugin.register(() => {r.unregisterCodeBlockPostProcessor(language); r.unregisterPostProcessor(pp); refreshViewsThatNeedUs(plugin.app, needs, () => false, true);});
}
/** After readiness: re-render only the open notes that need Library (a `library` block, or a preview page), one at a time
 *  when the app is idle. Nothing else is touched. */
let scheduled = false;
type MissingReading = (file: TFile, text: string, reading: HTMLElement) => boolean;
const refreshRequests = new Map<App, Array<{needs: Needs; isDisposed: () => boolean; unloading: boolean; missing?: MissingReading}>>();
/** After readiness, and after unload: re-render only the open notes that need Library (a `library` block, or a preview
 *  page). Coalesced (the two unload cleanups share one run) and best effort: it can never throw into readiness.
 *  - Reading view: that view's own `rerender(true)`.
 *  - Live Preview: only the admitted editor receives Library's widget refresh effect. Existing Library blocks
 *    manage their own readiness. Rebuilding a leaf or invoking the workspace listeners would redraw other notes. */
export function refreshViewsThatNeedUs(app: App, needs: Needs, isDisposed: () => boolean, unloading = false, missing?: MissingReading): void {
    const requests = refreshRequests.get(app) ?? [];
    requests.push({needs, isDisposed, unloading, missing});
    refreshRequests.set(app, requests);
    if (scheduled) return;
    scheduled = true;
    const idle = (fn: () => void) => {const w = window as unknown as {requestIdleCallback?: (cb: () => void, o?: {timeout: number}) => number}; if (w.requestIdleCallback) w.requestIdleCallback(fn, {timeout: 1500}); else window.setTimeout(fn, 50);};
    try {
        idle(() => {
            scheduled = false;
            const pending = [...refreshRequests]; refreshRequests.clear();
            // Coalesce the work, not the predicates: early processors can need no redraw,
            // while later unregister callbacks must remove their stale Reading sections.
            for (const [target, batch] of pending) {
                const active = batch.filter(request => !request.isDisposed());
                if (active.length) void refreshNow(target, (text, path) => active.some(request => !request.isDisposed() && request.needs(text, path)), () => active.every(request => request.isDisposed()), active.some(request => request.unloading),
                    (file, text, reading) => active.some(request => !request.isDisposed() && request.missing?.(file, text, reading))).catch(error => {reportError('runtime', error);});
            }
        });
    } catch {scheduled = false; refreshRequests.clear();}
}
async function refreshNow(app: App, needs: Needs, isDisposed: () => boolean, unloading: boolean, missing: MissingReading): Promise<void> {
    const openLeaves = () => typeof app.workspace?.getLeavesOfType === 'function' ? app.workspace.getLeavesOfType('markdown') : [];
    for (const leaf of openLeaves()) {
        if (isDisposed()) return;
        const view = leaf.view;
        if (!(typeof MarkdownView === 'function' && view instanceof MarkdownView) || !view.file) continue;
        const file = view.file, path = file.path;
        if (isTrackingNote(app, file)) continue;
        const mode = view.getMode(), container = view.containerEl;
        const reading = mode === 'preview' ? readingContainer(view) : null;


        const bases = Boolean(container.querySelector(`.library-bases-view:not([data-library-run="${LIBRARY_RUN}"])`));
        // ready-after-reload: the same rule for a Reading section or header an earlier run drew (or one with no stamp). The
        // unloading redraw left it without this run's work (raw dates, no controls), so the view redraws once after ready.
        const stale = !unloading && Boolean(reading?.querySelector(`[data-library-section]:not([data-library-run="${LIBRARY_RUN}"]), .library-auto-header:not([data-library-run="${LIBRARY_RUN}"])`));
        const editor = mode === 'source' ? editorViewOf(view) : null;
        const text = editor?.state.doc.toString() ?? await app.vault.cachedRead(file);
        if (isDisposed()) return;
        if (leaf.view !== view || view.file !== file || file.path !== path || view.containerEl !== container
            || view.getMode() !== mode || (mode === 'preview' && readingContainer(view) !== reading)
            || !openLeaves().some(open => open.view === view) || isTrackingNote(app, file) || hasTrackingSource(text)) continue;
        if (reading && missing(file, text, reading)) {rerenderReading(view); continue;}
        if (!bases && !stale && !needs(text, path)) continue;
        if ((bases || stale) && mode === 'preview') {rerenderReading(view); continue;}





        if (mode === 'preview') {
            const el = reading, drawnByThisRun = el?.querySelector(`[data-library-section][data-library-run="${LIBRARY_RUN}"]`);
            const undrawn = path.startsWith('Library/') ? !drawnByThisRun : !el?.querySelector('.library-ui, [data-library-section]');
            if (unloading || !el || el.querySelector('pre > code.language-library') || undrawn) rerenderReading(view);
        } else if (editor && editorViewOf(view) === editor) refreshLiveEditor(editor);
    }
}
