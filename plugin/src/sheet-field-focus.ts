/** A sheet can live in a phone sidebar or a popout. An early tap or Tab always wins. */
export function focusSheetField(field: HTMLInputElement | HTMLTextAreaElement | null | undefined,
    select = false, current?: () => boolean): void {
    if (!field) return;
    const doc = field.ownerDocument, initial = doc.activeElement;
    doc.defaultView?.setTimeout(() => {
        if (!field.isConnected || field.ownerDocument !== doc || field.closest('[inert], [hidden]')
            || doc.activeElement !== initial || initial === field || current?.() === false) return;
        field.focus({preventScroll: true});
        if (select && doc.activeElement === field) field.select();
    }, 0);
}

// An Obsidian modal can redirect both ends of native Tab navigation to Close,
// after focus already visited the workspace. Handle only the two boundary keys.
export function bindSheetClose(root: HTMLElement): () => void {
    const releaseClose = bindCloseIcon(root);
    const doc = root.ownerDocument, win = doc.defaultView;
    if (!win || !root.matches('.modal.library-finish-modal, .modal.jp-modal.jp-sheet')) return releaseClose;
    const dialog = root.closest('dialog, [role="dialog"], [role="alertdialog"]');
    if (!dialog || dialog.getAttribute('aria-modal') !== 'true') return releaseClose;
    const skip = '[inert], [hidden], [aria-hidden="true"], .library-sheet-suspended';
    const shown = (node: HTMLElement) => {
        if (node.closest(skip)) return false;
        for (let el: HTMLElement | null = node; el; el = el.parentElement) {
            const style = win.getComputedStyle(el);
            if (el.inert || style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return false;
        }
        return true;
    };
    const tab = (event: KeyboardEvent) => {
        if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey ||
            event.metaKey || win.closed || !root.isConnected || root.ownerDocument !== doc || doc.defaultView !== win ||
            root.closest('dialog, [role="dialog"], [role="alertdialog"]') !== dialog || dialog.getAttribute('aria-modal') !== 'true' ||
            (typeof activeDocument !== 'undefined' && activeDocument !== doc) ||
            (typeof activeWindow !== 'undefined' && activeWindow !== win)) return;
        const active = doc.activeElement;
        if (!active || event.target !== active || active.closest('.modal') !== root || !shown(root)) return;
        const stack = [...doc.querySelectorAll<HTMLElement>('.modal, dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]')];
        if (stack.filter(shown).at(-1) !== root) return;
        // Recompute after each change of step, including buttons enabled by a failed save.
        // Stable sorting preserves document order for equal positive and ordinary tab stops.
        const selector = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]';
        const stops = [...root.querySelectorAll<HTMLElement>(selector)].filter(el =>
            (el.tabIndex >= 0 || (!el.hasAttribute('tabindex') && el.isContentEditable && !el.parentElement?.isContentEditable)) &&
            !el.matches(':disabled, [disabled], input[type="hidden"]') && !el.closest('.is-disabled, [aria-disabled="true"]'));
        const rank = (el: HTMLElement) => el.tabIndex > 0 ? el.tabIndex : Number.MAX_SAFE_INTEGER;
        stops.sort((a, b) => rank(a) - rank(b));
        const available = (el: HTMLElement) =>
            (typeof doc.elementFromPoint !== 'function' || el.getClientRects().length > 0) && shown(el);
        const first = stops.find(available), last = stops.reverse().find(available);
        if (!first || !last || active !== (event.shiftKey ? first : last)) return;
        if (typeof doc.elementFromPoint === 'function') {
            const box = active.getBoundingClientRect();
            if (!box.width || !box.height || !active.contains(doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))) return;
        }
        const target = event.shiftKey ? last : first;
        target.focus();
        if (doc.activeElement !== target) return;
        event.preventDefault();
        event.stopPropagation();
    };
    root.addEventListener('keydown', tab);
    return () => {
        root.removeEventListener('keydown', tab);
        releaseClose();
    };
}

/** Supply keyboard access only for an unclaimed host close icon. The host still owns dismissal. */
function bindCloseIcon(root: HTMLElement): () => void {
    const isClose = (el: HTMLElement) => el.matches('.modal-close-button') ||
        (el.matches('.modal-header-button') && !!el.querySelector('svg.lucide-x'));
    const buttons = [...root.querySelectorAll<HTMLElement>(':scope > .modal-close-button, :scope > .modal-header-button')].filter(isClose);
    const close = buttons[0];
    if (buttons.length !== 1 || !close.matches('div, span') || close.textContent?.trim() ||
        close.matches('[role], [aria-label], [aria-labelledby], [title], [tabindex], [contenteditable]') ||
        close.querySelector('button, a, input, select, textarea, [tabindex], [role="button"]')) return () => {};
    const attrs = [['role', 'button'], ['aria-label', 'Close'], ['tabindex', '0']];
    for (const [key, value] of attrs) close.setAttribute(key, value);
    let released = false, activating = false;
    const keydown = (event: KeyboardEvent) => {
        if (released || activating || event.target !== close || event.defaultPrevented || event.repeat || event.isComposing ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.key !== 'Enter' && event.key !== ' ')) return;
        const doc = root.ownerDocument, win = doc.defaultView;
        if (!win || win.closed || !close.isConnected || close.parentElement !== root || doc.activeElement !== close ||
            !isClose(close) || close.matches('[aria-labelledby], [title], [contenteditable], .is-disabled') ||
            attrs.some(([key, value]) => close.getAttribute(key) !== value) ||
            close.closest('[disabled], [aria-disabled="true"], [hidden], [inert], [aria-hidden="true"], .library-sheet-suspended')) return;
        const visible = (el: HTMLElement) => {
            const style = win.getComputedStyle(el);
            return !el.inert && style.display !== 'none' && style.visibility === 'visible' && style.opacity !== '0';
        };
        const shown = (node: HTMLElement) => {
            for (let el: HTMLElement | null = node; el; el = el.parentElement) if (!visible(el)) return false;
            return true;
        };
        if (!shown(close)) return;
        const stack = [...doc.querySelectorAll<HTMLElement>('.modal')].filter(el =>
            !el.closest('[hidden], [inert], [aria-hidden="true"]') && shown(el));
        if (stack.length && stack[stack.length - 1] !== root) return;
        if (typeof doc.elementFromPoint === 'function') {
            const box = close.getBoundingClientRect();
            if (!box.width || !box.height || !close.contains(doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))) return;
        }
        event.preventDefault();
        event.stopPropagation();
        activating = true;
        try {close.click();} finally {activating = false;}
    };
    close.addEventListener('keydown', keydown);
    return () => {
        if (released) return;
        released = true;
        close.removeEventListener('keydown', keydown);
        for (const [key, value] of attrs) if (close.getAttribute(key) === value) close.removeAttribute(key);
    };
}
