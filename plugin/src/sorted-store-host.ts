import {settingsDocumentText} from './settings-model';
import type {DataAdapter} from 'obsidian';
import type {HiddenHost, HiddenWriteOptions} from './hidden-store';

type Marks = Record<string, string[]>;
type Adapter = Pick<DataAdapter, 'exists' | 'read' | 'process'>;
export interface SortedStoreHostOptions {
    read(): Marks;
    set(value: Marks): void;
    adapter(): Adapter;
    path(): string;
    active(): boolean;
    ready(): Promise<void>;
    initialize(): Promise<void>;
    refresh?(): Promise<void>;
    refreshFailed?(error: unknown): void;
}
export interface SortedSnapshot {readonly revision: number; readonly idle: boolean}
const same = (a: readonly string[] | undefined, b: readonly string[] | undefined) => a === undefined ? b === undefined : b !== undefined && a.length === b.length && a.every((value, i) => value === b[i]);
const clone = (marks: Marks): Marks => Object.fromEntries(Object.entries(marks).map(([path, keys]) => [path, [...keys]]));
function document(text: string, forWrite = false): {data: Record<string, unknown>; sorted: Marks} {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Library: invalid settings');
    const data = value as Record<string, unknown>, raw = data.sorted ?? {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.values(raw).every(keys => Array.isArray(keys) && keys.every(key => typeof key === 'string'))) throw Error('Library: invalid sorted settings');
    // Every captured preimage is eligible for byte-exact restoration on rollback.
    if (forWrite) settingsDocumentText(data, 'marks');
    return {data, sorted: raw as Marks};
}
class Classified extends Error {
    constructor(readonly kind: 'preimage' | 'foreign', readonly sorted: Marks) {super('Library: settings ownership changed');}
}
/** Atomic ownership of the sorted section, including acknowledgement failures after publication. */
export class SortedStoreHost implements HiddenHost {
    readonly ownsPersistence = true;
    private closing = false;
    private closed = false;
    private closingPromise?: Promise<void>;
    private initialization?: Promise<void>;
    private readonly pending = new Set<Promise<unknown>>();
    private revision = 0;
    private owners = 0;
    private refreshNeeded = false;
    private refreshing?: Promise<void>;
    constructor(private readonly options: SortedStoreHostOptions) {}
    read(): Marks {return this.options.read();}
    /** Capture immediately before loadData; application follows its final readiness check without another await. */
    beginSnapshot(): SortedSnapshot {this.available(); return {revision: this.revision, idle: this.owners === 0};}
    applySnapshot(token: SortedSnapshot, next: Marks): boolean {
        if (this.closing || this.closed || !this.options.active()) return false;
        if (!token.idle || this.owners || token.revision !== this.revision) {
            this.refreshNeeded = true; this.refreshWhenIdle(); return false;
        }
        this.setModel(clone(next)); return true;
    }
    private setModel(next: Marks): void {this.revision++; this.options.set(next);}
    private admit(): () => void {
        this.revision++; this.owners++;
        return () => {this.revision++; this.owners--; this.refreshWhenIdle();};
    }
    private retain(work: Promise<unknown>, release: () => void): void {
        this.pending.add(work);
        const settled = () => {this.pending.delete(work); release();};
        void work.then(settled, settled);
    }
    /** One read in flight and one coalesced request. Disposal prevents both refresh start and adoption. */
    private refreshWhenIdle(): void {
        if (!this.refreshNeeded || this.refreshing || this.owners || this.closing || this.closed || !this.options.active() || !this.options.refresh) return;
        this.refreshNeeded = false;
        this.refreshing = Promise.resolve().then(async () => {
            if (this.closing || this.closed || !this.options.active()) return;
            if (this.owners) {this.refreshNeeded = true; return;}
            await this.options.refresh?.();
        }).catch((error: unknown) => {
            if (!this.closing && !this.closed && this.options.active()) {
                try {this.options.refreshFailed?.(error);} catch {/* reporting must not restart or reject settlement */}
            }
        }).finally(() => {this.refreshing = undefined; this.refreshWhenIdle();});
    }
    async verify(expected: ReadonlyMap<string, readonly string[] | undefined>): Promise<void> {
        this.available();
        const actual = document(await this.options.adapter().read(this.options.path()), true).sorted;
        this.available();
        for (const [path, keys] of expected) if (!same(actual[path], keys)) throw Error('Library: newer settings prevent Undo');
    }
    track(work: Promise<unknown>): void {
        if (!this.pending.has(work)) this.retain(work, this.admit());
    }
    /** Admission closes now; owned cleanup retains storage until every tracked continuation settles. */
    close(): Promise<void> {
        this.closing = true;
        this.refreshNeeded = false;
        return this.closingPromise ??= (async () => {
            while (this.pending.size) await Promise.allSettled([...this.pending]);
            this.closed = true;
        })();
    }
    get storageClosed(): boolean {return this.closed;}
    write(next: Marks, ownership: HiddenWriteOptions = {}): Promise<void> {
        // Invalidate old loadData snapshots before the mutation reaches its first await.
        const release = this.admit();
        const work = this.persist(clone(next), ownership);
        this.retain(work, release); return work;
    }
    private available(settlement = false): void {
        if (this.closed || (!settlement && (this.closing || !this.options.active()))) throw Error('Library: settings storage is closed');
    }
    private async persist(next: Marks, ownership: HiddenWriteOptions): Promise<void> {
        this.available(ownership.settlement);
        const before = clone(this.read()), paths = [...new Set([...Object.keys(before), ...Object.keys(next)])].filter(path => !same(before[path], next[path]));
        const matches = (current: Marks, expected: Marks) => paths.every(path => same(current[path], expected[path]));
        const patch = (current: Marks, image: Marks, order: readonly string[] = Object.keys(image)): Marks => {
            const result: Marks = {};
            for (const path of new Set([...order, ...Object.keys(current), ...paths])) {
                const keys = paths.includes(path) ? image[path] : current[path];
                if (keys !== undefined) result[path] = [...keys];
            }
            return result;
        };
        const memory = (image: Marks, expected: Marks, order?: readonly string[]) => {
            if (matches(this.read(), expected)) this.setModel(patch(this.read(), image, order));
        };
        if (!ownership.settlement) await this.options.ready();
        this.available(ownership.settlement);
        const adapter = this.options.adapter(), path = this.options.path();
        if (!await adapter.exists(path)) {
            if (ownership.settlement) throw Error('Library: settings storage disappeared');
            this.initialization ??= this.options.initialize(); await this.initialization;
        }
        this.available(ownership.settlement);
        let beforeText: string | undefined, afterText: string | undefined, diskBefore: Marks = before, published: Marks = next;
        try {
            await adapter.process(path, current => {
                this.available(ownership.settlement); ownership.validate?.();
                const parsed = document(current, true);
                if (!matches(parsed.sorted, before)) throw new Classified('foreign', parsed.sorted);
                // Ownership also covers paths whose marks are unchanged by this write.
                for (const [ownedPath, keys] of ownership.preimage ?? []) {
                    if (!same(parsed.sorted[ownedPath], keys)) throw new Classified('foreign', parsed.sorted);
                }
                beforeText = current; diskBefore = clone(parsed.sorted);
                published = patch(parsed.sorted, next);
                // A transaction may validate the queue without changing any marks.
                const restore = ownership.restoreImage;
                if (restore && current === restore.after) {
                    document(restore.before, true);
                    afterText = restore.before;
                } else afterText = paths.length ? settingsDocumentText({...parsed.data, sorted: published}, 'marks') : current;
                memory(published, before); return afterText;
            });
            // A successful atomic write may already have been superseded; never overwrite that newer state.
            const observed = await adapter.read(path);
            memory(document(observed).sorted, published);
            if (paths.length && beforeText !== undefined && observed === afterText) {
                ownership.captureImage?.({before: beforeText, after: observed});
            }
        } catch (error) {
            if (beforeText === undefined || afterText === undefined) {
                if (error instanceof Classified) memory(error.sorted, before);
                throw error;
            }
            const originalText = beforeText, expectedText = afterText;
            try {
                await adapter.process(path, current => {
                    this.available(true); ownership.identity?.();
                    const parsed = document(current, true);
                    if (matches(parsed.sorted, diskBefore)) throw new Classified('preimage', parsed.sorted);
                    if (!matches(parsed.sorted, published) || !matches(this.read(), published)) throw new Classified('foreign', parsed.sorted);
                    const restored = patch(parsed.sorted, diskBefore, Object.keys(diskBefore));
                    const result = current === expectedText ? originalText : settingsDocumentText({...parsed.data, sorted: restored}, 'marks');
                    memory(restored, published, Object.keys(diskBefore)); return result;
                });
            } catch (settlementError) {
                if (settlementError instanceof Classified) {
                    memory(settlementError.sorted, published);
                    if (settlementError.kind === 'foreign') throw new AggregateError([error, settlementError], 'Library: newer settings prevent rollback', {cause: error});
                } else {
                    // The recovery acknowledgement can fail too. A read may prove recovery, never authorize a blind retry.
                    try {
                        const actual = document(await adapter.read(path)).sorted;
                        memory(actual, published);
                        if (!matches(actual, diskBefore)) throw settlementError;
                    } catch (unsettled) {throw new AggregateError([error, unsettled], 'Library: settings rollback failed', {cause: error});}
                }
            }
            throw error;
        }
    }
}
export function createSortedStoreHost(options: SortedStoreHostOptions): SortedStoreHost {return new SortedStoreHost(options);}
