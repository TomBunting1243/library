import {motionClass} from './motion-runtime';
import {paintPosterSignals, posterSignals} from './poster-signals';
import {firstUnwatchedAired} from './episode-progress';
import {resolveProperty} from './props';
import {openEpisodeDetail} from './episode-detail';





import {Keymap, Menu, Notice, Platform, setIcon, type App, type TFile, type TFolder} from 'obsidian';
import {GRADES} from './media-lens-schemas';
import {tvSeasonIsComplete, type Episode, type SeasonProgress, type ShowProgress} from './tv-model';
import {displayDate, displayGrade} from './display-format';
import {toastMessage} from './undo-toast';

/** The episode's own actions: the same production flows the header uses (each with Undo). */
export interface EpisodeActions {
    /** Production rows pin the rendered episode even when the watch is stored on its season. */
    bindWatch?(season: TFile | undefined, shown: Readonly<Episode>, current: () => boolean): (on: boolean) => Promise<unknown>;
    rowField?(season: TFile, shown: Readonly<Episode>, current: () => boolean, change: {grade: string | undefined} | {favorite: boolean}): Promise<unknown>;
    watched?(file: TFile, on: boolean): Promise<unknown>;
    rate?(file: TFile, grade: string | undefined, shownGrade?: string): Promise<unknown>;
    favorite?(file: TFile, on: boolean): Promise<unknown>;
    review?(file: TFile, current?: () => boolean): Promise<unknown>;

    onSeason?: {
        watched?(season: TFile, n: number, on: boolean): Promise<unknown>;
        rate?(season: TFile, n: number, grade: string | undefined, shown?: Readonly<Episode>): Promise<unknown>;
        favorite?(season: TFile, n: number, on: boolean, shown?: Readonly<Episode>): Promise<unknown>;
        review?(season: TFile, n: number, shown?: Readonly<Episode>, current?: () => boolean): Promise<unknown>;
    };
}
export interface SeasonActions extends Pick<EpisodeActions, 'rate' | 'favorite'> {
    /** Choose an episode in this season. Never finishes a season or edits its review. */
    reviewEpisode?(season: TFile, current?: () => boolean): Promise<unknown>;
    finish?(season: TFile): Promise<unknown>;
    /** Ask for a grade and dates, returning undefined on cancellation. */
    watched?(season: TFile): Promise<unknown>;
    dates?(season: TFile): Promise<unknown>;
}
type EpisodeRowActions = {
    watched?: (on: boolean) => Promise<unknown>; rate?: (grade: string | undefined) => Promise<unknown>;
    favorite?: (on: boolean) => Promise<unknown>; review?: (current: () => boolean) => Promise<unknown>; note: TFile | null;
};

function rowActions(actions: EpisodeActions | null, ep: Readonly<Episode>, season: TFile | undefined, current: () => boolean): EpisodeRowActions | null {
    if (!actions) return null;
    const note = ep.note, watch = actions.bindWatch?.(season, ep, current);
    if (note) {
        const field = season && actions.rowField?.bind(actions, season, ep, current);
        if (field) return {note, watched: watch, rate: grade => field({grade}),
            favorite: favorite => field({favorite}), review: actions.review?.bind(actions, note)};
        const rate = actions.rate?.bind(actions, note);
        return {note, watched: watch ?? actions.watched?.bind(actions, note), rate: rate && (grade => rate(grade, ep.grade)),
            favorite: actions.favorite?.bind(actions, note), review: actions.review?.bind(actions, note)};
    }
    const on = actions.onSeason;
    if (!on || !season) return null;
    const rate = on.rate?.bind(on), favorite = on.favorite?.bind(on);
    return {
        note: null, watched: watch ?? on.watched?.bind(on, season, ep.n),
        rate: rate && (grade => rate(season, ep.n, grade, ep)),
        favorite: favorite && (value => favorite(season, ep.n, value, ep)), review: on.review?.bind(on, season, ep.n, ep),
    };
}
export interface TvPageDeps {
    app: App;
    /** Null on previews, or before Library's production bridge is ready: rows are then read-only. */
    actions?(file: TFile): EpisodeActions | null;

    seasons?(file: TFile): SeasonActions | null;
    watch?: EpisodeWatch;
    episodes(season: TFile): Promise<readonly Episode[]>;
    progress(show: TFile): Promise<ShowProgress>;
    cover(file: TFile): string;
    isMobile(): boolean;
}

const showTvActionError = (error: unknown) => {new Notice(toastMessage(error, 'Couldn’t update that TV note'));};
const isDay = (iso: string): boolean => /^\d{4}-\d{2}-\d{2}/u.test(iso);

export const EPISODE_ROW_HEIGHT = 101;
export const episodeListEstimate = (count: number): number => count * EPISODE_ROW_HEIGHT;


export function seasonGridEstimate(width: number, seasons: number, mobile: boolean): number {
    if (!seasons) return 0;
    const gap = mobile ? 10 : 12, columns = mobile ? 3 : Math.max(1, Math.floor((width + gap) / (96 + gap))), card = (width - gap * (columns - 1)) / columns;
    const rows = Math.ceil(seasons / columns), height = card * 1.5 + 43 + (mobile ? 16 : 0);
    return Math.round(rows * height + (rows - 1) * (mobile ? 14 : 16));
}

export function promptedEpisode(episodes: readonly Readonly<Episode>[]): number | null {
    const open = episodes.filter(ep => ep.watched && !ep.grade && ep.note);
    open.sort((a, b) => (b.watchedDate ?? '').localeCompare(a.watchedDate ?? '') || a.n - b.n);
    return open[0]?.n ?? null;
}
const today = (): string => {const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;};

/** Folio motion: a list arrives with one short fade, once. The class comes off when it ends, because Reading view
 *  re-attaches sections as you scroll and a CSS animation would replay on every re-attach. */
export function arrive(el: HTMLElement): void {
    motionClass(el, 'is-arriving');
}

/** Notes whose widget failed: their Markdown comes back (and stays) for this session. */
const failed = new Set<string>();
const hidden = new Map<string, Set<WeakRef<HTMLElement>>>();
/** Hide a section the widget stands for, unless the widget for this note failed. */
export function standIn(path: string, el: HTMLElement): void {
    if (failed.has(path)) return;
    el.addClass('library-section-hidden');
    // Detached sections may return while scrolling; only collected sections can be forgotten.
    for (const [note, refs] of hidden) {
        for (const ref of refs) if (!ref.deref()) refs.delete(ref);
        if (!refs.size) hidden.delete(note);
    }
    let set = hidden.get(path);
    if (!set) hidden.set(path, set = new Set());
    for (const ref of set) if (ref.deref() === el) return;
    set.add(new WeakRef(el));
}
function fail(path: string, root: HTMLElement): void {
    failed.add(path);
    for (const ref of hidden.get(path) ?? []) ref.deref()?.removeClass('library-section-hidden');
    hidden.delete(path);
    root.remove();
}

const open = (app: App, file: TFile, evt: MouseEvent | KeyboardEvent): void => {void app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(file);};
function activate(el: HTMLElement, app: App, file: TFile | null): void {
    if (!file) {el.addClass('is-static'); return;}
    el.tabIndex = 0;
    el.setAttr('role', 'link');
    el.addEventListener('click', evt => {if (!evt.defaultPrevented && !(evt.target as Element).closest('button')) open(app, file, evt);});
    el.addEventListener('keydown', evt => {if (evt.target === el && !evt.repeat && !evt.defaultPrevented && (evt.key === 'Enter' || evt.key === ' ')) {evt.preventDefault(); open(app, file, evt);}});
}
/** Episode rows are composite controls: passive row content opens, nested actions retain their own handlers. */
function activateEpisode(row:HTMLElement,app:App,ep:Readonly<Episode>,now:string,season?:TFile):void{
 if(!ep.note&&!season){row.addClass('is-static');return;}
 row.tabIndex=0;row.setAttr('role','link');if(!ep.note)row.setAttr('aria-haspopup','dialog');
 const activate=(event:MouseEvent|KeyboardEvent)=>{
  const note=ep.note&&app.vault.getFileByPath(ep.note.path);
  if(note){void app.workspace.getLeaf(Keymap.isModEvent(event)).openFile(note).catch(()=>{new Notice('The episode note could not be opened.');});return;}
  if(season){row.focus({preventScroll:true});openEpisodeDetail(app,season,ep,row,now);}
  else new Notice('The episode note is no longer available. Reopen the season.');
 };
 row.addEventListener('click',event=>{
  if(event.defaultPrevented||event.button!==0)return;
  const target=(event.target as Element|null)?.closest?.('a,button,input,select,textarea,label,summary,[contenteditable="true"],[role="button"],[role="link"],[role="menuitem"]');
  if(target&&target!==row)return;activate(event);
 });
 row.addEventListener('keydown',event=>{if(event.target!==row||event.defaultPrevented||event.repeat||!['Enter',' '].includes(event.key))return;event.preventDefault();activate(event);});
}
function image(parent: HTMLElement, cls: string, src: string, icon: string): void {
    const box = parent.createDiv({cls});
    if (!src) {setIcon(box, icon); box.addClass('is-empty'); return;}
    const img = box.createEl('img', {attr: {src, alt: '', loading: 'lazy', decoding: 'async'}});
    img.addEventListener('load', () => box.addClass('is-loaded'), {once: true});
    img.addEventListener('error', () => {img.remove(); setIcon(box, icon); box.addClass('is-empty');}, {once: true});
}

/** Only a single, unambiguous *phrase* in personal prose. Keep richer or escaped examples literal. */
function episodeExcerpt(copy: HTMLElement, words: string): void {
    const excerpt = copy.createDiv({cls: 'library-ep-summary is-yours'});
    const [before, phrase, after, extra] = words.split('*', 4);
    if (after === undefined || extra !== undefined || /[\\`$<>[\]]/u.test(words) ||
        (before && !/\s$/u.test(before)) || (after && !/^[\s.,!?…]/u.test(after)) ||
        !/^[\p{L}\p{M}]+(?: +[\p{L}\p{M}]+)*$/u.test(phrase)) {
        excerpt.setText(words);
        return;
    }
    excerpt.append(before);
    excerpt.createEl('em', {text: phrase});
    excerpt.append(after);
}

function gradeChoices(menu: Menu, shown: string, choose: (grade?: string) => void): void {
    for (const g of GRADES) menu.addItem(item => item.setTitle(displayGrade(g)).setChecked(g === shown).onClick(() => choose(g)));
    if (shown) {menu.addSeparator(); menu.addItem(item => item.setTitle('Clear grade').onClick(() => choose()));}
}

/** Buttons own their touch from the start, so they cannot also arm a row swipe or long press. */
function tvButton(parent: HTMLElement, cls: string, name: string, icon: string | null, text = ''): HTMLButtonElement {
    const b = parent.createEl('button', {cls, attr: {type: 'button', 'data-ignore-swipe': 'true'}});
    if (icon) setIcon(b, icon);
    if (icon === 'notebook-pen') b.setAttr('aria-haspopup', 'dialog');
    if (name && name !== text) b.createSpan({cls: 'library-visually-hidden', text: name});
    if (text) b.createSpan({cls: 'library-ep-action-text', text});
    if (cls.includes('-grade')) guideIcon(b, 'chevron-down');
    for (const event of ['click', 'keydown', 'touchstart']) b.addEventListener(event, evt => evt.stopPropagation());
    return b;
}

function guideIcon(parent: HTMLElement, icon = 'chevron-right'): void {
    setIcon(parent.createSpan({cls: 'library-guide-extra library-guide-arrow', attr: {'aria-hidden': 'true'}}), icon);
}

/** Replacing a row or its controls must not send a keyboard user to a different action. */
function replaceControls(old: Element, next: HTMLElement): void {
    const active = old.ownerDocument.activeElement, focused = old.contains(active);
    const action = focused && active?.matches('button') && [...active.classList].find(cls => cls.startsWith('library-') && !cls.endsWith('-action'));
    old.replaceWith(next);
    if (focused) ((action && next.querySelector<HTMLElement>('.' + action)) || next.closest<HTMLElement>('[role=link]'))?.focus({preventScroll: true});
}





export function episodeRow(parent: HTMLElement, app: App, ep: Readonly<Episode>, now = today(), actions: EpisodeActions | null = null, prompted = false, season?: TFile, upNext = false): HTMLElement {
    const aired = !ep.aired || ep.aired <= now;
    const row = parent.createDiv({cls: 'library-ep-row' + (ep.watched ? ' is-watched' : '') + (aired ? '' : ' is-upcoming')});
    const act = rowActions(actions, ep, season, () => row.isConnected);
    if (act) row.addClass('is-live');
    if(season)row.dataset.seasonPath=season.path;row.dataset.episodeNumber=String(ep.n);
    activateEpisode(row,app,ep,now,season);
    image(row, 'library-ep-still', ep.still, 'tv');
    const copy = row.createDiv({cls: 'library-ep-copy'});
    const title = copy.createDiv({cls: 'library-ep-title'});
    title.createSpan({cls: 'library-ep-n', text: String(ep.n)});
    title.createSpan({text: ep.title || `Episode ${ep.n}`});
    const airDate = isDay(ep.aired) && displayDate(ep.aired, aired);
    const date = airDate ? (aired ? airDate : `Airs ${airDate}`) : '';
    const watchedDate = ep.watched && isDay(ep.watchedDate) && displayDate(ep.watchedDate);
    if (date || ep.runtime || (season && watchedDate)) {
        const line = copy.createDiv({cls: 'library-ep-meta', text: date});
        if (season && airDate && !aired) line.createSpan({cls: 'library-guide-extra', text: ' ' + ep.aired.slice(0, 4)});
        if (ep.runtime) {
            if (date) line.append(' · ');
            line.createSpan({cls: 'library-ep-runtime', text: ep.runtime});
        }
        if (watchedDate) {
            const stamp = line.createSpan({cls: 'library-ep-watched'});
            if (date || ep.runtime) stamp.createSpan({cls: 'library-ep-join', text: ' · '});
            else stamp.addClass('library-guide-extra');
            const time = stamp.createEl('time', {text: 'Watched ' + displayDate(ep.watchedDate, false), attr: {datetime: ep.watchedDate.slice(0, 10)}});
            if (season) time.createSpan({cls: 'library-guide-extra', text: ' ' + ep.watchedDate.slice(0, 4)});
        } else if (upNext) line.createSpan({cls: 'library-guide-extra library-ep-next', text: 'Up next'});
    }
    if (season) guideIcon(row);
    const words = ep.reviewText?.trim();
    if (words) episodeExcerpt(copy, words);
    else if (ep.summary) copy.createDiv({cls: 'library-ep-summary', text: ep.summary});
    const tail = row.createDiv({cls: 'library-ep-tail'});
    const marks = tail.createDiv({cls: 'library-ep-marks'});





    const busy = new Set<string>(), state = {watched: ep.watched, favorite: ep.favorite, grade: ep.grade ?? ''};
    const run = (key: string, work: () => Promise<unknown>, show?: () => void) => {
        if (busy.has(key)) return;
        busy.add(key);
        if (show) {show(); row.dataset.shown = '1';}
        void work().catch(error => {showTvActionError(error); busy.delete(key); const again = episodeRow(createDiv(), app, ep, now, actions, prompted, season, upNext); again.dataset.path = row.dataset.path ?? ''; replaceControls(row, again);});
    };
    const toggle = (el: HTMLElement, on: boolean, icon?: string) => {el.toggleClass('is-on', on); el.setAttr('aria-pressed', String(on)); if (icon) {el.querySelector('svg')?.remove(); const holder = createSpan(); setIcon(holder, icon); el.prepend(...Array.from(holder.childNodes));}};
    const button = (cls: string, name: string, icon: string | null, text = '') =>
        tvButton(cls.startsWith('library-ep-check') ? tail : marks, 'library-ep-action ' + cls, name, icon, text);
    if (act) {
        const {note, watched, rate, favorite, review: reviewNote} = act;
        const grades = (menu: Menu) => {
            if (!rate) return;
            const shown = (g: string) => () => {state.grade = g; const pill = tail.querySelector<HTMLElement>('.library-ep-grade'); if (!pill) return; pill.toggleClass('is-empty', !g); if (g) pill.removeClass('is-prompt'); pill.querySelector('.library-ep-action-text')?.setText(g ? displayGrade(g) : 'Grade'); const hidden = pill.querySelector('.library-visually-hidden'); if (g) {if (hidden) hidden.setText('Grade,'); else pill.prepend(createSpan({cls: 'library-visually-hidden', text: 'Grade,'}));} else hidden?.remove();};
            gradeChoices(menu, state.grade, g => run('grade', () => rate(g), shown(g ?? '')));
        };
        const watch = () => {if (!watched) return; const on = !state.watched; run('watched', () => watched(on), () => {state.watched = on; row.toggleClass('is-watched', on); const c = tail.querySelector<HTMLElement>('.library-ep-check'); if (c) toggle(c, on, on ? 'circle-check' : 'circle');});};
        const fave = () => {if (!favorite) return; const on = !state.favorite; run('favorite', () => favorite(on), () => {state.favorite = on; const h = tail.querySelector<HTMLElement>('.library-ep-favorite'); if (h) toggle(h, on);});};
        const review = () => {
            if (!reviewNote || busy.has('review') || !tail.isConnected) return;
            busy.add('review');
            void reviewNote(() => tail.isConnected && row.contains(tail))
                .catch(showTvActionError).finally(() => busy.delete('review'));
        };

        if (aired && reviewNote) {
            const edit = button('library-ep-review', 'Review…', 'notebook-pen', 'Review…');
            if (words) edit.createSpan({cls: 'library-guide-extra', text: 'Edit review…'});
            edit.addEventListener('click', review);
        }
        if (favorite) {
            const fav = button('library-ep-favorite' + (ep.favorite ? ' is-on' : ''), 'Favourite', 'heart');
            fav.setAttr('aria-pressed', String(ep.favorite));
            fav.addEventListener('click', fave);
        } else if (ep.favorite) setIcon(marks.createSpan({cls: 'library-ep-favorite is-on'}), 'heart');
        // All empty grades are actionable. Emphasize only the latest ungraded watch.
        if (rate && (aired || ep.grade)) {
            const grade = button('library-ep-grade' + (ep.grade ? '' : ' is-empty' + (prompted ? ' is-prompt' : '')), ep.grade ? 'Grade,' : 'Grade', null, ep.grade ? displayGrade(ep.grade) : 'Grade');
            grade.setAttr('aria-haspopup', 'menu');
            grade.addEventListener('click', () => {const menu = new Menu(); grades(menu); show(menu, grade);});
        } else if (ep.grade) marks.createSpan({cls: 'library-ep-grade', text: displayGrade(ep.grade)});
        if (aired && watched) {
            const check = button('library-ep-check' + (ep.watched ? ' is-on' : ''), 'Watched', ep.watched ? 'circle-check' : 'circle');
            check.setAttr('aria-pressed', String(ep.watched));
            check.addEventListener('click', watch);
            if (Platform.isMobile) void import('./swipe-row').then(({swipeRow}) => swipeRow(row, {watched: () => state.watched, commit: watch}));
        } else if (aired) {
            const mark = tail.createSpan({cls: 'library-ep-check' + (ep.watched ? ' is-on' : '')});
            setIcon(mark, ep.watched ? 'circle-check' : 'circle');
            mark.createSpan({cls: 'library-visually-hidden', text: ep.watched ? 'Watched' : 'Not watched'});
        }
        // Everything at once: right-click on a desk, a long press on a phone.
        const menuAt = (at: {x: number; y: number}) => {
            const menu = new Menu();
            if (aired && watched) menu.addItem(item => item.setTitle(state.watched ? 'Mark unwatched' : 'Mark watched').setIcon(state.watched ? 'circle' : 'circle-check').onClick(watch));
            if (rate && (aired || ep.grade)) menu.addItem(item => {
                item.setTitle(state.grade ? `Grade · ${displayGrade(state.grade)}` : 'Grade').setIcon('star');
                const sub = (item as typeof item & {setSubmenu?: () => Menu}).setSubmenu?.();
                if (sub) grades(sub); else item.onClick(() => {const m = new Menu(); grades(m); m.showAtPosition(at);});
            });
            if (aired && reviewNote) menu.addItem(item => item.setTitle('Review…').setIcon('notebook-pen').onClick(review));
            if (favorite) menu.addItem(item => item.setTitle(state.favorite ? 'Remove from favourites' : 'Add to favourites').setIcon('heart').onClick(fave));
            if (note) {menu.addSeparator(); menu.addItem(item => item.setTitle('Open in new tab').setIcon('file-plus').onClick(() => {void app.workspace.getLeaf('tab').openFile(note);}));}
            menu.showAtPosition(at);
        };
        row.addEventListener('contextmenu', evt => {evt.preventDefault(); evt.stopPropagation(); menuAt({x: evt.clientX, y: evt.clientY});});
        longPress(row, menuAt);
    } else {
        if (ep.favorite) setIcon(marks.createSpan({cls: 'library-ep-favorite is-on'}), 'heart');
        if (ep.grade) marks.createSpan({cls: 'library-ep-grade', text: displayGrade(ep.grade)});
        if (aired) {
            const mark = tail.createSpan({cls: 'library-ep-check' + (ep.watched ? ' is-on' : '')});
            setIcon(mark, ep.watched ? 'circle-check' : 'circle');
            mark.createSpan({cls: 'library-visually-hidden', text: ep.watched ? 'Watched' : 'Not watched'});
        }
    }
    return row;
}


function show(menu: Menu, anchor: HTMLElement): void {
    const r = anchor.getBoundingClientRect();
    menu.showAtPosition({x: r.left, y: r.bottom + 4}, anchor.doc);
}
/** iOS and Android don't send contextmenu to the page: a 450ms still press opens the menu, and the tap that ends it is swallowed. */
export function longPress(el: HTMLElement, open: (at: {x: number; y: number}) => void): void {
    let timer = 0, from: {x: number; y: number} | null = null, fired = false;
    const cancel = () => {window.clearTimeout(timer); from = null;};
    el.addEventListener('touchstart', evt => {
        if (evt.touches.length !== 1) {cancel(); return;}
        const t = evt.touches[0]; from = {x: t.clientX, y: t.clientY}; fired = false;
        timer = window.setTimeout(() => {if (from) {fired = true; open(from);}}, 450);
    }, {passive: true});
    el.addEventListener('touchmove', evt => {const t = evt.touches[0]; if (from && Math.hypot(t.clientX - from.x, t.clientY - from.y) > 10) cancel();}, {passive: true});
    el.addEventListener('touchend', evt => {cancel(); if (fired) evt.preventDefault();});
    el.addEventListener('touchcancel', cancel);
    el.addEventListener('click', evt => {if (fired) {fired = false; evt.stopImmediatePropagation(); evt.preventDefault();}}, {capture: true});
}

type SeasonGridSources = {episodes: ReadonlyMap<string, string>; folders: ReadonlySet<TFolder>; guide?: TFile};
type ListRefresh = (root: HTMLElement, path: string, current: () => boolean) => void;
/** One metadata listener for every episode list on screen (main.ts registers it, so it leaves with the plugin). A list is
 *  held weakly: its refresh never captures the list element, so a list that leaves the page can be collected. */
export class EpisodeWatch {
    private readonly lists = new Set<{root: WeakRef<HTMLElement>; paths: ReadonlySet<string>; refresh: ListRefresh; grid?: SeasonGridSources}>();
    constructor(private readonly seasonFor?: (file: TFile) => TFile | null) {}
    add(root: HTMLElement, paths: ReadonlySet<string>, refresh: ListRefresh, grid?: SeasonGridSources): void {
        for (const list of this.lists) {const current = list.root.deref(); if (!current || current === root) this.lists.delete(list);}
        this.lists.add({root: new WeakRef(root), paths, refresh, grid});
    }
    changed(file: TFile): void {
        for (const list of this.lists) {
            const root = list.root.deref();
            if (!root) {this.lists.delete(list); continue;}
            if (!root.isConnected) continue;
            if (list.grid?.guide === file) {
                list.refresh(root, file.path, () => this.lists.has(list));
                continue;
            }
            let path = list.paths.has(file.path) ? file.path : list.grid?.episodes.get(file.path);
            // An episode can acquire a note while the Show is open. Check its actual guide, even in a shared directory.
            if (!path && file.parent && list.grid?.folders.has(file.parent)) path = this.seasonFor?.(file)?.path;
            if (path && list.paths.has(path)) list.refresh(root, path, () => this.lists.has(list));
        }
    }
}

/** Under the season's "Episodes" heading. `estimate` reserves the list's height so the page doesn't move as it draws. */
export async function mountEpisodeList(root: HTMLElement, season: TFile, deps: TvPageDeps, estimate: number, empty?: () => void): Promise<void> {
    root.addClass('library-ep-rows', 'library-ui');
    if (estimate) {root.setCssProps({'--library-reserve': `${episodeListEstimate(estimate)}px`}); root.addClass('is-reserving');}
    try {
        const episodes = await deps.episodes(season);
        if (!episodes.length) {empty?.(); fail(season.path, root); return;}
        const now = today(), access = (ep: Readonly<Episode>) => deps.actions?.(ep.note ?? season) ?? null;
        const actions = episodes.map(access);
        let prompt = promptedEpisode(episodes), upNext = firstUnwatchedAired(episodes, now);

        const keyOf = (ep: Readonly<Episode>) => ep.note?.path ?? `${season.path}#${ep.n}`;
        episodes.forEach((ep, i) => {episodeRow(root, deps.app, ep, now, actions[i], ep.n === prompt, season, ep.n === upNext).dataset.path = keyOf(ep);});
        // A row redraws itself when its note changes; it settles in place, the list never re-lays out.
        const paths = new Set([season.path, ...episodes.flatMap(e => e.note ? [e.note.path] : [])]);
        // Newly acquired notes arrive through the same guide ownership check as the Show grid.
        // Each read covers the season. Carry overlapping notifications into the newest read.
        const pending = new Set<string>();
        const folders = new Set(season.parent ? [season.parent] : []);
        let renderedPath = season.path, revision = 0;
        if (actions.some(Boolean) && paths.size) deps.watch?.add(root, paths, (list, path, current) => {
            pending.add(path);
            const request = ++revision;
            void deps.episodes(season).then(fresh => {
                if (!current() || !list.isConnected || request !== revision) return;
                const refreshAll = renderedPath !== season.path || pending.has(season.path) || pending.size > 1;
                folders.clear();
                if (season.parent) folders.add(season.parent);
                pending.clear();
                paths.clear();
                paths.add(season.path);
                for (const ep of fresh) if (ep.note) paths.add(ep.note.path);

                const nextPrompt = promptedEpisode(fresh), nextUp = firstUnwatchedAired(fresh, now);
                // A note can leave the guide or change numbers. Reconcile both ends of a move
                // by guide and episode, even when the next unwatched episode did not change.
                const byNumber = new Map(fresh.map(ep => [String(ep.n), ep]));
                for (const child of Array.from(list.children)) {
                    const old = child as HTMLElement;
                    if (old.dataset.seasonPath !== renderedPath) continue;
                    const number = old.dataset.episodeNumber ?? '';
                    const ep = byNumber.get(number);
                    if (!ep) {old.remove(); continue;}
                    byNumber.delete(number);
                    const key = keyOf(ep);
                    if (!refreshAll && nextUp === upNext && old.dataset.path === key && ep.note?.path !== path) continue;
                    const next = episodeRow(createDiv(), deps.app, ep, now, access(ep), ep.n === nextPrompt, season, ep.n === nextUp);
                    next.dataset.path = key;
                    // A change from elsewhere (Undo, another pane) settles in; the row's own tap already shows it.
                    if (!old.dataset.shown) {
                        motionClass(next, 'is-updated');
                    }
                    replaceControls(old, next);
                }
                // A removed episode can reappear while the guide remains mounted.
                for (const ep of byNumber.values()) {
                    const next = episodeRow(createDiv(), deps.app, ep, now, access(ep), ep.n === nextPrompt, season, ep.n === nextUp);
                    next.dataset.path = keyOf(ep);
                    const following = Array.from(list.children).find(el => Number((el as HTMLElement).dataset.episodeNumber) > ep.n);
                    list.insertBefore(next, following ?? null);
                }
                renderedPath = season.path;
                upNext = nextUp;
                if (nextPrompt !== prompt) {
                    prompt = nextPrompt;
                    for (const pill of list.querySelectorAll<HTMLElement>('.library-ep-grade.is-prompt')) pill.removeClass('is-prompt');
                    const target = fresh.find(e => e.n === nextPrompt), key = target ? keyOf(target) : '';
                    const pill = key ? [...list.children].find(el => (el as HTMLElement).dataset.path === key)?.querySelector<HTMLElement>('.library-ep-grade.is-empty') : null;
                    if (pill) {pill.addClass('is-prompt'); motionClass(pill, 'is-prompt-arriving');}
                }
            }, () => undefined);
        }, {episodes: new Map(), folders, guide: season});
        root.removeClass('is-reserving');
        arrive(root);
    } catch {fail(season.path, root);}
}




function paintSeasonProgress(card: HTMLElement, deps: TvPageDeps, entry: SeasonProgress, actions = deps.seasons?.(entry.season)): void {
    const poster = card.querySelector<HTMLElement>('.library-season-poster'), meta = card.querySelector<HTMLElement>('.library-season-meta'), {watched, total, done} = entry;
    if (!poster || !meta) return;
    card.toggleClass('is-done', done); card.toggleClass('is-started', !done && watched > 0);
    const {season} = entry, fm = deps.app.metadataCache.getFileCache(season)?.frontmatter ?? {};
    const signals = posterSignals({...fm, Rating: resolveProperty(fm, 'Rating').value, Favorite: resolveProperty(fm, 'Favorite').value}, 'tv', {status: false});
    paintPosterSignals(poster, {...signals, word: done ? 'Watched' : '', tone: 'green', done});
    poster.querySelector('.library-season-bar')?.remove();
    if (total && watched && !done) poster.createDiv({cls: 'library-season-bar'}).createDiv().parentElement!.setCssProps({'--library-progress': String(watched / total)});
    meta.querySelectorAll('.library-season-sep,.library-season-status').forEach(el => el.remove());
    if (done || total && (watched || entry.episodes.length)) {
        if (meta.querySelector('.library-season-count')) meta.createSpan({cls: 'library-season-sep', text: ' · '});
        const status = meta.createSpan({cls: 'library-season-status', text: done ? 'Watched' : `${watched} of ${total}`});
        if (!done) status.createSpan({cls: 'library-guide-extra'}).append(' watched');
        if (done ? !actions?.watched : !watched) status.addClass('library-guide-extra');
    }

    // Each refresh (including Undo) binds the controls to the same snapshot as the poster.
    const previous = card.querySelector('.library-season-actions');
    if (!actions) {previous?.remove(); return;}
    const bar = createDiv({cls: 'library-season-actions'});
    const button = (key: string, label: string, icon: string | null, text = '') =>
        tvButton(bar, 'library-season-action library-season-' + key, label, icon, text);
    const run = async (control: HTMLButtonElement, work: () => Promise<unknown>) => {
        if (control.hasAttribute('aria-busy') || !control.isConnected || !card.contains(control)) return;
        control.setAttr('aria-busy', 'true');
        try {return await work();}
        catch (error) {showTvActionError(error);}
        finally {control.removeAttribute('aria-busy');}
    };
    const {favorite, grade} = signals;
    if (actions.reviewEpisode) {
        const review = button('review', 'Review episode…', 'notebook-pen', 'Review episode…');
        review.addEventListener('click', () => {void run(review, () => actions.reviewEpisode!(season, () => review.isConnected && card.contains(review)));});
    }
    if (actions.favorite) {
        const heart = button('favorite', 'Favourite', 'heart');
        heart.setAttr('aria-pressed', String(favorite));
        heart.addEventListener('click', () => {void run(heart, () => actions.favorite!(season, !favorite));});
    }
    if (actions.rate) {
        const pill = button('grade', grade ? 'Grade,' : 'Grade', null, grade ? displayGrade(grade) : 'Grade');
        pill.setAttr('aria-haspopup', 'menu');
        pill.addEventListener('click', () => {
            const menu = new Menu();
            gradeChoices(menu, grade, value => {void run(pill, () => actions.rate!(season, value, grade));});
            show(menu, pill);
        });
    }
    if (tvSeasonIsComplete(fm)) {
        if (!grade && actions.finish) {
            const finish = button('finish', 'Finish season…', 'check-check', 'Finish season…');
            finish.addEventListener('click', () => {void run(finish, () => actions.finish!(season));});
        }
    } else if (actions.watched) {
        const check = button('check', 'Mark season watched…', 'check-check');
        check.createSpan({cls: 'library-guide-extra', text: 'Mark season watched…', attr: {'aria-hidden': 'true'}});
        check.setAttr('aria-haspopup', 'dialog');
        check.addEventListener('click', () => {
            void run(check, () => actions.watched!(season)).then(saved => {
                // Let the metadata watcher count episodes. A finished season can still have future airings.
                if (saved !== undefined && card.contains(check)) check.remove();
            });
        });
    }
    if (previous) replaceControls(previous, bar);
    else card.appendChild(bar);
}

/** More and the context menu share the direct button's existing confirmation sheet. */
function seasonMenu(card: HTMLElement, season: TFile, seasons: SeasonActions): void {
    if (!seasons.dates && !seasons.watched) return;
    const number = /\(Season (\d+)\)/u.exec(season.basename)?.[1];
    const menu = (at: {x: number; y: number}) => {
        const m = new Menu(), check = card.querySelector<HTMLButtonElement>('button.library-season-check');
        if (check) m.addItem(item => item.setTitle('Mark season watched…').setIcon('check-check').onClick(() => check.click()));
        if (seasons.dates) m.addItem(item => item.setTitle('Edit dates…').setIcon('calendar').onClick(() => {void seasons.dates!(season).catch(showTvActionError);}));
        const finish = card.querySelector<HTMLButtonElement>('button.library-season-finish');
        if (finish) m.addItem(item => item.setTitle('Finish season…').setIcon('check-check').onClick(() => finish.click()));
        if (check || finish || seasons.dates) m.showAtPosition(at, card.doc);
    };
    if (seasons.dates) {
        const more = tvButton(card, 'library-card-more', number ? `Season ${number} actions` : 'Season actions', 'more-horizontal');
        more.setAttr('aria-haspopup', 'menu');
        more.addEventListener('click', () => {const r = more.getBoundingClientRect(); menu({x: r.left, y: r.bottom + 4});});
    }
    card.addEventListener('contextmenu', evt => {evt.preventDefault(); evt.stopPropagation(); menu({x: evt.clientX, y: evt.clientY});});
    longPress(card, menu);
}
/** Under the show's "Seasons" heading: one card per season, cover first, with your progress through it. */
export async function mountSeasonGrid(root: HTMLElement, show: TFile, deps: TvPageDeps, estimate: number, posters: ReadonlyMap<string, string> = new Map(), years: ReadonlyMap<string, string> = new Map(), empty?: () => void): Promise<void> {
    root.addClass('library-season-grid', 'library-ui');
    if (estimate) {root.setCssProps({'--library-reserve': `${seasonGridEstimate(root.clientWidth || 640, estimate, deps.isMobile())}px`}); root.addClass('is-reserving');}
    try {
        const progress = await deps.progress(show);
        if (!progress.seasons.length) {empty?.(); fail(show.path, root); return;}
        const paths = new Set<string>(), episodes = new Map<string, string>(), folders = new Set<TFolder>();
        for (const entry of progress.seasons) {
            const card = root.createDiv({cls: 'library-season-card'});
            card.dataset.seasonPath = entry.season.path;
            paths.add(entry.season.path);
            if (entry.season.parent) folders.add(entry.season.parent);
            for (const episode of entry.episodes) if (episode.note) episodes.set(episode.note.path, entry.season.path);
            activate(card, deps.app, entry.season);
            const poster = card.createDiv({cls: 'library-season-poster'});
            image(poster, 'library-season-image', deps.cover(entry.season) || posters.get(entry.season.path.replace(/\.md$/u, '')) || '', 'tv');
            const number = /\(Season (\d+)\)/u.exec(entry.season.basename)?.[1];
            if (number) poster.createSpan({cls: 'library-guide-extra library-season-number', text: number, attr: {'aria-hidden': 'true'}});
            guideIcon(card);
            // Folio: the year is a faint suffix on the title on a desk; on a phone (tv-11) it leads the meta line instead.
            const title = card.createDiv({cls: 'library-season-title', text: number ? `Season ${number}` : entry.season.basename});
            const year = entry.episodes.find(ep => ep.aired)?.aired.slice(0, 4) || years.get(entry.season.path.replace(/\.md$/u, '')) || '';
            if (year) title.createSpan({cls: 'library-season-year', text: ' ' + year});
            const count = entry.total || entry.episodes.length;
            const meta = card.createDiv({cls: 'library-season-meta'});
            if (year) meta.createSpan({cls: 'library-season-meta-year', text: `${year} · `});

            if (count) {meta.createSpan({cls: 'library-season-count', text: `${count} ${count === 1 ? 'episode' : 'episodes'}`}); meta.createSpan({cls: 'library-season-count-short', text: `${count} ${count === 1 ? 'ep' : 'eps'}`});}
            const seasons = deps.seasons?.(entry.season);
            paintSeasonProgress(card, deps, entry, seasons);
            if (seasons) seasonMenu(card, entry.season, seasons);
        }
        // Follow both the guide and its episode notes. An older read must never repaint a watch after Undo.
        const requests = new Map<string, number>();
        deps.watch?.add(root, paths, (list, path, current) => {
            const revision = (requests.get(path) ?? 0) + 1;
            requests.set(path, revision);
            void deps.progress(show).then(fresh => {
                if (!current() || !list.isConnected || requests.get(path) !== revision) return;
                const entry = fresh.seasons.find(s => s.season.path === path);
                const card = Array.from(list.querySelectorAll<HTMLElement>(':scope > .library-season-card')).find(el => el.dataset.seasonPath === path);
                if (entry && card) paintSeasonProgress(card, deps, entry);
            }, () => undefined);
        }, {episodes, folders});
        root.removeClass('is-reserving');
        arrive(root);
    } catch {fail(show.path, root);}
}
