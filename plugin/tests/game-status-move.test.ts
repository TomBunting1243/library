import {describe, expect, it} from 'vitest';
import {prepareGameMove} from '../src/game-library-edits';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {END, START} from '../src/game-edits-core';

const today = '2026-11-11';
const prior = '| 1 | Completed | — | 2026-08-03 | 2 | 4.00 h | A- |';
const active = '| 2 | In Progress | 2026-11-01 | — | 3 | 1.50 h | B |';
const journal = '#### Playthrough 2 · 2026-11-07 · Session · 1.5 h\n\nRevisit the lighthouse.  \n\n## Notes\n\nMy own ending.\n';
const history = ['## Playthroughs', '', START, '| # | Outcome | Started | Finished | Days | Hours | Grade |',
    '| --- | --- | --- | --- | --- | --- | --- |', prior, active, END, '', journal].join('\n');
const base = '---\nType: game\nStatus: In Progress\nTime Played: 5.5\nCustom: "keep"  # untouched\n';
const replay = base + 'tags: Status/In Progress\nIn Progress Count: 2\nDate Completed: 2026-08-03\nRating: A-\nQueue Position: 2\nBacklog Position: 8\n---\n' + history;

describe('Confirmed game status moves', () => {
    it.each(['Index', 'Queue', 'Backlog', 'Wishlist'])('keeps all earlier rows verbatim on a move to %s', nextStatus => {
        const source = '\uFEFF' + replay.replaceAll('\n', '\r\n');
        const move = prepareGameMove(source, today);
        expect(move).toMatchObject({playthrough: 2, started: '2026-11-01', finishFrom: '2026-11-07'});
        const after = move.confirm({mode: 'abandon', date: '2026-11-09', nextStatus, notes: 'Next year.'},
            {Status: nextStatus, 'Queue Position': 12, Rating: 'C', 'Time Played': 0});
        const {fm} = splitMediaFrontmatter(after);
        expect(fm).toMatchObject({Status: nextStatus, tags: 'Status/' + nextStatus, 'In Progress Count': 2,
            Rating: 'A-', 'Date Completed': '2026-08-03', 'Time Played': 5.5});
        expect(fm['Queue Position']).toBe(nextStatus === 'Queue' ? 12 : undefined);
        expect(fm['Backlog Position']).toBe(nextStatus === 'Backlog' ? 8 : undefined);
        expect(after.startsWith('\uFEFF---\r\n')).toBe(true);
        expect(after).toContain('Custom: "keep"  # untouched\r\n');
        expect(after).toContain(prior + '\r\n| 2 | Abandoned | 2026-11-01 | 2026-11-09 | 8 | 1.50 h | B |');
        expect(after).toContain('#### Playthrough 2 · 2026-11-09 · Abandoned\r\n\r\nNext year.');
        expect(after.endsWith(journal.replaceAll('\n', '\r\n'))).toBe(true);
        expect(after).not.toMatch(/(?<!\r)\n/u);
    });

    it('resolves aliases without renaming, and never invents a start date', () => {
        const end = (fields: string) => prepareGameMove(base + fields + '---\n## Review\n\nKeep this.\n', today)
            .confirm({mode: 'abandon', date: today, nextStatus: 'Index'}, {Status: 'Index'});
        const fields = 'Date Started: ""\nStartedWatching: 2026-11-01\n';
        const after = end(fields);
        expect(after).toContain(fields);
        expect(after).toContain('| 1 | Abandoned | 2026-11-01 | 2026-11-11 | 10 |');
        expect(end('')).toContain('| 1 | Abandoned | — | 2026-11-11 | — |');
    });

    it.each(['In Progress Ended: 2026-11-06', 'Started: 2026-10-05', 'Played On: [2026-11-12]',
        'Date-Completed: 2026-08-02', 'status: Completed'])('refuses a conflicting %s', fields => {
        expect(() => prepareGameMove(replay.replace(base, base + fields + '\n'), today)).toThrow();
    });

    it('refuses stale dates, mismatched destinations, invalid positions, ambiguous tags or discarded runs', () => {
        const move = prepareGameMove(replay, today);
        const draft = {mode: 'abandon', date: today, nextStatus: 'Queue'} as const;
        const patch = {Status: 'Queue', 'Queue Position': 9};
        for (const date of ['2026-11-06', '2026-11-12', 'bad']) expect(() => move.confirm({...draft, date}, patch)).toThrow();
        for (const value of [0, NaN, Infinity, -1]) expect(() => move.confirm(draft, {...patch, 'Queue Position': value})).toThrow();
        expect(() => move.confirm(draft, {Status: 'Queue'})).toThrow();
        expect(() => move.confirm(draft, {Status: 'Index'})).toThrow();
        expect(() => move.confirm({...draft, mode: 'discard'}, patch)).toThrow();
        expect(() => prepareGameMove(replay.replace('tags: Status/', 'tags: keep, Status/'), today).confirm(draft, patch)).toThrow();
    });
});
