import {libraryMotionReduced, onLibraryMotionChange} from './motion-preference';
import {setIcon, type App} from 'obsidian';
import {MobileModal} from './mobile-sheet';
import {ProductionEdits} from './production-edits';
import {undoToast, type ToastOptions} from './undo-toast';
import {reportError} from './error-report';
import {NEWER_EDITOR, UNSAVED_EDITOR} from './editor-write-guard';
import {THEATER_CHANGED} from './watch-source';






export type Undo = () => unknown;
/** One write of an answer: its Undo, or nothing when it changed nothing (a sheet it opened was dismissed). */
export type SheetWrite = () => Promise<Undo | null | undefined | void>;
export interface SheetIdentity {title: string; year?: string; meta?: string; image?: string; icon: string}
export interface SheetFooterButton {text: string; cta?: boolean; disabled?: boolean; run: () => void}
export interface AttemptOptions {lockNavigation?: boolean; advanceWithoutUndo?: boolean;}
export interface SheetPreparation {complete(undo: () => Promise<void>): void; cancel(): Promise<void>; undo?(): Promise<void>}
export interface SheetAgain<T> {text: string; items: readonly T[]; mode?: string; disabled?: boolean; before?: (context: {active(): boolean}) => Promise<unknown>}
export interface SheetStep {
    /** Note edits for this sheet's writes: they return their Undo and leave the toast to `commit`. */
    readonly edits: ProductionEdits;
    /** Session lifetime, independent of normal queue advance after an accepted answer. */
    alive(): boolean;
    /** An advancing write without a toast; retained controls cannot start it. */
    background(write: () => Promise<unknown>, failed: (error: unknown) => void): void;
    onLeave(fn:()=>void):void;
    /** The answer: moves on at once, then runs the writes in order, with one toast and one Undo that reverses them all and
     *  brings the title back. A failure reverses what ran and brings the title back with the reason; so does writing nothing. */
    commit(label: string, writes: readonly SheetWrite[]): void;
    /** A write that opens its own sheet first: the title stays until it resolves, and stays if it was dismissed. */
    attempt(label: string | (() => string), write: SheetWrite, options?: AttemptOptions): void;
    /** On to the next title; this one stays in the queue for next time. */
    skip(): void;
    /** End this session now; unfinished titles stay untouched. */
    finish(): void;
    /** Redraws this title's body, for a second screen. */
    redraw(render: (body: HTMLElement) => void): void;
    /** The footer's buttons, replacing the last set. */
    footer(buttons: readonly SheetFooterButton[]): HTMLButtonElement[];
    setError(text: string): void;
}
export interface OneAtATimeSpec<T> {
    heading: string;
    /** Return only known, user-facing feedback. Leave other failures to the shared sheet. */
    failureMessage?: (error: unknown) => string | undefined;
    recent?: boolean;
    active?(): boolean;
    track?(work: Promise<unknown>): void;
    fenceAnswers?: boolean;
    modalClass?: string;
    items: readonly T[];
    key: (item: T) => string;
    identity(item: T): SheetIdentity;
    render(item: T, body: HTMLElement, step: SheetStep, mode?: string): void;
    /** The last screen's line ("All caught up"). */
    doneText: string | (() => string);
    toastOptions?: ToastOptions;
    doneAction?(): SheetFooterButton | null;
    /** After the last title, a way back into what was set aside ("Go through 12 skipped"). */
    again?(): SheetAgain<T> | readonly SheetAgain<T>[] | null;
    doneControls?(host: HTMLElement, redraw: () => void): void;
}

/** Pure queue: the current title, how far along, and an Undo or a failure putting a title back in front. */
export class SheetQueue<T> {
    private readonly pending: T[];
    readonly total: number;
    private passed = 0;
    constructor(items: readonly T[], private readonly key: (item: T) => string) {this.pending = [...items]; this.total = items.length;}
    get current(): T | null {return this.pending[0] ?? null;}
    get position(): number {return Math.min(this.total, this.passed + 1);}
    advance(): void {if (this.pending.length) {this.pending.shift(); this.passed++;}}
    /** Back in front; a title already there isn't doubled. */
    restore(item: T): void {
        const key = this.key(item), at = this.pending.findIndex(other => this.key(other) === key);
        if (at === 0) return;
        if (at > 0) this.pending.splice(at, 1); else this.passed = Math.max(0, this.passed - 1);
        this.pending.unshift(item);
    }
}

/** The quiet row a hub or Home carries for a queue ("19 need a date"): one tap into its sheet. */
export function attentionRow(parent: HTMLElement, text: string, open: (event: MouseEvent) => void): HTMLButtonElement {
    const row = parent.createEl('button', {cls: 'library-attention-row', attr: {type: 'button'}});
    row.createSpan({cls: 'library-attention-text', text});
    setIcon(row.createSpan({cls: 'library-attention-chevron', attr: {'aria-hidden': 'true'}}), 'chevron-right');
    row.addEventListener('click', open);
    return row;
}
const quiet = () => undefined;
class RollbackFailure extends Error {}
const unconfirmed = 'Couldn’t confirm the save. Check the note before making more changes.';
function blockedByNewerEdits(message: string): boolean {
    return message === NEWER_EDITOR || message === 'Library: newer edits prevent Undo' || message === 'Library: newer changes prevent Undo'
        || message === 'Library: newer Book edits prevent Undo' || typeof message === 'string' && message.startsWith('Library: newer edits prevent Undo · ');
}
const newerEdits = 'Newer edits prevent Undo. Check the note before making more changes.';

// Vault and provider errors can contain paths or request details, even after a Library prefix.
function reason(error: unknown, specific?: OneAtATimeSpec<unknown>['failureMessage']): string {
    if (error instanceof RollbackFailure) return error.message;
    const feedback = specific?.(error);
    if (feedback) return feedback;
    if (!(error instanceof Error)) return unconfirmed;
    const message = error.message;
    if (typeof message !== 'string') return unconfirmed;
    if (message.startsWith('Library: Catch up rollback failed · check ')) return 'Couldn’t restore all changes. Check the book and its Catch up status.';
    if (message.startsWith('Library: could not confirm the finish date · check ')) return 'Couldn’t confirm the finish date. Check the reading history in the note.';
    if (message === 'Library: could not confirm the attachment rollback') return 'Couldn’t confirm the attachment was restored. Check the note and its attachments.';
    if (message === 'Library: rollback failed' || (error instanceof AggregateError && message.endsWith(' Library could not restore every acknowledged note.'))
        || message.startsWith('Library: could not restore the acknowledged Book save · check ')) {
        return 'Couldn’t restore all changes. Check the note before making more changes.';
    }
    if (('hasPartialWrites' in error && error.hasPartialWrites) || 'uncertainPaths' in error) {
        return 'Some changes may have been saved. Check the note before making more changes.';
    }
    if (message.startsWith('Library: the note changed; check again · ')) return 'The note changed. Review it before making more changes.';
    if (blockedByNewerEdits(message)) return newerEdits;
    switch (message) {
        case THEATER_CHANGED:
        case UNSAVED_EDITOR:
        case 'The game changed. Reopen Sort played games.':
        case 'Check the saved reading history and use Edit finish to correct a read.':
            return message;
        case 'Library: check Queue Position before changing this game.': return 'Check Queue Position before changing this game.';
        case 'Library: selected Game folder settings changed': return 'Your Games folder settings changed. Reopen Sort played games.';
        case 'Library: selected Game folder is unavailable':
        case 'Library: selected Game folder moved or was replaced': return 'Can’t access the Games folder. Check your folder choice in Library settings.';
        case 'Library: selected Movie folder settings changed': return 'Your Movies folder settings changed. Reopen Seen.';
        case 'Library: selected Movie folder is unavailable':
        case 'Library: selected Movie folder moved or was replaced': return 'Can’t access the Movies folder. Check your folder choice in Library settings.';
        case 'Library: the Game moved or was replaced': return 'The game moved or was replaced. Reopen Sort played games.';
        case 'Library: the watch source changed; check again': return 'Watched on changed. Check the note before choosing where you watched.';
        case 'Library: the note changed; check again': return 'The note changed. Review it before making more changes.';
        default: return unconfirmed;
    }
}

interface PendingAnswers {keys: Set<string>; listeners: Set<() => void>}
const pendingAnswers = new WeakMap<App, PendingAnswers>();
function sharedAnswers(app: App): PendingAnswers {
    let state = pendingAnswers.get(app);
    if (!state) {state = {keys: new Set(), listeners: new Set()}; pendingAnswers.set(app, state);}
    return state;
}
const preparation = (value: unknown): SheetPreparation | null => value !== null && typeof value === 'object' && 'complete' in value && typeof value.complete === 'function' && 'cancel' in value && typeof value.cancel === 'function' ? value as SheetPreparation : null;

class OneAtATimeSheet<T> extends MobileModal {
    private queue: SheetQueue<T>;
    private page?: HTMLElement; private errorEl?: HTMLElement; private footEl?: HTMLElement; private countEl?: HTMLElement;
    private closed = false;
    private closing = false;
    private refreshDone?: () => void;
    private refreshCurrent?: () => void;
    private stopPending?: () => void;
    private readonly pending: PendingAnswers;
    private leaveHandlers:Array<()=>void>=[];
    private leave():void {for(const fn of this.leaveHandlers.splice(0))fn();}
    private drawVersion = 0;
    private mode?: string;
    private settleOpening?: () => void;
    private readonly edits: ProductionEdits;
    constructor(app: App, private readonly spec: OneAtATimeSpec<T>) {
        super(app);
        this.queue = new SheetQueue(spec.items, spec.key);
        this.pending = sharedAnswers(app);
        this.edits = new ProductionEdits(app, quiet);
    }
    onOpen(): void {
        this.modalEl.addClass('library-ui', 'library-tv-native', 'library-finish-modal', 'library-one-at-a-time');
        if (this.spec.modalClass) this.modalEl.addClass(this.spec.modalClass);
        this.setTitle(this.spec.heading);
        const root = this.contentEl;
        root.addClass('library-finish');
        this.countEl = this.titleEl.createSpan({cls: 'library-one-count'});
        this.page = root.createDiv({cls: 'library-one-page'});
        this.errorEl = root.createDiv({cls: 'library-finish-error', attr: {role: 'status'}});
        // One footer for the whole queue: the buttons stay under the thumb as titles change. The phone sheet moves it.
        this.footEl = root.createDiv({cls: 'modal-button-container library-finish-actions'});
        if (this.spec.fenceAnswers) {
            const refresh = () => {this.refreshDone?.(); this.refreshCurrent?.();};
            this.pending.listeners.add(refresh); this.stopPending = () => this.pending.listeners.delete(refresh);
        }
        this.draw();
        this.opening();
    }
    close(): void {this.closing = true; this.settleOpening?.(); this.refreshDone = undefined; super.close();}
    whenClosed(): Promise<void> {this.closing = true; this.refreshDone = undefined; return super.whenClosed();}
    onClose(): void {this.leave();this.settleOpening?.(); this.closed = true; this.stopPending?.(); this.refreshDone = undefined; this.contentEl.empty();}
    private retain<T>(work: Promise<T>): Promise<T> {this.spec.track?.(work); return work;}
    private alive(): boolean {return !this.closed && !this.closing && this.spec.active?.() !== false && (!this.spec.fenceAnswers || this.modalEl.isConnected);}
    private begin(key: string): (() => void) | null {return this.beginMany([key]);}
    private beginMany(keys: readonly string[]): (() => void) | null {
        if (!this.spec.fenceAnswers) return () => {};
        if (keys.some(key => this.pending.keys.has(key))) return null;
        const notify = () => {for (const refresh of this.pending.listeners) {try {refresh();} catch (error) {reportError('runtime', error);}}};
        for (const key of keys) this.pending.keys.add(key); notify();
        return () => {for (const key of keys) this.pending.keys.delete(key); notify();};
    }
    /** Consume the entrance once per open; reconnecting the same modal must not restart its CSS fade. */
    private opening(): void {
        const page = this.page!, win = page.ownerDocument.defaultView;
        if (libraryMotionReduced(page)) return;
        page.addClass('is-opening');
        const settle = () => {
            page.removeClass('is-opening');
            page.removeEventListener('animationend', ended);
            page.removeEventListener('animationcancel', ended);
            win?.clearTimeout(timer);
            stop();
            this.settleOpening = undefined;
        };
        const ended = (event: AnimationEvent) => {if (event.animationName === 'library-one-in') settle();};
        page.addEventListener('animationend', ended);
        page.addEventListener('animationcancel', ended);
        // Reduced motion produces no animationend, and a detached page may miss animationcancel.
        const timer = win?.setTimeout(settle, 400);
        const stop = onLibraryMotionChange(page, reduced => {if (reduced) settle();});
        this.settleOpening = settle;
    }
    private bringBack(item: T, error = ''): void {
        if (!this.alive()) return;
        this.queue.restore(item);
        this.draw();
        this.errorEl?.setText(error);
    }
    private footer(buttons: readonly SheetFooterButton[]): HTMLButtonElement[] {
        const foot = this.footEl!;
        foot.empty();
        return buttons.map(({text, cta, disabled, run}) => {
            const button = foot.createEl('button', {text, cls: cta ? 'mod-cta' : '', attr: {type: 'button'}});
            button.disabled = disabled ?? false;
            button.addEventListener('click', () => {if (button.isConnected && this.alive()) run();});
            return button;
        });
    }
    /** Runs the writes in order; a failure reverses what already ran. Resolves to the Undos that took effect. */
    private async write(writes: readonly SheetWrite[], title: string): Promise<Undo[]> {
        const undos: Undo[] = [];
        try {for (const write of writes) {const undo = await write(); if (undo) undos.push(undo);}}
        catch (error) {
            let failed = false, newer = false;
            for (const undo of undos.reverse()) {
                try {await undo();} catch (rollbackError) {
                    if (!failed) {reportError('writer', error); newer = rollbackError instanceof Error && blockedByNewerEdits(rollbackError.message);}
                    failed = true;
                    reportError('note-rollback', rollbackError);
                }
            }
            if (failed) throw new RollbackFailure(`${title} · Couldn’t restore all changes. ${newer ? newerEdits : 'Check the note before making more changes.'}`, {cause: error});
            throw error;
        }
        return undos;
    }
    private toast(item: T, label: string, undos: Undo[], key = this.spec.key(item)): void {
        if (this.spec.fenceAnswers && !this.alive()) return;
        const options = this.spec.recent === undefined ? this.spec.toastOptions : {...this.spec.toastOptions, recent: this.spec.recent};
        const ownedOptions: ToastOptions | undefined = this.spec.active ? {...options, active: () => this.spec.active?.() !== false && options?.active?.() !== false} : options;
        undoToast(label, () => this.retain((async () => {if (this.spec.active?.() === false) throw Error('Library: the sheet closed'); const release = this.begin(key); if (!release) throw Error('Library: newer changes prevent Undo'); try {for (const undo of [...undos].reverse()) await undo(); this.bringBack(item);} finally {release();}})()), 'Undo', ownedOptions);
    }
    private draw(): void {
        this.settleOpening?.();
        const version = ++this.drawVersion;
        this.refreshDone = undefined; this.refreshCurrent = undefined;
        const item = this.queue.current, page = this.page!;
        this.leave();page.empty();
        this.errorEl!.setText('');
        this.countEl!.setText(item === null ? '' : `${this.queue.position} of ${this.queue.total}`);
        if (item === null) {this.drawDone(page); return;}
        const who = this.spec.identity(item), row = page.createDiv({cls: 'library-finish-item'}), art = row.createDiv({cls: 'library-finish-art'});
        const fallback = () => {art.empty(); art.addClass('is-empty'); setIcon(art, who.icon);};
        if (who.image) art.createEl('img', {attr: {src: who.image, alt: ''}}).addEventListener('error', fallback, {once: true}); else fallback();
        const identity = row.createDiv({cls: 'library-finish-identity'}), title = identity.createEl('h3', {text: who.title.replace(/\s*\((?:19|20)\d{2}\)\s*$/u, '')});
        if (who.year) title.createSpan({cls: 'library-finish-year', text: ` ${who.year}`});
        identity.createDiv({cls: 'library-finish-meta', text: who.meta ?? ''});
        const body = page.createDiv({cls: 'library-one-body'});
        const key = this.spec.key(item);
        const current = () => this.alive() && this.queue.current === item && this.drawVersion === version;
        let locked = false;
        const disabled = new Map<HTMLButtonElement, boolean>();
        const lockButtons = (buttons: HTMLButtonElement[]) => {for (const button of buttons) {disabled.set(button, button.disabled); button.disabled = true;}};
        const release = () => {locked = false; for (const [button, was] of disabled) button.disabled = was; disabled.clear();};
        const step: SheetStep = {
            edits: this.edits,
            alive: () => this.alive(),
            background: (write, failed) => {
                if (!current() || locked) return;
                const release = this.begin(key); if (!release) return;
                let running: Promise<unknown>;
                try {running = write();} catch (error) {release(); failed(error); return;}
                this.queue.advance(); this.draw();
                void this.retain(running.catch(failed).finally(release));
            },
            onLeave:fn=>{if(current())this.leaveHandlers.push(fn);},
            commit: (label, writes) => {
                if (!current() || locked) return;
                const release = this.begin(key); if (!release) return;
                const queue = this.queue;
                const running = this.write(writes, who.title);
                this.queue.advance(); this.draw();
                void this.retain(running.then(undos => {
                    if (undos.length) {
                        this.toast(item, label, undos, key);
                        if (this.alive() && this.queue === queue && this.queue.current === null) {
                            if (this.spec.fenceAnswers) this.refreshDone?.(); else this.draw();
                        }
                    } else this.bringBack(item);
                }, (error: unknown) => {
                    if (this.spec.fenceAnswers && !this.alive()) {reportError('writer', error); return;}
                    if (this.closed && error instanceof RollbackFailure) undoToast(reason(error)); else this.bringBack(item, reason(error, this.spec.failureMessage));
                }).finally(release));
            },
            attempt: (label, write, options = {}) => {
                if (!current() || locked) return;
                const finishAnswer = this.begin(key); if (!finishAnswer) return;
                if (options.lockNavigation) {locked = true; lockButtons(Array.from(this.footEl!.querySelectorAll<HTMLButtonElement>('button')));}
                void this.retain(this.write([write], who.title).then(undos => {
                    release();
                    if (undos.length) this.toast(item, typeof label==='function'?label():label, undos);
                    if (current() && (undos.length || options.advanceWithoutUndo)) {this.queue.advance(); this.draw();}
                }, (error: unknown) => {release(); if (current()) this.errorEl?.setText(reason(error, this.spec.failureMessage));}).finally(finishAnswer));
            },
            skip: () => {if (current() && !locked) {this.queue.advance(); this.draw();}},
            finish: () => {if (current() && !locked) {while (this.queue.current !== null) this.queue.advance(); this.draw();}},
            redraw: render => {if (current()) {body.empty(); this.errorEl!.setText(''); render(body);}},
            footer: buttons => {
                if (!current()) return [];
                const controls = this.footer(buttons), baseDisabled = controls.map(control => control.disabled);
                this.refreshCurrent = () => {if (current()) for (const [i, control] of controls.entries()) control.disabled = baseDisabled[i] || locked || Boolean(this.spec.fenceAnswers && this.pending.keys.has(key));};
                if (locked) lockButtons(controls); this.refreshCurrent(); return controls;
            },
            setError: text => {if (current()) this.errorEl!.setText(text);},
        };
        this.spec.render(item, body, step, this.mode);
    }
    private drawDone(page: HTMLElement): void {
        const done = page.createDiv({cls: 'library-one-done'});
        setIcon(done.createSpan({cls: 'library-one-done-icon', attr: {'aria-hidden': 'true'}}), 'check-circle');
        done.createDiv({cls: 'library-one-done-text', text: typeof this.spec.doneText === 'function' ? this.spec.doneText() : this.spec.doneText});
        const version = this.drawVersion;
        let starting = false, footerVersion = 0;
        const current = () => this.alive() && this.drawVersion === version && this.queue.current === null;
        const pending = () => Boolean(this.spec.fenceAnswers && this.pending.keys.size);
        const redraw = () => {
            if (!current() || starting) return;
            const controlsVersion = ++footerVersion;
            const actionCurrent = () => current() && controlsVersion === footerVersion;
            const again = this.spec.again?.();
            const entries: readonly SheetAgain<T>[] = !again ? [] : 'items' in again ? [again] : again;
            const action = this.spec.doneAction?.();
            this.footer([
                ...entries.filter(entry => entry.items.length || entry.disabled).map(entry => ({text: entry.text, disabled: entry.disabled || pending(), run: () => {
                    if (!actionCurrent() || starting || entry.disabled || pending()) return;
                    const start = () => {if (actionCurrent()) {this.queue = new SheetQueue(entry.items, this.spec.key); this.mode = entry.mode; this.draw();}};
                    if (!entry.before) {start(); return;}
                    starting = true;
                    const keys = [...new Set(entry.items.map(this.spec.key))];
                    const release = this.beginMany(keys);
                    if (!release) {starting = false; return;}
                    this.errorEl!.setText('');
                    for (const button of this.footEl!.querySelectorAll('button')) button.disabled = true;
                    void this.retain(Promise.resolve().then(() => actionCurrent() ? entry.before?.({active: actionCurrent}) : undefined).then(async result => {
                        const prepared = preparation(result);
                        if (!actionCurrent()) {await prepared?.cancel(); return;}
                        prepared?.complete(() => this.retain((async () => {if (this.spec.active?.() === false) throw Error('Library: the sheet closed'); const finish = this.beginMany(keys); if (!finish) throw Error('Library: newer changes prevent Undo'); try {await (prepared.undo ? prepared.undo() : prepared.cancel());} finally {finish();}})())); start();
                    }).catch((error: unknown) => {
                        if (!current()) {reportError('note-rollback', error); return;}
                        starting = false; redraw(); this.errorEl!.setText(reason(error));
                    }).finally(release));
                }})),
                ...(action ? [action] : []),
                {text: 'Done', cta: true, run: () => this.close()},
            ]);
        };
        this.refreshDone = redraw;
        if (this.spec.doneControls) this.spec.doneControls(page.createDiv({cls: 'library-one-done-controls'}), redraw);
        redraw();
    }
}

export function openOneAtATime<T>(app: App, spec: OneAtATimeSpec<T>): void {new OneAtATimeSheet(app, spec).open();}
