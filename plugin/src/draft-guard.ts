import {ConfirmActionModal} from './confirm-action';
import type {Modal} from 'obsidian';
import {MobileModal} from './mobile-sheet';

const discardCopy = {
    name: 'This name has unsaved changes.',
    'Quick note': 'This Quick note has unsaved changes.',
    search: 'This search has an unsaved name.',
    list: 'This list has unsaved changes.',
    review: 'This review has unsaved changes.',
    activity: 'This entry has unsaved changes.',
    date: 'This date has unsaved changes.',
    dates: 'These dates have unsaved changes.',
    session: 'This session has unsaved changes.',
};
type DraftKind = keyof typeof discardCopy;
export interface DraftGuard {
    readonly confirming: boolean;
    dismiss(close: () => void): void;
    dispose(): void;
}

function formState(root: HTMLElement): string {
    return JSON.stringify([...root.querySelectorAll<HTMLInputElement>('textarea, input, select, .checkbox-container, [role="switch"]')]
        .map(el => el.matches('input[type=checkbox],input[type=radio]') ? el.checked
            : el.matches('textarea,input,select') ? [el.value, el.validity.badInput]
            : el.getAttribute('aria-checked') ?? el.classList.contains('is-enabled')));
}

/** Enroll after the controls have their initial values. Compare at dismissal so
 * reverting a field and silent programmatic changes both work. */
export function guardDraft(owner: Modal, kind: DraftKind, dirty?: () => boolean): DraftGuard {
    const root = owner.contentEl;
    if (!dirty) {
        const initial = formState(root);
        dirty = () => formState(root) !== initial;
    }
    let prompt: ConfirmActionModal | undefined, disposed = false;
    let last: HTMLInputElement | HTMLTextAreaElement | undefined;
    const remember = (event: Event) => {
        const field = event.target as HTMLInputElement;
        if (field.matches('textarea,input')) last = field;
    };
    const block = (event: Event) => {
        if (prompt) {event.preventDefault(); event.stopImmediatePropagation();}
    };
    root.addEventListener('focusin', remember);
    owner.modalEl.addEventListener('click', block, true);
    owner.modalEl.addEventListener('keydown', block, true);
    return {
        get confirming() {return !!prompt;},
        dispose() {
            disposed = true;
            root.removeEventListener('focusin', remember);
            owner.modalEl.removeEventListener('click', block, true);
            owner.modalEl.removeEventListener('keydown', block, true);
            prompt?.dispose();
            prompt = undefined;
        },
        dismiss(close) {
            if (prompt) return;
            if (disposed || !dirty()) {close(); return;}
            const field = last?.isConnected ? last : root.querySelector('textarea');
            const start = field?.selectionStart, end = field?.selectionEnd, direction = field?.selectionDirection;
            const scroll = [root, ...root.querySelectorAll<HTMLElement>('*')].filter(el => el.scrollTop || el.scrollLeft || el === root || el === field)
                .map(el => ({el, top: el.scrollTop, left: el.scrollLeft}));
            prompt = new ConfirmActionModal(owner.app, {
                title: 'Discard changes?', body: discardCopy[kind],
                cta: 'Discard changes', discard: {cancel: 'Keep editing'},
            }, discard => {
                prompt = undefined;
                if (disposed || !owner.modalEl.isConnected) return;
                if (discard) {close(); return;}
                if (field?.isConnected) {
                    field.focus({preventScroll:true});
                    if (start != null && end != null) field.setSelectionRange(start, end, direction ?? undefined);
                }
                for (const {el, top, left} of scroll) {el.scrollTop = top; el.scrollLeft = left;}
            });
            prompt.open();
        },
    };
}

/** Normal close (including native Escape, backdrop and swipe) goes through one gate.
 * A committed result or a handoff that retains the draft uses finishDraft. */
export class DraftModal extends MobileModal {
    protected draftGuard?: DraftGuard;
    protected protectDraft(kind: DraftKind = 'activity'): void {this.draftGuard = guardDraft(this, kind);}
    protected finishDraft(): void {this.draftGuard?.dispose(); super.close();}
    close(): void {
        if (this.modalEl.inert) return;
        if (this.draftGuard) this.draftGuard.dismiss(() => this.finishDraft());
        else super.close();
    }
    dispose(): void {this.draftGuard?.dispose(); super.dispose();}
}
