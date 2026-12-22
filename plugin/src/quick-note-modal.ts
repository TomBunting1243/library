import type {PlaylistWriteScope} from './playlist-write-scope';
import {UNSAVED_EDITOR} from './editor-write-guard';
import {DraftModal} from './draft-guard';


import {ButtonComponent, Notice, TextAreaComponent, type App,type TFile} from 'obsidian';
import {readQuickNote,writeQuickNote} from './quick-note-text';
import {ProductionEditCancelledError, type ProductionEdits} from './production-edits';

const refusalStatus = new WeakMap<HTMLElement, HTMLSpanElement>();

function isActiveDocument(doc: Document): boolean {
    const win = doc.defaultView;
    return Boolean(win && !win.closed && typeof activeWindow !== 'undefined' && activeWindow === win &&
        typeof activeDocument !== 'undefined' && activeDocument === doc);
}

interface QuickNoteOwner {
    document: Document;
    canOpen(): boolean;
    refuse(): void;
}

/** Bind the request to the invoking control before a read or other deferred work. */
export function captureQuickNoteOwner(invoking?: HTMLElement): QuickNoteOwner | undefined {
    if (!invoking) return undefined;
    const document = invoking.ownerDocument;
    const connected = () => invoking.isConnected && invoking.ownerDocument === document;
    refusalStatus.get(invoking)?.remove();
    return {
        document,
        canOpen() {
            if (connected() && isActiveDocument(document)) return true;
            this.refuse();
            return false;
        },
        refuse() {
            if (!connected()) return;
            const status = refusalStatus.get(invoking) ?? document.createElement('span');
            status.setAttribute('data-library-quick-note-refusal', '');
            status.setAttribute('role', 'status');
            invoking.after(status);
            status.textContent = 'Quick note couldn’t open in this window. Try again here.';
            refusalStatus.set(invoking, status);
        },
    };
}

export class QuickNoteModal extends DraftModal {
    private value: string;
    private submitted=false;
    private saving=false;
    private uncopied?: HTMLTextAreaElement;
    private focusFrame=0;
    constructor(app: App, private readonly title: string, initial: string,
        private readonly commit: (text: string, visible: () => boolean) => Promise<unknown>,
        private readonly owner?: QuickNoteOwner) {super(app); this.value = initial;}
    private readonly ownsShell = () => {
        const doc = this.owner?.document;
        return !doc || [this.containerEl, this.modalEl, this.titleEl, this.contentEl].every(el => el.ownerDocument === doc);
    };
    private canPresent(): boolean {
        if (this.owner && !this.owner.canOpen()) return false;
        if (this.ownsShell()) return true;
        this.owner?.refuse();
        return false;
    }
    open(): void {
        if (this.canPresent()) super.open();
    }
    // Mobile dismissal makes the sheet inert immediately, before the animation detaches it.
    // Only the pending edit uses this lifetime. A completed edit must remain undoable.
    private readonly visible = () => this.modalEl.isConnected && !this.modalEl.inert && this.ownsShell();
    // Scoped Book planning can throw before returning a promise. Start it immediately
    // and route both kinds of failure through the same draft recovery handler.
    private readonly save = async (value: string) => this.commit(value, this.visible);
    onOpen(): void {
        if (!this.canPresent()) {
            this.shouldRestoreSelection = false;
            this.dispose();
            return;
        }

        this.setTitle('Quick note');
        this.titleEl.createSpan({cls: 'library-modal-context', text: this.title});
        this.modalEl.addClass('library-finish-modal', 'library-quick-note-modal', 'library-ui');
        const area = new TextAreaComponent(this.contentEl).setValue(this.value).setPlaceholder('What do you want to remember?').onChange(value => {this.value = value;});
        area.inputEl.rows = 4; area.inputEl.addClass('library-quick-note-input');
        const input = area.inputEl;
        input.setAttribute('aria-label', 'Quick note');
        const buttons = this.contentEl.createDiv({cls: 'modal-button-container library-finish-actions'});
        this.protectDraft('Quick note');
        const run = () => {
            // Each open owns one preimage. Even a rejected save consumes that attempt.
            if (this.draftGuard?.confirming || this.submitted || !this.visible()) return;
            this.submitted = this.saving = true;
            input.readOnly = true;
            primary.setDisabled(true);
            void this.save(this.value).then(() => this.finishDraft(), (error: unknown) => {
                this.saving = false;
                if (!this.visible()) {
                    if (!(error instanceof ProductionEditCancelledError)) new Notice(error instanceof Error ? error.message : "Couldn't confirm the save. Check the note.");
                    return;
                }
                this.uncopied = input;
                this.modalEl.setAttribute('data-sheet-swipe-ignore', '');
                const status = this.contentEl.createDiv({attr: {role: 'status'}});
                status.id = 'library-quick-note-' + crypto.randomUUID();
                input.after(status);
                input.setAttribute('aria-describedby', status.id);
                status.setText(error instanceof Error && error.message === UNSAVED_EDITOR ? UNSAVED_EDITOR : "Couldn't confirm the save. Copy or discard your draft, then reopen the note to check it.");
                const discard = new ButtonComponent(buttons).setButtonText('Discard draft').onClick(() => {
                    this.uncopied = undefined;
                    this.value = '';
                    this.close();
                });
                primary.buttonEl.before(discard.buttonEl);
                primary.setButtonText('Copy draft').setDisabled(false);
                action = () => {
                    if (!this.visible() || primary.buttonEl.disabled) return;
                    primary.setDisabled(true);
                    const manual = () => {
                        if (!this.visible()) return;
                        primary.setDisabled(false);
                        status.setText('Draft selected. Copy it manually, then discard this draft and reopen the note to check it.');
                        input.focus();
                        input.select();
                    };
                    try {
                        const clipboard = input.ownerDocument.defaultView?.navigator.clipboard;
                        if (!clipboard?.writeText) {manual(); return;}
                        void clipboard.writeText(input.value).then(() => {
                            if (!this.visible()) return;
                            this.uncopied = undefined;
                            this.modalEl.removeAttribute('data-sheet-swipe-ignore');
                            status.setText('Draft copied. Reopen the note to check it before trying again.');
                            discard.setButtonText('Close');
                            discard.buttonEl.focus();
                        }, manual);
                    } catch {manual();}
                };
                input.focus();
            });
        };
        let action = run;
        const primary = new ButtonComponent(buttons).setButtonText('Save').setCta().onClick(() => action());
        // ⌘↵ saves (Return stays a new line).
        this.scope.register(['Mod'], 'Enter', evt => {evt.preventDefault(); run(); return false;});
        const win=this.modalEl.ownerDocument.defaultView;
        this.focusFrame=win?.requestAnimationFrame(()=>{
            this.focusFrame=0;
            if (this.draftGuard?.confirming || !this.visible() || !input.isConnected) return;
            if (this.owner && (input.ownerDocument !== this.owner.document || !isActiveDocument(this.owner.document))) return;
            input.focus({preventScroll:true});
        })??0;
    }
    close(): void {
        if (this.saving) return;
        if (this.uncopied && this.visible()) {this.uncopied.focus(); return;}
        if (this.submitted) this.finishDraft();
        else super.close();
    }
    dispose(): void {
        this.uncopied = undefined;
        this.saving = false;
        super.dispose();
    }
    onClose(): void {this.uncopied = undefined;if(this.focusFrame)this.modalEl.ownerDocument.defaultView?.cancelAnimationFrame(this.focusFrame);this.focusFrame=0;this.contentEl.empty();}
}

/** The existing native UI; guarded Markdown/property save and exact Notice Undo. */
export async function openQuickNote(app:App,file:TFile,title:string,edits:ProductionEdits,active?:()=>boolean,checkPreimage?:(text:string)=>void,owner?:QuickNoteOwner,playlist?:PlaylistWriteScope):Promise<void>{
    if (owner && !owner.canOpen()) return;
    if(active?.()===false)throw new ProductionEditCancelledError();
    const before=playlist?await app.vault.adapter.read(file.path):await app.vault.read(file);
    if (owner && !owner.canOpen()) return;
    if(active?.()===false)throw new ProductionEditCancelledError();
    checkPreimage?.(before);
    const initial=readQuickNote(before);
    new QuickNoteModal(app,title,initial.value,(value,visible)=>saveQuickNote(app,file,title,edits,value,before,active,text=>{
        checkPreimage?.(text);
        if(!visible())throw new ProductionEditCancelledError();
    },playlist),owner).open();
}

export async function saveQuickNote(app:App,file:TFile,title:string,edits:ProductionEdits,value:string,before?:string,runtimeActive?:()=>boolean,checkPreimage?:(text:string)=>void,playlist?:PlaylistWriteScope):Promise<unknown>{
    if(runtimeActive?.()===false)throw new ProductionEditCancelledError();
    before??=playlist?await app.vault.adapter.read(file.path):await app.vault.read(file);
    if(runtimeActive?.()===false)throw new ProductionEditCancelledError();
    checkPreimage?.(before);
    const after=writeQuickNote(before,value);
    if(after===before)return undefined;
    if(app.vault.getFileByPath(file.path)!==file)throw Error('Library: the note moved; reopen Quick note');
    const doc={file,before,after,validate:checkPreimage},label=`${title} · quick note saved`,options=runtimeActive?{guard:runtimeActive}:undefined;
    return playlist?edits.replacePlaylist(playlist,doc,label,undefined,options):edits.replace([doc],label,undefined,options);
}
