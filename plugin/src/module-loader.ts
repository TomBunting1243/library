import {reportError} from './error-report';
import type {App} from 'obsidian';

/** Production packs these imports as compressed lazy modules inside the standard main.js asset. */
const embeddedChunks: Readonly<Record<string, () => Promise<unknown>>> = {
    'list-add': () => import('./chunks/list-add'),
    'add-flows': () => import('./chunks/add-flows'),
    'bases-renderer': () => import('./chunks/bases-renderer'),
    'bases-chart-ui': () => import('./chunks/bases-chart-ui'),
    'connections': () => import('./chunks/connections'),
    'game-screenshots': () => import('./chunks/game-screenshots'),
    'hub-batch': () => import('./chunks/hub-batch'),
    'hub-keys': () => import('./chunks/hub-keys'),
    'library-views': () => import('./chunks/library-views'),
    'more-like-this': () => import('./chunks/more-like-this'),
    'providers': () => import('./chunks/providers'),
    'quick-sheet': () => import('./chunks/quick-sheet'),
    'search-idle': () => import('./chunks/search-idle'),
    'settings-tab': () => import('./chunks/settings-tab'),
    'theater': () => import('./chunks/theater'),
    'theater-picker': () => import('./chunks/theater-picker'),
    'title-wikipedia': () => import('./chunks/title-wikipedia'),
    'transcript-menu': () => import('./chunks/transcript-menu'),
};
/** Only this module can issue a cancellation; names, messages and prototypes cannot authenticate it. */
class ModuleLoadCancellation extends Error {}
const cancellations = new WeakMap<object, {owner: ModuleLoader; generation: number; origin: Promise<unknown>}>();
function cancelGeneration(owner: ModuleLoader, generation: number, origin: Promise<unknown>): ModuleLoadCancellation {
    const error = new ModuleLoadCancellation('Library: module changed while loading');
    cancellations.set(error, {owner, generation, origin});
    return error;
}
/** Reporting boundaries must authenticate against the loader that started the work. */
export function isModuleLoadCancellation(error: unknown, owner: ModuleLoader, request: Promise<unknown>): boolean {
    return owner.isGenerationCancellation(error, request);
}
let active: ModuleLoader | null = null;
/** The second argument keeps the existing startup interface until main.ts is updated. */
export function startChunks(loader: ModuleLoader): void { active = loader; }
/** Loads a bundled feature through the running plugin's loader. */
export function loadChunk<T>(name: string): Promise<T> {
    return active ? active.chunk<T>(name) : Promise.reject(new Error('Library: runtime is not ready'));
}
/** A feature that has finished loading can render synchronously on a later draw. */
export function chunkNow<T>(name: string): T | null { return active?.loaded<T>(name) ?? null; }

/** Shared loader for plugin-owned lazy modules. */
export class ModuleLoader {
    private generation = 0;
    private chunkCache = new Map<string, unknown>();
    private chunkPending = new Map<string, Promise<unknown>>();
    private requests = new WeakMap<Promise<unknown>, {cancellation?: unknown}>();
    constructor(_app: App) {}
    /** Plugin-owned features load from this build of main.js, independent of vault Sync. */
    chunk<T = unknown>(name: string): Promise<T> {
        const state: {cancellation?: unknown} = {};
        const request = this.chunkRequest<T>(name, state);
        this.requests.set(request, state);
        return request;
    }
    private async chunkRequest<T>(name: string, state: {cancellation?: unknown}): Promise<T> {
        const factory = Object.hasOwn(embeddedChunks, name) ? embeddedChunks[name] : undefined;
        if (!factory) throw new Error('Library: invalid chunk name');
        const cached = this.chunkCache.get(name);
        if (cached) return cached as T;
        const waiting = this.chunkPending.get(name);
        if (waiting) {
            try { return await waiting as T; }
            catch (error) {
                // expected: coalesced callers inherit only this exact import's cancellation.
                if (this.isImportCancellation(error, waiting)) state.cancellation = error;
                throw error;
            }
        }
        const generation = this.generation;
        const promise = factory().then(value => {
            if (generation !== this.generation) throw cancelGeneration(this, generation, promise);
            this.chunkCache.set(name, value);
            return value;
        });
        this.chunkPending.set(name, promise);
        try { return await promise as T; }
        catch (error) {
            // expected: only this owner's invalidated generation is cancellation, never an import failure.
            if (this.isImportCancellation(error, promise)) state.cancellation = error;
            else reportError('chunk', error);
            throw error;
        }
        finally { if (this.chunkPending.get(name) === promise) this.chunkPending.delete(name); }
    }
    private isImportCancellation(error: unknown, origin: Promise<unknown>): boolean {
        const record = typeof error === 'object' && error !== null ? cancellations.get(error) : undefined;
        return record?.owner === this && record.generation !== this.generation && record.origin === origin;
    }
    isGenerationCancellation(error: unknown, request: Promise<unknown>): boolean {
        const state = this.requests.get(request);
        return state !== undefined && state.cancellation !== undefined && state.cancellation === error;
    }
    loaded<T>(name: string): T | null {
        return this.chunkCache.get(name) as T ?? null;
    }
    /** Older callers have no access to a vault module backend. */
    async require<T = unknown>(_name: string): Promise<T> {
        throw new Error('Library: this module is not bundled');
    }
    clear() { this.generation++; this.chunkCache.clear(); this.chunkPending.clear(); if (active === this) active = null; }
}
