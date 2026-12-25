import {hasPlace, hasUndatedMovieDetails, plainMovieNote, validMovieViewingNote} from './movie-viewing-note';
import {historyPlacement} from './history-placement';
import {review, day, grade, historyBoundary, checkedTable, tableOf} from './movie-history-table';
export {readMovieHistoryTable} from './movie-history-table';

import {isAlias, isMap, isScalar, parseDocument, visit} from 'yaml';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {isScopedMovieNote} from './movie-note-eligibility';
import {placeMovieHistory} from './movie-history-placement';
import {parseHistory, placeUpdatedMovieHistory, renderHistory, type HistoryEntry} from './movie-rewatch';
import {resolveProperty} from './props';
import {appendReview, clearReviewReminder, documentSlots, isReviewReminder, reviewHeadings, reviewReminders, reviewSource} from './review-order';
import {statusPatch} from './status-change-core';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {movieViewCount, watchDates} from './watch-dates';

export {MOVIE_VIEWING_NOTE_LIMIT} from './movie-viewing-note';
export interface MovieFolderLogDraft {
    date: string;
    rating: string;
    viewingNotes: string;
}

type Properties = Record<string, unknown>;
const badSource = (): never => {throw new Error('Library: choose a Movie note with unambiguous properties.');};
/** Completion consumes numeric positions. Never remove a mapping or other authored content. */
export function checkMoviePositions(fm: Properties): void {
    for (const value of [fm['Queue Position'], fm['Backlog Position']]) {
        if (value == null || value === '') continue;
        if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/u.test(value.trim()))) return badSource();
        const n = Number(value);
        if (!Number.isFinite(n) || n <= 0 || Number.isInteger(n) && !Number.isSafeInteger(n)) return badSource();
    }
}

/** Read both the concrete YAML and the same decoded values used by the production patcher. */
function source(before: string, path: string) {
    const front = /^\uFEFF?---(\r?\n)([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(before);
    if (!front || /[\uFFFD\p{Cs}]|\r(?!\n)/u.test(before) ||
        /[\p{Cc}\uFFFE\uFFFF]/u.test(front[2].replace(/[\t\r\n\u0085]/gu, ''))) return badSource();
    try {
        const doc = parseDocument(front[2]);
        if (doc.errors.length || doc.warnings.length || !isMap(doc.contents)) return badSource();
        visit(doc, (_key, node) => {
            if (isAlias(node) || (typeof node === 'object' && node !== null && 'anchor' in node && node.anchor)) return badSource();
            if (isMap(node) && node.items.some(({key}) => !isScalar(key) || typeof key.value !== 'string' || key.value === '<<')) return badSource();
            if (isScalar(node) && typeof node.value === 'number' &&
                (!Number.isFinite(node.value) || (Number.isInteger(node.value) && !Number.isSafeInteger(node.value)))) return badSource();
        });
        const {fm, body} = splitMediaFrontmatter(before);
        if (JSON.stringify(fm) !== JSON.stringify(doc.toJS()) || preserveMediaFrontmatter(before, fm, body) !== before) return badSource();
        const type = resolveProperty(fm, 'Type');
        if (typeof type.value !== 'string' || type.value.trim().toLowerCase() !== 'movie' || type.present.length !== 1 ||
            isTrackingFrontmatter(fm) || isTrackingPath(path) || isResearchRunPath(path) || !isScopedMovieNote(fm, path) ||
            Object.hasOwn(fm, 'jack_preview_of') || /^Projects\/Library System\/Media Pages\//iu.test(path) ||
            [fm.cssclasses].flat().some(value => typeof value === 'string' && /(?:^|[ ,])folio-page(?:[ ,]|$)/u.test(value)) ||
            /(?:^|\/)resume_session\.md$/iu.test(path) || / - S\d{2}E\d{2}/u.test(path.split('/').pop()!) ||
            path === 'Library/Movies/Playlists/Academy Awards/Academy Awards.md') return badSource();
        const status = resolveProperty(fm, 'Status');
        if ((status.value != null && typeof status.value !== 'string') ||
            status.present.some(name => fm[name] !== status.value)) return badSource();
        checkMoviePositions(fm);
        const tags = fm.tags;
        if (tags != null && !(typeof tags === 'string' && !/Status\//u.test(tags)) &&
            !(Array.isArray(tags) && tags.every(tag => typeof tag === 'string' && !tag.startsWith('#Status/')))) return badSource();
        return {fm, body, nl: front[1], status: status.value};
    } catch {
        // A YAML diagnostic can contain the source line. Never surface it to a caller.
        return badSource();
    }
}

/** The explicit venue writer also accepts legacy row formats, but must never adopt a hidden table. */
export function checkMovieHistoryLocation(source: string, body: string): void {
    const {start, appendSafe} = historyBoundary(body);
    const table = parseHistory(source);
    if (start === undefined ? table || !appendSafe : !table || table.start !== source.length - body.length + start) review();
}

/** The review is authored Markdown. An edit must leave the same history visible. */
export function appendMovieReview(body: string, path: string, text: string): string {
    if (!text.trim()) return body;
    const edited = appendReview(clearReviewReminder(body, path), text);
    checkMovieHistoryLocation(edited, edited);
    if (JSON.stringify(parseHistory(edited)?.rows) !== JSON.stringify(parseHistory(body)?.rows)) review();
    return edited;
}

export function appendMovieLogReview(content: string, path: string, text: string): string {
    if (!text.trim()) return content;
    const {body} = splitMediaFrontmatter(content);
    return content.slice(0, content.length - body.length) + appendMovieReview(body, path, text);
}

/** A deferred review is a standalone task, not review text. Never move or redate an existing one. */
export function deferMovieReview(content: string, path: string, date: string): string {
    const invalid = (): never => {throw new Error('Movie Add: the reminder or its location needs review.');};
    const target = path.replace(/\.md$/u, '');
    const title = target.split('/').at(-1)!.replace(/\s+\(\d{4}\)$/u, '').trim();
    const task = '- [ ] Add Review of [[' + target + '|' + title + ']] 📅 ' + date;
    if (!isReviewReminder(task, path)) return invalid();
    const {body} = splitMediaFrontmatter(content);
    const {pending, loneDollar} = reviewReminders(body, path);
    if (pending.length) return content;

    // Keep lead callouts and examples intact. Splice before the first true heading,
    // including legacy or Setext headings, rather than into anyone's section.
    const at = Math.min(documentSlots(body)[0]?.start ?? body.length, reviewHeadings(body, true, 6).find(h => h.level > 0)?.at ?? body.length, loneDollar ?? body.length);
    const prefix = content.slice(0, content.length - body.length), head = body.slice(0, at), tail = body.slice(at);
    // An indented heading can become a continuation of the new list item.
    if (/^(?: {2}|\t)/u.test(tail)) return invalid();
    const nl = /\r?\n/u.exec(body)?.[0] ?? (prefix.includes('\r\n') ? '\r\n' : '\n');
    const lead = !head ? (prefix.endsWith('\n') ? '' : nl) :
        /(?:\r?\n){2}$/u.test(head) ? '' : head.endsWith('\n') ? nl : nl + nl;
    const before = prefix + head + lead, after = tail ? nl + tail : '';
    const edited = before + task + nl + after;
    if (clearReviewReminder(edited, path) !== before + after || reviewSource(edited).owned !== reviewSource(content).owned) return invalid();
    checkMovieHistoryLocation(edited, splitMediaFrontmatter(edited).body);
    return edited;
}

function appendTable(before: string, body: string, nl: string, entries: HistoryEntry[]): string {
    const table = renderHistory(entries).replace(/^### /u, '## ').trimEnd().replace(/\n/gu, nl);
    const separator = !body ? (before.endsWith('\n') ? '' : nl) : body.endsWith(nl + nl) ? '' : body.endsWith(nl) ? nl : nl + nl;
    return historyPlacement(body,'history').replace(table) ?? placeMovieHistory(body,table,nl) ?? body + separator + table + (before.endsWith('\n') ? nl : '');
}

function priorDates(fm: Properties, rows: string[] | undefined, today: string, status: unknown) {
    const completed = resolveProperty(fm, 'Date Completed');
    if (completed.present.some(key => key !== 'Date Completed')) return review();
    const primary = completed.value, list = fm.Rewatches;
    if (primary != null && primary !== '' && !day(primary, today)) return review();
    if (list != null && (!Array.isArray(list) || !list.every(value => day(value, today)))) return review();
    const dates = rows ?? (Array.isArray(list) ? [...list].sort().reverse() : primary ? [primary] : []);
    if (primary && !dates.includes(primary)) return review();
    if (rows && Array.isArray(list) && JSON.stringify([...list].sort().reverse()) !== JSON.stringify(rows)) return review();
    if (fm.TimesCompleted != null && fm.TimesCompleted !== dates.length) return review();
    // Stored plays can mirror these dates. A higher count leaves a watch we cannot date.
    if (movieViewCount(fm) > dates.length) return review();
    if (!dates.length && typeof status === 'string' && status.trim().toLowerCase() === 'completed') return review();
    return dates;
}

/** Display only. An empty legacy list carries no dates to compare on the venue logging route. */
export function hasMovieWatchTable(content: string, today: string): boolean {
    if (!/^#{2,3} (?:Completion History|Rewatches)[ \t]*$/mu.test(content) || !day(today, today)) return false;
    try {
        const {fm, body} = splitMediaFrontmatter(content);
        if (movieViewCount(fm) > 0) return false;
        const table = checkedTable(body, content, today, historyBoundary(body).start, 'label');
        if (!table) return false;
        const fields = Array.isArray(fm.Rewatches) && !fm.Rewatches.length ? {...fm, Rewatches: undefined} : fm;
        return priorDates(fields, table.dates, today, fm.Status).length > 0;
    } catch {
        return false; // Keep the original action when the properties or history need review.
    }
}

/** A single prior screening can inherit a single venue when history first becomes authoritative. */
export function priorMoviePlace(raw: unknown, count: number): string {
    if (!hasPlace(raw)) return '-';
    const values = Array.isArray(raw) ? raw : [raw];
    if (count !== 1 || values.length !== 1 || typeof values[0] !== 'string' || /[\r\n]/u.test(values[0])) return review();
    return values[0].trim() || '-';
}

/** Plan one explicit submission from the exact opened bytes. The caller owns file and folder identity. */
export function planMovieFolderLog(before: string, path: string, today: string, intent: 'log' | 'add' | 'located' = 'log') {
    if (!day(today, today)) throw new Error('Library: today needs a valid calendar day.');
    const {fm, body, nl, status} = source(before, path);
    const {start, appendSafe} = historyBoundary(body);
    const table = tableOf(body, before, today, start);
    const dates = priorDates(fm, table?.dates, today, status), rewatch = dates.length > 0;
    const rating = resolveProperty(fm, 'Rating'), viewing = resolveProperty(fm, 'Viewing Notes');
    const oldRating = rating.value ?? '', oldNote = viewing.value ?? '';
    if (rating.present.length > 1 || viewing.present.length > 1 || !grade(oldRating) || typeof oldNote !== 'string') return review();
    const unattached = !rewatch && hasUndatedMovieDetails(fm);
    // A populated Rewatches list disables the single-venue fallback. Add must give
    // the first visit a real row when filling an existing empty list.
    // An existing undated venue cannot safely be attributed to this new watch.
    if (intent === 'add' && !rewatch && hasPlace(fm.Theater)) return review();
    const firstList = intent !== 'log' && !rewatch && !unattached && Array.isArray(fm.Rewatches) && !fm.Rewatches.length;
    const separateEvent = rewatch || unattached || firstList;
    if (!table && !appendSafe && separateEvent) return review();
    if (!table && rewatch && (!plainMovieNote(oldNote) || (dates.length > 1 && (oldRating || oldNote.trim())))) return review();

    const render = (draft: MovieFolderLogDraft, place?: string): string => {
        if (!draft || !day(draft.date, today)) throw new Error('Choose a valid watched date no later than today.');
        if (!grade(draft.rating)) throw new Error('Choose a valid grade or leave it blank.');
        if (!validMovieViewingNote(draft.viewingNotes)) {
            throw new Error('Use a short, plain, single-line viewing note without links.');
        }
        const {date} = draft, notes = draft.viewingNotes.trim();
        const next: Properties = {...fm, ...statusPatch(fm, 'Completed'), 'Date Completed': date};
        // An event grade can equal an undated personal grade by chance. History never grants title ownership.
        if (!table && !rewatch && (intent !== 'add' || firstList)) {
            if (draft.rating && !oldRating) next[rating.spelling ?? 'Rating'] = draft.rating;
            if (place && !hasPlace(fm.Theater)) next.Theater = [place];
        }
        if (!rewatch && !unattached && notes) next[viewing.spelling ?? 'Viewing-Notes'] = notes;
        const timeline = [date, ...dates].sort().reverse();
        if (rewatch || fm.Rewatches != null) next.Rewatches = timeline;
        if (rewatch || fm.TimesCompleted != null) next.TimesCompleted = timeline.length;
        let afterBody = body;
        if (separateEvent) {
            const entry = {date, rating: draft.rating, theater: place ?? '-', notes};
            if (table) afterBody = placeUpdatedMovieHistory(body,table.insert(entry));
            else {
                const previousPlace = rewatch ? priorMoviePlace(fm.Theater, dates.length) : '-';
                const entries = dates.map(previous => ({
                    date: previous, rating: oldRating, theater: previousPlace, notes: oldNote.trim(),
                }));
                const index = dates.findIndex(previous => previous <= date);
                entries.splice(index < 0 ? entries.length : index, 0, entry);
                afterBody = appendTable(before, body, nl, entries);
            }
        }
        const after = preserveMediaFrontmatter(before, next, afterBody);
        if (JSON.stringify(watchDates(next).map(event => event.date).reverse()) !== JSON.stringify(timeline)) return review();
        if (separateEvent) {
            const rows = parseHistory(after)?.rows;
            if (!rows || JSON.stringify(rows.map(row => row.date)) !== JSON.stringify(timeline) ||
                rows[timeline.indexOf(date)].notes !== notes) return review();
            const added = rows[timeline.indexOf(date)];
            if (place && (added.theater !== place || added.rating !== (draft.rating || '-'))) return review();
        }
        return after;
    };
    const releaseDay = !fm.release_date_precision || fm.release_date_precision === 'day' ? fm['Release Date'] : undefined;
    return {rewatch, separateEvent, releaseDay, render};
}
