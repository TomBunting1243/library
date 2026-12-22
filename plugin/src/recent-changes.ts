import {afterMotion} from './motion-runtime';
import {libraryMotionReduced} from './motion-preference';
import type {App} from 'obsidian';
import {MobileModal} from './mobile-sheet';
import {onRecentChanges, recentChanges, undoRecent, type RecentChange} from './undo-toast';
const departures = new WeakMap<HTMLElement, object>();

export function recentAge(at: number, now = Date.now()): string {
    const minutes = Math.max(0, Math.floor((now - at) / 60000));
    return minutes < 1 ? 'Just now' : minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} hr ago`;
}
export function updateRecentAges(root: HTMLElement): void {
    for (const age of root.querySelectorAll<HTMLElement>('.library-recent-age')) {const text=recentAge(Number(age.dataset.at));if(age.textContent!==text)age.textContent=text;}
}
/** One row for both Now and the sheet; labels name changes, so they remain plain text. */
export function recentRow(parent: HTMLElement, change: RecentChange): HTMLElement {
    const row = parent.createDiv({cls: 'library-recent-row'});
    row.dataset.changeId = String(change.id);
    fillRow(row, change);
    return row;
}
function fillRow(row: HTMLElement, change: RecentChange): void {
    row.empty();
    const copy = row.createDiv({cls: 'library-recent-copy'});
    copy.createDiv({cls: 'library-recent-label', text: change.label});
    const meta = copy.createDiv({cls: 'library-recent-meta'});
    meta.createSpan({cls: 'library-recent-age', text: recentAge(change.at), attr: {'data-at': String(change.at)}});
    if (change.stale) meta.append(' · Changed since');
    else {
        const button = row.createEl('button', {cls: 'library-recent-undo', text: change.action, attr: {type: 'button'}});
        button.disabled = change.busy;
        button.onclick = () => {void undoRecent(change.id);};
    }
}
/** Keep departing rows mounted for the specified opacity fade, including when Now repaints. */
export function renderRecentRows(root: HTMLElement, entries: readonly RecentChange[], emptied?: () => void): void {
    const ids = new Set(entries.map(change => String(change.id)));
    for (const row of root.querySelectorAll<HTMLElement>('.library-recent-row')) {
        if (ids.has(row.dataset.changeId ?? '') || row.hasClass('is-leaving')) continue;
        if (libraryMotionReduced(root)) row.remove();
        else {
            const departure = {}; departures.set(row, departure);
            row.addClass('is-leaving');
            afterMotion(row, 120, () => {if (departures.get(row) !== departure) return; departures.delete(row); row.remove(); if (!root.children.length) emptied?.();});
        }
    }
    let next = root.firstElementChild;
    for (const entry of entries) {
        while (next?.classList.contains('is-leaving')) next = next.nextElementSibling;
        let row = root.querySelector<HTMLElement>(`.library-recent-row[data-change-id="${entry.id}"]`);
        if (row) {departures.delete(row); row.removeClass('is-leaving'); fillRow(row, entry);} else row = recentRow(root, entry);
        if (row !== next) root.insertBefore(row, next);
        next = row.nextElementSibling;
    }
    if (!root.children.length) emptied?.();
}

export class RecentChangesSheet extends MobileModal {
    constructor(app: App, private viewHistory?: () => void) {super(app);}
    private stop?: () => void;
    private timer?: number;
    onOpen(): void {
        this.setTitle('Recent changes');
        this.modalEl.addClass('library-finish-modal', 'library-recent-sheet', 'library-ui');
        const count = this.titleEl.createSpan({cls: 'library-recent-count'});
        const list = this.contentEl.createDiv();
        const empty = this.contentEl.createDiv({cls: 'library-recent-empty', text: 'No changes yet'});
        if (this.viewHistory) {
            const more = this.contentEl.createDiv('history-shortcut');
            more.createSpan({text: 'Undo lasts for this session. Your notes keep the history.'});
            const view = more.createEl('button', {text: 'View title history', attr: {type: 'button'}});
            view.addEventListener('click', () => {
                if (!view.isConnected || this.modalEl.inert || !this.viewHistory) return;
                const open = this.viewHistory;
                this.close();
                open();
            }, {once: true});
        }
        const paint = () => {
            const entries = recentChanges();
            count.textContent = String(entries.length);
            empty.hidden = entries.length > 0 || list.children.length > 0;
            renderRecentRows(list, entries, () => {empty.hidden = recentChanges().length > 0;});
        };
        this.stop = onRecentChanges(paint); paint();
        this.timer = this.modalEl.ownerDocument.defaultView?.setInterval(() => updateRecentAges(list), 30000);
    }
    onClose(): void {
        this.stop?.(); this.stop = undefined;
        this.modalEl.ownerDocument.defaultView?.clearInterval(this.timer);
        this.contentEl.empty();
    }
}
export function openRecentChanges(app: App, viewHistory?: () => void): RecentChangesSheet {
    const sheet = new RecentChangesSheet(app, viewHistory); sheet.open(); return sheet;
}
