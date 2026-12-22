import {describe, expect, it} from 'vitest';
import {bookReadTable, splitMedia, updateBookProgress} from '../src/media-add-writer-core';

const today = '2026-03-14';
const older = ['2024-01-12', '2023-01-12'];
const mirrors = 'TimesCompleted: 2\nRereads: [2024-01-12, 2023-01-12]';
const review = '## Review\n\nMy [[original words]].  \n';
const priorRows = ['| 2024-01-12 | B | Second visit |', '| 2023-01-12 | A | Original thought |'];
const table = ['| Date | Grade | Notes |', '| --- | --- | --- |', ...priorRows, ''].join('\n');
function reading(fields: string, history = '') {
    return ['---', 'Type: book', 'Status: Reading', 'Pages: 100', 'Current Page: 99', fields, '---', review, history].join('\n');
}
const finish = (source: string) => updateBookProgress(source, {page: 100, date: today}, today);

describe('Last page with no primary completion date', () => {
    it.each([mirrors, 'TimesCompleted: 2', 'TimesCompleted: 1', 'Rereads: [2024-01-12]'])(
        'refuses unverified prior reads without inventing history for %s', fields => {
            expect(() => finish(reading(fields))).toThrow('Rereads table needs review');
        });

    it.each(['0', '"0"', '[]', 'null'])('advances the declared empty counter %s for the first finish', count => {
        const {fm, body} = splitMedia(finish(reading('TimesCompleted: ' + count)));
        expect(fm).toMatchObject({Status: 'Completed', 'Date Completed': today, TimesCompleted: 1});
        expect(bookReadTable(body)).toBeNull();
        expect(body).toContain(review);
    });

    it('leaves the prior reads alone on an intermediate page', () => {
        const {fm, body} = splitMedia(updateBookProgress(reading(mirrors), {page: 98, date: today}, today));
        expect(fm).toMatchObject({Status: 'Reading', 'Current Page': 98, TimesCompleted: 2, Rereads: older});
        expect(fm['Date Completed']).toBeUndefined();
        expect(body).toContain(review);
    });

    it('accepts a first finish with empty placeholders and creates no prior history', () => {
        const {fm, body} = splitMedia(finish(reading('Date Completed: null\nFinished: []\nRereads: []')));
        expect(fm).toMatchObject({Status: 'Completed', 'Date Completed': today, 'Current Page': 100, Progress: 100});
        expect(fm.Rereads).toEqual([]);
        expect(bookReadTable(body)).toBeNull();
        expect(body).toContain(review);
        expect(body).not.toContain('First read');
    });

    it('refuses a visible renamed history table even without metadata', () => {
        expect(() => finish(reading('', '## Earlier readings\n' + table))).toThrow('Rereads table needs review');
    });

    it('adds the known new finish once when the visible history validates both prior reads', () => {
        const {fm, body} = splitMedia(finish(reading(mirrors, '## Rereads\n' + table)));
        expect(fm).toMatchObject({Status: 'Completed', 'Date Completed': today, TimesCompleted: 3, Rereads: [today, ...older]});
        expect(bookReadTable(body)?.rows.map(row => row.raw)).toEqual(['| ' + today + ' | - |  |', ...priorRows]);
        expect(body).toContain(review);
    });

    it.each(['', '\nRereads: [2099-01-12]'])('refuses a future row without a primary date, with mirror %j', mirror => {
        const history = '## Rereads\n| Date | Grade | Notes |\n| --- | --- | --- |\n| 2099-01-12 | B | Future read |\n';
        const source = reading('TimesCompleted: 1' + mirror, history);
        expect(bookReadTable(splitMedia(source).body)?.rows).toEqual([{date: '2099-01-12', raw: '| 2099-01-12 | B | Future read |'}]);
        expect(() => finish(source)).toThrow('Rereads table needs review');
    });

    it.each(['Favorite: "true" # keep the original spelling', ''])(
        'preserves the authored Favorite pair or its absence on a lowercase status reread (%j)', favorite => {
            const fields = ['Date Completed: 2024-01-12', mirrors, favorite].filter(Boolean).join('\n');
            const source = reading(fields, '## Rereads\n' + table).replace('Status: Reading', 'status: Reading');
            const saved = finish(source), {fm, body} = splitMedia(saved);
            expect(fm).toMatchObject({Status: 'Completed', 'Date Completed': today, 'Current Page': 100, Progress: 100,
                TimesCompleted: 3, Rereads: [today, ...older]});
            const rows = bookReadTable(body)?.rows;
            expect(rows?.map(row => row.raw)).toEqual(['| ' + today + ' | - |  |', ...priorRows]);
            expect(rows?.map(row => row.date)).toEqual(fm.Rereads);
            expect(body).toContain(review);
            if (favorite) {
                expect(fm.Favorite).toBe('true');
                expect(saved).toContain('\n' + favorite + '\n');
            } else {
                expect(fm).not.toHaveProperty('Favorite');
            }
        });
});
