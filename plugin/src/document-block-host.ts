import {MarkdownView, editorInfoField, editorLivePreviewField, type App, type MarkdownPostProcessorContext, type TFile} from 'obsidian';
import type {DocumentBlockRange} from './document-blocks';
import {editorViewOf} from './host-seams';

const excluded = '.markdown-embed, .internal-embed, .popover, blockquote, li, details, .callout, [data-library-plain]';

// Obsidian can retain a Reading section (and its original line numbers)
// across a Properties edit. Only reuse a position verified for this child,
// this pane and this exact Markdown body. Never carry it across a body edit.
export interface ReadingAnchor {
    verified?: {view: MarkdownView; body: string; line: number; block: string};
}

function bodyPosition(source: string) {
    const normal = source.replace(/\r\n/gu, '\n');
    const header = /^\uFEFF?---\n[\s\S]*?\n---(?:\n|$)/u.exec(normal)?.[0] ?? '';
    return {body: normal.slice(header.length), offset: header.split('\n').length - 1};
}

interface Snapshot {
    text: string;
    current(): boolean;
    contains(range: DocumentBlockRange): boolean;
}

/** Resolve the particular pane that owns this native fence. Its current editor
 * is the source of truth while typing, including unsaved metadata and tables. */
export function documentBlockSnapshot(app: App, el: HTMLElement, file: TFile, ctx: MarkdownPostProcessorContext, anchor: ReadingAnchor): Snapshot | null {
    if (!el.isConnected || el.closest(excluded)) return null;
    const view = app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
        .find(candidate => candidate instanceof MarkdownView && candidate.file === file
            && candidate.containerEl.contains(el));
    if (!(view instanceof MarkdownView)) return null;
    const path = file.path, mode = view.getMode();
    const currentPane = () => el.isConnected && !el.closest(excluded) && view.file === file
        && view.getMode() === mode && ctx.sourcePath === path && view.containerEl.contains(el);
    if (mode === 'preview') {
        if (!el.closest('.markdown-reading-view')) return null;
        const info = ctx.getSectionInfo(el);
        const text = view.getViewData();
        const here = bodyPosition(text);
        const section = info && (info.text === text ? here : bodyPosition(info.text));
        const previous = anchor.verified;
        if (previous && (previous.view !== view || previous.body !== here.body)) anchor.verified = undefined;
        return {text, current: () => currentPane() && view.getViewData() === text,
            contains: range => {
                const line = range.line - here.offset;
                if (anchor.verified?.block === range.block && anchor.verified.line === line) return true;
                if (!info || !section || section.body !== here.body) return false;
                const original = section.offset + line;
                if (original < info.lineStart || original + 2 > info.lineEnd) return false;
                anchor.verified = {view, body: here.body, line, block: range.block};
                return true;
            }};
    }
    const editor = editorViewOf(view);
    if (!editor?.contentDOM.contains(el) || editor.state.field(editorLivePreviewField, false) !== true
        || editor.state.field(editorInfoField, false)?.file !== file) return null;
    const {doc} = editor.state;
    let pos: number;
    try {pos = editor.posAtDOM(el);} catch {return null;}
    return {text: doc.toString(),
        current: () => currentPane() && editor.state.doc === doc && editor.contentDOM.contains(el)
            && editor.state.field(editorLivePreviewField, false) === true
            && editor.state.field(editorInfoField, false)?.file === file,
        contains: range => {
            const first = range.line + 1;
            return pos >= doc.line(first).from && pos <= doc.line(first + 2).to;
        }};
}
