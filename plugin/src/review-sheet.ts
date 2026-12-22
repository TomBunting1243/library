import {ButtonComponent, MarkdownView, type App} from 'obsidian';
import {unresolvedNotePath} from './note-pane';
import {parseDocument} from 'yaml';
import {guardDraft, type DraftGuard} from './draft-guard';
import {finishModal, type FinishScreen} from './finish-sheet';
import {gameFileStamp, guardedGameFiles} from './game-folder-file';
import {splitMediaFrontmatter} from './media-frontmatter';
import {MobileTaskModal} from './mobile-sheet';
import type {ReviewTarget} from './review-command';
import {reviewContentRange, reviewSource, ReviewTableError, reviewText, setReview} from './review-order';
import {bindSheetClose, focusSheetField} from './sheet-field-focus';
import {undoToast} from './undo-toast';

const changed = () => Error('The note changed. Copy your draft before reopening.');
const editorText = (text: string) => text.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');

function inspect(target: ReviewTarget, text: string) {
    const header = /^\uFEFF?---\r?\n([\s\S]*?)^---(?:\r?\n|$)/mu.exec(text);
    if (header?.index !== 0 || /\0|\p{Cs}|\r(?!\n)|^==(?:CODEX|CLAUDE)==[ \t]*\r?$/mu.test(text)) throw changed();
    const doc = parseDocument(header[1]);
    if (doc.errors.length || doc.warnings.length) throw changed();
    const {fm} = splitMediaFrontmatter(text);
    target.check(fm);
    if (fm['Review Added'] != null && typeof fm['Review Added'] !== 'boolean') throw changed();
    const section = reviewContentRange(text);
    if (section && section.title.toLowerCase() !== 'review') throw changed();
    return reviewSource(text).value.replace(/\r\n/gu, '\n');
}

// A Vault.process comparison alone cannot see unsaved changes in a Markdown editor.
function cleanPanes(app: App, target: ReviewTarget, text: string) {
    app.workspace.iterateAllLeaves(leaf => {
        const {view} = leaf;
        if (!(view instanceof MarkdownView)) {
            if (unresolvedNotePath(leaf) === target.path) throw changed();
            return;
        }
        if (view.file?.path !== target.path) return;
        const expected = editorText(text);
        if (view.file !== target.file || editorText(view.getViewData()) !== expected ||
            view.getMode() === 'source' && editorText(view.editor.getValue()) !== expected) throw changed();
    });
}

// The host can evict the cache while processing the edit. Only the readback
// may wait for missing metadata. A changed role or identity always stops it.
async function publishReview(app: App, target: ReviewTarget, before: string, after: string, verify: () => void, undo = false) {
    let offered = false;
    const check = () => target.check(undefined, undo, offered);
    const files = guardedGameFiles(app.vault, check);
    const stamp = await files.publish(target, before, after, () => {
        if (offered) throw changed();
        verify();
        offered = true;
    }, undo ? 'restore' : 'save', changed);
    try {
        if (!check()) {
            for (const delay of [16, 32, 64, 128, 256]) {
                await new Promise<void>(resolve => window.setTimeout(resolve, delay));
                if (check()) break;
            }
            target.check(undefined, undo);
            if (await files.read(target) !== after) throw changed();
        }
        files.checkStamp(target.file, stamp, changed);
        target.check(undefined, undo);
        return stamp;
    } catch (cause) {
        throw Object.assign(Error('Could not verify the review.', {cause}), {hasPartialWrites:true});
    }
}

export async function openReviewSheet(app: App, target: ReviewTarget) {
    const {file, path} = target;
    const original = gameFileStamp(file);
    const gameError = target.kind === 'game' ? (await import('./game-library-edits')).gameReviewError : undefined;
    const files = guardedGameFiles(app.vault, () => target.check());
    const before = await files.read(target);
    const initial = inspect(target, before);
    const current = () => {
        files.checkStamp(file, original, changed);
        cleanPanes(app, target, before);
    };
    current();
    class ReviewSheet extends MobileTaskModal {
        private screen!: FinishScreen;
        private area!: HTMLTextAreaElement;
        private cancel!: ButtonComponent;
        private release?: () => void;
        private busy = false;
        private guard?: DraftGuard;
        private closed = false;
        private blocked = false;

        onOpen() {
            try {current();} catch {this.finish(); undoToast('The note changed. Open the review again.'); return;}
            this.modalEl.addClass('library-ui');
            this.screen = finishModal(this, {}, {
                heading: 'Edit review', title: file.basename, year: /\((\d{4})\)$/u.exec(file.basename)?.[1],
                icon: {movie:'film', book:'book-open', game:'gamepad-2'}[target.kind],
                review: {name:'Review', key:'review', rows:8, value:initial, onChange: () => {
                    if (!this.blocked) this.screen.setError('');
                    this.sync();
                }},
                primaryText:'Save', onPrimary: () => {void this.save();},
            });
            this.area = this.screen.settings.review.settingEl.querySelector('textarea')!;
            const actions = this.contentEl.querySelector<HTMLElement>('.library-finish-actions')!;
            this.cancel = new ButtonComponent(actions).setButtonText('Cancel').onClick(() => this.close());
            actions.prepend(this.cancel.buttonEl);
            this.release = bindSheetClose(this.modalEl);
            this.guard = guardDraft(this, 'review');
            this.sync();
            focusSheetField(this.area);
        }

        private sync() {
            this.area.readOnly = this.busy;
            this.cancel.setDisabled(this.busy);
            const error = gameError?.(this.area.value);
            if (error && !this.blocked) this.screen.setError(error);
            this.screen.setPrimary(this.busy ? 'Saving…' : 'Save',
                !this.busy && !this.blocked && !error && reviewText(this.area.value) !== initial);
        }

        close() {
            if (this.busy || this.guard?.confirming || this.closed) return;
            if (this.guard) this.guard.dismiss(() => this.finish());
            else this.finish();
        }

        private finish() {this.closed = true; super.close();}
        onClose() {this.closed = true; this.guard?.dispose(); this.release?.(); this.screen?.destroy();}

        private async save() {
            if (this.busy || this.blocked || this.guard?.confirming || this.closed || !this.modalEl.isConnected || this.modalEl.inert) return;
            const value = this.area.value;
            if (reviewText(value) === initial) return;
            const error = gameError?.(value);
            if (error) {this.screen.setError(error); return;}
            this.busy = true;
            this.sync();
            const verify = () => {
                current();
                if (this.closed || !this.modalEl.isConnected || this.area.value !== value) throw changed();
            };
            try {
                verify();
                const after = setReview(before, value, path);
                if (inspect(target, after) !== reviewText(value) || after === before) throw changed();
                const saved = await publishReview(app, target, before, after, verify);
                const restore = guardedGameFiles(app.vault, () => target.check(undefined, true));
                const verifyUndo = () => {
                    restore.checkStamp(file, saved, changed);
                    cleanPanes(app, target, after);
                };
                this.finish();
                undoToast(file.basename + ' · review saved', async () => {
                    verifyUndo();
                    await publishReview(app, target, after, before, verifyUndo, true);
                });
            } catch (error) {
                this.blocked = error instanceof Error && 'hasPartialWrites' in error;
                this.screen.setError(this.blocked ? 'Couldn’t verify the save. Copy your draft and check the note.'
                    : error instanceof ReviewTableError ? error.message
                    : 'Couldn’t save this review. Check the Markdown or copy your draft before reopening.');
                this.busy = false;
                this.sync();
            }
        }
    }
    new ReviewSheet(app).open();
}
