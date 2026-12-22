import {Setting} from 'obsidian';
import type {FolioAppearance} from './folio-appearance';
import type {FolioAppearancePreference} from './folio-appearance-preference';

const name = 'Folio appearance';
const description = 'Obsidian follows your theme. Apple groups related controls. This choice applies to Folio and Library in this vault on this device.';
const failure = 'Applied for this session. Couldn’t confirm it was saved on this device.';

export function mountFolioAppearanceSetting(parent: HTMLElement, preference: FolioAppearancePreference): () => void {
    const row = new Setting(parent).setName(name)
        .setDesc(description);
    let disposed = false;
    let sync = () => {};
    let focusSelector = () => {};
    let showRetry = () => {};

    const report = () => {
        status.textContent = preference.unsaved === undefined ? '' : failure;
        showRetry();
    };
    const choose = (value: FolioAppearance) => {
        if (disposed) return;
        preference.choose(value);
        if (!disposed) report();
    };

    const releaseEvents: Array<() => void> = [];
    row.addDropdown(dropdown => {
        dropdown.addOption('obsidian', 'Obsidian').addOption('apple', 'Apple');
        const select = dropdown.selectEl;
        focusSelector = () => select.focus({preventScroll: true});
        select.setAttribute('aria-label', name);
        sync = () => { dropdown.setValue(preference.current()); };
        sync();
        const change = () => {
            const value = select.value;
            if (value === 'apple' || value === 'obsidian') choose(value);
        };
        select.addEventListener('change', change);
        releaseEvents.push(() => select.removeEventListener('change', change));
    });
    const status = row.controlEl.createSpan({attr: {role: 'status', 'aria-live': 'polite'}});
    row.addButton(button => {
        button.setButtonText('Try again');
        const retry = button.buttonEl;
        retry.setAttribute('data-library-action', 'retry-appearance');
        showRetry = () => {
            // A successful retry or a choice in the other plugin can remove the focused button.
            if (preference.unsaved === undefined && retry.ownerDocument.activeElement === retry) focusSelector();
            retry.hidden = preference.unsaved === undefined;
        };
        report();
        const click = () => {
            const pending = preference.unsaved;
            if (pending !== undefined && pending === preference.current()) choose(pending);
        };
        retry.addEventListener('click', click);
        releaseEvents.push(() => retry.removeEventListener('click', click));
    });
    const unsubscribe = preference.subscribe(() => {
        sync();
        report();
    });
    return () => {
        if (disposed) return;
        disposed = true;
        unsubscribe();
        for (const release of releaseEvents) release();
        row.settingEl.remove();
    };
}
