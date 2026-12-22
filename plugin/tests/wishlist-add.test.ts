import {afterEach, expect, it} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp, TFolder} from './obsidian-mock';
import {bindWishlist, refreshWishlist} from '../src/wishlist';
import {createBookAddCreationHost} from '../src/book-add-creation';
import type {MediaFolderRevision} from '../src/media-folders';

const cleanups: (() => void)[] = [];
afterEach(() => {while (cleanups.length) cleanups.pop()?.();});

function fixture() {
    const m = createMockApp();
    const folder = new TFolder('Reading/Shelf');
    m.files.set(folder.path, folder);
    Object.assign(m.raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (path: string) => m.files.get(path) instanceof TFolder ? m.files.get(path) : null,
        readBinary: async (file: TFile) => new TextEncoder().encode(await m.raw.vault.adapter.read(file.path)).buffer,
    });
    let enabled = false;
    const revision: MediaFolderRevision = {selection: {version: 1, paths: {book: folder.path}}, revision: 1};
    const host = createBookAddCreationHost(m.app, () => revision);
    cleanups.push(bindWishlist(m.app, () => enabled), () => host.dispose());
    return {...m, scope: host.open(), folder, toggle(value: boolean) {enabled = value; refreshWishlist(m.app);}};
}

it('checks the current preference after a manual Wishlist book scan without changing the verifier', async () => {
    const f = fixture();
    const title = 'Future book', today = '2026-12-21';
    const attempt = () => f.scope.manualNewAttempt(title, 'Wishlist', today);
    expect(f.scope.destinations).not.toContain('Wishlist');
    expect(attempt).toThrow(/Wishlist is off/u);
    f.toggle(true);
    expect(f.scope.destinations).toEqual(['Reading', 'Queue', 'Backlog', 'Wishlist', 'Index']);
    const pending = attempt(), {verify} = await pending.scan();
    f.toggle(false);
    expect(f.scope.destinations).not.toContain('Wishlist');
    await expect(pending.add({metadata: {title, manual: true, id: '', authors: []}, status: 'Wishlist'}, 'Add book', verify))
        .rejects.toThrow(/Wishlist is off/u);
    expect(f.writes).toEqual([]);
});

it('checks Wishlist at Book publication, allows unrelated edits and exact Undo while off', async () => {
    const f = fixture();
    const path = f.folder.path + '/Existing.md';
    const before = '---\nType: book\nstatus: Backlog\n---\nMy review.\n';
    const after = before.replace('Backlog', 'Wishlist');
    const file = f.addFile(path, before) as unknown as TFile;
    const plan = {file, path, before, after};
    f.toggle(true);
    await expect(f.scope.replace(plan, 'Add book', () => f.toggle(false))).rejects.toThrow(/Wishlist is off/u);
    expect(f.writes).toEqual([]);
    f.toggle(true);
    const undo = await f.scope.replace(plan, 'Add book');
    f.toggle(false);
    await undo();
    expect(f.texts.get(path)).toBe(before);
    f.toggle(true);
    const older = await f.scope.replace(plan, 'Add book');
    f.toggle(false);
    const undoEdit = await f.scope.replace({file, path, before: after, after: after + 'More writing.\n'}, 'Edit');
    expect(f.texts.get(path)).toContain('status: Wishlist');
    await expect(older()).rejects.toThrow(/newer Book edit prevents Undo/u);
    await undoEdit();
    expect(f.texts.get(path)).toBe(after);
});
