import {canonicalGoogleBooksUrl} from './book-provider-identities.ts';
import {showGoogleBooksBrand} from './google-books-brand.ts';

/** Actions belong to the displayed sheet, not a newly opened or obscured one. */
export function bookSheetVisible(modal: HTMLElement, container?: HTMLElement): boolean {
    const concealed = (el: HTMLElement | null | undefined) => {
        for (let node = el; node; node = node.parentElement) {
            if (node.hidden || node.inert || node.hasAttribute('inert') || node.classList.contains('is-hidden') || node.getAttribute('aria-hidden') === 'true') return true;
        }
        return false;
    };
    return modal.isConnected && !concealed(modal) && !concealed(container);
}

/** Use the reviewed volume ID, never an arbitrary link supplied by a provider. */
export function paintGoogleSource(parent: HTMLElement, id: string, rank?: number): void {
    const href = canonicalGoogleBooksUrl(id);
    if (!href) return;
    const source = parent.createDiv({cls: 'suggestion-note library-google-source'});
    showGoogleBooksBrand(source); source.append(source.ownerDocument.createTextNode(' '));
    const a = source.createEl('a', {text: rank ? 'Google Books result ' + rank : 'View on Google Books', attr: {href, target: '_blank', rel: 'noopener noreferrer'}});
    for (const event of ['pointerdown', 'mousedown', 'click', 'keydown'] as const)
        a.addEventListener(event, e => e.stopPropagation());
}
