import {fmOf} from './dashboard-media';
import {displayGrade} from './display-format';
import type {MediaRow} from './lens-index';
import {captureHistory, type HistorySource} from './title-history-data';
import {canGradeWatch, watchDates} from './watch-dates';
import type {Finish} from './home-model';

export interface WatchGradeTarget {entry: Finish; link: HTMLElement}

export function hasMovieEventGrade(entry: Finish, source?: HistorySource): boolean {
    if (entry.medium !== 'movie') return false;
    if (entry.rewatch || !canGradeWatch(fmOf(entry.row), entry.date)) return true;
    // A first watch can also have an explicit event table (e.g. a title that already had a Rating).
    return !!source?.app.metadataCache.getFileCache(entry.row.file)?.headings?.some(
        ({heading, level}) => (level === 2 || level === 3) && /^(?:Rewatches|Completion History)$/u.test(heading));
}

/** Enrich only visible finishes with event-owned grades. Same-day watches have distinct positions. */
export async function showMovieWatchGrades(source: HistorySource, targets: WatchGradeTarget[], current: () => boolean): Promise<void> {
    const movies = new Map<MediaRow, WatchGradeTarget[]>();
    for (const target of targets) {
        const {row, movieHistoryIndex} = target.entry;
        if (movieHistoryIndex === undefined || !hasMovieEventGrade(target.entry, source)) continue;
        const group = movies.get(row);
        if (group) group.push(target);
        else movies.set(row, [target]);
    }
    // Pin the title/folder/file identity at paint; read once per title, not once per row.
    const offers = Array.from(movies, ([row, group]) => ({
        group, offer: captureHistory(source, 'movie', row, current, 'event-grades'), expected: watchDates(fmOf(row)).reverse(),
    }));
    for (const {group, offer, expected} of offers) {
        if (!current()) return;
        if (!offer) continue;
        try {
            const actual = await offer.read(current);
            if (!actual || !offer.active() || actual.length !== expected.length ||
                !actual.every((event, i) => event.date === expected[i].date && event.label === (expected[i].rewatch ? 'Rewatched' : 'Watched'))) continue;
            for (const {entry, link} of group) {
                const grade = entry.movieHistoryIndex === undefined ? '' : actual[entry.movieHistoryIndex]?.grade;
                if (grade && link.isConnected) link.createDiv({cls: 'lhm-row-trailing', text: displayGrade(grade)});
            }
        } catch { /* The note may no longer be readable. Keep dates; never substitute the title's grade. */ }
    }
}
