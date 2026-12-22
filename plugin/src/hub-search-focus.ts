import {MarkdownView, type App, type TFile} from 'obsidian';
import type {HubKey} from './hub-sections';

/** Native heading navigation may still be mounting a virtualized search panel.
 * Yield immediately to a later gesture, a different pane, a file swap or teardown. */
export function focusHubSearch(app: App, file: TFile, medium: HubKey, active: () => boolean): void {
    const view = app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.containerEl || view.file !== file) return;
    const root = view.containerEl, mode = view.getMode(), doc = root.ownerDocument, win = doc.defaultView;
    if (!win) return;
    const host = mode === 'preview' ? '.markdown-preview-view' : '.markdown-source-view.is-live-preview';
    const events = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
    let timer: number;
    const stop = () => {
        win.clearTimeout(timer);
        for (const event of events) doc.removeEventListener(event, stop, true);
    };
    const deadline = Date.now() + 3000;
    const check = () => {
        if (!active() || !root.isConnected || view.file !== file || view.getMode() !== mode
            || app.workspace.getActiveViewOfType(MarkdownView) !== view) return stop();
        const inputs = root.querySelectorAll<HTMLInputElement>(host + ' .fp-lens-picker[data-library-search-medium="' + medium + '"] .jp-input:not(.markdown-embed *, :disabled)');
        if (inputs.length === 1 && !inputs[0].closest('[hidden]')) {
            stop();
            inputs[0].focus();
            return;
        }
        if (Date.now() >= deadline || inputs.length > 1) return stop();
        timer = win.setTimeout(check, 50);
    };
    for (const event of events) doc.addEventListener(event, stop, {capture:true, passive:true});
    timer = win.setTimeout(check, 50);
}
