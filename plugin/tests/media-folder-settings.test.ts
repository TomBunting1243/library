import type {DataAdapter} from 'obsidian';
import {describe, expect, it, vi} from 'vitest';
import LibraryPlugin from '../src/main';
import {captureMovieCreationScope, checkCurrentMovieScope, LEGACY_MEDIA_FOLDERS, type MediaFolderSelection} from '../src/media-folders';
import {normalizeSettings} from '../src/settings-model';
import {createMockApp, TFolder, type TFile} from './obsidian-mock';
import {WriteQueue} from '../src/write-queue';

const moviePath = 'Media/Cafe\u0301 cinema';
const movie: MediaFolderSelection = {version: 1, paths: {movie: moviePath}};
const books: MediaFolderSelection = {version: 1, paths: {book: 'Book shelves'}};
const empty: MediaFolderSelection = {version: 1, paths: {}};
const path = 'fixture-config/plugins/jack-library/data.json';

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(done => {resolve = done;});
    return {promise, resolve};
}

function fixture(saved: object | null = {}) {
    const {app, addFile, files, texts} = createMockApp();
    const movieFolder = new TFolder(moviePath);
    files.set(moviePath, movieFolder);
    files.set('Book shelves', new TFolder('Book shelves'));
    files.set(LEGACY_MEDIA_FOLDERS.movie, new TFolder(LEGACY_MEDIA_FOLDERS.movie));
    let disk = saved === null ? undefined : JSON.stringify(saved);
    const setDisk = (text: string | undefined) => {disk = text;};
    const read = vi.fn(async (requested: string) => {
        if (requested !== path || disk === undefined) throw new Error('File missing');
        return disk;
    });
    const writes: string[] = [];
    const swap: DataAdapter['process'] = async (requested, transform) => {
        if (requested !== path || disk === undefined) throw new Error('File missing');
        const next = transform(disk);
        writes.push(next);
        disk = next;
        return next;
    };
    const process = vi.fn(swap);
    const exists = vi.fn(async (requested: string) => requested === path && disk !== undefined);
    Object.assign(app.vault, {
        configDir: 'fixture-config', adapter: {read, process, exists},
        readBinary: async (file: TFile) => new TextEncoder().encode(texts.get(file.path)!).buffer,
        getFolderByPath: (name: string) => files.get(name) ?? null,
    });
    const plugin = new LibraryPlugin(app, {
        id: 'jack-library', name: 'Library', version: '0.0.0', minAppVersion: '1.11.4',
        description: 'Fixture', author: 'Fixture',
    });
    const loadData = vi.fn(async () => disk === undefined ? null : JSON.parse(disk) as unknown);
    const saveData = vi.fn(async (data: unknown) => {disk = JSON.stringify(data, null, 2);});
    Object.assign(plugin, {loadData, saveData, runtimeReady: true, readyPromise: Promise.resolve(true)});
    plugin.settings = normalizeSettings(saved);
    const selection = () => plugin.readMediaFolderRevision();
    const capture = () => captureMovieCreationScope(app.vault, selection);
    const check = (scope: NonNullable<ReturnType<typeof capture>>) => checkCurrentMovieScope(app.vault, scope);
    Object.assign(app.fileManager, {trashFile: async (file: TFile) => {files.delete(file.path); texts.delete(file.path);}});
    return {app, addFile, plugin, movieFolder, files, setDisk, disk: () => disk, read, process, swap, exists, writes, saveData, loadData,
        selection, capture, check};
}

const active = () => true;
const pause = () => ({entered: deferred(), resume: deferred()});

describe('Library media folder settings persistence', () => {
    it('keeps matching folders unassigned across dismissal, reload and the first preference save', async () => {
        const h = fixture(null);
        await h.plugin.beginStartupMediaFolderSnapshot()(null);
        expect(h.selection().selection).toEqual(empty);
        expect(h.capture).toThrow('unavailable');
        expect(h.disk()).toBeUndefined();
        await h.plugin.onExternalSettingsChange();
        expect(h.capture).toThrow('unavailable');
        h.plugin.settings.checkTvEpisodes = true;
        await h.plugin.saveSettings();
        await h.plugin.onExternalSettingsChange();
        expect(h.plugin.settings.checkTvEpisodes).toBe(true);
        expect(h.selection().selection).toEqual(empty);
        expect(await h.plugin.saveMediaFolders(empty, movie, active)).toEqual({kind: 'saved'});
        expect(h.capture()?.path).toBe(moviePath);
    });

    it('keeps the absent disk preimage for first setup and never adopts a failed creation', async () => {
        const h = fixture(null);
        await h.plugin.beginStartupMediaFolderSnapshot()(null);
        expect(await h.plugin.readMediaFolders()).toBeUndefined();
        h.saveData.mockRejectedValueOnce(Error('offline'));
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'failed'});
        expect(h.capture).toThrow('unavailable');
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'saved'});
        expect(h.capture()?.path).toBe(moviePath);
    });

    it('keeps default folders for a previous settings document only', async () => {
        const h = fixture({renderBlocks: false});
        await h.plugin.beginStartupMediaFolderSnapshot()({renderBlocks: false});
        expect(h.capture()?.path).toBe(LEGACY_MEDIA_FOLDERS.movie);
        expect(normalizeSettings({checkTvEpisodes: 'true'}).checkTvEpisodes).toBe(false);
    });

    it('compares only the folder field and keeps exact spelling and the latest unrelated settings', async () => {
        const h = fixture({hoverCards: true, sorted: {'a.md': ['initial']}, extra: {keep: 1}});
        const gate = pause();
        h.process.mockImplementationOnce(async (requested, transform) => {
            gate.entered.resolve();
            await gate.resume.promise;
            return h.swap(requested, transform);
        });
        const save = h.plugin.saveMediaFolders(undefined, movie, active);
        await gate.entered.promise;
        await h.plugin.sorted.set('a.md', 'concurrent', true);
        const withoutFolders = JSON.parse(h.disk()!);
        gate.resume.resolve();

        expect(await save).toEqual({kind: 'saved'});
        expect(JSON.parse(h.disk()!)).toEqual({...withoutFolders, mediaFolders: movie});
        expect(withoutFolders.sorted).toEqual({'a.md': ['initial', 'concurrent']});
        expect(h.plugin.settings.mediaFolders).toEqual(movie);
        expect(h.saveData).not.toHaveBeenCalled();
        expect(normalizeSettings(JSON.parse(h.disk()!)).mediaFolders?.paths.movie).toBe(moviePath);
    });

    it.each([
        {description: 'absent versus explicit empty', expected: undefined, current: empty},
        {description: 'explicit legacy versus absent', expected: {version: 1, paths: LEGACY_MEDIA_FOLDERS}, current: undefined},
        {description: 'changed explicit path', expected: movie, current: books},
        {description: 'equivalent normalized spelling', expected: {version: 1, paths: {movie: moviePath.normalize('NFC')}}, current: movie},
    ])('returns a byte-preserving conflict for $description', async ({expected, current}) => {
        const h = fixture(current === undefined ? {} : {mediaFolders: current});
        const before = h.disk();

        expect(await h.plugin.saveMediaFolders(expected, books, active)).toEqual({kind: 'conflict', current});
        expect(h.disk()).toBe(before);
        expect(h.writes).toEqual([]);
    });

    it('requires at least one assignment even when a caller bypasses the dialog', async () => {
        const h = fixture({mediaFolders: books});
        const before = h.disk();
        expect(await h.plugin.saveMediaFolders(books, empty, active)).toEqual({kind: 'failed'});
        expect(h.process).not.toHaveBeenCalled();
        expect(h.disk()).toBe(before);
    });

    it('creates the plugin settings on an explicit first Save and reads them back after reload', async () => {
        const h = fixture(null);
        expect(h.disk()).toBeUndefined();
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'saved'});
        expect(h.process).not.toHaveBeenCalled();
        expect(h.saveData).toHaveBeenCalledTimes(1);
        expect(h.plugin.settings.mediaFolders).toEqual(movie);
        const reopened = fixture(JSON.parse(h.disk()!));
        expect(reopened.plugin.settings.mediaFolders?.paths.movie).toBe(moviePath);
    });

    it('admits the confirmed startup folder before the superseded absence probe returns', async () => {
        const h = fixture(null);
        const gate = pause();
        const observed = vi.fn(() => {
            try {return h.selection();}
            catch {return 'unconfirmed';}
        });
        const unwatch = h.plugin.watchMediaFolderRevision(observed);
        h.exists.mockImplementationOnce(async () => {
            gate.entered.resolve();
            await gate.resume.promise;
            return false;
        });
        const startup = h.plugin.beginStartupMediaFolderSnapshot()(null);
        try {
            await gate.entered.promise;
            expect(observed).toHaveLastReturnedWith('unconfirmed');
            expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'saved'});
            expect(h.plugin.runtimeReady).toBe(true);
            expect(observed).toHaveLastReturnedWith({selection: movie, revision: 1});
            expect(h.capture()?.path).toBe(moviePath);
            expect(JSON.parse(h.disk()!)).toMatchObject({mediaFolders: movie});

            observed.mockClear();
            gate.resume.resolve();
            await startup;
            expect(observed).not.toHaveBeenCalled();
            expect(h.selection()).toEqual({selection: movie, revision: 1});
        } finally {
            gate.resume.resolve();
            await startup;
            unwatch();
        }
    });

    it('notifies admission when an unchanged save confirms a selection during an older snapshot', async () => {
        const h = fixture({mediaFolders: movie});
        const finish = h.plugin.beginStartupMediaFolderSnapshot();
        const observed = vi.fn();
        const unwatch = h.plugin.watchMediaFolderRevision(observed);
        try {
            expect(await h.plugin.saveMediaFolders(movie, movie, active)).toEqual({kind: 'saved'});
            expect(observed).toHaveBeenCalledOnce();
            expect(h.selection()).toEqual({selection: movie, revision: 0});
            await finish({mediaFolders: books});
            expect(h.selection()).toEqual({selection: movie, revision: 0});
        } finally {
            unwatch();
        }
    });

    it.each(['before', 'after'] as const)('admits a newer snapshot that delivers %s the save readback settles', async timing => {
        const h = fixture();
        const readback = pause();
        const read = h.read.getMockImplementation()!;
        h.read.mockImplementationOnce(async path => {
            const image = await read(path);
            readback.entered.resolve();
            await readback.resume.promise;
            return image;
        });
        const save = h.plugin.saveMediaFolders(undefined, movie, active);
        await readback.entered.promise;
        const refresh = h.plugin.beginStartupMediaFolderSnapshot();
        h.setDisk(JSON.stringify({mediaFolders: books}));
        const earlyRefresh = timing === 'before' ? refresh({mediaFolders: books}) : undefined;
        try {
            readback.resume.resolve();
            expect(await save).toEqual({kind: 'failed'});
            if (!earlyRefresh) {
                expect(() => h.selection()).toThrow('not confirmed');
                await refresh({mediaFolders: books});
            } else {
                await earlyRefresh;
            }
            expect(h.selection()).toEqual({selection: books, revision: 2});
        } finally {
            readback.resume.resolve();
            await earlyRefresh;
        }
    });

    it('refuses to recreate a missing store when the dialog began with saved choices', async () => {
        const h = fixture(null);
        expect(await h.plugin.saveMediaFolders(movie, books, active)).toEqual({kind: 'conflict', current: undefined});
        expect(h.saveData).not.toHaveBeenCalled();
        expect(h.disk()).toBeUndefined();
    });

    it('preserves settings that arrive while the first Save is checking storage', async () => {
        const h = fixture(null);
        const synced = JSON.stringify({mediaFolders: books, unrelated: 'keep'});
        h.exists.mockImplementationOnce(async () => {h.setDisk(synced); return false;});
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'conflict', current: books});
        expect(h.saveData).not.toHaveBeenCalled();
        expect(h.disk()).toBe(synced);
    });

    it('does not initialize after the first-save owner closes or a selected folder is replaced', async () => {
        const closed = fixture(null);
        let alive = true;
        closed.exists.mockImplementationOnce(async () => {alive = false; return false;});
        expect(await closed.plugin.saveMediaFolders(undefined, movie, () => alive)).toEqual({kind: 'failed'});
        expect(closed.saveData).not.toHaveBeenCalled();

        const replaced = fixture(null);
        replaced.exists.mockImplementationOnce(async () => {
            replaced.files.set(moviePath, new TFolder(moviePath));
            return false;
        });
        expect(await replaced.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'failed'});
        expect(replaced.saveData).not.toHaveBeenCalled();
    });

    it('refuses a store removed after its existence check', async () => {
        const h = fixture();
        h.exists.mockImplementationOnce(async () => {h.setDisk(undefined); return true;});
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'failed'});
        expect(h.saveData).not.toHaveBeenCalled();
        expect(h.disk()).toBeUndefined();
    });

    it('refuses a cancelled owner at the transaction boundary', async () => {
        const h = fixture();
        let alive = true;
        h.process.mockImplementationOnce(async (requested, transform) => {
            alive = false;
            return h.swap(requested, transform);
        });
        expect(await h.plugin.saveMediaFolders(undefined, movie, () => alive)).toEqual({kind: 'failed'});
        expect(h.disk()).toBe('{}');
        expect(h.writes).toEqual([]);
    });

    it('reports cancellation to the closed dialog and reconciles the already persisted edit', async () => {
        const h = fixture();
        let alive = true;
        h.process.mockImplementationOnce(async (requested, transform) => {
            const result = await h.swap(requested, transform);
            alive = false;
            return result;
        });
        expect(await h.plugin.saveMediaFolders(undefined, movie, () => alive)).toEqual({kind: 'failed'});
        expect(h.selection()).toEqual({selection: movie, revision: 1});
        expect(JSON.parse(h.disk()!)).toEqual({mediaFolders: movie});
        expect(h.writes).toHaveLength(1);
    });

    it.each(['Missing folder', 'fixture-config', '.obsidian', 'Book shelves/../Media'])(
        'refuses unavailable or inadmissible path %s before starting a transaction',
        async candidate => {
            const h = fixture();
            const result = await h.plugin.saveMediaFolders(undefined, {version: 1, paths: {movie: candidate}}, active);
            expect(result).toEqual({kind: 'failed'});
            expect(h.process).not.toHaveBeenCalled();
        },
    );

    it.each(['{broken', '[]', 'null'])('refuses invalid settings document %s without replacing its bytes', async text => {
        const h = fixture();
        h.setDisk(text);
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'failed'});
        expect(h.disk()).toBe(text);
        expect(h.writes).toEqual([]);
    });

    it.each(['renamed', 'replaced'])('refuses a folder %s before the process callback', async change => {
        const h = fixture();
        h.process.mockImplementationOnce(async (requested, transform) => {
            if (change === 'renamed') h.movieFolder.path = 'Renamed';
            else h.files.set(moviePath, new TFolder(moviePath));
            return h.swap(requested, transform);
        });
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'failed'});
        expect(h.disk()).toBe('{}');
        expect(h.writes).toEqual([]);
    });

    it('reconciles persisted folders after a failed write acknowledgement and conflicts on stale retry', async () => {
        const h = fixture({mediaFolders: movie});
        const scope = h.capture()!;
        h.process.mockImplementationOnce(async (requested, transform) => {
            await h.swap(requested, transform);
            throw new Error('Lost write acknowledgement');
        });
        expect(await h.plugin.saveMediaFolders(movie, books, active)).toEqual({kind: 'failed'});
        expect(JSON.parse(h.disk()!)).toEqual({mediaFolders: books});
        expect(h.selection()).toEqual({selection: books, revision: 1});
        expect(() => h.check(scope)).toThrow('settings changed');
        expect(await h.plugin.saveMediaFolders(movie, books, active)).toEqual({kind: 'conflict', current: books});
        expect(h.writes).toHaveLength(1);
    });

    it('reconciles a persisted initialization after its acknowledgement rejects', async () => {
        const h = fixture(null);
        h.saveData.mockImplementationOnce(async data => {
            h.setDisk(JSON.stringify(data));
            throw new Error('Lost initialization acknowledgement');
        });
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'failed'});
        expect(h.selection()).toEqual({selection: movie, revision: 1});
        expect(h.capture()?.path).toBe(moviePath);
        expect(h.saveData).toHaveBeenCalledTimes(1);
    });

    it('blocks old and new scopes after failed readback until a fresh full refresh', async () => {
        const h = fixture({mediaFolders: movie});
        const scope = h.capture()!;
        const gate = pause();
        h.loadData.mockImplementationOnce(async () => {
            gate.entered.resolve();
            await gate.resume.promise;
            return {mediaFolders: movie};
        });
        const stale = h.plugin.onExternalSettingsChange();
        await gate.entered.promise;
        h.read.mockRejectedValueOnce(new Error('Readback rejected'));
        expect(await h.plugin.saveMediaFolders(movie, books, active)).toEqual({kind: 'failed'});
        expect(h.plugin.settings.mediaFolders).toEqual(movie);
        expect(JSON.parse(h.disk()!)).toEqual({mediaFolders: books});
        expect(() => h.capture()).toThrow('not confirmed');
        expect(() => h.check(scope)).toThrow('not confirmed');

        gate.resume.resolve();
        await stale;
        await h.plugin.onExternalSettingsChange(true);
        expect(() => h.capture()).toThrow('not confirmed');
        await h.plugin.onExternalSettingsChange();
        expect(h.selection()).toMatchObject({selection: books});
        expect(() => h.check(scope)).toThrow('settings changed');
    });

    it('requires successful readback after both acknowledgement and recovery reads reject', async () => {
        const h = fixture({mediaFolders: books});
        h.process.mockImplementationOnce(async (requested, transform) => {
            await h.swap(requested, transform);
            throw new Error('Lost write acknowledgement');
        });
        h.read.mockRejectedValueOnce(new Error('Readback rejected'));
        expect(await h.plugin.saveMediaFolders(books, movie, active)).toEqual({kind: 'failed'});
        expect(() => h.capture()).toThrow('not confirmed');

        h.loadData.mockResolvedValueOnce(null);
        await h.plugin.onExternalSettingsChange();
        expect(() => h.capture()).toThrow('not confirmed');
        expect(await h.plugin.readMediaFolders()).toEqual(movie);
        expect(h.selection()).toMatchObject({selection: movie});
        expect(h.capture()?.path).toBe(moviePath);
    });

    it('leaves settings unchanged when the adapter never applies its callback output', async () => {
        const h = fixture();
        h.process.mockImplementationOnce(async (_path, transform) => transform('{}'));
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'failed'});
        expect(h.plugin.settings.mediaFolders).toBeUndefined();
        expect(h.disk()).toBe('{}');
    });

    it('reports a newer folder choice observed after the write as a conflict', async () => {
        const h = fixture();
        h.process.mockImplementationOnce(async (requested, transform) => {
            const result = await h.swap(requested, transform);
            h.setDisk(JSON.stringify({mediaFolders: books}));
            return result;
        });
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'conflict', current: books});
        expect(h.selection()).toEqual({selection: books, revision: 1});
    });
});

describe('production settings save and refresh coordination', () => {
    it('reads disk inside an ordinary write and keeps opaque preferences, exact folder data and sorted marks', async () => {
        const rawFolders = {...movie, metadata: 'foreign'};
        const extra = {other: ['retain', false]};
        const h = fixture({mediaFolders: books, renderBlocks: false, extra});
        const gate = pause();
        h.process.mockImplementationOnce(async (requested, transform) => {
            gate.entered.resolve();
            await gate.resume.promise;
            return h.swap(requested, transform);
        });
        h.plugin.settings.renderBlocks = true;
        const save = h.plugin.saveSettings();
        await gate.entered.promise;
        h.setDisk(JSON.stringify({mediaFolders: rawFolders, sorted: {'a.md': ['foreign']}, renderBlocks: false, extra}));
        gate.resume.resolve();
        await save;

        expect(JSON.parse(h.disk()!)).toEqual({
            renderBlocks: true, mediaFolders: rawFolders, sorted: {'a.md': ['foreign']}, extra,
        });
        expect(h.saveData).not.toHaveBeenCalled();
    });

    it('retains the ordinary edit requested before an external refresh crosses its disk write', async () => {
        const h = fixture({hoverCards: false});
        const gate = pause();
        h.process.mockImplementationOnce(async (requested, transform) => {
            gate.entered.resolve();
            await gate.resume.promise;
            return h.swap(requested, transform);
        });
        h.plugin.settings.hoverCards = true;
        const save = h.plugin.saveSettings();
        await gate.entered.promise;
        h.setDisk(JSON.stringify({mediaFolders: movie, hoverCards: false}));
        await h.plugin.onExternalSettingsChange();
        expect(h.plugin.settings.hoverCards).toBe(false);
        gate.resume.resolve();
        await save;

        expect(JSON.parse(h.disk()!)).toMatchObject({mediaFolders: movie, hoverCards: true});
    });

    it.each([undefined, false])('queues an ordinary save while the dialog write is awaiting acknowledgement (hoverCards was %s)', async prior => {
        const h = fixture(prior === undefined ? {} : {hoverCards: prior});
        const gate = pause();
        h.process.mockImplementationOnce(async (requested, transform) => {
            const result = await h.swap(requested, transform);
            gate.entered.resolve();
            await gate.resume.promise;
            return result;
        });
        const folderSave = h.plugin.saveMediaFolders(undefined, movie, active);
        await gate.entered.promise;
        expect(() => h.capture()).toThrow('not confirmed');
        h.plugin.settings.hoverCards = true;
        const settingSave = h.plugin.saveSettings();
        await Promise.resolve();
        expect(h.process).toHaveBeenCalledTimes(1);
        gate.resume.resolve();

        expect(await folderSave).toEqual({kind: 'saved'});
        await settingSave;
        expect(h.process).toHaveBeenCalledTimes(2);
        expect(JSON.parse(h.disk()!)).toStrictEqual(prior === undefined ? {mediaFolders: movie} : {mediaFolders: movie, hoverCards: true});
        expect(normalizeSettings(JSON.parse(h.disk()!)).hoverCards).toBe(true);
    });

    it('waits for the existing ordinary initialization path before saving folders', async () => {
        const h = fixture(null);
        const gate = pause();
        h.saveData.mockImplementationOnce(async (data: unknown) => {
            gate.entered.resolve();
            await gate.resume.promise;
            h.setDisk(JSON.stringify(data));
        });
        const settingSave = h.plugin.saveSettings();
        await gate.entered.promise;
        const folderSave = h.plugin.saveMediaFolders(undefined, movie, active);
        gate.resume.resolve();

        await settingSave;
        expect(await folderSave).toEqual({kind: 'saved'});
        expect(JSON.parse(h.disk()!)).toMatchObject({mediaFolders: movie});
        expect(h.saveData).toHaveBeenCalledOnce();
    });

    it('adopts unrelated fields from a crossed refresh, keeps the saved folder, and accepts a later fresh refresh', async () => {
        const h = fixture({hoverCards: false});
        const gate = pause();
        h.loadData.mockImplementationOnce(async () => {
            gate.entered.resolve();
            await gate.resume.promise;
            return {hoverCards: false};
        });
        const refresh = h.plugin.onExternalSettingsChange();
        await gate.entered.promise;
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'saved'});
        h.plugin.settings.hoverCards = true;
        gate.resume.resolve();
        await refresh;
        expect(h.plugin.settings.hoverCards).toBe(false);
        expect(h.selection()).toEqual({selection: movie, revision: 1});

        h.setDisk(JSON.stringify({mediaFolders: books}));
        await h.plugin.onExternalSettingsChange();
        expect(h.selection()).toEqual({selection: books, revision: 2});
    });

    it('retains the adopted folder but refuses to overwrite a store damaged during an ordinary save', async () => {
        const h = fixture({mediaFolders: movie});
        const gate = pause();
        h.process.mockImplementationOnce(async (requested, transform) => {
            gate.entered.resolve();
            await gate.resume.promise;
            return h.swap(requested, transform);
        });
        h.plugin.settings.hoverCards = true;
        const save = h.plugin.saveSettings();
        await gate.entered.promise;
        h.setDisk(JSON.stringify({mediaFolders: books, hoverCards: false}));
        await h.plugin.onExternalSettingsChange();
        h.setDisk('{invalid');
        gate.resume.resolve();
        await expect(save).rejects.toThrow();
        expect(h.disk()).toBe('{invalid');
        expect(h.writes).toEqual([]);
        expect(h.saveData).not.toHaveBeenCalled();
        expect(h.selection()).toEqual({selection: books, revision: 1});
    });

    it('drops a stale in-memory folder on an ordinary save when the latest disk selection is absent', async () => {
        const h = fixture({mediaFolders: movie});
        h.setDisk('{}');
        await h.plugin.saveSettings();
        expect(JSON.parse(h.disk()!)).not.toHaveProperty('mediaFolders');
    });
});

describe('Movie creation sees a live folder revision', () => {
    it('advances on external A to B to A and preserves absence as a distinct selection', async () => {
        const h = fixture({mediaFolders: movie});
        const original = h.capture()!;
        expect(h.selection()).toEqual({selection: movie, revision: 0});
        h.setDisk(JSON.stringify({mediaFolders: books}));
        await h.plugin.onExternalSettingsChange();
        expect(h.selection()).toEqual({selection: books, revision: 1});

        h.setDisk(JSON.stringify({mediaFolders: movie}));
        await h.plugin.onExternalSettingsChange();
        expect(h.selection()).toEqual({selection: movie, revision: 2});
        expect(() => h.check(original)).toThrow('settings changed');
        const current = h.capture()!;

        h.setDisk('{}');
        await h.plugin.onExternalSettingsChange();
        expect(h.selection()).toEqual({selection: undefined, revision: 3});
        expect(h.plugin.settings).not.toHaveProperty('mediaFolders');
        expect(h.capture()?.path).toBe(LEGACY_MEDIA_FOLDERS.movie);
        expect(() => h.check(current)).toThrow('settings changed');
    });

    it('invalidates an old scope when Save returns to A from a newer persisted B', async () => {
        const h = fixture({mediaFolders: movie});
        const original = h.capture()!;
        h.setDisk(JSON.stringify({mediaFolders: books}));
        expect(await h.plugin.readMediaFolders()).toEqual(books);
        expect(await h.plugin.saveMediaFolders(books, movie, active)).toEqual({kind: 'saved'});
        expect(h.selection()).toEqual({selection: movie, revision: 2});
        expect(() => h.check(original)).toThrow('settings changed');
    });

    it('discards an older full refresh that resolves after the newer one', async () => {
        const h = fixture({mediaFolders: movie});
        const gate = pause();
        h.loadData.mockImplementationOnce(async () => {
            gate.entered.resolve();
            await gate.resume.promise;
            return {mediaFolders: books, hoverCards: false};
        });
        const old = h.plugin.onExternalSettingsChange();
        await gate.entered.promise;
        h.setDisk(JSON.stringify({mediaFolders: empty, hoverCards: true}));
        await h.plugin.onExternalSettingsChange();
        gate.resume.resolve();
        await old;
        expect(h.selection()).toEqual({selection: empty, revision: 1});
        expect(h.plugin.settings.hoverCards).toBe(true);
    });

    it('keeps scope blocked when a later refresh rejects before an older refresh resolves', async () => {
        const h = fixture({mediaFolders: movie});
        const scope = h.capture()!;
        const gate = pause();
        h.loadData.mockImplementationOnce(async () => {
            gate.entered.resolve();
            await gate.resume.promise;
            return {mediaFolders: books, hoverCards: true};
        });
        const old = h.plugin.onExternalSettingsChange();
        await gate.entered.promise;
        h.loadData.mockRejectedValueOnce(new Error('Read failed'));
        await expect(h.plugin.onExternalSettingsChange()).rejects.toThrow('Read failed');
        gate.resume.resolve();
        await old;
        expect(h.plugin.settings.mediaFolders).toEqual(movie);
        expect(() => h.check(scope)).toThrow('not confirmed');
        await h.plugin.onExternalSettingsChange(true);
        expect(() => h.capture()).toThrow('not confirmed');
        await h.plugin.onExternalSettingsChange();
        expect(h.selection()).toEqual({selection: movie, revision: 0});
        expect(() => h.check(scope)).not.toThrow();
    });

    it('keeps sorted-only loads and equivalent full loads from invalidating a scope', async () => {
        const h = fixture({mediaFolders: movie});
        const scope = h.capture()!;
        h.setDisk(JSON.stringify({mediaFolders: books, sorted: {'a.md': ['device']}}));
        await h.plugin.onExternalSettingsChange(true);
        expect(h.plugin.settings.sorted).toEqual({'a.md': ['device']});
        expect(h.selection()).toEqual({selection: movie, revision: 0});
        h.setDisk(JSON.stringify({mediaFolders: {...movie, extra: 'ignored'}, hoverCards: true}));
        await h.plugin.onExternalSettingsChange();
        expect(h.selection()).toEqual({selection: movie, revision: 0});
        expect(h.plugin.settings.hoverCards).toBe(true);
        expect(() => h.check(scope)).not.toThrow();
    });
});

function creationQueue(h: ReturnType<typeof fixture>, scope: NonNullable<ReturnType<typeof h.capture>>) {
    const queue = new WriteQueue(h.app, {approved: active, productionScope: {medium: 'movie', approved: active, movieCreation: scope}});
    const create = (name: string) => queue.batch([{
        kind: 'create', approved: true, path: scope.path + '/' + name + '.md',
        content: '---\nType: movie\ntmdb_id: 802\n---\n',
    }], 'Added', {silent: true});
    return {queue, create};
}

describe('settings admission at the Movie write queue', () => {
    it('blocks capture immediately and blocks an in-flight create until a full refresh is admitted', async () => {
        const h = fixture({mediaFolders: movie});
        const writer = creationQueue(h, h.capture()!);
        h.addFile(moviePath + '/Earlier.md', 'Plain note');
        const scan = pause();
        const read = h.app.vault.read.bind(h.app.vault);
        vi.spyOn(h.app.vault, 'read').mockImplementationOnce(async file => {
            scan.entered.resolve();
            await scan.resume.promise;
            return read(file);
        });
        const loading = pause();
        h.loadData.mockImplementationOnce(async () => {
            loading.entered.resolve();
            await loading.resume.promise;
            return {mediaFolders: movie};
        });
        const pending = writer.create('Title');
        await scan.entered.promise;

        const refresh = h.plugin.onExternalSettingsChange();
        try {
            const capture = vi.fn(() => h.capture());
            try {capture();} catch { /* Also check the queued write before asserting capture below. */ }
            await loading.entered.promise;
            await h.plugin.onExternalSettingsChange(true);
            await h.plugin.readMediaFolders();
            scan.resume.resolve();
            await expect(pending).rejects.toThrow('not confirmed');
            expect(h.files.has(moviePath + '/Title.md')).toBe(false);
            expect(capture.mock.results[0]).toMatchObject({type: 'throw', value: expect.objectContaining({
                message: expect.stringContaining('not confirmed'),
            })});
        } finally {
            scan.resume.resolve();
            loading.resume.resolve();
            await Promise.allSettled([pending, refresh]);
        }
        await expect(writer.create('Title')).resolves.toMatchObject({changed: 1});
    });

    it('keeps a null load with a present store blocked until absence is verified', async () => {
        const h = fixture({mediaFolders: movie});
        const writer = creationQueue(h, h.capture()!);
        h.loadData.mockResolvedValueOnce(null);
        await h.plugin.onExternalSettingsChange();
        expect(() => h.capture()).toThrow('not confirmed');
        await expect(writer.create('Blocked')).rejects.toThrow('not confirmed');
        await h.plugin.onExternalSettingsChange(true);
        expect(() => h.capture()).toThrow('not confirmed');

        h.setDisk(undefined);
        await h.plugin.onExternalSettingsChange();
        expect(h.selection().selection).toEqual(empty);
        expect(h.capture).toThrow('unavailable');
        await expect(writer.create('Stale')).rejects.toThrow('settings changed');
    });

    it('invalidates a captured legacy queue across absent to explicit to absent and retains its Undo', async () => {
        const h = fixture({});
        const scope = h.capture();
        expect(scope?.path).toBe(LEGACY_MEDIA_FOLDERS.movie);
        const writer = creationQueue(h, scope!);
        const receipt = await writer.create('Original');
        expect(await h.plugin.saveMediaFolders(undefined, movie, active)).toEqual({kind: 'saved'});
        h.setDisk('{}');
        await h.plugin.onExternalSettingsChange();
        await expect(writer.create('Stale')).rejects.toThrow('settings changed');
        const fresh = creationQueue(h, h.capture()!);
        await writer.queue.undo(receipt.id);
        expect(h.files.has(LEGACY_MEDIA_FOLDERS.movie + '/Original.md')).toBe(false);
        await expect(fresh.create('Fresh')).resolves.toMatchObject({changed: 1});
    });

    it('invalidates the previous queue when an uncertain changing Save reads back the former selection', async () => {
        const h = fixture({mediaFolders: movie});
        const writer = creationQueue(h, h.capture()!);
        h.process.mockImplementationOnce(async (requested, transform) => {
            await h.swap(requested, transform);
            h.setDisk(JSON.stringify({mediaFolders: movie}));
            throw new Error('Lost write acknowledgement');
        });
        expect(await h.plugin.saveMediaFolders(movie, books, active)).toEqual({kind: 'failed'});
        await expect(writer.create('Stale')).rejects.toThrow('settings changed');
        await expect(creationQueue(h, h.capture()!).create('Fresh')).resolves.toMatchObject({changed: 1});
    });

    it('invalidates a scope captured during the existence check of a later uncertain Save', async () => {
        const h = fixture({mediaFolders: movie});
        const gate = pause();
        h.exists.mockImplementationOnce(async () => {
            gate.entered.resolve();
            await gate.resume.promise;
            return true;
        });
        h.process.mockImplementationOnce(async (requested, transform) => {
            await h.swap(requested, transform);
            expect(JSON.parse(h.disk()!).mediaFolders).toEqual(books);
            h.setDisk(JSON.stringify({mediaFolders: movie}));
            throw new Error('Lost write acknowledgement');
        });
        const save = h.plugin.saveMediaFolders(movie, books, active);
        try {
            await gate.entered.promise;
            const alternate: MediaFolderSelection = {version: 1, paths: {movie: LEGACY_MEDIA_FOLDERS.movie}};
            h.setDisk(JSON.stringify({mediaFolders: alternate}));
            await h.plugin.onExternalSettingsChange();
            h.setDisk(JSON.stringify({mediaFolders: movie}));
            await h.plugin.onExternalSettingsChange();
            const restored = h.capture()!;
            expect(h.selection()).toEqual({selection: movie, revision: 2});
            const writer = creationQueue(h, restored);
            gate.resume.resolve();

            expect(await save).toEqual({kind: 'failed'});
            await expect(writer.create('Stale')).rejects.toThrow('settings changed');
            await expect(creationQueue(h, h.capture()!).create('Fresh')).resolves.toMatchObject({changed: 1});
        } finally {
            gate.resume.resolve();
            await save;
        }
    });
});
