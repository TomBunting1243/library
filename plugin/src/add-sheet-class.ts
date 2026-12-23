import type {Modal} from 'obsidian';
import {linkSheetHeading} from './sheet-dialog-heading';
import {bindAddSheetRadios} from './add-sheet-radio';
import {bindAddSheetSuggestions} from './add-sheet-suggestions';
import {reportError} from './error-report';
import {bindSheetClose} from './sheet-field-focus';

/** Bug 6: the movie Add sheet's script marks itself library-add-sheet, which gives the sheet its size and the preview
 * card its 440px column; the game and book scripts never did, so their card sat in the top half. Keep the accepted
 * scripts byte-exact and add the class at the picker boundary instead. */
const NEED_CLASS = new Set(['game-add', 'book-add']);
const ADD_SHEETS = new Set(['movie-add', 'tv-add', 'book-add', 'game-add']);
type AddSheet = Pick<Modal, 'modalEl' | 'onOpen' | 'onClose'>;

/** The compact Sort and view menu takes over when the List/Posters buttons disappear. */
function bindMovieViewFocus(root: HTMLElement) {
    const doc = root.ownerDocument, win = doc.defaultView;
    if (!win || !root.matches('.jp-modal.jp-sheet')) return;
    const events = new win.AbortController();
    const {signal} = events;
    const picker = () => root.querySelector<HTMLElement>(':scope > .modal-content > .jp:not(.jp-step)');
    const unavailable = '[hidden], [inert], [aria-hidden="true"]';
    const visible = (el: HTMLElement) => {
        const {visibility, opacity} = win.getComputedStyle(el);
        return el.isConnected && !el.closest(unavailable) && el.getClientRects().length > 0 &&
            visibility !== 'hidden' && visibility !== 'collapse' && opacity !== '0';
    };
    let previous: HTMLButtonElement | undefined;
    let frame: number | undefined;
    const remember = (target: EventTarget | null) => {
        previous = target instanceof win.HTMLButtonElement && picker()?.contains(target) &&
            target.matches('.jp-bar .jp-view > button') && visible(target) ? target : undefined;
    };
    const forget = () => {previous = undefined;};
    doc.addEventListener('focusin', event => remember(event.target), {signal});
    root.addEventListener('focusout', event => {
        // Hiding the focused button can leave BODY without a destination.
        if (previous && event.target === previous && (event.relatedTarget || visible(previous))) forget();
    }, {signal});
    doc.addEventListener('pointerdown', event => {
        if (!(event.target instanceof win.Node) || !previous?.contains(event.target)) forget();
    }, {capture: true, signal});
    doc.addEventListener('keydown', event => {if (event.target !== previous) forget();}, {capture: true, signal});
    win.addEventListener('blur', forget, {signal});
    remember(doc.activeElement);

    const resize = () => {
        if (!previous || signal.aborted || frame !== undefined) return;
        const focused = previous;
        frame = win.requestAnimationFrame(() => {
            frame = undefined;
            if (signal.aborted || previous !== focused) return;
            const panel = picker();
            if (!panel?.contains(focused) || panel.closest(unavailable)) {forget(); return;}
            if (visible(focused)) return;
            forget();
            const active = doc.activeElement;
            if ((active !== doc.body && active !== focused) || !doc.hasFocus() || !visible(root) ||
                (typeof activeDocument !== 'undefined' && activeDocument !== doc) ||
                (typeof activeWindow !== 'undefined' && activeWindow !== win)) return;
            const stack = [...doc.querySelectorAll<HTMLElement>('.modal, .prompt, dialog[open]')].filter(visible);
            if (stack.at(-1) !== root) return;
            const menu = panel.querySelector<HTMLButtonElement>(':scope > .jp-bar > button.jp-tool');
            if (menu && !menu.disabled && !menu.matches(':disabled,[aria-disabled="true"]') && visible(menu)) {
                menu.focus({preventScroll: true});
            }
        });
    };
    const observer = win.ResizeObserver && new win.ResizeObserver(resize);
    observer?.observe(root);
    win.addEventListener('resize', resize, {signal});
    return () => {
        events.abort();
        observer?.disconnect();
        if (frame !== undefined) win.cancelAnimationFrame(frame);
        forget();
    };
}

/** JackPicker replaces the picker on source changes and hides it behind each
 * step. Observe only the sheet's direct panels and headings, never results. */
function bindDialog(root: HTMLElement) {
    const Observer = root.ownerDocument.defaultView?.MutationObserver;
    const content = root.querySelector<HTMLElement>(':scope > .modal-content');
    if (!Observer || !content || !root.matches('.jp-modal.jp-sheet')
        || root.matches('[role]:not([role="dialog"])')
        || root.parentElement?.closest('dialog,[role="dialog"],[role="alertdialog"]')) return;

    const ownsRole = !root.hasAttribute('role');
    const ownsModal = !root.hasAttribute('aria-modal');
    if (ownsRole) root.setAttribute('role', 'dialog');
    if (ownsModal) root.setAttribute('aria-modal', 'true');
    const hidden = '[hidden],[inert],[aria-hidden="true"]';
    const attributeFilter = ['hidden', 'inert', 'aria-hidden'];
    let name: ReturnType<typeof linkSheetHeading>;
    const sync = () => {
        observer.disconnect();
        // A native name, or one supplied by a later owner, takes precedence.
        if (root.hasAttribute('aria-label') || root.getAttribute('aria-labelledby') !== (name?.id ?? null)) {
            name?.release();
            name = undefined;
            return;
        }
        observer.observe(content, {childList: true});
        let title: HTMLElement | undefined;
        for (const panel of content.querySelectorAll<HTMLElement>(':scope > .jp')) {
            observer.observe(panel, {childList: true, attributeFilter});
            if (panel.matches(hidden)) continue;
            const head = panel.querySelector(':scope > .jp-head');
            if (!head) continue;
            observer.observe(head, {childList: true, characterData: true, subtree: true, attributeFilter: [...attributeFilter, 'id']});
            const heading = head.querySelector<HTMLElement>(panel.classList.contains('jp-step')
                ? ':scope > .jp-step-titles > h2.jp-title' : ':scope > h2.jp-title');
            if (heading && !head.matches(hidden) && !heading.matches(hidden) && !heading.parentElement?.matches(hidden)) title = heading.textContent?.trim() ? heading : undefined;
        }
        if (title !== name?.heading || (title && title.id !== name?.id)) {
            name?.release();
            name = title && linkSheetHeading(root, title);
        }
        observer.observe(root, {attributeFilter: ['aria-label', 'aria-labelledby']});
    };
    const observer = new Observer(sync);
    sync();
    return () => {
        observer.disconnect();
        name?.release();
        if (ownsModal && root.getAttribute('aria-modal') === 'true') root.removeAttribute('aria-modal');
        if (ownsRole && root.getAttribute('role') === 'dialog') root.removeAttribute('role');
    };
}

/** One owner per TemplaterCompat. A picker can replace its contents many times
 * without replacing the modal that owns the appearance. */
export class AddSheetAppearance {
    private readonly releases = new Set<() => void>();
    private disposed = false;
    constructor(private readonly bind: (root: HTMLElement) => (() => void) | undefined) {}

    enroll(sheet: AddSheet, movie = false): void {
        const root = sheet.modalEl;
        if (this.disposed || !root?.ownerDocument || typeof sheet.onClose !== 'function') return;
        if (!root.isConnected) {
            // A phone sheet can wait for the previous sheet's exit. A cancelled
            // open never calls onClose, so acquire no binding until onOpen.
            const open = sheet.onOpen;
            if (typeof open !== 'function') return;
            const onOpen = () => {
                if (sheet.onOpen === onOpen) sheet.onOpen = open;
                const result = open.call(sheet);
                if (root.isConnected) this.enroll(sheet, movie);
                return result;
            };
            sheet.onOpen = onOpen;
            return;
        }

        const close = sheet.onClose;
        let unbind: (() => void) | undefined;
        let releaseDialog: (() => void) | undefined;
        let releaseClose: (() => void) | undefined;
        let releaseRadios: (() => void) | undefined;
        let releaseSuggestions: (() => void) | undefined;
        let releaseViewFocus: (() => void) | undefined;
        const release = () => {
            if (!this.releases.delete(release)) return;
            // Movie and Game can wrap this hook again to retire pending lookups.
            if (sheet.onClose === onClose) sheet.onClose = close;
            releaseDialog?.();
            releaseClose?.();
            releaseRadios?.();
            releaseSuggestions?.();
            releaseViewFocus?.();
            try { unbind?.(); }
            catch (error) { reportError('runtime', error); }
        };
        const onClose = () => {
            try { close.call(sheet); }
            finally { release(); }
        };
        sheet.onClose = onClose;
        this.releases.add(release);
        try {
            releaseDialog = bindDialog(root);
            if (releaseDialog) releaseClose = bindSheetClose(root);
            releaseRadios = bindAddSheetRadios(sheet);
            releaseSuggestions = bindAddSheetSuggestions(sheet);
            if (movie) releaseViewFocus = bindMovieViewFocus(root);
            unbind = this.bind(root);
            if (!unbind && !releaseDialog && !releaseRadios && !releaseSuggestions && !releaseViewFocus) release();
            else if (!this.releases.has(release)) unbind?.(); // Closed during bind.
        } catch (error) {
            release();
            reportError('runtime', error);
        }
    }

    dispose(): void {
        this.disposed = true;
        for (const release of this.releases) release();
    }
}

export function withAddSheetClass<T>(picker: T, appearance?: AddSheetAppearance): T {
    if (!picker || typeof picker !== 'object' || !('openSheet' in picker) || typeof picker.openSheet !== 'function') return picker;
    const open = picker.openSheet as (app: unknown, spec: {id?: unknown}) => unknown;
    return {...picker, openSheet(app: unknown, spec: {id?: unknown}): unknown {
        const sheet = open.call(picker, app, spec) as AddSheet | undefined;
        if (!sheet || typeof spec?.id !== 'string' || !ADD_SHEETS.has(spec.id)) return sheet;
        const root = sheet.modalEl;
        if (!root || root.localName === 'body' || root === root.ownerDocument?.documentElement) return sheet;
        if (NEED_CLASS.has(spec.id)) root.addClass?.('library-add-sheet');
        appearance?.enroll(sheet, spec.id === 'movie-add');
        return sheet;
    }};
}
