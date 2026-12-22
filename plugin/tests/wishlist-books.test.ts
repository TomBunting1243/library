import type {TFile} from 'obsidian';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {assertBookMove, renderBook, updateBookProgress} from '../src/media-add-writer-core';
import {withoutBom} from '../src/note-bom';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {BookProductionBridge} from '../src/production-bridge-book';
import {ProductionEdits} from '../src/production-edits';
import {bindWishlist} from '../src/wishlist';
import {clearRecentChanges, recentChanges, undoRecent} from '../src/undo-toast';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

vi.mock('obsidian', async load => ({
    ...await load<typeof import('./obsidian-mock')>(),
    Notice: class {
        containerEl = document.body.appendChild(document.createElement('div'));
        messageEl = this.containerEl.appendChild(document.createElement('div'));
        hide() {this.containerEl.remove();}
    },
}));
installObsidianDom();
const cleanups: Array<() => void> = [];
afterEach(() => {
    for (const clean of cleanups.splice(0)) clean();
    clearRecentChanges();
    vi.restoreAllMocks();
    document.body.replaceChildren();
});
const today = '2026-01-12';
const original = ['\uFEFF---','Type: book','Title: Arrival','Status: Reading','status: Reading',
    'aliases: [Alternate]', 'tags: [Status/Reading, Status/Loaned, Local]', 'Pages: 200',
    'Current Page: 50','Progress: 25','Date Started: 2025-09-10','Date Completed: 2024-12-12',
    'Rating: A', 'custom: "keep" # exact', '---', '## Notes', '', 'My words.  ', ''].join('\r\n');
const held = original.replaceAll('Reading','Wishlist');
function fixture(before = original, scoped = true) {
    const h = createMockApp();
    const root = scoped ? 'Shelves/Fiction' : 'Library/Books';
    h.files.set(root, new TFolder(root));
    const file = h.addFile(root + '/Arrival.md', before) as unknown as TFile;
    Object.assign(h.raw.vault, {configDir: '.obsidian',
        getFolderByPath: (path: string) => h.files.get(path) ?? null,
        readBinary: async (target: TFile) => new TextEncoder().encode(await h.raw.vault.adapter.read(target.path)).buffer,
    });
    const content = () => h.texts.get(file.path)!;
    h.raw.metadataCache.getFileCache = () => ({frontmatter: splitMediaFrontmatter(content()).fm});
    const finishSheet = vi.fn();
    const actions = new BookProductionBridge({app: h.app, edits: new ProductionEdits(h.app, vi.fn()), typed: () => true,
        kindOf: () => 'book', progressSheet: vi.fn(), finishSheet,
        bookFolder: scoped ? {readSelection: () => ({selection: {version: 1, paths: {book: root}}, revision: 1}), alive: () => true} : undefined,
        openLibrary: {details: vi.fn(), search: vi.fn(), document: vi.fn(), isbn: vi.fn()},
    }).actions({} as never, file);
    let enabled = false;
    const bind = () => {
        const release = bindWishlist(h.app, () => enabled);
        cleanups.push(release);
        return release;
    };
    cleanups.push(() => ProductionEdits.dispose(h.app));
    return {...h, content, file, finishSheet, bind, toggle: (value: boolean) => {enabled = value;},
        set: (status: string) => actions.setStatus(file, status)};
}

describe('Wishlist on books', () => {
    it('renders an unstarted title without adding any dates of activity or tags', () => {
        const {content} = renderBook({id:'', manual:true, title:'Arrival', authors:[]}, 'Wishlist', {date:today, grade:'A'}, today, []);
        const {fm} = splitMediaFrontmatter(content);
        expect(fm.Status).toBe('Wishlist');
        for (const key of ['Date Started','Date Completed','Rating','Progress','Queue Position','tags','Wishlist']) expect(fm).not.toHaveProperty(key);
    });
    it('refuses an ambiguous old start before any progress or status change', () => {
        const ambiguous = held.replace('2025-09-10','2024-09-10');
        expect(() => assertBookMove(ambiguous, 'Reading', today)).toThrow(/Rereads/u);
        expect(() => updateBookProgress(withoutBom(ambiguous), {page:60, date:today}, today)).toThrow(/Rereads/u);
    });
    it.each([true, false])('keeps history and restores exact bytes with Wishlist off, scoped = %s', async scoped => {
        const f = fixture(original, scoped);
        await expect(f.set('Wishlist')).rejects.toThrow(/Wishlist is off/u);
        expect(f.writes).toEqual([]);
        f.bind();
        f.toggle(true);
        const undo = await f.set('Wishlist') as () => Promise<void>;
        expect(splitMediaFrontmatter(f.content())).toEqual(splitMediaFrontmatter(held));
        expect(f.content()).toContain('custom: "keep" # exact\r\n');
        f.toggle(false);
        if (scoped) await undoRecent(recentChanges()[0].id);
        else await undo();
        expect(f.content()).toBe(original);
    });
    it('preserves an existing lowercase status without a write, then permits moving out and Undo', async () => {
        const before = held.replace('Status: Wishlist\r\n','');
        const f = fixture(before);
        await f.set('Wishlist');
        expect(f.writes).toEqual([]);
        await f.set('Reading');
        expect(splitMediaFrontmatter(f.content())).toEqual(splitMediaFrontmatter(original));
        await undoRecent(recentChanges()[0].id);
        expect(f.content()).toBe(before);
    });
    it.each(['type: project', 'jack_preview_of: Other', 'status: Queue'])('rejects ambiguous book metadata (%s)', async marker => {
        const before = original.replace('status: Reading', marker);
        const f = fixture(before);
        f.bind();
        f.toggle(true);
        await expect(f.set('Wishlist')).rejects.toThrow();
        expect(f.writes).toEqual([]);
        expect(f.content()).toBe(before);
    });
    it('does not undo over a newer edit after Wishlist is disabled', async () => {
        const f = fixture();
        f.bind();
        f.toggle(true);
        const undo = await f.set('Wishlist') as () => Promise<void>;
        f.toggle(false);
        const newer = f.content() + 'Later edit.';
        f.texts.set(f.file.path, newer);
        await expect(undo()).rejects.toThrow();
        expect(f.content()).toBe(newer);
        expect(f.writes).toHaveLength(1);
    });
    it('refuses to restore a finish that predates the paused read', async () => {
        const f = fixture(held);
        await expect(f.set('Completed')).rejects.toThrow(/resume Reading/u);
        expect(f.finishSheet).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
    });
    it.each([true, false])('restores the recorded finish with no new reading or lost dates, scoped = %s', async scoped => {
        const before = held.replace('2025-09-10','2024-09-10');
        const f = fixture(before, scoped);
        const undo = await f.set('Completed') as () => Promise<void>;
        expect(f.finishSheet).not.toHaveBeenCalled();
        expect(splitMediaFrontmatter(f.content())).toEqual(splitMediaFrontmatter(before.replaceAll('Wishlist','Completed')));
        await undo();
        expect(f.content()).toBe(before);
    });
    it.each([true, false])('checks the live preference inside the write callback, scoped = %s', async scoped => {
        const f = fixture(original, scoped);
        f.bind();
        f.toggle(true);
        const process = f.app.vault.process.bind(f.app.vault);
        const attempted = vi.spyOn(f.app.vault, 'process').mockImplementation((file, transform) => {
            f.toggle(false);
            return process(file, transform);
        });
        await expect(f.set('Wishlist')).rejects.toThrow(/Wishlist is off/u);
        expect(attempted).toHaveBeenCalledOnce();
        expect(f.writes).toEqual([]);
        expect(f.content()).toBe(original);
        expect(recentChanges()).toEqual([]);
    });
    it('refuses a retained choice when the next binding has Wishlist off', async () => {
        const f = fixture();
        const close = f.bind();
        f.toggle(true);
        close();
        f.toggle(false);
        f.bind();
        await expect(f.set('Wishlist')).rejects.toThrow(/Wishlist is off/u);
        expect(f.writes).toEqual([]);
    });
});
