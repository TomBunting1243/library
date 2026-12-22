import {describe, expect, it} from 'vitest';
import {completeBook, editBookFinish, rereadBook, splitMedia, updateBookProgress} from '../src/media-add-writer';

const today = '2026-10-30';
const note = (status: string, fields: string) =>
    `---\nType: book\nStatus: ${status}\nPages: 352\nRating: A\n${fields}\n---\n## Review\n\nMy original review.\n`;
const actions = {
    'Read again': (fields: string) => rereadBook(note('Completed', fields), {date: today, grade: ''}, today),
    'Last page': (fields: string) => updateBookProgress(note('Reading', fields), {date: today, page: 352}, today),
};

for (const [name, write] of Object.entries(actions)) {
    describe(name, () => {
        it.each([
            'Date Completed: [2024-01-12, 2023-01-12]',
            'Date Completed: [2024-01-12, invalid]',
            'Date Completed: [invalid, 2024-01-12]',
            'Date Completed: 2024-02-30',
            'Date Completed: 2026-10-31',
            'Date Completed: 2024-01-12\nIn Progress Ended: 2023-01-12',
            'Finished: [[2024-01-12]]',
            'Date Completed: 2024-01-12\nFinished: invalid',
            'Date Completed: invalid\nDate Finished: 2024-01-12',
            'Date Completed: 2024-01-12\nDate-Completed: 2023-01-12',
            'Date Completed: 2024-01-12\nFinished: 2023-01-12',
            'Date Completed: 2024-01-12\nDate Finished: 2023-01-12',
            'Finished: 2024-01-12\nDate Finished: 2023-01-12',
        ])('refuses ambiguous or invalid raw history before rewriting %s', fields => {
            expect(() => write(fields)).toThrow('Rereads table needs review');
        });

        it.each([
            ['Date Completed: 2024-01-12\nFinished: []\nDate Finished: ""\nDate-Completed:', '2024-01-12'],
            ['Date Completed: [2024-01-12]\nFinished: 2024-01-12\nDate-Completed: 2024-01-12\nDate Finished: 2024-01-12', '2024-01-12'],
            ['Date Completed: 2022-03', '2022-03'],
            ['Date Completed: null\nFinished: 2022-03', '2022-03'],
        ])('retains exactly one prior read for %s', (fields, prior) => {
            const {fm, body} = splitMedia(write(fields));
            expect(fm).toMatchObject({Status: 'Completed', 'Date Completed': today, TimesCompleted: 2, Rereads: [today, prior]});
            expect(body).toContain(`| ${prior} | A | First read |`);
            expect(body).toContain('My original review.');
        });
    });
}

it('allows an undated prior read on a completed Book', () => {
    const {fm, body} = splitMedia(actions['Read again']('Date Completed: []\nFinished: null\nDate Finished: ""'));
    expect(fm).toMatchObject({TimesCompleted: 2, Rereads: [today]});
    expect(body).toContain('| — | A | First read |');
});

it('keeps empty history as a first completion on the last page', () => {
    const {fm, body} = splitMedia(actions['Last page']('Date Completed: null\nFinished: []\nDate Finished: ""'));
    expect(fm).toMatchObject({Status: 'Completed', 'Date Completed': today});
    expect(fm.Rereads).toBeUndefined();
    expect(body).not.toContain('### Rereads');
});

it.each([
    'Date Completed: [2024-01-12, 2023-01-12]',
    'Date Completed: 2024-01-12\nDate Finished: 2023-01-12',
    'Finished: 2024-02-30',
])('guards first completion and editing an existing finish against %s', fields => {
    const draft = {date: today, grade: ''};
    expect(() => completeBook(note('Reading', fields), draft, today)).toThrow('Rereads table needs review');
    expect(() => editBookFinish(note('Completed', fields), draft, today)).toThrow('Rereads table needs review');
});

it('records the first completion with an empty date list on the last page', () => {
    const {fm} = splitMedia(actions['Last page']('Date Completed: []'));
    expect(fm['Date Completed']).toBe(today);
    expect(fm.Rereads).toBeUndefined();
});
