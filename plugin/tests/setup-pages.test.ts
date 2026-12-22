import {beforeEach, expect, it, vi} from 'vitest';
import {bindDocumentDefaults} from '../src/document-defaults';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {createSetupPages, previewSetupPages} from '../src/setup-pages';
import {isHubContent} from '../src/hub-ownership';
import {undoToast} from '../src/undo-toast';

vi.mock('../src/undo-toast', async original => ({
    ...await original<typeof import('../src/undo-toast')>(), undoToast: vi.fn(),
}));
beforeEach(() => {vi.clearAllMocks();});

const home = 'Library/Library.md', movies = 'Library/Movies/Movies.md', tv = 'Library/TV/TV.md',
    books = 'Library/Books/Books.md', games = 'Library/Video Games/Video Games.md';
const all = [home, movies, tv, books, games];
const live = () => true;
function fixture() {
    const f = createMockApp();
    Object.assign(f.app.vault, {
        getAllLoadedFiles: () => [...f.files.values()],
        readBinary: async (file: {path: string}) => new TextEncoder().encode(f.texts.get(file.path)).buffer,
    });
    Object.assign(f.app.fileManager, {trashFile: async ({path}: {path: string}) => {
        f.files.delete(path);
        f.texts.delete(path);
    }});
    Object.assign(f.app.workspace, {iterateAllLeaves: vi.fn()});
    const create = (paths: string[], active = live, alive = live) => createSetupPages(f.app, paths, active, alive);
    return {...f, create, undo: () => vi.mocked(undoToast).mock.calls[0][1]!()};
}

it('previews without writing, creates all five canonical pages once and never opens them', async () => {
    const f = fixture();
    expect(await previewSetupPages(f.app, live)).toEqual(all.map(path => ({path, status: 'ready'})));
    expect(f.writes).toEqual([]);
    expect(await f.create([...all, home])).toEqual(all.map(path => ({path, status: 'created'})));
    for (const path of all) expect(isHubContent(path, f.texts.get(path)!)).toBe(true);
    const writes = f.writes.slice();
    expect(await f.create(all)).toEqual(all.map(path => ({path, status: 'existing'})));
    expect(f.writes).toEqual(writes);
    expect(f.opened).toEqual([]);
    expect(undoToast).toHaveBeenCalledTimes(1);
    await f.undo();
    expect(f.texts.size).toBe(0);
});

it('keeps handwritten notes, refuses title conflicts and foreign paths, and writes only selected pages', async () => {
    const f = fixture();
    f.addFile(home, 'My page\r\n');
    f.addFile(movies, '---\ntype: movie\n---\n');
    const original = new Map(f.texts);
    expect((await f.create([home, movies, books, '../outside.md'])).map(r => r.status))
        .toEqual(['blocked', 'blocked', 'created', 'blocked']);
    expect(f.writes.filter(w => w.operation === 'create').map(w => w.path)).toEqual([books]);
    await f.undo();
    expect(f.texts).toEqual(original);
});

it('refuses occupied, aliased and unindexed paths without creating folders', async () => {
    const f = fixture();
    f.addFile('Library/Books', 'occupied');
    f.addFile(movies.toLowerCase(), 'alias');
    f.files.set('Library/tv', new TFolder('Library/tv'));
    vi.spyOn(f.app.vault.adapter, 'exists').mockImplementation(async path => path === games || f.files.has(path));
    expect((await f.create([movies, books, tv, games])).every(page => page.status === 'blocked')).toBe(true);
    expect(f.writes).toEqual([]);
    expect(undoToast).not.toHaveBeenCalled();
});

it('rechecks after preview and keeps a synced note that appears before the write', async () => {
    const f = fixture();
    let probes = 0;
    vi.spyOn(f.app.vault.adapter, 'exists').mockImplementation(async path => {
        if (path === books && ++probes === 4) f.addFile(path, 'Just arrived');
        return f.files.has(path);
    });
    expect(await f.create([books])).toMatchObject([{path: books, status: 'blocked'}]);
    expect(f.texts.get(books)).toBe('Just arrived');
    expect(undoToast).not.toHaveBeenCalled();
});

it('reports a failed create, preserves independent successes and retries only missing pages', async () => {
    const f = fixture(), create = f.raw.vault.create;
    vi.spyOn(f.app.vault, 'create').mockImplementationOnce(create as typeof f.app.vault.create).mockRejectedValueOnce(Error('offline'));
    expect((await f.create([home, movies, tv])).map(r => r.status)).toEqual(['created', 'failed', 'created']);
    expect((await f.create([home, movies, tv])).map(r => r.status)).toEqual(['existing', 'created', 'existing']);
    f.texts.set(home, 'Edited');
    await expect(f.undo()).rejects.toThrow(home);
    expect(f.texts.get(home)).toBe('Edited');
    expect(f.texts.has(tv)).toBe(false);
    expect(f.texts.has(movies)).toBe(true);
});

it('stops on close but keeps the receipt until plugin unload', async () => {
    const f = fixture();
    let alive = true;
    expect((await f.create(all, () => !f.texts.size, () => alive)).map(r => r.status))
        .toEqual(['created', 'cancelled', 'cancelled', 'cancelled', 'cancelled']);
    expect(undoToast).toHaveBeenCalledTimes(1);
    alive = false;
    await f.undo();
    expect(f.texts.has(home)).toBe(true);
});

it('does not offer Undo for a page it could not verify', async () => {
    const f = fixture();
    vi.spyOn(f.app.vault, 'readBinary').mockRejectedValueOnce(Error('unavailable'));
    expect(await f.create([home])).toEqual([{path: home, status: 'created', message: expect.stringContaining('Undo')}]);
    expect(undoToast).not.toHaveBeenCalled();
});

it('blocks a damaged saved template independently and resumes after repair', async () => {
    const f = fixture();
    const unbind = bindDocumentDefaults(f.app, () => ({'book-index': {version: 1, revision: 0, body: ''}}));
    const preview = await previewSetupPages(f.app, live);
    expect(preview.find(page => page.path === books)).toMatchObject({status: 'blocked', message: expect.stringContaining('template')});
    expect((await f.create([books, tv])).map(page => page.status)).toEqual(['blocked', 'created']);
    expect(f.files.has('Library/Books')).toBe(false);
    unbind();
    expect(await f.create([books])).toEqual([{path: books, status: 'created'}]);
});

it.each(['move', 'replace parent'])('reports creation followed by %s during readback and only undoes the next page', async change => {
    const f = fixture();
    const moved = 'Library/Books/Renamed.md';
    vi.spyOn(f.app.vault, 'readBinary').mockImplementationOnce(async file => {
        const text = f.texts.get(file.path)!;
        if (change === 'move') {
            const original = f.files.get(books)!;
            f.files.delete(books);
            f.texts.delete(books);
            original.path = moved;
            f.files.set(moved, original);
            f.texts.set(moved, text);
        } else f.files.set('Library/Books', new TFolder('Library/Books'));
        return new TextEncoder().encode(text).buffer;
    });
    expect(await f.create([books, tv])).toEqual([
        {path: books, status: 'changed', message: expect.stringContaining('moved or replaced')},
        {path: tv, status: 'created'},
    ]);
    expect(f.opened).toEqual([]);
    await f.undo();
    expect([...f.texts.keys()]).toEqual([change === 'move' ? moved : books]);
});

it('hands off only the creation notice and keeps its Recent changes Undo after dismissal', async () => {
    installObsidianDom();
    const real = await vi.importActual<typeof import('../src/undo-toast')>('../src/undo-toast');
    const f = fixture(), hide = vi.fn(), unrelated = vi.fn();
    vi.mocked(undoToast).mockImplementationOnce((label, undo, action, options) =>
        real.undoToast(label, undo, action, {...options, host: {hide, setMessage: vi.fn()}}));
    try {
        const receive = vi.fn();
        await createSetupPages(f.app, [home], live, live, receive);
        const notice = real.showToast('Other', [], {beside: true, duration: 0, host: {hide: unrelated, setMessage: vi.fn()}});
        expect(receive).toHaveBeenCalledOnce();
        receive.mock.calls[0][0].hide();
        expect(hide).toHaveBeenCalledOnce();
        expect(unrelated).not.toHaveBeenCalled();
        expect(real.recentChanges()).toHaveLength(1);
        expect(f.texts.has(home)).toBe(true);
        await real.undoRecent(real.recentChanges()[0].id);
        expect(f.texts.has(home)).toBe(false);
        notice.hide();
    } finally {
        real.clearRecentChanges();
    }
});

it('refuses to adopt a handwritten page even when it has the expected heading', async () => {
    const f = fixture();
    for (const path of all) f.addFile(path, '# ' + path.split('/').at(-1)!.slice(0, -3) + '\n\nMy notes.');
    const original = new Map(f.texts);
    for (const result of [await previewSetupPages(f.app, live), await f.create(all)]) {
        expect(result.map(page => page.status)).toEqual(all.map(() => 'blocked'));
    }
    expect(f.texts).toEqual(original);
    expect(f.writes).toEqual([]);
    expect(undoToast).not.toHaveBeenCalled();
});
