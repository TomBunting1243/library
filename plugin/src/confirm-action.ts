import {MobileModal} from './mobile-sheet';

import {ButtonComponent, type App} from 'obsidian';

export interface ConfirmCopy {title: string; body: string; cta: string; discard?: {cancel: string}}
export class ConfirmActionModal extends MobileModal {
    private answered = false;
    constructor(app: App, private readonly copy: ConfirmCopy, private readonly answer: (yes: boolean) => void) {super(app);}
    onOpen(): void {
        this.setTitle(this.copy.title); this.modalEl.addClass('library-confirm-sheet');
        this.contentEl.createEl('p', {text: this.copy.body});
        const buttons = this.contentEl.createDiv({cls: 'modal-button-container'});
        const cancel = new ButtonComponent(buttons).setButtonText(this.copy.discard?.cancel ?? 'Cancel').onClick(() => this.close());
        const primary = new ButtonComponent(buttons).setButtonText(this.copy.cta).onClick(() => {
            if (this.answered || this.modalEl.inert) return;
            this.answered = true;
            if (!this.copy.discard) this.answer(true);
            this.close();
        });
        if (this.copy.discard) {
            primary.buttonEl.classList.add('mod-warning');
            // Mobile presentation reparents this footer just after onOpen.
            queueMicrotask(() => {if (cancel.buttonEl.isConnected && !this.modalEl.inert) cancel.buttonEl.focus({preventScroll:true});});
        } else primary.setCta();
    }
    onClose(): void {
        this.contentEl.empty();
        // Wait for the parent sheet to be resumed before restoring its field or closing it.
        if (this.copy.discard) queueMicrotask(() => this.answer(this.answered));
        else if (!this.answered) this.answer(false);
    }
}
/** Resolves true only when the CTA is pressed; Esc, Cancel or clicking away resolve false. */
export function confirmAction(app: App, copy: ConfirmCopy): Promise<boolean> {
    return new Promise(resolve => new ConfirmActionModal(app, copy, resolve).open());
}
