


import {MarkdownPreviewRenderer, MarkdownView, type App, type MarkdownPostProcessor, type MarkdownPostProcessorContext, type TFile} from 'obsidian';
import type {EditorView} from '@codemirror/view';

/** The Obsidian version these seams were last checked against. */
export const HOST_CHECKED = '1.10';

// ── Other plugins (app.plugins). No public API finds another plugin; without the registry, Library acts as if it's absent.
type Plugins = {getPlugin?(id: string): unknown; plugins?: Record<string, unknown>};
const pluginsOf = (app: App): Plugins | undefined => (app as App & {plugins?: Plugins}).plugins;
/** An enabled plugin's instance, or null (not installed, disabled, or no registry on this Obsidian). */
export function pluginById<T = unknown>(app: App, id: string): T | null {
    const plugins = pluginsOf(app);
    const found = typeof plugins?.getPlugin === 'function' ? plugins.getPlugin(id) : plugins?.plugins?.[id];
    return (found ?? null) as T | null;
}
/** Templater's runtime (its `templater` object), or null. */
export const templaterOf = <T = unknown>(app: App): T | null => pluginById<{templater?: T}>(app, 'templater-obsidian')?.templater ?? null;

// ── Commands (app.commands). The public API registers commands but can't run another plugin's; without it, nothing runs.
type Commands = {commands?: Record<string, unknown>; findCommand?(id: string): unknown; executeCommandById?(id: string): boolean};
const commandsOf = (app: App): Commands | undefined => (app as App & {commands?: Commands}).commands;
/** Whether a command with this id exists. */
export function hasCommand(app: App, id: string): boolean {
    const commands = commandsOf(app);
    return typeof commands?.findCommand === 'function' ? Boolean(commands.findCommand(id)) : Boolean(commands?.commands?.[id]);
}
/* Probe optional menu actions without invoking a command or its callbacks. */
export function canRunCommand(app: App, id: string): boolean {
    try {return typeof commandsOf(app)?.executeCommandById === 'function' && hasCommand(app, id);}
    catch {return false;}
}
/** Run a command by id; false when it doesn't exist or this Obsidian can't run commands from a plugin. */
export function runCommand(app: App, id: string): boolean {
    const commands = commandsOf(app);
    if (!hasCommand(app, id) || typeof commands?.executeCommandById !== 'function') return false;
    return commands.executeCommandById(id) !== false;
}

// ── An editor's CodeMirror view (editor.cm). Public fallback: none, so callers skip what needs it.
/** The CodeMirror view behind a markdown leaf's editor, or null. */
export function editorViewOf(view: unknown): EditorView | null {
    const cm = (view as {editor?: {cm?: unknown}} | null)?.editor?.cm as EditorView | undefined;
    return cm && typeof cm.dispatch === 'function' ? cm : null;
}
/** Whether an editor is mid-composition (an IME), from CodeMirror's state; false when it can't be read. */
export function editorComposing(editor: unknown): boolean {
    const cm = (editor as {cm?: {composing?: boolean; view?: {composing?: boolean}}} | null)?.cm;
    return Boolean(cm?.composing || cm?.view?.composing);
}

// ── Quiet post-processor registration (MarkdownPreviewRenderer's statics). Plugin.registerMarkdownPostProcessor broadcasts
//    `post-processor-change`, re-rendering every open note (~400 ms at enable); these make the same registration without it.
//    Public fallback: the Plugin methods (callers check `quietRenderer()`).
export type QuietRenderer = {
    registerPostProcessor(pp: MarkdownPostProcessor, sortOrder?: number): void;
    unregisterPostProcessor(pp: MarkdownPostProcessor): void;
    createCodeBlockPostProcessor(language: string, handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => Promise<unknown> | void): MarkdownPostProcessor;
    registerCodeBlockPostProcessor(language: string, handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => Promise<unknown> | void): void;
    unregisterCodeBlockPostProcessor(language: string): void;
};
/** The renderer's static registration calls, or null when this Obsidian lacks any of them. */
export function quietRenderer(renderer: unknown = MarkdownPreviewRenderer): QuietRenderer | null {
    const r = renderer as Partial<QuietRenderer> | null | undefined;
    return r && typeof r.registerPostProcessor === 'function' && typeof r.unregisterPostProcessor === 'function' && typeof r.createCodeBlockPostProcessor === 'function' && typeof r.registerCodeBlockPostProcessor === 'function' && typeof r.unregisterCodeBlockPostProcessor === 'function' ? r as QuietRenderer : null;
}

// ── Reading view (view.previewMode). Public fallback: rebuild the leaf's view, only when a re-render is really needed.
/** Re-render a Reading view in place; falls back to rebuilding its leaf. */
export function rerenderReading(view: MarkdownView): void {
    const preview = (view as {previewMode?: {rerender?(full?: boolean): void}}).previewMode;
    if (typeof preview?.rerender === 'function') {preview.rerender(true); return;}
    void (view.leaf as {rebuildView?(): Promise<void>} | undefined)?.rebuildView?.();
}
/** The Reading view's rendered container (its sections), or the view's reading element from the DOM. */
export function readingContainer(view: MarkdownView): HTMLElement | null {
    return (view as {previewMode?: {containerEl?: HTMLElement}}).previewMode?.containerEl ?? view.containerEl.querySelector<HTMLElement>('.markdown-reading-view');
}

// ── A note about to load into its markdown view (MarkdownView.prototype.onLoadFile: public, but not an event). Obsidian
//    paints a note's header before its cssclasses arrive, and file-open fires after that paint; wrapping the load lets Library
//    act first. Public fallback: none (callers keep their later paths). Returns the unwrap.
export function beforeMarkdownLoad(run: (view: MarkdownView, file: TFile) => void, proto: unknown = MarkdownView.prototype): () => void {
    const p = proto as {onLoadFile?: (this: MarkdownView, file: TFile) => Promise<void>} | null | undefined;
    const original = p?.onLoadFile;
    if (!p || typeof original !== 'function') return () => undefined;
    const wrapped = function (this: MarkdownView, file: TFile): Promise<void> {
        try {run(this, file);} catch {/* the load goes on without Library */}
        return original.call(this, file);
    };
    p.onLoadFile = wrapped;
    return () => {if (p.onLoadFile === wrapped) p.onLoadFile = original;};
}

// ── CodeMirror's DOM (class names of Live Preview's editor), shared here so a rename is one edit.
export const CM_EDITOR = '.cm-editor';
export const CM_SCROLLER = '.cm-scroller';
export const CM_LIVE_SIZER = '.markdown-source-view.is-live-preview .cm-sizer';
/** The same sizer as a note loads: Live Preview's class arrives later. */
export const CM_SIZER = '.markdown-source-view .cm-sizer';
export const CM_CONTENT_CONTAINER = ':scope > .cm-contentContainer';


// ── Bases have no public navigation-entry callback (checked on 1.16.1).
// Observe just the adjacent entries in this leaf. Never touch the stacks or
// change an entry. The public fallback is Obsidian's own position on Back.
export function adjacentNavigation(leaf: import('obsidian').WorkspaceLeaf) {
    type Entry = {state?: {state?: {file?: unknown}}};
    try {
        const history = (leaf as {history?: {backHistory?: Entry[]; forwardHistory?: Entry[]}}).history;
        if (!history || !Array.isArray(history.backHistory) || !Array.isArray(history.forwardHistory)) return;
        const back = history.backHistory, next = history.forwardHistory.at(-1);
        return {
            history, depth: back.length, top: back.at(-1), below: back.at(-2),
            previousFile: back.at(-1)?.state?.state?.file, nextFile: next?.state?.state?.file, next
        };
    } catch {
        // Unknown or retired host.
        return;
    }
}
