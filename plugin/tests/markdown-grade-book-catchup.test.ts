import './quick-sheet-dom-mock';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {bookAttention} from '../src/book-catchup-sheet';
import {bindDocumentDefaults} from '../src/document-defaults';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {HiddenStore} from '../src/hidden-store';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

const receipt = vi.hoisted(() => ({undo: undefined as (() => unknown) | undefined}));
vi.mock('../src/undo-toast', () => ({undoToast: (_: string, undo: () => unknown) => {receipt.undo = undo;}}));
installObsidianDom();
Object.assign(HTMLElement.prototype, {toggle(this: HTMLElement, visible: boolean) {this.hidden = !visible;}});
afterEach(() => {document.body.empty(); receipt.undo = undefined;});

describe.each([true, false])('selected Books folder: %s', scoped => {
it.each(['B+', 'A-', null])('catch up retains the lowercase grade property and exactly undoes a %s selection', async choice => {
    const m = createMockApp(), root = scoped ? 'Catalog/Books' : 'Library/Books', path = root + '/Fixture.md';
    const source = '\uFEFF---\r\nType: Book\r\nStatus: Completed\r\nrating: B+\r\ncustom: "keep" # exact\r\n---\r\n## Review\r\n\r\nMy words.  \r\n';
    const folder = new TFolder(root);
    m.files.set(root, folder);
    const file = m.addFile(path, source);
    folder.children.push(file);
    Object.assign(m.raw.vault, {configDir: '.obsidian', getFolderByPath: (name: string) => m.files.get(name) ?? null,
        readBinary: async (note: typeof file) => new TextEncoder().encode(m.texts.get(note.path)!).buffer});
    m.raw.metadataCache.getFileCache = note => ({frontmatter: splitMediaFrontmatter(m.texts.get(note.path)!).fm});
    let marks: Record<string, string[]> = {};
    const sorted = new HiddenStore({read: () => marks, write: async next => {marks = next;}});
    const release = bindDocumentDefaults(m.app, () => undefined, () => true, () => true);
    try {
        bookAttention({app: m.app, rows: [{file: file as never, title: 'Fixture', year: '', frontmatter: {Type: 'Book', Status: 'Completed', rating: 'B+'}}],
            cover: () => '', sorted, ...(scoped ? {readBookFolders: () => ({revision: 1, selection: {version: 1, paths: {book: root}}})} : {})})[0].open();
        const picker = () => [...document.querySelectorAll('select')].find(el => [...el.options].some(option => option.value === 'B+'));
        await vi.waitFor(() => expect(picker()?.value, document.body.textContent ?? '').toBe('B+'));
        if (choice) {
            picker()!.value = choice;
            picker()!.dispatchEvent(new Event('change', {bubbles:true}));
        }
        // One answer changes the date and confirms the grade in the same note receipt.
        const mode = [...document.querySelectorAll('select')].find(el => [...el.options].some(opt => opt.value === 'day'))!;
        mode.value = 'day'; mode.dispatchEvent(new Event('change', {bubbles:true}));
        const date = document.querySelector<HTMLInputElement>('input[type=date]')!;
        date.value = '2025-02-10'; date.dispatchEvent(new Event('change', {bubbles:true}));
        [...document.querySelectorAll('button')].find(el => el.textContent === 'Save')!.click();
        await vi.waitFor(() => expect(receipt.undo, document.body.textContent ?? '').toBeTypeOf('function'));
        const saved = m.texts.get(path)!;
        const {fm, body} = splitMediaFrontmatter(saved);
        expect(Object.hasOwn(fm, 'Rating')).toBe(false);
        expect(fm.rating).toBe(choice ?? 'B+');
        if (choice) expect(body).toContain('**' + choice + '** <!-- library-grade:v1 -->');
        else expect(body).not.toContain('library-grade:v1');
        expect(fm['Date Completed']).toBe('2025-02-10');
        expect(m.writes.filter(w => w.path === path)).toHaveLength(1);
        expect(body).toContain('My words.  \r\n');
        expect(saved).toContain('custom: "keep" # exact\r\n');
        await receipt.undo!();
        expect(m.texts.get(path)).toBe(source);
    } finally {release();}
});
});
