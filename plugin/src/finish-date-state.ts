import type {TFile} from 'obsidian';

// Only exact postimages of this writer (and their Undo preimages) can bypass a normal header rebuild.
interface Receipt {path: string; before: string; after: string; oldDate: string; newDate: string}
const receipts = new WeakMap<TFile, Receipt>();
const views = new WeakMap<TFile, Set<(date: string) => boolean>>();
export function bindFinishDate(file: TFile, update: (date: string) => boolean): () => void {
    let set = views.get(file); if (!set) views.set(file, set = new Set());
    set.add(update);
    return () => {set.delete(update); if (!set.size) {views.delete(file); receipts.delete(file);}};
}
export function expectFinishDate(file: TFile, before: string, after: string, oldDate: string, newDate: string): () => void {
    if (!views.get(file)?.size) return () => undefined;
    const receipt = {path: file.path, before, after, oldDate, newDate};
    receipts.set(file, receipt);
    return () => {if (receipts.get(file) === receipt) receipts.delete(file);};
}
export function applyFinishDate(file: TFile, content: unknown): boolean {
    const r = receipts.get(file);
    if (!r || file.path !== r.path || typeof content !== 'string' || content !== r.before && content !== r.after) {receipts.delete(file); return false;}
    const bound = views.get(file); if (!bound?.size) return false;
    let updated = false;
    for (const update of bound) {if (update(content === r.after ? r.newDate : r.oldDate)) updated = true; else bound.delete(update);}
    if (!bound.size) {views.delete(file); receipts.delete(file);}
    return updated;
}
