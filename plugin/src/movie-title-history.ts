import {plainQuickNote} from './display-format';
import {names, validGrade} from './media-lens-schemas';
import {readMovieHistoryTable} from './movie-history-table';
import {resolveProperty} from './props';
import {calendarDate, canGradeWatch, watchDates} from './watch-dates';

type Fields = Record<string, unknown>;
type Watch = {date: string; label: string; detail?: string; note?: string; grade?: string};

function agreed(fm: Fields, key: string) {
    const {spelling, present} = resolveProperty(fm, key);
    const value = spelling ? fm[spelling] : undefined;
    return present.every(name => fm[name] === value) ? value : undefined;
}

// Add Rewatch used a placeholder and sometimes joined two different fields into one cell.
function eventNote(text: string, legacy: boolean) {
    if ((legacy && text === 'First Watch') || /^(?:[-—]$|Review:)/u.test(text)) return '';
    return text.replace(/^Viewing: (.*?)\. Review: .*$/u, '$1');
}

function describeWatch(watch: Watch, rating: unknown, theater: unknown, notes: unknown): Watch {
    const places = Array.isArray(theater) ? theater : [theater];
    const where = places.every(place => typeof place === 'string')
        ? names(places).filter(name => !/^[-—]$/u.test(name)).join(', ') : '';
    const detail = [validGrade(rating), where].filter(Boolean).join(' · ');
    const note = plainQuickNote(notes);
    const showNote = note && !/<[^>]*>|%%/u.test(note);
    return {...watch, ...(detail && {detail}), ...(showNote && {note})};
}

/** Read one already admitted Movie. A table can supply details only for its own complete timeline. */
export function movieTitleHistory(fm: Fields, body: string, projection: 'details' | 'event-grades' = 'details'): Watch[] {
    const primary = fm['Date Completed'], rawCount = fm.TimesCompleted, list = fm.Rewatches;
    const count = typeof rawCount === 'string' && /^\d+$/u.test(rawCount.trim()) ? Number(rawCount) : rawCount;
    if (primary !== agreed(fm, 'Date Completed') ||
        (count != null && (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0))) return [];

    const watches = watchDates(fm).reverse();
    const dated = watches.filter(({date}) => !date.startsWith('0000-'))
        .map(({date, rewatch}) => ({date, label: rewatch ? 'Rewatched' : 'Watched'}));
    // watchDates can recover dates from an incomplete list. Don't enrich those partial records.
    if (count != null && count < watches.length) return dated;
    if (list != null && (!Array.isArray(list) || list.length !== dated.length || !list.every(calendarDate))) return dated;
    const day = calendarDate(primary);
    let rows: ReturnType<typeof readMovieHistoryTable>;
    try {
        rows = readMovieHistoryTable(body);
    } catch {
        return dated;
    }
    if (!rows) {
        if (projection === 'event-grades') return dated;
        if (watches.length !== 1 || !dated.length || watches[0].rewatch || !day) return dated;
        const rating = canGradeWatch(fm, day) ? agreed(fm, 'Rating') : undefined;
        return [describeWatch(dated[0], rating, fm.Theater, agreed(fm, 'Viewing Notes'))];
    }

    // Date Completed can point anywhere in a backdated series. Rewatches mirrors the whole
    // ordered multiset, including equal days. Never zip conflicting rows to those dates.
    const nested = /^### (?:Rewatches|Completion History)\b/mu.exec(body);
    if ((count != null && count !== rows.length) ||
        (primary != null && primary !== '' && !rows.some(row => row.date === day)) ||
        (list != null && (rows.length !== dated.length || rows.some((row, i) => row.date !== dated[i].date)))) return dated;
    return rows.map(({date, rating, theater, notes}, index) => {
        const watch = {date, label: index === rows.length - 1 ? 'Watched' : 'Rewatched'};
        if (projection === 'event-grades') return {...watch, grade: validGrade(rating)};
        return describeWatch(watch, rating, theater, eventNote(notes, !!nested));
    });
}
