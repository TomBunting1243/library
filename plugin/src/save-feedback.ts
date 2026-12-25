import {setIcon} from 'obsidian';
import {libraryMotionReduced} from './motion-preference';

type SaveKind = 'add' | 'log';
const pulses = new WeakMap<Document, () => void>();

// A popout can lose its timer or DOM facilities while it is closing.
function bestEffort(effect: () => void): void {
    try {effect();} catch { /* Presentation must never turn a completed write into a failure. */ }
}

/** A visual companion to the existing save receipt, never a prerequisite for navigation. */
export function showSavedPulse(doc: Document, kind: SaveKind): void {
    try {
        clearSavedPulse(doc);
        const win = doc.defaultView;
        if (!win || win.closed || !doc.body) return;
        const reduced = libraryMotionReduced(doc);
        const badge = doc.createElement('span');
        const mark = doc.createElement('span');
        badge.className = 'library-saved-pulse';
        badge.classList.toggle('is-still', reduced);
        badge.setAttribute('aria-hidden', 'true');
        mark.className = 'library-saved-mark';
        bestEffort(() => setIcon(mark, 'check'));
        if (!mark.hasChildNodes()) mark.textContent = '✓';
        badge.append(mark, kind === 'add' ? 'Added' : 'Logged');

        let timer: number | undefined;
        const clear = () => {
            if (pulses.get(doc) !== clear) return;
            pulses.delete(doc);
            bestEffort(() => badge.remove());
            bestEffort(() => win.removeEventListener('pagehide', clear));
            bestEffort(() => win.clearTimeout(timer));
        };
        pulses.set(doc, clear);
        doc.body.append(badge);
        win.addEventListener('pagehide', clear);
        timer = win.setTimeout(clear, 1000);
        if (!reduced && doc.body.classList.contains('is-mobile')) {
            // Mobile WebViews may omit or deny vibration, even after a real tap.
            bestEffort(() => {win.navigator.vibrate?.(12);});
        }
    } catch {
        clearSavedPulse(doc);
    }
}

export function clearSavedPulse(doc: Document): void {
    pulses.get(doc)?.();
}
