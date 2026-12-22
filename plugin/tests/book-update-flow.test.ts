import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import type {TvWritePlan} from '../src/tv-writer';
import {captureBookFolderScope} from '../src/book-folder-scope';
import {openBookFolderNote} from '../src/book-folder-replacement';
import type {BookRecord} from '../src/book-update-source';
import type {OpenLibraryEdition} from '../src/providers/types';
import {BookProductionBridge} from '../src/production-bridge-book';
import {MobileSuggestModal} from '../src/mobile-sheet';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {ProductionEdits} from '../src/production-edits';
import type {MediaFolderRevision} from '../src/media-folders';
import {undoToast} from '../src/undo-toast';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
type EditionChoice = {pick: (active: () => boolean) => Promise<boolean>; back: () => void; close: () => void};
const sheets = vi.hoisted(() => ({updates: [] as Array<{load: () => Promise<TvWritePlan>; save: (plan: TvWritePlan) => Promise<void>; markChecked?: () => Promise<void>; edition?: EditionChoice}>}));
vi.mock('../src/tv-sheets', () => ({TvUpdateSheet: class {
    constructor(_app: unknown, _title: string, load: () => Promise<TvWritePlan>, save: (plan: TvWritePlan) => Promise<void>, _source?: string, markChecked?: () => Promise<void>, edition?: EditionChoice) {sheets.updates.push({load, save, markChecked, edition});}
    open() {}
}}));

vi.mock('../src/undo-toast', () => ({undoToast: vi.fn()}));

describe('book update response ownership', () => {
    beforeEach(() => {sheets.updates.length = 0;});
    it('requires an explicit current choice and keeps keyboard search rows free of links', async () => {
        installObsidianDom();
        const h = createMockApp(), file = h.addFile('Library/Books/Story.md', '---\nTitle: Story\nGoogle Books ID: legacy\n---\n') as unknown as TFile;
        const work = {key: '/works/OL1W', title: 'Story', author_name: ['Writer'], first_publish_year: 1965};
        const details = vi.fn(async () => work), search = vi.fn(async () => ({docs: [work], numFound: 1, start: 0}));
        const bridge = new BookProductionBridge({app: h.app, edits: new ProductionEdits(h.app), kindOf: () => 'book',
            openLibrary: {details, search, isbn: vi.fn(), document: vi.fn()}, progressSheet: vi.fn(), finishSheet: vi.fn()});
        const open = vi.spyOn(MobileSuggestModal.prototype, 'open').mockImplementation(() => {});
        const pending = bridge.actions({} as never).updateInfo!(file);
        await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
        const picker = open.mock.instances[0] as unknown as MobileSuggestModal<BookRecord>;
        const [stale] = await picker.getSuggestions('Old');
        const [picked] = await picker.getSuggestions('Story');
        picker.onChooseSuggestion(stale, new KeyboardEvent('keydown', {key: 'Enter'}));
        const row = picker.modalEl.createDiv();
        picker.renderSuggestion(picked, row);
        expect(Array.from(row.children).map(child => child.textContent)).toEqual(['Story','Writer · Work · First published 1965']);
        expect(row.querySelector('a')).toBeNull();
        expect(details).not.toHaveBeenCalled();
        expect(sheets.updates).toHaveLength(0);
        picker.onChooseSuggestion(picked, new KeyboardEvent('keydown', {key: 'Enter'}));
        await pending;
        expect(await sheets.updates[0].load()).toMatchObject({openLibrary: {key: work.key}});
        expect(details).toHaveBeenCalledWith(work.key);
        expect(h.writes).toHaveLength(0);
        open.mockRestore();
    });
    it('clears the reviewed plan on outage and refuses Mark checked until retry succeeds', async () => {
        const h = createMockApp(), text = '---\nTitle: Story\nOpen Library Key: /works/OL1W\n---\nMy prose\n';
        const file = h.addFile('Library/Books/Story.md', text) as unknown as TFile;
        const details = vi.fn(async () => ({key: '/works/OL1W', title: 'Story'}));
        const bridge = new BookProductionBridge({app: h.app, edits: new ProductionEdits(h.app), kindOf: () => 'book',
            openLibrary: {details, search: vi.fn(), isbn: vi.fn(), document: vi.fn()}, progressSheet: vi.fn(), finishSheet: vi.fn()});
        await bridge.actions({} as never).updateInfo!(file);
        const sheet = sheets.updates[0];
        expect((await sheet.load()).changes).toEqual([]);
        details.mockRejectedValueOnce(new Error('sensitive transport error'));
        await expect(sheet.load()).rejects.toThrow('Couldn’t reach Open Library. Try again.');
        await expect(sheet.markChecked!()).rejects.toThrow('preview changed');
        expect(h.writes).toHaveLength(0);
        expect((await sheet.load()).changes).toEqual([]);
    });
    it('Save uses the displayed retry result even when an older request resolves last', async () => {
        const h = createMockApp(), text = '---\nType: book\nBook Schema Version: 1\nTitle: Story\nPages: "289"\nGoogle Books ID: qa\nOpen Library Key: /books/OL1M\n---\nMy prose\n\n## Details\n\n| Property | Value |\n| --- | --- |\n| Pages | 289 |\n';
        const file = h.addFile('Library/Books/Story.md', text) as unknown as TFile;
        h.raw.metadataCache.getFileCache = () => ({frontmatter: splitMediaFrontmatter(text).fm});
        const pending: Array<(volume: OpenLibraryEdition) => void> = [], notice = vi.fn();
        const details = vi.fn(() => new Promise<OpenLibraryEdition>(resolve => pending.push(resolve)));
        const bridge = new BookProductionBridge({app: h.app, edits: new ProductionEdits(h.app, notice), kindOf: () => 'book', openLibrary: {document: details, details: vi.fn(), isbn: vi.fn(), search: vi.fn()}, progressSheet: vi.fn(), finishSheet: vi.fn()});
        await bridge.actions({} as never).updateInfo!(file);
        const sheet = sheets.updates[0], first = sheet.load(), retry = sheet.load();
        pending[1]({key: '/books/OL1M', title: 'Ignored title', number_of_pages: 320});
        const displayed = await retry;
        expect(displayed).toMatchObject({openLibrary: {key: '/books/OL1M'}});
        pending[0]({key: '/books/OL1M', title: 'Ignored title', number_of_pages: 300});
        await expect(sheet.save(await first)).rejects.toThrow('preview changed');
        expect(h.writes).toHaveLength(0);
        expect(displayed.documents[0].content).toContain('| Pages | 320 |');
        await sheet.save(displayed);
        expect(h.texts.get(file.path)).toBe(displayed.documents[0].content);
        expect(splitMediaFrontmatter(displayed.documents[0].content).fm).toMatchObject({Pages: '320', 'Metadata Checked At': expect.any(String)});
        expect(notice.mock.calls[0][0]).toBe('Story updated · 1 change');
        await (notice.mock.calls[0][1] as () => Promise<void>)();
        expect(h.texts.get(file.path)).toBe(text);
    });
    it.each([
        ['First published', 'First published', '1950'],
        ['Publication date (edition)', 'Publication date', '2020-01-01'],
    ])('keeps %s coherent through preview, save and Undo', async (type, label, expected) => {
        const h = createMockApp(), notice = vi.fn();
        const text = `---
Type: book
Book Schema Version: 1
Title: Story
Google Books ID: qa
Open Library Key: /books/OL1M
Pages: 289
Release Date: "1950"
Publish Year: 1950
release_date_type: ${type}
release_date_precision: year
release_date_source: original
---
My prose

## Details

| Property | Value |
| --- | --- |
| ${label} | 1950 |
`;
        const file = h.addFile('Library/Books/Story.md', text) as unknown as TFile;
        const details = vi.fn(async () => ({key: '/books/OL1M', title: 'Story', number_of_pages: 320, publish_date: '2020-01-01'}));
        const bridge = new BookProductionBridge({app: h.app, edits: new ProductionEdits(h.app, notice), kindOf: () => 'book',
            openLibrary: {document: details, details: vi.fn(), isbn: vi.fn(), search: vi.fn()}, progressSheet: vi.fn(), finishSheet: vi.fn()});
        await bridge.actions({} as never).updateInfo!(file);
        const sheet = sheets.updates[0], plan = await sheet.load();
        expect(h.writes).toHaveLength(0);
        await sheet.save(plan);
        const saved = await h.app.vault.read(file);
        expect(saved).toBe(plan.documents[0].content);
        const {fm, body} = splitMediaFrontmatter(saved);
        expect(fm).toMatchObject({Pages: 320, 'Release Date': expected, 'Publish Year': Number(expected.slice(0, 4)), release_date_type: type,
            release_date_precision: expected === '1950' ? 'year' : 'day', release_date_source: expected === '1950' ? 'original' : 'https://openlibrary.org/books/OL1M'});
        expect(body).toBe(splitMediaFrontmatter(text).body.replace('| 1950 |', `| ${expected} |`));
        await (notice.mock.calls[0][1] as () => Promise<void>)();
        expect(await h.app.vault.read(file)).toBe(text);
    });
    it('refuses to preview facts for a provider ID that changed during the lookup', async () => {
        const h = createMockApp(), text = '---\nTitle: Story\nGoogle Books ID: qa\nOpen Library Key: /books/OL1M\n---\nMy prose\n';
        const file = h.addFile('Library/Books/Story.md', text) as unknown as TFile;
        const details = vi.fn(async () => {
            h.texts.set(file.path, text.replace('OL1M', 'OL2M'));
            return {key: '/books/OL1M', title: 'Ignored', number_of_pages: 301};
        });
        const bridge = new BookProductionBridge({app: h.app, edits: new ProductionEdits(h.app), kindOf: () => 'book',
            openLibrary: {document: details, details: vi.fn(), isbn: vi.fn(), search: vi.fn()}, progressSheet: vi.fn(), finishSheet: vi.fn()});
        await bridge.actions({} as never).updateInfo!(file);
        await expect(sheets.updates[0].load()).rejects.toThrow('Reopen the title');
        expect(h.writes).toHaveLength(0);
    });
    it.each(['save', 'checked'] as const)('%s refuses an Author edit interleaved immediately before the atomic callback', async mode => {
        const h = createMockApp(), text = '---\nTitle: Story\nPages: "289"\nGoogle Books ID: qa\nOpen Library Key: /books/OL1M\nMetadata Checked At: 2026-08-05\n---\nMy prose\n';
        const file = h.addFile('Library/Books/Story.md', text) as unknown as TFile;
        const authored = text.replace('Pages: "289"', 'Author: ["[[Writer added this]]"]\nPages: "289"');
        h.raw.metadataCache.getFileCache = target => ({frontmatter: splitMediaFrontmatter(h.texts.get(target.path)!).fm});
        const notice = vi.fn(), edits = new ProductionEdits(h.app, notice);
        const details = vi.fn(async () => ({key: '/books/OL1M', title: 'Ignored', number_of_pages: mode === 'save' ? 301 : 289}));
        const bridge = new BookProductionBridge({app: h.app, edits, kindOf: () => 'book', openLibrary: {document: details, details: vi.fn(), isbn: vi.fn(), search: vi.fn()}, progressSheet: vi.fn(), finishSheet: vi.fn()});
        await bridge.actions({} as never).updateInfo!(file);
        const sheet = sheets.updates[0], plan = await sheet.load();
        if (mode === 'save') expect(plan.changes.some(change => change.label === 'Pages')).toBe(true);
        else expect(plan.changes).toHaveLength(0);
        const process = h.raw.vault.process;
        let interleave = true;
        h.raw.vault.process = async (target, change) => {
            if (interleave) {interleave = false; h.texts.set(target.path, authored);}
            return process(target, change);
        };
        await expect(mode === 'save' ? sheet.save(plan) : sheet.markChecked!()).rejects.toThrow('the note changed; check again');
        expect(await h.app.vault.read(file)).toBe(authored);
        expect(notice).not.toHaveBeenCalled();
        expect(h.writes).toHaveLength(0);
        // Rechecking uses the new preimage, preserves Writer's Author, and still has exact Undo.
        const refreshed = await sheet.load();
        if (mode === 'save') await sheet.save(refreshed); else await sheet.markChecked!();
        expect(splitMediaFrontmatter(await h.app.vault.read(file)).fm.Author).toEqual(['[[Writer added this]]']);
        expect(notice).toHaveBeenCalledTimes(1);
        await (notice.mock.calls[0][1] as () => Promise<void>)();
        expect(await h.app.vault.read(file)).toBe(authored);
    });

});

describe('configured Books metadata review', () => {
    beforeEach(() => {sheets.updates.length = 0; vi.mocked(undoToast).mockClear();});

    function setup(rootPath = 'Catalog/Books', pageCount = 312, isbn?: string, existingIsbn?: string, publisher?: string) {
        const h = createMockApp(), root = new TFolder(rootPath), other = new TFolder('Catalog/Other');
        h.files.set(root.path, root);
        h.files.set(other.path, other);
        const before = '\uFEFF---\r\nType: Book\r\nTitle: Story\r\nPages: "289" # quote retained\r\nGoogle Books ID: qa\r\nOpen Library Key: /books/OL1M\r\nAuthor: ["[[Local author]]"]\r\n'
            + (existingIsbn ? `ISBN 13: "${existingIsbn}"\r\n` : '') + '---\r\nMy prose\r\n';
        const book = h.addFile(root.path + '/Story.md', before) as unknown as TFile;
        let revision: MediaFolderRevision = {selection: {version: 1, paths: {book: root.path}}, revision: 1};
        const select = (path: string) => {revision = {selection: {version: 1, paths: {book: path}}, revision: revision.revision + 1};};
        Object.assign(h.raw.vault, {
            configDir: '.obsidian',
            getFolderByPath: (path: string) => h.files.get(path) instanceof TFolder ? h.files.get(path) : null,
            readBinary: async (file: TFile) => new TextEncoder().encode(await h.app.vault.adapter.read(file.path)).buffer,
        });
        const openLibrary = {
            document: vi.fn(async (key: string) => ({key, title: 'Ignored', number_of_pages: pageCount,
                publishers: publisher ? [publisher] : [], isbn_13: isbn ? [isbn] : [], works: [{key: '/works/OL1W'}]})),
            details: vi.fn(async (key: string) => ({key, title: 'Story'})),
            isbn: vi.fn(async () => ({key: '/books/OL1M', title: 'Story', identifiers: {isbn_13: [isbn!]}, authors: [{name:'Writer'}]})),
            search: vi.fn(),
        };
        const bridge = new BookProductionBridge({
            app: h.app, edits: new ProductionEdits(h.app), kindOf: () => 'book', progressSheet: vi.fn(), finishSheet: vi.fn(),
            openLibrary,
            bookFolder: {readSelection: () => revision, alive: () => true},
        });
        const open = async (file = book) => {
            await bridge.actions({} as never).updateInfo!(file);
            return sheets.updates.at(-1)!;
        };
        // The generic scoped writer also supports explicit ID corrections. Update info must now refuse them.
        const correct = async (old: string, next: string) => {
            const scope = captureBookFolderScope(h.app.vault, () => revision);
            const note = await openBookFolderNote(h.app, book, book.path, scope, () => true);
            return note.replace(before.replace(old, next));
        };
        return {...h, root, other, book, before, select, open, correct, openLibrary};
    }

    async function workPreview() {
        installObsidianDom();
        const h = setup('Catalog/Books', 245, '9781234567132', undefined, 'Publisher');
        const before = h.before.replace('/books/OL1M', 'OL1W')
            .replace('Pages: "289" # quote retained', 'Status: Reading\r\nCurrent Page: 45\r\nRelease Date: "1950"\r\nrelease_date_type: First published\r\nrelease_date_source: https://openlibrary.org/works/OL1W/Story')
            + '\r\n## Summary\r\nMy text';
        h.texts.set(h.book.path, before);
        const sheet = await h.open(), workPlan = await sheet.load();
        expect(workPlan.changes).toEqual([]);
        expect(h.openLibrary.isbn).not.toHaveBeenCalled();
        const choice = sheet.edition!;
        const start = () => {
            const open = vi.spyOn(MobileSuggestModal.prototype, 'open').mockImplementation(() => {});
            const pending = choice.pick(() => true);
            const picker = open.mock.instances[0] as unknown as MobileSuggestModal<BookRecord>;
            open.mockRestore();
            return {picker, pending};
        };
        return {...h, sheet, workPlan, before, choice, start};
    }
    it('only looks up complete valid ISBNs and preserves the reviewed work on cancel', async () => {
        const h = await workPreview(), {picker, pending} = h.start();
        await expect(h.sheet.markChecked!()).rejects.toThrow(/preview changed/u);
        expect(await picker.getSuggestions('')).toEqual([]);
        expect(picker.emptyStateText).toBe('Enter the ISBN from your copy.');
        for (const input of ['Story', '978', '9781234567133']) {
            expect(await picker.getSuggestions(input)).toEqual([]);
            expect(picker.emptyStateText).toBe('Check the ISBN. It should have 10 or 13 characters.');
        }
        expect(h.openLibrary.isbn).not.toHaveBeenCalled();
        expect(h.openLibrary.search).not.toHaveBeenCalled();
        h.openLibrary.isbn.mockRejectedValueOnce(new Error('secret'));
        expect(await picker.getSuggestions('9781234567132')).toEqual([]);
        expect(picker.emptyStateText).toBe('Couldn’t reach Open Library. Try again.');
        picker.onClose();
        expect(await pending).toBe(false);
        expect(h.writes).toHaveLength(0);
        await h.sheet.markChecked!();
        expect(h.writes).toHaveLength(1);
        expect(h.texts.get(h.book.path)).not.toContain('ISBN');
    });
    it('previews one edition, returns to work, saves on explicit review only, rechecks and undoes', async () => {
        const h = await workPreview();
        const pick = async () => {
            const {picker, pending} = h.start();
            const [record] = await picker.getSuggestions(' 1-23456 713-x ');
            const row = picker.modalEl.createDiv();
            picker.renderSuggestion(record, row);
            expect(row.textContent).toContain('Writer · Edition · Publisher · 245 pages · ISBN 123456713X');
            picker.onChooseSuggestion(record, new KeyboardEvent('keydown'));
            expect(await pending).toBe(true);
            await expect(h.sheet.markChecked!()).rejects.toThrow(/preview changed/u);
            return h.sheet.load();
        };
        const first = await pick();
        h.choice.back();
        const work = await h.sheet.load();
        expect(work.changes).toEqual([]);
        await expect(h.sheet.save(first)).rejects.toThrow(/preview changed/u);
        const plan = await pick();
        expect(h.writes).toHaveLength(0);
        expect(plan).toMatchObject({openLibrary: {key:'/books/OL1M', facts:expect.stringContaining('245 pages')}});
        await h.sheet.save(plan);
        h.choice.close();
        const saved = splitMediaFrontmatter(h.texts.get(h.book.path)!);
        expect(saved.fm).toMatchObject({...splitMediaFrontmatter(h.before).fm, Pages:245, Publisher:'Publisher',
            'ISBN 10':'123456713X', 'ISBN 13':'9781234567132'});
        expect(saved.fm).not.toHaveProperty('Progress');
        expect(saved.body).toBe(splitMediaFrontmatter(h.before).body);
        const reopened = await h.open();
        expect(reopened.edition).toBeUndefined();
        expect((await reopened.load()).changes).toEqual([]);
        expect(h.openLibrary.isbn).toHaveBeenLastCalledWith('9781234567132');
        expect(h.openLibrary.document).toHaveBeenCalledTimes(3);
        await vi.mocked(undoToast).mock.calls[0][1]?.();
        expect(h.texts.get(h.book.path)).toBe(h.before);
    });
    it('discards superseded ISBN requests and refuses a changed preimage before review', async () => {
        const h = await workPreview(), {picker, pending} = h.start();
        const stale = picker.getSuggestions('9781234567132');
        await picker.getSuggestions('123');
        expect(await stale).toEqual([]);
        expect(h.openLibrary.document).not.toHaveBeenCalled();
        const [record] = await picker.getSuggestions('9781234567132');
        picker.onChooseSuggestion(record, new KeyboardEvent('keydown'));
        expect(await pending).toBe(true);
        h.texts.set(h.book.path, h.before + 'Edited');
        await expect(h.sheet.load()).rejects.toThrow('Reopen the title');
        await expect(h.sheet.markChecked!()).rejects.toThrow(/preview changed/u);
        expect(h.writes).toHaveLength(0);
    });

    it('never revives a closed work preview when a pending ISBN is verified', async () => {
        const h = await workPreview(), {picker, pending} = h.start();
        const results = picker.getSuggestions('9781234567132');
        h.choice.close();
        picker.onClose();
        expect(await results).toEqual([]);
        expect(await pending).toBe(false);
        expect(h.openLibrary.document).not.toHaveBeenCalled();
        await expect(h.sheet.markChecked!()).rejects.toThrow(/preview changed/u);
        expect(h.writes).toHaveLength(0);
    });

    it('refuses a shorter volume until the reader corrects their current page, then previews and undoes the refresh', async () => {
        const h = setup('Catalog/Books', 120);
        const before = h.before.replace('Pages:', 'Status: Reading\r\nCurrent Page: 180\r\nProgress: 62\r\nPages:');
        h.texts.set(h.book.path,before);
        const sheet = await h.open();
        await expect(sheet.load()).rejects.toThrow(/Current Page/u);
        expect(h.writes).toEqual([]);
        const corrected = before.replace('Page: 180','Page: 90').replace('Progress: 62','Progress: 31');
        h.texts.set(h.book.path,corrected);
        const reopened = await h.open(), plan = await reopened.load();
        expect(plan.changes.map(change => change.label)).toEqual(['Pages','Progress']);
        await reopened.save(plan);
        expect(splitMediaFrontmatter(h.texts.get(h.book.path)!).fm).toMatchObject({Pages:'120',Progress:75,'Current Page':90,Status:'Reading'});
        await vi.mocked(undoToast).mock.calls[0][1]?.();
        expect(h.texts.get(h.book.path)).toBe(corrected);
    });

    it.each(['289', 'my edition'])('preserves the arrangement and reviews a Pages cell containing %s', async value => {
        const h = setup('Catalog/Books', 312, undefined, undefined, 'New Press');
        const before = h.before.replace('Type: Book', 'Type: book\r\nBook Schema Version: 1\r\nPublisher: Old Press')
            + `\r\n## Details\r\n\r\n| Property | Value |\r\n| --- | --- |\r\n| Publisher | Old Press |\r\n| Pages | ${value} |\r\n\r\n## Summary\r\nMine`;
        h.texts.set(h.book.path, before);
        const sheet = await h.open(), plan = await sheet.load();
        const sync = value === '289';
        expect(plan).toMatchObject({details: {synced: sync ? expect.arrayContaining(['Publisher', 'Pages']) : ['Publisher'], skipped: sync ? [] : ['Pages']}});
        const expectedBody = splitMediaFrontmatter(before).body.replace('| Pages | 289 |', '| Pages | 312 |').replace('| Publisher | Old Press |', '| Publisher | New Press |');
        expect(splitMediaFrontmatter(plan.documents[0].content).body).toBe(expectedBody);
        expect(h.writes).toHaveLength(0);
        await sheet.save(plan);
        expect(h.texts.get(h.book.path)).toBe(plan.documents[0].content);
        await vi.mocked(undoToast).mock.calls[0][1]?.();
        expect(h.texts.get(h.book.path)).toBe(before);
    });

    it('updates only reviewed metadata in a custom folder and can Undo after changing folders', async () => {
        const h = setup(), sheet = await h.open(), plan = await sheet.load();
        expect(plan.changes.map(change => change.label)).toEqual(['Pages']);
        expect(plan).toMatchObject({details: {synced: [], skipped: []}});
        await sheet.save(plan);
        expect(h.texts.get(h.book.path)).toContain('Pages: "312" # quote retained');
        expect(h.texts.get(h.book.path)).toContain('Author: ["[[Local author]]"]');
        expect(h.texts.get(h.book.path)?.endsWith('My prose\r\n')).toBe(true);
        expect(h.texts.get(h.book.path)?.startsWith('\uFEFF')).toBe(true);
        h.select(h.other.path);
        await vi.mocked(undoToast).mock.calls[0][1]?.();
        expect(h.texts.get(h.book.path)).toBe(h.before);
    });

    it('refuses a folder round trip inside the Facts checked write callback', async () => {
        const h = setup('Library/Books', 289), sheet = await h.open(), plan = await sheet.load();
        expect(plan.changes).toHaveLength(0);
        const process = h.app.vault.process.bind(h.app.vault);
        vi.spyOn(h.app.vault, 'process').mockImplementationOnce((file, change) => {
            h.select(h.other.path);
            h.select(h.root.path);
            return process(file, change);
        });
        await expect(sheet.markChecked!()).rejects.toThrow('settings changed');
        expect(h.writes).toHaveLength(0);
        expect(h.texts.get(h.book.path)).toBe(h.before);
    });

    it('refuses assigning a duplicate provider identity even with missing peer metadata', async () => {
        const isbn = '9781234567897', h = setup('Library/Books', 289, isbn);
        const peer = h.addFile(h.root.path + '/Other work.md', `---\nType: Book\nISBN 13: "${isbn}"\n---\n`);
        const sheet = await h.open(), plan = await sheet.load();
        expect(plan.changes.map(change => change.label)).toContain('ISBN 13');
        await expect(sheet.save(plan)).rejects.toThrow('another Book');
        expect(h.writes).toHaveLength(0);
        expect(h.texts.get(peer.path)).toContain(isbn);
        expect(h.texts.get(h.book.path)).toBe(h.before);
    });
    it('only one simultaneous metadata save can claim a new ISBN in a selected folder', async () => {
        const isbn = '9781234567897', h = setup('Library/Books', 289, isbn);
        const peer = h.addFile(h.root.path + '/Other work.md', '---\nType: Book\nGoogle Books ID: peer\nOpen Library Key: /books/OL2M\n---\n') as unknown as TFile;
        const a = await h.open(), aPlan = await a.load();
        const b = await h.open(peer), bPlan = await b.load();
        const process = h.app.vault.process.bind(h.app.vault);
        let resume!: () => void, started!: () => void;
        const entered = new Promise<void>(resolve => {started = resolve;});
        const resumeA = new Promise<void>(resolve => {resume = resolve;});
        vi.spyOn(h.app.vault, 'process').mockImplementationOnce(async (file, change) => {
            started();
            await resumeA;
            return process(file, change);
        });
        const pending = a.save(aPlan);
        await entered;
        try {await expect(b.save(bPlan)).rejects.toThrow('already');}
        finally {resume(); await pending;}
        expect(h.texts.get(h.book.path)).toContain(isbn);
        expect(h.texts.get(peer.path)).not.toContain(isbn);
    });

    it('keeps the new ISBN when a peer takes the old one before Undo', async () => {
        const old = '9781234567002', next = '9781234567897';
        const h = setup('Catalog/Books', 289, next, old), sheet = await h.open();
        await expect(sheet.load()).rejects.toThrow(/don’t match/u);
        expect(h.writes).toHaveLength(0);
        const undo = await h.correct(old, next), after = h.texts.get(h.book.path);
        const peer = h.addFile(h.root.path + '/New edition.md', `---\nType: Book\nISBN 13: "${old}"\n---\n`);
        await expect(undo?.()).rejects.toThrow(peer.path);
        expect(h.writes).toHaveLength(1);
        expect(h.texts.get(h.book.path)).toBe(after);
        expect(h.texts.get(peer.path)).toContain(old);
    });

    it('tells the user to reopen after the reviewed content changes', async () => {
        const h = setup(), sheet = await h.open(), plan = await sheet.load();
        const newer = h.before + 'Latest edit\r\n';
        h.texts.set(h.book.path, newer);
        await expect(sheet.save(plan)).rejects.toThrow('reopen');
        expect(h.texts.get(h.book.path)).toBe(newer);
        const reopened = await h.open(), freshPlan = await reopened.load();
        await reopened.save(freshPlan);
        expect(h.texts.get(h.book.path)?.endsWith('Latest edit\r\n')).toBe(true);
    });

    it.each([false, true])('protects an ID-restoring Undo when Books expands (during process: %s)', async changeInside => {
        const old = '9781234567002', next = '9781234567897';
        const h = setup('Catalog/Fiction', 289, next, old), sheet = await h.open();
        await expect(sheet.load()).rejects.toThrow(/don’t match/u);
        expect(h.writes).toHaveLength(0);
        const undo = await h.correct(old, next), after = h.texts.get(h.book.path);
        h.files.set('Catalog', new TFolder('Catalog'));
        const peer = h.addFile('Catalog/Peer.md', `---\nType: Book\nISBN 13: "${old}"\n---\n`);
        const expand = () => h.select('Catalog');
        if (changeInside) {
            const process = h.app.vault.process.bind(h.app.vault);
            vi.spyOn(h.app.vault, 'process').mockImplementationOnce((file, change) => {expand(); return process(file, change);});
        } else expand();
        await expect(undo?.()).rejects.toThrow('Books folder now includes the original folder');
        expect(h.writes).toHaveLength(1);
        expect(h.texts.get(h.book.path)).toBe(after);
        expect(h.texts.get(peer.path)).toContain(old);
        h.select(h.root.path);
        await undo?.();
        expect(h.texts.get(h.book.path)).toBe(h.before);
    });

});
