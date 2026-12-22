import type {Component, TFile} from 'obsidian';
import type {ReviewFacts} from './review-line';
import {calendarDate, canGradeWatch} from './watch-dates';
import {displayDate} from './display-format';

interface Watch {
    body: HTMLElement;
    current(): boolean;
    date: string;
    note: string;
}
interface Peers {
    watches: Set<Watch>;
    reviews: Map<HTMLElement, () => void>;
    queued: boolean;
}
const peers = new WeakMap<TFile, Peers>();
function group(file: TFile): Peers {
    let entry = peers.get(file);
    if (!entry) {
        entry = {watches: new Set(), reviews: new Map(), queued: false};
        peers.set(file, entry);
    }
    return entry;
}

function refresh(entry: Peers) {
    if (entry.queued) return;
    entry.queued = true;
    queueMicrotask(() => {
        entry.queued = false;
        for (const paint of entry.reviews.values()) paint();
    });
}

function pane(el: HTMLElement) {
    return el.isConnected && !el.closest('.markdown-embed, .internal-embed, .popover, [data-library-plain]')
        ? el.closest('.markdown-reading-view, .markdown-source-view.is-live-preview') : null;
}

/** Called only after the explicit Movie history actually mounted. Never infer
 * coverage from an authored table, a directive or a matching CSS class. */
export function registerWatch(body: HTMLElement, file: TFile, fm: Record<string, unknown>,
    date: string, note: string, scope: Component, current: () => boolean) {
    const view = pane(body);
    if (!view || !note || calendarDate(fm['Date Completed']) !== date || !canGradeWatch(fm, date)) return;
    const entry = group(file), watch = {body, date: displayDate(date), note, current};
    entry.watches.add(watch);
    refresh(entry);
    // A folded heading or a virtualized section can withdraw the row before
    // Obsidian unloads its render child. Restore Review in that interval.
    const relevant = (record: MutationRecord) => {
        if (body.contains(record.target)) return true;
        if (record.type === 'attributes') return record.target.contains(body);
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
            if (node.contains(body)) return true;
            for (const host of entry.reviews.keys()) if (node.contains(host)) return true;
        }
        return false;
    };
    const observer = new MutationObserver(records => {if (records.some(relevant)) refresh(entry);});
    observer.observe(view, {subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['hidden', 'class', 'style']});
    scope.register(() => {
        observer.disconnect();
        entry.watches.delete(watch);
        refresh(entry);
    });
}

function covered(host: HTMLElement, entry: Peers, facts: ReviewFacts) {
    const view = pane(host);
    if (!view || !facts.date || !facts.notes || facts.rewatches.length) return false;
    const matches = [...entry.watches].filter(w => pane(w.body) === view && w.current());
    if (matches.length !== 1) return false;
    const {body, date, note} = matches[0];
    if (date !== facts.date || note !== facts.notes) return false;
    const visible = (el: HTMLElement | null, value: string) => !!el && el.textContent === value
        && !el.closest('[hidden], .library-section-hidden, .is-collapsed')
        && el.checkVisibility?.({visibilityProperty: true, opacityProperty: true}) !== false;
    return visible(body.querySelector('time'), date) && visible(body.querySelector('.title-viewing-note'), note);
}

/** Reconcile in either mount order, including CodeMirror's detached toDOM.
 * Only redraw when the displayed facts change, so focus stays on the grade. */
export function bindMovieReview(host: HTMLElement, file: TFile, scope: Component,
    facts: () => ReviewFacts | null, draw: (value: ReviewFacts | null) => void) {
    const entry = group(file);
    let last: string | undefined;
    const paint = () => {
        let value = facts();
        if (value && covered(host, entry, value)) {
            value = value.grade || value.where ? {...value, date: '', notes: ''} : null;
        }
        const key = JSON.stringify(value);
        if (last === key) return;
        last = key;
        draw(value);
    };
    entry.reviews.set(host, paint);
    scope.register(() => entry.reviews.delete(host));
    paint();
    refresh(entry);
    return paint;
}
