





import {parseYaml, stringifyYaml} from 'obsidian';
import {GRADES, numericRating} from './media-lens-schemas';
import {editMediaFrontmatter, preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {reviewBody, reviewHeadings, reviewText} from './review-order';
import {editInlineReview, tvEpisodeSections, tvInlineReview} from './tv-inline-review';
import {resolveProperty} from './props';
import {statusPatch} from './status-change-core';
import {tvReviewBody, validateTvDate} from './tv-writer-core';

export interface SeasonReviewValue {grade: string; date: string; review: string; favorite?: boolean}
const PLACEHOLDER = /^_No written review yet\._$/mu;
/** The review text the old helper wrote, minus its placeholder line. */
export function legacyReviewText(text: string): string {return text.replace(PLACEHOLDER, '').replace(/\n{3,}/gu, '\n\n').trim();}

/** The season's own review block for episode `n`, replacing any earlier block and the episode's Rate & Review button. */
export function seasonEpisodeReview(content: string, n: number, value: SeasonReviewValue): string {
    if (!Number.isSafeInteger(n) || n <= 0) throw new Error('Library: episode number needs review');
    validateTvDate(value.date);
    if (value.grade && !GRADES.includes(value.grade)) throw new Error('Unknown grade');
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    const front = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u.exec(content);
    if (!front) throw new Error('TV note has no frontmatter');
    const body = content.slice(front[0].length);
    const review = value.review.replace(/\r\n/gu, '\n').trim();
    const owner = inlineEpisodeReview(body, n);
    if (!owner) throw new Error('Library: Episode ' + n + ' isn’t listed in this season');
    // Without a written review, use the same fields as Mark watched and Grade. Keep any existing inline owner.
    if (!review && !owner.heading) {
        return editMediaFrontmatter(content, fm => {
            fm['ep-' + n + '-watched'] = value.date;
            if (value.grade) fm['ep-' + n + '-rating'] = value.grade;
            else delete fm['ep-' + n + '-rating'];
        });
    }
    // A date or grade edit should never flatten an indented example or a hard break.
    const original = originalProse(body, owner);
    const unchanged = review && original.trim().replace(/\r\n/gu, '\n') === review;
    if (review && !unchanged && (reviewHeadings(review, false, 4).length || /^ {0,3}<\/details>/imu.test(review))) throw gradeNeedsReview();
    const block = [owner.heading?.text ?? '#### Review', ...(value.grade ? [`- **Rating:** ${value.grade}`] : []), `- **Date Watched:** ${value.date}`, ...(unchanged ? [original.replace(/(?:\r?\n)*$/u, '')] : review ? ['', ...review.split('\n')] : [])].join(nl);
    const next = editInlineReview(body, n, block);
    // The block now owns the grade: a season `ep-N-rating` (an older owner) goes with this write.
    return dropSeasonFields(front[0] + next, [`ep-${n}-rating`]);
}
const gradeNeedsReview = () => new Error('Library: legacy episode grade needs review');

function inlineEpisodeReview(body: string, n: number) {
    if (!Number.isSafeInteger(n) || n <= 0) throw gradeNeedsReview();
    const sections = tvEpisodeSections(body, true).filter(section => section.number === n);
    if (sections.length > 1) throw gradeNeedsReview();
    if (!sections.length) return undefined;
    const review = tvInlineReview(sections[0]);
    if (review.ambiguous) throw gradeNeedsReview();
    return review;
}

function originalProse(body: string, inline: ReturnType<typeof inlineEpisodeReview>): string {
    // Consume only complete generated fields in the leading block. An inline
    // comment, a second date or a malformed field can contain personal text.
    if (!inline?.heading) return '';
    let legacy = body.slice(inline.heading.after, inline.end);
    const start = legacy.replace(/^(?:[ \t]*\r?\n)*/u, '');
    const rows = new Set(inline.rows.map(line => line.at));
    const field = /^[ \t]*-[ \t]+\*\*(?:Rating|Date Watched):\*\*/u;
    if (!rows.has(inline.end - start.length) || !field.test(start)) return legacy;
    legacy = start;
    let dated = false;
    while (rows.has(inline.end - legacy.length) && field.test(legacy)) {
        const line = /^ {0,3}-[ \t]+\*\*(Rating|Date Watched):\*\*[ \t]*(\S+)[ \t]*(?:\r?\n|$)/u.exec(legacy);
        if (!line) throw gradeNeedsReview();
        if (line[1] === 'Rating') {
            if (!GRADES.includes(line[2])) throw gradeNeedsReview();
        } else {
            if (dated || !/^\d{4}-\d\d-\d\d$/u.test(line[2])) throw gradeNeedsReview();
            validateTvDate(line[2]);
            dated = true;
        }
        legacy = legacy.slice(line[0].length);
    }
    return legacy;
}

/** Load the editable Markdown from the same snapshots the writer will compare.
 *  A cached excerpt can omit examples. Never retire a second, different review. */
export function currentEpisodeReview(season: string, n: number, note: string) {
    const {body} = splitMediaFrontmatter(season);
    const legacy = originalProse(body, inlineEpisodeReview(body, n));
    const property = note && splitMediaFrontmatter(note).fm.Review;
    if (property != null && typeof property !== 'string') throw gradeNeedsReview();
    // Standalone notes own Markdown indentation. Guide-only reviews keep their legacy normalization.
    const copies = new Set([legacy.trim() === '_No written review yet._' ? '' : legacy, note && reviewBody(note), property ?? '']
        .map(text => (note ? reviewText(text) : text.trim()).replace(/\r\n/gu, '\n')).filter(Boolean));
    if (copies.size > 1) throw new Error('Different episode reviews found. Check the notes before editing.');
    return [...copies][0] ?? '';
}

export function legacyEpisodeGrade(content: string, n: number, requireListed = false): string {
    const owner = inlineEpisodeReview(splitMediaFrontmatter(content).body, n);
    if (requireListed && !owner) throw new Error('Library: this episode’s guide needs review');
    return owner?.grade?.value ?? '';
}

/** Update only the grade in an existing legacy review block. */
export function replaceLegacyEpisodeGrade(content: string, n: number, grade: string): string {
    if (grade && !GRADES.includes(grade)) throw gradeNeedsReview();
    const {body} = splitMediaFrontmatter(content);
    const owner = inlineEpisodeReview(body, n);
    if (!owner?.heading) throw gradeNeedsReview();
    const {heading, grade: current} = owner;
    const front = content.slice(0, content.length - body.length);
    if (current) {
        const {line, start, value} = current;
        return grade ? front + body.slice(0, start) + grade + body.slice(start + value.length)
            : front + body.slice(0, line.at) + body.slice(line.after);
    }
    if (!grade) return content;
    const newline = body.slice(heading.at + heading.text.length, heading.after);
    const eol = newline || (body.includes('\r\n') ? '\r\n' : '\n');
    return front + body.slice(0, heading.after) + (newline ? '' : eol) + '- **Rating:** ' + grade + eol + body.slice(heading.after);
}
function dropSeasonFields(content: string, keys: string[], yaml = {parseYaml, stringifyYaml}): string {
    const {fm, body} = splitMediaFrontmatter(content, yaml), gone = keys.filter(k => Object.hasOwn(fm, k));
    if (!gone.length) return content;
    const next = {...fm}; for (const k of gone) delete next[k];
    return preserveMediaFrontmatter(content, next, body, yaml);
}
/** The episode has its own note now: the season's old `#### Review` block for it, and its `ep-N-rating`, retire in the same
 *  write (one owner per fact). The sheet opened with that text, so nothing is lost. `ep-N-watched` stays: Plex sync owns it,
 *  and the note's own Date Watched already wins. Body bytes elsewhere and untouched properties are kept. */
export function retireSeasonReview(content: string, n: number, yaml = {parseYaml, stringifyYaml}): string {
    const front = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u.exec(content);
    if (!front) throw new Error('TV note has no frontmatter');
    const body = content.slice(front[0].length);
    const next = editInlineReview(body, n);
    return dropSeasonFields(front[0] + next, [`ep-${n}-rating`], yaml);
}
/** An episode note's review (§4): grade, watched date and Completed with its Status mirrors, and the `## Review` prose.
 *  Untouched properties keep their bytes; an empty grade clears it; a Review property moves into the section. */
export function episodeNoteReview(content: string, value: SeasonReviewValue, yaml = {parseYaml, stringifyYaml}): string {
    validateTvDate(value.date);
    if (value.grade && !GRADES.includes(value.grade)) throw new Error('Unknown grade');
    const {fm, body} = splitMediaFrontmatter(content, yaml);
    const next: Record<string, unknown> = {...fm, ...statusPatch(fm, 'Completed'), 'Date Watched': value.date, Completed: true, Review: undefined};
    for (const field of ['Rating', 'Favorite']) {
        if (field === 'Favorite' && value.favorite === undefined) continue;
        const {present, value: prior} = resolveProperty(fm, field);
        if (present.some(key => !Object.is(fm[key], prior))) throw gradeNeedsReview();
        if (field === 'Rating' && typeof prior === 'string' && prior.trim().replace(/−/gu, '-') === value.grade && value.grade) continue;
        const updated = field === 'Favorite' ? value.favorite : value.grade || (numericRating(prior) ? prior : undefined);
        for (const key of present.length ? present : [field]) next[key] = updated;
    }
    return preserveMediaFrontmatter(content, next, tvReviewBody(body, value.review, content), yaml);
}

export type DatedKind = 'tv-season' | 'tv-show';
const DATE_KEYS: Record<DatedKind, {started: string[]; finished: string[]}> = {
    'tv-season': {started: ['season-started', 'Started', 'StartedWatching'], finished: ['FinishedWatching', 'Date Completed', 'Finished', 'Date Finished']},
    'tv-show': {started: ['SeriesStarted', 'StartedWatching', 'Started', 'Date Started'], finished: ['SeriesFinished', 'Date Completed', 'Finished', 'Date Finished']},
};
export function tvDateKeys(kind: DatedKind, which: 'started' | 'finished'): readonly string[] {return DATE_KEYS[kind][which];}
const dateText = (v: unknown) => (typeof v === 'string' ? v : v instanceof Date ? v.toISOString() : '').slice(0, 10);
/** The key the note keeps for a date (the first alias present), or the canonical key. */
export function dateKey(kind: DatedKind, fm: Record<string, unknown>, which: 'started' | 'finished'): string {
    const keys = DATE_KEYS[kind][which];
    return keys.find(k => Object.hasOwn(fm, k) && dateText(fm[k])) ?? keys.find(k => Object.hasOwn(fm, k)) ?? keys[0];
}
export function currentDates(kind: DatedKind, fm: Record<string, unknown>): {started: string; finished: string} {
    return {started: dateText(fm[dateKey(kind, fm, 'started')]), finished: dateText(fm[dateKey(kind, fm, 'finished')])};
}
/** A property patch for Edit dates: changed dates only; a cleared date is removed. */
export function datesPatch(kind: DatedKind, fm: Record<string, unknown>, value: {started: string; finished: string}, scoped = false): Record<string, string | undefined> {
    for (const d of [value.started, value.finished]) if (d) validateTvDate(d);
    if (value.started && value.finished && value.finished < value.started) throw new Error('Finished can’t be before Started');
    const now = currentDates(kind, fm), patch: Record<string, string | undefined> = {};
    for (const which of ['started', 'finished'] as const) {
        if (value[which] === now[which]) continue;
        const key = dateKey(kind, fm, which);
        const populated = scoped ? tvDateKeys(kind, which).filter(alias => dateText(fm[alias])) : [];
        if (value[which] && populated.some(alias => dateText(fm[alias]) !== now[which])) {
            throw new Error('Library: conflicting TV dates · ' + populated.join(', '));
        }
        for (const alias of new Set([key, ...populated])) patch[alias] = value[which] || undefined;
    }
    return patch;
}
