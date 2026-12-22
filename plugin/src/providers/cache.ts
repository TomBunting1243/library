import type {Json} from './types';
export interface CacheEntry {key: string; createdAt?: number; expiresAt: number; value: Json;}
export interface ProviderCache {get(key: string, now: number, maxAgeMs?: number): Promise<Json | null>; set(entry: CacheEntry): Promise<void>; clear(): Promise<void>; close?(): void;}
// Older entries lack an insertion time. A bounded read must refetch those once.
function expired(entry: CacheEntry, now: number, maxAgeMs?: number) {
    return !Number.isFinite(entry.expiresAt) || entry.expiresAt <= now || (maxAgeMs !== undefined &&
        (entry.createdAt === undefined || !Number.isFinite(entry.createdAt) || entry.createdAt > now || now - entry.createdAt >= maxAgeMs));
}
/** Useful for isolated hosts; normal plugin construction uses IndexedDB below. */
export class MemoryProviderCache implements ProviderCache {
    private entries = new Map<string, CacheEntry>();
    constructor(private readonly limit = 512) {if (!Number.isInteger(limit) || limit < 1) throw new Error('Invalid provider cache capacity');}
    async get(key: string, now: number, maxAgeMs?: number): Promise<Json | null> {const entry = this.entries.get(key); if (!entry || expired(entry, now, maxAgeMs)) {this.entries.delete(key); return null;} return structuredClone(entry.value);}
    async set(entry: CacheEntry): Promise<void> {this.entries.delete(entry.key); this.entries.set(entry.key, structuredClone(entry)); while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);}
    async clear(): Promise<void> {this.entries.clear();}
}
/** Local to this device, never vault/Sync storage. Credentials never enter this cache. */
export class IndexedDbProviderCache implements ProviderCache {
    private database: Promise<IDBDatabase> | null = null;
    private idleTimer?: number;
    constructor(private readonly factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB, private readonly name = 'jack-library-provider-cache-v1', private readonly timeoutMs = 1500, private readonly limit = 512) {if (!Number.isInteger(limit) || limit < 1) throw new Error('Invalid provider cache capacity');}
    private open(): Promise<IDBDatabase> {
        if (!this.factory) return Promise.reject(new Error('Provider cache unavailable'));
        if (!this.database) this.database = new Promise<IDBDatabase>((resolve, reject) => {
            const request = this.factory!.open(this.name, 1); let settled = false;
            const timer = window.setTimeout(() => {settled = true; this.database = null; reject(new Error('Provider cache timeout'));}, this.timeoutMs);
            request.onupgradeneeded = () => {if (!request.result.objectStoreNames.contains('responses')) request.result.createObjectStore('responses', {keyPath: 'key'});};
            request.onsuccess = () => {window.clearTimeout(timer); const database = request.result; if (settled) {database.close(); return;} settled = true; database.onversionchange = () => this.close(); resolve(database);
                this.idleTimer = window.setTimeout(() => {this.idleTimer = undefined; void this.prune(database, Date.now()).catch(() => undefined);}, 0);};
            request.onerror = request.onblocked = () => {settled = true; window.clearTimeout(timer); this.database = null; reject(new Error('Provider cache unavailable'));};
        });
        return this.database;
    }
    private async operation<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
        const database = await this.open();
        return new Promise<T>((resolve, reject) => {
            const transaction = database.transaction('responses', mode), request = operation(transaction.objectStore('responses'));
            let result: T;
            const timer = window.setTimeout(() => {try {transaction.abort();} catch { /* Already completed. */ } reject(new Error('Provider cache timeout'));}, this.timeoutMs);
            request.onsuccess = () => {result = request.result;};
            transaction.oncomplete = () => {window.clearTimeout(timer); resolve(result);};
            transaction.onabort = transaction.onerror = () => {window.clearTimeout(timer); reject(new Error('Provider cache unavailable'));};
        });
    }
    /** One transaction covers expiry and the cap, including concurrent instances. */
    private prune(database: IDBDatabase, now: number, entry?: CacheEntry): Promise<void> {
        return new Promise((resolve, reject) => {
            const tx = database.transaction('responses', 'readwrite'), store = tx.objectStore('responses');
            const timer = window.setTimeout(() => {try {tx.abort();} catch { /* Already completed. */ } reject(new Error('Provider cache timeout'));}, this.timeoutMs);
            tx.oncomplete = () => {window.clearTimeout(timer); resolve();};
            tx.onabort = tx.onerror = () => {window.clearTimeout(timer); reject(new Error('Provider cache unavailable'));};
            if (entry) store.put(structuredClone(entry));
            const keys: IDBValidKey[] = [];
            const cursor = store.openCursor();
            cursor.onsuccess = () => {
                const row = cursor.result;
                if (!row) return;
                const value = row.value as CacheEntry;
                if (!Number.isFinite(value.expiresAt) || value.expiresAt <= now) row.delete();
                else {
                    keys.push(row.primaryKey);
                    if (keys.length > this.limit) store.delete(keys.shift()!);
                }
                row.continue();
            };
        });
    }
    async get(key: string, now: number, maxAgeMs?: number): Promise<Json | null> {
        const entry = await this.operation<CacheEntry | undefined>('readonly', store => store.get(key) as IDBRequest<CacheEntry | undefined>);
        if (!entry) return null;
        if (expired(entry, now, maxAgeMs)) {await this.operation('readwrite', store => store.delete(key)); return null;}
        return structuredClone(entry.value);
    }
    async set(entry: CacheEntry): Promise<void> {await this.prune(await this.open(), Date.now(), entry);}
    async clear(): Promise<void> {await this.operation('readwrite', store => store.clear());}
    close(): void {if (this.idleTimer !== undefined) window.clearTimeout(this.idleTimer); this.idleTimer = undefined; void this.database?.then(database => database.close(), () => undefined); this.database = null;}
}
