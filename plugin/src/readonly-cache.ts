import type {TFile, TFolder} from 'obsidian';
/** Vault handles remain app-owned live references; cached value graphs are readonly. */
export type DeepReadonly<T> = T extends TFile | TFolder ? T : T extends (...args: never[]) => unknown ? T : T extends object ? {readonly [K in keyof T]: DeepReadonly<T[K]>} : T;
declare const LIBRARY_FREEZE_CACHES: boolean;
export const freezeCachedResults = typeof LIBRARY_FREEZE_CACHES !== 'undefined' && LIBRARY_FREEZE_CACHES;
/** Freeze owned plain records/arrays only. Never freeze Obsidian's live handles. */
export function freezeCacheGraph<T>(value: T): DeepReadonly<T> {
    const seen = new Set<object>(), pending: unknown[] = [value];
    while (pending.length) {
        const item = pending.pop();
        if (!item || typeof item !== 'object' || seen.has(item)) continue;
        const proto: unknown = Object.getPrototypeOf(item);
        if (!Array.isArray(item) && proto !== Object.prototype && proto !== null) continue;
        seen.add(item); for (const child of Object.values(item as Record<string,unknown>)) pending.push(child); Object.freeze(item);
    }
    return value as DeepReadonly<T>;
}
