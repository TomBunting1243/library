import {libraryMotionReduced, onLibraryMotionChange} from './motion-preference';
import {animateDecoration} from './motion-runtime';
import type {Plugin} from 'obsidian';








const COUNT = 'library-count';
/** Art that already has its own load state (the Bases covers, a page hero) is left to it. */
const OWN_FADE = '.has-art, .fp-hero, .is-loading';
const QUIET_MS = 200;
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** "1,284" → {before: '', digits: 1284, group: ',', after: ''}; "· 5 watches" keeps its words. Null when there is no whole number to count. */
export function parseCount(text: string): {before: string; value: number; group: string; after: string} | null {
    const match = /^(\D*)(\d{1,3}(?:([,.\u00a0\u202f '\u2019])\d{3})*|\d+)(\D*)$/u.exec(text);
    if (!match) return null;
    const value = Number((match[2] ?? '').replace(/\D/gu, ''));
    if (!Number.isSafeInteger(value)) return null;
    return {before: match[1] ?? '', value, group: match[3] ?? '', after: match[4] ?? ''};
}

export function formatCount(value: number, group: string): string {
    const digits = String(value);
    return group ? digits.replace(/\B(?=(\d{3})+$)/gu, group) : digits;
}

function countUp(element: HTMLElement, win: Window): void {
    const parsed = parseCount(element.textContent ?? '');
    if (!parsed || parsed.value < 2 || element.childElementCount) return;
    const animation = element.getAnimations().find(item => (item as CSSAnimation).animationName === COUNT);
    const effect = animation?.effect;
    if (!animation || !effect || !Number(effect.getComputedTiming().duration)) return;

    if (Number(win.getComputedStyle(element).getPropertyValue('--library-entering')) !== 1) return;
    const paint = (value: number) => { element.dataset.count = parsed.before + formatCount(value, parsed.group) + parsed.after; };
    const release = onLibraryMotionChange(element, reduced => {if (reduced) done();});
    const done = () => { release(); element.classList.remove('is-counting-up'); delete element.dataset.count; };
    paint(0);
    element.classList.add('is-counting-up');
    const frame = () => {
        const progress = effect.getComputedTiming().progress;
        if (!element.classList.contains('is-counting-up') || !element.isConnected || animation.playState === 'finished' || animation.playState === 'idle' || progress === null || progress === undefined || progress >= 1) { done(); return; }
        paint(Math.round(parsed.value * easeOut(progress)));
        win.requestAnimationFrame(frame);
    };
    win.requestAnimationFrame(frame);
}

function fadeIn(image: HTMLImageElement, win: Window): void {
    if (image.closest(OWN_FADE) || !image.closest('.library-ui') || typeof image.animate !== 'function') return;
    const duration = Number.parseFloat(win.getComputedStyle(image).getPropertyValue('--fv-motion-base'));
    if (!duration) return;
    void animateDecoration(image, [{opacity: 0}, {opacity: 1}], {duration, easing: 'cubic-bezier(.2, .8, .2, 1)'});
}

export function installMotion(plugin: Pick<Plugin, 'registerDomEvent'>, doc: Document): void {
    const win = doc.defaultView;
    if (!win) return;
    let quietUntil = 0;
    const busy = () => { quietUntil = win.performance.now() + QUIET_MS; };
    const quiet = () => win.performance.now() < quietUntil;
    plugin.registerDomEvent(doc, 'scroll', busy, {capture: true, passive: true});
    plugin.registerDomEvent(doc, 'keydown', busy, {capture: true});
    plugin.registerDomEvent(doc, 'animationstart', event => {
        if (event.animationName === COUNT && event.target instanceof win.HTMLElement && !quiet() && !libraryMotionReduced(doc)) countUp(event.target, win);
    }, {capture: true});
    // load does not bubble; a capturing listener on the document still sees every image.
    plugin.registerDomEvent(doc, 'load' as keyof DocumentEventMap, event => {
        if (event.target instanceof win.HTMLImageElement && !quiet() && !libraryMotionReduced(doc)) fadeIn(event.target, win);
    }, {capture: true});
}
