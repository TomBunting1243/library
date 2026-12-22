import {setIcon, type TFile} from 'obsidian';
import {firstUnwatchedAired} from './episode-progress';
import {tvToday} from './tv-writer-core';
import {displayDate, displayGrade} from './display-format';
import {GRADES} from './media-lens-schemas';
import type {Episode} from './tv-model';

/** Keep the model's watch state and ownership. Never read another note to
 * decorate a header or copy personal writing or the synopsis into it. */
export type GuideEntry = Pick<Episode, 'code' | 'title'> &
    Partial<Pick<Episode, 'aired' | 'runtime' | 'watched' | 'grade' | 'favorite' | 'n'>>;
export interface MediaGuide {
    episodes?: readonly GuideEntry[];
    next?: Episode | null;
    current?: Episode;
    season?: TFile;
    siblings?: readonly Episode[];
    review?: Partial<GuideEntry>;
    position?: {number: number; total: number; code: string};
}

export function guideDuration(episodes: readonly GuideEntry[]): string {
    let total = 0;
    for (const [i, ep] of episodes.entries()) {
        if (ep.n !== i + 1) return '';
        const minutes = /^([1-9]\d{0,2})\s*(?:m|min|minutes?)$/iu.exec(ep.runtime?.trim() ?? '');
        if (!minutes) return '';
        total += Number(minutes[1]);
    }
    if (!total) return '';
    return [total >= 60 ? Math.floor(total / 60) + 'h' : '', total % 60 ? total % 60 + 'm' : ''].filter(Boolean).join(' ');
}

/** The same target as the action. Do not repeat a generated placeholder as a name. */
export function episodeName(ep?: Partial<GuideEntry> | null): string {
    const name = ep?.title?.trim();
    return name && name !== ep?.code && !/^(?:Episode +\d+|S\d+ *E\d+)$/iu.test(name) ? name : '';
}

export function isUpNext(guide: MediaGuide): boolean {
    const ep = guide.current ?? guide.next;
    return !!ep && !ep.watched && ep.n === firstUnwatchedAired(guide.siblings ?? [], tvToday());
}

// The page model resolves local artwork first. Never load a bare note-relative path as an app URL.
export function guideStill(ep: Episode | null | undefined): string {
    return ep?.still && /^(?:https?:|app:|capacitor:|blob:|data:image\/)/iu.test(ep.still) ? ep.still : '';
}

export function episodeLead(parent: HTMLElement, ep: Episode, still: string, counts: string, dateShown: boolean,
    open?: (row: HTMLElement) => void): void {
    const row = open ? parent.createEl('button', {cls: 'lh-record-lead', attr: {type: 'button'}})
        : parent.createDiv({cls: 'lh-record-lead'});
    if (still) {
        const img = row.createEl('img', {attr: {src: still, alt: '', decoding: 'async'}});
        img.onerror = () => img.remove();
    }
    const copy = row.createSpan({cls: 'lh-record-copy'});
    const code = ep.code.replace(/^S0*(\d+)E0*(\d+)$/u, 'S$1 E$2');
    copy.createSpan({cls: 'lh-record-next', text: 'Up next · ' + code});
    const detail = [dateShown ? '' : displayDate(ep.aired), ep.runtime].filter(Boolean).join(' · ');
    if (detail) copy.createSpan({cls: 'lh-record-detail', text: detail});
    const name = episodeName(ep);
    if (name) copy.createSpan({cls: 'lh-record-name', text: name});
    if (counts) row.createSpan({cls: 'lh-record-counts', text: counts});
    if (open) {
        setIcon(row.createSpan({cls: 'lh-btn-icon', attr: {'aria-hidden': 'true'}}), 'chevron-right');
        row.addEventListener('click', () => open(row));
    }
}

/** Short seasons fit a numbered line with individual marks. For long runs
 * keep a tick per episode, then fall back to the ordinary progress meter. */
export function episodeSequence(parent: HTMLElement, episodes: readonly GuideEntry[], next?: GuideEntry | null): void {
    if (!episodes.length || episodes.length > 40) return;
    const ticks = episodes.length > 12;
    const strip = parent.createDiv({cls: 'lh-record-strip' + (ticks ? ' is-ticks' : ''), attr: {role: 'list'}});
    for (const ep of episodes) {
        const upcoming = ep === next;
        const cell = strip.createDiv({cls: 'lh-record-cell' + (ep.watched ? ' is-seen' : upcoming ? ' is-next' : ''), attr: {role: 'listitem'}});
        cell.createSpan({cls: 'library-visually-hidden', text: 'Episode ' + ep.n + (ep.watched ? ', watched' : upcoming ? ', next' : ', unwatched')});
        if (ticks) continue;
        cell.createSpan({cls: 'lh-record-number', text: String(ep.n), attr: {'aria-hidden': 'true'}});
        if (ep.watched && ep.grade && GRADES.includes(ep.grade)) cell.createSpan({cls: 'lh-record-grade', text: displayGrade(ep.grade)});
        else if (ep.watched || upcoming) setIcon(cell.createSpan({cls: 'lh-record-mark', attr: {'aria-hidden': 'true'}}), ep.watched ? 'check' : 'play');
        if (ep.watched && ep.favorite) {
            setIcon(cell.createSpan({cls: 'lh-record-heart', attr: {'aria-hidden': 'true'}}), 'heart');
            cell.createSpan({cls: 'library-visually-hidden', text: 'Favourite'});
        }
        const date = displayDate(ep.aired, false);
        if (date) cell.createSpan({cls: 'lh-record-day', text: date});
    }
}

/** Only fields owned by this title. A short date is not a release day,
 * and neither a play-time estimate nor a page position implies completion. */
export function recordFacts(kind: string, fm: Record<string, unknown>, status: string): string[] {
    const facts: string[] = [];
    const released = fm['Release Date'];
    if (typeof released === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(released)) {
        const date = displayDate(released);
        if (date) facts.push(date);
    }
    if (kind === 'movie') {
        const rating = fm.tmdb_rating;
        if (typeof rating === 'number' && rating > 0 && rating <= 10) facts.push('TMDB ' + rating.toFixed(1) + '/10');
        const times = fm.TimesCompleted;
        if (typeof times === 'number' && Number.isSafeInteger(times) && times > 1) facts.push(times + ' watches');
    }
    if (kind === 'book' && status === 'In Progress') {
        const pages = Number(fm.Pages), current = Number(fm['Current Page']);
        if (Number.isSafeInteger(pages) && Number.isSafeInteger(current) && current > 0 && current < pages) {
            const left = pages - current;
            facts.push(left + (left === 1 ? ' page left' : ' pages left'));
        }
    }
    if (kind === 'game') {
        const estimate = mainStoryHours(fm['HLTB Main']);
        if (estimate) facts.push('Main story ~' + estimate + ' h');
    }
    return facts;
}

export function mainStoryHours(raw: unknown): number {
    const hours = typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : 0;
    return Number.isFinite(hours) && hours > 0 ? hours : 0;
}
