import {StateField, type EditorState, type StateEffectType} from '@codemirror/state';
import {Decoration, EditorView} from '@codemirror/view';
import {editorInfoField, editorLivePreviewField, type TFile} from 'obsidian';
import {HOME_PATH, isHubContent, isReservedHubPath} from './hub-ownership';
import {splitMediaFrontmatter} from './media-frontmatter';
import {documentSlots} from './review-order';
import {isTrackingFrontmatter, matchesRetainedWriteKind} from './tracking-write-retired';
import {tvNoteKind} from './tv-schema';

const writing = /^writing-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const hide = Decoration.replace({block: true});

/** Only the two delimiters are decorations. Never include newlines or the writing between them. */
export function liveSlotMarkers(refresh: StateEffectType<null>, titleKind: (file: TFile) => string, hubEnabled: (file: TFile) => boolean) {
    function scan(state: EditorState, file: TFile) {
        const {path} = file;
        const hub = isReservedHubPath(path);
        const kind = hub ? '' : titleKind(file);
        if (hub ? path === HOME_PATH || !hubEnabled(file) : !kind) return [];
        const source = state.doc.toString();
        if (!source.includes('<!-- folio-slot:')) return [];
        try {
            if (hub && !isHubContent(path, source)) return [];
            const {body, fm} = hub && !/^\uFEFF?---/u.test(source) ? {body: source, fm: {}} : splitMediaFrontmatter(source);
            if (isTrackingFrontmatter(fm) || Object.hasOwn(fm, 'jack_preview_of')) return [];
            if (!hub && !(kind === 'movie' || kind === 'game' || kind === 'book'
                ? matchesRetainedWriteKind(fm, kind) : tvNoteKind(fm, path) === kind)) return [];
            const offset = source.length - body.length;
            return documentSlots(body).flatMap(({name, start, to}) =>
                writing.test(name) || (!hub && (name === 'review' || name === 'notes' || kind === 'movie' && name === 'stills'
                    || kind === 'game' && name === 'screenshots'))
                    ? [start, to].map(at => {
                        const line = state.doc.lineAt(offset + at);
                        return hide.range(line.from, line.to);
                    }) : []);
        } catch {
            // Incomplete edits and ambiguous pairs stay visible until the source is valid again.
            return [];
        }
    }
    const build = (state: EditorState) => {
        const file = state.field(editorInfoField, false)?.file;
        const markers = file && state.field(editorLivePreviewField, false) === true ? scan(state, file) : [];
        return {file, path: file?.path, markers};
    };
    return StateField.define({
        create: build,
        update: (old, tr) => {
            const file = tr.state.field(editorInfoField, false)?.file;
            return tr.docChanged || file !== old.file || file?.path !== old.path || tr.effects.some(e => e.is(refresh))
                || tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false)
                ? build(tr.state) : old;
        },
        provide: field => EditorView.decorations.compute([field, 'selection'], state => {
            const {markers} = state.field(field);
            return Decoration.set(markers.filter(({from, to}) =>
                !state.selection.ranges.some(r => r.from <= to && r.to >= from)));
        })
    });
}
