import {libraryMotionReduced, onLibraryMotionChange} from './motion-preference';

/** Decorative effects overlay an already correct resting state. Cancel exposes it immediately. */
export async function animateDecoration(el: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions): Promise<void> {
    if (libraryMotionReduced(el) || !el.animate) return;
    const animation = el.animate(frames, options);
    if (!animation) return;
    const stop = onLibraryMotionChange(el, reduced => {if (reduced) {stop(); animation.cancel();}});
    try {await animation.finished;} catch { /* Detached and cancelled effects both settle. */ }
    finally {stop();}
}

/** Interruptible CSS fallback timer. Never use for interaction or Undo deadlines. */
export function afterMotion(el: HTMLElement, duration: number, done: () => void): () => void {
    const win = el.ownerDocument.defaultView;
    if (!win || libraryMotionReduced(el)) {done(); return () => {};}
    const finish = () => {
        if (finished) return;
        finished = true;
        win.clearTimeout(timer);
        stop();
        done();
    };
    let finished = false;
    const timer = win.setTimeout(finish, duration);
    const stop = onLibraryMotionChange(el, reduced => {if (reduced) finish();});
    return finish;
}

const pending = new WeakMap<HTMLElement, () => void>();
export function motionClass(el: HTMLElement, name: string, duration = 400): void {
    pending.get(el)?.();
    if (!el.ownerDocument.defaultView || libraryMotionReduced(el)) return;
    el.classList.add(name);
    const finish = afterMotion(el, duration, () => {
        el.classList.remove(name);
        el.removeEventListener('animationend', finish);
        pending.delete(el);
    });
    pending.set(el, finish);
    el.addEventListener('animationend', finish);
}

const scrolling = new WeakMap<Document, () => void>();
export function scrollLibraryElement(el: HTMLElement, options: ScrollIntoViewOptions): void {
    const doc = el.ownerDocument;
    scrolling.get(doc)?.();
    const jump = () => el.scrollIntoView?.({...options, behavior: 'instant'});
    if (libraryMotionReduced(el)) return jump();
    el.scrollIntoView?.({...options, behavior: 'smooth'});
    const win = doc.defaultView;
    if (!win) return;
    const clear = (event?: Event) => {
        // A sibling pane's scrollend cannot settle this jump.
        if (event && event.target !== doc &&
            !(event.target as Node | null)?.contains(el)) return;
        stop();
        win.clearTimeout(timer);
        doc.removeEventListener('scrollend', clear, true);
        scrolling.delete(doc);
    };
    const stop = onLibraryMotionChange(el, reduced => {if (reduced) {clear(); if (el.isConnected) jump();}});
    const timer = win.setTimeout(clear, 1200);
    scrolling.set(doc, clear);
    doc.addEventListener('scrollend', clear, true);
}
