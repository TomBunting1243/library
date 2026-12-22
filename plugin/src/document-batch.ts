import type {TFile} from 'obsidian';
import type LibraryPlugin from './main';
import {DocumentIssue, type DocumentKind} from './document-defaults';
import {eligibleNotes, planForNote} from './document-actions';
import {ArrangementBatch, type ArrangementPreview} from './document-apply';

export interface BatchRow {
    readonly path: string;
    readonly status: 'ready' | 'unchanged' | 'skipped' | 'written' | 'undone' | 'uncertain';
    readonly reason?: string;
    readonly before?: string;
    readonly after?: string;
    readonly preserved?: readonly string[];
    readonly changes?: readonly string[];
}

export interface BatchProgress {
    onProgress(done: number, total: number): void;
    stopped?(): boolean;
    readonly originalPaths?: ReadonlyMap<TFile,string>;
}

export interface BatchPreview {
    readonly rows: readonly BatchRow[];
    apply(progress?: BatchProgress): Promise<BatchResult>;
}

export interface BatchResult {
    readonly rows: readonly BatchRow[];
    undo?: (progress?: BatchProgress) => Promise<BatchResult>;
}

function failure(path: string, error: unknown): BatchRow {
    const uncertain = !!error && typeof error === 'object' && 'hasPartialWrites' in error && error.hasPartialWrites === true;
    return {path, status: uncertain ? 'uncertain' : 'skipped',
        reason: error instanceof DocumentIssue ? error.message : uncertain
            ? 'Library couldn’t confirm the change. Check this note before making more edits.'
            : 'Library couldn’t check this note. Review its Markdown.'};
}

// Report one count for the complete selection. Never attempt a second write
// because a status element went away. Only pause between complete operations.
function progressFor(progress: BatchProgress | undefined, total: number) {
    let last = Date.now(), lastReport = last, disabled = false;
    const announce = (done:number) => {
        if (disabled || !progress) return;
        try { progress.onProgress(done,total); }
        catch { disabled = true; }
    };
    announce(0);
    return {
        stopped() {
            try { return !!progress?.stopped?.(); }
            catch { return true; }
        },
        async step(done:number) {
            const now = Date.now();
            if (done === total || now - lastReport >= 100) {
                announce(done);
                lastReport = now;
            }
            if (done < total && now - last >= 32) {
                await new Promise<void>(resolve => window.setTimeout(resolve,0));
                last = Date.now();
            }
        },
    };
}

type Undo = () => Promise<void>;

async function run(rows: readonly BatchRow[], actions: Map<number, ArrangementPreview | Undo>, undoing: boolean,
    progress?: BatchProgress): Promise<BatchResult> {
    const result = [...rows], receipts = new Map<number, Undo>();
    const operation = progressFor(progress,actions.size);
    let stopped = '', done = 0;
    for (const [index, action] of actions) {
        const {path} = rows[index];
        if (!stopped && !undoing && operation.stopped()) stopped = 'Not attempted';
        if (stopped) {
            result[index] = {path, status:'skipped', reason:stopped};
            continue;
        }
        try {
            if (typeof action === 'function') await action();
            else receipts.set(index, await action.apply());
            result[index] = {path, status:undoing ? 'undone' : 'written'};
        } catch (error) {
            result[index] = failure(path, error);
            if (result[index].status === 'uncertain') stopped = 'Stopped because a change couldn’t be confirmed. Check ' + path + ' before continuing.';
        }
        await operation.step(++done);
    }
    Object.freeze(result);
    if (!receipts.size) return {rows:result};
    let used = false;
    return {rows:result, async undo(report?: BatchProgress) {
        if (used) throw new DocumentIssue('You already used this Undo.');
        used = true;
        return run(result, new Map([...receipts].reverse()), true, report);
    }};
}

export async function previewBatch(plugin: LibraryPlugin, kind: DocumentKind, files: readonly TFile[],
    body: string, alive: () => boolean, progress?: BatchProgress): Promise<BatchPreview> {
    const batch = new ArrangementBatch();
    const eligible = new Set(eligibleNotes(plugin, kind));
    const selected = [...new Set(files)].map(file => ({file, path:progress?.originalPaths?.get(file) ?? file.path}));
    const plans = new Map<number, ArrangementPreview>();
    const rows: BatchRow[] = [];
    const operation = progressFor(progress,selected.length);
    if (selected.length > 1) batch.beginPreview(plugin.app,selected.map(item => item.path));
    for (const {file, path} of selected) {
        if (operation.stopped()) throw new DocumentIssue('Preview canceled. No notes changed.');
        try {
            if (!eligible.has(file) || file.path !== path || !alive()) throw new DocumentIssue('Library couldn’t confirm this selection. Choose the note again.');
            const plan = await planForNote(plugin, kind, file, body, alive, batch);
            const {before, after, preserved, changes} = plan;
            if (plan.path !== path) throw new DocumentIssue('The note moved. Choose it again.');
            if (before !== after) plans.set(rows.length, plan);
            rows.push({path, before, after, preserved, changes, status:before === after ? 'unchanged' : 'ready'});
        } catch (error) {
            rows.push(failure(path, error));
        }
        await operation.step(rows.length);
    }
    if (operation.stopped()) throw new DocumentIssue('Preview canceled. No notes changed.');
    if (selected.length > 1) {
        const stale = batch.finishPreview(plugin.app);
        for (const [i,row] of rows.entries()) if (row.status !== 'skipped' && stale.has(row.path)) {
            plans.delete(i);
            rows[i] = {path:row.path, status:'skipped', reason:'A note that links here changed. Preview again.'};
        }
    }
    for (const row of rows) Object.freeze(row);
    let used = false;
    return {rows:Object.freeze(rows), async apply(report?: BatchProgress) {
        if (used) throw new DocumentIssue('You already used this preview. Preview again.');
        used = true;
        return run(rows, plans, false, report);
    }};
}
