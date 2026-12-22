import type {DataAdapter} from 'obsidian';
import {describe, expect, it, vi} from 'vitest';
import LibraryPlugin from '../src/main';
import {DEFAULT_SETTINGS} from '../src/settings';
import {normalizeSettings, persistedSettings} from '../src/settings-model';
import {createMockApp, TFolder} from './obsidian-mock';

const path = 'test-config/plugins/jack-library/data.json';
const selection = {version: 1, paths: {movie: 'Cinema'}};
const active = () => true;

async function fixture(raw: object | null) {
    const {app, files} = createMockApp();
    files.set('Cinema', new TFolder('Cinema'));
    files.set('Books', new TFolder('Books'));
    let text = raw === null ? undefined : JSON.stringify(raw, null, '\t') + '\n';
    const writes: string[] = [];
    const replace = (value: string | undefined) => { text = value; };
    const existing = (file: string) => {
        if (file !== path || text === undefined) throw Error('Missing synthetic settings');
        return text;
    };
    const read = vi.fn(async (file: string) => existing(file));
    const exists = vi.fn(async (file: string) => file === path && text !== undefined);
    const swap: DataAdapter['process'] = async (file, transform) => {
        const next = transform(existing(file));
        writes.push(next);
        text = next;
        return next;
    };
    const process = vi.fn(swap);
    Object.assign(app.vault, {
        configDir: 'test-config', adapter: {read, process, exists},
        getFolderByPath: (name: string) => files.get(name) ?? null,
    });
    const plugin = new LibraryPlugin(app, {
        id: 'jack-library', name: 'Library', version: '0.0.0', minAppVersion: '1.11.4', description: '', author: '',
    });
    const data = () => JSON.parse(existing(path));
    const saveData = vi.fn(async (value: unknown) => { text = JSON.stringify(value, null, 2); writes.push(text); });
    Object.assign(plugin, {loadData: async () => text === undefined ? null : data(), saveData,
        runtimeReady: true, readyPromise: Promise.resolve(true)});
    plugin.settings = normalizeSettings(raw);
    await plugin.beginStartupMediaFolderSnapshot()(raw);
    const ordinary = async () => { plugin.settings.hoverCards = !plugin.settings.hoverCards; await plugin.saveSettings(); };
    const folders = () => plugin.saveMediaFolders(plugin.settings.mediaFolders, selection, active);
    return {plugin, read, exists, process, swap, saveData, writes, replace, text: () => text, data, ordinary, folders};
}

const opaque = {unrecognized: [null, 0, '古い', false, {nested: 'keep'}], shortcut: 'Mod+F'};
const previous = {
    ...persistedSettings({...structuredClone(DEFAULT_SETTINGS), productionHeader: false, productionHeaderChosen: true,
        renderBlocks: false, hoverCards: false, liveDecorations: {desktop: false, mobile: true},
        hidden: {'Token.md': ['row']}, sorted: {'A.md': ['date-unknown']}, moreLikeHidden: {'B.md': ['choice']},
        titleWikipedia: {'C.md': ['none']}}),
    plexMarkWatched: false, systemNotifications: true, researchQaPlans: true,
    servers: {plexUrl: 'https://example.invalid', radarrUrl: 'http://radarr.invalid/library', sonarrUrl: ''},
    cacheMinutes: {metadata: 54, plex: 17, next: opaque},
    layouts: {...structuredClone(DEFAULT_SETTINGS.layouts), article: [{id: 'notes', on: false, extra: 7},
        {id: 'future-block', on: true}, {id: 'hero', on: true}], anotherKind: opaque},
    hideSpoilers: false, readerFavouriteTag: true, futurePreference: opaque,
};

describe('the saved document is separate from active settings', () => {
    it('defaults to body grades, persists a real opt-out, and restores the default without changing other settings', async () => {
        for (const raw of [undefined, null, 0, 'false', {}, true]) {
            expect(normalizeSettings({writeMarkdownGrade: raw}).writeMarkdownGrade).toBe(true);
        }
        const raw = {markdownOnlyNewNotes: true, unrecognized: opaque};
        const h = await fixture(raw);
        expect(h.plugin.settings.writeMarkdownGrade).toBe(true);
        expect(persistedSettings(h.plugin.settings)).not.toHaveProperty('writeMarkdownGrade');
        expect(h.writes).toEqual([]);
        h.plugin.settings.writeMarkdownGrade = false;
        await h.plugin.saveSettings();
        expect(h.data()).toStrictEqual({...raw, writeMarkdownGrade: false});
        await h.plugin.onExternalSettingsChange();
        expect(h.plugin.settings.writeMarkdownGrade).toBe(false);
        expect(persistedSettings(h.plugin.settings).writeMarkdownGrade).toBe(false);
        h.plugin.settings.writeMarkdownGrade = true;
        await h.plugin.saveSettings();
        expect(h.data()).toStrictEqual(raw);
    });

    it('leaves safe retired settings on disk without activating them on upgrade', async () => {
        const h = await fixture(previous);
        await h.plugin.onExternalSettingsChange();
        for (const field of ['servers', 'plexMarkWatched', 'systemNotifications', 'researchQaPlans']) {
            expect(DEFAULT_SETTINGS).not.toHaveProperty(field);
            expect(h.plugin.settings).not.toHaveProperty(field);
            expect(persistedSettings(h.plugin.settings)).not.toHaveProperty(field);
        }
        expect(h.plugin.settings.cacheMinutes).toEqual({metadata: 54, plex: 17});
        expect(h.writes).toEqual([]);
        await h.ordinary();
        expect(h.data()).toStrictEqual({...previous, hoverCards: true});
        expect(await h.folders()).toEqual({kind: 'saved'});
        expect(h.data()).toStrictEqual({...previous, hoverCards: true, mediaFolders: selection});
    });

    it.each([true, false, undefined])('never activates or migrates a retired episode preference (%s)', async flag => {
        const original = {...previous, hideSpoilers: flag};
        const h = await fixture(original), before = h.text();
        await h.plugin.onExternalSettingsChange();
        expect(h.plugin.settings).not.toHaveProperty('hideSpoilers');
        expect(persistedSettings(h.plugin.settings)).not.toHaveProperty('hideSpoilers');
        expect(h.text()).toBe(before);
        expect(h.writes).toEqual([]);
        await h.ordinary();
        expect(h.data()).toStrictEqual({...JSON.parse(before!), hoverCards: true});
    });

    it.each([true, false])('retains the old flag %s and non-secret fields through save, refresh and reopen', async flag => {
        const original = {...previous, readerFavouriteTag: flag};
        const h = await fixture(original);
        await h.plugin.onExternalSettingsChange();
        expect(h.writes).toEqual([]);
        expect(h.plugin.settings).not.toHaveProperty('readerFavouriteTag');
        expect(h.plugin.settings).not.toHaveProperty('futurePreference');
        expect(h.plugin.settings.layouts.article).toEqual([{id: 'notes', on: false}, {id: 'hero', on: true}]);
        await h.ordinary();
        expect(h.data()).toEqual({...original, hoverCards: true});
        expect(await h.folders()).toEqual({kind: 'saved'});
        const saved = {...original, hoverCards: true, mediaFolders: selection};
        expect(h.data()).toEqual(saved);
        const reopened = await fixture(h.data());
        await reopened.plugin.onExternalSettingsChange();
        expect(reopened.plugin.settings).toEqual(normalizeSettings(saved));
        expect(reopened.writes).toEqual([]);
        expect(reopened.text()).toBe(JSON.stringify(saved, null, '\t') + '\n');
    });

    it('retains opaque siblings when a nested preference, layout order and folder assignments change', async () => {
        const rawFolders = {version: 1, paths: {book: 'Books', future: 'Something else'}, metadata: opaque};
        const h = await fixture({...previous, mediaFolders: rawFolders});
        h.plugin.settings.cacheMinutes.metadata = 90;
        h.plugin.settings.layouts.article.reverse();
        h.plugin.settings.layouts.article[0].on = false;
        await h.plugin.saveSettings();
        const saved = h.data();
        expect(saved.cacheMinutes).toEqual({...previous.cacheMinutes, metadata: 90});
        expect(saved.layouts.anotherKind).toEqual(opaque);
        expect(saved.layouts.article).toEqual([{id: 'hero', on: false}, previous.layouts.article[1], previous.layouts.article[0]]);
        expect(saved.mediaFolders).toEqual(rawFolders);
        expect(await h.folders()).toEqual({kind: 'saved'});
        expect(h.data()).toEqual({...saved, mediaFolders: {version: 1, paths: {movie: 'Cinema', future: 'Something else'}, metadata: opaque}});
    });

    it('does not let duplicate known blocks shadow a user edit when moving a layout', async () => {
        const article = [{id: 'notes', on: false}, {id: 'notes', on: false}, {id: 'hero', on: true}];
        const h = await fixture({layouts: {article}});
        h.plugin.settings.layouts.article.reverse();
        h.plugin.settings.layouts.article[1].on = true;
        await h.plugin.saveSettings();
        expect(normalizeSettings(h.data()).layouts.article).toEqual(h.plugin.settings.layouts.article);
    });

    it('never promotes an invented runtime field or materializes the retired default on first save', async () => {
        const h = await fixture(null);
        Object.assign(h.plugin.settings, {readerFavouriteTag: true, futurePreference: opaque});
        expect(h.writes).toEqual([]);
        await h.ordinary();
        expect(h.data()).not.toHaveProperty('readerFavouriteTag');
        expect(h.data()).not.toHaveProperty('futurePreference');
        await h.folders();
        expect(h.data()).not.toHaveProperty('readerFavouriteTag');
    });

    it.each(['ordinary', 'folders'] as const)('refuses unsafe values in an otherwise supported field on first %s save', async save => {
        const h = await fixture(null);
        h.plugin.settings.hidden = {'A.md': ['https://private.invalid/?access_token=drop-me']};
        if (save === 'folders') {
            // A new session has no selected folders, but the original disk document is absent.
            const expected = await h.plugin.readMediaFolders();
            expect(expected).toBeUndefined();
            expect(await h.plugin.saveMediaFolders(expected, selection, active)).toEqual({kind: 'failed'});
        }
        else await expect(h.ordinary()).rejects.toThrow(/settings/iu);
        expect(h.writes).toEqual([]);
        expect(h.saveData).not.toHaveBeenCalled();
    });

    it.each(['ordinary', 'folders'] as const)('filters unsafe disk-only data recursively on %s saves', async save => {
        const unsafe = JSON.parse('{"__proto__":{"tainted":true},"constructor":"drop-me","prototype":"drop-me","toString":"drop-me"}');
        const privateNames = ['token', 'TMDB_API_KEY', 'jack-library-radarr', 'X-Plex-Token', 'auth-header', 'access_key',
            'AppPassword', 'IGDBClientID', 'basicAuth', 'legacyProviderConfig', 'MediaSyncConfig', 'provider-config.js'];
        const sensitive = Object.fromEntries(privateNames.map(name => [name, 'drop-me']));
        const raw = {
            ...previous, ...unsafe, ...sensitive,
            providerConfig: {lost: 'drop-me'}, 'media-sync.json': {user: 'drop-me'}, legacyConfig: {other: 'drop-me'},
            servers: {plexUrl: 'https://example.invalid/?token=drop-me', sonarrUrl: 'http://user:drop-me@example.invalid',
                radarrUrl: 'https://safe.invalid', accessToken: 'drop-me'},
            items: [{...unsafe, value: 0, nested: {apiKey: 'drop-me', client_id: 'drop-me', clientSecret: 'drop-me',
                credentials: {old: 'drop-me'}, password: 'drop-me', Authorization: 'drop-me',
                url: 'https://user:drop-me@example.invalid', embedded: 'Bearer drop-me', preserve: true}}],
        };
        const h = await fixture(raw);
        if (save === 'folders') expect(await h.folders()).toEqual({kind: 'saved'});
        else await h.ordinary();
        expect(h.writes).toHaveLength(1);
        expect(h.text()).not.toMatch(/drop-me|__proto__|tainted|constructor|prototype|toString/u);
        expect(h.data().items).toEqual([{value: 0, nested: {preserve: true}}]);
        expect(h.data().servers.radarrUrl).toBe('https://safe.invalid');
        expect(h.data().readerFavouriteTag).toBe(true);
        expect(h.data().cacheMinutes.plex).toBe(17);
        expect(h.data().hidden).toEqual({'Token.md': ['row']});
        expect(h.data().futurePreference).toEqual(opaque);
        expect(Object.prototype).not.toHaveProperty('tainted');
        expect(h.plugin.settings).not.toHaveProperty('items');
    });
});

describe('current storage guards', () => {
    it.each(['{bad', 'null', '[]', '"private-data"', 'true', '1'])('refuses a malformed root %s without repairing it', async text => {
        const h = await fixture(previous);
        h.replace(text);
        await expect(h.ordinary()).rejects.toThrow(/invalid library settings/iu);
        expect(await h.folders()).toEqual({kind: 'failed'});
        expect(h.text()).toBe(text);
        expect(h.writes).toEqual([]);
        expect(h.saveData).not.toHaveBeenCalled();
    });

    it('refuses an unseen changed active preference until the new document has been loaded', async () => {
        const h = await fixture(previous);
        const changed = {...previous, renderBlocks: true, futurePreference: {version: 2}};
        const arrived = JSON.stringify(changed);
        h.replace(arrived);
        await expect(h.ordinary()).rejects.toThrow(/changed/iu);
        expect(h.text()).toBe(arrived);
        expect(h.writes).toEqual([]);
        await h.plugin.onExternalSettingsChange();
        await h.ordinary();
        expect(h.data()).toEqual({...changed, hoverCards: true});
    });

    it('uses current opaque data, including deletions, never a startup copy', async () => {
        const h = await fixture(previous);
        const changed = {...previous, readerFavouriteTag: undefined, futurePreference: {version: 2}};
        h.replace(JSON.stringify(changed));
        await h.ordinary();
        expect(h.data()).not.toHaveProperty('readerFavouriteTag');
        expect(h.data().futurePreference).toEqual({version: 2});
    });

    it('rejects a replacement between read and transform, including changed opaque data', async () => {
        const h = await fixture(previous);
        const next = JSON.stringify({...previous, futurePreference: {arrived: true}});
        h.process.mockImplementationOnce(async (file, transform) => {
            h.replace(next);
            return h.swap(file, transform);
        });
        await expect(h.ordinary()).rejects.toThrow(/changed/iu);
        expect(h.text()).toBe(next);
        expect(h.writes).toEqual([]);
    });

    it('refuses a reformat between read and publication instead of overwriting the newly observed bytes', async () => {
        const h = await fixture(previous);
        const arrived = JSON.stringify(previous);
        h.process.mockImplementationOnce(async (file, transform) => {
            h.replace(arrived);
            return h.swap(file, transform);
        });
        await expect(h.ordinary()).rejects.toThrow(/changed/iu);
        expect(h.text()).toBe(arrived);
        expect(h.writes).toEqual([]);
    });

    it('keeps a concurrently refreshed model from rolling the previous edit back on the next save', async () => {
        const h = await fixture(previous);
        h.process.mockImplementationOnce(async (file, transform) => {
            await h.plugin.onExternalSettingsChange();
            return h.swap(file, transform);
        });
        await h.ordinary();
        expect(h.data().hoverCards).toBe(true);
        expect(h.plugin.settings.hoverCards).toBe(false);
        h.plugin.settings.renderBlocks = true;
        await expect(h.plugin.saveSettings()).rejects.toThrow(/changed/iu);
        expect(h.data()).toEqual({...previous, hoverCards: true});
        expect(h.writes).toHaveLength(1);
    });

    it('blocks an old model delivered after an intervening folder save and ordinary edit', async () => {
        const h = await fixture(previous);
        let captured!: () => void, resume!: () => void;
        const started = new Promise<void>(resolve => {captured = resolve;});
        const wait = new Promise<void>(resolve => {resume = resolve;});
        vi.spyOn(h.plugin, 'loadData').mockImplementationOnce(async () => {
            const model = h.data();
            captured();
            await wait;
            return model;
        });
        const refresh = h.plugin.onExternalSettingsChange();
        await started;
        try {
            expect(await h.folders()).toEqual({kind: 'saved'});
            await h.ordinary();
        } finally {
            resume();
            await refresh;
        }
        expect(h.plugin.settings.hoverCards).toBe(false);
        expect(h.data().hoverCards).toBe(true);
        h.plugin.settings.renderBlocks = true;
        await expect(h.plugin.saveSettings()).rejects.toThrow(/changed/iu);
        expect(h.data()).toEqual({...previous, mediaFolders: selection, hoverCards: true});
        await h.plugin.onExternalSettingsChange();
        h.plugin.settings.renderBlocks = true;
        await h.plugin.saveSettings();
        expect(h.data()).toEqual({...previous, mediaFolders: selection, hoverCards: true, renderBlocks: true});
    });

    it('requires a new confirmed model after a null load of an existing document', async () => {
        const h = await fixture(previous);
        await h.plugin.beginStartupMediaFolderSnapshot()(null);
        const changed = JSON.stringify({...previous, renderBlocks: true});
        h.replace(changed);
        await expect(h.ordinary()).rejects.toThrow(/changed/iu);
        expect(h.text()).toBe(changed);
        expect(h.writes).toEqual([]);
    });

    it('preserves current unrelated edits inside a folder-only callback and refuses a stale selection', async () => {
        const h = await fixture(previous);
        const updated = {...previous, renderBlocks: true, futurePreference: {newer: true}};
        h.process.mockImplementationOnce(async (file, transform) => {
            h.replace(JSON.stringify(updated));
            return h.swap(file, transform);
        });
        expect(await h.folders()).toEqual({kind: 'saved'});
        expect(h.data()).toEqual({...updated, mediaFolders: selection});
        const newer = {version: 1, paths: {book: 'Books'}};
        const foreign = JSON.stringify({...updated, mediaFolders: newer});
        h.replace(foreign);
        expect(await h.folders()).toEqual({kind: 'conflict', current: newer});
        expect(h.text()).toBe(foreign);
        expect(h.writes).toHaveLength(1);
    });

    it('does not recreate a document removed since opening, including on a folder-only save', async () => {
        const h = await fixture(previous);
        h.replace(undefined);
        await expect(h.ordinary()).rejects.toThrow(/changed/iu);
        expect(await h.folders()).toEqual({kind: 'failed'});
        expect(h.saveData).not.toHaveBeenCalled();
        expect(h.text()).toBeUndefined();
    });

    it('refuses ordinary initialization if Sync supplies a document during the absence checks', async () => {
        const h = await fixture(null);
        const arrived = JSON.stringify(previous);
        h.exists.mockImplementationOnce(async () => {h.replace(arrived); return false;});
        await expect(h.ordinary()).rejects.toThrow(/changed/iu);
        expect(h.text()).toBe(arrived);
        expect(h.writes).toEqual([]);
    });

    it('checks a confirmed first save without rolling back a replacement after initialization', async () => {
        const h = await fixture(null);
        const arrived = JSON.stringify(previous);
        h.saveData.mockImplementationOnce(async () => { h.replace(arrived); });
        await expect(h.ordinary()).rejects.toThrow(/changed/iu);
        expect(h.saveData).toHaveBeenCalledOnce();
        expect(h.text()).toBe(arrived);
    });

    it('recognizes replacement after publication and never restores over the newer image', async () => {
        const h = await fixture(previous);
        const arrived = JSON.stringify({...previous, futurePreference: 'latest'});
        h.process.mockImplementationOnce(async (file, transform) => {
            const result = await h.swap(file, transform);
            h.replace(arrived);
            return result;
        });
        await expect(h.ordinary()).rejects.toThrow(/changed/iu);
        expect(h.writes).toHaveLength(1);
        expect(h.text()).toBe(arrived);
    });

    it('serializes ordinary edits without accepting a newer full refresh as the first edit’s preimage', async () => {
        const h = await fixture(previous);
        const first = h.ordinary();
        h.plugin.settings.renderBlocks = true;
        await Promise.all([first, h.plugin.saveSettings()]);
        expect(h.data()).toEqual({...previous, hoverCards: true, renderBlocks: true});
        const arrived = JSON.stringify({...previous, futurePreference: {latest: true}, cacheMinutes: {metadata: 99}});
        h.process.mockImplementationOnce(async (file, transform) => {
            h.replace(arrived);
            await h.plugin.onExternalSettingsChange();
            return h.swap(file, transform);
        });
        await expect(h.ordinary()).rejects.toThrow(/changed/iu);
        expect(h.text()).toBe(arrived);
    });
});
