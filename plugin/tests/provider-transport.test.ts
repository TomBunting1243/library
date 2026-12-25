import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createHash} from 'node:crypto';
import type {RequestUrlParam, RequestUrlResponse} from 'obsidian';
import {MemoryProviderCache} from '../src/providers/cache';
import {ProviderTransport, retryDelay, sanitizePayload} from '../src/providers/transport';
import type {ProviderRequest, TransportOptions} from '../src/providers/transport';
const network = vi.hoisted(() => ({request: vi.fn()}));
vi.mock('obsidian', async () => {
    const original = await vi.importActual<typeof import('obsidian')>('obsidian');
    return {...original, requestUrl: network.request, Platform: {...original.Platform, isDesktop: true}};
});
export const hash = async (text: string) => createHash('sha256').update(text).digest('hex');
export const response = (json: unknown, status = 200, headers = {}): RequestUrlResponse => ({json,status,headers,text:JSON.stringify(json),arrayBuffer:new ArrayBuffer(0)});
const input: ProviderRequest = {provider:'tmdb',identity:'search:test',url:'https://api.themoviedb.org/3/search/movie?api_key=private-secret',secrets:['private-secret']};
const setup = (options: Partial<TransportOptions> = {}, Transport = ProviderTransport) => new Transport({request:vi.fn(async () => response({results:[]})),cache:new MemoryProviderCache(),cacheMinutes:()=>1,hash,...options});
describe('provider transport boundaries', () => {
    it('bridges the default broken desktop route and still sanitizes returned and cached payloads', async () => {
        const entries: unknown[] = [], fetch = vi.fn(async () => ({status: 200, headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode(JSON.stringify({results: [{title: 'Heat', echo: 'private-secret', api_key: 'private-secret'}]})).buffer}));
        network.request.mockRejectedValue(new Error('net::ERR_FAILED'));
        vi.stubGlobal('activeWindow', {fetch});
        try {
            const transport = setup({request: undefined, cache: {get: async () => null, set: async entry => {entries.push(entry);}, clear: async () => {}}});
            expect(await transport.request(input)).toEqual({results: [{title: 'Heat', echo: '[redacted]'}]});
            expect(fetch).toHaveBeenCalledOnce(); expect(network.request).toHaveBeenCalledOnce();
            expect(JSON.stringify(entries)).not.toContain('private-secret'); expect(JSON.stringify(entries)).not.toContain('api_key');
        } finally {vi.unstubAllGlobals(); delete (window as Window & {__libraryNetworkStopped?: boolean}).__libraryNetworkStopped;}
    });
    it('shares one in-flight request and returns independent response copies', async () => {
        let release!: () => void; const gate = new Promise<void>(resolve => {release = resolve;});
        const request = vi.fn(async () => {await gate; return response({results:[{title:'Before'}]});}); const transport = setup({request});
        const first = transport.request(input), second = transport.request(input); await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1)); release();
        const a = await first as {results:Array<{title:string}>}, b = await second as typeof a; a.results[0].title = 'Changed'; expect(b.results[0].title).toBe('Before'); expect(request).toHaveBeenCalledTimes(1);
        expect(await transport.request(input)).toEqual(b); expect(request).toHaveBeenCalledTimes(1);
    });
    it('expires TTL, uses current settings for newly fetched entries, and isolates rotated secrets', async () => {
        let now = 0, minutes = 1; const request = vi.fn(async () => response({version:request.mock.calls.length})); const transport = setup({request,now:()=>now,cacheMinutes:()=>minutes});
        await transport.request(input); now = 59999; await transport.request(input); expect(request).toHaveBeenCalledTimes(1);
        now = 60000; minutes = 2; await transport.request(input); now = 179999; await transport.request(input); expect(request).toHaveBeenCalledTimes(2);
        await transport.request({...input,url:input.url.replace('private-secret','new-secret'),secrets:['new-secret']}); expect(request).toHaveBeenCalledTimes(3);
        now = 180000; await transport.request(input); expect(request).toHaveBeenCalledTimes(4);
    });
    it('persists only opaque partition keys and sanitized payloads, including credential URLs', async () => {
        const entries: unknown[] = []; const cache = {get:async()=>null,set:async(value:unknown)=>{entries.push(value);},clear:async()=>undefined};
        const transport = setup({cache,request:async()=>response({key:'/works/OL1W',api_key:'private-secret',access_token:'private-secret',link:'https://name:pass@example.org/a?key=private-secret&api_key=other-secret&good=yes',echo:'private-secret',nested:{client_secret:'other-secret'}})});
        const value = await transport.request(input); const persisted = JSON.stringify(entries);
        expect(persisted).not.toContain('private-secret'); expect(persisted).not.toContain('other-secret'); expect(persisted).not.toContain('name:pass'); expect(persisted).not.toContain('api_key'); expect(persisted).not.toContain('https://api.themoviedb');
        expect(value).toEqual({key:'/works/OL1W',link:'https://example.org/a?good=yes',echo:'[redacted]',nested:{}});
    });
    it('bounds Retry-After delays and attempts; does not retry other HTTP or unknown network errors', async () => {
        const delays: number[] = []; const request = vi.fn().mockResolvedValueOnce(response({},429,{'Retry-After':'99'})).mockResolvedValueOnce(response({},429,{'retry-after':'0.1'})).mockResolvedValueOnce(response({ok:true}));
        expect(await setup({request,sleep:async(ms)=>{delays.push(ms);}}).request(input)).toEqual({ok:true}); expect(delays).toEqual([5000,100]); expect(request).toHaveBeenCalledTimes(3);
        const limited = vi.fn(async()=>response({},429)); await expect(setup({request:limited,sleep:async()=>undefined}).request(input)).rejects.toMatchObject({code:'rate-limit',status:429}); expect(limited).toHaveBeenCalledTimes(3);
        const denied = vi.fn(async()=>response({},401)); await expect(setup({request:denied}).request(input)).rejects.toMatchObject({code:'http',status:401}); expect(denied).toHaveBeenCalledTimes(1);
        const network = vi.fn(async()=>{throw new Error('private-secret https://api.themoviedb.org?api_key=private-secret');}); await expect(setup({request:network}).request(input)).rejects.toThrow('Library: tmdb network'); expect(network).toHaveBeenCalledTimes(1);
    });
    it('parses Retry-After HTTP dates and supplies bounded backoff for invalid values', () => {
        const now = Date.parse('2026-10-10T12:00:00Z'); expect(retryDelay({'Retry-After':'Sat, 10 Oct 2026 12:00:03 GMT'},0,now,5000)).toBe(3000);
        expect(retryDelay({'Retry-After':'invalid'},2,now,5000)).toBe(2000); expect(retryDelay({'Retry-After':'-1'},0,now,5000)).toBe(500);
    });
    it('recovers from cache failures but refuses unknown hosts, mutation routes and credential-bearing errors', async () => {
        const request = vi.fn(async()=>response({ok:true})); const transport = setup({request,cache:{get:async()=>{throw new Error('quota');},set:async()=>{throw new Error('quota');},clear:async()=>undefined}});
        expect(await transport.request(input)).toEqual({ok:true});
        await expect(transport.request({...input,url:'https://evil.example/a'})).rejects.toMatchObject({code:'input'});
        await expect(transport.request({...input,method:'POST'})).rejects.toMatchObject({code:'input'}); expect(request).toHaveBeenCalledTimes(1);
    });
    it('rejects disposed pending work without caching its late result and rejects new calls', async () => {
        let release!: (response: RequestUrlResponse) => void; const set = vi.fn(async()=>undefined), request = vi.fn(()=>new Promise<RequestUrlResponse>(resolve=>{release=resolve;}));
        const transport = setup({request,cache:{get:async()=>null,set,clear:async()=>undefined}}); const pending = transport.request(input); await vi.waitFor(()=>expect(request).toHaveBeenCalledOnce()); transport.dispose(); release(response({ok:true}));
        await expect(pending).rejects.toMatchObject({code:'disposed'}); await expect(transport.request(input)).rejects.toMatchObject({code:'disposed'}); expect(set).not.toHaveBeenCalled();
    });
    it('has a bounded network timeout and clears timers after success', async () => {
        vi.useFakeTimers(); try {const transport = setup({timeoutMs:100,request:()=>new Promise(()=>undefined)}); const promise = transport.request(input); const assertion = expect(promise).rejects.toMatchObject({code:'network'}); await vi.advanceTimersByTimeAsync(100); await assertion; expect(vi.getTimerCount()).toBe(0);} finally {vi.useRealTimers();}
    });
    it('redacts nested values without discarding public Open Library keys', () => {expect(sanitizePayload({key:'/works/OL3W',nested:[{authorization:'bad',text:'a secret'}]},['secret'])).toEqual({key:'/works/OL3W',nested:[{text:'a [redacted]'}]});});
});

describe('Google-only browser route without ambient credentials', () => {
    const google: ProviderRequest = {
        provider:'googleBooks', identity:'volumes', url:'https://www.googleapis.com/books/v1/volumes/A-1',
        headers:{'X-Goog-Api-Key':'private-google-fixture'}, secrets:['private-google-fixture'], cache:false,
    };
    function reply(options?: {url?: string; redirected?: boolean; status?: number; headers?: Record<string,string>}) {
        const value = new Response(JSON.stringify({title:'A Book', echo:'private-google-fixture'}),
            {status:options?.status ?? 200, headers:options?.headers});
        Object.defineProperties(value, {url:{value:options?.url ?? google.url}, redirected:{value:options?.redirected ?? false}});
        return {value, body:vi.spyOn(value,'arrayBuffer')};
    }
    beforeEach(() => network.request.mockReset());
    afterEach(() => {vi.unstubAllGlobals();vi.useRealTimers();network.request.mockReset();});

    it('dispatches the key only to the verified GET with redirect rejection and no ambient credentials or HTTP cache', async () => {
        const {value, body} = reply();
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(value);
        vi.stubGlobal('activeWindow',{fetch});
        const cache = new MemoryProviderCache(), get = vi.spyOn(cache,'get'), set = vi.spyOn(cache,'set');
        const result = await setup({request:undefined,cache}).request(google);
        expect(result).toEqual({title:'A Book',echo:'[redacted]'});
        expect(fetch).toHaveBeenCalledExactlyOnceWith(google.url, {
            method:'GET',headers:google.headers,redirect:'error',credentials:'omit',
            referrerPolicy:'no-referrer',cache:'no-store',signal:expect.any(AbortSignal),
        });
        expect(body).toHaveBeenCalledOnce();expect(network.request).not.toHaveBeenCalled();
        expect(get).not.toHaveBeenCalled();expect(set).not.toHaveBeenCalled();
    });

    it('does not follow even an otherwise valid foreign redirect or retry with the native requestUrl bridge', async () => {
        const physical: string[] = [];
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (target, init) => {
            physical.push(String(target));
            // The browser would follow an unsafe redirect with a custom header if allowed.
            if (init?.redirect !== 'error') {
                physical.push('https://untrusted.example/books');
                return reply({url:physical[1],redirected:true}).value;
            }
            throw new TypeError('redirect refused (private-google-fixture)');
        });
        vi.stubGlobal('activeWindow',{fetch});
        const failure = await setup({request:undefined}).request(google).catch(error=>error);
        expect(failure).toMatchObject({provider:'googleBooks',code:'network'});
        expect(String(failure)).not.toContain('private-google-fixture');
        expect(physical).toEqual([google.url]);
        expect(fetch).toHaveBeenCalledOnce();expect(network.request).not.toHaveBeenCalled();
    });

    it.each([
        {redirected:true},
        {url:'https://untrusted.example/books/v1/volumes/A-1'},
        {url:'https://www.googleapis.com/books/v1/volumes/B-2'},
        {url:''},
        {status:302},
    ])('rejects unverified response metadata before reading its body (%j)',async changed=>{
        const {value,body}=reply(changed), fetch=vi.fn<typeof globalThis.fetch>().mockResolvedValue(value);
        vi.stubGlobal('activeWindow',{fetch});
        await expect(setup({request:undefined}).request(google)).rejects.toMatchObject({provider:'googleBooks',code:'payload'});
        expect(body).not.toHaveBeenCalled();expect(fetch).toHaveBeenCalledOnce();expect(network.request).not.toHaveBeenCalled();
    });

    it('treats a native browser CORS refusal as a redacted network error without using requestUrl',async()=>{
        const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError('CORS private-google-fixture'));
        vi.stubGlobal('activeWindow',{fetch});
        const failure=await setup({request:undefined}).request(google).catch(error=>error);
        expect(failure).toMatchObject({provider:'googleBooks',code:'network'});
        expect(String(failure)).not.toContain('private-google-fixture');
        expect(fetch).toHaveBeenCalledOnce();expect(network.request).not.toHaveBeenCalled();
    });

    it('retains typed Google HTTP quota handling on an exact response',async()=>{
        const {value}=reply({status:429,headers:{'Retry-After':'120'}});
        const fetch=vi.fn<typeof globalThis.fetch>().mockResolvedValue(value);
        vi.stubGlobal('activeWindow',{fetch});
        const transport=setup({request:undefined,now:()=>10000});
        await expect(transport.request(google)).rejects.toMatchObject({provider:'googleBooks',code:'rate-limit',status:429,retryAfterMs:120000});
        await expect(transport.request({...google,identity:'other'})).rejects.toMatchObject({code:'rate-limit',retryAfterMs:120000});
        expect(fetch).toHaveBeenCalledOnce();expect(network.request).not.toHaveBeenCalled();
    });

    it.each(['timeout','dispose'] as const)('aborts actual Google I/O on %s without a secondary network route',async trigger=>{
        vi.useFakeTimers();
        let signal: AbortSignal | null | undefined;
        const fetch=vi.fn<typeof globalThis.fetch>().mockImplementation((_target,init)=>{
            signal=init?.signal;
            return new Promise<Response>((_resolve,reject)=>signal?.addEventListener('abort',()=>reject(new DOMException('private-google-fixture','AbortError')),{once:true}));
        });
        vi.stubGlobal('activeWindow',{fetch});
        const transport=setup({request:undefined,timeoutMs:100});
        const result=transport.request(google).catch(error=>error);
        await vi.advanceTimersByTimeAsync(0);
        expect(signal?.aborted).toBe(false);
        if(trigger==='dispose') transport.dispose();
        else await vi.advanceTimersByTimeAsync(100);
        expect(await result).toMatchObject({provider:'googleBooks',code:trigger==='dispose'?'disposed':'network'});
        expect(signal?.aborted).toBe(true);
        expect(fetch).toHaveBeenCalledOnce();expect(network.request).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('validates the initial endpoint before dispatch on the browser route',async()=>{
        const fetch=vi.fn<typeof globalThis.fetch>();
        vi.stubGlobal('activeWindow',{fetch});
        const transport=setup({request:undefined});
        for(const url of [google.url.replace('https:','http:'),google.url.replace('googleapis.com','googleapis.com.evil.test'),
            google.url+'?key=private-google-fixture',google.url+'/annotations',google.url.replace('www.','user@www.')]) {
            await expect(transport.request({...google,url})).rejects.toMatchObject({code:'input'});
        }
        expect(fetch).not.toHaveBeenCalled();expect(network.request).not.toHaveBeenCalled();
    });

    it('leaves the other providers on the existing route and allows explicit test transport injection',async()=>{
        const fetch=vi.fn<typeof globalThis.fetch>();
        vi.stubGlobal('activeWindow',{fetch});
        const request=vi.fn(async()=>response({fixture:true}));
        expect(await setup({request}).request(google)).toEqual({fixture:true});
        expect(request).toHaveBeenCalledOnce();
        network.request.mockResolvedValueOnce(response({other:true}));
        expect(await setup({request:undefined}).request(input)).toEqual({other:true});
        expect(network.request).toHaveBeenCalledOnce();expect(fetch).not.toHaveBeenCalled();
    });
});

describe('public metadata transport ownership', () => {
    it('does not admit Reader reads, snapshots or writes', async () => {
        const request = vi.fn(async () => response({id: 'fixture'})), transport = setup({request});
        const list = {provider: 'readwise', identity: 'list', url: 'https://readwise.io/api/v3/list/'} as const;
        const write = {...list, identity: 'move:fixture', url: 'https://readwise.io/api/v3/update/fixture/', method: 'PATCH', cache: false} as const;
        await expect(transport.request(list)).rejects.toMatchObject({code: 'input'});
        await expect(transport.attempt(list)).rejects.toMatchObject({code: 'input'});
        await expect(transport.request(write)).rejects.toMatchObject({code: 'input'});
        expect(request).not.toHaveBeenCalled();
    });
});

describe('metadata dispatch pacing', () => {
    const book = (identity: string): ProviderRequest => ({provider:'openLibrary', identity, url:'https://openlibrary.org/search.json?q=' + identity});
    const game = (identity: string): ProviderRequest => ({provider:'igdb', identity, url:'https://api.igdb.com/v4/' + (identity === '1' ? 'external_games' : 'games'), method:'POST', body:identity});

    it('refuses legacy and spoofed book origins before cache or network access', async () => {
        const request = vi.fn(), get = vi.fn(), transport = setup({request, cache: {get, set: vi.fn(), clear: vi.fn()}});
        for (const url of ['https://www.googleapis.com/books/v1/volumes', 'https://openlibrary.org.invalid/', 'https://user@openlibrary.org/']) {
            await expect(transport.request({...book('a'), url})).rejects.toMatchObject({code: 'input'});
            await expect(transport.attempt({...book('a'), url})).rejects.toMatchObject({code: 'input'});
        }
        expect(get).not.toHaveBeenCalled();
        expect(request).not.toHaveBeenCalled();
    });

    it.each(['success','dispose','timeout'])('paces the desktop book fallback and respects %s', async outcome => {
        vi.useFakeTimers();
        const starts: number[] = [];
        const fetch = vi.fn(async () => {
            starts.push(performance.now());
            return {status:200,headers:new Headers(),arrayBuffer:async()=>new TextEncoder().encode('{}').buffer};
        });
        network.request.mockImplementationOnce(async () => {
            starts.push(performance.now());
            throw new Error('net::ERR_FAILED');
        });
        vi.stubGlobal('activeWindow', {fetch});
        try {
            const transport = setup({request:undefined,timeoutMs:outcome === 'timeout' ? 100 : 2000});
            const result = Promise.allSettled([transport.request(book('fallback'))]);
            await vi.advanceTimersByTimeAsync(500);
            expect(fetch).not.toHaveBeenCalled();
            if (outcome === 'dispose') transport.dispose();
            await vi.advanceTimersByTimeAsync(600);
            if (outcome === 'success') {
                expect((await result)[0]).toMatchObject({status:'fulfilled',value:{}});
                expect(starts).toEqual([0,1000]);
            } else {
                expect((await result)[0]).toMatchObject({status:'rejected',reason:{code:outcome === 'dispose' ? 'disposed' : 'network'}});
                expect(fetch).not.toHaveBeenCalled();
            }
        } finally {
            vi.useRealTimers();
            vi.unstubAllGlobals();
            delete (window as Window & {__libraryNetworkStopped?: boolean}).__libraryNetworkStopped;
        }
    });

    it('paces four list lanes and coalesced retries, while cached reads bypass the queue', async () => {
        let now = 0;
        const starts: number[] = [];
        const transport = setup({now: () => now, sleep: async ms => {now += ms;}, request: async () => {
            starts.push(now);
            return starts.length === 1 ? response({}, 429, {'Retry-After': '0'}) : response({ok:true});
        }});
        await Promise.all(['a','a','b','c','d'].map(id => transport.request(book(id))));
        expect(starts).toEqual([0,1000,2000,3000,4000]);
        await transport.request(book('a'));
        expect(now).toBe(4000);
        expect(starts).toHaveLength(5);
    });

    it('shares IGDB data capacity across endpoints, excluding OAuth and unrelated requests', async () => {
        let now = 0;
        const starts: number[] = [];
        const transport = setup({now: () => now, sleep: async ms => {now += ms;}, request: async () => {starts.push(now); return response({});}});
        await transport.request(game('0'));
        await transport.request({provider:'igdb',identity:'oauth',url:'https://id.twitch.tv/oauth2/token',method:'POST',cache:false,tokenResponse:true});
        await transport.request(book('one'));
        await transport.request(input);
        await transport.request(game('1'));
        await transport.request(game('2'));
        expect(starts).toEqual([0,0,0,0,250,500]);
    });

    it('counts unresolved IGDB requests even after timeout and recovers after physical completion', async () => {
        vi.useFakeTimers();
        try {
            const pending: Array<(value: RequestUrlResponse) => void> = [];
            const transport = setup({timeoutMs:100,request: () => new Promise(resolve => pending.push(resolve))});
            const results = Promise.allSettled(Array.from({length:9}, (_, index) => transport.request(game(String(index)))));
            await vi.advanceTimersByTimeAsync(2100);
            expect(pending).toHaveLength(8);
            expect((await results)[8]).toMatchObject({status:'rejected',reason:{code:'rate-limit'}});
            pending.forEach(done => done(response({})));
            const recovered = transport.request(game('9'));
            await vi.advanceTimersByTimeAsync(0);
            expect(pending).toHaveLength(9);
            pending[8](response({ok:true}));
            await expect(recovered).resolves.toEqual({ok:true});
        } finally {vi.useRealTimers();}
    });

    it('drops stale work after suspension and refuses queued starts after disposal', async () => {
        let now = 0;
        const request = vi.fn(async () => response({}));
        const transport = setup({request, now: () => now, sleep: async () => {now += 6000;}});
        await transport.request(book('a'));
        await expect(transport.request(book('b'))).rejects.toMatchObject({code:'rate-limit'});
        const closing = setup({request, now: () => now, sleep: async () => {closing.dispose();}});
        await closing.request(book('c'));
        await expect(closing.request(book('d'))).rejects.toMatchObject({code:'disposed'});
        expect(request).toHaveBeenCalledTimes(2);
    });
});

it('rejects a retired OMDb request before cache or transport', async () => {
    const request = vi.fn(), get = vi.fn(), transport = setup({request, cache: {get, set: vi.fn(), clear: vi.fn()}});
    const retired = {provider: 'omdb', url: 'https://www.omdbapi.com/', identity: 'old'} as unknown as ProviderRequest;
    await expect(transport.request(retired)).rejects.toMatchObject({code: 'input'});
    await expect(transport.attempt(retired)).rejects.toMatchObject({code: 'input'});
    expect(get).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
});
