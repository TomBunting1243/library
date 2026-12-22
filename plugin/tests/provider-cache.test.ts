import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {IndexedDbProviderCache,MemoryProviderCache} from '../src/providers/cache';
/** A device-local IDB contract double: async requests and transaction completion,
 * retained object-store records across cache instances, and explicit expiry deletion. */
function device() {
    const records=new Map<string,unknown>(), modes:string[]=[]; let closed=0,opened=0;
    const db={objectStoreNames:{contains:()=>true},close:()=>{closed++;},onversionchange:null,transaction:(_name:string,mode:string)=>{
        modes.push(mode); let pending=0;
        const tx:{oncomplete?:()=>void,onabort?:()=>void,onerror?:()=>void,objectStore:()=>unknown,abort:()=>void}={objectStore:()=>store,abort:()=>tx.onabort?.()};
        const finish=()=>{pending--;queueMicrotask(()=>{if(pending===0)tx.oncomplete?.();});};
        const perform=(run:()=>unknown)=>{pending++;const request:{result?:unknown,onsuccess?:()=>void}={};queueMicrotask(()=>{request.result=run();request.onsuccess?.();finish();});return request;};
        const store={
            get:(key:string)=>perform(()=>structuredClone(records.get(key))),
            put:(entry:{key:string})=>perform(()=>{records.set(entry.key,structuredClone(entry));return entry.key;}),
            delete:(key:string)=>perform(()=>records.delete(key)),clear:()=>perform(()=>records.clear()),
            openCursor:()=>{
                pending++;
                const request:{result:unknown,onsuccess?:()=>void}={result:null};let last:string|undefined;
                const next=()=>queueMicrotask(()=>{
                    const key=[...records.keys()].sort().find(k=>last===undefined||k>last);
                    last=key;
                    request.result=key===undefined?null:{primaryKey:key,value:structuredClone(records.get(key)),delete:()=>store.delete(key),continue:next};
                    request.onsuccess?.();if(key===undefined)finish();
                });next();return request;
            }
        };return tx;
    }};
    const factory={open:()=>{opened++;const request:{result:typeof db,onsuccess?:()=>void,onupgradeneeded?:()=>void}={result:db};queueMicrotask(()=>request.onsuccess?.());return request;}} as unknown as IDBFactory;
    return {factory,records,modes,db,get closed(){return closed;},get opened(){return opened;}};
}
describe('device-local provider cache',()=>{
    beforeEach(()=>{vi.spyOn(Date,'now').mockReturnValue(0);});
    afterEach(()=>vi.restoreAllMocks());
    it('retains response records across instances, copies data and deletes expired entries',async()=>{
        const d=device(),first=new IndexedDbProviderCache(d.factory); const entry={key:'tmdb:opaque-digest',expiresAt:60000,value:{title:'Original'}}; await first.set(entry); entry.value.title='Mutated'; first.close(); await Promise.resolve();
        const second=new IndexedDbProviderCache(d.factory); expect(await second.get(entry.key,59999)).toEqual({title:'Original'}); expect(d.opened).toBe(2); expect(d.closed).toBe(1); expect(await second.get(entry.key,60000)).toBeNull(); expect(d.records.size).toBe(0); expect(d.modes).toContain('readwrite');
    });
    it('clears only its object store and closes version-changed database handles',async()=>{
        const d=device(),cache=new IndexedDbProviderCache(d.factory); await cache.set({key:'a',expiresAt:4,value:'A'}); await cache.set({key:'b',expiresAt:4,value:'B'}); await cache.clear(); expect(d.records.size).toBe(0); (d.db.onversionchange as unknown as ()=>void)(); await Promise.resolve(); expect(d.closed).toBe(1);
    });
    it('bounds opening a blocked/unavailable cache and closes a late database rather than reviving it',async()=>{
        vi.useFakeTimers(); try {let request:{result:{close:ReturnType<typeof vi.fn>},onsuccess?:()=>void}|undefined; const factory={open:()=>request={result:{close:vi.fn()}}} as unknown as IDBFactory; const cache=new IndexedDbProviderCache(factory,'test',100); const rejected=expect(cache.get('a',0)).rejects.toThrow('timeout'); await vi.advanceTimersByTimeAsync(100); await rejected; request!.onsuccess!(); expect(request!.result.close).toHaveBeenCalledOnce();} finally{vi.useRealTimers();}
        await expect(new IndexedDbProviderCache(undefined).get('a',0)).rejects.toThrow('unavailable');
    });
    it('bounds the isolated memory cache and expires at the exact TTL boundary',async()=>{
        expect(()=>new MemoryProviderCache(-1)).toThrow('capacity');const cache=new MemoryProviderCache(1); await cache.set({key:'a',expiresAt:10,value:'A'});await cache.set({key:'b',expiresAt:10,value:'B'}); expect(await cache.get('a',0)).toBeNull();expect(await cache.get('b',9)).toBe('B');expect(await cache.get('b',10)).toBeNull();
    });
    it('sweeps unread expiry on open and bounds sustained writes across instances',async()=>{
        const d=device();
        for(let i=0;i<1000;i++)d.records.set(`old-${i}`,{key:`old-${i}`,expiresAt:i<500?-1:10000,value:i});
        const cache=new IndexedDbProviderCache(d.factory,'bounded',1500,32);
        await cache.get('missing',0);
        await new Promise(resolve=>setTimeout(resolve,10));
        expect(d.records.size).toBe(32);
        expect([...d.records.values()].every(v=>(v as {expiresAt:number}).expiresAt>0)).toBe(true);
        for(let i=0;i<150;i++)await cache.set({key:`new-${i}`,expiresAt:10000,value:i});
        expect(d.records.size).toBe(32);cache.close();
        const second=new IndexedDbProviderCache(d.factory,'bounded',1500,32);
        await second.set({key:'z-new',expiresAt:10000,value:'new'});
        expect(d.records.size).toBe(32);expect(await second.get('z-new',0)).toBe('new');second.close();
        expect(()=>new IndexedDbProviderCache(d.factory,'bad',1500,0)).toThrow('capacity');
    });

});

it('shortens retention on read without extending older expiry or trusting unknown ages', async () => {
    for (const cache of [new MemoryProviderCache(), new IndexedDbProviderCache(device().factory)]) {
        const now = Date.now(), hour = 3600000;
        const entry = {key:'result',createdAt:now,expiresAt:now+24*hour,value:'result'};
        await cache.set(entry);
        expect(await cache.get('result',now+hour-1,hour)).toBe('result');
        expect(await cache.get('result',now+hour,hour)).toBeNull();
        await cache.set(entry);
        expect(await cache.get('result',now+24*hour,72*hour)).toBeNull();
        await cache.set({key:'old',expiresAt:now+hour,value:'old'});
        expect(await cache.get('old',now,hour)).toBeNull();
        if ("close" in cache) cache.close();
    }
});
