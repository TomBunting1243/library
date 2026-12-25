import {setIcon} from 'obsidian';
import {libraryMotionReduced} from './motion-preference';

type SaveKind = 'add' | 'log';

// A popout can lose its DOM facilities while it is closing.
function bestEffort(effect: () => void): void {
    try {effect();} catch { /* Presentation must never turn a completed write into a failure. */ }
}

/** Respect hidden receipt owners without mistaking the opening fade for absence. */
function visibleReceipt(target: HTMLElement, win: Window): boolean {
    if (!target.isConnected || target.closest('[hidden],[inert]')) return false;
    if (typeof target.checkVisibility === 'function') {
        let visible: boolean | undefined;
        bestEffort(() => {visible = target.checkVisibility({checkVisibilityCSS: true, visibilityProperty: true});});
        if (visible === false) return false;
        if (visible === true) return true;
    }
    // Older WebViews lack checkVisibility; display:none is not inherited,
    // so checking the receipt's own computed style alone would miss its owner.
    for (let node: Element | null = target; node; node = node.parentElement) {
        const style = win.getComputedStyle(node);
        if (style.display === 'none' || style.contentVisibility === 'hidden') return false;
        if (node === target && (style.visibility === 'hidden' || style.visibility === 'collapse')) return false;
    }
    return true;
}

/**
 * Decorate an existing, verified save receipt. Its owner is still responsible for
 * rendering/discarding that receipt; this helper never owns the receipt's lifetime.
 */
export function pulseSavedReceipt(target: HTMLElement, kind: SaveKind): void {
    bestEffort(() => {
        const doc = target.ownerDocument;
        const win = doc.defaultView;
        if (!win || win.closed || !visibleReceipt(target, win)) return;
        const reduced = libraryMotionReduced(doc);
        const existing = target.matches('.library-toast-icon.is-done');
        const mark = existing ? target : doc.createElement('span');
        if (existing) {
            // Restart a prior effect without adding another icon to the native receipt.
            mark.removeAttribute('data-library-saved-receipt');
            void mark.offsetWidth;
        } else {
            mark.className = 'library-saved-receipt-mark';
            mark.setAttribute('aria-hidden', 'true');
            bestEffort(() => setIcon(mark, 'check'));
            // A CSS check gives the same visual result even without the native icon,
            // and does not introduce another text node into the receipt's label.
            const prior = target.querySelector(':scope > .library-saved-receipt-mark');
            if (prior) prior.replaceWith(mark);
            else target.prepend(mark);
        }
        mark.classList.toggle('library-saved-receipt-still', reduced);
        mark.dataset.librarySavedReceipt = kind;
        if (!reduced && doc.body?.classList.contains('is-mobile')) {
            // Mobile WebViews may omit or deny vibration, even after a real tap.
            bestEffort(() => {win.navigator.vibrate?.(12);});
        }
    });
}
