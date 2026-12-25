import {Notice, Platform} from 'obsidian';
import {displayDate} from './display-format';
import type {LibraryEditorSuggestion} from './editor-suggest';
import {button} from './kit/button';
import {stateLine} from './kit/state';
import {LibrarySearchModal} from './library-search';
import type LibraryPlugin from './main';
import {MobileModal} from './mobile-sheet';
import {checkTimelineDetail, dropTimelineResult, renderPersonalTimeline, type ActivityTitle, type TimelinePosition} from './personal-timeline';
import {captureHistory, type HistoryEvent, type HistoryOffer} from './title-history-data';

type Link = Extract<LibraryEditorSuggestion, {kind: 'link'}>;
type Item = LibraryEditorSuggestion | {kind: 'all'; total: number};
const changed = 'This title changed. Choose it again to see its history.';
const empty = {movie: 'No dated watches yet', tv: 'No dated episodes yet', book: 'No dated reading entries yet', game: 'No dated play sessions yet'};

/** Search is metadata-only. Even on an empty query, do not walk the bodies of the library. */
class HistoryPicker extends LibrarySearchModal {
    private offers = new WeakMap<Link, HistoryOffer>();
    private choosing = false;

    constructor(private plugin: LibraryPlugin, private alive: () => boolean, query: string,
        private inspect: (item: Link, offer: HistoryOffer, query: string) => void, private release: () => void) {
        super(plugin.app, plugin.librarySuggest, query);
        this.modalEl.addClass('library-history-picker');
        if (Platform.isMobile || this.modalEl.ownerDocument.body.classList.contains('is-mobile')) this.modalEl.addClass('modal');
        this.setPlaceholder('Find a title to see its history');
        this.setInstructions([{command: '↑↓', purpose: 'move'}, {command: '↵', purpose: 'view history'}, {command: 'esc', purpose: 'close'}]);
    }

    getSuggestions(query: string): Item[] {
        this.offers = new WeakMap();
        if (!this.alive() || this.choosing) return [];
        this.emptyStateText = query.trim() ? 'No matching title' : 'No titles in your collections yet';
        const active = this.app.workspace.getActiveFile();
        const matches = query.trim() ? this.search.searchAll(query, 500)
            : (['movie', 'tv', 'book', 'game'] as const).flatMap(medium =>
                this.plugin.index.rows(medium).map(row => ({kind: 'link' as const, medium, row})))
                .sort((a, b) => Number(b.row.file === active) - Number(a.row.file === active) || b.row.file.stat.mtime - a.row.file.stat.mtime);
        const items: Item[] = [];
        for (const item of matches) {
            const offer = captureHistory(this.plugin, item.medium, item.row, this.alive);
            if (!offer) continue;
            this.offers.set(item, offer);
            items.push(item);
            if (!query.trim() && items.length === 20) break;
        }
        return items.length <= 20 || this.expanded === query ? items : [...items.slice(0, 20), {kind: 'all', total: items.length}];
    }

    renderSuggestion(item: Item, el: HTMLElement) {
        if (item.kind !== 'link') return super.renderSuggestion(item, el);
        this.search.renderSuggestion({...item, parentFolder: undefined}, el, 'icon');
        el.querySelector<HTMLElement>('.library-editor-suggest-body')?.createDiv({cls: 'history-result-path', text: item.row.file.path});
    }

    selectSuggestion(item: Item, event: MouseEvent | KeyboardEvent) {
        if (item.kind === 'all') super.selectSuggestion(item, event);
        else this.onChooseSuggestion(item);
    }

    onChooseSuggestion(item: Item) {
        if (item.kind !== 'link' || this.choosing || !this.alive() || !this.modalEl.isConnected || this.modalEl.inert) return;
        const offer = this.offers.get(item);
        if (!offer?.active() || !this.search.canChooseSearchResult(item)) {
            new Notice(changed);
            this.inputEl.dispatchEvent(new Event('input'));
            return;
        }
        this.choosing = true;
        const query = this.inputEl.value;
        this.close();
        this.inspect(item, offer, query);
    }

    onClose() {this.release(); super.onClose();}
}

class HistorySheet extends MobileModal {
    private lifetime = new AbortController();
    private stop?: () => void;

    constructor(private plugin: LibraryPlugin, private item: Link, private offer: HistoryOffer,
        private alive: () => boolean, private back: () => void, private release: () => void, private fromTimeline?: TimelinePosition) {
        super(plugin.app);
        this.modalEl.addClass('library-title-history', 'library-ui', 'library-kit');
    }

    private visible() {
        return this.alive() && !this.lifetime.signal.aborted && !this.modalEl.inert && this.modalEl.isConnected;
    }

    onOpen() {
        const {signal} = this.lifetime, timeline = this.fromTimeline;
        let returning = false, verified = false;
        if (timeline) signal.addEventListener('abort', () => {
            if (!returning || !verified) dropTimelineResult(timeline, !returning);
        }, {once: true});
        if (!this.visible()) return this.close();
        this.setTitle('Title history');
        const root = this.contentEl.createDiv('history-body fd');
        const nav = root.createDiv('history-nav');
        button(nav, {kind: 'quiet', label: this.fromTimeline ? 'Back to timeline' : 'Back to titles', icon: 'chevron-left', signal,
            onClick: () => {if (this.visible()) {returning = true; this.close(); this.back();}}});
        button(nav, {kind: 'secondary', label: 'Done', signal, onClick: () => this.close()}).addClass('history-done');
        const section = root.createDiv('history-content');
        const status = section.createDiv({cls: 'history-status', text: 'Reading history…', attr: {role: 'status'}});
        const invalidate = (text = changed) => {
            if (!this.visible()) return;
            if (timeline) dropTimelineResult(timeline);
            section.empty();
            stateLine(section, {kind: 'failed', text, signal});
        };
        const {file, title} = this.item.row;
        this.stop = this.plugin.index.on('changed', paths => {
            this.offer.invalidate(paths);
            if (!this.offer.active()) invalidate();
        });
        void this.offer.read(() => this.visible()).then(events => {
            if (!this.visible()) return;
            if (!events || !this.offer.active()) return invalidate();
            section.createEl('h2', {cls: 'history-title', text: title || file.basename});
            section.createDiv({cls: 'history-path', text: file.path});
            if (!events.length) stateLine(section, {kind: 'empty', text: empty[this.item.medium], signal});
            else renderEvents(section, events);
            status.addClass('library-visually-hidden');
            status.textContent = events.length === 1 ? 'One entry' : events.length + ' entries';
            const open = button(section, {kind: 'secondary', label: 'Open note', icon: 'file-text', signal, onClick: () => {
                if (!this.visible() || open.disabled) return;
                if (!this.offer.active()) return invalidate();
                open.disabled = true;
                void this.app.workspace.getLeaf(false).openFile(file).then(() => {
                    if (this.visible()) this.close();
                }).catch(() => invalidate('Couldn’t open this note. Choose it again.'));
            }});
            open.addClass('history-open');
            if (timeline) checkTimelineDetail(timeline, events);
            verified = true;
        }).catch(() => invalidate('Couldn’t read this history. Check the note and try again.'));
    }

    close() {this.lifetime.abort(); super.close();}
    onClose() {
        this.lifetime.abort();
        this.stop?.();
        this.contentEl.empty();
        this.release();
    }
}

function renderEvents(host: HTMLElement, events: HistoryEvent[]) {
    const list = host.createEl('ol', {cls: 'history-events', attr: {'aria-label': 'Title history, newest first'}});
    for (const event of events) {
        const entry = list.createEl('li');
        entry.createEl('time', {text: displayDate(event.date), attr: {datetime: event.date}});
        const body = entry.createDiv();
        body.createEl('strong', {cls: 'history-label', text: event.label});
        if (event.detail) body.createSpan({cls: 'history-detail', text: event.detail});
        if (event.note) body.createEl('p', {cls: 'history-note', text: event.note});
    }
}

class TimelineSheet extends MobileModal {
    private lifetime = new AbortController();

    constructor(private plugin: LibraryPlugin, private alive: () => boolean, private position: TimelinePosition,
        private inspect: (title: ActivityTitle) => void, private pick: () => void, private release: () => void) {
        super(plugin.app);
        this.modalEl.addClass('library-title-history', 'library-personal-timeline', 'library-ui', 'library-kit');
    }

    onOpen() {
        const {signal} = this.lifetime;
        if (!this.alive() || signal.aborted) return this.close();
        this.setTitle('Timeline');
        const body = this.contentEl.createDiv('history-body fd');
        const nav = body.createDiv('history-nav');
        button(nav, {kind: 'quiet', label: 'Find a title', icon: 'search', signal,
            onClick: () => {if (this.alive()) {this.close(); this.pick();}}});
        button(nav, {kind: 'secondary', label: 'Done', signal, onClick: () => this.close()});
        renderPersonalTimeline(this.plugin, body.createDiv('history-content'), this.position, signal, this.alive, title => {
            if (!this.alive() || signal.aborted || !title.offer.active()) return dropTimelineResult(this.position, true);
            this.close();
            this.inspect(title);
        });
    }

    close() {this.lifetime.abort(); super.close();}
    onClose() {
        this.lifetime.abort();
        this.contentEl.empty();
        this.release();
    }
}

/** Each invocation owns at most one picker or sheet, including a sheet queued behind mobile exit. */
export function openTitleHistory(plugin: LibraryPlugin, alive: () => boolean, timeline = false) {
    let current: HistorySheet | HistoryPicker | TimelineSheet | undefined;
    const release = (owner: typeof current) => {if (current === owner) current = undefined;};
    const pick = (initial = '') => {
        if (!alive()) return;
        const picker: HistoryPicker = new HistoryPicker(plugin, alive, initial, (item, offer, query) => {
            if (!alive()) return;
            const sheet: HistorySheet = new HistorySheet(plugin, item, offer, alive, () => pick(query), () => release(sheet));
            current = sheet;
            sheet.open();
        }, () => release(picker));
        current = picker;
        picker.open();
    };
    const position: TimelinePosition = {year: '', medium: '', limit: 40};
    const browse = () => {
        if (!alive()) return dropTimelineResult(position, true);
        const view: TimelineSheet = new TimelineSheet(plugin, alive, position, ({row, medium, offer}) => {
            const sheet: HistorySheet = new HistorySheet(plugin, {kind: 'link', row, medium}, offer, alive,
                browse, () => release(sheet), position);
            current = sheet;
            sheet.open();
        }, pick, () => release(view));
        current = view;
        view.open();
    };
    if (timeline) browse();
    else pick();
    return () => {dropTimelineResult(position, true); current?.dispose();};
}
