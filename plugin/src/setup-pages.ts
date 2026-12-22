import type {App} from 'obsidian';
import {verifiedHub} from './hub-ownership';
import {pageProblem, runHubNote} from './library-hub-note';
import {hubDefinition, MEDIA_LIBRARIES} from './library-nav';
import {undoToast, type Toast} from './undo-toast';

export interface SetupPage {
    path: string;
    status: 'ready' | 'existing' | 'blocked' | 'created' | 'changed' | 'failed' | 'cancelled';
    message?: string;
}

type Receipt = {path: string; undo: () => Promise<void>};

async function inspectPage(app: App, path: string, active: () => boolean, batch?: {receipts: Receipt[]; receiptActive: () => boolean}): Promise<SetupPage> {
    const cancelled: SetupPage = {path, status: 'cancelled'};
    if (!active()) return cancelled;
    const hub = MEDIA_LIBRARIES.find(item => item.path === path);
    if (!hub) return {path, status: 'blocked', message: 'Choose a Library page.'};
    try {
        const statuses = hub.medium ? hubDefinition(hub.medium).statuses : [];
        const result = await runHubNote(app, {...hub, statuses}, active, batch?.receiptActive ?? active, batch ? 'confirmed' : 'preview');
        if (!result) return cancelled;
        if (result.status === 'changed') return {path, ...result};
        if (result.status === 'created') {
            if (!result.undo) return {path, status: 'created', message: 'Undo is unavailable. Library couldn’t verify the contents of this page. Check the note in your vault.'};
            batch?.receipts.push({path, undo: result.undo});
            return {path, status: 'created'};
        }
        if (!active()) return cancelled;
        if (result.status === 'existing') {
            const text = await app.vault.read(result.file);
            if (!active()) return cancelled;
            if (!verifiedHub(app, result.file, path, text)) {
                return {path, status: 'blocked', message: 'Another note already uses this path.'};
            }
        }
        return {path, status: result.status};
    } catch (error) {
        return {path, status: batch ? 'failed' : 'blocked', message: pageProblem(error, path)};
    }
}

export async function previewSetupPages(app: App, active: () => boolean): Promise<SetupPage[]> {
    return Promise.all(MEDIA_LIBRARIES.map(hub => inspectPage(app, hub.path, active)));
}

/** Only called by the confirmation control. Re-evaluate each canonical destination before writing. */
export async function createSetupPages(app: App, paths: readonly string[], active: () => boolean, receiptActive: () => boolean,
    onToast?: (toast: Toast) => void): Promise<SetupPage[]> {
    const receipts: Receipt[] = [], results: SetupPage[] = [];
    const current = () => active() && receiptActive();
    for (const path of new Set(paths)) {
        const page = await inspectPage(app, path, current);
        results.push(page.status === 'ready' ? await inspectPage(app, path, current, {receipts, receiptActive}) : page);
    }
    if (receipts.length && receiptActive()) {
        const count = results.filter(page => page.status === 'created' || page.status === 'changed').length;
        const label = count === receipts.length ? (count === 1 ? 'Created 1 page' : `Created ${count} pages`)
            : `Created ${count} pages · Undo available for ${receipts.length}`;
        const toast = undoToast(label, async () => {
            const kept: string[] = [];
            for (const receipt of receipts) {
                if (!receiptActive()) return;
                try {await receipt.undo();}
                catch {kept.push(receipt.path);}
            }
            if (kept.length) throw Error('Couldn’t undo creation of ' + kept.join(', ') + '. Check your vault.');
        }, 'Undo', {active: receiptActive});
        onToast?.(toast);
    }
    return results;
}
