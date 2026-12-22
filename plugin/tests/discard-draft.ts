import {expect} from 'vitest';

export function discardDraft(): void {
    const discard = document.querySelector<HTMLButtonElement>('.library-confirm-sheet button.mod-warning');
    expect(discard?.textContent).toBe('Discard changes');
    discard!.click();
}
