import type {App, TAbstractFile} from 'obsidian';

/** The 1.11 API resolves without a value. Since 1.15.1 a failed system
 * trash can resolve to false. Never claim Undo or try a harder delete. */
export async function moveToTrash(app: App, file: TAbstractFile): Promise<void> {
    const result: unknown = await app.fileManager.trashFile(file);
    if (result === false) throw new Error('Library couldn’t move the item to Trash. Check it before trying again.');
}
