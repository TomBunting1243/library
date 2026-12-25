import {afterEach, expect, it, vi} from 'vitest';
import {clearRecentChanges, showToast, type ToastHost} from '../src/undo-toast';
import * as feedback from '../src/save-feedback';
import {installObsidianDom} from './obsidian-mock';

installObsidianDom();
afterEach(() => {clearRecentChanges(); document.body.replaceChildren();});
function host(): ToastHost {
    const containerEl = document.body.createDiv(), messageEl = containerEl.createDiv();
    return {containerEl, messageEl, hide: () => containerEl.remove()};
}

it('integrates Log feedback in the receipt retaining the exact existing Undo action', async () => {
    const run = vi.fn(), pulse = vi.spyOn(feedback, 'pulseSavedReceipt');
    const receipt = showToast('Title watched', [{text: 'Undo', run, done: 'Undone'}], {create: host});
    const label = receipt.host.messageEl!.querySelector('.library-toast-label') as HTMLElement;
    const undo = receipt.host.messageEl!.querySelector('button')!;
    receipt.pulseSaved!('log', document);
    expect(pulse).toHaveBeenCalledExactlyOnceWith(label, 'log');
    expect(label.querySelector('[data-library-saved-receipt]')).toBeTruthy();
    expect(receipt.host.messageEl!.querySelector('button')).toBe(undo);
    expect(label.textContent).toBe('Title watched');
    receipt.pulseSaved!('log', document);
    expect(pulse).toHaveBeenCalledOnce();
    undo.click();
    await vi.waitFor(() => expect(receipt.host.messageEl!.textContent).toBe('Undone'));
    receipt.pulseSaved!('log', document);
    expect(run).toHaveBeenCalledOnce();
    expect(pulse).toHaveBeenCalledOnce();
});

it.each(['hidden','superseded','closed','settled','foreign document','unavailable host'] as const)('ignores a %s receipt without animating any other notice', state => {
    let live = true;
    const pulse = vi.spyOn(feedback, 'pulseSavedReceipt');
    const receipt = showToast('Title watched', [], {create: host, active: () => live});
    if (state === 'hidden') receipt.hide();
    if (state === 'superseded') showToast('Different save', [], {create: host});
    if (state === 'closed') live = false;
    if (state === 'settled') receipt.done();
    if (state === 'unavailable host') receipt.host.messageEl!.replaceChildren();
    receipt.pulseSaved!('log', state === 'foreign document' ? document.implementation.createHTMLDocument() : document);
    expect(pulse).not.toHaveBeenCalled();
});
