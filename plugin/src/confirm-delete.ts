import {moveToTrash} from './trash';
import {MobileModal} from './mobile-sheet';


import {ButtonComponent, Notice, type App, type TFile} from 'obsidian';
import {ProductionEdits} from './production-edits';
import {captureBookFolderScope, checkCurrentBookFolder, isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import type {BookFolderLogOptions} from './book-folder-log';
import {splitMediaFrontmatter} from './media-frontmatter';
import {captureMediaWrite, requiresScopedTitle} from './media-edit-scope';

const deleteError = (error: unknown) => {
    new Notice(error instanceof Error ? error.message : 'Couldn’t move the note to Trash');
};

export class ConfirmDeleteModal extends MobileModal {
    private done = false;
    private closed = false;
    constructor(app: App, private readonly file: TFile, private readonly onConfirm: (active: () => boolean) => Promise<void>,
        private readonly allowed: () => boolean = () => true) {super(app);}
    open(): void {
        // MobileModal can resume this open after a previous sheet has closed.
        if (!this.closed && this.allowed()) super.open();
    }
    // Dismissal wins immediately, even when the native close waits for an exit animation.
    close(): void {this.closed = true; super.close();}
    whenClosed(): Promise<void> {this.closed = true; return super.whenClosed();}
    onOpen(): void {
        this.setTitle('Delete note?'); this.modalEl.addClass('library-confirm-sheet');
        this.contentEl.createEl('p', {text: `“${this.file.basename}” moves to the trash.`});
        const buttons = this.contentEl.createDiv({cls: 'modal-button-container'});
        new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => this.close());
        const del = new ButtonComponent(buttons).setButtonText('Delete');
        if (typeof del.setDestructive === 'function') del.setDestructive();
        else del.buttonEl.addClass('mod-warning'); // Obsidian 1.11 and 1.12.
        del.onClick(() => {
            if (this.done || this.closed) return; this.done = true;
            return this.onConfirm(() => !this.closed).catch(deleteError).finally(() => this.close());
        });
    }
    onClose(): void {this.closed = true; this.contentEl.empty();}
}
export function confirmDelete(app: App, file: TFile, books?: BookFolderLogOptions): void {
    const {vault} = app, path = file.path, active = ProductionEdits.sessionGuard(app);
    if (path.split('/').some(part => part.toLowerCase() === 'resume_session.md')) return;
    const edit = captureMediaWrite(app, file, books?.readSelection);
    const cachedBook = () => isScopedBookNote(app.metadataCache.getFileCache(file)?.frontmatter ?? {});
    const wasBook = books && cachedBook();
    let scope: BookFolderScope | undefined;
    let preimage: string | undefined;
    const allowed = (fresh?: Record<string, unknown>) => {
        if (!active() || books?.alive() === false || file.path !== path || vault.getFileByPath(path) !== file
            || requiresScopedTitle(path, books?.readSelection) || !edit(fresh, preimage)) return false;
        if (wasBook && (!cachedBook() || fresh && !isScopedBookNote(fresh))) return false;
        if (!wasBook && !(fresh && isScopedBookNote(fresh))) return true;
        if (!scope || !isScopedBookPath(path, scope)) return false;
        try {checkCurrentBookFolder(vault, scope); return true;}
        catch {return false;} // The selected Books folder moved or expired.
    };
    const check = (fresh?: Record<string, unknown>) => {
        if (!allowed(fresh)) {
            throw Error('Library: the note moved or the action expired · reopen Delete');
        }
    };
    const open = async () => {
        if (books) {
            try {scope = captureBookFolderScope(vault, books.readSelection);}
            catch { /* Other media remain available when the Books folder is unconfirmed. */ }
        }
        check();
        const source = books ? await import('./book-folder-replacement') : undefined;
        check();
        const before = source ? await source.readScopedBookBytes(vault, file) : undefined;
        check();
        preimage = before;
        const fresh = before === undefined ? undefined : splitMediaFrontmatter(before).fm;
        check(fresh);
        const book = fresh && isScopedBookNote(fresh);
        if (book && !scope) throw Error('Library: selected Books folder is unavailable');
        const note = book && scope && source ? await source.openBookFolderNote(app, file, path, scope, () => {
            check(); return true;
        }) : undefined;
        if (note && note.before !== before) throw Error('Library: the note changed · reopen Delete');
        check(fresh);
        new ConfirmDeleteModal(app, file, async visible => {
            check(fresh);
            note?.check();
            if (source && before !== await source.readScopedBookBytes(vault, file)) {
                throw Error('Library: the note changed · reopen Delete');
            }
            if (!visible()) return;
            note?.check();
            // The exact second read still matches the parsed preimage.
            check(fresh);
            await moveToTrash(app, file);
        }, () => allowed(fresh)).open();
    };
    void open().catch(deleteError);
}
