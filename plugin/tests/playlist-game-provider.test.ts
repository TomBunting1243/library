import {afterEach, describe, expect, it, vi} from 'vitest';
import {installObsidianDom, TFile} from './obsidian-mock';
import {fixture} from './playlist-add-script-fixture';
import {bundledAddScripts} from '../src/bundled-add-media';

installObsidianDom();
afterEach(() => {vi.unstubAllGlobals(); document.body.replaceChildren();});

function defaultPlaylist() {
    const f = fixture('game', true);
    const local = {file: new TFile('Library/Video Games/Owned.md'), frontmatter: {Title: 'Owned', 'IGDB ID': 42}};
    const config = vi.fn(() => ({igdb: {}})), direct = vi.fn(async () => []), wrap = vi.fn((_key, _ttl, fetch) => fetch());
    Object.assign(f.tp.user, {
        ProviderConfig: config, GameUtils: () => ({igdbRequest: direct}),
        MediaLensSchemas: () => ({gameIgdbSchema: () => ({}), gameLibrarySchema: () => ({}),
            igdbRequestFor: () => ({key: 'test', body: 'search "Game"; fields id,name;'})}),
    });
    Object.assign(f.services, {index: {rows: () => [local]}, cache: {wrap}});
    return {...f, local, config, direct, wrap};
}

describe('default playlist Game picker', () => {
    it('ships no legacy game picker, provider or writer helpers', () => {
        for (const key of ['GameUtils', 'gameLifecyclePicker', 'game_abandon_prompt', 'gameQueueUtils', 'InterfaceControllers']) {
            expect(bundledAddScripts).not.toHaveProperty(key);
        }
    });

    it('browses local games without a provider or credential reads', async () => {
        const f = defaultPlaylist();
        f.tp.user.addProviders = () => undefined;
        const spec = await f.open();
        expect(spec.sources.local.rows()).toEqual([f.local]);
        expect(f.config).not.toHaveBeenCalled();
        expect(f.request).not.toHaveBeenCalled();
    });

    it('refuses remote lookup without a configured request method', async () => {
        const f = defaultPlaylist();
        f.tp.user.addProviders = () => ({igdb: {}});
        const spec = await f.open();
        const lookup = spec.sources.igdb.remote.fetch({});
        await expect(lookup).rejects.toThrow(/IGDB provider is unavailable/u);
        const error = await lookup.catch((reason: unknown) => reason);
        expect(spec.sources.igdb.empty({error}).title).toMatch(/IGDB provider is unavailable/u);
        expect(f.direct).not.toHaveBeenCalled();
        expect(f.wrap).not.toHaveBeenCalled();
        expect(f.config).not.toHaveBeenCalled();
    });

    it('refuses creation if the details provider disappears after selection', async () => {
        const f = defaultPlaylist(), spec = await f.open();
        await spec.commit([f.meta.game], 'Backlog', f.sheet);
        f.tp.user.addProviders = () => undefined;
        await expect(f.jobs[0].run()).rejects.toThrow(/IGDB provider is unavailable/u);
        expect(f.add).not.toHaveBeenCalled();
        expect(f.direct).not.toHaveBeenCalled();
    });

    it('uses only the configured provider for remote search', async () => {
        const f = defaultPlaylist(), spec = await f.open();
        expect(await spec.sources.igdb.remote.fetch({})).toMatchObject([f.meta.game]);
        expect(f.request).toHaveBeenCalledExactlyOnceWith('games', 'search "Game"; fields id,name;');
        expect(f.config).not.toHaveBeenCalled();
        expect(f.direct).not.toHaveBeenCalled();
        expect(f.wrap).not.toHaveBeenCalled();
    });
});
