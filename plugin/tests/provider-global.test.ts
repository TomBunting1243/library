import {afterEach, expect, it, vi} from 'vitest';
import {createHash} from 'node:crypto';
import type {RequestUrlParam} from 'obsidian';
import {createKeys, linkSecret} from '../src/keys';
import {createProviders, MemoryProviderCache} from '../src/providers';
import {TemplaterCompat} from '../src/templater-compat';
import * as mock from './obsidian-mock';
import type * as Obsidian from 'obsidian';

afterEach(() => {vi.restoreAllMocks(); vi.unstubAllGlobals();});

async function setup() {
    const h = mock.createMockApp(), values = new Map<string, string>(), links = new Map<string,string>();
    const getSecret = vi.fn((id: string) => values.get(id) ?? null);
    Object.assign(h.raw, {secretStorage: {getSecret}, loadLocalStorage: (key:string) => links.get(key),
        saveLocalStorage: (key:string, value:string) => links.set(key,value)});
    const foreign = vi.fn(() => {throw new Error('Foreign provider');});
    vi.stubGlobal('JackProviderConfig', {tmdb: {apiKey: 'ambient'}});
    vi.stubGlobal('JackLibrary', {api:{v1:{providers:{tmdb:{request:foreign}}}}});
    const request = vi.fn(async (param:RequestUrlParam) => {
        const json = new URL(param.url).pathname.endsWith('/movie/42')
            ? {id:42, release_date:'2026-08-17', release_dates:{results:[{iso_3166_1:'US',release_dates:[{type:3,release_date:'2026-12-10'}]}]}}
            : {page:1,total_pages:1,total_results:1,results:[{id:42}]};
        return {json,status:200,headers:{},text:JSON.stringify(json),arrayBuffer:new ArrayBuffer(0)};
    });
    const clients = createProviders(createKeys(h.app), () => ({cacheMinutes:{metadata:1}}),
        {request,cache:new MemoryProviderCache(),hash:async text => createHash('sha256').update(text).digest('hex')});
    const compat = new TemplaterCompat(h.app, mock as unknown as typeof Obsidian,
        () => ({format: () => '2026-10-02'}));
    compat.bindAddProviders(() => clients);
    const tp = await compat.create('mediaAddLens', null);
    const owner = tp.user.addProviders as () => typeof clients;
    return {...h, values, getSecret, tp, compat, clients, owner, foreign, request};
}

it('uses the linked owner lazily, honors rotation and unlink even with cached data and a fixed slot', async () => {
    const {app,values,getSecret,tp,compat,clients,owner,foreign,request} = await setup();
    try {
        expect('ProviderConfig' in tp.user).toBe(false);
        expect(getSecret).not.toHaveBeenCalled();
        const lookup = () => owner().tmdb.request('search/movie',{query:'1917',page:'1'});
        await expect(lookup()).rejects.toMatchObject({code:'credentials'});
        expect(request).not.toHaveBeenCalled();
        values.set('jack-library-tmdb','fixed-fixture');
        values.set('chosen','first-fixture');
        linkSecret(app,'jack-library-tmdb','chosen');
        await lookup();
        values.set('chosen','rotated-fixture');
        await lookup();
        const queries = request.mock.calls.map(([p])=>new URL(p.url).searchParams);
        expect(queries.map(q=>q.get('api_key'))).toEqual(['first-fixture','rotated-fixture']);
        expect(queries[0].get('query')).toBe('1917');
        linkSecret(app,'jack-library-tmdb','');
        getSecret.mockClear();
        await expect(lookup()).rejects.toMatchObject({code:'credentials'});
        expect(getSecret).not.toHaveBeenCalled();
        expect(request).toHaveBeenCalledTimes(2);
        expect(foreign).not.toHaveBeenCalled();
    } finally {compat.disposeAddMedia(); clients.dispose();}
});

it('selects the general release date and refuses provider replacement or held access after disposal', async () => {
    const {values,tp,compat,clients,owner,foreign,request} = await setup();
    try {
        values.set('jack-library-tmdb','synthetic-fixture');
        const utils = (tp.user.MovieUtils as () => {catalogRelease(movie:unknown):{date:string}})();
        expect('tmdbRequest' in utils || 'resolveUSRelease' in utils).toBe(false);
        const details = await owner().tmdb.request('movie/42',{append_to_response:'release_dates'});
        expect(utils.catalogRelease(details).date).toBe('2026-08-17');
        expect(new URL(request.mock.calls[0][0].url).searchParams.get('append_to_response')).toBe('release_dates');
        expect(() => compat.bindAddProviders(foreign)).toThrow();
        compat.disposeAddMedia();
        expect(owner).toThrow('closed');
        expect(() => compat.bindAddProviders(foreign)).toThrow();
        expect(foreign).not.toHaveBeenCalled();
    } finally {compat.disposeAddMedia(); clients.dispose();}
});
