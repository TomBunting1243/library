import {hasMovieEventGrade, showMovieWatchGrades, type WatchGradeTarget} from './home-watch-grades';
import type {HistorySource} from './title-history-data';
import {HOME_PATH} from './hub-ownership';
import type {TvAiring} from './tv-airing';
import {playlistMemberMedium, type PlaylistState} from './playlist-model';
import {seeAll} from './credits-widget';
import {paintPosterSignals, posterSignals} from './poster-signals';
import {Notice, type App, type TFile} from 'obsidian';
import type {Medium} from './media-lens-schemas';
import type {MediaRow} from './lens-index';
import {recentHighlights} from './book-signals';
import {MEDIA, fmOf, hubProgress, hubSub, names, type ActivityRow} from './dashboard-media';
import {beginFolio} from './dashboard-hub';
import {glyph, hiddenLabel, hiddenText, menuFrom, typographicCover} from './dashboard-ui';
import {attachFileMenu} from './file-menu';
import {displayDate, displayGrade} from './display-format';
import {canGradeRead} from './watch-dates';
import {engagedAge} from './engaged';
import type {MediaFolderRevision} from './media-folders';
import {indexedTvActivity} from './tv-indexed-activity';
import {nextStep} from './now-view';
import {attentionRow} from './one-at-a-time';
import {waitingLabel} from './stalled-sheet';
import {openLibraryPage} from './library-pages';
import {openLibraryHub} from './library-nav';
import {toastMessage} from './undo-toast';
import {HOME_MEDIA, MEDIUM_NOUN, comingUp, dayKey, filmHours, finishes, gradeOf, homeMotion, unviewedCount, monthBars, monthAt, monthBreakdown, pastThisMonth, recentlyAdded, yearStats, type ContinueRow, type Finish, type HomeRow, type HomeRows, type MonthBar} from './home-model';






export interface HomeDeps {
    historySource?: HistorySource;
    followed?(): PlaylistState[];
    app: App;
    tvAiring?: TvAiring;
    rows(): HomeRows;
    isMediaPending?(medium: Medium): boolean;
    readMediaFolders?: () => MediaFolderRevision;
    openLog?: () => void;
    openTimeline?: () => void;
    openSearch?: () => void;
    openSaved?: () => void;
    cover(file: TFile): string;
    runCommand(id: string, options: {targetFilePath: string}): Promise<void>;
    now?: () => Date;
    /** Feature scout 5: the last day Keep watching holds a title, and the sheet for what's waiting. */
    heldUntil(path: string): string;
    openWaiting?: (entries: HomeRow[]) => void;
    /** Start reading a book with fresh highlights: the status chip's own write, with its Undo. */
    startReading?(row: MediaRow): Promise<unknown>;
    canOpen?(medium: Medium, file: TFile): boolean;
    active?(): boolean;
    receiptActive?(): boolean;
}

/** The month a tap picked survives the live re-render (a note changed), not a reload. */
const picked = new WeakMap<HTMLElement, string>();
const homeReleases = new WeakMap<HTMLElement, () => void>();
type CountMode = 'all' | 'unviewed';
const COUNT_KEY = 'library-home-count';
const MOTION_WORD: Record<Medium, string> = {movie: 'in queue', tv: 'watching', book: 'reading', game: 'playing'};
const ADD: Array<[Medium, string, string]> = [['movie', 'Movie…', 'add-movie'], ['tv', 'Show…', 'add-tv'], ['book', 'Book…', 'add-book'], ['game', 'Game…', 'add-game']];
const monthName = (key: string, year = true) => new Intl.DateTimeFormat(undefined, {month: 'long', ...(year ? {year: 'numeric'} : {}), timeZone: 'UTC'}).format(new Date(`${key}-01T00:00:00Z`));
const monthInitial = (key: string) => new Intl.DateTimeFormat(undefined, {month: 'narrow', timeZone: 'UTC'}).format(new Date(`${key}-01T00:00:00Z`));

const monthShort = (key: string) => new Intl.DateTimeFormat(undefined, {month: 'short', timeZone: 'UTC'}).format(new Date(`${key}-01T00:00:00Z`)).replace(/\.$/u, '').slice(0, 3);
const plural = (n: number, [one, many]: [string, string]) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function withTvProgress(app: App, rows: MediaRow[], read: HomeDeps['readMediaFolders'], canOpen: HomeDeps['canOpen'], today = new Date()): ActivityRow[] {
    if (!read) return rows;
    const through = dayKey(today);
    return rows.map(row => {
        if (String(fmOf(row).Status).trim() !== 'Watching' || canOpen?.('tv', row.file) === false) return row;
        const events = indexedTvActivity(app, row.file, read).filter(event => event.date <= through);
        return events.length ? {...row, episodeActivity: {latest: events[0].date, count: events.length}} : row;
    });
}

/** A redraw replaces this root's previous bindings. Release the final draw when its owner unloads. */
export function renderHome(root: HTMLElement, file: TFile, deps: HomeDeps): () => void {
    homeReleases.get(root)?.();
    const {app} = deps, today = deps.now?.() ?? new Date();
    const rows = deps.rows();
    // Read once per paint. A partial index still has usable rows and actions.
    const pending = new Set<Medium>(HOME_MEDIA.filter(medium => deps.isMediaPending?.(medium)));
    const loading = pending.size > 0;
    const loadingHistory = 'Loading history…';
    const provisional = (n: number) => n ? `${n.toLocaleString()}+` : '…';
    const held = (path: string) => deps.heldUntil(path);
    const tv = withTvProgress(app, rows.tv, deps.readMediaFolders, deps.canOpen?.bind(deps), today);
    const motion = homeMotion({...rows, tv}, today, held, (row: ActivityRow) => row.episodeActivity?.latest);
    let countMode: CountMode = (() => { try { return app.loadLocalStorage(COUNT_KEY) === 'unviewed' ? 'unviewed' : 'all'; } catch { return 'all'; } })();
    const all = finishes(rows);
    const box = beginFolio(root, 'library-home library-ui');
    const current = () => homeReleases.get(root) === release && root.isConnected && box.parentElement === root && deps.active?.() !== false;
    const {section, shelf, listRow} = homeParts(box, deps);

    /* ------------------------------------------------------------ header: title, facts, Add, a tile per library */
    const total = HOME_MEDIA.reduce((sum, medium) => sum + rows[medium].length, 0);
    const thisYear = all.filter(entry => entry.date.startsWith(`${today.getFullYear()}-`) && entry.date <= dayKey(today)).length;
    const header = box.createDiv({cls: 'fp-card fp-hub lhm-hub'});
    const top = header.createDiv({cls: 'fp-hub-top'});
    const titles = top.createDiv({cls: 'fp-copy'});
    const title = titles.createDiv({cls: 'fp-hub-title', text: 'Library'});
    if (file.path === HOME_PATH) title.addClass('library-index-title');

    const facts = titles.createDiv({cls: 'fp-identity'});
    const actions = top.createDiv({cls: 'fp-actions fp-hub-actions'});


    const view = actions.createDiv({cls: 'library-segmented lhm-view', attr: {role: 'radiogroup'}});
    hiddenLabel(actions, view, 'Count');
    const selectCount = (value: CountMode) => {
        if (!current() || countMode === value) return;
        countMode = value;
        try { app.saveLocalStorage(COUNT_KEY, value); } catch { /* the choice still applies here */ }
        showCounts();
    };
    const segments = (['all', 'unviewed'] as const).map(value => {
        const button = view.createEl('button', {cls: 'library-segment', text: value === 'all' ? 'All' : 'Not started', attr: {type: 'button', role: 'radio'}});
        button.addEventListener('click', () => selectCount(value));
        return {value, button};
    });
    const moveCount = (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !current()) return;
        const index = segments.findIndex(({button}) => button === event.target);
        if (index < 0) return;
        let next: number;
        switch (event.key) {
            case 'ArrowLeft': case 'ArrowUp': next = (index + segments.length - 1) % segments.length; break;
            case 'ArrowRight': case 'ArrowDown': next = (index + 1) % segments.length; break;
            case 'Home': next = 0; break;
            case 'End': next = segments.length - 1; break;
            default: return;
        }
        event.preventDefault();
        event.stopPropagation();
        selectCount(segments[next].value);
        segments[next].button.focus({preventScroll: true});
    };
    view.addEventListener('keydown', moveCount);
    if (deps.openTimeline) {
        const timeline = actions.createEl('button', {cls: 'lhm-timeline', attr: {type: 'button'}});
        glyph(timeline, 'calendar-days');
        timeline.appendText('Timeline');
        timeline.addEventListener('click', () => {
            if (timeline.isConnected && deps.active?.() !== false) deps.openTimeline?.();
        });
    }
    const log = actions.createEl('button', {cls: 'lhm-log', attr: {type: 'button'}});
    glyph(log, 'check-circle');
    log.appendText('Log…');
    log.addEventListener('click', () => deps.openLog?.());
    const add = actions.createEl('button', {cls: 'mod-cta', attr: {type: 'button'}});
    glyph(add, 'plus');
    add.appendText('Add');
    add.addEventListener('click', () => menuFrom(add, ADD.map(([medium, label, command]) => ({label, icon: MEDIA[medium].icon, run: () =>
        deps.runCommand(command, {targetFilePath: file.path}).catch(() => { new Notice('Couldn’t open the form. Wait for syncing to finish and try again.'); })}))));

    const counts: Array<{el: HTMLElement; all: number; unviewed: number; tile: HTMLElement; medium: Medium}> = [];
    const tiles = header.createDiv({cls: 'lhm-tiles', attr: {role: 'navigation'}});
    hiddenLabel(header, tiles, 'Libraries');
    for (const medium of HOME_MEDIA) {
        const def = MEDIA[medium];
        const tile = tiles.createEl('a', {cls: 'lhm-tile', attr: {href: def.hubNote, 'data-href': def.hubNote}});
        tile.addEventListener('click', event => {
            event.preventDefault();
            if (deps.active?.() === false) return;
            openLibraryHub(app, def.hubNote, () => deps.active?.() !== false, {
                newTab: event.metaKey || event.ctrlKey, receiptActive: () => deps.receiptActive?.() !== false,
            });
        });
        const name = tile.createDiv({cls: 'lhm-tile-name'});
        glyph(name, def.icon);
        name.createSpan({text: def.label});
        const partial = pending.has(medium);
        counts.push({el: tile.createDiv({cls: 'lhm-tile-count'}), tile, medium, all: rows[medium].length, unviewed: unviewedCount(medium, rows[medium])});
        const moving = motion.counts[medium];
        tile.createDiv({cls: `lhm-tile-motion ${moving ? (medium === 'movie' ? 'is-blue' : 'is-green') : 'is-quiet'}`, text: moving
            ? `${partial ? provisional(moving) : moving} ${MOTION_WORD[medium]}`
            : partial ? 'Loading…' : `0 ${MOTION_WORD[medium]}`});
    }
    if (deps.openSearch || deps.openSaved) {
        const nav = header.createDiv({cls: 'lhm-navigation'});
        for (const [name, icon, label, open] of [
            ['search', 'search', 'Search Library', deps.openSearch],
            ['saved', 'bookmark', 'Saved items', deps.openSaved],
        ] as const) {
            if (!open) continue;
            const button = nav.createEl('button', {cls: `lhm-destination lhm-${name}`, attr: {type: 'button'}});
            glyph(button, icon);
            button.createSpan({text: label});
            glyph(button, 'chevron-right');
            button.addEventListener('click', () => {
                if (!button.isConnected || deps.active?.() === false) return;
                button.focus({preventScroll: true});
                open();
            });
        }
    }
    const showCounts = () => {
        for (const {button, value} of segments) {
            const selected = value === countMode;
            button.tabIndex = selected ? 0 : -1;
            button.toggleClass('is-on', selected);
            button.setAttribute('aria-checked', String(selected));
        }
        for (const count of counts) {
            const n = countMode === 'all' ? count.all : count.unviewed;
            const partial = pending.has(count.medium);
            count.el.setText(partial ? provisional(n) : n.toLocaleString());
            count.el.toggleClass('is-zero', !n && !partial);
            if (partial) {
                const word = countMode === 'all' ? plural(n, ['title', 'titles']) : `${n.toLocaleString()} not started`;
                const moving = motion.counts[count.medium];
                const label = [MEDIA[count.medium].label, countMode === 'all' ? 'Loading titles' : 'Loading counts'];
                if (n) label.push(`${word} so far`);
                if (moving) label.push(`${moving} ${MOTION_WORD[count.medium]} so far`);
                count.tile.setAttribute('aria-label', label.join(', '));
            }
        }
        const n = countMode === 'all' ? total : counts.reduce((sum, count) => sum + count.unviewed, 0);
        const label = countMode === 'all' ? plural(n, ['title', 'titles']) : `${n.toLocaleString()} not started`;
        facts.setText(!loading ? label : n ? `Loading · ${label} so far` : countMode === 'all' ? 'Loading titles…' : 'Loading counts…');
    };
    showCounts();

    /* ------------------------------------------------------------ shelves */
    const {moving, waiting} = motion, openWaiting = deps.openWaiting;
    const continueEntries: Array<HomeRow & {meta: string | string[]; progress?: number | null; link?: TFile; title?: string; signals?: false}> = moving.map(entry => ({...entry, progress: hubProgress(MEDIA[entry.medium], entry.row), meta: continueMeta(entry, today)}));
    const followed = (deps.followed?.() ?? []).filter(state => state.next && state.done < state.total).map(state => {
        const next = state.next!, fm = app.metadataCache.getFileCache(next)?.frontmatter ?? {}, medium = playlistMemberMedium(fm, next, state.memberFolder) as Medium;
        return {row: {file: next, frontmatter: fm, title: String(fm.Title ?? next.basename).replace(/\s*\(\d{4}\)$/u, ''), year: String(fm.Year ?? '')}, medium, link: state.file, title: state.title, signals: false as const, progress: state.done / state.total, meta: `${state.done} of ${state.total} · Next: ${String(fm.Title ?? next.basename).replace(/\s*\(\d{4}\)$/u, '')}`};
    }).filter(entry => !!entry.medium && deps.canOpen?.(entry.medium, entry.row.file) !== false);
    const beforeMovies = continueEntries.findIndex(entry => entry.medium === 'movie');
    continueEntries.splice(beforeMovies < 0 ? continueEntries.length : beforeMovies, 0, ...followed);
    // Feature scout 5: when everything in motion has gone quiet, the card stays to hold the decision.
    const continued = shelf('Continue', continueEntries.slice(0, 16), continueEntries.length, true, false, {continueSignals: true, partial: loading})
        ?? (waiting.length && openWaiting ? section(box, 'Continue').card : null);
    continued?.addClass('lhm-continue');
    if (continued && openWaiting && waiting.length) attentionRow(continued.createDiv({cls: 'library-attention'}), waitingLabel(waiting.length), () => openWaiting(waiting));
    const checkedDays = deps.tvAiring?.checkedDays(today);
    const checked = (card: HTMLElement) => { if (checkedDays != null && checkedDays >= 3) card.createDiv({cls: 'lhm-checked', text: `Checked ${checkedDays} days ago`}); };
    const fold = (head: HTMLElement, list: HTMLElement, total: number, limit: number) => {
        const items = [...list.children];
        items.forEach((item, i) => item.toggleClass('is-hidden', i >= limit));
        if (total > limit) seeAll(head, total, open => items.forEach((item, i) => item.toggleClass('is-hidden', !open && i >= limit)));
    };
    const fresh = deps.tvAiring?.fresh(rows.tv, today) ?? [];
    if (fresh.length) {
        const {card, head} = section(box, 'New episodes', fresh.length, pending.has('tv'));
        const list = card.createDiv({cls: 'lhm-list'});
        for (const {row, news, date} of fresh) listRow(list, {row, medium: 'tv'}, `Latest aired ${displayDate(date, date.slice(0, 4) !== String(today.getFullYear()))}`, news.kind === 'episodes' ? `${news.n} new` : `Season ${news.season} is out`, 'is-blue');
        fold(head, list, fresh.length, 5);
        checked(card);
    }
    /* Book notes with a recent highlight date can be moved to Continue in one tap. */
    const highlighted = deps.startReading ? recentHighlights(rows.book, today) : [];
    if (highlighted.length) {
        const {card} = section(box, 'Highlighted lately', highlighted.length, pending.has('book'));
        const list = card.createDiv({cls: 'lhm-list'});
        for (const {row, time} of highlighted.slice(0, 5)) {
            const line = list.createDiv({cls: 'lhm-row-action'});
            listRow(line, {row, medium: 'book'}, `Highlighted ${engagedAge(time, today.getTime()).toLowerCase()}`, '');
            const start = line.createEl('button', {text: 'Start reading', attr: {type: 'button'}});
            start.addEventListener('click', () => {
                if (deps.canOpen?.('book', row.file) === false) return;
                start.disabled = true;
                line.addClass('is-hidden');
                void deps.startReading?.(row).catch((error: unknown) => {
                    start.disabled = false;
                    line.removeClass('is-hidden');
                    new Notice(error instanceof Error && 'uncertainPaths' in error
                        ? toastMessage(error)
                        : 'Couldn’t change that note · try again');
                });
            });
        }
    }
    shelf('Recently added', recentlyAdded(rows, 16).map(entry => ({...entry, meta: `${MEDIUM_NOUN[entry.medium]} · ${displayDate(entry.date, entry.date.slice(0, 4) !== String(today.getFullYear()))}`})));

    /* ------------------------------------------------------------ the year so far, and twelve months */
    const year = section(box, `${today.getFullYear()} so far`, thisYear, loading);
    year.card.addClass('lhm-year');
    if (thisYear) year.head.createEl('button', {cls: 'lhm-clear', text: `Your ${today.getFullYear()}`, attr: {type: 'button'}}).addEventListener('click', event => {void openLibraryPage(app, today.getFullYear(), event);});
    const stats = year.card.createDiv({cls: 'lhm-stats'});
    const statWords: Record<Medium, string> = {movie: 'Movies watched', tv: 'Shows finished', book: 'Books finished', game: 'Games finished'};
    for (const stat of yearStats(all, today)) {
        const tile = stats.createDiv({cls: 'lhm-stat'});
        const partial = pending.has(stat.medium);
        const value = tile.createDiv({cls: `lhm-stat-value${stat.count || partial ? '' : ' is-zero'}`, text: partial ? provisional(stat.count) : stat.count.toLocaleString()});
        if (partial) {
            value.setAttribute('aria-hidden', 'true');
            if (stat.count) hiddenText(tile, `${stat.count.toLocaleString()} so far`);
            else if (stat.lastYear) hiddenText(tile, 'Loading');
        }
        tile.createDiv({cls: 'lhm-stat-label', text: statWords[stat.medium]});
        const previous = `Last year by now: ${stat.lastYear.toLocaleString()}`;
        tile.createDiv({cls: 'lhm-stat-compare', text: !partial ? previous : stat.lastYear ? `${previous} so far` : 'Loading…'});
    }
    const hours = filmHours(all, today);
    if (hours) {
        const tile = stats.createDiv({cls: 'lhm-stat'});
        const partial = pending.has('movie');
        const value = tile.createDiv({cls: 'lhm-stat-value', text: partial ? provisional(hours) : hours.toLocaleString()});
        if (partial) {
            value.setAttribute('aria-hidden', 'true');
            hiddenText(tile, `${hours.toLocaleString()} so far`);
        }
        tile.createDiv({cls: 'lhm-stat-label', text: 'Hours of film'});
        tile.createDiv({cls: 'lhm-stat-compare', text: partial ? 'Loading…' : `${Math.round(hours / Math.max(1, dayOfYear(today)) * 7 * 10) / 10} a week`});
    }

    const bars = monthBars(all, today), peak = Math.max(1, ...bars.map(bar => bar.total));
    const twelve = bars.reduce((sum, bar) => sum + bar.total, 0);
    const chart = year.card.createDiv({cls: 'lhm-chart'});
    // Nothing in twelve months: one line with the next step, not an empty chart.
    if (!twelve) chart.addClass('is-empty');
    const readout = chart.createDiv({cls: 'lhm-readout', attr: {'aria-live': loading ? 'off' : 'polite'}});
    const readTitle = readout.createSpan({cls: 'lhm-readout-title'}), readText = readout.createSpan({cls: 'lhm-readout-text'});
    const plot = chart.createDiv({cls: 'lhm-bars'});
    hiddenLabel(chart, plot, 'Finishes by month');
    const columns = new Map<string, HTMLButtonElement>();
    let selected = picked.get(root) ?? '';
    if (selected && !bars.some(bar => bar.key === selected)) selected = '';
    const breakdown = (bar: MonthBar | null) => {
        if (loading && !(bar ? bar.total : twelve)) return loadingHistory;
        const label = bar ? monthBreakdown(bar) : plural(twelve, ['finish', 'finishes']);
        return loading ? `${label} so far` : label;
    };
    const show = (bar: MonthBar | null) => {
        readTitle.setText(bar ? monthName(bar.key) : 'Last 12 months');
        readText.setText(breakdown(bar));
    };
    const showPicked = () => show(bars.find(bar => bar.key === selected) ?? null);
    let scrub: {pointer: number; first: number; current: number; left: boolean} | null = null;
    let suppressClickUntil = 0;
    const pick = (key: string, clear = true) => {
        selected = clear && selected === key ? '' : key;
        if (selected) picked.set(root, selected); else picked.delete(root);
        for (const [columnKey, el] of columns) el.setAttribute('aria-pressed', String(columnKey === selected));
        showPicked(); drawFinished();
    };
    for (const bar of bars) {
        const column = plot.createEl('button', {cls: 'lhm-column', attr: {type: 'button', 'aria-pressed': String(bar.key === selected)}});
        if (bar.key === bars[bars.length - 1].key) column.addClass('is-current');
        const track = column.createDiv({cls: 'lhm-track'});


        const stack = track.createDiv({cls: 'lhm-bar'});
        const height = `${bar.total ? Math.max(4, Math.round(bar.total / peak * 100)) : 0}%`;
        stack.setCssProps({height});
        // Direct labels where they matter: this month (even at 0) and the busiest month.
        if (column.hasClass('is-current') || bar.total === peak && bar.total > 0) track.createSpan({cls: 'lhm-value', text: loading ? provisional(bar.total) : String(bar.total), attr: {'aria-hidden': 'true'}}).setCssProps({'--lhm-value-at': height});
        for (const medium of HOME_MEDIA) if (bar.counts[medium]) stack.createDiv({cls: `lhm-segment is-${medium}`}).setCssProps({'--lhm-share': String(bar.counts[medium])});

        const label = column.createSpan({cls: 'lhm-month', attr: {'aria-hidden': 'true'}});
        label.createSpan({cls: 'lhm-month-short', text: monthShort(bar.key)});
        label.createSpan({cls: 'lhm-month-initial', text: monthInitial(bar.key)});
        hiddenText(column, `${monthName(bar.key)}, ${breakdown(bar)}`);
        column.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse' && !scrub) show(bar); });
        column.addEventListener('focus', () => { if (!scrub) show(bar); });
        column.addEventListener('blur', () => { if (!scrub) showPicked(); });
        column.addEventListener('click', () => { if (Date.now() >= suppressClickUntil) pick(bar.key); });
        columns.set(bar.key, column);
    }
    // The key names each colour (identity is never colour alone); a medium with no finishes in the twelve months stays out.
    const key = chart.createDiv({cls: 'lhm-key', attr: {'aria-hidden': 'true'}});
    for (const medium of HOME_MEDIA) if (bars.some(bar => bar.counts[medium])) { const item = key.createSpan({cls: 'lhm-key-item'}); item.createSpan({cls: `lhm-key-dot is-${medium}`}); item.createSpan({text: MEDIA[medium].noun[1].replace(/^./u, c => c.toUpperCase())}); }
    plot.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse' && !scrub) showPicked(); });
    const preview = (x: number) => {
        if (!scrub) return;
        const rect = plot.getBoundingClientRect();
        const index = monthAt(x, rect.left, rect.width, bars.length);
        if (index !== scrub.first) scrub.left = true;
        scrub.current = index;
        for (const [key, el] of columns) el.toggleClass('is-scrub', key === bars[index].key);
        show(bars[index]);
    };
    const endScrub = (commit: boolean) => {
        if (!scrub) return;
        const state = scrub; scrub = null;
        plot.removeClass('is-scrubbing');
        for (const el of columns.values()) el.removeClass('is-scrub');
        suppressClickUntil = Date.now() + 500;
        if (commit) pick(bars[state.current].key, !state.left); else showPicked();
    };
    // Leave the outer 16px to the system edge gesture while keeping the first and last columns reachable.
    const inScrubZone = (x: number) => x >= 16 && x <= plot.ownerDocument.defaultView!.innerWidth - 16;
    for (const type of ['touchstart', 'touchmove'] as const) {
        plot.addEventListener(type, event => { if (scrub) event.stopPropagation(); }, {capture: true, passive: true});
    }
    plot.addEventListener('pointerdown', event => {
        if (event.pointerType === 'mouse' || scrub || !inScrubZone(event.clientX)) return;
        const rect = plot.getBoundingClientRect(), index = monthAt(event.clientX, rect.left, rect.width, bars.length);
        scrub = {pointer: event.pointerId, first: index, current: index, left: false};
        plot.setPointerCapture(event.pointerId); plot.addClass('is-scrubbing'); preview(event.clientX);
    });
    plot.addEventListener('pointermove', event => { if (scrub?.pointer === event.pointerId) preview(event.clientX); });
    plot.addEventListener('pointerup', event => { if (scrub?.pointer === event.pointerId) { preview(event.clientX); endScrub(true); } });
    plot.addEventListener('pointercancel', event => { if (scrub?.pointer === event.pointerId) endScrub(false); });
    plot.addEventListener('lostpointercapture', event => { if (scrub?.pointer === event.pointerId) endScrub(false); });
    showPicked();

    /* ------------------------------------------------------------ recently finished (or the picked month), coming up */
    const past = pastThisMonth(all, today);
    shelf(`${monthName(dayKey(today).slice(0, 7), false)} in past years`, past.map(entry => ({...entry, meta: [entry.date.slice(0, 4), entry.rewatch ? entry.medium === 'book' ? 'Reread' : 'Rewatch' : ''].filter(Boolean).join(' · ')})), past.length, true, false, {partial: loading});

    const lists = box.createDiv({cls: 'lhm-lists'});
    const finishedCard = section(lists, 'Recently finished');
    const finishedList = finishedCard.card.createDiv({cls: 'lhm-list'});
    if (HOME_MEDIA.some(medium => rows[medium].length) || app.vault.getFileByPath('Library/Reviews.md')) {
        finishedCard.head.addClass('lhm-review-head');
        finishedCard.head.createEl('button', {cls: 'lhm-clear lhm-reviews-link', text: 'Reviews', attr: {type: 'button'}})
            .addEventListener('click', event => {void openLibraryPage(app, 'Reviews', event);});
    }
    const clear = finishedCard.head.createEl('button', {cls: 'lhm-clear', text: 'Show recent', attr: {type: 'button'}});
    clear.addEventListener('click', () => { selected = ''; picked.delete(root); for (const el of columns.values()) el.setAttribute('aria-pressed', 'false'); showPicked(); drawFinished(); });
    let finishedPaint = 0;
    function drawFinished(): void {
        const paint = ++finishedPaint;
        finishedList.empty();
        const month = selected;
        finishedCard.heading.setText(month ? monthName(month) : 'Recently finished');
        clear.toggleClass('is-hidden', !month);
        const entries: Finish[] = month ? all.filter(entry => entry.date.startsWith(month) && entry.date <= dayKey(today)) : all.filter(entry => entry.date <= dayKey(today)).slice(0, 8);
        if (!entries.length) { finishedList.createDiv({cls: 'lhm-empty', text: loading ? loadingHistory : month ? `Nothing finished in ${monthName(month, false)}` : 'No finished titles yet. Open a title to log a finish.'}); return; }
        const targets: WatchGradeTarget[] = [];
        for (const entry of entries) {
            const meta = [MEDIUM_NOUN[entry.medium], displayDate(entry.date, entry.date.slice(0, 4) !== String(today.getFullYear())), entry.rewatch ? entry.medium === 'book' ? 'Reread' : 'Rewatch' : ''].filter(Boolean).join(' · ');
            const link = listRow(finishedList, entry, meta, displayedFinishGrade(entry, deps.historySource));
            if (entry.medium === 'movie') targets.push({entry, link});
        }
        if (targets.length && deps.historySource) {
            void showMovieWatchGrades(deps.historySource, targets, () => current() && paint === finishedPaint);
        }
    }

    const upcoming = comingUp(rows, today, 30, deps.tvAiring?.upcoming(rows.tv, today));
    if (upcoming.length) {
        const soon = section(lists, 'Coming up', upcoming.length, loading);
        const list = soon.card.createDiv({cls: 'lhm-list'});
        for (const entry of upcoming) listRow(list, entry, `${entry.label ?? MEDIUM_NOUN[entry.medium]} · ${dueIn(entry.date, today)}`, displayDate(entry.date, entry.date.slice(0, 4) !== String(today.getFullYear())));
        fold(soon.head, list, upcoming.length, 8);
        checked(soon.card);
    }

    const strip = continued?.querySelector<HTMLElement>('.lhm-continue-signals');
    const stopFade = strip && watchContinue(root, strip, current);
    function release(): void {
        if (homeReleases.get(root) !== release) return;
        homeReleases.delete(root);
        view.removeEventListener('keydown', moveCount);
        stopFade?.();
    }
    homeReleases.set(root, release);
    drawFinished();
    return release;
}

/** The host can change kit in place. An item or its gap may change even when the viewport keeps its width. */
function watchContinue(root: HTMLElement, strip: HTMLElement, current: () => boolean): () => void {
    const win = root.ownerDocument.defaultView;
    const sync = () => {
        if (!current() || !strip.isConnected) return;
        strip.toggleClass('is-at-end', Math.abs(strip.scrollLeft) + strip.clientWidth >= strip.scrollWidth - 1);
    };
    const reveal = () => {
        if (!current()) return;
        const link = strip.querySelector<HTMLElement>(':scope > .lhm-item:focus-visible');
        if (!link) return;
        // Tabbing to an already peeking poster can leave it partly behind the fade.
        const item = link.getBoundingClientRect(), bounds = strip.getBoundingClientRect();
        if (item.left < bounds.left || item.right > bounds.right) link.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
    };
    const resize = win?.ResizeObserver && new win.ResizeObserver(sync);
    const appearance = win?.MutationObserver && new win.MutationObserver(sync);
    resize?.observe(strip);
    appearance?.observe(root, {attributes: true, attributeFilter: ['data-folio-appearance']});
    strip.addEventListener('scroll', sync, {passive: true});
    strip.addEventListener('focusin', reveal);
    const frame = win?.requestAnimationFrame(sync);
    return () => {
        if (frame !== undefined) win?.cancelAnimationFrame(frame);
        strip.removeEventListener('scroll', sync);
        strip.removeEventListener('focusin', reveal);
        resize?.disconnect();
        appearance?.disconnect();
    };
}

/** Continue's line: where you are and when you last were there (Now's words); a queued movie names its director. */
function continueMeta(entry: ContinueRow, today: Date): string[] {
    const {when} = entry;
    // A show reads "8 of 50" (the hub's words), so the line fits under a cover.
    const step = entry.medium === 'tv' ? hubSub(MEDIA.tv, entry.row) || nextStep(entry.row) : nextStep(entry.row);
    return [step, when === null ? '' : engagedAge(when, today.getTime())].filter(Boolean);
}
function dueIn(date: string, today: Date): string {
    const days = Math.round((Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 864e5);
    return days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}
function dayOfYear(today: Date): number { return Math.round((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) - Date.UTC(today.getFullYear(), 0, 1)) / 864e5) + 1; }

/** Only dated finish rows use this rule. Shelves and rankings still describe the whole title. */
export const finishGrade = (entry: Finish): string => displayedFinishGrade(entry);
export function displayedFinishGrade(entry: Finish, source?: HistorySource): string {
    if (hasMovieEventGrade(entry, source)) return '';
    if (entry.medium === 'book' && (entry.rewatch || !canGradeRead(fmOf(entry.row), entry.date))) return '';
    return displayGrade(gradeOf(entry.row));
}

/** Home and the yearly page share the same shelves, covers, title links and rows. */
export function homeParts(box: HTMLElement, deps: Pick<HomeDeps, 'app' | 'cover' | 'canOpen'>) {
    const {app} = deps;
    const open = (target: TFile, event: MouseEvent | KeyboardEvent) => { void app.workspace.getLeaf(event.metaKey || event.ctrlKey).openFile(target); };

    const titleLink = (parent: HTMLElement, cls: string, target: TFile, medium?: Medium, next?: TFile) => {
        const link = parent.createEl('a', {cls, attr: {href: target.path, 'data-href': target.path}});
        const path = target.path;
        const allowed = () => (!next || (link.isConnected && target.path === path && app.vault.getFileByPath(path) === target))
            && (medium === undefined || deps.canOpen?.(medium, next ?? target) !== false);
        link.addEventListener('click', event => { event.preventDefault(); if (allowed()) open(target, event); });
        attachFileMenu(app, link, () => allowed() ? target : null);
        return link;
    };
    // Callers paint once on creation. Repaint only when a failed image is replaced.
    const coverInto = (parent: HTMLElement, entry: HomeRow, typographic = false, paint?: (cover: HTMLElement) => void) => {
        const cover = parent.createDiv({cls: 'fp-cover'});
        const src = deps.cover(entry.row.file), icon = MEDIA[entry.medium].icon;
        const fallback = () => {
            if (typographic) typographicCover(cover, entry.row.title, icon);
            else {cover.empty(); glyph(cover, icon, 'fp-cover-glyph');}
        };
        if (src) {
            const image = cover.createEl('img', {attr: {alt: '', loading: 'lazy', decoding: 'async'}});
            image.addEventListener('error', () => {fallback(); paint?.(cover);}, {once: true});
            image.src = src;
        } else fallback();
        return cover;
    };
    const section = (parent: HTMLElement, title: string, count?: number, partial = false) => {
        const card = parent.createEl('section', {cls: 'fp-card lhm-section'});
        const head = card.createDiv({cls: 'lhm-head'});
        const heading = head.createDiv({cls: 'lhm-title', text: title, attr: {role: 'heading', 'aria-level': '2'}});
        if (count) {
            const value = head.createSpan({cls: 'lhm-count', text: count.toLocaleString()});
            if (partial) {
                value.appendText('+');
                value.setAttribute('aria-hidden', 'true');
                hiddenText(head, `${count.toLocaleString()} so far`);
            }
        }
        card.setAttribute('aria-labelledby', heading.id = `lhm-${title.toLowerCase().replace(/\W+/gu, '-')}-${Math.random().toString(36).slice(2, 8)}`);
        return {card, head, heading};
    };

    const shelf = (title: string, entries: Array<HomeRow & {meta: string | string[]; progress?: number | null; link?: TFile; title?: string; signals?: false}>, count?: number, quietStatus = false, expandable = false, options: {continueSignals?: boolean; partial?: boolean} = {}) => {
        if (!entries.length) return null;
        const {card, head} = section(box, title, count, options.partial);
        const strip = card.createDiv({cls: 'fp-flow lhm-flow'});
        const compact = options.continueSignals && entries.length <= 2;
        if (options.continueSignals) {
            strip.addClass('lhm-continue-signals');
            if (compact) strip.addClass('is-compact-rows');
        }
        const draw = (entry: typeof entries[number]) => {
            const item = titleLink(strip, 'fp-flow-item lhm-item', entry.link ?? entry.row.file, entry.medium, entry.link ? entry.row.file : undefined);
            const title = entry.title ?? entry.row.title;
            // Continue uses local progress and personal marks.
            const paint = (cover: HTMLElement) => {
                if (entry.progress != null) cover.createDiv({cls: 'fp-cover-bar'}).createSpan().setCssProps({width: `${Math.round(Math.min(1, Math.max(0, entry.progress)) * 100)}%`});
                if (entry.signals !== false) {
                    if (options.continueSignals) {
                        const signals = posterSignals(fmOf(entry.row), entry.medium, {status: false});
                        paintPosterSignals(compact ? item : cover, {...signals, downloaded: false});
                    } else paintPosterSignals(cover, posterSignals(fmOf(entry.row), entry.medium, {status: !quietStatus}));
                }
            };
            paint(coverInto(item, entry, false, paint));
            item.createDiv({cls: 'fp-season-title', text: title});
            if (options.continueSignals && !entry.link) {
                const fm = fmOf(entry.row);
                const rawYear = entry.row.year;
                const year = (typeof rawYear === 'string' || typeof rawYear === 'number' ? String(rawYear) : '').match(/^\d{4}$/u)?.[0] ?? entry.row.file.basename.match(/\((\d{4})\)$/u)?.[1];
                const creator = fm[({book: 'Author', movie: 'Director', tv: 'Created By', game: 'Developer'})[entry.medium]];
                const maker = names(creator)[0] ?? '';
                const detail = year || maker;
                if (!year && maker && Array.isArray(entry.meta) && entry.meta[0] === maker) entry = {...entry, meta: entry.meta.slice(1)};
                item.createDiv({cls: 'lhm-identity', text: [MEDIUM_NOUN[entry.medium], detail].filter(Boolean).join(' · ')});
            }
            if (Array.isArray(entry.meta)) {
                const meta = item.createDiv({cls: 'fp-season-meta lhm-meta-pieces'});
                for (const piece of entry.meta) meta.createSpan({cls: 'lhm-meta-piece', text: piece});
            } else if (entry.meta) item.createDiv({cls: 'fp-season-meta', text: entry.meta});
        };
        entries.slice(0, expandable ? 16 : entries.length).forEach(draw);
        if (expandable && entries.length > 16) seeAll(head, entries.length, open => {
            if (open) {
                const width = strip.firstElementChild?.getBoundingClientRect().width;
                if (width) strip.setCssProps({'--lhm-see-all-column': `${width}px`});
                entries.slice(16).forEach(draw);
            } else {
                [...strip.children].slice(16).forEach(item => item.remove());
            }
            strip.toggleClass('is-expanded', open);
        });
        return card;
    };
    function listRow(parent: HTMLElement, entry: HomeRow, meta: string, trailing: string, trailingClass = '') {
        const item = titleLink(parent, 'lhm-row', entry.row.file, entry.medium);
        coverInto(item, entry).addClass('lhm-thumb');
        const copy = item.createDiv({cls: 'lhm-row-copy'});
        copy.createDiv({cls: 'lhm-row-title', text: entry.row.title});
        copy.createDiv({cls: 'lhm-row-meta', text: meta});
        if (trailing) item.createDiv({cls: `lhm-row-trailing ${trailingClass}`, text: trailing});
        return item;
    }
    return {section, shelf, listRow, titleLink, coverInto, open};
}
