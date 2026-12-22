import {MarkdownView, type App, type TFile} from 'obsidian';
import {withoutBom} from './note-bom';

export const UNSAVED_EDITOR = 'This note has unsaved changes in another editor. Save or discard them there, then try again.';
export const NEWER_EDITOR = 'Couldn’t undo. This note has newer changes.';

const visibleText = (text: string) => withoutBom(text).replace(/\r\n/gu, '\n');

// Read each live editor at the point of publication. Preview panes may lag behind
// disk, and normalization here must never affect the raw bytes owned by Undo.
export function editorsAgree(app: App, file: TFile, current: string): boolean {
    for (const {view} of app.workspace?.getLeavesOfType?.('markdown') ?? []) {
        if (!(view instanceof MarkdownView) || view.file !== file || view.getMode() !== 'source') continue;
        if (!view.editor || visibleText(view.editor.getValue()) !== visibleText(current)) return false;
    }
    return true;
}
