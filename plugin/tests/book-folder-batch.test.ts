import type {TFile} from 'obsidian';
import {describe, expect, it, vi} from 'vitest';
import {captureBookFolderScope} from '../src/book-folder-scope';
import {MediaCreationWriter, type CreationRequest} from '../src/media-creation';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

installObsidianDom();
const root = 'Collections/Books', other = 'Collections/Other', today = '2026-11-02';
const request = (title: string, id: string): Extract<CreationRequest, {medium: 'book'}> => ({
    medium: 'book', metadata: {id, googleBooksId: id, title, authors: ['Fixture author']},
    today, status: 'Index', finish: {date: today, grade: ''},
});

function setup() {
    const f = createMockApp();
    for (const path of [root, other, root + '/Essays', 'Library/Books']) f.files.set(path, new TFolder(path));
    Object.assign(f.raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (path: string) => {
            const entry = f.files.get(path);
            return entry instanceof TFolder ? entry : null;
        },
        readBinary: async (file: TFile) => {
            const text = f.texts.get(file.path);
            if (text === undefined) throw new Error('Missing fixture');
            return new TextEncoder().encode(text).buffer;
        },
    });
    Object.assign(f.raw.fileManager, {
        trashFile: async (file: TFile) => { f.files.delete(file.path); f.texts.delete(file.path); },
    });
    let book = root, revision = 1;
    const scope = captureBookFolderScope(f.app.vault, () => ({selection: {version: 1, paths: {book}}, revision}));
    const writer = new MediaCreationWriter(f.app, 'book', 'production', () => true, undefined, undefined, scope);
    const choose = (next: string) => {book = next; revision++;};
    return {...f, writer, choose};
}

describe('configured Books batch writer', () => {
    it('creates the whole batch in the selected folder and undoes against the original files after reassignment', async () => {
        const f = setup();
        const decoy = f.addFile('Library/Books/Decoy.md', '---\nType: book\nGoogle Books ID: fixture-a\n---\nDecoy.');
        f.addFile(root + '/Empty.md', '---\n---\nText below empty properties.');
        f.addFile(root + '/Wrong Type.md', '---\nType: movie\nGoogle Books ID: fixture-b\n---\n');
        const read = vi.spyOn(f.app.vault, 'readBinary');
        const docs = await Promise.all([request('A book', 'fixture-a'), request('Another book', 'fixture-b')].map(r => f.writer.prepare(r)));
        const {id} = await f.writer.commit(docs, 'Books added', {silent: true});
        expect(f.writes.map(write => write.path)).toEqual([root + '/A book.md', root + '/Another book.md']);
        expect(read.mock.calls.every(([file]) => file.path.startsWith(root + '/'))).toBe(true);
        f.choose(other);
        await f.writer.undo(id);
        expect(docs.every(doc => !f.texts.has(doc.path))).toBe(true);
        expect(f.texts.get(decoy.path)).toContain('Decoy.');
    });

    it('refuses the whole batch when a differently named nested Book has a duplicate ID hidden by stale metadata', async () => {
        const f = setup();
        const peer = f.addFile(root + '/Essays/Existing.md', '\uFEFF---\r\ntype: Book\r\nGoogle Books ID: fixture-b\r\n---\r\nKeep.');
        f.raw.metadataCache.getFileCache = () => ({frontmatter: {Type: 'book', 'Google Books ID': 'old'}});
        const docs = await Promise.all([request('A book', 'fixture-a'), request('Another book', 'fixture-b')].map(r => f.writer.prepare(r)));
        await expect(f.writer.commit(docs)).rejects.toThrow(/provider item already exists/u);
        expect(f.writes).toEqual([]);
        expect(f.texts.get(peer.path)).toContain('Keep.');
    });

    it.each([
        ['google_books_id: google:fixture-a', {}],
        ['ISBN: "978-1-23456-789-7"', {isbn13: '9781234567897'}],
        ['ISBN10: "0-306-40615-2"', {isbn10: '0306406152'}],
        ['ISBN10: "0-306-40615-2"', {isbn13: '9780306406157'}],
        ['ISBN13: "9780306406157"', {isbn10: '0306406152'}],
        ['open_library_key: https://openlibrary.org/works/OL123W?ref=old', {openLibrary: '/works/OL123W'}],
    ] as const)('recognizes an existing Book by the legacy field %s', async (property, extra) => {
        const f = setup();
        f.addFile(root + '/Existing.md', `---\nType: book\n${property}\n---\nHuman prose.`);
        const next = request('A book', 'fixture-a');
        const doc = await f.writer.prepare({...next, metadata: {...next.metadata, ...extra}});
        await expect(f.writer.commit([doc])).rejects.toThrow(/provider item already exists/u);
        expect(f.writes).toEqual([]);
    });

    it('blocks equivalent ISBNs in separate creations, allowing both lengths on one edition', async () => {
        const f = setup();
        const edition = (id: string, title: string, isbn: {isbn10?: string; isbn13?: string}) =>
            f.writer.prepare({...request(title, id), metadata: {id, title, authors: [], ...isbn}});
        const ten = await edition('/books/OL1M', 'Ten', {isbn10: '0306406152'});
        const thirteen = await edition('/books/OL2M', 'Thirteen', {isbn13: '9780306406157'});
        await expect(f.writer.commit([ten, thirteen])).rejects.toThrow(/duplicate provider/u);
        expect(f.writes).toEqual([]);
        const both = await edition('/books/OL1M', 'Both', {isbn10: '0306406152', isbn13: '9780306406157'});
        const other = await edition('/books/OL2M', 'Other edition', {isbn13: '9780140328721'});
        const result = await f.writer.commit([both, other]);
        expect(f.texts.get(both.path)).toBe(both.content);
        expect(f.texts.get(other.path)).toBe(other.content);
        await f.writer.undo(result.id);
        expect(f.texts.has(both.path) || f.texts.has(other.path)).toBe(false);
    });

    it.each(['edit', 'replace'])('preserves a newer %s to the first Book during final verification of the second', async change => {
        const f = setup();
        const a = await f.writer.prepare(request('A book', 'fixture-a'));
        const b = await f.writer.prepare(request('Another book', 'fixture-b'));
        const later = a.content.replace('fixture-a', 'fixture-b');
        const read = f.app.vault.readBinary.bind(f.app.vault);
        let changed = false;
        vi.spyOn(f.app.vault, 'readBinary').mockImplementation(async file => {
            if (!changed && file.path === b.path) {
                changed = true;
                if (change === 'replace') f.addFile(a.path, later);
                else {
                    f.texts.set(a.path, later);
                    (f.files.get(a.path) as TFile).stat.mtime++;
                }
            }
            return read(file);
        });
        await expect(f.writer.commit([a, b], 'Books added', {silent: true})).rejects.toThrow(/check .*A book/u);
        expect(f.texts.get(a.path)).toBe(later);
        expect(f.texts.has(b.path)).toBe(false);
    });

    it.each([1, 2])('keeps both Books when the first changes on verification read %d of the second during Undo', async changeOnRead => {
        const f = setup();
        const a = await f.writer.prepare(request('A book', 'fixture-a'));
        const b = await f.writer.prepare(request('Another book', 'fixture-b'));
        const {id} = await f.writer.commit([a, b], 'Books added', {silent: true});
        const later = a.content + 'My newer edit.';
        let secondReads = 0;
        const read = f.app.vault.readBinary.bind(f.app.vault);
        vi.spyOn(f.app.vault, 'readBinary').mockImplementation(async file => {
            if (file.path === b.path && ++secondReads === changeOnRead) {
                f.texts.set(a.path, later);
                (f.files.get(a.path) as TFile).stat.mtime++;
            }
            return read(file);
        });

        await expect(f.writer.undo(id)).rejects.toThrow(/newer Book edits/u);
        expect(f.texts.get(a.path)).toBe(later);
        expect(f.texts.get(b.path)).toBe(b.content);
    });

    it('restores acknowledged creations if a peer gains a conflicting ID during the batch', async () => {
        const f = setup();
        const initial = '---\nType: book\nGoogle Books ID: unrelated\n---\nKeep.';
        const peer = f.addFile(root + '/Peer.md', initial);
        const duplicate = initial.replace('unrelated', 'fixture-a');
        const create = f.app.vault.create.bind(f.app.vault);
        vi.spyOn(f.app.vault, 'create').mockImplementationOnce(async (path, content) => {
            const created = await create(path, content);
            f.texts.set(peer.path, duplicate);
            peer.stat.mtime++;
            return created;
        });
        const docs = await Promise.all([request('A book', 'fixture-a'), request('Another book', 'fixture-b')].map(r => f.writer.prepare(r)));
        await expect(f.writer.commit(docs)).rejects.toThrow(/Books folder contents changed/u);
        expect(docs.every(doc => !f.texts.has(doc.path))).toBe(true);
        expect(f.texts.get(peer.path)).toBe(duplicate);
    });
});

it('turns the reviewed Google list edition into an actual scoped Book and restores the folder with exact batch Undo', async () => {
    const {ListProviders} = await import('../src/list-add-providers'), {parseBulkLines} = await import('../src/list-add');
    const f = setup(), neighbor = f.addFile(root + '/Essays/Neighbor.md', '---\r\nType: Book\r\n---\r\nMy review.\r\n');
    const original = new Map(f.texts);
    const volume = {source:'googleBooks',id:'volScoped',sourceUrl:'https://books.google.com/books?id=volScoped',volumeInfo:{
        title:'A fixture',authors:['A Writer'],publishedDate:'1980-06',industryIdentifiers:[{type:'ISBN_13',identifier:'9780140328721'}],
        description:'do-not-save-description',imageLinks:{thumbnail:'https://books.google.com/books/content?id=volScoped&img=1'}}};
    const providers = new ListProviders({googleBooks:{configured:async()=>true,search:async()=>[volume],volume:async()=>volume}} as never,'book');
    const [choice] = await providers.lookup(parseBulkLines('A fixture')[0]);
    const reviewed = await providers.details(choice,'Index',today);
    const doc = await f.writer.prepare({...reviewed,medium:'book'} as CreationRequest);
    const batch = await f.writer.commit([doc],'one reviewed book',{silent:true});
    expect(doc.path).toBe(root+'/A fixture.md');
    const content=f.texts.get(doc.path)!;
    expect(content).toContain('Google Books ID: volScoped'); expect(content).toContain(volume.sourceUrl); expect(content).toContain('9780140328721');
    expect(content).not.toMatch(/do-not-save-description|books\/content/u); expect(f.texts.get(neighbor.path)).toBe(original.get(neighbor.path));
    await f.writer.undo(batch.id); expect(f.texts).toEqual(original);
});
