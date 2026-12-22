import {describe, expect, it} from 'vitest';
import type {LibraryBaseEntry} from '../src/bases-model';
import {buildTimelineModel} from '../src/bases-timeline';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {planMovieAddRewatch} from '../src/movie-add-watch';
import {planMovieFolderLog, readMovieHistoryTable} from '../src/movie-folder-log-plan';
import {movieTitleHistory} from '../src/movie-title-history';
import {canGradeWatch, movieViewCount} from '../src/watch-dates';
import {TFile, stringifyYaml} from './obsidian-mock';

const day = '2026-12-03', today = '2026-12-14';
const draft = {date: today, rating: '', viewingNotes: ''};
const completion = {dateCompleted: today, theater: ['Home']};
const refusal = 'Library: Movie watch history needs review before logging.';
type Fields = Record<string, unknown>;
function source(title: string, fields: Fields) {
    const path = 'Cinema/' + title + '.md';
    const fm = {Type: 'movie', Title: title, Status: 'Queue', ...fields};
    const text = '---\n' + stringifyYaml(fm).trimEnd() + '\n---\n\nSynthetic replay.\n';
    return {path, text};
}

function checkEvents(text: string, path: string, total: number, dates: string[]) {
    const {fm, body} = splitMediaFrontmatter(text);
    expect(movieViewCount(fm)).toBe(total);
    const file = new TFile(path) as unknown as LibraryBaseEntry['file'];
    const timeline = buildTimelineModel([{
        file, title: String(fm.Title), properties: fm, medium: 'movie', year: '', status: String(fm.Status),
        cover: '', grade: '', favorite: false, progress: null, fact: '', queuePosition: null, dateAdded: '',
    }], {dateProperties: {movie: 'Date Completed'}});
    expect(timeline.missingProperty).toBe(false);
    expect(timeline.months.flatMap(month => month.rows.map(row => row.date))).toEqual(dates);
    if (dates[0] === today && dates.length > 1) {
        expect(readMovieHistoryTable(body)?.map(row => row.date)).toEqual(dates);
    }
}

describe('Movie title history attributes a grade only to a known event', () => {
    const title = {Status: 'Queue', 'Date Completed': day, Rating: 'A'};
    const event = {date: day, label: 'Watched'};
    it.each([2, '2'])('keeps one day without a title grade for %j stored plays', count => {
        expect(movieTitleHistory({...title, plex_play_count: count}, '')).toEqual([event]);
    });
    it('retains the grade and note recorded on the dated row despite a larger stored count', () => {
        const body = ['## Rewatches', '', '| Date | Grade | Theater | Notes |',
            '| ---- | ----- | ------- | ----- |', `| ${day} | B+ | - | Evening |`, ''].join('\n');
        expect(movieTitleHistory({...title, plex_play_count: 2}, body))
            .toEqual([{...event, detail: 'B+', note: 'Evening'}]);
    });
    it('retains the title grade for one dated play and a matching count', () => {
        expect(movieTitleHistory({...title, plex_play_count: 1}, '')).toEqual([{...event, detail: 'A'}]);
    });
});

describe('Queued Movie evidence before a new Add or Log entry', () => {
    it.each([2, '2'])('withholds the title grade for %j plays and only one date', count => {
        expect(canGradeWatch({'Date Completed': day, Rating: 'A', plex_play_count: count}, day)).toBe(false);
    });
    it.each([0, 1, '1', -1, 'bad', 1.5, true])('keeps a single dated grade with stored value %j', count => {
        expect(canGradeWatch({'Date Completed': day, Rating: 'A', plex_play_count: count}, day)).toBe(true);
    });

    const blocked: Array<[string, Fields, number, string[]]> = [
        ['Stored only', {plex_play_count: 2}, 2, []],
        ['String only', {plex_play_count: '2'}, 2, []],
        ['Stored plus zero local', {plex_play_count: 2, TimesCompleted: 0}, 2, []],
        ['More than one date', {plex_play_count: 2, 'Date Completed': day}, 2, [day]],
        ['More than history', {plex_play_count: '2', Rewatches: [day], TimesCompleted: 1}, 2, [day]],
        ['Local only', {TimesCompleted: 2}, 2, []],
        ['Conflicting mirrors', {TimesCompleted: 3, plex_play_count: 2, 'Date Completed': day, Rewatches: [day]}, 3, [day]],
        ['Invalid calendar', {'Date Completed': '2026-02-30'}, 0, []],
    ];
    for (const [title, fields, total, dates] of blocked) {
        const {path, text} = source(title, fields);
        it(title + ' keeps only real dates and refuses Log', () => {
            checkEvents(text, path, total, dates);
            expect(() => planMovieFolderLog(text, path, today)).toThrow(refusal);
        });
        it(title + ' refuses Add before it can fall back to first viewing', () => {
            expect(() => planMovieAddRewatch(text, path, completion, today)).toThrow(refusal);
        });
    }

    const first: Array<[string, Fields]> = [
        ['Tony', {download_status: 'Downloaded', plex_in_library: true, plex_play_count: '0', TimesCompleted: 0}],
        ['Negative', {plex_play_count: -1}],
        ['Fractional', {plex_play_count: 1.5}],
        ['Malformed', {plex_play_count: '2 plays'}],
        ['Boolean', {plex_play_count: true}],
    ];
    it.each(first)('%s has no valid prior play', (title, fields) => {
        const {path, text} = source(title, fields);
        checkEvents(text, path, 0, []);
        expect(planMovieAddRewatch(text, path, completion, today)).toBeUndefined();
        const log = planMovieFolderLog(text, path, today);
        expect(log.rewatch).toBe(false);
        checkEvents(log.render(draft), path, 1, [today]);
    });

    const supported: Array<[string, Fields, string[]]> = [
        ['Nirvanna', {'Date Completed': day}, [day]],
        ['Historical only', {Rewatches: [day]}, [day]],
        ['Mirrored', {plex_play_count: '1', TimesCompleted: 1, 'Date Completed': day, Rewatches: [day]}, [day]],
        ['Equal same day', {plex_play_count: 2, 'Date Completed': day, Rewatches: [day, day]}, [day, day]],
        ['Fewer stored', {plex_play_count: 1, Rewatches: [day, day]}, [day, day]],
    ];
    it.each(supported)('%s adds exactly one dated event through either plan', (title, fields, dates) => {
        const {path, text} = source(title, fields);
        checkEvents(text, path, dates.length, dates);
        const log = planMovieFolderLog(text, path, today);
        expect(log.rewatch).toBe(true);
        checkEvents(log.render(draft), path, dates.length + 1, [today, ...dates]);
        const add = planMovieAddRewatch(text, path, completion, today);
        expect(add).toBeDefined();
        add!.verify(add!.content);
        checkEvents(add!.content, path, dates.length + 1, [today, ...dates]);
    });
});
