import {MobileModal} from './mobile-sheet';

/** Native close, Escape, backdrop and the mobile swipe all call close(). */
export abstract class MetadataUpdateModal extends MobileModal {
    private saving = false;

    close(): void {
        if (!this.saving) super.close();
    }

    /** A writer may already have consumed the preview even if it rejects. */
    protected async commitUpdate(status: HTMLElement, write: () => Promise<void>, cancel?: HTMLButtonElement): Promise<void> {
        if (this.saving || this.modalEl.inert || !this.modalEl.isConnected) return;
        this.saving = true;
        if (cancel) cancel.disabled = true;
        status.setText('Saving…');
        try {
            await write();
        } catch (error) {
            this.saving = false;
            if (cancel) cancel.disabled = false;
            const reason = error instanceof Error && error.message ? error.message : 'Couldn’t update this title.';
            status.setText(reason + ' Reopen the title to check before trying again.');
            status.tabIndex = -1;
            status.focus();
            return;
        }
        this.saving = false;
        this.close();
    }
}
