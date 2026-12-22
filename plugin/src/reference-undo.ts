import type {App, TFile} from 'obsidian';
import {keepBom, sameNoteText} from './note-bom';
import {checkHubEditors} from './native-hub-write';

export interface ReferenceSnapshot {readonly path: string; text: string;}

function verifyTarget(app: App, file: TFile, path: string, current: string): void {
    if (file.path !== path || app.vault.getFileByPath(path) !== file) throw new RefusedWrite('The page moved. Open it and try again.');
    if (app.workspace) checkHubEditors(app, file, current);
}

/** Only the values seen and produced under the file lock belong to this operation. */
export async function changeReference(app: App, file: TFile, update: (text: string) => string,
    line: string, expected?: ReferenceSnapshot): Promise<(() => Promise<void>) | null> {
    const path = expected?.path ?? file.path;
    let before = '', after = '';
    if (file.path !== path || app.vault.getFileByPath(path) !== file) throw new RefusedWrite('The page moved. Open it and try again.');
    await refusing(() => app.vault.process(file, current => {
        verifyTarget(app, file, path, current);
        if (expected && !sameNoteText(current, expected.text)) throw new RefusedWrite('The page changed. Check it and try again.');
        before = current;
        after = update(current);
        return after;
    }), line);
    if (before === after) return null;
    if (expected) expected.text = after;
    return () => restoreReferenceBytes(app, file, before, after, path);
}


export class RefusedWrite extends Error {}
/** Runs a reference page's properties write; a refusal from the writer becomes one plain line that names the page. */
export async function refusing<T>(work: () => Promise<T>, line: string): Promise<T> {
    try {return await work();}
    catch (error) {throw error instanceof RefusedWrite ? error : new RefusedWrite(line, {cause: error});}
}
/** The line to show for a failed reference write: the refusal's own words, or `fallback` for anything else. */
export const refusalLine = (error: unknown, fallback: string): string => error instanceof RefusedWrite ? error.message : fallback;



export async function restoreReferenceBytes(app: App, file: TFile, before: string, after: string, path = file.path): Promise<void> {
    const changed = () => new Error('Can’t undo, the note changed');
    if (file.path !== path || app.vault.getFileByPath(path) !== file) throw changed();
    // Throwing inside the callback writes nothing.
    await app.vault.process(file, current => {
        if (file.path !== path || app.vault.getFileByPath(path) !== file || !sameNoteText(current, after)) throw changed();
        if (app.workspace) checkHubEditors(app, file, current);
        return keepBom(current, before);
    });
}
