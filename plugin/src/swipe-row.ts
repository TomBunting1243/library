import {libraryMotionReduced, onLibraryMotionChange} from './motion-preference';
import {setIcon} from 'obsidian';

export type SwipePhase = 'waiting' | 'dragging' | 'armed' | 'abandoned';
export const SWIPE_EDGE = 24;

/** Pure: what a touch has become. */
export function swipePhase(dx: number, dy: number, width: number, locked: boolean): SwipePhase {
    if (!locked) {
        if (Math.hypot(dx, dy) < 10) return 'waiting';
        if (dx <= 0 || Math.abs(dx) <= 1.5 * Math.abs(dy)) return 'abandoned';
    }
    return dx >= width * 0.4 ? 'armed' : 'dragging';
}

export const swipeOffset = (dx: number, width: number): number => {
    const arm = width * 0.4;
    return Math.max(0, dx <= arm ? dx : arm + (dx - arm) / 3);
};

/** Wires one row. The current watched state is read when the drag locks. */
export function swipeRow(row: HTMLElement, options: {watched(): boolean; commit(): void}): void {
    const win = row.ownerDocument.win;
    let start: {x: number; y: number; id: number} | null = null;
    let phase: SwipePhase = 'abandoned', width = 0, layer: HTMLElement | null = null;
    let stopMotion: (() => void) | undefined;
    let reduced = false, returning: number | undefined;
    let swallow: ((event: MouseEvent) => void) | null = null;
    let swallowTimer: number | undefined;
    const clearLayer = () => {
        stopMotion?.(); stopMotion = undefined;
        win.clearTimeout(returning);
        row.removeEventListener('transitionend', ended);
        layer?.remove(); layer = null;
        row.classList.remove('is-swiping', 'is-swipe-returning', 'is-swipe-reduced');
        row.style.removeProperty('transform');
    };
    const ended = (event: TransitionEvent) => {if (event.target === row && event.propertyName === 'transform') clearLayer();};
    const guardClick = () => {
        if (swallow) row.removeEventListener('click', swallow, true);
        win.clearTimeout(swallowTimer);
        swallow = event => {event.preventDefault(); event.stopImmediatePropagation(); row.removeEventListener('click', swallow!, true); swallow = null;};
        row.addEventListener('click', swallow, {capture: true, once: true});
        swallowTimer = win.setTimeout(() => {if (swallow) row.removeEventListener('click', swallow, true); swallow = null;}, 400);
    };
    const cancelMultiple = (event: TouchEvent) => {if (event.touches.length !== 1) finish(false);};
    const finish = (commit: boolean) => {
        row.ownerDocument.removeEventListener('touchstart', cancelMultiple, true);
        delete row.dataset.ignoreSwipe;
        start = null;
        const locked = phase === 'dragging' || phase === 'armed';
        const armed = phase === 'armed';
        phase = 'abandoned';
        if (!locked) return;
        guardClick();
        stopMotion?.(); stopMotion = undefined;
        if (reduced || libraryMotionReduced(row)) clearLayer();
        else {
            row.classList.add('is-swipe-returning');
            row.style.removeProperty('transform');
            row.addEventListener('transitionend', ended);
            returning = win.setTimeout(clearLayer, 240);
            stopMotion = onLibraryMotionChange(row, skip => {if (skip) clearLayer();});
        }
        if (commit && armed) options.commit();
    };
    row.addEventListener('touchstart', event => {
        if (event.touches.length !== 1) {finish(false); return;}
        if (start) return;
        clearLayer();
        const touch = event.touches[0];
        if (touch.clientX < SWIPE_EDGE) return;
        row.dataset.ignoreSwipe = 'true';
        start = {x: touch.clientX, y: touch.clientY, id: touch.identifier};
        width = row.getBoundingClientRect().width;
        phase = 'waiting';
        row.ownerDocument.addEventListener('touchstart', cancelMultiple, {capture: true, passive: true});
    }, {passive: true});
    row.addEventListener('touchmove', event => {
        if (!start || phase === 'abandoned') return;
        if (event.touches.length !== 1 || event.touches[0].identifier !== start.id) {finish(false); return;}
        const touch = event.touches[0], dx = touch.clientX - start.x, dy = touch.clientY - start.y;
        const locked = phase === 'dragging' || phase === 'armed';
        const next = swipePhase(dx, dy, width, locked);
        if (next === 'waiting' || next === 'abandoned') {phase = next; return;}
        event.preventDefault();
        if (!locked) {
            const parent = row.parentElement;
            if (!parent) {finish(false); return;}
            reduced = libraryMotionReduced(row);
            const watched = options.watched();
            layer = parent.createDiv();
            layer.className = 'library-ep-swipe' + (watched ? ' is-unwatch' : '');
            layer.style.top = `${row.offsetTop}px`;
            layer.style.height = `${row.offsetHeight}px`;
            const icon = layer.createSpan();
            setIcon(icon, watched ? 'circle' : 'circle-check');
            layer.createSpan().textContent = watched ? 'Unwatched' : 'Watched';
            parent.appendChild(layer);
            row.classList.add('is-swiping');
            const staticFeedback = () => {
                reduced = true;
                row.style.removeProperty('transform');
                row.classList.add('is-swipe-reduced');
                layer?.classList.add('is-swipe-reduced');
            };
            // Keep the current answer still until release even if motion is restored.
            if (reduced) staticFeedback();
            else stopMotion = onLibraryMotionChange(row, skip => {if (skip) staticFeedback();});
        }
        if ((phase === 'armed') !== (next === 'armed')) win?.navigator.vibrate?.(100);
        phase = next;
        layer?.classList.toggle('is-armed', phase === 'armed');
        if (!reduced) row.style.transform = `translateX(${swipeOffset(dx, width)}px)`;
    }, {passive: false});
    row.addEventListener('touchend', event => {
        const tracked = start;
        const final = tracked && Array.from(event.changedTouches).find(touch => touch.identifier === tracked.id);
        const locked = phase === 'dragging' || phase === 'armed';
        if (tracked && final && locked) phase = swipePhase(final.clientX - tracked.x, final.clientY - tracked.y, width, true);
        finish(event.touches.length === 0 && Boolean(final) && locked);
    });
    row.addEventListener('touchcancel', () => finish(false));
}
