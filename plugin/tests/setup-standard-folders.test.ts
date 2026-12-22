import type {App, TAbstractFile, TFolder} from 'obsidian';
import {expect, it, vi} from 'vitest';
import LibraryPlugin from '../src/main';
import {normalizeSettings} from '../src/settings-model';
import {createStandardFolders, previewStandardFolders} from '../src/setup-standard-folders';
import {LEGACY_MEDIA_FOLDERS, resolveMediaFolders, type MediaFolderSelection} from '../src/media-folders';
import type {MediaFolderSaveResult} from '../src/media-folder-settings';
import type {Medium} from '../src/media-lens-schemas';
import {TFile as MockFile, TFolder as MockFolder} from './obsidian-mock';

function fixture() {
    const root = new MockFolder('/') as unknown as TFolder;
    const entries = new Map<string, TAbstractFile>();
    const getFolderByPath = (path: string) => {
        const entry = entries.get(path);
        return entry instanceof MockFolder ? entry as unknown as TFolder : null;
    };
    const add = (path: string) => {
        const parent = path.includes('/') ? getFolderByPath('Library') : root;
        const folder = Object.assign(new MockFolder(path), {parent}) as unknown as TFolder;
        entries.set(path, folder);
        return folder;
    };
    const vault = {
        configDir: '.obsidian', getRoot: () => root, getFolderByPath,
        getAllLoadedFiles: () => [...entries.values()],
        createFolder: vi.fn(async (path: string) => add(path)),
        adapter: {exists: vi.fn(async (path: string) => entries.has(path))},
    };
    let settings: MediaFolderSelection | undefined, live = true;
    const active = () => live;
    const plugin = {
        app: {vault} as unknown as App,
        readMediaFolders: vi.fn(async () => settings),
        saveMediaFolders: vi.fn(async (_expected: MediaFolderSelection | undefined, next: MediaFolderSelection,
            current: () => boolean): Promise<MediaFolderSaveResult> => {
            if (!current()) throw Error('expired');
            settings = next;
            return {kind: 'saved'};
        }),
    };
    const preview = () => previewStandardFolders(plugin, active);
    const prepare = async () => {
        const plan = await preview();
        if (!plan) throw Error('unavailable');
        return (selected: readonly Medium[]) => createStandardFolders(plugin, plan, selected, active);
    };
    return {vault, entries, add, plugin, preview, prepare, active, close: () => {live = false;},
        change: () => {settings = {version: 1, paths: {book: 'Custom'}};}};
}

const all: Medium[] = ['movie','tv','book','game'];
const paths = LEGACY_MEDIA_FOLDERS;

it.each([1,2,3,4])('creates %i selected folders serially with one guarded settings save', async count => {
    const f = fixture();
    const selected = all.slice(4 - count);
    expect(await f.preview()).toEqual({createParent: true, choices: all.map(medium => ({medium, path: paths[medium]}))});
    const create = await f.prepare();
    expect(f.entries.size).toBe(0);
    expect(f.plugin.saveMediaFolders).not.toHaveBeenCalled();
    const expected = ['Library', ...selected.map(medium => paths[medium])];
    expect(await create(selected)).toMatchObject({saved: true, created: expected});
    expect(f.vault.createFolder.mock.calls.flat()).toEqual(expected);
    expect(f.plugin.saveMediaFolders).toHaveBeenCalledExactlyOnceWith(undefined, {
        version: 1, paths: Object.fromEntries(selected.map(medium => [medium, paths[medium]])),
    }, expect.any(Function), expect.any(Function));
    const resolved = resolveMediaFolders(f.vault, await f.plugin.readMediaFolders());
    for (const medium of all) expect('folder' in resolved[medium]).toBe(selected.includes(medium));
    expect((await create(selected)).saved).toBe(false);
    expect(f.plugin.saveMediaFolders).toHaveBeenCalledTimes(1);
});

it('reuses the exact Library parent and leaves unrelated contents untouched', async () => {
    const f = fixture(), library = f.add('Library'), other = f.add('Library/Other');
    expect((await f.preview())?.createParent).toBe(false);
    expect(await (await f.prepare())(['tv'])).toMatchObject({created: [paths.tv], saved: true});
    expect(f.entries.get('Library')).toBe(library);
    expect(f.entries.get('Library/Other')).toBe(other);
});

it.each(['custom', 'broken', 'standard', 'alias', 'file', 'disk', 'config', 'orphan', 'unreadable'])('routes %s to the folder editor', async reason => {
    const f = fixture();
    f.add('Library');
    if (reason === 'custom') f.change();
    if (reason === 'broken') f.plugin.readMediaFolders.mockResolvedValue({version: null, paths: {}});
    if (reason === 'standard') f.add(paths.book);
    if (reason === 'alias') f.add('Library/tv');
    if (reason === 'file') f.entries.set(paths.game, new MockFile(paths.game) as unknown as TAbstractFile);
    if (reason === 'disk') f.vault.adapter.exists.mockImplementation(async path => f.entries.has(path) || path === paths.movie);
    if (reason === 'config') f.vault.configDir = paths.game;
    if (reason === 'orphan') f.add(paths.movie + '/Orphan');
    if (reason === 'unreadable') f.plugin.readMediaFolders.mockRejectedValue(Error('offline'));
    expect(await f.preview()).toBeNull();
    expect(f.vault.createFolder).not.toHaveBeenCalled();
    expect(f.plugin.saveMediaFolders).not.toHaveBeenCalled();
});

it.each(['replaced', 'child', 'settings', 'closed', 'empty', 'duplicate', 'foreign'])('refuses %s before the first write', async reason => {
    const f = fixture();
    f.add('Library');
    const create = await f.prepare();
    if (reason === 'replaced') f.add('Library');
    if (reason === 'child') f.add(paths.game);
    if (reason === 'settings') f.change();
    if (reason === 'closed') f.close();
    const selected: Medium[] = reason === 'empty' ? [] : reason === 'duplicate' ? ['tv', 'tv'] : reason === 'foreign' ? ['bogus' as Medium] : ['tv'];
    expect((await create(selected)).saved).toBe(false);
    expect(f.vault.createFolder).not.toHaveBeenCalled();
    expect(f.plugin.saveMediaFolders).not.toHaveBeenCalled();
});

it.each(['settings', 'sibling', 'closed', 'replacement'])('stops after creating Library on %s', async reason => {
    const f = fixture(), create = await f.prepare();
    f.vault.createFolder.mockImplementationOnce(async path => {
        const folder = f.add(path);
        if (reason === 'settings') f.change();
        if (reason === 'sibling') f.add(paths.game);
        if (reason === 'closed') f.close();
        if (reason === 'replacement') f.add(path);
        return folder;
    });
    expect(await create(['tv','book'])).toMatchObject({saved: false, created: ['Library']});
    expect(f.vault.createFolder).toHaveBeenCalledTimes(1);
    expect(f.plugin.saveMediaFolders).not.toHaveBeenCalled();
});

it.each(['failed', 'conflict', 'lost response'])('keeps completed folders after %s saving settings', async reason => {
    const f = fixture(), create = await f.prepare();
    if (reason === 'lost response') f.plugin.saveMediaFolders.mockRejectedValue(Error('offline'));
    else f.plugin.saveMediaFolders.mockResolvedValue(reason === 'failed' ? {kind: 'failed'} : {kind: 'conflict', current: undefined});
    const result = await create(['tv']);
    expect(result).toMatchObject({saved: false, created: ['Library', paths.tv], message: expect.stringContaining('Review')});
    expect(result.message).toContain('may already');
    expect(resolveMediaFolders(f.vault, await f.plugin.readMediaFolders()).tv).toHaveProperty('folder', f.entries.get(paths.tv));
    expect(f.entries.has(paths.tv)).toBe(true);
    expect(f.plugin.saveMediaFolders).toHaveBeenCalledTimes(1);
    expect(await f.preview()).toBeNull();
});

it('retains earlier folders when a later write fails after publication', async () => {
    const f = fixture(), create = await f.prepare();
    f.vault.createFolder.mockImplementation(async path => {
        const folder = f.add(path);
        if (path === paths.book) throw Error('lost acknowledgement');
        return folder;
    });
    const result = await create(['tv','book','game']);
    expect(result).toMatchObject({saved: false, created: ['Library', paths.tv], message: expect.stringContaining(paths.book)});
    expect(result.message).toContain('may already');
    const resolved = resolveMediaFolders(f.vault, await f.plugin.readMediaFolders());
    expect(resolved.tv).toHaveProperty('folder', f.entries.get(paths.tv));
    expect(resolved.book).toHaveProperty('folder', f.entries.get(paths.book));
    expect([...f.entries.keys()]).toEqual(['Library', paths.tv, paths.book]);
    expect(f.plugin.saveMediaFolders).not.toHaveBeenCalled();
});

it('rejects a newly arrived implicit default while the save is queued', async () => {
    const f = fixture(), create = await f.prepare();
    f.plugin.saveMediaFolders.mockImplementation(async (_expected, _next, current) => {
        f.add(paths.book);
        return current() ? {kind: 'saved'} : {kind: 'failed'};
    });
    expect((await create(['tv'])).saved).toBe(false);
    expect(f.plugin.saveMediaFolders.mock.calls[0][2]()).toBe(false);
    expect(await f.plugin.readMediaFolders()).toBeUndefined();
});

it('refuses to attach another child to a replaced shared parent', async () => {
    const f = fixture(), create = await f.prepare();
    f.vault.createFolder.mockImplementation(async path => {
        const folder = f.add(path);
        if (path === paths.movie) f.add('Library');
        return folder;
    });
    expect((await create(['movie','tv'])).saved).toBe(false);
    expect(f.entries.has(paths.tv)).toBe(false);
    expect(f.plugin.saveMediaFolders).not.toHaveBeenCalled();
});

it.each([true, false])('blocks a disk-only sibling inside the save queue (existing settings: %s)', async existing => {
    const f = fixture();
    const plugin = new LibraryPlugin(f.plugin.app, {
        id: 'jack-library', name: 'Library', version: '0.0.0', minAppVersion: '1.11.4', description: '', author: '',
    });
    const saveData = vi.fn(), process = vi.fn();
    Object.assign(plugin, {saveData, runtimeReady: true, readyPromise: Promise.resolve(true)});
    plugin.settings = normalizeSettings({});
    Object.assign(f.vault.adapter, {process, read: async () => '{}'});
    let arrived = false;
    const save = vi.spyOn(plugin, 'saveMediaFolders');
    f.vault.adapter.exists.mockImplementation(async path => {
        if (path.endsWith('/data.json')) {
            // The queue has begun probing its own settings file, after the outer checks.
            if (save.mock.calls.length) arrived = true;
            return existing;
        }
        return f.entries.has(path) || (path === paths.book && arrived);
    });
    const preview = await previewStandardFolders(plugin, f.active);
    expect(preview).not.toBeNull();
    const result = await createStandardFolders(plugin, preview!, ['tv'], f.active);
    expect(arrived).toBe(true);
    expect(f.entries.has(paths.book)).toBe(false);
    expect(process).not.toHaveBeenCalled();
    expect(saveData).not.toHaveBeenCalled();
    expect(result.saved).toBe(false);
    expect(result.message).toContain('may already');
    expect(resolveMediaFolders(f.vault, plugin.settings.mediaFolders).tv).toHaveProperty('folder', f.entries.get(paths.tv));
});
