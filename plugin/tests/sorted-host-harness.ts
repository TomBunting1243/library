import type {DataAdapter} from 'obsidian';
import {createSortedStoreHost} from '../src/sorted-store-host';
export function sortedHostHarness(initial: Record<string, string[]> = {a: ['before']}, binding?: {read(): Record<string, string[]>; set(next: Record<string, string[]>): void}, coordination: {refresh?(): Promise<void>; refreshFailed?(error: unknown): void} = {}) {
    let memory = structuredClone(initial), disk = JSON.stringify({sorted: memory, other: 'keep'}, null, 2), active = true, exists = true;
    let processes = 0, readyCalls = 0, readFailureAt: number | undefined;
    const rejectBefore = new Set<number>(), rejectAfter = new Set<number>(), writes: string[] = [];
    let beforeProcess: ((count: number) => void) | undefined, beforeRead: (() => void) | undefined;
    let gate: {at: number; promise: Promise<void>} | undefined;
    const read = () => binding ? binding.read() : memory;
    const set = (next: Record<string, string[]>) => {if (binding) binding.set(next); else memory = next;};
    const adapter: Pick<DataAdapter, 'exists' | 'read' | 'process'> = {
        exists: async () => exists,
        read: async () => {beforeRead?.(); if (readFailureAt === processes) {readFailureAt = undefined; throw Error('Readback rejected');} return disk;},
        process: async (_path, change) => {
            const call = ++processes; beforeProcess?.(call);
            if (rejectBefore.delete(call)) throw Error('Process rejected before swap');
            const result = change(disk); disk = result; writes.push(result);
            if (gate?.at === call) await gate.promise;
            if (rejectAfter.delete(call)) throw Error('Process rejected after swap');
            return result;
        },
    };
    const host = createSortedStoreHost({read, set, adapter: () => adapter, path: () => 'fixture/settings.json', active: () => active, ready: async () => {readyCalls++; if (!active) throw Error('Runtime closed');}, initialize: async () => {exists = true; disk = JSON.stringify({sorted: read(), other: 'keep'}, null, 2);}, ...coordination});
    return {host, adapter, active: () => active, setActive: (value: boolean) => {active = value;}, memory: read, disk: () => disk, writes, processes: () => processes, readyCalls: () => readyCalls,
        failReadAt: (call: number) => {readFailureAt = call;}, rejectBefore, rejectAfter,
        gate: (at: number, promise: Promise<void>) => {gate = {at, promise};},
        beforeProcess: (hook: (count: number) => void) => {beforeProcess = hook;}, beforeRead: (hook: () => void) => {beforeRead = hook;},
        externalText: (text: string) => {disk = text;},
        external: (value: {sorted: Record<string, string[]>; [key: string]: unknown}, sync = true) => {disk = JSON.stringify(value, null, 2); if (sync) set(structuredClone(value.sorted));}, missing: () => {exists = false;},
    };
}
