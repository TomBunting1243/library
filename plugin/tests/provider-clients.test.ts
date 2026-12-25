import {describe,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import type {RequestUrlParam,RequestUrlResponse} from 'obsidian';
import {createProviders,MemoryProviderCache} from '../src/providers';
const hash = async(text:string)=>createHash('sha256').update(text).digest('hex');
const response = (json:unknown):RequestUrlResponse=>({json,status:200,headers:{},text:JSON.stringify(json),arrayBuffer:new ArrayBuffer(0)});
function fixture(handler:(request:RequestUrlParam)=>unknown|Promise<unknown>) {
    const now = 0; const cache = new MemoryProviderCache(); const request = vi.fn(async(param:RequestUrlParam)=>response(await handler(param)));
    const settings = () => ({cacheMinutes:{metadata:2}}), options = {request,cache,hash,now:()=>now};
    const clients = createProviders({get:()=>{throw new Error('Unexpected credential lookup');}},settings,options);
    return {clients,request};
}
describe('typed provider clients',()=>{
    it('exposes only supported catalogs without touching the retired provider',()=>{
        const f=fixture(()=>({}));
        expect(f.clients).not.toHaveProperty('omdb');expect(f.request).not.toHaveBeenCalled();
    });
    it('coalesces same-work document and details reads, reuses the cache, and keeps edition identity distinct',async()=>{
        const f=fixture(r=>({key:new URL(r.url).pathname.replace('.json',''),title:'Fixture'}));
        const work='/works/OL1W', edition='/books/OL1M';
        const [a,b]=await Promise.all([f.clients.openLibrary.details(work),f.clients.openLibrary.document(work)]);
        expect(a).toEqual(b);expect(a).not.toBe(b);
        expect((await f.clients.openLibrary.document(work)).key).toBe(work);
        expect(f.request).toHaveBeenCalledOnce();
        expect((await f.clients.openLibrary.document(edition)).key).toBe(edition);
        expect(f.request).toHaveBeenCalledTimes(2);
    });
    it('returns work and edition metadata without a credential or a second book provider',async()=>{
        const doc={key:'/works/OL1W',title:'Book',author_name:['Writer'],cover_edition_key:'OL2M',number_of_pages_median:205};
        const edition={key:'/books/OL2M',title:'Book',authors:[{name:'Writer'}],identifiers:{isbn_13:['9781234567890']}};
        const f=fixture(r=>{
            const u=new URL(r.url);
            expect(u.origin).toBe('https://openlibrary.org');
            expect(u.searchParams.has('key')).toBe(false);
            if(u.pathname==='/search.json'){
                expect(u.searchParams.get('limit')).toBe('40');
                expect(u.searchParams.get('fields')?.split(',')).toContain('cover_edition_key');
                return {numFound:1,start:0,docs:[doc]};
            }
            if(u.pathname.endsWith('/OL1W.json'))return {key:'/works/OL1W',title:'Book',description:{value:'Text'}};
            return {'ISBN:9781234567890':edition};
        });
        expect(f.clients).not.toHaveProperty('googleBooks');
        expect((await f.clients.openLibrary.search('Book',{limit:40})).docs).toEqual([doc]);
        expect((await f.clients.openLibrary.details('/works/OL1W')).description).toEqual({value:'Text'});
        expect(await f.clients.openLibrary.isbn('978-1234567890')).toEqual(edition);
        await expect(f.clients.openLibrary.details('/works/../secret')).rejects.toMatchObject({code:'input'});
    });
    it('normalizes ISBNs, distinguishes misses from invalid edition responses and rejects malformed searches',async()=>{
        const missing=fixture(()=>({}));
        expect(await missing.clients.openLibrary.isbn('0 8044-2957-x')).toBeNull();
        expect(await missing.clients.openLibrary.isbn('080442957X')).toBeNull();
        expect(missing.request).toHaveBeenCalledTimes(1);
        expect(new URL(missing.request.mock.calls[0][0].url).searchParams.get('bibkeys')).toBe('ISBN:080442957X');
        await expect(missing.clients.openLibrary.isbn('080442957X&key=x')).rejects.toMatchObject({code:'input'});
        const bad=fixture(()=>({'ISBN:080442957X':{key:'/works/OL1W',title:'Book'}}));
        await expect(bad.clients.openLibrary.isbn('080442957X')).rejects.toMatchObject({code:'payload'});
        const search=fixture(()=>({numFound:1,start:0,docs:[{key:'/works/OL1W'}]}));
        await expect(search.clients.openLibrary.search('Book')).rejects.toMatchObject({code:'payload'});
    });
    it('restricts Open Library document lookup to works and editions and validates returned identity',async()=>{
        const edition={key:'/books/OL34M',title:'Book',works:[{key:'/works/OL12W'}],publishers:['Publisher'],isbn_10:['080442957X'],number_of_pages:222};
        const f=fixture(r=>new URL(r.url).pathname==='/books/OL34M.json'?edition:{key:'/works/OL12W',title:'Book'});
        expect(await f.clients.openLibrary.document('/works/OL12W')).toEqual({key:'/works/OL12W',title:'Book'});
        expect(await f.clients.openLibrary.document('/books/OL34M')).toEqual(edition);
        for(const key of ['https://evil.example','/works/../secret','/books/OL34W','/authors/OL12A','/works/OL12W?key=secret']) await expect(f.clients.openLibrary.document(key)).rejects.toMatchObject({code:'input'});
        expect(f.request).toHaveBeenCalledTimes(2);
        const bad=fixture(()=>({key:'/works/OL99W',title:'Different'})); await expect(bad.clients.openLibrary.document('/works/OL12W')).rejects.toMatchObject({code:'payload'});
    });
});
