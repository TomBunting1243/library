import type {TFile} from 'obsidian';

// Two saves may leave identical bytes. Each admitted change owns its file from
// the process callback, even while a previous acknowledgement is still pending.
// This tracks cooperating writers only. Keep all path, lifetime and byte checks.
type State = {token: symbol | undefined};
const latest = new WeakMap<TFile, State>();
let changes = 0;

export function claimPublication(file: TFile, before: string, after: string) {
    const previous = latest.get(file)?.token;
    const token = before === after ? previous : Symbol();
    if (token !== previous) {latest.set(file, {token}); changes++;}
    let released: State | undefined;
    const owns = () => !released && latest.get(file)?.token === token;
    // One save can expose several explicit Undo controls. They can still
    // recognize an externally restored postimage until another publication.
    const returned = () => !!released && latest.get(file) === released;
    // A completed Undo restores the preceding receipt. Never unwind over a
    // later change, or keep a chain of past note images alive.
    const release = () => {
        if (!owns()) return;
        released = {token: previous};
        latest.set(file, released);
    };
    return {owns, returned, release};
}

export type PublicationOwner = ReturnType<typeof claimPublication>;

// A group only shrinks as Undo proceeds. After its initial check, a new
// forward publication is the only reason to scan the remaining peers again.
export function stalePublication<T extends {owner?: PublicationOwner}>(pending: readonly T[]) {
    let observed = -1;
    return () => {
        if (observed === changes) return;
        const stale = pending.find(step => step.owner && !step.owner.owns());
        if (!stale) observed = changes;
        return stale;
    };
}
