import {bindWishlist} from '../src/wishlist';
import {beforeEach, expect, it, vi} from 'vitest';
import {DocumentEditor, moveTemplateSpan} from '../src/document-editor';
import {parseTemplate, stockTemplate, wrapWriting} from '../src/document-template';
import {createMockApp, installObsidianDom} from './obsidian-mock';

const actions = vi.hoisted(() => ({
    eligibleNotes: vi.fn(), exampleNote: vi.fn(), previewBatch: vi.fn(), saveTemplate: vi.fn(),
    undoToast: vi.fn(),
}));
vi.mock('../src/document-actions', () => actions);
vi.mock('../src/document-batch', () => actions);
vi.mock('../src/undo-toast', () => ({undoToast: actions.undoToast}));
vi.mock('../src/mobile-sheet', () => ({
    bindOwnedRoot: vi.fn(),
    MobileTaskModal: class {
        modalEl = document.body.createDiv();
        contentEl = this.modalEl.createDiv({cls: 'modal-content'});
        // Obsidian's desktop Modal constructor owns a writable isOpen flag.
        constructor(readonly app: unknown) {Object.assign(this, {isOpen: false});}
        setTitle(title: string) {this.modalEl.createEl('h2', {text: title});}
        open() {
            Object.assign(this, {selection: document.getSelection()});
            (this as unknown as DocumentEditor).onOpen();
        }
        close() {
            this.modalEl.remove();
            (this as unknown as DocumentEditor).onClose();
        }
    },
}));

const select = (root: Element, key: string) => root.querySelector<HTMLSelectElement>(`select[data-fd-control="${key}"]`)!;
const control = (root: Element, key: string) => root.querySelector<HTMLButtonElement>(`button[data-fd-control="${key}"]`)!;
const tab = (root: Element, key: string) => root.querySelector<HTMLButtonElement>(`[data-fd-value="${key}"]`)!;
const choose = (selectEl: HTMLSelectElement, value: string) => {
    selectEl.value = value;
    selectEl.dispatchEvent(new Event('change'));
};

beforeEach(() => {
    installObsidianDom();
    document.body.replaceChildren();
    Object.values(actions).forEach(action => action.mockReset());
});

function setup(body?: string, markdownOnlyNewNotes = false) {
    const mock = createMockApp();
    const settings = body !== undefined ? {documentTemplates: {movie: {version: 1, revision: 1, body}}} : {};
    const index = {isReady: true, isMediaPending: vi.fn((_medium: string) => false)};
    const plugin = {app: mock.app, index, disposed: false, settings: Object.assign(settings, {markdownOnlyNewNotes})};
    const opener = document.body.createEl('button', {text: 'Arrange…'});
    const editor = new DocumentEditor(plugin as never, () => opener);
    editor.open();
    return {editor, root: editor.modalEl, opener, mock, settings, index};
}

it('preserves each separator and authored Markdown bytes during span moves', () => {
    const writing = wrapWriting('## My writing\r\nLine two.');
    const text = '{{ block:quick-note }}\r\n\r\n{{ block:summary }}\r\n \r\n' + writing + '\r\n\r\n\r\n{{ block:details }}\r\n';
    const parts = parseTemplate('movie', text);
    const moved = moveTemplateSpan(text, parts, 2, 3);
    expect(moved).toBe('{{ block:quick-note }}\r\n\r\n{{ block:summary }}\r\n \r\n{{ block:details }}\r\n\r\n\r\n' + writing + '\r\n');
    expect(parseTemplate('movie', moved).map(part => part.id)).toEqual(['quick-note', 'summary', 'details', undefined]);
});

it('reorders with keyboard controls, keeps focus on the moved row and saves only on request', async () => {
    const initial = stockTemplate('movie');
    const {root, settings} = setup(initial);
    const old = settings.documentTemplates!.movie;
    expect(control(root, 'down-1')).toBeNull();
    expect(control(root, 'up-2').disabled).toBe(true);
    control(root, 'down-2').focus();
    control(root, 'down-2').click();
    expect(actions.saveTemplate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(control(root, 'down-3'));
    expect(root.querySelector('.folio-sr')?.textContent).toContain('moved to position 4');
    const moved = moveTemplateSpan(initial, parseTemplate('movie', initial), 2, 3);
    actions.saveTemplate.mockImplementation(async () => {
        settings.documentTemplates!.movie = {...old, revision: 2, body: moved};
    });
    control(root, 'save').click();
    await vi.waitFor(() => expect(root.textContent).toContain('Saved for new notes.'));
    expect(actions.saveTemplate).toHaveBeenCalledWith(expect.anything(), 'movie', moved, old);
    expect(actions.previewBatch).not.toHaveBeenCalled();
});

it('shows an unconfirmed save without repeating the raw error or dropping the draft', async () => {
    const {root} = setup(stockTemplate('movie'));
    const first = control(root, 'down-2');
    first.click();
    actions.saveTemplate.mockRejectedValueOnce(new Error('PRIVATE adapter error'));
    control(root, 'save').click();
    await vi.waitFor(() => expect(root.textContent).toContain('Library couldn’t confirm the save. Keep a copy of your changes and reopen Note templates to check.'));
    expect(root.textContent).not.toContain('PRIVATE');
    expect(root.textContent).toContain('Unsaved changes');
    expect(control(root, 'save').disabled).toBe(false);
    expect(actions.saveTemplate).toHaveBeenCalledOnce();
    expect(actions.previewBatch).not.toHaveBeenCalled();
});

it('keeps unsupported writing through close confirmation and returns to the opener on discard', () => {
    const {root, editor, opener} = setup();
    expect(tab(root, 'markdown')).toBeNull();
    control(root, 'add-writing').click();
    const area = root.querySelector('textarea')!;
    expect(document.activeElement).toBe(area);
    expect(control(root, 'writing-done').disabled).toBe(true);
    area.value = '<script>alert(1)</script>';
    area.dispatchEvent(new Event('input'));
    control(root, 'writing-done').click();
    expect(area.getAttribute('aria-invalid')).toBe('true');
    editor.close();
    expect(root.isConnected).toBe(true);
    control(root, 'keep-editing').click();
    expect(root.querySelector('textarea')?.value).toBe('<script>alert(1)</script>');
    editor.close();
    control(root, 'discard').click();
    expect(root.isConnected).toBe(false);
    expect(document.activeElement).toBe(opener);
});

it('adds adjacent writing, edits in place, confirms removal and keeps the draft through a canceled switch', async () => {
    const initial = stockTemplate('movie');
    const {root} = setup(initial);
    const index = parseTemplate('movie', initial).length;
    const write = (value: string) => {
        const area = root.querySelector('textarea')!;
        area.value = value;
        area.dispatchEvent(new Event('input'));
        control(root, 'writing-done').click();
    };
    control(root, 'add-writing').click();
    write('## First');
    expect(document.activeElement).toBe(control(root, 'writing-' + index));
    control(root, 'add-writing').click();
    write('Second');
    control(root, 'writing-' + index).click();
    expect(root.querySelector('textarea')?.value).toBe('## First');
    write('## Revised');
    control(root, 'writing-' + (index + 1)).click();
    control(root, 'remove-writing').click();
    control(root, 'cancel-remove').click();
    expect(root.querySelector('textarea')?.value).toBe('Second');
    control(root, 'remove-writing').click();
    control(root, 'confirm-remove').click();
    choose(select(root, 'kind'), 'book');
    control(root, 'keep-editing').click();
    expect(select(root, 'kind').value).toBe('movie');
    expect(control(root, 'writing-' + index).textContent).toContain('## Revised');
    expect(control(root, 'writing-' + (index + 1))).toBeNull();
    expect(actions.saveTemplate).not.toHaveBeenCalled();
    control(root, 'save').click();
    await vi.waitFor(() => expect(actions.saveTemplate).toHaveBeenCalledOnce());
    expect(parseTemplate('movie', actions.saveTemplate.mock.calls[0][2])[index].writing).toBe('## Revised');
});

const input = (root: Element, key: string) => root.querySelector<HTMLInputElement>(`input[data-fd-control="${key}"]`)!;
const choices = (root: Element) => Array.from(root.querySelectorAll<HTMLInputElement>('.library-document-choice input'));

it('pins both sections and changes only the selected marker, with hidden and empty sections above inert source', () => {
    const initial = '{{ block:quick-note }}\r\n\r\n{{ block:summary }}\r\n\r\n' + wrapWriting('My text.');
    const {root} = setup(initial);
    expect(root.classList.contains('library-kit')).toBe(true);
    expect(select(root, 'kind').classList.contains('dropdown')).toBe(true);
    expect(input(root, 'show-summary').closest('.folio-layout-row')?.querySelector('.library-document-hint')?.textContent)
        .toBe('Hiding a section keeps its text in the note.');
    expect(input(root, 'show-quick-note').checked).toBe(true);
    expect(input(root, 'show-summary').checked).toBe(true);
    expect(root.querySelectorAll('.library-document-pin')).toHaveLength(2);
    input(root, 'show-summary').click();
    expect(document.activeElement).toBe(input(root, 'show-summary'));
    expect(input(root, 'show-summary').checked).toBe(false);
    actions.exampleNote.mockReturnValue({writing: new Map([[parseTemplate('movie',initial)[2].key, 'My text.']]), hidden: ['Summary'], empty: ['Notes'], content: '<img>\nSummary text'});
    tab(root, 'preview').click();
    expect(actions.exampleNote).toHaveBeenCalledWith('movie', initial.replace('summary', 'summary hidden'), false);
    expect(root.textContent).toContain('Hidden in this example · Summary');
    expect(root.textContent).toContain('1 empty section in this example');
    const preview = root.querySelector('.library-document-example')!;
    expect(preview.previousElementSibling?.textContent).toBe('Example layout · Movie');
    expect(preview.textContent).toBe('Quick noteMy text.');
    expect(root.querySelector('details')?.open).toBe(false);
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('pre')!.textContent).toBe('<img>\nSummary text');
    tab(root, 'arrange').click();
    input(root, 'show-summary').click();
    expect(control(root, 'save').disabled).toBe(true);
    choose(select(root, 'kind'), 'tv-season');
    expect(input(root, 'show-summary').getAttribute('aria-label')).toBe('Show Season overview');
});

it('preserves filtered choices through Back and requires fresh conflict acknowledgment before a one-use batch', async () => {
    const {root, mock} = setup();
    const files = ['One', 'Two', 'Three', 'Four'].map(name => mock.addFile('Media/' + name + '.md', 'before'));
    const rows = files.map(({path}, i) => ({path, status: ['ready', 'ready', 'unchanged', 'skipped'][i],
        before: '<b>before</b>', after: 'after', changes: ['Reorder sections'], preserved: ['Family stories'], reason: i === 3 ? 'Missing heading' : undefined}));
    const undo = vi.fn(async () => ({rows: rows.map((r, i) => i < 2 ? {...r, status: 'undone'} : r)}));
    const apply = vi.fn(async () => ({rows: rows.map((r, i) => i < 2 ? {...r, status: 'written'} : r), undo}));
    actions.eligibleNotes.mockReturnValue(files);
    actions.previewBatch.mockResolvedValue({rows, apply});
    control(root, 'down-2').click();
    control(root, 'choose-note').click();
    expect(control(root, 'check-note').disabled).toBe(true);
    for (const box of choices(root)) box.click();
    const filter = input(root, 'filter-notes');
    filter.focus();
    filter.value = 'none';
    filter.dispatchEvent(new Event('input'));
    expect(document.activeElement).toBe(filter);
    expect(root.textContent).toContain('No matches.');
    expect(root.textContent).toContain('4 selected');
    control(root, 'check-note').click();
    await vi.waitFor(() => expect(control(root, 'apply-note')).toBeTruthy());
    expect(actions.previewBatch).toHaveBeenCalledWith(expect.anything(), 'movie', files, expect.any(String), expect.any(Function), expect.any(Object));
    expect(root.textContent).toContain('2 ready · 1 unchanged · 1 conflict');
    expect(root.textContent).toContain('Library keeps your writing and properties. It won’t add text from the template.');
    expect(root.textContent).toContain('Missing heading');
    expect(root.querySelectorAll('details[open]')).toHaveLength(0);
    expect(root.textContent).toContain('Keep “Family stories” unchanged');
    expect(root.querySelector('pre')).toBeNull();
    const summaries = root.querySelectorAll('summary');
    summaries[0].click();
    await vi.waitFor(() => expect(Array.from(root.querySelectorAll('pre'), node => node.textContent)).toEqual(['<b>before</b>', 'after']));
    summaries[1].click();
    await vi.waitFor(() => expect(root.querySelectorAll('details[open]')).toHaveLength(1));
    expect(root.querySelectorAll('pre')).toHaveLength(2);
    summaries[1].click();
    await vi.waitFor(() => expect(root.querySelector('pre')).toBeNull());
    expect(control(root, 'apply-note').disabled).toBe(true);
    input(root, 'skip-conflicts').click();
    control(root, 'review-back').click();
    expect(input(root, 'filter-notes').value).toBe('none');
    expect(choices(root).every(box => box.checked)).toBe(true);
    control(root, 'check-note').click();
    await vi.waitFor(() => expect(control(root, 'apply-note')).toBeTruthy());
    expect(control(root, 'apply-note').disabled).toBe(true);
    expect(apply).not.toHaveBeenCalled();
    input(root, 'skip-conflicts').click();
    const submit = control(root, 'apply-note');
    expect(submit.textContent).toContain('Apply to 2 notes');
    submit.click();
    submit.click();
    expect(submit.disabled).toBe(true);
    await vi.waitFor(() => expect(root.textContent).toContain('2 updated · 2 skipped'));
    expect(apply).toHaveBeenCalledOnce();
    control(root, 'undo-note').click();
    await vi.waitFor(() => expect(root.textContent).toContain('2 undone · 2 skipped'));
    expect(undo).toHaveBeenCalledOnce();
    expect(control(root, 'undo-note')).toBeNull();
    control(root, 'done').click();
    expect(root.textContent).toContain('Unsaved changes');
    expect(actions.saveTemplate).not.toHaveBeenCalled();
    expect(actions.undoToast).not.toHaveBeenCalled();
});

it('allows a single index, retries a zero-ready review and reports unverified results without Undo', async () => {
    const {root, mock} = setup();
    choose(select(root, 'kind'), 'movie-index');
    const file = mock.addFile('Movies.md', 'text');
    actions.eligibleNotes.mockReturnValue([file]);
    actions.previewBatch.mockResolvedValueOnce({rows: [{path: file.path, status: 'unchanged'}]})
        .mockResolvedValueOnce({rows: [{path: file.path, status: 'ready', before: 'text', after: 'new'}],
            apply: async () => ({rows: [{path: file.path, status: 'uncertain', reason: 'Check the file.'}]})});
    control(root, 'choose-note').click();
    expect(choices(root)).toHaveLength(1);
    choices(root)[0].click();
    control(root, 'clear-selection').click();
    expect(control(root, 'check-note').disabled).toBe(true);
    choices(root)[0].click();
    control(root, 'check-note').click();
    await vi.waitFor(() => expect(control(root, 'preview-again')).toBeTruthy());
    expect(control(root, 'apply-note')).toBeNull();
    expect(root.querySelector('pre')).toBeNull();
    control(root, 'preview-again').click();
    await vi.waitFor(() => expect(control(root, 'apply-note')).toBeTruthy());
    control(root, 'apply-note').click();
    await vi.waitFor(() => expect(root.textContent).toContain('0 updated · 0 skipped · 1 uncertain'));
    expect(root.textContent).toContain('Check the file.');
    expect(control(root, 'undo-note')).toBeNull();
    control(root, 'done').click();
    expect(actions.undoToast).not.toHaveBeenCalled();
});

it('keeps selection after a failed preview, locks navigation during write and never retries an unverified batch', async () => {
    const {root, editor, mock} = setup();
    const file = mock.addFile('Movie.md', 'before');
    const apply = vi.fn(async () => {throw Error('No receipt');});
    actions.eligibleNotes.mockReturnValueOnce([]).mockReturnValue([file]);
    actions.previewBatch.mockRejectedValueOnce(new Error('Preview unavailable.'))
        .mockResolvedValueOnce({rows: [{path: file.path, status: 'ready', before: 'before', after: 'after'}], apply});
    control(root, 'choose-note').click();
    expect(root.textContent).toContain('No notes of this type can be updated. Choose another type.');
    expect(control(root, 'check-note').disabled).toBe(true);
    control(root, 'picker-back').click();
    control(root, 'choose-note').click();
    choices(root)[0].click();
    control(root, 'check-note').click();
    await vi.waitFor(() => expect(root.textContent).toContain('Library couldn’t preview these changes. Check your selection. No notes changed.'));
    expect(root.textContent).not.toContain('Preview unavailable.');
    expect(choices(root)[0].checked).toBe(true);
    control(root, 'check-note').click();
    await vi.waitFor(() => expect(control(root, 'apply-note')).toBeTruthy());
    control(root, 'apply-note').click();
    editor.close();
    expect(root.isConnected).toBe(true);
    expect(control(root, 'review-back')).toBeNull();
    expect(control(root, 'stop-batch').textContent).toBe('Stop after this note');
    await vi.waitFor(() => expect(root.textContent).toContain('1 uncertain'));
    expect(control(root, 'undo-note')).toBeNull();
    expect(control(root, 'apply-note')).toBeNull();
    expect(apply).toHaveBeenCalledOnce();
});

it('explains Markdown output for new titles, skips empty sections and leaves indexes alone', () => {
    const {root,settings} = setup(stockTemplate('movie'), true);
    Object.assign(settings.documentTemplates!, {'movie-index':{version:1, revision:1, body:stockTemplate('movie-index')}});
    const hint = 'New notes use plain Markdown without interactive blocks.';
    expect(root.textContent).toContain(hint);
    actions.exampleNote.mockReturnValue({hidden: [], empty: ['Details'], content: 'Plain example'});
    tab(root, 'preview').click();
    expect(actions.exampleNote).toHaveBeenCalledWith('movie', stockTemplate('movie'), true);
    expect(root.textContent).toContain(hint);
    expect(root.querySelector('.library-document-example')?.textContent).not.toContain('Details');
    expect(root.querySelector('pre')?.textContent).toBe('Plain example');
    choose(select(root, 'kind'), 'movie-index');
    expect(root.textContent).not.toContain(hint);
    tab(root, 'preview').click();
    expect(actions.exampleNote).toHaveBeenCalledWith('movie-index', stockTemplate('movie-index'), true);
    expect(root.textContent).not.toContain(hint);
});

it('places writing after Summary, protects it on reset and allows Beginning on indexes', () => {
    const {root} = setup();
    control(root, 'add-writing').click();
    const place = select(root, 'place-after');
    expect(place.value).toBe('end');
    expect(place.options[1].textContent).toBe('Summary');
    choose(place, '2');
    const area = root.querySelector('textarea')!;
    area.value = 'My account';
    area.dispatchEvent(new Event('input'));
    control(root, 'writing-done').click();
    expect(document.activeElement).toBe(control(root, 'writing-2'));
    expect(control(root, 'writing-2').textContent).toContain('My account');
    control(root, 'restore').click();
    control(root, 'keep-editing').click();
    expect(control(root, 'writing-2').textContent).toContain('My account');
    control(root, 'restore').click();
    control(root, 'discard').click();
    expect(control(root, 'writing-2')).toBeNull();
    choose(select(root, 'kind'), 'book-index');
    control(root, 'add-writing').click();
    expect(select(root, 'place-after').options[1].textContent).toBe('Beginning');
    choose(select(root, 'place-after'), '0');
    const indexArea = root.querySelector('textarea')!;
    indexArea.value = 'My shelves';
    indexArea.dispatchEvent(new Event('input'));
    control(root, 'writing-done').click();
    expect(document.activeElement).toBe(control(root, 'writing-0'));
});

it('bounds a 10,000-note picker, keeps original paths, cancels preview and stops Apply with global results', async () => {
    const {root} = setup(undefined, true);
    const files = Array.from({length: 10000}, (_, i) => ({path: 'Books/' + String(i).padStart(5, '0') + '.md'}));
    actions.eligibleNotes.mockReturnValue(files);
    control(root, 'choose-note').click();
    expect(choices(root)).toHaveLength(50);
    expect(control(root, 'select-matches').hidden).toBe(true);
    choices(root)[0].click();
    control(root, 'picker-next').click();
    expect(choices(root)[0].checked).toBe(false);
    choices(root)[0].click();
    const search = (text: string) => {
        const field = input(root, 'filter-notes');
        field.value = text;
        field.dispatchEvent(new Event('input'));
    };
    search('Books/001');
    expect(control(root, 'selected-only').textContent).toContain('2 outside this search');
    expect(control(root, 'select-matches').textContent).toContain('Select all 100 matches');
    control(root, 'select-matches').click();
    expect(control(root, 'selected-only').textContent).toContain('102 selected');
    control(root, 'selected-only').click();
    expect(choices(root)).toHaveLength(50);
    expect(choices(root).every(box => box.checked)).toBe(true);
    files[0].path = 'Moved.md';
    const rows = Array.from({length: 102}, (_, i) => ({
        status: i === 0 ? 'skipped' : 'ready', reason: i === 0 ? 'Moved' : undefined,
        before: 'a', after: 'b', path: String(i) + '.md',
    }));
    const apply = vi.fn(async progress => {
        progress.onProgress(1, 101);
        await Promise.resolve();
        expect(progress.stopped()).toBe(true);
        return {rows: rows.map((r, i) => ({...r, status: i === 1 ? 'written' : 'skipped', reason: i > 1 ? 'Not attempted' : ''})),
            undo: vi.fn()};
    });
    actions.previewBatch.mockResolvedValue({rows, apply});
    control(root, 'check-note').click();
    expect(root.querySelector('progress')?.max).toBe(102);
    control(root, 'stop-batch').click();
    await vi.waitFor(() => expect(control(root, 'selected-only')?.textContent).toContain('102 selected'));
    control(root, 'check-note').click();
    await vi.waitFor(() => expect(control(root, 'apply-note')).toBeTruthy());
    expect(actions.previewBatch.mock.calls[1][5].originalPaths.get(files[0])).toBe('Books/00000.md');
    expect(root.textContent).toContain('Markdown only applies to new notes. Library can add interactive blocks to existing notes when you apply this layout.');
    expect(root.querySelectorAll('.library-document-batch .library-document-path')).toHaveLength(50);
    expect(root.querySelector('.library-document-batch h3')?.textContent).toContain('Conflicts');
    input(root, 'skip-conflicts').click();
    control(root, 'review-next').click();
    expect(input(root, 'skip-conflicts').checked).toBe(true);
    expect(control(root, 'apply-note').textContent).toContain('101 notes');
    control(root, 'apply-note').click();
    expect(root.querySelector('progress')?.value).toBe(1);
    control(root, 'stop-batch').click();
    await vi.waitFor(() => expect(root.textContent).toContain('1 updated · 101 skipped'));
    expect(control(root, 'undo-note').textContent).toContain('Undo 1 change');
    control(root, 'results-next').click();
    expect(root.querySelectorAll('.library-document-batch .library-document-path')).toHaveLength(50);
    expect(root.textContent).toContain('Not attempted');
});

it('refreshes incomplete media lists explicitly, preserving filters, page and individual selections', () => {
    const {root, index} = setup();
    const files = Array.from({length: 51}, (_, i) => ({path: 'Shows/Title ' + i + '.md'}));
    index.isReady = false;
    actions.eligibleNotes.mockReturnValueOnce([]).mockReturnValueOnce(files)
        .mockReturnValueOnce([...files, {path: 'Shows/Title new.md'}]).mockReturnValueOnce(files);
    choose(select(root, 'kind'), 'tv-show');
    control(root, 'choose-note').click();
    expect(root.querySelector('[role="status"]')?.textContent).toContain('Library is still finding notes. Some may be missing.');
    expect(Array.from(root.querySelectorAll('p')).find(p => p.textContent?.includes('No notes of this type'))?.hidden).toBe(true);
    index.isReady = true;
    index.isMediaPending.mockReturnValue(true);
    control(root, 'refresh-picker').click();
    expect(index.isMediaPending).toHaveBeenCalledWith('tv');
    expect(document.activeElement).toBe(control(root, 'refresh-picker'));
    const filter = input(root, 'filter-notes');
    filter.value = 'Title';
    filter.dispatchEvent(new Event('input'));
    expect(control(root, 'select-matches').hidden).toBe(true);
    expect(control(root, 'select-matches').disabled).toBe(true);
    control(root, 'picker-next').click();
    choices(root)[0].click();
    expect(control(root, 'check-note').disabled).toBe(false);
    control(root, 'refresh-picker').click();
    expect(input(root, 'filter-notes').value).toBe('Title');
    expect(choices(root).map(box => box.checked)).toEqual([true, false]);
    expect(root.querySelector('.folio-sr')?.textContent).toContain('52 found · 1 selected');
    control(root, 'selected-only').click();
    index.isMediaPending.mockReturnValue(false);
    control(root, 'refresh-picker').click();
    expect(control(root, 'refresh-picker')).toBeNull();
    expect(document.activeElement).toBe(input(root, 'filter-notes'));
    expect(control(root, 'selected-only').getAttribute('aria-pressed')).toBe('true');
    expect(choices(root)).toHaveLength(1);
    expect(choices(root)[0].checked).toBe(true);
    control(root, 'selected-only').click();
    expect(control(root, 'select-matches').hidden).toBe(false);
    expect(actions.eligibleNotes).toHaveBeenCalledTimes(4);
});

it('keeps index selection independent of title indexing and focuses the heading after an empty refresh', () => {
    const {root, index} = setup();
    index.isReady = false;
    actions.eligibleNotes.mockReturnValue([]);
    control(root, 'choose-note').click();
    index.isReady = true;
    control(root, 'refresh-picker').click();
    expect(document.activeElement).toBe(root.querySelector('[data-fd-control="picker-title"]'));
    control(root, 'picker-back').click();
    index.isReady = false;
    choose(select(root, 'kind'), 'movie-index');
    control(root, 'choose-note').click();
    expect(control(root, 'refresh-picker')).toBeNull();
});

it.each([false, true])('prioritizes failed Undo separately from original skips in a large batch (uncertain %s)', async uncertain => {
    const {root} = setup();
    const files = Array.from({length: 120}, (_, i) => ({path: 'Film ' + i + '.md'}));
    const rows = files.map(({path}, i) => ({path, status: i < 5 ? 'unchanged' : 'ready', before: 'a', after: 'b'}));
    const written = rows.map((row, i) => i < 5 ? row : {...row, status: 'written'});
    const restored = written.map((row, i) => {
        if (i < 5) return row;
        if (i === 118) return {...row, status: 'skipped', reason: 'Changed since the update.'};
        if (uncertain && i === 119) return {...row, status: 'uncertain', reason: 'Check the file.'};
        return {...row, status: 'undone'};
    });
    actions.eligibleNotes.mockReturnValue(files);
    actions.previewBatch.mockResolvedValue({rows, apply: async () => ({rows: written, undo: async () => ({rows: restored})})});
    control(root, 'choose-note').click();
    const filter = input(root, 'filter-notes');
    filter.value = 'Film';
    filter.dispatchEvent(new Event('input'));
    control(root, 'select-matches').click();
    control(root, 'check-note').click();
    await vi.waitFor(() => expect(control(root, 'apply-note')).toBeTruthy());
    control(root, 'apply-note').click();
    await vi.waitFor(() => expect(control(root, 'undo-note')?.textContent).toContain('Undo 115 changes'));
    control(root, 'undo-note').click();
    await vi.waitFor(() => expect(root.textContent).toContain(uncertain
        ? '113 undone · 1 not restored · 5 skipped · 1 uncertain' : '114 undone · 1 not restored · 5 skipped'));
    const results = root.querySelectorAll('.library-document-batch .library-document-path');
    expect(results).toHaveLength(50);
    if (uncertain) expect(results[0].textContent).toBe('Film 119.mdUncertain · Check the file.');
    expect(results[Number(uncertain)].textContent).toBe('Film 118.mdNot restored · Changed since the update.');
    expect(control(root, 'undo-note')).toBeNull();
});


it('describes existing headings and reserved media on the row and on both move controls', () => {
    const {root} = setup(stockTemplate('movie'));
    const row = (title: string) => [...root.querySelectorAll('.folio-layout-row')].find(item =>
        item.querySelector('.folio-layout-name > span')?.textContent === title)!;
    const check = (title: string, message: string) => {
        const item = row(title);
        const id = item.getAttribute('aria-describedby')!;
        expect(document.getElementById(id)?.textContent).toBe(message);
        expect([...item.querySelectorAll('button')].map(button => button.getAttribute('aria-describedby'))).toEqual([id,id]);
    };
    check('Stills', 'Appears here when you add stills');
    check('Awards', 'Moves an existing section');
    check('Credits', 'Moves an existing section');
    expect(row('Details').hasAttribute('aria-describedby')).toBe(false);
    row('Stills').querySelector<HTMLButtonElement>('button')!.click();
    check('Stills', 'Appears here when you add stills');
    check('Credits', 'Moves an existing section');
});

it('distinguishes generated index headings from existing headings for every medium', () => {
    const {root} = setup();
    for (const [kind, active] of [['movie-index','Watched'],['book-index','Reading'],['tv-index','Watching'],['game-index','Playing']]) {
        choose(select(root, 'kind'), kind);
        const hinted = [...root.querySelectorAll('.folio-layout-row[aria-describedby]')].map(row =>
            row.querySelector('.folio-layout-name > span')?.textContent);
        expect(hinted).toEqual(expect.arrayContaining(['Favorites','Upcoming']));
        const labels = [...root.querySelectorAll('.folio-layout-name > span')].map(row => row.textContent);
        expect(labels).not.toContain('Find');
        expect(labels).not.toContain('Up next shelf');
        if (kind !== 'movie-index') expect(labels).toContain(active + ' shelf');
        for (const label of [active,'Queue','Search','Backlog','Wishlist','Index','Finished']) expect(hinted).not.toContain(label);
    }
});

it('groups empty sections using actual example output and leaves out unsupported plain placements', async () => {
    const real = await vi.importActual<typeof import('../src/document-actions')>('../src/document-actions');
    actions.exampleNote.mockImplementation(real.exampleNote);
    for (const plain of [false,true]) {
        const {root,settings} = setup(stockTemplate('movie'), plain);
        for (const [kind,heading] of [['movie','Box office'],['book','Highlights'],['tv-season','Connections'],['tv-episode','Connections'],['game','Commercial performance'],['movie-index','Favorites']]) {
            Object.assign(settings.documentTemplates!, {[kind]:{version:1,revision:1,body:stockTemplate(kind as Parameters<typeof stockTemplate>[0])}});
            choose(select(root,'kind'),kind);
            if (kind === 'game') expect(root.textContent?.includes('Appears here when you add screenshots')).toBe(!plain);
            tab(root,'preview').click();
            const details = root.querySelector('details')!;
            expect(details.textContent).toContain('Only if the note already has this section');
            expect(details.textContent).toContain(heading);
            expect(details.textContent?.includes('When you add content')).toBe(!plain && kind !== 'movie-index');
            expect(details.textContent).not.toContain('Details');
            if (kind === 'movie') expect(details.textContent?.includes('Stills')).toBe(!plain);
            if (kind === 'game') expect(details.textContent).not.toContain('Playthroughs');
            if (kind === 'movie-index') expect(details.textContent).not.toContain('Queue');
            tab(root,'arrange').click();
        }
    }
});

const standard = 'The default layout includes sections based on the information available for each new note.';
it.each([false,true])('does not simulate an explicit layout for the standard writer, Markdown only %s',plain=>{
    const {root} = setup(undefined,plain);
    expect(root.textContent).not.toContain('Appears here when you add stills');
    expect(root.textContent).toContain('Preview the order in Arrange, including any sections you moved by hand. Notes change only when you apply it.');
    tab(root,'preview').click();
    expect(root.textContent).toContain('Library default');
    expect(root.textContent).toContain(standard);
    expect(root.textContent).not.toContain('reserved position');
    expect(root.querySelector('pre')).toBeNull();
    expect(actions.exampleNote).not.toHaveBeenCalled();
    tab(root,'arrange').click();
    control(root,'down-2').click();
    actions.exampleNote.mockReturnValue({empty:[],content:'Explicit order'});
    tab(root,'preview').click();
    expect(root.textContent).not.toContain(standard);
    expect(root.querySelector('pre')?.textContent).toBe('Explicit order');
});

it('stages a reset of a saved stock-order template and confirms restoration only after save',async()=>{
    const {root,settings} = setup(stockTemplate('movie'));
    const old=settings.documentTemplates!.movie;
    actions.exampleNote.mockReturnValue({empty:[],content:'Compiled example'});
    tab(root,'preview').click();
    expect(root.querySelector('pre')?.textContent).toBe('Compiled example');
    control(root,'restore').click();
    expect(root.textContent).toContain('Default selected');
    expect(root.textContent).toContain(standard);
    expect(control(root,'save').textContent).toContain('Restore for new notes');
    expect(root.querySelector('pre')).toBeNull();
    expect(actions.saveTemplate).not.toHaveBeenCalled();
    actions.saveTemplate.mockImplementation(async()=>{Reflect.deleteProperty(settings,'documentTemplates');});
    control(root,'save').click();
    await vi.waitFor(()=>expect(root.textContent).toContain('Default restored. Existing notes are unchanged.'));
    expect(actions.saveTemplate).toHaveBeenCalledWith(expect.anything(),'movie',null,old);
    expect(root.textContent).toContain('Library default');
    expect(root.querySelector('pre')).toBeNull();
    expect(actions.previewBatch).not.toHaveBeenCalled();
});

it('presents TV episode arrangements for reuse on existing files',async()=>{
    const {root,settings} = setup(undefined,true);
    choose(select(root,'kind'),'tv-episode');
    const hint='TV imports create show and season notes. You can apply this layout to existing episode notes.';
    expect(root.textContent).toContain(hint);
    expect(control(root,'save').textContent).toContain('Save arrangement');
    control(root,'down-2').click();
    actions.exampleNote.mockReturnValue({empty:[],content:'Episode order'});
    tab(root,'preview').click();
    expect(root.textContent).toContain(hint);
    expect(root.textContent).not.toContain('New notes use');
    actions.saveTemplate.mockImplementation(async (_plugin,kind,body)=>{
        Object.assign(settings,{documentTemplates:{[kind]:{version:1,revision:1,body}}});
    });
    control(root,'save').click();
    await vi.waitFor(()=>expect(root.textContent).toContain('Arrangement saved'));
    expect(root.textContent).toContain(hint);
    expect(root.textContent).not.toContain('for new notes');
    expect(actions.previewBatch).not.toHaveBeenCalled();
});

it('restores the new movie defaults without modifying an earlier saved layout until save',()=>{
    const {root,settings} = setup(stockTemplate('movie'));
    const body = stockTemplate('movie-index').replace('overview off','overview') + '\n\n{{ block:now }}\n\n{{ block:find }}';
    Object.assign(settings.documentTemplates!, {'movie-index':{version:1,revision:1,body}});
    choose(select(root,'kind'),'movie-index');
    expect(root.textContent).toContain('Up next shelf');
    expect(root.textContent).toContain('Find');
    control(root,'restore').click();
    expect(root.textContent).not.toContain('Up next shelf');
    expect(root.textContent).not.toContain('Find');
    expect(actions.saveTemplate).not.toHaveBeenCalled();
});

it.each(['book-index','game-index'] as const)('uses the current Wishlist preference only for a fresh or restored %s layout', kind => {
    const {root, mock, settings} = setup(stockTemplate('movie'));
    const stop = bindWishlist(mock.app, () => true);
    const labels = () => [...root.querySelectorAll('.folio-layout-name > span')].map(item => item.textContent);
    try {
        choose(select(root,'kind'),kind);
        expect(labels().slice(labels().indexOf('Backlog'), labels().indexOf('Index') + 1)).toEqual(['Backlog','Wishlist','Index']);
        const old = {version:1,revision:3,body:stockTemplate(kind)};
        Object.assign(settings.documentTemplates!,{[kind]:old});
        choose(select(root,'kind'),'movie');
        choose(select(root,'kind'),kind);
        expect(labels()).not.toContain('Wishlist');
        control(root,'restore').click();
        expect(labels()).toContain('Wishlist');
        expect(old.body).not.toContain('wishlist');
        expect(actions.saveTemplate).not.toHaveBeenCalled();
        expect(actions.previewBatch).not.toHaveBeenCalled();
    } finally {stop();}
});
