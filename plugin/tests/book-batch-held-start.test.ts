import {expect, it} from 'vitest';
import type {TFile} from 'obsidian';
import {captureBookFolderScope} from '../src/book-folder-scope';
import {QueueJournal} from '../src/queue-journal';
import {createMockApp, TFolder} from './obsidian-mock';

const root = 'Shelf/Books';
const held = '\uFEFF---\r\nType: Book\r\nStatus: Queue\r\nDate Completed: 2021-01-07\r\nDate Started: 2021-02-09\r\n---\r\nMy notes\r\n';
function fixture() {
    const m = createMockApp(), journal = new QueueJournal(m.app);
    const folder = new TFolder(root);
    m.files.set(root, folder);
    Object.assign(m.raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (path: string) => m.files.get(path) ?? null,
        readBinary: async (file: TFile) => new TextEncoder().encode(await m.raw.vault.adapter.read(file.path)).buffer,
    });
    const scope = captureBookFolderScope(m.app.vault, () => ({selection: {version: 1, paths: {book: root}}, revision: 1}));
    const change = (texts: string[], status = 'Reading') => journal.setStatuses(texts.map((text, i) => ({
        file: m.addFile(root + '/' + i + '.md', text) as unknown as TFile, status,
    })), {folder: scope, active: () => true}, true);
    return {...m, journal, change};
}

it.each([
    held.replace('Status: Queue','Status: Completed').replace('2021-02-09','2021-01-01'),
    held.replace('2021-02-09','2021-01-01'),
])('preflights the entire selection before replacing a prior start %#', async before => {
    const f = fixture();
    await expect(f.change([held, before])).rejects.toThrow();
    expect(f.writes).toEqual([]);
});
it('does not restore Completed over a paused later read', async () => {
    const f = fixture();
    await expect(f.change([held], 'Completed')).rejects.toThrow();
    expect(f.writes).toEqual([]);
});
it('resumes a clearly later paused read and restores the exact Book on Undo', async () => {
    const f = fixture(), result = await f.change([held]);
    expect(f.texts.get(root + '/0.md')).toBe(held.replace('Status: Queue', 'Status: Reading'));
    await f.journal.undo(result.id);
    expect(f.texts.get(root + '/0.md')).toBe(held);
});
