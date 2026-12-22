

import {StateField, type Extension, type Range} from '@codemirror/state';
import {Decoration, EditorView, type DecorationSet} from '@codemirror/view';
import {editorLivePreviewField, editorInfoField, type App, type MarkdownPostProcessor, type MarkdownPostProcessorContext} from 'obsidian';
import {foldWhenEmpty, noteLines} from './page-rhythm';
import {isPublicReferenceFile, isReferencePath} from './reference-eligibility';
import {hasTrackingSource, isTrackingFrontmatter, isTrackingNote} from './tracking-write-retired';

// Only complete generated bodies may give way to the shelf. Unknown legacy
// labels and personal Bases stay editable until we know their exact shape.
function generated(lines: readonly string[], first: number, end: number, film: boolean): boolean {
    let i = first;
    const blanks = () => {while (i < end && !lines[i].trim()) i++;};
    const fence = (name: string) => {
        if (i >= end || lines[i].trimEnd() !== '```' + name) return false;
        i++;
        while (i < end && !/^ {0,3}`{3,}\s*$/u.test(lines[i])) i++;
        if (i === end) return false;
        i++;
        blanks();
        return true;
    };
    blanks();
    if (film) return fence('dataview') && i === end;
    if (/^<!-- library-person library [a-f0-9]{64} -->\s*$/u.test(lines[i] ?? '')) {
        i++;
        blanks();
        return (i === end - 1 || fence('base')) && i === end - 1 && lines[i].trimEnd() === '<!-- /library-person library -->';
    }
    if (i === end) return false;
    while (i < end) {
        if (lines[i].trimEnd() !== '### Movie Queue') return false;
        i++;
        blanks();
        if (!fence('base')) return false;
    }
    return true;
}

/** Line ranges (0-based, end exclusive). Only real headings can open or end a section. */
export function hiddenLines(lines: readonly string[], basename: string): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    const note = noteLines(lines.join('\n'));
    let start = 0;
    if (/^\uFEFF?---\s*$/u.test(lines[0] ?? '')) {
        start = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)\s*$/u.test(line)) + 1;
        if (!start) return out;
    }
    const boundary = (i: number) => !note.protected.has(i) && /^ {0,3}#{1,2}(?:[ \t]|$)/u.test(lines[i]);
    for (let i = start; i < lines.length; i++) {
        if (!boundary(i)) continue;
        const title = lines[i].trimEnd();
        if (title === '# ' + basename) out.push([i, i + 1]);
        if (title !== '## In My Library' && title !== '## Filmography') continue;
        let end = i + 1;
        while (end < lines.length && !boundary(end)) end++;
        while (end > i + 1 && !lines[end - 1].trim()) end--;
        if (generated(lines, i + 1, end, title === '## Filmography')) out.push([i, end]);
    }
    return out;
}
/** An empty `## Notes` has nothing to show in Reading view; Live Preview keeps it, as the place to write. */
export function emptyNotes(lines: readonly string[]): number {
    const at = lines.findIndex(l => /^## Notes\s*$/u.test(l));
    if (at < 0) return -1;
    const next = lines.slice(at + 1).find(l => l.trim() && l.trim() !== '---');
    return next === undefined || /^#{1,2} /u.test(next) ? at : -1;
}
/** The `##` heading a line sits under, if it's a section whose empty Base folds away. */
export function foldableSection(lines: readonly string[], line: number): string {
    for (let i = line - 1; i >= 0; i--) {const m = /^## (.+?)\s*$/u.exec(lines[i]); if (m) return ['Articles about', 'Articles by', 'Books'].includes(m[1]) ? m[1] : '';}
    return '';
}
export function referenceBodyProcessor(app?: App) {
    const processor: MarkdownPostProcessor = (el: HTMLElement, ctx: MarkdownPostProcessorContext): void => {
        if (!isReferencePath(ctx.sourcePath) || isTrackingFrontmatter(ctx.frontmatter ?? undefined)) return;
        const file = app?.vault.getFileByPath(ctx.sourcePath);
        if (!app || !file || !isPublicReferenceFile(app, file) || isTrackingNote(app, file)) return;
        const info = ctx.getSectionInfo(el);
        if (!info || hasTrackingSource(info.text)) return;
        const basename = ctx.sourcePath.split('/').pop()!.replace(/\.md$/u, '');
        const lines = info.text.split('\n');
        if (hiddenLines(lines, basename).some(([from, to]) => info.lineStart >= from && info.lineStart < to) || emptyNotes(lines) === info.lineStart) {el.addClass('library-section-hidden'); return;}
        const section = /^```base/u.test(lines[info.lineStart] ?? '') ? foldableSection(lines, info.lineStart) : '';
        if (section) foldWhenEmpty(el, 'h2', section);
    };
    // Yield duplicate sections before asynchronous Bases/Dataview processors can paint them.
    processor.sortOrder = -1000;
    return processor;
}
export const referenceBodyField: Extension = StateField.define<DecorationSet>({
    create: state => decorate(state),
    update: (value, tr) => tr.docChanged || tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false)
        ? decorate(tr.state) : value,
    provide: field => EditorView.decorations.compute([field, 'selection'], state =>
        state.field(field).update({filter: (from, to) =>
            !state.selection.ranges.some(range => range.from <= to && range.to >= from)})),
});
function decorate(state: EditorView['state']): DecorationSet {
    // An embedded reference renderer need not have a Markdown editor mode.
    if (state.field(editorLivePreviewField, false) === false) return Decoration.none;
    const info = state.field(editorInfoField, false), file = info?.file;
    if (!file || !info.app || !isPublicReferenceFile(info.app, file) || isTrackingNote(info.app, file)) return Decoration.none;
    const source = state.doc.toString();
    if (hasTrackingSource(source)) return Decoration.none;
    const lines = source.split('\n'), ranges: Array<Range<Decoration>> = [];
    for (const [from, to] of hiddenLines(lines, file.basename)) ranges.push(Decoration.replace({block: true}).range(state.doc.line(from + 1).from, state.doc.line(to).to));
    return Decoration.set(ranges, true);
}
