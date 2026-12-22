interface Step {root: HTMLElement; close: (this: Step) => void;}
interface Sheet {modalEl: HTMLElement; showStep?: (this: Sheet, spec: unknown) => Step;}

/** JackPicker owns aria-checked, the selected style and the draft. Its original
 * click is the only selection action, including when using the keyboard. */
function bindGroup(group: HTMLElement, root: HTMLElement) {
    const radios = [...group.querySelectorAll<HTMLButtonElement>(':scope > button.jp-chip[role="radio"]')];
    const original = radios.map(button => button.getAttribute('tabindex'));
    const enabled = (button: HTMLButtonElement) => !button.matches(':disabled, [aria-disabled="true"], [hidden], [aria-hidden="true"]') && !button.inert;
    const selected = (button: HTMLButtonElement) => button.getAttribute('aria-checked') === 'true';
    const active = () => {
        for (let node: HTMLElement | null = group; node; node = node.parentElement) {
            if (node.hidden || node.inert || node.matches('[inert], [aria-disabled="true"], [aria-hidden="true"]')) return false;
            if (node === root) return root.isConnected;
        }
        return false;
    };
    const sync = () => {
        const choices = radios.filter(enabled);
        const stop = choices.find(selected) ?? choices[0];
        for (const button of radios) button.tabIndex = button === stop ? 0 : -1;
    };
    const keydown = (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !active()) return;
        const choices = radios.filter(enabled);
        const index = choices.findIndex(button => button === event.target);
        if (index < 0) return;
        let next: HTMLButtonElement;
        switch (event.key) {
            case 'ArrowRight': case 'ArrowDown': next = choices[(index + 1) % choices.length]; break;
            case 'ArrowLeft': case 'ArrowUp': next = choices[(index + choices.length - 1) % choices.length]; break;
            case 'Home': next = choices[0]; break;
            case 'End': next = choices[choices.length - 1]; break;
            case ' ': next = choices[index]; break;
            default: return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (!selected(next)) next.click();
        if (active() && enabled(next)) next.focus();
    };
    sync();
    group.addEventListener('click', sync);
    group.addEventListener('keydown', keydown);
    // A save can temporarily disable the choices. Never move focus or change a
    // draft on a status change, even when the selected option becomes disabled.
    const Observer = group.ownerDocument.defaultView?.MutationObserver;
    const observer = Observer && new Observer(sync);
    observer?.observe(group, {subtree: true, attributeFilter: ['disabled', 'aria-disabled', 'hidden', 'aria-hidden', 'inert', 'aria-checked']});
    return () => {
        observer?.disconnect();
        group.removeEventListener('click', sync);
        group.removeEventListener('keydown', keydown);
        radios.forEach((button, i) => {
            if (original[i] === null) button.removeAttribute('tabindex');
            else button.setAttribute('tabindex', original[i]);
        });
    };
}

/** Hook only steps created by this enrolled sheet. Back closes the old step
 * before invoking its own callback, which may synchronously open a new one. */
export function bindAddSheetRadios(sheet: Sheet) {
    const show = sheet.showStep;
    if (typeof show !== 'function') return;
    let release: (() => void) | undefined;
    const showStep = (spec: unknown) => {
        const step = show.call(sheet, spec);
        const group = step.root.querySelector<HTMLElement>('.jp-choice[role="radiogroup"][aria-label="Add to"]');
        if (!group || !sheet.modalEl.contains(group)) return step;
        const unbind = bindGroup(group, sheet.modalEl);
        const close = step.close;
        const closeStep = () => {dispose(); close.call(step);};
        const dispose = () => {
            if (step.close === closeStep) step.close = close;
            unbind();
            if (release === dispose) release = undefined;
        };
        release = dispose;
        step.close = closeStep;
        return step;
    };
    sheet.showStep = showStep;
    return () => {
        if (sheet.showStep === showStep) sheet.showStep = show;
        release?.();
    };
}
