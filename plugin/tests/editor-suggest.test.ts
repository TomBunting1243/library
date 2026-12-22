import {afterEach, describe, expect, it, vi} from 'vitest';
import type {App, Editor, EditorPosition, EditorSuggestContext, TFile} from 'obsidian';
import {createMockApp, installObsidianDom, TFile as MockFile, TFolder as MockFolder} from './obsidian-mock';
import {LibraryEditorSuggest, libraryLink, lensSuggestions, lensTrigger, linkingTrigger, rankLibraryRows, type IndexedSuggestionRow, type LibraryEditorSuggestion, type SuggestionIndex} from '../src/editor-suggest';

vi.mock('obsidian', async importOriginal => {
    const actual = await importOriginal<Record<string, unknown>>();
    class EditorSuggest {
        context: EditorSuggestContext | null = null;
        containerEl = document.createElement('div');
        instructions: unknown[] = [];
        closed = 0;
        constructor(public app: App) {}
        setInstructions(instructions: unknown[]) {this.instructions = instructions;}
        trigger(cursor: EditorPosition, editor: Editor, file: TFile | null) {
            const owner = this as unknown as {onTrigger(cursor: EditorPosition, editor: Editor, file: TFile | null): unknown};
            return owner.onTrigger(cursor, editor, file);
        }
        close() {this.closed++;}
    }
    return {...actual, EditorSuggest};
});
installObsidianDom();
afterEach(() => vi.useRealTimers());
function entry(title: string, mtime = 1, medium: IndexedSuggestionRow['medium'] = 'movie', fm: Record<string, unknown> = {}): IndexedSuggestionRow {
    const folder = {movie: 'Movies', tv: 'TV', book: 'Books', game: 'Video Games'}[medium];
    const file = new MockFile(`Library/${folder}/${title}.md`); file.stat.mtime = mtime;
    return {medium, row: {file: file as unknown as TFile, title, year: 1995, frontmatter: {...fm}, status: fm.Status ?? 'Queue'}};
}
function editor(text: string) {
    const lines = text.split('\n'), replaceRange = vi.fn();
    return {lines, replaceRange, value: {getLine: (i: number) => lines[i], lineCount: () => lines.length, replaceRange} as unknown as Editor, cursor: {line: lines.length - 1, ch: lines.at(-1)!.length}};
}
function fixture(rows: IndexedSuggestionRow[], mobile = false) {
    const h = createMockApp(); Object.assign(h.raw.workspace, {containerEl: document.createElement('div')});
    const listeners = new Set<(paths: string[]) => void>();
    const index = {isReady: true, readwise: vi.fn(() => {throw new Error('Attempted to access Reader');}), rows: vi.fn(medium => rows.filter(row => row.medium === medium).map(row => row.row)), on: (_name, fn) => {listeners.add(fn); return () => {listeners.delete(fn);};}} satisfies SuggestionIndex & {readwise: unknown};
    const previewRows = vi.fn(() => [] as IndexedSuggestionRow[]);
    const images = {display: vi.fn(() => 'resource:cover')};
    const view = new LibraryEditorSuggest(h.app, index, {isMobile: () => mobile, previewRows, images});
    function query(text = '@he') {
        const e = editor(text), t = view.onTrigger(e.cursor, e.value, null)!;
        const context = {...t, editor: e.value, file: rows[0]?.row.file} as EditorSuggestContext; view.context = context;
        return {e, t, suggestions: view.getSuggestions(context)};
    }
    return {...h, index, listeners, previewRows, images, view, query, changed: (paths = rows.map(entry => entry.row.file.path)) => listeners.forEach(fn => fn(paths))};
}
    it('uses plural book credits as a fallback for Search and @ links', () => {
        const plural = {Authors: ['[[People/Writer|Sample Writerly]]']};
        const book = entry('Sample Book', 1, 'book', plural);
        const h = fixture([book, entry('Other', 2, 'book', {...plural, Author: 'Someone Else'}), entry('Movie', 3, 'movie', plural)]);
        try {
            for (const query of ['writerly', 'kind:book writerly', 'kind:book author:"Sample Writerly"']) {
                expect(h.view.searchAll(query).map(hit => hit.row.title)).toEqual(['Sample Book']);
            }
            const {e, t, suggestions} = h.query('@Writerly');
            expect(suggestions).toHaveLength(1);
            h.view.selectSuggestion(suggestions[0], new KeyboardEvent('keydown', {key: 'Enter'}));
            expect(e.replaceRange).toHaveBeenCalledWith('[[Library/Books/Sample Book.md|Sample Book]]', t.start, t.end);
        } finally {h.view.dispose();}
    });
describe('Review grade searches', () => {
    it.each(['movie', 'tv', 'book', 'game'] as const)('matches the %s review control, saved query and global search', async medium => {
        const {gradeQuery, renderReviewLine, reviewFacts} = await import('../src/review-line');
        const {parse, run, serialize} = await import('../src/lens');
        const {schema} = await import('../src/media-lens-schemas');
        const records = ['A-', 'A', 91, undefined].map((Rating, i) => entry('Title ' + i, i, medium, {Rating, 'IGDB Rating': i ? 91 : 72}));
        const h = fixture(records);
        try {
            const host = document.createElement('div'), open = vi.fn();
            renderReviewLine(host, reviewFacts({Rating: 'A-'}, medium === 'tv' ? 'tv-show' : medium), open);
            host.querySelector('button')!.click();
            const query = gradeQuery(medium, 'A-');
            expect(open).toHaveBeenCalledWith(query);
            expect(h.view.searchAll(query).map(result => result.row.title)).toEqual(['Title 0']);
            const definition = schema(medium);
            const saved = serialize(parse(query.slice(query.indexOf(' ') + 1), definition), definition);
            expect(run(records.map(item => item.row), parse(saved, definition), definition).items).toEqual([records[0].row]);
            if (medium === 'game') expect(h.view.searchAll('kind:game rating:>=90').map(hit => hit.row.title)).toEqual(['Title 1', 'Title 2', 'Title 3']);
        } finally {h.view.dispose();}
    });
});

it('keeps scoped completions inside the current index even with a legacy preview host', () => {
    const h = fixture([entry('Helm'), entry('Here'), entry('Hero', 1, 'movie', {jack_preview_of: 'Other.md'})]);
    Object.assign(h.index, {scopedFolderPath: () => 'Library/Movies', isScopedMember: (_medium: string, file: TFile) => file.basename !== 'Here'});
    h.previewRows.mockReturnValue([entry('Hearth')]);
    expect(h.query('@he').suggestions).toHaveLength(1);
    expect(h.previewRows).not.toHaveBeenCalled();
    Object.assign(h.index, {scopedFolderPath: () => null});
    expect(h.query('@he').suggestions).toHaveLength(0);
    h.view.dispose();
});
