import {TFile, type App, type TAbstractFile} from 'obsidian';
import {withoutBom} from './note-bom';

export const LENS_STORE = 'Resources/State/jack-media-lenses.json';
const SAVED_SEARCH_STORAGE = 'jack-library.saved-searches.v1';
export interface SavedLens {name: string; lens: string; at?: string;}
export interface SavedLenses {list(): SavedLens[]; save(name: string, lens: string): Promise<void>; remove(name: string): Promise<void>;}
interface StoreData {version?: number; lenses: Record<string, SavedLens[]>;}

const empty = (): StoreData => ({version: 1, lenses: {}});
const record = (value: unknown): value is Record<string, unknown> => Object.prototype.toString.call(value) === '[object Object]';
const sheet = (id: string) => /^(movie|book|tv|game)-add:[a-z][a-z0-9_-]*$/u.test(id);
const invalid = () => new Error('Saved searches unavailable');
const changed = () => new Error('Saved searches changed');

/** Validate the entire document before accepting any part of it. Older vault files sometimes omit version. */
function checked(value: unknown, historical: boolean): StoreData {
    if (!record(value) || !record(value.lenses) || Object.keys(value).some(key => key !== 'version' && key !== 'lenses')) throw invalid();
    const ids = Object.keys(value.lenses);
    if (value.version !== 1 && !(historical && !Object.hasOwn(value, 'version') && ids.some(sheet))) throw invalid();
    if (ids.length && !ids.some(sheet)) throw invalid();
    const lenses: Record<string, SavedLens[]> = {};
    for (const [id, entries] of Object.entries(value.lenses)) {
        if (!id.trim() || id === '__proto__' || !Array.isArray(entries)) throw invalid();
        const names = new Set<string>();
        lenses[id] = Array.from(entries, (entry: unknown) => {
            if (!record(entry) || Object.keys(entry).some(key => !['name', 'lens', 'at'].includes(key))
                || typeof entry.name !== 'string' || !entry.name.trim() || names.has(entry.name) || typeof entry.lens !== 'string'
                || (Object.hasOwn(entry, 'at') && typeof entry.at !== 'string')) throw invalid();
            names.add(entry.name);
            return {name: entry.name, lens: entry.lens, ...(typeof entry.at === 'string' ? {at: entry.at} : {})};
        });
    }
    return value.version === 1 ? {version: 1, lenses} : {lenses};
}

function historicalData(text: string): StoreData {
    const data = checked(JSON.parse(text), true);
    // JSON.parse silently drops duplicate keys. Count object members outside quoted strings before and after parsing.
    const members = (json: string) => json.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length - 1;
    if (members(text) !== members(JSON.stringify(data))) throw invalid();
    return data;
}

const listOf = (data: StoreData, id: string): SavedLens[] => Object.hasOwn(data.lenses, id) ? data.lenses[id] : [];
const stores = new WeakMap<App, SavedLensStore>();
/** All Add sheets, dashboards and widgets in this App use one choice of storage and one write queue. */
export function savedStore(app: App): SavedLensStore {
    let store = stores.get(app);
    if (!store) stores.set(app, store = new SavedLensStore(app));
    return store;
}

export class SavedLensStore {
    private target: TAbstractFile | null | undefined;
    private data = empty();
    private readable = false;
    get available(): boolean { return this.readable; }
    private tail = Promise.resolve();
    private readonly listeners = new Set<(id: string, name: string) => void>();
    constructor(private app: App, private now: () => string = () => new Date().toISOString()) {}
    private enqueue<T>(work: () => Promise<T>): Promise<T> {
        const result = this.tail.then(work);
        this.tail = result.then(() => {}, () => {});
        return result;
    }
    private file(): TFile {
        const file = this.target;
        if (!(file instanceof TFile) || file.path !== LENS_STORE || this.app.vault.getAbstractFileByPath(LENS_STORE) !== file) throw changed();
        return file;
    }
    private async readFile(): Promise<string> {
        const text = await this.app.vault.read(this.file());
        this.file();
        return withoutBom(text);
    }
    private local(): StoreData | null {
        const value: unknown = this.app.loadLocalStorage(SAVED_SEARCH_STORAGE);
        return value === null || value === undefined ? null : checked(value, false);
    }
    ready(): Promise<StoreData> {
        return this.enqueue(async () => {
            try {
                // A first explicit edit takes a local snapshot. Never resurrect removed searches from the old file.
                const local = this.local();
                if (local) this.target = null;
                if (this.target === undefined) this.target = this.app.vault.getAbstractFileByPath(LENS_STORE) ?? null;
                this.data = local ?? (this.target ? historicalData(await this.readFile()) : empty());
                this.readable = true;
            } catch {
                // A new mount can still filter, but should not offer stale searches or authorize a write.
                this.data = empty();
                this.readable = false;
            }
            return structuredClone(this.data);
        });
    }
    subscribe(listener: (id: string, name: string) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    for(id: string): SavedLenses {
        // Another open widget can refresh the shared store between displaying a menu and choosing Remove.
        let shown: SavedLens[] | undefined;
        const commit = async (name: string, next?: SavedLens) => {
            const expected = (shown ?? listOf(this.data, id)).find(entry => entry.name === name);
            await this.change(id, name, expected, next);
            shown = undefined;
        };
        return {
            list: () => {
                shown = listOf(this.data, id);
                return shown.map(entry => ({...entry}));
            },
            save: (name, lens) => commit(name, {name, lens, at: this.now()}),
            remove: name => commit(name),
        };
    }
    private change(id: string, name: string, expected?: SavedLens, next?: SavedLens): Promise<void> {
        return this.enqueue(async () => {
            if (!this.readable || !sheet(id) || !name.trim() || (next && typeof next.lens !== 'string')) throw invalid();
            const legacy = this.target ? historicalData(await this.readFile()) : null;
            const local = this.local();
            if (legacy && local) throw changed();
            const data: StoreData = local ?? (legacy ? {version: 1, lenses: legacy.lenses} : empty());
            // Preserve unrelated concurrent edits, but never replace or remove a search changed since it was shown.
            const current = listOf(data, id).find(entry => entry.name === name);
            if (JSON.stringify(current) !== JSON.stringify(expected)) throw changed();
            if (!next && !expected) return;
            const rest = listOf(data, id).filter(entry => entry.name !== name);
            data.lenses[id] = next ? [next, ...rest] : rest;
            this.app.saveLocalStorage(SAVED_SEARCH_STORAGE, structuredClone(data));
            if (JSON.stringify(this.local()) !== JSON.stringify(data)) throw changed();
            this.target = null;
            this.data = data;
            for (const listener of this.listeners) listener(id, name);
        });
    }
}
