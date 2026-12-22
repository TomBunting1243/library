import {MarkdownView, type App, type TFile, type WorkspaceLeaf} from 'obsidian';
import {moveToTrash} from './trash';
import {withoutBom} from './note-bom';

export interface HubChange {file: TFile; path: string; before: string; after: string;}

export function exactHubTarget(app: App, file: TFile, path: string, active: () => boolean): void {
    if (!active() || file.path !== path || app.vault.getFileByPath(path) !== file) throw Error('Library: the note moved or closed');
}

export function checkHubEditors(app: App, file: TFile, expected: string): void {
    const editorText = withoutBom(expected).replace(/\r\n/gu, '\n');
    for (const {view} of app.workspace.getLeavesOfType('markdown')) {
        if (view instanceof MarkdownView && view.file === file && view.getMode() === 'source' && view.editor.getValue() !== editorText) {
            throw Error('Library: the note has newer editor changes');
        }
    }
}

/** Compare the disk and open editors again inside the vault's atomic process callback. */
export async function applyHubChange(app: App, {file, path, before, after}: HubChange, active: () => boolean): Promise<void> {
    exactHubTarget(app, file, path, active);
    await app.vault.process(file, current => {
        exactHubTarget(app, file, path, active);
        checkHubEditors(app, file, current);
        if (current !== before) throw Error('Library: the note changed');
        return after;
    });
}

/** Removal only owns the postimage that was passed to create. */
export function undoHubCreation(app: App, file: TFile, path: string, expected: string, leaf: WorkspaceLeaf, back: TFile | null, active: () => boolean) {
    const check = async () => {
        exactHubTarget(app, file, path, active);
        if (await app.vault.adapter.read(path) !== expected) throw Error('Library: newer edits prevent Undo');
        exactHubTarget(app, file, path, active);
        checkHubEditors(app, file, expected);
    };
    return async () => {
        await check();
        for (const other of app.workspace.getLeavesOfType('markdown')) {
            exactHubTarget(app, file, path, active);
            if ((other.view as {file?: TFile | null}).file !== file) continue;
            if (other === leaf && back && app.vault.getFileByPath(back.path) === back) await other.openFile(back);
            else other.detach();
        }
        await check();
        await moveToTrash(app, file);
    };
}
