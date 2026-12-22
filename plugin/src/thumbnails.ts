import {catalogImageUrl} from './images';







import {requestUrl, type App, type TFile} from 'obsidian';

const STORE = 'thumbs', CONCURRENT = 2;
/** A cover: a vault file, or a remote URL. */
export type CoverSource = TFile | string;
type Win = Window & {createImageBitmap?: typeof createImageBitmap; OffscreenCanvas?: typeof OffscreenCanvas};

export class Thumbnails {
    private urls = new Map<string, string>();
    private pending = new Map<string, Promise<string | null>>();
    private queue: Array<() => void> = [];
    private running = 0;
    private db: Promise<IDBDatabase | null> | null = null;
    private disposed = false;
    constructor(private readonly app: App, private readonly win: Win = window) {}
    /** Opens the database early (it can take seconds on a busy device), so the first hub reads its thumbnails, not remakes them. */
    warm(): void {if (this.supported && !this.disposed) void this.open();}
    /** Whether this platform can make thumbnails at all. */
    get supported(): boolean {return typeof this.win.createImageBitmap === 'function' && typeof this.win.OffscreenCanvas === 'function' && typeof this.win.indexedDB?.open === 'function';}
    /** The thumbnail width for a card `cssWidth` CSS pixels wide on this screen: 240 or 360 device pixels. */
    width(cssWidth: number): number {return cssWidth * (this.win.devicePixelRatio || 1) <= 240 ? 240 : 360;}
    /** The source's identity: a file's path, mtime and size (a changed file is a new thumbnail), or a URL. */
    private id(source: CoverSource): string {return typeof source === 'string' ? source : `${source.path}|${source.stat.mtime}|${source.stat.size}`;}
    private key(source: CoverSource, width: number): string {return `${this.id(source)}|${width}`;}
    /** The thumbnail's URL when it is already in memory, so a card can draw it in the same frame. */
    known(source: CoverSource, width = 360): string | undefined {return this.urls.get(this.key(source, width));}
    /** The thumbnail's URL (from IndexedDB, or made now), or null when it can't be made. */
    get(source: CoverSource, width = 360): Promise<string | null> {
        if (typeof source === 'string') {source = catalogImageUrl(source); if (!source) return Promise.resolve(null);}
        const key = this.key(source, width), known = this.urls.get(key);
        if (known) return Promise.resolve(known);
        if (!this.supported || this.disposed) return Promise.resolve(null);
        // Remote covers are made in the background for next time; a long queue of them (a big hub at once) waits for the next visit.
        if (typeof source === 'string' && this.queue.length > 8) return Promise.resolve(null);
        let work = this.pending.get(key);
        if (!work) {work = this.load(source, key, width).finally(() => this.pending.delete(key)); this.pending.set(key, work);}
        return work;
    }
    private async load(source: CoverSource, key: string, width: number): Promise<string | null> {
        try {
            // IndexedDB can take seconds to open on a busy device: a card never waits on it longer than 250 ms (it makes the
            // thumbnail instead, and stores it once the database is open).
            const db = await Promise.race([this.open(), new Promise<null>(resolve => this.win.setTimeout(() => resolve(null), 250))]);
            let blob = db ? await this.read(db, key) : null;
            if (!blob) {
                const made = await this.slot(() => this.make(source, width));
                if (made) void this.open().then(open => open && this.write(open, key, source, made));
                blob = made;
            }
            if (!blob || this.disposed) return null;
            const url = URL.createObjectURL(blob);
            if (typeof source !== 'string') for (const [old, value] of this.urls) if (old.startsWith(source.path + '|') && !old.startsWith(this.id(source) + '|')) {URL.revokeObjectURL(value); this.urls.delete(old);}
            this.urls.set(key, url);
            return url;
        } catch {return null;}
    }
    /** At most two decodes at once, so a hub's first open doesn't decode 60 full-size covers together. */
    private slot<T>(work: () => Promise<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const run = () => {this.running++; work().then(resolve, reject).finally(() => {this.running--; this.queue.shift()?.();});};
            if (this.running < CONCURRENT) run(); else this.queue.push(run);
        });
    }
    private async make(source: CoverSource, width: number): Promise<Blob | null> {
        if (this.disposed) return null;
        const bytes = typeof source === 'string' ? (await requestUrl({url: source})).arrayBuffer : await this.app.vault.readBinary(source);
        const bitmap = await this.win.createImageBitmap(new Blob([bytes]), {resizeWidth: width, resizeQuality: 'medium'});
        try {
            const canvas = new this.win.OffscreenCanvas!(bitmap.width, bitmap.height), context = canvas.getContext('2d');
            if (!context) return null;
            context.drawImage(bitmap, 0, 0);
            return await canvas.convertToBlob({type: 'image/webp', quality: 0.82});
        } finally {bitmap.close();}
    }
    private open(): Promise<IDBDatabase | null> {
        this.db ??= new Promise(resolve => {
            try {
                const request = this.win.indexedDB.open(`jack-library-thumbnails-${this.app.vault.getName()}`, 1);
                request.onupgradeneeded = () => {request.result.createObjectStore(STORE);};
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => resolve(null);
            } catch {resolve(null);}
        });
        return this.db;
    }
    private read(db: IDBDatabase, key: string): Promise<Blob | null> {
        return new Promise(resolve => {
            try {const request = db.transaction(STORE).objectStore(STORE).get(key); request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : null); request.onerror = () => resolve(null);}
            catch {resolve(null);}
        });
    }
    /** Stores the new thumbnail and drops a file's thumbnails of older versions (an older mtime or size). */
    private write(db: IDBDatabase, key: string, source: CoverSource, blob: Blob): Promise<void> {
        return new Promise(resolve => {
            try {
                const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
                if (typeof source === 'string') {store.put(blob, key);}
                else {const current = this.id(source) + '|', stale = store.getAllKeys(IDBKeyRange.bound(source.path + '|', source.path + '|￿'));
                    stale.onsuccess = () => {for (const old of stale.result) if (typeof old === 'string' && !old.startsWith(current)) store.delete(old); store.put(blob, key);};}
                store.transaction.oncomplete = () => resolve(); store.transaction.onerror = () => resolve();
            } catch {resolve();}
        });
    }
    dispose(): void {
        this.disposed = true; this.queue = [];
        for (const url of this.urls.values()) URL.revokeObjectURL(url);
        this.urls.clear();
        void this.db?.then(db => db?.close());
    }
}
/** What a card's thumbnail is made from: its local file, or on phone-size cards (240) its remote URL; null keeps `url`. */
export function thumbSource(local: TFile | null, url: string, width: number): CoverSource | null {return local ?? (width === 240 ? catalogImageUrl(url) || null : null);}
