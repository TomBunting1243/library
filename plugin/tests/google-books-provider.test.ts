import {createHash} from 'node:crypto';
import type {RequestUrlParam, RequestUrlResponse} from 'obsidian';
import {describe, expect, it, vi} from 'vitest';
import {createProviders, googleDiscoveryMayFallback, MemoryProviderCache, ProviderError, ProviderTransport} from '../src/providers';

const hash = async (text: string) => createHash('sha256').update(text).digest('hex');
const response = (json: unknown, status = 200, headers: Record<string, string> = {}): RequestUrlResponse =>
    ({status, json, headers, text: '', arrayBuffer: new ArrayBuffer(0)});
const book = (id = 'Vol-123', title = 'A Book') => ({id, volumeInfo: {title}});
function fixture(answer: (param: RequestUrlParam) => RequestUrlResponse | Promise<RequestUrlResponse>) {
    let now = 10000, key: string | null = 'fixture-test-key';
    const get = vi.fn(() => key), request = vi.fn(async (param: RequestUrlParam) => answer(param));
    const cache = new MemoryProviderCache(), readCache = vi.spyOn(cache, 'get'), writeCache = vi.spyOn(cache, 'set');
    const sleep = vi.fn(async () => undefined);
    const providers = createProviders({get}, () => ({cacheMinutes: {metadata: 1}}), {request, cache, hash, now: () => now, sleep});
    return {providers, client: providers.googleBooks, get, request, sleep, readCache, writeCache,
        advance: (ms: number) => {now += ms;}, setKey: (value: string | null) => {key = value;}};
}
describe('Google Books public catalogue with a linked credential', () => {
    it('requests only public book volumes and preserves source, edition, rank and attribution while projecting metadata', async () => {
        const vol = {id: 'V_2', volumeInfo: {title: 'A & B', authors: ['Name'], publisher: 'House', publishedDate: '2025-05',
            description: 'text', pageCount: 300, categories: ['Fiction'], language: 'en', industryIdentifiers: [
                {type: 'ISBN_10', identifier: '080442957X'}, {type: 'ISBN_13', identifier: '9780804429573'}, {type: 'OTHER', identifier: 'Record'}],
            imageLinks: {thumbnail: 'http://books.google.com/books/content?id=V_2&img=1&zoom=1&sig=ignore',
                smallThumbnail: 'https://books.google.com/books/content?id=another&img=1'},
            infoLink: 'https://untrusted.example/'}, userInfo: {private: true}};
        const f = fixture(() => response({totalItems: 300, items: [vol, book('V_1')]}));
        const query = 'C++ & edition?';
        expect(f.get).not.toHaveBeenCalled();
        expect(await f.client.configured()).toBe(true);
        const rows = await f.client.search(query, {limit: 2});
        expect(rows.map(v => v.id)).toEqual(['V_2','V_1']);
        expect(rows[0]).toEqual({source:'googleBooks', id:'V_2', sourceUrl:'https://books.google.com/books?id=V_2', volumeInfo:{
            title:'A & B', authors:['Name'], publisher:'House', publishedDate:'2025-05',description:'text', pageCount:300, categories:['Fiction'],
            language:'en', industryIdentifiers:vol.volumeInfo.industryIdentifiers.slice(0,2), imageLinks:{thumbnail:'https://books.google.com/books/content?id=V_2&img=1&zoom=1'}}});
        const p = f.request.mock.calls[0][0], u = new URL(p.url);
        expect([u.origin,u.pathname,p.method,u.searchParams.get('q'),u.searchParams.get('maxResults'),u.searchParams.get('printType')])
            .toEqual(['https://www.googleapis.com','/books/v1/volumes','GET',query,'2','books']);
        expect(p.headers).toEqual({'X-Goog-Api-Key':'fixture-test-key'});
        expect(p.url).not.toContain('fixture-test-key');
        expect(f.readCache).not.toHaveBeenCalled(); expect(f.writeCache).not.toHaveBeenCalled();
        expect(f.request).toHaveBeenCalledOnce();
    });
    it('uses exact volume GET without title lookup, validates identity and omits hostile links', async () => {
        const row = {id: 'Vol-123', volumeInfo: {title: 'T', imageLinks: {thumbnail:'https://evil.example/art',smallThumbnail:'https://books.google.com/books/content?id=Vol-123&id=Other&img=1'}}};
        const f = fixture(() => response(row));
        const hit = await f.client.volume('Vol-123');
        expect(hit.volumeInfo.imageLinks).toBeUndefined();
        expect(new URL(f.request.mock.calls[0][0].url).pathname).toBe('/books/v1/volumes/Vol-123');
        await expect(f.client.volume('Other')).rejects.toMatchObject({provider:'googleBooks',code:'payload'});
        for (const id of ['', '../escape', '/works/OL1W', 'https://books.google.com/books?id=foo', 'foo?key=oops', ' foo ', 'a'.repeat(129)])
            await expect(f.client.volume(id)).rejects.toMatchObject({code:'input'});
        expect(f.request).toHaveBeenCalledTimes(2);
    });
    it.each([{}, {items:[]}, {totalItems:1}, {totalItems:1,items:[]}, {totalItems:0, items:[book()]},
        {totalItems:1,items:[{id:'x', volumeInfo:{}}]}, {totalItems:1,items:[book('bad/id')]}, {totalItems:2,items:[book(),book()]}])
    ('malformed result is a failure, not an empty catalogue or eligible fallback', async payload => {
        const f = fixture(() => response(payload));
        const error: unknown = await f.client.search('title').catch(reason => reason);
        expect(error).toMatchObject({code:'payload'}); expect(googleDiscoveryMayFallback(error)).toBe(false);
    });
    it.each([{totalItems:0}, {totalItems:0,items:[]}])('represents an actual no-match as an empty list without a second provider', async payload => {
        const f = fixture(() => response(payload));
        expect(await f.client.search('no match')).toEqual([]); expect(f.request).toHaveBeenCalledOnce();
    });
    it('checks input and linked credentials before dispatch; disposed adapters never touch keys', async () => {
        const f = fixture(() => response(book()));
        for (const input of ['', '   ', 'x\ny', 'x'.repeat(501)]) await expect(f.client.search(input)).rejects.toMatchObject({code:'input'});
        for (const limit of [0,41,1.2]) await expect(f.client.search('x',{limit})).rejects.toMatchObject({code:'input'});
        expect(f.get).not.toHaveBeenCalled();
        f.setKey(null); await expect(f.client.volume('X')).rejects.toMatchObject({code:'credentials'});
        expect(await f.client.configured()).toBe(false);
        f.providers.dispose(); f.get.mockClear();
        await expect(f.client.configured()).rejects.toMatchObject({code:'disposed'});
        expect(f.get).not.toHaveBeenCalled(); expect(f.request).not.toHaveBeenCalled();
    });
    it('coalesces duplicate concurrent lookups only under the same key; redacts echoes; retains no cached copy', async () => {
        let release!: () => void;
        const barrier = new Promise<void>(resolve => {release = resolve;});
        const f = fixture(async p => {await barrier; return response(book('A', 'Echo: '+p.headers?.['X-Goog-Api-Key']));});
        const first = f.client.volume('A'), same = f.client.volume('A');
        f.setKey('fixture-other-key');
        const rotated = f.client.volume('A');
        await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(2)); release();
        const rows = await Promise.all([first,same,rotated]);
        expect(rows.map(row => row.volumeInfo.title)).toEqual(Array(3).fill('Echo: [redacted]'));
        expect(f.request.mock.calls.map(([p])=>p.headers?.['X-Goog-Api-Key'])).toEqual(['fixture-test-key','fixture-other-key']);
        expect(f.readCache).not.toHaveBeenCalled(); expect(f.writeCache).not.toHaveBeenCalled();
    });
    it('does not retry quota and honors the full provider-wide wait across all queries/keys', async () => {
        let reject = true;
        const f = fixture(() => reject ? response({},429,{'Retry-After':'120'}) : response({totalItems:0}));
        const error: unknown = await f.client.search('one').catch(reason => reason);
        expect(error).toMatchObject({code:'rate-limit',status:429,retryAfterMs:120000}); expect(googleDiscoveryMayFallback(error)).toBe(true);
        f.advance(119999); f.setKey('another-fixture'); reject = false;
        await expect(f.client.search('two')).rejects.toMatchObject({status:429,retryAfterMs:1});
        expect(f.request).toHaveBeenCalledOnce(); expect(f.sleep).not.toHaveBeenCalled();
        f.advance(1); expect(await f.client.search('two')).toEqual([]); expect(f.request).toHaveBeenCalledTimes(2);
    });
    it('honors HTTP-date Retry-After for a genuine 503 without relabeling it quota or retrying earlier', async () => {
        const f = fixture(() => response({},503,{'retry-after':new Date(10000 + 120000).toUTCString()}));
        await expect(f.client.volume('SomeVolume')).rejects.toMatchObject({code:'http',status:503,retryAfterMs:120000});
        f.advance(60000);
        const error: unknown = await f.client.search('new search').catch(e=>e);
        expect(error).toMatchObject({code:'http',status:503,retryAfterMs:60000});
        expect(googleDiscoveryMayFallback(error)).toBe(true);
        expect(f.request).toHaveBeenCalledOnce();
    });
    it.each([
        [403,['dailyLimitExceeded'],'rate-limit',true], [403,['quotaExceeded','keyInvalid'],'credentials',false],
        [403,['unknown'],'http',false], [403,[],'http',false], [401,[],'credentials',false],
        [400,['API_KEY_INVALID'],'credentials',false], [503,[],'http',true], [404,[],'http',false],
    ] as const)('classifies HTTP %d / %j without exposing provider error prose', async (status,reasons,code,fallback) => {
        const f = fixture(() => response({error:{message:'private error details',errors:reasons.map(reason=>({reason}))}},status));
        const error: unknown = await f.client.search('title').catch(e=>e);
        expect(error).toMatchObject({provider:'googleBooks',code,status});
        expect(String(error)).not.toMatch(/private|fixture/u);
        expect(googleDiscoveryMayFallback(error)).toBe(fallback);
        expect(f.request).toHaveBeenCalledOnce(); expect(f.sleep).not.toHaveBeenCalled();
    });
    it('distinguishes abort/foreign error from genuine network failure', async () => {
        const f = fixture(() => {throw Object.assign(new Error('private'),{name:'AbortError'});});
        const aborted: unknown = await f.client.search('title').catch(e=>e);
        expect(aborted).toMatchObject({code:'cancelled'}); expect(googleDiscoveryMayFallback(aborted)).toBe(false);
        const offline = fixture(() => {throw new Error('private');});
        const error: unknown = await offline.client.search('title').catch(e=>e);
        expect(error).toMatchObject({code:'network'}); expect(String(error)).not.toContain('private');
        expect(googleDiscoveryMayFallback(error)).toBe(true);
        expect(googleDiscoveryMayFallback(new ProviderError('openLibrary','rate-limit',429))).toBe(false);
        expect(googleDiscoveryMayFallback(new ProviderError('googleBooks','rate-limit'))).toBe(false);
    });
    it('transport rejects arbitrary Google endpoints, methods, alternate origins, private parameters and alternate API', async () => {
        const request = vi.fn(async () => response({}));
        const t = new ProviderTransport({request, cacheMinutes:()=>1, hash});
        const base = {provider:'googleBooks' as const,identity:'test',url:'https://www.googleapis.com/books/v1/volumes', cache:false};
        for (const url of [base.url+'/A/annotation', base.url+'?key=secret', base.url+'?myLibrary=true',
            base.url.replace('/volumes','/mylibrary/bookshelves'),base.url.replace('.com/','.com.example/'),base.url+'#x'])
            await expect(t.request({...base,url})).rejects.toMatchObject({code:'input'});
        for (const options of [{method:'POST' as const}, {body:'data'}, {cache:true}])
            await expect(t.request({...base,...options})).rejects.toMatchObject({code:'input'});
        await expect(t.attempt(base)).rejects.toMatchObject({code:'input'});
        expect(request).not.toHaveBeenCalled();
    });
});
