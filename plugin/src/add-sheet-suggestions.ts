interface Sheet {
    modalEl: HTMLElement;
    picker?: {root: HTMLElement; input: HTMLInputElement};
    render?: (this: Sheet) => void;
}

/** Compact Back deliberately leaves the text field unfocused. Listen after
 * the step's own click so we only return to a button the picker has restored. */
function bindManualReturn(modal: HTMLElement, root: HTMLElement, signal: AbortSignal) {
    let trigger: HTMLButtonElement | undefined;
    const manual = (button: HTMLButtonElement) => button.hasClass('jp-secondary') && button.textContent === 'Add without lookup';
    modal.addEventListener('click', event => {
        const button = (event.target as Element).closest?.('button');
        if (!button) return;
        if (root.contains(button)) {
            trigger = root.hidden && manual(button) ? button : undefined;
            return;
        }
        // Back to title opens another step and leaves the picker hidden.
        if (!trigger || root.hidden || !button.hasClass('jp-back') || button.isConnected) return;
        const target = trigger;
        trigger = undefined;
        // Keyboard and assistive activation have no click count or pointer type.
        const doc = root.ownerDocument;
        if (event.detail || event.pointerType || event.defaultPrevented || doc.activeElement !== doc.body) return;
        if (target.isConnected && modal.contains(root) && root.contains(target) && manual(target) && !target.disabled
            && !target.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]')) target.focus({preventScroll: true});
    }, {signal});
}

/** JackPicker keeps focus on the input and rebuilds its option buttons on
 * navigation, typing and remote refresh. Mirror that selection, never pick it. */
function bindSearch(sheet: Sheet) {
    const picker = sheet.picker;
    if (!picker?.input || !sheet.modalEl.contains(picker.root)) return;
    const {input, root} = picker;
    const list = input.parentElement?.querySelector<HTMLElement>(':scope > .jp-suggest[role="listbox"]');
    const win = input.ownerDocument.defaultView;
    if (!win || !list || !root.contains(input)) return;
    const events = new win.AbortController();
    const {signal} = events;
    if (root.hasClass('is-compact')) bindManualReturn(sheet.modalEl, root, signal);
    // The search label already has a unique id per mounted source.
    const searchName = input.getAttribute('aria-labelledby')!;
    list.id = searchName + '-suggestions';
    const listName = input.ownerDocument.createElement('span');
    listName.id = list.id + '-name';
    listName.hidden = true;
    listName.textContent = 'Search and filter suggestions';
    // A directly referenced hidden node names the list without catching hover
    // over every option. Keep it outside the picker's replaceable children.
    list.before(listName);
    list.setAttribute('aria-labelledby', listName.id);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', list.id);
    const options = () => list.querySelectorAll<HTMLButtonElement>(':scope > button[role="option"]');
    const sync = () => {
        const buttons = options();
        const open = !list.hidden && !root.hidden && !input.disabled && buttons.length > 0 && input.ownerDocument.activeElement === input;
        let active = '';
        buttons.forEach((button, i) => {
            button.tabIndex = -1;
            button.id = list.id + '-' + i;
            const selected = open && button.hasClass('is-active');
            button.setAttribute('aria-selected', String(selected));
            if (selected) active = button.id;
        });
        input.setAttribute('aria-expanded', String(open));
        if (active) input.setAttribute('aria-activedescendant', active);
        else input.removeAttribute('aria-activedescendant');
    };
    const observer = new win.MutationObserver(sync);
    observer.observe(list, {childList: true, attributeFilter: ['hidden']});
    observer.observe(root, {attributeFilter: ['hidden']});
    // Resolve new option ids before the originating event reaches the host.
    // The observer also covers redraws outside these input events.
    const flush = () => {if (observer.takeRecords().length) sync();};
    for (const event of ['focus', 'input', 'keydown']) input.addEventListener(event, flush, {signal});
    list.addEventListener('pointerdown', flush, {signal});
    input.addEventListener('blur', sync, {signal});
    sync();

    root.addEventListener('keydown', event => {
        if (event.isComposing || event.key !== 'Tab' || event.target !== input) return;
        if (root.hidden || input.disabled) return;
        // Collapse before JackPicker's Tab-as-accept listener runs. Leave native
        // traversal and the modal's own focus handling entirely in charge.
        list.hidden = true;
        flush();
    }, {capture: true, signal});
    return () => {
        events.abort();
        observer.disconnect();
        for (const name of ['role', 'aria-autocomplete', 'aria-controls', 'aria-expanded', 'aria-activedescendant']) input.removeAttribute(name);
        list.removeAttribute('id');
        list.removeAttribute('aria-labelledby');
        listName.remove();
        for (const button of options()) {
            for (const name of ['id', 'aria-selected', 'tabindex']) button.removeAttribute(name);
        }
    };
}

/** Changing search source replaces the whole picker inside the same sheet. */
export function bindAddSheetSuggestions(sheet: Sheet) {
    const render = sheet.render;
    if (!render || !sheet.picker) return;
    let release = bindSearch(sheet), alive = true;
    const redraw = () => {
        release?.();
        render.call(sheet);
        if (alive) release = bindSearch(sheet);
    };
    sheet.render = redraw;
    return () => {
        alive = false;
        if (sheet.render === redraw) sheet.render = render;
        release?.();
        release = undefined;
    };
}
