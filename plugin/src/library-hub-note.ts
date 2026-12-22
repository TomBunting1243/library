import {PageUndoFailure} from './undo-feedback';
import {hasHubAlias} from './hub-ownership';
import {hubMarkdown} from './hub-markdown';
import {defaultFor} from './document-defaults';
import {wishlistEnabled} from './wishlist';
import {prepareNewNote} from './document-layout';
import {moveToTrash} from './trash';
import {MarkdownView, Notice, TFile, TFolder, type App} from 'obsidian';
import {confirmAction} from './confirm-action';
import {reserveCreationPaths} from './creation-lease';
import type {Medium} from './media-lens-schemas';
import {undoToast} from './undo-toast';

class PageError extends Error {}
class PageChanged extends PageError {}

export function pageProblem(error: unknown, path: string) {
    return error instanceof PageError ? error.message : `Couldn’t verify ${path}. Check your vault before trying again.`;
}

interface HubNote {
    label: string;
    path: string;
    medium?: Medium;
    statuses: ReadonlyArray<{heading: string; status: string}>;
}

export async function offerHubNote(app: App, hub: HubNote, active: () => boolean, receiptActive: () => boolean): Promise<TFile | null> {
    try {
        const result = await runHubNote(app, hub, active, receiptActive, 'prompt');
        if (result?.status === 'changed') {
            if (receiptActive()) new Notice(hub.path + ' · ' + result.message);
            return null;
        }
        if (result?.status === 'created' && receiptActive()) {
            const {undo} = result;
            if (undo) undoToast('Created ' + hub.label + ' note', async () => {
                try {await undo();}
                catch (error) {
                    if (error instanceof PageChanged) throw new Error('Can’t undo, the note changed', {cause: error});
                    if (error instanceof PageUndoFailure) throw error;
                    throw new Error('The edits couldn’t be verified. Check the open note.', {cause: error});
                }
            }, 'Undo', {active: receiptActive});
            else new Notice(`Created ${hub.path}. Undo is unavailable because Library couldn’t verify the contents. Check the note in your vault.`);
        }
        return result?.file ?? null;
    } catch (error) {
        if (active()) new Notice(pageProblem(error, hub.path));
        return null;
    }
}

type HubResult = {status: 'existing'; file: TFile} | {status: 'created'; file: TFile; undo?: () => Promise<void>}
    | {status: 'ready'; file?: undefined} | {status: 'changed'; message: string};

export async function runHubNote(app: App, hub: HubNote, active: () => boolean, receiptActive: () => boolean,
    mode: 'prompt' | 'preview' | 'confirmed'): Promise<HubResult | null> {
    const {vault} = app, {path, label, medium, statuses} = hub;
    const parts = path.split('/');
    const name = parts.pop()!.slice(0, -3);
    const folders = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
    const parents = new Map<string, TFolder>();
    const occupied = (at: string) => new PageError(`Couldn’t create the ${label} note. ${at} is occupied. Check your vault.`);
    const checkParents = () => {
        for (const [at, folder] of parents) {
            if (folder.path !== at || vault.getAbstractFileByPath(at) !== folder) throw new PageChanged(`${at} changed. Check the folders for ${path} before trying again.`);
        }
    };
    const checkAliases = () => {
        const entries = vault.getAllLoadedFiles?.() ?? vault.getMarkdownFiles();
        if (hasHubAlias(entries, path)) throw occupied(path);
        for (const at of folders) if (hasHubAlias(entries, at)) throw occupied(at);
    };
    const target = () => {
        checkAliases();
        const entry = vault.getAbstractFileByPath(path);
        if (entry instanceof TFile && entry.path === path) return entry;
        if (entry) throw occupied(path);
        return null;
    };
    const inspectFolders = async (create: boolean) => {
        for (const at of folders) {
            checkParents();
            if (!active()) return;
            let entry = vault.getAbstractFileByPath(at);
            if (!entry) {
                const onDisk = await vault.adapter.exists(at);
                checkParents();
                if (!active()) return;
                entry = vault.getAbstractFileByPath(at);
                if (!entry && onDisk) throw occupied(at);
                if (!entry && create) {
                    checkAliases();
                    entry = await vault.createFolder(at);
                    checkParents();
                }
            }
            if (entry) {
                if (!(entry instanceof TFolder) || entry.path !== at || vault.getAbstractFileByPath(at) !== entry) throw occupied(at);
                parents.set(at, entry);
            }
        }
    };
    const onDisk = await vault.adapter.exists(path);
    if (!active()) return null;
    const existing = target();
    if (existing) return {status: 'existing', file: existing};
    if (onDisk) throw occupied(path);
    await inspectFolders(false);
    if (!active()) return null;
    const appeared = target();
    if (appeared) return {status: 'existing', file: appeared};
    const prepare = () => {
        if (!medium) return hubMarkdown(name,medium,statuses);
        try {
            // An explicit template owns its row selection. Only the stock index
            // takes its optional section directly from the current preference.
            const include = (medium === 'book' || medium === 'game') && wishlistEnabled(app) && !defaultFor(app, `${medium}-index`);
            return prepareNewNote(app, `${medium}-index`, hubMarkdown(name,medium,statuses,include), name);
        } catch {throw new PageError(`Couldn’t prepare ${path}. Check the template in Note templates.`);}
    };
    const content = prepare();
    const expected = new TextEncoder().encode(content);
    if (mode === 'preview') return {status: 'ready'};
    if (mode === 'prompt' && !await confirmAction(app, {title: `Create ${label} note?`, body: `Library will create any missing folders, then create and open ${path}.`, cta: 'Create note'})) return null;
    if (!active()) return null;

    const release = await reserveCreationPaths(app, [path]).catch(() => {
        throw new PageError(`Couldn’t create ${path} safely. Check Templater’s settings for new notes.`);
    });
    try {
        if (!active()) return null;
        checkParents();
        const afterPrompt = target();
        if (afterPrompt) return {status: 'existing', file: afterPrompt};
        if (await vault.adapter.exists(path)) {
            const synced = target();
            if (synced) return {status: 'existing', file: synced};
            throw occupied(path);
        }
        await inspectFolders(true);
        if (!active()) return null;
        checkParents();
        const occupiedOnDisk = await vault.adapter.exists(path);
        if (!active()) return null;
        checkParents();
        const beforeCreate = target();
        if (beforeCreate) return {status: 'existing', file: beforeCreate};
        if (occupiedOnDisk) throw occupied(path);

        if ((medium === 'book' || medium === 'game') && prepare() !== content) {
            throw new PageError('The index layout changed. Check the template before creating the page.');
        }
        let file: TFile;
        try { file = await vault.create(path, content); }
        catch {
            throw new PageError(`Couldn’t confirm creation of ${path}. Check your vault before trying again.`);
        }
        const requireOriginal = () => {
            checkParents();
            if (!(file instanceof TFile) || file.path !== path || vault.getFileByPath(path) !== file) throw new PageChanged(`The note at ${path} changed`);
        };
        const verifyNote = async () => {
            requireOriginal();
            const {mtime, ctime, size} = file.stat;
            const bytes = new Uint8Array(await vault.readBinary(file));
            requireOriginal();
            if (file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size ||
                bytes.length !== expected.length || !bytes.every((byte, index) => byte === expected[index])) {
                throw new PageChanged(`The contents of ${path} changed`);
            }
            return {mtime, ctime, size};
        };
        const verifyEditingBuffers = () => {
            let changed = false;
            try {
                // Include hidden, sidebar and floating leaves; disk bytes do not include pending edits.
                app.workspace.iterateAllLeaves(leaf => {
                    const view = leaf.view;
                    if (!(view instanceof MarkdownView) || view.file !== file) return;
                    const mode = view.getMode();
                    if (mode === 'preview') return;
                    if (mode !== 'source') throw Error('Unknown Markdown mode');
                    if (view.editor.getValue() !== content || view.getViewData() !== content) changed = true;
                });
            } catch {
                throw new PageError(`Edits to ${path} couldn’t be verified. Check the open note.`);
            }
            if (changed) throw new PageChanged(`The text in the editor changed. Check ${path}.`);
        };
        try {
            await verifyNote();
            requireOriginal();
        } catch {
            // Creation already succeeded. A moved note must not be offered for retry, opening or Undo.
            try {requireOriginal();}
            catch {return {status: 'changed', message: 'Page created, then moved or replaced. Check your vault before creating another page.'};}
            return {status: 'created', file};
        }
        const undo = async () => {
            if (!receiptActive()) return;
            const witness = await verifyNote();
            if (receiptActive()) {
                // No await between checking every editing buffer and starting the trash operation.
                verifyEditingBuffers();
                requireOriginal();
                if (file.stat.mtime !== witness.mtime || file.stat.ctime !== witness.ctime || file.stat.size !== witness.size) {
                    throw new PageChanged(`The contents of ${path} changed`);
                }
                try {await moveToTrash(app, file);}
                catch (error) {throw new PageUndoFailure(path, error);}
            }
        };
        return {status: 'created', file, undo};
    } finally { void release(); }
}
