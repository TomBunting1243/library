import {splitMediaFrontmatter} from './media-frontmatter';
import {checkMovieHistoryLocation, planMovieFolderLog, readMovieHistoryTable} from './movie-folder-log-plan';
import {validateMovieDate} from './movie-writer';
import {tvToday} from './tv-writer-core';

interface Completion {
    dateCompleted: string;
    rating?: string;
    theater: string[];
    viewingNotes?: string;
}

/** Undated title data or a stored watch list needs its own event row, just like a rewatch.
 * Ordinary first completions stay with Add. Verify any table again after prose edits. */
export function planMovieAddRewatch(before: string, path: string, payload: Completion, today = tvToday()) {
    validateMovieDate(payload.dateCompleted, today);
    const plan = planMovieFolderLog(before, path, today, 'add');
    if (!plan.separateEvent) return;
    const places = payload.theater;
    if (!Array.isArray(places) || places.length > 1 || places.length === 1 && (typeof places[0] !== 'string' || !places[0].trim() ||
        /[\r\n]/u.test(places[0]))) throw new Error(plan.rewatch ? 'Choose a viewing place for this rewatch.' : 'Choose a viewing place for this watch.');
    const content = plan.render({
        date: payload.dateCompleted, rating: payload.rating ?? '', viewingNotes: payload.viewingNotes ?? '',
    }, places[0]?.trim());
    const rows = readMovieHistoryTable(splitMediaFrontmatter(content).body);
    return {content, verify(after: string) {
        const {body} = splitMediaFrontmatter(after);
        checkMovieHistoryLocation(after, body);
        if (!rows || JSON.stringify(readMovieHistoryTable(body)) !== JSON.stringify(rows)) {
            throw new Error('Movie Add: review the watch history before saving.');
        }
    }};
}
