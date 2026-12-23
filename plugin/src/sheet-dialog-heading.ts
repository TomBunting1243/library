// Obsidian uses aria-label as a pointer tooltip. Name the dialog from its
// visible heading instead, without changing an existing native dialog name.
let headingSerial = 0;

export function linkSheetHeading(dialog: HTMLElement, heading: HTMLElement) {
    if (dialog.hasAttribute('aria-label') || dialog.hasAttribute('aria-labelledby')
        || !dialog.contains(heading) || !heading.textContent?.trim()) return;
    let id = heading.id;
    const assigned = !id;
    if (assigned) {
        do {id = 'library-sheet-title-' + ++headingSerial;} while (dialog.ownerDocument.getElementById(id));
        heading.id = id;
    }
    dialog.setAttribute('aria-labelledby', id);
    return {heading, id, release: () => {
        if (dialog.getAttribute('aria-labelledby') === id) dialog.removeAttribute('aria-labelledby');
        if (assigned && heading.id === id && !dialog.getAttribute('aria-labelledby')?.split(/\s+/u).includes(id)) heading.removeAttribute('id');
    }};
}
