import {expect,it,vi} from 'vitest';
import {createApi} from '../src/api';
import {ModuleLoader} from '../src/module-loader';
import {DEFAULT_SETTINGS} from '../src/settings';
import type {LibraryIndex} from '../src/lens-index';
import type {TemplaterCompat} from '../src/templater-compat';
import {createMockApp} from './obsidian-mock';

function fixture() {
    const mock=createMockApp(),loader=new ModuleLoader(mock.app);
    const search=vi.fn(async()=>({results:[]})),games=vi.fn(async()=>[]),dispose=vi.fn();
    const books=vi.fn(async()=>({}));
    const clients={tmdb:{search},igdb:{search:games},openLibrary:{search:books},dispose,clearCache:vi.fn()};
    const createProviders=vi.fn(()=>clients);
    const load=vi.spyOn(loader,'chunk');
    const bridge=createApi(mock.app,loader,{on:vi.fn(()=>()=>{})} as unknown as LibraryIndex,{} as TemplaterCompat,()=>DEFAULT_SETTINGS);
    const lookupAll=()=>[bridge.api.providers.tmdb.search('movie','Title'),bridge.api.providers.igdb.search('Title'),bridge.api.providers.openLibrary.search('Title')];
    return {mock,bridge,load,search,games,books,lookupAll,dispose,createProviders,chunk:{createProviders}};
}

it('an explicit next lookup retries failed initialization while concurrent media lookups share one attempt',async()=>{
    const f=fixture();f.load.mockRejectedValueOnce(new Error('transient feature initialization')).mockResolvedValue(f.chunk);
    expect(f.bridge.api.providers).not.toHaveProperty('googleBooks');
    expect(f.bridge.api.providers).not.toHaveProperty('omdb');
    const failed=await Promise.allSettled(f.lookupAll());
    expect(failed.every(result=>result.status==='rejected')).toBe(true);
    expect(f.load).toHaveBeenCalledTimes(1);
    const recovered=await Promise.allSettled(f.lookupAll());
    expect(recovered.every(result=>result.status==='fulfilled')).toBe(true);
    expect(f.load).toHaveBeenCalledTimes(2);expect(f.createProviders).toHaveBeenCalledTimes(1);
    expect(f.search).toHaveBeenCalledTimes(1);expect(f.games).toHaveBeenCalledTimes(1);
    expect(f.books).toHaveBeenCalledTimes(1);
    expect(f.mock.writes).toHaveLength(0);
    f.bridge.dispose();
});

it('a provider request rejection keeps the successfully initialized shared client',async()=>{
    const f=fixture();f.load.mockResolvedValue(f.chunk);f.search.mockRejectedValueOnce(new Error('request failed'));
    await expect(f.bridge.api.providers.tmdb.search('movie','First')).rejects.toThrow('request failed');
    await f.bridge.api.providers.tmdb.search('movie','Next');
    expect(f.load).toHaveBeenCalledTimes(1);expect(f.createProviders).toHaveBeenCalledTimes(1);f.bridge.dispose();
});

it('disposal rejects a late initialization without calling its provider and disposes it once',async()=>{
    const f=fixture();let finish!:(chunk:unknown)=>void;
    f.load.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
    const pending=f.bridge.api.providers.tmdb.search('movie','Pending');
    await Promise.resolve();f.bridge.dispose();finish(f.chunk);
    await expect(pending).rejects.toThrow('disposed');
    expect(f.dispose).toHaveBeenCalledTimes(1);expect(f.search).not.toHaveBeenCalled();
    await expect(f.bridge.api.providers.igdb.search('After')).rejects.toThrow('disposed');
    expect(f.load).toHaveBeenCalledTimes(1);expect(f.mock.writes).toHaveLength(0);
});

it('a disposed API does not start a provider initialization',async()=>{
    const f=fixture();f.load.mockResolvedValue(f.chunk);f.bridge.dispose();
    await expect(f.bridge.api.providers.tmdb.search('movie','After')).rejects.toThrow('disposed');
    expect(f.load).not.toHaveBeenCalled();expect(f.search).not.toHaveBeenCalled();
});
