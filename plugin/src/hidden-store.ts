



export interface HiddenWriteImage {readonly before: string; readonly after: string}
export interface HiddenWriteOptions {
    settlement?: boolean;
    validate?: () => void;
    identity?: () => void;
    preimage?: ReadonlyMap<string, readonly string[] | undefined>;
    captureImage?: (image: HiddenWriteImage) => void;
    restoreImage?: HiddenWriteImage;
}
export interface HiddenHost {
    readonly ownsPersistence?: boolean;
    read(): Record<string, string[]>;
    verify?(expected: ReadonlyMap<string, readonly string[] | undefined>): Promise<void>;
    write(next: Record<string, string[]>, ownership?: HiddenWriteOptions): Promise<void>;
}

export type HiddenUndo = (() => Promise<void>) & {check(): void; checkPersisted(): Promise<void>; cancel(): Promise<void>};
const sameKeys = (a: readonly string[] | undefined, b: readonly string[] | undefined) => a === undefined ? b === undefined : b !== undefined && a.length === b.length && a.every((key, i) => key === b[i]);

export class HiddenStore {
    private readonly identities = new Map<string, number>();
    private readonly listeners = new Set<() => void>();
    constructor(private readonly host: HiddenHost) {}

    keys(path: string): ReadonlySet<string> {return new Set(this.host.read()[path] ?? []);}
    /** A fresh list of own paths, without exposing the synced settings or their arrays. */
    followingPaths(): readonly string[] {
        const marks = this.host.read();
        return Object.keys(marks).filter(path => Array.isArray(marks[path]) && marks[path].includes('following'));
    }
    subscribe(listener: () => void): () => void {this.listeners.add(listener); return () => {this.listeners.delete(listener);};}
    /** Synced settings changed on another device: every lens on screen repaints from the new set. */
    changed(): void {for (const listener of [...this.listeners]) {try {listener();} catch {/* one lens failing doesn't stop the others */}}}

    /** Hides (or shows) one row on one note. Resolves to an Undo that puts this note's set back exactly as it was. */
    async set(path: string, key: string, hidden: boolean): Promise<() => Promise<void>> {
        const before = this.host.read()[path];
        const next = new Set(before ?? []);
        if (hidden) next.add(key); else next.delete(key);
        await this.put(path, [...next]);
        return () => this.put(path, before ? [...before] : []);
    }
    /** One path's marks, owned as one postimage rather than several independently reversible writes. */
    async update(path: string, changes: Readonly<Record<string, boolean>>, validate: () => void = () => {}, settleIdentity: () => void = validate): Promise<HiddenUndo> {
        validate();
        const all = this.host.read(), keys = new Set(all[path] ?? []);
        for (const [key, hidden] of Object.entries(changes)) {if (hidden) keys.add(key); else keys.delete(key);}
        return this.writeOwned(new Map([[path, keys.size ? [...keys] : undefined]]), validate, settleIdentity);
    }
    /** One synced write; Undo refuses any newer touched postimage or renamed identity before changing anything. */
    async setMany(paths: readonly string[], key: string, hidden: boolean, validate: () => void = () => {}, settleIdentity: () => void = validate): Promise<HiddenUndo> {
        validate();
        const all = this.host.read(), after = new Map<string, string[] | undefined>();
        for (const path of new Set(paths)) {
            const keys = new Set(all[path] ?? []);
            if (hidden) keys.add(key); else keys.delete(key);
            after.set(path, keys.size ? [...keys] : undefined);
        }
        return this.writeOwned(after, validate, settleIdentity);
    }
    private async writeOwned(after: Map<string, string[] | undefined>, validate: () => void, settleIdentity: () => void = validate): Promise<HiddenUndo> {
        validate();
        const all = this.host.read(), order = Object.keys(all);
        const before = new Map([...after.keys()].map(path => [path, all[path] === undefined ? undefined : [...all[path]]]));
        const identities = new Map([...after.keys()].map(path => [path, this.identities.get(path) ?? 0]));
        const identity = () => {settleIdentity(); for (const path of after.keys()) if ((this.identities.get(path) ?? 0) !== identities.get(path)) throw Error('Library: newer changes prevent Undo');};
        const checkImage = (image: typeof after, settlement = false) => {
            if (!settlement) validate(); identity();
            const current = this.host.read();
            for (const [path, keys] of image) if (!sameKeys(current[path], keys)) throw Error('Library: newer changes prevent Undo');
        };
        const merge = (image: typeof after, preferred: readonly string[] = []) => {
            const current = this.host.read(), next: Record<string, string[]> = {};
            for (const path of new Set([...preferred, ...Object.keys(current), ...image.keys()])) {
                const keys = image.has(path) ? image.get(path) : current[path];
                if (keys !== undefined) next[path] = [...keys];
            }
            return next;
        };
        const put = async (image: typeof after, preimage: typeof after, options: Pick<HiddenWriteOptions, 'settlement' | 'captureImage' | 'restoreImage'> = {}, preferred?: readonly string[]) => {
            const {settlement} = options;
            checkImage(preimage, settlement);
            try {await this.host.write(merge(image, preferred), {...options, validate: () => checkImage(preimage, settlement), identity, preimage});}
            catch (error) {
                // A host may reject after publishing its new map. Restore only our still-owned touched postimages.
                if (!this.host.ownsPersistence && [...image].some(([path, keys]) => !sameKeys(preimage.get(path), keys)) && [...image].every(([path, keys]) => sameKeys(this.host.read()[path], keys))) {
                    checkImage(image, settlement); await this.host.write(merge(preimage), {settlement, identity});
                }
                throw error;
            }
            this.changed();
        };
        let restoreImage: HiddenWriteImage | undefined;
        await put(after, before, {captureImage: image => {restoreImage = image;}});
        const check = () => checkImage(after);
        const checkPersisted = async () => {check(); await this.host.verify?.(after); check();};
        const restore = (settlement: boolean) => put(before, after, {settlement, restoreImage}, order);
        return Object.assign(() => restore(false), {check, checkPersisted, cancel: () => restore(true)});
    }
    /** A renamed note keeps what it hid, and a hidden article note stays hidden under its new path. */
    async rename(from: string, to: string): Promise<void> {
        if (from !== to) for (const path of [from, to]) this.identities.set(path, (this.identities.get(path) ?? 0) + 1);
        const all = this.host.read();
        if (from === to || !Object.entries(all).some(([path, keys]) => path === from || keys.includes(from))) return;
        const next: Record<string, string[]> = {};
        for (const [path, keys] of Object.entries(all)) {
            const target = path === from ? to : path;
            next[target] = [...new Set([...(next[target] ?? []), ...keys.map(key => key === from ? to : key)])];
        }
        await this.host.write(next); this.changed();
    }
    private async put(path: string, keys: string[]): Promise<void> {
        const next = {...this.host.read()};
        if (keys.length) next[path] = keys; else delete next[path];
        await this.host.write(next); this.changed();
    }
}
