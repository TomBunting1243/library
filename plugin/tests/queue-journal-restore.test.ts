import {describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {captureBookBatchScope} from '../src/book-batch-scope';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {ProductionEdits} from '../src/production-edits';
import {QueueJournal, QueuePartialError} from '../src/queue-journal';
import {createMockApp, TFolder} from './obsidian-mock';

const movie = 'Library/Movies', books = 'Reading/Books', other = 'Shelf/Movies';
const before = '\uFEFF---\r\nType: Movie\r\nStatus: Queue\r\nQueue Position: 9\r\nPrivate: [one, two] # keep\r\n---\r\nMy own prose.';
const after = before.replace('Position: 9', 'Position: 1');

function fixture() {
    const f = createMockApp(), {vault} = f.app;
    for (const path of [movie, books, other, 'Library/Books']) f.files.set(path, new TFolder(path));
    let revision = 0;
    const read = () => ({revision, selection: {version: 1, paths: revision
        ? {movie: other, book: 'Library/Books'} : {movie, book: books}}});
    Object.assign(vault, {
        configDir: '.obsidian',
        getFolderByPath: (path: string) => f.files.get(path) ?? null,
        readBinary: async (file: TFile) => new TextEncoder().encode(await vault.adapter.read(file.path)).buffer,
    });
    Object.assign(f.app.metadataCache, {getFileCache: (file: TFile) => ({
        frontmatter: splitMediaFrontmatter(f.texts.get(file.path)!).fm,
    })});
    ProductionEdits.beginSession(f.app, {scopedBooks: true, readMediaFolders: read});
    const journal = new QueueJournal(f.app);
    const add = (name: string, root = movie) => f.addFile(root + '/' + name + '.md',
        root === books ? before.replace('Movie', 'Book') : before) as unknown as TFile;
    const scope = captureBookBatchScope(vault, read, () => true);
    const move = (files: TFile[], exact = true) => journal.setPositions(
        files.map(file => ({file, position: 1})), exact ? scope : undefined);
    return {...f, journal, add, move, reassign: () => {revision++;}, vault, process: vault.process.bind(vault)};
}

describe('QueueJournal rejected restorations', () => {
    it.each([true, false])('reports the original rejection after both writes commit and reject (scoped = %s)', async scoped => {
        const f = fixture(), file = f.add('One'), cause = new Error('Save acknowledgement lost');
        if (!scoped) Reflect.deleteProperty(f.vault, 'readBinary');
        const publish = vi.spyOn(f.vault, 'process').mockImplementation(async (target, edit) => {
            const saved = await f.process(target, edit);
            if (saved === after) throw cause;
            throw Error('Restore acknowledgement lost');
        });
        await expect(f.move([file], scoped)).rejects.toBe(cause);
        expect(publish).toHaveBeenCalledTimes(2);
        expect(f.writes.map(write => write.content)).toEqual([after, before]);
        expect(f.texts.get(file.path)).toBe(before);
        expect(f.journal.status()).toEqual({pending: false, undoEntries: 0});
    });

    it.each(['plain', 'scoped', 'mixed Book'])('retains only the unresolved change and can retry it after reassignment (%s)', async mode => {
        const f = fixture(), a = f.add('A'), b = f.add('B', mode === 'mixed Book' ? books : movie), c = f.add('C');
        f.add('A', other);
        const original = new Map(f.texts), cause = new Error('Last save acknowledgement lost');
        const calls: string[] = [];
        const publish = vi.spyOn(f.vault, 'process').mockImplementation(async (target, edit) => {
            const restoring = f.texts.get(target.path) !== original.get(target.path);
            calls.push(target.path);
            if (restoring && target === a) throw Error('Temporarily unavailable');
            const saved = await f.process(target, edit);
            if (restoring) throw Error('Restore acknowledgement lost');
            if (target === c) {f.reassign(); throw cause;}
            return saved;
        });
        const failure = await f.move([a, b, c], mode !== 'plain').catch(error => error as unknown);
        expect(failure).toBeInstanceOf(QueuePartialError);
        const partial = failure as QueuePartialError;
        expect(partial.cause).toBe(cause);
        expect(partial.remaining).toBe(1);
        expect(calls).toEqual([a.path, b.path, c.path, c.path, b.path, a.path]);
        expect(f.texts.get(a.path)).toBe(after);
        for (const file of [b, c]) {
            expect(f.texts.get(file.path)).toBe(original.get(file.path));
            f.texts.set(file.path, original.get(file.path) + ' Later human edit.');
        }
        await expect(f.journal.undo(partial.undoId)).rejects.toThrow('Temporarily unavailable');
        expect(f.journal.status()).toEqual({pending: false, undoEntries: 1});
        publish.mockRestore();
        const retry = vi.spyOn(f.vault, 'process');
        await f.journal.undo(partial.undoId);
        expect(retry).toHaveBeenCalledExactlyOnceWith(a, expect.any(Function));
        expect(f.texts.get(a.path)).toBe(before);
        for (const file of [b, c]) expect(f.texts.get(file.path)).toBe(original.get(file.path) + ' Later human edit.');
        expect(f.texts.get(other + '/A.md')).toBe(before);
        expect(f.journal.status()).toEqual({pending: false, undoEntries: 0});
        await expect(f.journal.undo(partial.undoId)).rejects.toThrow('Undo unavailable');
    });

    it.each(['foreign text', 'changed BOM', 'replacement', 'replacement during read', 'edit during read', 'unreadable'])(
        'does not verify a rejected restoration with %s', async problem => {
            const f = fixture(), file = f.add('Original'), read = f.vault.adapter.read.bind(f.vault.adapter);
            const inspect = vi.spyOn(f.vault.adapter, 'read');
            let preserved = before;
            vi.spyOn(f.vault, 'process').mockImplementation(async (target, edit) => {
                const saved = await f.process(target, edit);
                if (saved === after) throw Error('Save acknowledgement lost');
                if (problem === 'foreign text') preserved += ' Newer words.';
                if (problem === 'changed BOM') preserved = before.slice(1);
                f.texts.set(file.path, preserved);
                if (problem === 'replacement') f.add('Original');
                inspect.mockClear();
                if (problem === 'replacement during read') inspect.mockImplementationOnce(async path => {
                    const text = await read(path);
                    f.add('Original');
                    return text;
                });
                if (problem === 'edit during read') inspect.mockImplementationOnce(async path => {
                    const text = await read(path);
                    preserved += ' Another paragraph.';
                    f.texts.set(path, preserved);
                    file.stat.mtime++;
                    return text;
                });
                if (problem === 'unreadable') inspect.mockRejectedValueOnce(Error('Cannot verify'));
                throw Error('Restore acknowledgement lost');
            });
            await expect(f.move([file])).rejects.toMatchObject({remaining: 1});
            if (problem === 'replacement') expect(inspect).not.toHaveBeenCalled();
            else expect(inspect).toHaveBeenCalledExactlyOnceWith(file.path);
            expect(f.texts.get(file.path)).toBe(preserved);
            expect(f.writes).toHaveLength(2);
            expect(f.journal.status()).toEqual({pending: false, undoEntries: 1});
        });

    it('keeps the actual BOM of earlier plain writes as part of their ownership check', async () => {
        const f = fixture(), first = f.add('First'), last = f.add('Last');
        vi.spyOn(f.vault, 'process').mockImplementation(async (target, edit) => {
            const result = await f.process(target, edit);
            if (target === last && result === after) f.texts.set(first.path, after.slice(1));
            if (target === last || result !== after) throw Error('Acknowledgement lost');
            return result;
        });
        await expect(f.move([first, last], false)).rejects.toMatchObject({remaining: 1});
        expect(f.writes.map(write => write.path)).toEqual([first.path, last.path, last.path]);
        expect(f.texts.get(first.path)).toBe(after.slice(1));
        expect(f.texts.get(last.path)).toBe(before);
    });

    it('does not verify a scoped Book under a replacement folder even when the bytes and file handle match', async () => {
        const f = fixture(), book = f.add('Book', books), last = f.add('Last');
        const original = f.texts.get(book.path);
        vi.spyOn(f.vault, 'process').mockImplementation(async (target, edit) => {
            if (target === last) throw Error('Save failed');
            const result = await f.process(target, edit);
            if (result === original) {
                f.files.set(books, new TFolder(books));
                throw Error('Restore acknowledgement lost');
            }
            return result;
        });
        await expect(f.move([book, last])).rejects.toMatchObject({remaining: 1});
        expect(f.vault.getFileByPath(book.path)).toBe(book);
        expect(f.texts.get(book.path)).toBe(original);
        expect(f.writes.map(write => write.path)).toEqual([book.path, book.path]);
        expect(f.journal.status()).toEqual({pending: false, undoEntries: 1});
    });

    it('keeps a rejected Undo retryable when the callback ran but its bytes were never published', async () => {
        const f = fixture(), file = f.add('One'), failure = Error('No space left');
        const saved = await f.move([file]);
        let offered: string | undefined;
        vi.spyOn(f.vault, 'process').mockImplementationOnce(async (target, edit) => {
            offered = edit(f.texts.get(target.path)!);
            throw failure;
        });
        await expect(f.journal.undo(saved.id)).rejects.toBe(failure);
        expect(offered).toBe(before);
        expect(f.texts.get(file.path)).toBe(after);
        expect(f.journal.status()).toEqual({pending: false, undoEntries: 1});
        await f.journal.undo(saved.id);
        expect(f.texts.get(file.path)).toBe(before);
        expect(f.writes.map(write => write.content)).toEqual([after, before]);
        await expect(f.journal.undo(saved.id)).rejects.toThrow('Undo unavailable');
    });

    it.each([movie, books])('finishes a user Undo once when a restored member loses its acknowledgement in %s', async root => {
        const f = fixture(), a = f.add('A'), b = f.add('B', root), originals = new Map(f.texts);
        const saved = await f.move([a, b]);
        f.reassign();
        vi.spyOn(f.vault, 'process').mockImplementationOnce(async (target, edit) => {
            await f.process(target, edit);
            throw Error('Undo acknowledgement lost');
        });
        await f.journal.undo(saved.id);
        expect(f.texts).toEqual(originals);
        expect(f.writes.map(write => write.path)).toEqual([a.path, b.path, b.path, a.path]);
        await expect(f.journal.undo(saved.id)).rejects.toThrow('Undo unavailable');
    });
});
