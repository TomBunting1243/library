import {StateField, type EditorState} from '@codemirror/state';
import {Decoration, EditorView, WidgetType, type DecorationSet} from '@codemirror/view';
import {editorInfoField, editorLivePreviewField, type MarkdownPostProcessor} from 'obsidian';
import {searchLine} from './hub-search-heading';
import {isHubContent, isReservedHubPath} from './hub-ownership';

const stockTitle = (path: string) => isReservedHubPath(path) ? path.split('/').pop()?.slice(0, -3) : undefined;
const duplicate = 'library-index-heading';

// Only the stock opening line of a matching index. The second check (CSS)
// requires a rendered overview in this pane, so a failed view keeps its H1.
export const hubTitleProcessor: MarkdownPostProcessor = (el, ctx) => {
    const title = stockTitle(ctx.sourcePath);
    if (!title) return;
    const h1 = el.querySelector(':scope > h1');
    if (!h1) {
        const heading = el.querySelector(':scope > h2[data-heading="Lenses"]');
        const label = heading && [...heading.childNodes].find(node => node.nodeType === 3 && node.nodeValue === 'Lenses');
        if (!label) return;
        const info = ctx.getSectionInfo(el);
        // Preserve the heading node, anchor, folding controls and other plugins' children.
        if (info && searchLine(ctx.sourcePath, info.text, 'Lenses') === info.lineStart) label.nodeValue = 'Search';
        return;
    }
    const info = ctx.getSectionInfo(el);
    h1.classList.toggle(duplicate, !!info && info.lineStart === 0
        && info.text.split(/\r?\n/u, 1)[0] === '# ' + title && isHubContent(ctx.sourcePath, info.text));
};

class SearchHeading extends WidgetType {
    toDOM(view: EditorView): HTMLElement {
        const span = view.dom.ownerDocument.createElement('span');
        span.className = 'cm-header cm-header-2';
        span.textContent = 'Search';
        return span;
    }
    ignoreEvent(): boolean {return false;}
}

function decorate(state: EditorState, movedToStart = false): DecorationSet {
    const path = state.field(editorInfoField, false)?.file?.path;
    if (!path || !state.field(editorLivePreviewField, false)) return Decoration.none;
    const title = stockTitle(path);
    if (!title) return Decoration.none;
    const source = state.doc.toString(), ranges = [];
    const first = state.doc.line(1);
    // A newly opened Live Preview can be focused with an active line at
    // offset zero. Keep that passive selection distinct from moving the
    // caret into the heading, including Home or a jump back to offset zero.
    const editing = state.selection.ranges.some(range => range.from <= first.to && (range.to > 0 || movedToStart));
    if (!editing && first.text === '# ' + title && isHubContent(path, source)) ranges.push(Decoration.line({class: duplicate}).range(0));
    const search = searchLine(path, source, 'Lenses');
    if (search !== undefined) {
        const line = state.doc.line(search + 1);
        if (!state.selection.ranges.some(range => range.from <= line.to && range.to >= line.from))
            ranges.push(Decoration.replace({widget: new SearchHeading()}).range(line.from + 3, line.to));
    }
    return Decoration.set(ranges);
}

export const hubTitleField = StateField.define<DecorationSet>({
    create: decorate,
    update: (value, tr) => tr.docChanged || tr.selection !== undefined
        || tr.startState.field(editorInfoField, false)?.file !== tr.state.field(editorInfoField, false)?.file
        || tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false)
        ? decorate(tr.state, !tr.docChanged && !!tr.selection && (tr.isUserEvent('select') || tr.startState.selection.main.head !== 0)) : value,
    provide: field => EditorView.decorations.from(field),
});
