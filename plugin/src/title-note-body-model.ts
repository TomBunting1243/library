import {bookTitleHistory} from './book-title-history';
import {displayDate, monthDate, plainQuickNote} from './display-format';
import {inspectMarkdown} from './markdown-regions';
import {names, validGrade} from './media-lens-schemas';
import {movieTitleHistory} from './movie-title-history';
import {resolveFrontmatter, resolveProperty} from './props';
import {reviewFacts} from './review-line';
import {calendarDate, canGradeRead} from './watch-dates';

type Fields = Record<string, unknown>;
type Kind = 'movie' | 'book';
export interface TitleEvent {date: string; label: string; grade?: string; place?: string; note?: string}
export interface TitleFact {label: string; value: string | string[]; paired?: boolean; url?: string}
const emptyValue = /^(?:n\/?a|none|unknown|tba|[-–—])$/iu;
const clean = (value: unknown) => typeof value === 'string' && !emptyValue.test(value.trim()) ? value.trim() : '';
const positiveInt = (value: unknown) => {
    const n = typeof value === 'number' ? value : /^\d+$/u.test(clean(value)) ? Number(value) : 0;
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

/** The footer never takes over a table. Even mixed or unfamiliar sections stay
 * in their original location. An empty Details heading can still own its label. */
function sections(body: string) {
    const seen = new Map<string, boolean>();
    let current = '', previous = '', review = false, mixedLog = false;
    inspectMarkdown(body, (line, _at, protectedLine) => {
        if (protectedLine) {previous = ''; return;}
        const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/u.exec(line);
        const underline = /^ {0,3}(?:=+|-+)[ \t]*$/u.test(line);
        const label = heading?.[2] ?? (underline ? previous : '');
        previous = /^ {0,3}[^>\s]/u.test(line) && !heading && !underline ? line.trim() : '';
        if (label) {
            if (current && heading && heading[1].length > 2) {
                if (current === 'reading log') mixedLog = true;
                seen.set(current, true);
            }
            current = label.replace(/[*_]/gu, '').trim().toLowerCase();
            seen.set(current, seen.has(current));
            if (/^##[ \t]+Review[ \t]*$/u.test(line)) review = true;
            return;
        }
        const callout = /^ {0,3}>[ \t]*\[!([^\]]+)\]/u.exec(line);
        if (callout) seen.set(callout[1].toLowerCase(), true);
        if (current && line.trim() && !/^\s*(?:-{3,}|\*{3,}|_{3,}|%%.*%%|<!--.*-->)\s*$/u.test(line)) {
            if (current === 'reading log' && !line.startsWith('|')) mixedLog = true;
            seen.set(current, true);
        }
    });
    return {seen, review, mixedLog};
}

function agreed(fm: Fields, key: string) {
    const {present} = resolveProperty(fm, key);
    return present.every(name => fm[name] === fm[key]) ? fm[key] : undefined;
}

function movieEvents(fm: Fields, body: string, seen: Map<string, boolean>): TitleEvent[] {
    if (seen.get('history') || seen.get('watch history') || seen.get('viewing history')) return [];
    if (seen.get('rewatches') || seen.get('completion history')) {
        // A supported older table may cover only part of the property's
        // timeline. Subtract occurrences, never distinct days or row indices.
        const table = movieTitleHistory({}, body);
        if (!table.length) return [];
        const events = movieTitleHistory(fm, '');
        if (events.length <= table.length) return [];
        const covered = new Map<string, number>();
        for (const row of table) covered.set(row.date, (covered.get(row.date) ?? 0) + 1);
        const missing = events.reverse().filter(row => {
            const count = covered.get(row.date);
            if (!count) return true;
            covered.set(row.date, count - 1);
            return false;
        });
        return [...covered.values()].some(Boolean) ? [] : missing.reverse();
    }
    const rating = validGrade(agreed(fm, 'Rating'));
    return movieTitleHistory(fm, body).map(({date, label, note, detail = ''}) => {
        // The grounded reader associates a title grade with one proven watch
        // only. A place named "A" must never turn into a grade by itself.
        const grade = rating && (detail === rating || detail.startsWith(rating + ' · ')) ? rating : '';
        return {date, label, grade, place: grade ? detail.slice((grade + ' · ').length) : detail, note};
    });
}

function bookEvents(fm: Fields, body: string, seen: Map<string, boolean>): TitleEvent[] {
    if (seen.get('history') || seen.get('reading history') || seen.get('completion history')) return [];
    const history = bookTitleHistory(fm, seen.get('reading log') ? body : '');
    // Every progress event already has its own authored Date/Page/Note row.
    // Leave a hand-written log (including a grouped export) alone.
    if (seen.get('reading log') && !history.some(row => row.label === 'Read')) return [];
    const rows: TitleEvent[] = [];
    if (!seen.get('rereads')) {
        for (const {date, label} of history) {
            if (label === 'Read') continue;
            const grade = label !== 'Reread' && canGradeRead(fm, date) ? validGrade(agreed(fm, 'Rating')) : '';
            rows.push({date, label, grade});
        }
    }
    const start = calendarDate(agreed(fm, 'Date Started'));
    if (start && !start.startsWith('0000-')) rows.push({date: start, label: 'Started'});
    return rows.sort((a, b) => b.date.localeCompare(a.date));
}

function release(fm: Fields, kind: Kind) {
    const value = fm['Release Date'] || (kind === 'book' ? fm['Publish Year'] : fm.Year);
    const year = typeof value === 'number' ? String(value) : clean(value);
    const date = calendarDate(value) ?? monthDate(value) ?? (/^[1-9]\d{3}$/u.test(year) ? year : '');
    if (!date || date.startsWith('0000-')) return '';
    if (date.length === 4 || fm.release_date_precision === 'year') return date.slice(0, 4);
    return displayDate(fm.release_date_precision === 'month' ? date.slice(0, 7) : date);
}

function values(value: unknown) {
    return [...new Set(names(Array.isArray(value) ? value.map(clean) : clean(value)).filter(clean))];
}

function facts(kind: Kind, fm: Fields) {
    const rows: TitleFact[] = [];
    const add = (label: string, value: string, paired = false, url?: string) => {
        if (value) rows.push({label, value, paired, url});
    };
    if (kind === 'movie') {
        add('Release date', release(fm, kind), true);
        const score = fm.tmdb_rating;
        if (typeof score === 'number' && score > 0 && score <= 10) {
            const id = positiveInt(fm.tmdb_id === undefined ? fm['TMDB ID'] : agreed(fm, 'tmdb_id'));
            const known = id && (fm['TMDB ID'] == null || positiveInt(fm['TMDB ID']) === id);
            add('TMDB', score.toFixed(1) + ' / 10', true, known ? 'https://www.themoviedb.org/movie/' + id : undefined);
        }
        const genres = values(fm.Genres);
        if (genres.length && (!Object.hasOwn(fm, 'genres') || values(fm.genres).join(', ') === genres.join(', '))) {
            rows.push({label: 'Genres', value: genres});
        }
    } else {
        add('Format', clean(fm.Format), true);
        const pages = positiveInt(agreed(fm, 'Pages'));
        if (pages) add('Length', pages + (pages === 1 ? ' page' : ' pages'), true);
        add('Author', values(fm.Author).join(', '));
        add('Publisher', values(fm.Publisher).join(', '));
        add('Publication', release(fm, kind));
        for (const size of [13, 10]) {
            const value = fm['ISBN ' + size];
            const isbn = typeof value === 'number' ? String(value) : clean(value);
            if ((size === 13 ? /^\d{13}$/u : /^\d{9}[\dX]$/iu).test(isbn.replace(/[ -]/gu, ''))) add('ISBN-' + size, isbn);
        }
    }
    return rows;
}

/** Read only the same snapshot that the host admitted, including unsaved edits. */
export function titleNoteBody(kind: Kind, text: string, source: Fields, path: string, explicitPlacement = false) {
    const body = text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '');
    const fm = resolveFrontmatter(source);
    const {seen, review, mixedLog} = sections(body);
    const events = kind === 'movie' ? movieEvents(fm, body, seen) : mixedLog ? [] : bookEvents(fm, body, seen);
    // The Review line is mounted for Library titles and selected Books, but
    // selected Movies outside Library have no such widget.
    // An explicitly positioned history must still appear at its selected location.
    if (!explicitPlacement && review && (kind === 'book' || path.startsWith('Library/')) && events.length === 1) {
        const row = events[0], line = reviewFacts(source, kind);
        if (line && (row.label === 'Watched' || row.label === 'Finished reading')
            && displayDate(row.date) === line.date && (!row.grade || row.grade === line.grade)
            && (!row.place || row.place === line.where) && (!row.note || row.note === plainQuickNote(line.notes))) events.pop();
    }
    const label = kind === 'movie' ? 'History' : 'Reading log';
    return {
        events, historyLabel: seen.has(label.toLowerCase()) ? '' : label,
        facts: seen.get('details') ? [] : facts(kind, fm), factsLabel: seen.has('details') ? '' : 'Details'
    };
}
