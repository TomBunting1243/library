import type {TFile} from 'obsidian';
import {describe, expect, it, vi} from 'vitest';
import {captureBookFolderScope, checkCurrentBookFolder, isScopedBookNote, isScopedBookPath} from '../src/book-folder-scope';
import {replaceScopedBook} from '../src/book-folder-replacement';
import type {MediaFolderRevision} from '../src/media-folders';
import {createMockApp, TFolder} from './obsidian-mock';

const home = 'Catalog/Books';
const alternate = 'Local/Books';
const before = '\uFEFF---\r\nType: Book\r\nTitle: "Fixture" # keep\r\nStatus: Queue\r\n---\r\n## Notes\r\nMy words.\r\n';
const after = before.replace('Status: Queue', 'Status: Reading');

function setup() {
    const mock = createMockApp();
    for (const name of [home, alternate, `${home}/Essays`]) mock.files.set(name, new TFolder(name));
    Object.assign(mock.raw.vault, {
        configDir: '.obsidian',
        readBinary: async (file: TFile) => new TextEncoder().encode(await mock.raw.vault.adapter.read(file.path)).buffer,
        getFolderByPath: (path: string) => {
            const found = mock.files.get(path);
            return found instanceof TFolder ? found : null;
        },
    });
    const {app} = mock;
    const path = `${home}/Essays/Fixture.md`;
    const file = mock.addFile(path, before) as unknown as TFile;
    let selection: MediaFolderRevision = {selection: {version: 1, paths: {book: home}}, revision: 1};
    const readSelection = () => selection;
    const scope = captureBookFolderScope(app.vault, readSelection);
    let alive = true;
    const originalProcess = app.vault.process.bind(app.vault);
    return {
        ...mock, app, path, file, scope, originalProcess, readSelection,
        choose: (book = alternate) => { selection = {selection: {version: 1, paths: {book}}, revision: selection.revision + 1}; },
        close: () => { alive = false; },
        save: (draft = {file, path, before, after}, verify?: () => void) => replaceScopedBook(app, scope, draft, () => alive, verify),
    };
}

describe('selected Books folder authority', () => {
    it('uses the discovery declaration and admits only canonical nested paths in the selected scope', () => {
        const f = setup();
        expect(f.scope.medium).toBe('book');
        expect(isScopedBookPath(f.path, f.scope)).toBe(true);
        for (const path of [`${home}-old/Fixture.md`, `${home}/../Fixture.md`, `${home}/.hidden/Fixture.md`, `${home}/Fixture.md/other.txt`, 'Library/Books/Books.md']) {
            expect(isScopedBookPath(path, path.startsWith('Library/') ? {path: 'Library/Books'} : f.scope)).toBe(false);
        }
        expect(isScopedBookNote({type: ' BOOK '})).toBe(true);
        expect(isScopedBookNote({Type: 'article', type: 'book'})).toBe(false);
        expect(isScopedBookNote({Title: 'Fixture', Author: 'Example'})).toBe(false);
    });

    it('rejects an explicit unassigned or private root without probing that folder', () => {
        const f = setup();
        const get = vi.spyOn(f.app.vault, 'getFolderByPath');
        expect(() => captureBookFolderScope(f.app.vault, () => ({selection: {version: 1, paths: {}}, revision: 1}))).toThrow(/unavailable/u);
        for (const book of ['Library/Podcast/Things', 'Library/Articles/Archive', '.obsidian/Books']) {
            expect(() => captureBookFolderScope(f.app.vault, () => ({selection: {version: 1, paths: {book}}, revision: 1}))).toThrow(/unavailable/u);
        }
        expect(get).not.toHaveBeenCalled();
    });

    it('rejects a copied scope, a different vault and a settings round trip', () => {
        const f = setup();
        expect(() => checkCurrentBookFolder(f.app.vault, {...f.scope})).toThrow(/trusted/u);
        expect(() => checkCurrentBookFolder(setup().app.vault, f.scope)).toThrow(/trusted/u);
        f.choose(); f.choose(home);
        expect(() => checkCurrentBookFolder(f.app.vault, f.scope)).toThrow(/settings changed/u);
    });
});

describe('selected Books folder replacement', () => {
    it('preserves BOM, CRLF and authored prose, and exactly undoes after a settings change', async () => {
        const f = setup();
        const undo = await f.save();
        expect(f.texts.get(f.path)).toBe(after);
        f.choose();
        await undo();
        expect(f.texts.get(f.path)).toBe(before);
        expect(f.writes.map(w => w.path)).toEqual([f.path, f.path]);
    });

    it('revalidates the selected folder and scan inside the write callback', async () => {
        const f = setup();
        vi.spyOn(f.app.vault, 'process').mockImplementationOnce((file, edit) => {
            f.choose();
            return f.originalProcess(file, edit);
        });
        await expect(f.save()).rejects.toThrow(/settings changed/u);
        expect(f.writes).toEqual([]);
        const g = setup();
        await expect(g.save(undefined, () => { throw new Error('new peer'); })).rejects.toThrow(/new peer/u);
        expect(g.writes).toEqual([]);
    });

    it('keeps an unacknowledged postimage from another writer', async () => {
        const f = setup();
        const process = vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (_file, edit) => {
            edit(before);
            f.texts.set(f.path, after);
            throw new Error('lost acknowledgement');
        });
        await expect(f.save()).rejects.toMatchObject({hasPartialWrites: true, uncertainPaths: [f.path]});
        expect(f.texts.get(f.path)).toBe(after);
        expect(process).toHaveBeenCalledTimes(1);
    });

    it('restores an acknowledged save when the selection changes during publication', async () => {
        const f = setup();
        vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            const saved = await f.originalProcess(file, edit);
            f.choose();
            return saved;
        });
        await expect(f.save()).rejects.toThrow(/settings changed/u);
        expect(f.texts.get(f.path)).toBe(before);
        expect(f.writes.map(w => w.content)).toEqual([after, before]);
    });

    it('preserves a newer edit while recovering a failed acknowledged save', async () => {
        const f = setup();
        const newer = after + 'My newer edit.\r\n';
        vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            const saved = await f.originalProcess(file, edit);
            f.choose();
            f.texts.set(f.path, newer);
            return saved;
        });
        await expect(f.save()).rejects.toMatchObject({hasPartialWrites: true, uncertainPaths: [f.path]});
        expect(f.texts.get(f.path)).toBe(newer);
        expect(f.writes).toHaveLength(1);
    });

    it('refuses Undo after a same-path folder or note is replaced, or the host closes', async () => {
        for (const replace of [(f: ReturnType<typeof setup>) => f.files.set(home, new TFolder(home)),
            (f: ReturnType<typeof setup>) => f.addFile(f.path, after), (f: ReturnType<typeof setup>) => f.close()]) {
            const f = setup();
            const undo = await f.save();
            replace(f);
            await expect(undo()).rejects.toThrow(/replaced|closed/u);
            expect(f.texts.get(f.path)).toBe(after);
        }
    });

    it('invalidates an older Undo after another acknowledged Book edit returns the same bytes', async () => {
        const f = setup();
        const first = await f.save();
        const backlog = after.replace('Reading', 'Backlog');
        await f.save({file: f.file, path: f.path, before: after, after: backlog});
        const current = await f.save({file: f.file, path: f.path, before: backlog, after});
        await expect(first()).rejects.toThrow(/newer Book edit/u);
        await current();
        expect(f.texts.get(f.path)).toBe(backlog);
    });

    it('retires an Undo receipt when a rejected restoration has indistinguishable bytes', async () => {
        const f = setup();
        const undo = await f.save();
        const process = vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (_file, edit) => {
            edit(after);
            f.texts.set(f.path, before);
            throw new Error('lost Undo acknowledgement');
        });
        await expect(undo()).rejects.toMatchObject({hasPartialWrites: true, uncertainPaths: [f.path]});
        expect(f.texts.get(f.path)).toBe(before);
        f.texts.set(f.path, after);
        await expect(undo()).rejects.toThrow(/newer Book edit/u);
        expect(f.texts.get(f.path)).toBe(after);
        expect(process).toHaveBeenCalledTimes(1);
    });

    it('rejects stale, malformed and non-Book text before changing the note', async () => {
        const f = setup();
        const process = vi.spyOn(f.app.vault, 'process');
        for (const bad of [after.replace('Book', 'Article'), after.replace('Book', 'Book\r\nType: Book'), after.replace('Fixture', 'Fix\u0000ture')]) {
            await expect(f.save({file: f.file, path: f.path, before, after: bad})).rejects.toThrow(/Book|YAML/u);
        }
        expect(process).not.toHaveBeenCalled();
        const newer = before + 'Newer.\r\n';
        f.texts.set(f.path, newer);
        await expect(f.save()).rejects.toThrow(/changed/u);
        expect(f.texts.get(f.path)).toBe(newer);
        expect(f.writes).toEqual([]);
    });

    it('refuses a preimage that lost its BOM in a text adapter', async () => {
        const f = setup();
        await expect(f.save({file: f.file, path: f.path, before: before.slice(1), after: after.slice(1)})).rejects.toThrow(/changed/u);
        expect(f.texts.get(f.path)).toBe(before);
        expect(f.writes).toEqual([]);
    });
});

describe('equivalent ISBNs in a selected Books folder', () => {
    const ten = 'ISBN 10: "123456713X"', thirteen = 'ISBN 13: "9781234567132"';
    const identified = (field: string) => before.replace('Status:', field + '\r\nStatus:');
    const peerPath = home + '/Peer.md';

    it.each([[ten, thirteen], [thirteen, ten]])('refuses a newly matched ISBN already held as %s', async (held, next) => {
        const f = setup();
        f.addFile(peerPath, identified(held));
        const work = identified('Open Library Key: /works/OL12W');
        f.texts.set(f.path, work);
        await expect(f.save({file: f.file, path: f.path, before: work, after: work.replace('Status:', next + '\r\nStatus:')}))
            .rejects.toThrow(/another Book already has the provider ID/u);
        expect(f.writes).toEqual([]);
        expect(f.texts.get(f.path)).toBe(work);
        expect(f.texts.get(peerPath)).toBe(identified(held));
    });

    it('still checks a newly added spelling when the original ISBN was already present', async () => {
        const f = setup();
        f.addFile(peerPath, identified(thirteen));
        f.texts.set(f.path, identified(ten));
        await expect(f.save({file: f.file, path: f.path, before: identified(ten), after: identified(ten + '\r\n' + thirteen)}))
            .rejects.toThrow(/another Book/u);
        expect(f.writes).toEqual([]);
    });

    it('recovers an acknowledged spelling swap under its own still-held claim', async () => {
        const f = setup();
        f.texts.set(f.path, identified(ten));
        const draft = {file: f.file, path: f.path, before: identified(ten), after: identified(thirteen)};
        vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            const result = await f.originalProcess(file, edit);
            f.addFile(peerPath, before);
            return result;
        });
        await expect(f.save(draft)).rejects.toThrow(/folder changed during matching/u);
        expect(f.writes.map(write => write.content)).toEqual([draft.after, draft.before]);
        await f.save(draft);
        expect(f.texts.get(f.path)).toBe(draft.after);
    });

    it.each(['undo', 'rollback'])('protects %s and restores exact original bytes after a conflicting peer leaves', async mode => {
        const f = setup();
        const original = identified('ISBN10: "1-23456-713-X"');
        f.texts.set(f.path, original);
        const undo = await f.save({file: f.file, path: f.path, before: original, after});
        f.addFile(peerPath, identified(thirteen));
        await expect(undo.preflight()).rejects.toThrow(/another Book/u);
        if (mode === 'undo') await expect(undo()).rejects.toMatchObject({retryableUndo: true});
        else await expect(undo.rollback()).rejects.toThrow(/another Book/u);
        expect(f.texts.get(f.path)).toBe(after);
        expect(f.writes).toHaveLength(1);
        f.files.delete(peerPath);
        f.texts.delete(peerPath);
        await undo.preflight();
        if (mode === 'undo') await undo();
        else await undo.rollback();
        expect(f.texts.get(f.path)).toBe(original);
    });

    it('reserves the equivalent ISBN before either concurrent save publishes', async () => {
        const f = setup();
        const other = f.addFile(peerPath, before) as unknown as TFile;
        const contender = {file: other, path: peerPath, before, after: identified(ten)};
        vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            await expect(f.save(contender)).rejects.toThrow(/already being added/u);
            return f.originalProcess(file, edit);
        });
        const undo = await f.save({file: f.file, path: f.path, before, after: identified(thirteen)});
        expect(f.texts.get(peerPath)).toBe(before);
        await undo();
        await f.save(contender);
        expect(f.texts.get(peerPath)).toBe(identified(ten));
    });
});
