import {expect, it, vi} from 'vitest';
import LibraryPlugin from '../src/main';
import {normalizeSettings, persistedSettings} from '../src/settings-model';
import {setupPreference} from '../src/setup-preference';
import {createMockApp, TFolder} from './obsidian-mock';

async function fixture(saved: object | null = null) {
    const {app, writes} = createMockApp();
    const path = 'fixture/plugins/jack-library/data.json';
    let disk = saved === null ? null : JSON.stringify(saved);
    const read = vi.fn(async (file: string) => {
        if (file !== path || disk === null) throw Error('Missing settings');
        return disk;
    });
    const process = vi.fn(async (file: string, update: (text: string) => string) => {
        if (file !== path || disk === null) throw Error('Missing settings');
        return disk = update(disk);
    });
    Object.assign(app.vault, {configDir: 'fixture', adapter: {read, process, exists: async (file: string) => file === path && disk !== null}});
    const plugin = new LibraryPlugin(app, {id:'jack-library', name:'Library', version:'1.0.0', minAppVersion:'1.11.4', description:'Fixture', author:'Test'});
    const saveData = vi.fn(async (data: unknown) => {disk = JSON.stringify(data);});
    const data = (): unknown => disk === null ? null : JSON.parse(disk);
    Object.assign(plugin, {runtimeReady:true, readyPromise:Promise.resolve(true), loadData:async () => data(), saveData});
    plugin.settings = normalizeSettings(saved);
    await plugin.beginStartupMediaFolderSnapshot()(saved);
    return {plugin, data, saveData, read, process, writes, replace(value: object) {disk = JSON.stringify(value);}};
}

it('does not initialize settings on display, dismissal, or unchanged choice', async () => {
    const h = await fixture();
    const preference = setupPreference(h.plugin)!;
    expect(preference.values.markdownOnlyNewNotes).toBe(false);
    await preference.save({markdownOnlyNewNotes:false});
    expect(h.data()).toBeNull();
    expect(h.saveData).not.toHaveBeenCalled();
    expect(h.process).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
    h.plugin.runtimeReady = false;
    expect(setupPreference(h.plugin)).toBeUndefined();
    await expect(preference.save({markdownOnlyNewNotes:true})).rejects.toThrow();
});

it('initializes only the chosen preference and the unassigned folder marker, then verifies readback', async () => {
    const h = await fixture();
    h.plugin.settings.plainMarkdown = true;
    const preference = setupPreference(h.plugin)!;
    await preference.save({markdownOnlyNewNotes:true});
    expect(h.data()).toEqual({markdownOnlyNewNotes:true, mediaFolders:{version:1}});
    expect(normalizeSettings(h.data()).mediaFolders).toEqual({version:1,paths:{}});
    expect(h.read).toHaveBeenCalledOnce();
    expect(preference.values.markdownOnlyNewNotes).toBe(true);
    expect(h.plugin.settings.markdownOnlyNewNotes).toBe(true);
    expect(h.writes).toEqual([]);
});

it('retains unrelated fields, folder choices, and active controls when changing the initialized value', async () => {
    const original = {markdownOnlyNewNotes:true, plainMarkdown:true, future:{keep:2}, mediaFolders:{version:1, paths:{movie:'Films'}}, sorted:{'x.md':['a']}};
    const h = await fixture(original), preference = setupPreference(h.plugin)!;
    expect(preference.values.markdownOnlyNewNotes).toBe(true);
    await preference.save({markdownOnlyNewNotes:false});
    expect(h.data()).toEqual({...original, markdownOnlyNewNotes:false});
    expect(preference.values.markdownOnlyNewNotes).toBe(false);
    expect(h.process).toHaveBeenCalledOnce();
    expect(h.saveData).not.toHaveBeenCalled();
});

it('refuses drift and reloads the actual setting without overwriting the newer disk image', async () => {
    const h = await fixture({}), preference = setupPreference(h.plugin)!;
    const latest = {markdownOnlyNewNotes:true, plainMarkdown:true};
    h.replace(latest);
    await expect(preference.save({markdownOnlyNewNotes:true})).rejects.toThrow(/confirm/);
    expect(h.process).not.toHaveBeenCalled();
    expect(h.data()).toEqual(latest);
    expect(preference.values.markdownOnlyNewNotes).toBe(true);
});

it('does not report success after unverified initialization or replay the write', async () => {
    const h = await fixture(), preference = setupPreference(h.plugin)!;
    h.read.mockRejectedValueOnce(Error('readback failed'));
    await expect(preference.save({markdownOnlyNewNotes:true})).rejects.toThrow(/confirm/);
    expect(h.saveData).toHaveBeenCalledOnce();
    expect(preference.values.markdownOnlyNewNotes).toBe(true);
    expect(h.data()).toEqual({markdownOnlyNewNotes:true, mediaFolders:{version:1}});
    expect(normalizeSettings(h.data()).mediaFolders).toEqual({version:1,paths:{}});
});

it('refuses stale panels, overlapping changes and unconfirmed acknowledgements', async () => {
    const h = await fixture(), preference = setupPreference(h.plugin)!;
    const save = vi.spyOn(h.plugin,'saveSettings').mockResolvedValue();
    const first = preference.save({markdownOnlyNewNotes:true});
    await expect(preference.save({markdownOnlyNewNotes:true})).rejects.toThrow();
    await expect(first).rejects.toThrow();
    h.plugin.settings = normalizeSettings({});
    await expect(preference.save({markdownOnlyNewNotes:true})).rejects.toThrow();
    expect(save).toHaveBeenCalledOnce();
    expect(h.data()).toBeNull();
});

it('can save after the first collection choice initializes settings without replacing that choice', async () => {
    const h = await fixture(), preference = setupPreference(h.plugin)!;
    const folder = new TFolder('Library/Movies');
    Object.assign(h.plugin.app.vault, {getFolderByPath: (path: string) => path === folder.path ? folder : null});
    const mediaFolders = {version:1 as const, paths:{movie:folder.path}};
    const result = await h.plugin.saveMediaFolders(undefined, mediaFolders, () => true);
    expect(result.kind).toBe('saved');
    await preference.save({markdownOnlyNewNotes:true});
    expect(h.data()).toEqual({mediaFolders, markdownOnlyNewNotes:true});
    expect(h.saveData).toHaveBeenCalledOnce();
    expect(h.process).toHaveBeenCalledOnce();
});

it('defaults to links, requires a true opt-in and removes a disabled download preference from disk', async () => {
    expect(normalizeSettings(Object.create({downloadNewPosters: true})).downloadNewPosters).toBe(false);
    for (const raw of [undefined, null, false, 'true', 1]) {
        const normalized = normalizeSettings({downloadNewPosters: raw});
        expect(normalized.downloadNewPosters).toBe(false);
        expect(persistedSettings(normalized)).not.toHaveProperty('downloadNewPosters');
    }
    const h = await fixture({future:42}), pref = setupPreference(h.plugin)!;
    await pref.save({downloadNewPosters: true});
    expect(h.data()).toEqual({future:42, downloadNewPosters:true});
    expect(pref.values.downloadNewPosters).toBe(true);
    await pref.save({downloadNewPosters: false});
    expect(h.data()).toEqual({future:42});
    expect(h.writes).toEqual([]);
});

it('confirms the poster and Markdown choices in one write and never overwrites a newer poster preference', async () => {
    const h = await fixture({future:42}), pref = setupPreference(h.plugin)!;
    await pref.save({markdownOnlyNewNotes: true, downloadNewPosters: true});
    expect(h.process).toHaveBeenCalledOnce();
    expect(h.data()).toEqual({future:42, markdownOnlyNewNotes:true, downloadNewPosters:true});
    h.replace({future:43, markdownOnlyNewNotes:true, downloadNewPosters:false});
    await expect(pref.save({downloadNewPosters:false})).rejects.toThrow(/confirm/);
    expect(pref.values.downloadNewPosters).toBe(false);
    expect(h.process).toHaveBeenCalledOnce();
    expect(h.writes).toEqual([]);
});
