import {expect, it} from 'vitest';
import {bookReadTable, editBookFinish, rereadBook, splitMedia, updateBookProgress} from '../src/media-add-writer-core';
import {reviewSource} from '../src/review-order';

const start = '---\nType: book\nStatus: Completed\nDate Completed: 2024-01-12\nPages: 100\n---\n';
const earlier = {date: '2025-02-13', grade: 'B'};
const next = {date: '2026-03-14', grade: 'A'};

it.each([
    {shape: 'standalone', body: '## Details\n\nMy words.\n', heading: '## Rereads'},
    {shape: 'nested', body: '## review\n\nPersonal review.\n\n## Notes\n\nMy words.\n', heading: '### Rereads'},
])('does not reseed $shape Book history after only the Rereads heading changes case', ({body, heading}) => {
    const first = rereadBook(start + body, earlier, next.date);
    expect(first).toContain(heading + '\n| Date | Grade | Notes |');
    expect(splitMedia(first).fm).toMatchObject({TimesCompleted: 2, Rereads: [earlier.date, '2024-01-12']});

    const control = splitMedia(rereadBook(first, next, next.date));
    const dates = [next.date, earlier.date, '2024-01-12'];
    expect(control.fm).toMatchObject({TimesCompleted: 3, Rereads: dates});
    expect(bookReadTable(control.body)?.rows.map(row => row.date)).toEqual(dates);

    const renamed = first.replace(heading, heading.toLowerCase());
    expect(reviewSource(renamed).value).toBe(reviewSource(first).value);
    // The noncanonical heading still delimits history. Refuse instead of
    // inventing another table from the single most recent completion date.
    expect(() => rereadBook(renamed, next, next.date)).toThrow('Rereads table needs review');
});

const personal = '## review\n\nMy [[words]].  \n\n';
const table = '| Date | Grade | Notes |\n| --- | --- | --- |\n| 2024-01-12 | A | My first read |\n';
const withFields = (fields: string) => start.replace('Pages: 100', fields + '\nPages: 100');

it.each([
    'Rereads: [2024-01-12]',
    'Rereads: [2024-01-12, 2023-01-12]',
    'TimesCompleted: 2',
    'TimesCompleted: "3"',
    'TimesCompleted: 0',
    'Rereads: {date: 2024-01-12}',
    'TimesCompleted: true',
])('refuses to recreate a missing table over conflicting metadata %s', fields => {
    const content = withFields(fields) + personal;
    expect(() => rereadBook(content, next, next.date)).toThrow('Rereads table needs review');
    expect(() => editBookFinish(content, next, next.date)).toThrow('Rereads table needs review');
    expect(() => updateBookProgress(content.replace('Status: Completed', 'Status: Reading'),
        {page: 100, date: next.date}, next.date)).toThrow('Rereads table needs review');
});

it.each(['## Earlier readings', '### My journal', '### REREADS', '## rereads', '### Rereads ###'])(
    'a visible table under %s cannot be mistaken for no history', heading => {
        const body = personal + heading + '\n' + table;
        expect(() => bookReadTable(body)).toThrow('Rereads table needs review');
        expect(() => rereadBook(start + body, next, next.date)).toThrow('Rereads table needs review');
    },
);

it('refuses a second visible table even if only one has the managed heading', () => {
    const body = personal + '### Rereads\n' + table + '\n## Earlier readings\n' + table;
    expect(() => bookReadTable(body)).toThrow('Rereads table needs review');
    expect(() => rereadBook(start + body, next, next.date)).toThrow('Rereads table needs review');
});

it.each(['Rereads: [2023-04-05]', 'Rereads: [2024-01-12, 2024-01-12]', 'TimesCompleted: 2'])(
    'does not replace conflicting metadata from a shorter table · %s', fields => {
        const content = withFields(fields) + personal + '### Rereads\n' + table;
        expect(() => rereadBook(content, next, next.date)).toThrow('Rereads table needs review');
        expect(() => editBookFinish(content, next, next.date)).toThrow('Rereads table needs review');
    },
);

it('does not overwrite a later completion missing from the only table', () => {
    const source = start.replace('2024-01-12', '2025-01-01') + '## Rereads\n' + table;
    expect(() => rereadBook(source, next, next.date)).toThrow('Rereads table needs review');
});

it.each(['TimesCompleted: 1', 'TimesCompleted: "1"', 'Rereads: []', 'Rereads: ""'])(
    'allows a single prior finish and empty history placeholders · %s', fields => {
        const first = rereadBook(withFields(fields) + personal, earlier, next.date);
        expect(splitMedia(first).fm).toMatchObject({TimesCompleted: 2, Rereads: [earlier.date, '2024-01-12']});
        expect(first).toContain(personal);
    },
);

it('retains two reads on one day and an undated first read through another save', () => {
    const source = start.replace('Date Completed: 2024-01-12\n', '') + personal;
    const one = rereadBook(source, earlier, next.date);
    const two = rereadBook(one, earlier, next.date);
    const three = splitMedia(rereadBook(two, next, next.date));
    expect(three.fm).toMatchObject({TimesCompleted: 4, Rereads: [next.date, earlier.date, earlier.date]});
    expect(bookReadTable(three.body)?.rows.map(row => row.date)).toEqual([next.date, earlier.date, earlier.date, '—']);
});

it.each(['~~~md', '<!--', '<pre>'])('ignores a protected renamed table in %s on both saves', opener => {
    const closer = opener === '~~~md' ? '~~~' : opener === '<!--' ? '-->' : '</pre>';
    const example = opener + '\n### rereads\n' + table + closer + '\n\n';
    const first = rereadBook(start + example + personal, earlier, next.date);
    const second = rereadBook(first, next, next.date);
    expect(second).toContain(example + personal);
    expect(bookReadTable(splitMedia(second).body)?.rows).toHaveLength(3);
});
