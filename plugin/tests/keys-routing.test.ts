import {afterEach, describe, expect, it, vi} from 'vitest';
import {createHash} from 'node:crypto';
import type {RequestUrlParam} from 'obsidian';
import {createKeys, linkSecret, type SecretId} from '../src/keys';
import {createProviders, MemoryProviderCache} from '../src/providers';
import {createMockApp} from './obsidian-mock';

afterEach(() => vi.unstubAllGlobals());

function fixture() {
    const h = createMockApp(), values = new Map<string, string>(), links = new Map<string, unknown>();
    const getSecret = vi.fn((id: string) => values.get(id) ?? null);
    Object.assign(h.raw, {secretStorage: {getSecret}, loadLocalStorage: (key:string) => links.get(key),
        saveLocalStorage: (key:string, value:string) => links.set(key,value)});
    const request = vi.fn(async ({url}:RequestUrlParam) => {
        const host = new URL(url).hostname;
        const json = host === 'id.twitch.tv' ? {access_token:'fixture-token',expires_in:3600}
            : host === 'api.igdb.com' ? [] : host === 'openlibrary.org' ? {numFound:0,start:0,docs:[]}
            : {id:42};
        return {json,status:200,headers:{},text:JSON.stringify(json),arrayBuffer:new ArrayBuffer(0)};
    });
    const keys = createKeys(h.app);
    const providers = createProviders(keys, () => ({cacheMinutes:{metadata:1}}), {
        request, cache:new MemoryProviderCache(), hash:async text=>createHash('sha256').update(text).digest('hex'),
    });
    return {...h, values, links, getSecret, request, keys, providers};
}

describe('Metadata provider secret routing', () => {
    it('uses only Obsidian secret IDs on first use and reads rotations on subsequent requests', async () => {
        const h = fixture();
        const ids: SecretId[] = ['jack-library-tmdb','jack-library-igdb-client-id','jack-library-igdb-client-secret'];
        const oldId = 'jack-library-omdb', oldLink = 'jack-library.secret-link.v1.' + oldId;
        h.values.set(oldId, 'old-slot');
        h.values.set('old-link', 'linked-slot');
        h.links.set(oldLink, 'old-link');
        expect(h.getSecret).not.toHaveBeenCalled();
        expect(h.keys).not.toHaveProperty('decorateProviderConfig');
        for (const version of ['first','second']) {
            ids.forEach((id,i)=>h.values.set(id,version+'-fixture-'+i));
            h.getSecret.mockClear();
            h.request.mockClear();
            await h.providers.tmdb.details('movie',42);
            await h.providers.igdb.search('Title');
            await h.providers.openLibrary.search('Title');
            expect(h.getSecret.mock.calls.map(([id])=>id)).toEqual(ids);
            const calls = h.request.mock.calls.map(([param])=>param);
            const oauth = new URLSearchParams(calls.find(call => new URL(call.url).hostname === 'id.twitch.tv')!.body as string);
            expect([new URL(calls[0].url).searchParams.get('api_key'),
                oauth.get('client_id'),oauth.get('client_secret')])
                .toEqual(ids.map(id=>h.values.get(id)));
        }
        expect(h.writes).toEqual([]);
        h.providers.dispose();
        expect(h.links.get(oldLink)).toBe('old-link');
        expect(h.values.get(oldId)).toBe('old-slot');
        expect(h.values.get('old-link')).toBe('linked-slot');
    });

    it('refuses absent required keys and never reads retired Google credentials for Open Library', async () => {
        const h = fixture();
        const ambient = vi.fn(() => {throw Error('Unexpected plaintext access');});
        vi.stubGlobal('JackProviderConfig', {get tmdb() {return ambient();}});
        h.values.set('jack-library-tmdb','  ');
        await expect(h.providers.tmdb.details('movie',42)).rejects.toMatchObject({code:'credentials'});
        expect(h.providers).not.toHaveProperty('omdb');
        await expect(h.providers.igdb.search('Title')).rejects.toMatchObject({code:'credentials'});
        h.values.set('jack-library-igdb-client-id','client');
        await expect(h.providers.igdb.search('Title')).rejects.toMatchObject({code:'credentials'});
        expect(h.request).not.toHaveBeenCalled();
        await h.providers.openLibrary.search('Title');
        const target = new URL(h.request.mock.calls[0][0].url);
        expect(target.origin).toBe('https://openlibrary.org');
        expect(target.searchParams.has('key')).toBe(false);
        expect(h.keys.get('jack-library-google-books')).toBeNull();
        expect(h.getSecret).not.toHaveBeenCalledWith('jack-library-google-books');
        expect(await h.providers.googleBooks.configured()).toBe(false);
        expect(ambient).not.toHaveBeenCalled();
        h.providers.dispose();
    });

    it('only reads the explicitly linked Google credential; old links, rotation and unlink cannot reactivate another slot', async () => {
        const h = fixture(), id = 'jack-library-google-books';
        h.values.set(id, 'retired-fixture');
        h.values.set('old', 'retired-link-fixture');
        h.links.set('jack-library.secret-link.v1.' + id, 'old');
        expect(await h.providers.googleBooks.configured()).toBe(false);
        expect(h.getSecret).not.toHaveBeenCalled();
        h.values.set('new', 'fixture-a');
        linkSecret(h.app, id, 'new');
        expect(h.links.get('jack-library.secret-link.v2.' + id)).toBe('new');
        expect(h.keys.get(id)).toBe('fixture-a');
        h.values.set('new', 'fixture-b');
        expect(h.keys.get(id)).toBe('fixture-b');
        h.values.delete('new');
        await expect(h.providers.googleBooks.configured()).rejects.toMatchObject({code:'credentials'});
        linkSecret(h.app, id, '');
        h.getSecret.mockClear();
        expect(await h.providers.googleBooks.configured()).toBe(false);
        await expect(h.providers.googleBooks.search('Book')).rejects.toMatchObject({code:'credentials'});
        expect(h.getSecret).not.toHaveBeenCalled();
        expect(h.request).not.toHaveBeenCalled();
        expect(h.links.get('jack-library.secret-link.v1.' + id)).toBe('old');
        expect(h.writes).toEqual([]);
        h.providers.dispose();
    });

    it('does not reuse an old slot when a selected link disappears, storage fails or the user unlinks', async () => {
        const h = fixture(), id = 'jack-library-tmdb';
        h.values.set(id,'previous');
        h.values.set('movie-ref','selected');
        linkSecret(h.app,id,'movie-ref');
        const lookup = () => h.providers.tmdb.details('movie',42);
        await lookup();
        expect(new URL(h.request.mock.calls[0][0].url).searchParams.get('api_key')).toBe('selected');
        h.values.delete('movie-ref');
        h.getSecret.mockClear();
        await expect(lookup()).rejects.toMatchObject({code:'credentials'});
        expect(h.getSecret).toHaveBeenCalledExactlyOnceWith('movie-ref');
        h.getSecret.mockImplementation(()=>{throw Error('Offline');});
        await expect(lookup()).rejects.toMatchObject({code:'credentials'});
        linkSecret(h.app,id,'');
        h.getSecret.mockClear();
        expect(createKeys(h.app).get(id)).toBeNull();
        await expect(lookup()).rejects.toMatchObject({code:'credentials'});
        Object.assign(h.raw,{loadLocalStorage(){throw Error('Offline');}});
        await expect(lookup()).rejects.toMatchObject({code:'credentials'});
        expect(h.getSecret).not.toHaveBeenCalled();
        expect(h.request).toHaveBeenCalledOnce();
        expect(h.values.get(id)).toBe('previous');
        h.providers.dispose();
    });

    it.each(['bad link','Not-allowed',123,{}])('refuses malformed device links before reading a secret', async value => {
        const h = fixture();
        h.links.set('jack-library.secret-link.v1.jack-library-tmdb',value);
        await expect(h.providers.tmdb.details('movie',42)).rejects.toMatchObject({code:'credentials'});
        expect(h.getSecret).not.toHaveBeenCalled();
        expect(h.request).not.toHaveBeenCalled();
        h.providers.dispose();
    });
});
