import {Notice, type App, type TFile} from 'obsidian';
import {showMovieWatchGrades} from './home-watch-grades';
import type {HistorySource} from './title-history-data';
import {beginFolio} from './dashboard-hub';
import {displayedFinishGrade, homeParts} from './home-view';
import {fmOf} from './dashboard-media';
import {MEDIA_NOUNS} from './dashboard-media-core';
import {displayDate} from './display-format';
import {hiddenLabel, hiddenText} from './dashboard-ui';
import {HOME_MEDIA, finishes, type HomeRows, type Finish} from './home-model';
import {annualNotes, openAnnual} from './year-header';
import {matchesLibraryPage, openLibraryPage} from './library-pages';
import {paintPosterSignals, posterSignals} from './poster-signals';
import {MobileSuggestModal} from './mobile-sheet';
import {ProductionEdits} from './production-edits';
import {arrive} from './tv-page-widgets';
import {splitMediaFrontmatter} from './media-frontmatter';
import {documentReview} from './reviews-model';
import {card, section as sectionOf} from './kit/card';
import {legend} from './kit/chart';
import {counts, type CountItem} from './kit/count';
import {segmented} from './kit/segmented';
import {leadFigure} from './kit/stat';
import {stateLine} from './kit/state';
import {busiestMonth, candidateLines, firstAndLast, numberOnes, wrapTotals, wrapYears, yearFinishes, type CandidateLine} from './year-wrap-model';

export interface YearWrapDeps {
    historySource?: HistorySource;
    app: App; rows(): HomeRows; cover(file: TFile): string; now?(): Date;
    canOpen?(medium: Finish['medium'], file: TFile): boolean;
}
const arrived = new Set<string>();
/** Each drawn page's listeners, dropped when it is drawn again. */
const lives = new WeakMap<HTMLElement, AbortController>();
const emptyYears = new Map<number, WeakMap<HTMLElement, TFile[]>>();
export const clearYearWrapLines = (year: number): void => {emptyYears.delete(year);};
const mediumLabel = {movie: 'Movies', tv: 'TV', book: 'Books', game: 'Games'};
const noun = {movie: 'Movie', tv: 'TV', book: 'Book', game: 'Game'};
const monthLabel = (key: string, width: 'long' | 'narrow' = 'long') => new Intl.DateTimeFormat('en', {month: width, timeZone: 'UTC'}).format(new Date(`${key}-01T00:00:00Z`));

class LinePicker extends MobileSuggestModal<CandidateLine> {
    private lines: CandidateLine[] | null = null;
    private loading = false;
    private closed = false;
    constructor(app: App, private entries: Finish[], private year: number,
        private current: (entry: Finish) => boolean, private choose: (line: CandidateLine) => Promise<void>, private empty: () => void) {
        super(app);
        this.setPlaceholder('Find a line');
        this.emptyStateText = 'Reading your reviews…';
        this.modalEl.addClass('library-wrap', 'library-wrap-line-picker');
    }
    getSuggestions(query: string): CandidateLine[] {
        if (this.lines === null && !this.loading) {
            this.loading = true;
            void this.readLines().then(lines => {
                this.lines = lines;
                if (!lines.length && this.closed) this.empty();
                this.emptyStateText = lines.length ? 'No lines match' : `No lines from ${this.year}`;
                if (!this.closed) this.inputEl.dispatchEvent(new Event('input', {bubbles: true}));
            }).catch(() => {this.emptyStateText = 'Reopen the year to try again'; if (!this.closed) this.inputEl.dispatchEvent(new Event('input', {bubbles: true}));});
        }
        if (this.lines && !this.entries.every(this.current)) return [];
        const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
        return (this.lines ?? []).filter(entry => words.every(word => `${entry.line} ${entry.title}`.toLowerCase().includes(word)));
    }
    private async readLines(): Promise<CandidateLine[]> {
        const entries: Array<{path: string; title: string; text: string; date: string}> = [];
        const seen = new Set<string>();
        for (const [index, entry] of this.entries.entries()) {
            if (!this.current(entry)) throw new Error('The collection changed');
            const path = entry.row.file.path;
            if (seen.has(path)) continue;
            seen.add(path);
            let content: string;
            try {content = await this.app.vault.cachedRead(entry.row.file);} catch {continue;}
            if (!this.current(entry)) throw new Error('The collection changed');
            entries.push({path, title: entry.row.title, text: documentReview(content)?.text ?? '', date: entry.date});
            if (index % 40 === 39) await new Promise(resolve => this.modalEl.win.setTimeout(resolve, 0));
        }
        return candidateLines(entries);
    }
    renderSuggestion(entry: CandidateLine, el: HTMLElement): void {
        el.createDiv({cls: 'library-wrap-line-sentence', text: entry.line});
        el.createDiv({cls: 'library-wrap-line-title', text: entry.title});
    }
    onChooseSuggestion(entry: CandidateLine): void {if (this.lines?.includes(entry)) {this.lines = null; void this.choose(entry);}}
    onClose(): void {this.closed = true; if (this.lines?.length === 0) this.empty(); super.onClose();}
}

export function renderYearWrap(root: HTMLElement, file: TFile, args: Record<string, unknown>, deps: YearWrapDeps): void {
    const {app} = deps, today = deps.now?.() ?? new Date(), year = Number(args.year ?? file.basename.replace(/^Your /u, ''));
    if (!Number.isInteger(year) || year < 1 || year > 9999) throw new Error('Invalid year');
    const rows = deps.rows(), all = finishes(rows), entries = yearFinishes(all, year);
    const totals = wrapTotals(entries, year), years = wrapYears(all, year, today);
    const current = year === today.getFullYear();

    const box = beginFolio(root, 'library-home library-ui library-wrap library-kit');
    lives.get(root)?.abort();
    const life = new AbortController(), signal = life.signal;
    lives.set(root, life);
    const titles = new Map<TFile, {path: string; medium: Finish['medium']}>();
    for (const medium of HOME_MEDIA) for (const {file: title} of rows[medium]) titles.set(title, {path: title.path, medium});
    const canOpen = (medium: Finish['medium'], target: TFile) => {
        const original = titles.get(target);
        return !signal.aborted && box.parentElement === root && original?.medium === medium && original.path === target.path
            && app.vault.getFileByPath(original.path) === target && deps.canOpen?.(medium, target) !== false;
    };
    const {section, shelf, listRow, titleLink, coverInto} = homeParts(box, {...deps, canOpen});



    const lead = card(box, {lead: true, tone: entries.length ? 'good' : 'other'});
    lead.root.addClass('library-wrap-lead');
    lead.body.createDiv({cls: 'fp-hub-title', text: `Your ${year}`});
    const top = lead.body.createDiv({cls: 'library-wrap-lead-row'});
    if (entries.length) leadFigure(top, {label: 'Finished', value: [{value: entries.length.toLocaleString()}], caption: current ? `Up to ${new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short'}).format(today)}` : undefined});
    else {top.addClass('is-empty'); stateLine(top, {kind: 'empty', text: `Nothing finished in ${year}${year >= today.getFullYear() ? ' yet' : ''}`, signal});}
    const choices = [years.earlier, year, years.later].filter((value): value is number => value !== null);
    if (choices.length > 1) {
        let last: MouseEvent | KeyboardEvent | null = null;
        const switcher = segmented(top, {
            options: choices.map(value => ({value: String(value), label: String(value)})), value: String(year), name: 'Year', identity: 'year', signal,
            onChange: value => {
                const event = last ?? new MouseEvent('click'), aside = event.metaKey || event.ctrlKey;
                void openLibraryPage(app, Number(value), event);
                // Opened in a new tab: this page still shows its own year.
                if (aside) switcher.set(String(year));
            },
        });
        for (const type of ['click', 'keydown'] as const) switcher.element.addEventListener(type, event => {last = event;}, {capture: true, signal});
    }
    if (!entries.length) return;
    const annual = annualNotes(app), items: CountItem[] = [], kinds: string[] = [];
    for (const key of HOME_MEDIA) {
        if (!totals[key]) continue;
        const target = annual.get(`${key}:${year}`);
        const label = (key === 'tv' ? 'TV ' : '') + MEDIA_NOUNS[key][totals[key] === 1 ? 0 : 1];
        items.push({count: totals[key], label, identity: `year-${key}`, onClick: target ? event => {openAnnual(app, `${key}:${year}`, target, event);} : undefined});
        kinds.push(key);
    }
    const ledger = counts(sectionOf(lead.body), items, signal);
    [...ledger.children].forEach((el, i) => (el as HTMLElement).dataset.medium = kinds[i]);
    const ones = numberOnes(entries, year);
    if (ones.length) {
        const winners = section(box, 'Your number ones').card.createDiv({cls: 'library-wrap-ones'});
        for (const entry of ones) {
            const item = titleLink(winners, 'library-wrap-one', entry.row.file, entry.medium);
            const paint = (cover: HTMLElement) => paintPosterSignals(cover, posterSignals(fmOf(entry.row), entry.medium, {status: false}));
            paint(coverInto(item, entry, true, paint));
            item.createDiv({cls: 'library-wrap-one-title', text: entry.row.title});
            item.createDiv({cls: 'library-wrap-one-meta', text: noun[entry.medium]});
        }
    }
    const busiest = busiestMonth(entries);
    if (busiest) {
        const part = section(box, `${monthLabel(busiest.key)} was your busiest month`, busiest.finishes.length);
        const chart = part.card.createDiv({cls: 'lhm-chart'}), plot = chart.createDiv({cls: 'lhm-bars'});
        hiddenLabel(chart, plot, 'Finishes by month');
        for (let month = 1; month <= 12; month++) {
            const key = `${year}-${String(month).padStart(2, '0')}`, monthEntries = entries.filter(entry => entry.date.startsWith(key));
            const column = plot.createDiv({cls: `lhm-column${key === busiest.key ? ' is-busiest' : ''}`});
            const stack = column.createDiv({cls: 'lhm-track'}).createDiv({cls: 'lhm-bar'});
            stack.setCssProps({height: `${monthEntries.length / busiest.finishes.length * 100}%`});
            for (const medium of HOME_MEDIA) {const count = monthEntries.filter(entry => entry.medium === medium).length; if (count) stack.createDiv({cls: `lhm-segment is-${medium}`}).setCssProps({'--lhm-share': String(count)});}
            column.createSpan({cls: 'lhm-month', text: monthLabel(key, 'narrow'), attr: {'aria-hidden': 'true'}});
            hiddenText(column, `${monthLabel(key)}, ${monthEntries.length}`);
        }
        const finishedMedia = new Set(entries.map(entry => entry.medium));
        const series = HOME_MEDIA.filter(medium => finishedMedia.has(medium));
        if (series.length > 1) {
            const key = legend(chart, series.map(medium => ({label: mediumLabel[medium], mark: 'bar'})));
            series.forEach((medium, index) => key.children[index].classList.add(`is-${medium}`));
        }
        const monthShelf = shelf('', busiest.finishes.map(entry => ({...entry, meta: displayDate(entry.date, false)})), undefined, true);
        if (monthShelf) {monthShelf.querySelector('.lhm-head')?.remove(); const strip = monthShelf.querySelector<HTMLElement>('.lhm-flow'); if (strip) part.card.append(strip); monthShelf.remove();}
    }
    const path = file.path;
    const currentPage = () => !signal.aborted && box.parentElement === root && file.path === path
        && /^Library\/Your \d{4}\.md$/u.test(path) && Number(file.basename.slice(5)) === year && app.vault.getFileByPath(path) === file;
    const currentEntry = ({medium, row}: Finish) => currentPage() && canOpen(medium, row.file);
    const ends = firstAndLast(entries);
    if (ends) {
        const list = section(box, current ? 'First and latest' : 'First and last').card.createDiv({cls: 'lhm-list'});
        const first = listRow(list, ends.first, `First · ${displayDate(ends.first.date, false)}`, displayedFinishGrade(ends.first, deps.historySource));
        const last = listRow(list, ends.last, `${current ? 'Latest' : 'Last'} · ${displayDate(ends.last.date, false)}`, displayedFinishGrade(ends.last, deps.historySource));
        if (deps.historySource) void showMovieWatchGrades(deps.historySource,
            [{entry: ends.first, link: first}, {entry: ends.last, link: last}], () => root.isConnected && currentEntry(ends.first) && currentEntry(ends.last));
    }
    const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const empty = emptyYears.get(year)?.get(root);
    if (!fm['Favourite Line'] && empty?.length === entries.length && entries.every(({row}, i) => row.file === empty[i])) {
        if (!arrived.has(file.path)) {arrived.add(file.path); arrive(box);}
        return;
    }
    const lineCard = section(box, 'Your line').card;
    const lineBody = lineCard.createDiv({cls: 'library-wrap-line'});
    const paintLine = (line: string, from: string) => {
        lineBody.empty();
        if (line) {
            lineBody.createEl('blockquote', {text: line});
            const match = /^\[\[([^|\]]+)(?:\|([^\]]+))?\]\]$/u.exec(from);
            if (match) {
                const target = app.metadataCache.getFirstLinkpathDest(match[1], file.path);
                if (target) {
                    const title = titles.get(target), label = match[2] || target.basename;
                    if (title) titleLink(lineBody, 'library-wrap-line-from', target, title.medium).setText(label);
                    else lineBody.createSpan({cls: 'library-wrap-line-from', text: label});
                }
            }
        }
        lineBody.createEl('button', {cls: 'lhm-clear', text: line ? 'Change…' : 'Pick a line…', attr: {type: 'button'}}).addEventListener('click', () => {
            if (!currentPage() || !entries.every(currentEntry)) return;
            const changed = () => new Notice('Couldn’t confirm the save. Check your year in review before trying again.');
            // Capture the original recap before reading reviews. The process callback sees raw bytes, including a BOM.
            const before = (app.vault.adapter ? app.vault.adapter.read(path) : app.vault.read(file)).catch(() => undefined);
            new LinePicker(app, entries, year, currentEntry, async picked => {
                const source = entries.find(({row}) => titles.get(row.file)?.path === picked.path);
                const link = `[[${picked.path.replace(/\.md$/u, '')}|${picked.title}]]`;
                try {
                    const original = await before;
                    if (!source || original === undefined || !matchesLibraryPage(original, year) || !currentEntry(source)) {changed(); return;}
                    const saved = splitMediaFrontmatter(original).fm;
                    if ((saved['Favourite Line'] ?? '') !== line || (saved['Favourite Line From'] ?? '') !== from) {changed(); return;}
                    const title = source.row.file, {mtime, ctime, size} = title.stat;
                    const valid = () => currentEntry(source) && title.stat.mtime === mtime && title.stat.ctime === ctime && title.stat.size === size
                        && yearFinishes(finishes(deps.rows()), year).some(entry => entry.medium === source.medium
                            && entry.row.file === title && entry.row.title === picked.title && entry.date === source.date);
                    if (!valid()) {changed(); return;}
                    const review = documentReview(await app.vault.read(title));
                    if (!valid() || !review || !candidateLines([{...picked, date: source.date, text: review.text}]).some(item => item.line === picked.line)) {
                        changed(); return;
                    }
                    const patch = {'Favourite Line': picked.line, 'Favourite Line From': link};
                    await new ProductionEdits(app).editMany([{file, patch}], `Your line for ${year} is set`, {
                        validate: (target, text) => {
                            if (target !== file || text !== original || !valid()) throw new Error('The year or review changed');
                        },
                    });
                    if (currentPage()) paintLine(picked.line, link);
                } catch {changed();}
            }, () => {
                if (!currentPage() || !entries.every(currentEntry)) return;
                const roots = emptyYears.get(year) ?? new WeakMap<HTMLElement, TFile[]>();
                emptyYears.set(year, roots.set(root, entries.map(({row}) => row.file)));
                if (!line) lineCard.remove();
            }).open();
        });
    };
    paintLine(String(fm['Favourite Line'] ?? ''), String(fm['Favourite Line From'] ?? ''));
    if (!arrived.has(file.path)) {arrived.add(file.path); arrive(box);}
}
