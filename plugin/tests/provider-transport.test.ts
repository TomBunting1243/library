import {describe, expect, it, vi} from 'vitest';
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

    it.each([['60', 60000], ['Wed, 23 Dec 2026 00:02:01 GMT', 120000], ['999999999999999999999999', Number.MAX_SAFE_INTEGER]] as const)(
        'honors a full server deadline (%s) across uncached identities without sleeping the UI or blocking cache and other providers', async (header, duration) => {
        let now = Date.parse('2026-12-23T00:00:00Z');
        const starts: string[] = [], sleep = vi.fn(async (ms: number) => {now += ms;});
        const transport = setup({now: () => now, sleep, request: async req => {
            starts.push(req.url);
            return req.url.endsWith('limited') ? response({},429,{'rEtRy-AfTeR': header}) : response({found:true});
        }});
        await transport.request(book('cached'));
        now += 1000;
        await expect(transport.request(book('limited'))).rejects.toMatchObject({provider:'openLibrary',code:'rate-limit',status:429});
        await expect(transport.attempt(book('another'))).resolves.toMatchObject({kind:'rate-limit'});
        expect(await transport.request(book('cached'))).toEqual({found:true});
        expect(await transport.request(input)).toEqual({found:true});
        expect(starts).toHaveLength(3);
        expect(sleep).not.toHaveBeenCalled();
        if (duration < Number.MAX_SAFE_INTEGER) {
            now += duration - 1;
            await expect(transport.request(book('early'))).rejects.toMatchObject({code:'rate-limit',status:429,retryAfterMs:1});
            now++;
            expect(await transport.request(book('ready'))).toEqual({found:true});
            expect(starts).toHaveLength(4);
        }
    });
    it('rechecks pending reads and the bridge fallback when an already-sent request reports 429', async () => {
        vi.useFakeTimers();
        const fetch = vi.fn();
        vi.stubGlobal('activeWindow', {fetch});
        try {
            let finish!: (r: RequestUrlResponse) => void;
            network.request.mockReset().mockImplementationOnce(() => new Promise<RequestUrlResponse>(resolve => {finish=resolve;}))
                .mockRejectedValueOnce(new Error('net::ERR_FAILED'));
            const transport = setup({request:undefined});
            const first = Promise.allSettled([transport.request(book('first'))]);
            await vi.advanceTimersByTimeAsync(0);
            const rest = Promise.allSettled([transport.request(book('bridge')),transport.request(book('queued'))]);
            await vi.advanceTimersByTimeAsync(1000);
            expect(network.request).toHaveBeenCalledTimes(2);
            finish(response({},429,{'Retry-After':'120'}));
            await vi.advanceTimersByTimeAsync(4000);
            for (const actual of [...await first,...await rest])
                expect(actual).toMatchObject({status:'rejected',reason:{code:'rate-limit',status:429}});
            expect(network.request).toHaveBeenCalledTimes(2);
            expect(fetch).not.toHaveBeenCalled();
        } finally {vi.useRealTimers();vi.unstubAllGlobals();delete (window as Window & {__libraryNetworkStopped?:boolean}).__libraryNetworkStopped;}
    });
    it('retains the longest overlapping deadline, even if later observations specify a shorter one', async () => {
        vi.useFakeTimers();
        try {
            const pending: Array<(v: RequestUrlResponse)=>void> = [];
            const transport = setup({maxRetries:0,request: () => new Promise(resolve=>pending.push(resolve))});
            const work = Promise.allSettled([transport.request(book('a')),transport.request(book('b'))]);
            await vi.advanceTimersByTimeAsync(1000);
            expect(pending).toHaveLength(2);
            pending[0](response({},429,{'Retry-After':'120'})); await vi.advanceTimersByTimeAsync(100);
            pending[1](response({},429,{'Retry-After':'6'})); await work;
            expect(await transport.attempt(book('other'))).toEqual({kind:'rate-limit',retryAfterMs:119900});
        } finally {vi.useRealTimers();}
    });
    it('still respects a late response after the caller times out', async () => {
        vi.useFakeTimers();
        try {
            let finish!: (v: RequestUrlResponse)=>void;
            const request = vi.fn(() => new Promise<RequestUrlResponse>(resolve=>{finish=resolve;}));
            const transport = setup({timeoutMs:100,request});
            const work = Promise.allSettled([transport.request(book('late'))]);
            await vi.advanceTimersByTimeAsync(101);
            expect((await work)[0]).toMatchObject({status:'rejected',reason:{code:'network'}});
            finish(response({},429,{'Retry-After':'100'})); await vi.advanceTimersByTimeAsync(0);
            await expect(transport.request(book('other'))).rejects.toMatchObject({code:'rate-limit',status:429,retryAfterMs:100000});
            expect(request).toHaveBeenCalledOnce();
        } finally {vi.useRealTimers();}
    });
    it('refuses excess local queue entries as busy, without inventing an upstream HTTP status', async () => {
        vi.useFakeTimers();
        try {
            const request=vi.fn(async () => response({ok:true}));
            const transport=setup({request});
            const work=Promise.allSettled(Array.from({length:10},(_,i)=>transport.request(book(String(i)))));
            await vi.advanceTimersByTimeAsync(6000);
            const rows=await work;
            expect(rows.some(row=>row.status==='rejected')).toBe(true);
            expect(rows.some(row=>row.status==='fulfilled')).toBe(true);
            for (const row of rows.filter(row=>row.status==='rejected'))
                expect(row.reason).toMatchObject({code:'busy',status:undefined});
            expect(request.mock.calls.length).toBe(rows.filter(row=>row.status==='fulfilled').length);
        } finally {vi.useRealTimers();}
    });
    it('backs off for malformed headers and does not retry on an early timer wake', async () => {
        let now = 0;
        const sleep = vi.fn(async (ms: number) => {now += ms - 1;});
        const request = vi.fn(async () => response({},429,{'Retry-After':'???'}));
        const transport = setup({now:()=>now,sleep,request});
        await expect(transport.request(book('test'))).rejects.toMatchObject({code:'rate-limit',status:429,retryAfterMs:1});
        expect(sleep.mock.calls).toEqual([[500]]);expect(request).toHaveBeenCalledOnce();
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
        await expect(transport.request(book('b'))).rejects.toMatchObject({code:'busy',status:undefined});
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
