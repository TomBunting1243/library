import {MarkdownView, Notice, type App, type TFile} from 'obsidian';
import {openBookFolderNote} from './book-folder-replacement';
import type {BookFolderScope} from './book-folder-scope';
import {addBookHighlight} from './book-highlight';
import {finishModal, type FinishScreen} from './finish-sheet';
import {DraftModal} from './draft-guard';
import {resolveProperty} from './props';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {toastMessage, undoToast} from './undo-toast';

function checkEditors(app: App, file: TFile, before: string) {
    const normalized = (text: string) => text.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
    app.workspace.iterateAllLeaves(({view}) => {
        if (view instanceof MarkdownView && view.file === file && view.getMode() === 'source'
            && normalized(view.editor.getValue()) !== normalized(before)) {
            throw new Error('Save your edits and reopen Add highlight.');
        }
    });
}

function bookOnly(fm: Record<string, unknown>) {
    const {present} = resolveProperty(fm, 'Type');
    return present.length > 0 && present.every(name => typeof fm[name] === 'string' && fm[name].trim().toLowerCase() === 'book')
        && !isTrackingFrontmatter(fm) && !Object.hasOwn(fm, 'jack_preview_of');
}

export async function openBookHighlight(app: App, file: TFile, path: string, scope: BookFolderScope,
    alive: () => boolean, active: () => boolean, release: () => void): Promise<() => void> {
    const snapshot = await openBookFolderNote(app, file, path, scope, alive);
    const {before, frontmatter} = snapshot;
    if (!bookOnly(frontmatter)) throw new Error('Check the Book type.');
    const check = () => {
        snapshot.check();
        if (!active() || !bookOnly(app.metadataCache.getFileCache(file)?.frontmatter ?? {})) {
            throw new Error('Reopen Add highlight from this Book.');
        }
        checkEditors(app, file, before);
    };
    check();
    class Sheet extends DraftModal {
        private screen?: FinishScreen;
        private saving = false;
        private closed = false;
        private blocked = false;
        private passage = '';
        private note = '';

        onOpen(): void {
            try {check();}
            catch {this.close(); return;}
            const change = (key: 'passage' | 'note') => (value: string) => {
                if (this.closed || this.blocked || this.saving) return;
                this[key] = value;
                this.screen?.setError('');
                this.sync();
            };
            this.modalEl.addClass('library-ui');
            const screen = this.screen = finishModal(this, {}, {
                heading: 'Add highlight', icon: 'book-open', meta: path,
                title: typeof frontmatter.Title === 'string' ? frontmatter.Title : file.basename,
                groups: [[{key: 'passage', name: 'Passage', type: 'area', rows: 4, placeholder: 'Paste or type a passage', onChange: change('passage')},
                    {key: 'note', name: 'Note', placeholder: 'Optional', onChange: change('note')}]],
                primaryText: 'Save highlight', onPrimary: () => {void this.save();},
            });
            screen.root.querySelector('textarea')?.setAttribute('aria-label', 'Passage');
            screen.root.querySelector('input')?.setAttribute('aria-label', 'Note');
            this.protectDraft();
            this.sync();
            screen.root.querySelector('textarea')?.focus();
        }

        private sync() {
            this.screen?.setPrimary(this.saving ? 'Saving…' : 'Save highlight', !this.saving && !this.blocked && !!this.passage.trim());
            this.screen?.root.querySelectorAll<HTMLInputElement>('textarea, input').forEach(el => {el.readOnly = this.saving;});
        }

        private async save() {
            const visible = () => !this.closed && this.modalEl.isConnected && !this.modalEl.inert;
            if (!visible() || this.saving || this.blocked || !this.passage.trim()) return;
            this.saving = true;
            this.sync();
            let undo: () => Promise<void>;
            try {
                const validate = () => {
                    if (!visible()) throw new Error('Add highlight was closed.');
                    check();
                };
                validate();
                const after = addBookHighlight(before, this.passage, this.note);
                undo = await snapshot.replace(after, validate);
            } catch (error) {
                this.saving = false;
                if (!alive()) return;
                this.blocked = error instanceof Error && 'hasPartialWrites' in error && !!error.hasPartialWrites;
                const text = this.blocked ? 'Check ' + path + ' before saving again.' : toastMessage(error, 'Couldn’t add the passage.');
                if (visible()) {this.screen?.setError(text); this.sync();}
                else if (this.blocked) new Notice(text);
                return;
            }
            this.blocked = true;
            if (alive()) {
                try {undoToast('Highlight saved · ' + file.basename, undo, 'Undo', {active: alive});}
                catch {new Notice('Highlight saved. Undo is unavailable.');}
            }
            if (visible()) this.finishDraft();
        }

        close(): void {if (!this.saving) super.close();}
        dispose(): void {this.closed = true; this.saving = false; super.dispose();}
        onClose(): void {this.closed = true; this.screen?.destroy(); release();}
    }
    const sheet = new Sheet(app);
    sheet.open();
    return () => sheet.dispose();
}
