import {describe, expect, it} from 'vitest';
import {applyLibraryGameEdit as edit} from '../src/game-library-edits';
import {END, START} from '../src/game-edits-core';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {gameTitleHistory} from '../src/game-title-history';

const today = '2026-12-20', date = '2026-12-10', later = '2026-12-15';
const base = '---\nType: Game\nTitle: Example\nStatus: Backlog\n---\n## Playthroughs\n';
const start = edit(base, {mode: 'start', date}, today);
const logged = edit(start, {mode: 'session', date: later, hours: 2, notes: 'First run'}, today);

describe('Game history preservation', () => {
    it('refuses an eight-column history instead of dropping its source', () => {
        const old = base + [START, '| Playthrough | Outcome | Started | Finished / abandoned | Grade | Hours | Elapsed days | Source |',
            '| --- | --- | --- | --- | --- | --- | --- | --- |', '| 1 | Completed | 2026-11-10 | 2026-11-12 | A | 5 | 2 | Personal diary p32 |', END].join('\n');
        expect(() => edit(old, {mode: 'start', date}, today)).toThrow(/Source/u);
    });
    it.each(['Time Played: 27 h', 'Time Played: -1', 'Time Played: 2.345', 'Time Played: [3]', 'Time Played: false',
        'Played On: [2026-12-10, {note: keep}]', 'Last Session Date: unknown'])('protects hand-edited %s', field => {
        expect(() => edit(start.replace('Type:', field + '\nType:'), {mode: 'session', date, hours: 2}, today)).toThrow();
    });
    it.each(['finish', 'abandon', 'dates'] as const)('checks %s against the journal even without mirrored dates', mode => {
        const bare = logged.replace(/^Last Session Date: .*\n|^Played On:\n  - .*\n/gmu, '');
        expect(() => edit(bare, {mode, date: mode === 'dates' ? today : date}, today)).toThrow(/session/iu);
    });
    it('supports backfill and keeps both days visible after finishing', () => {
        const backfill = edit(logged, {mode: 'session', date, hours: 1}, today);
        expect(() => edit(backfill, {mode: 'finish', date}, today)).toThrow();
        expect(() => edit(backfill, {mode: 'dates', date: later}, today)).toThrow();
        const finished = edit(backfill, {mode: 'finish', date: later}, today);
        const {fm, body} = splitMediaFrontmatter(finished);
        expect(gameTitleHistory(fm, body).filter(row => row.label === 'Played').map(row => row.date)).toEqual([later, date]);
        expect(() => edit(finished, {mode: 'start', date}, today)).toThrow();
    });
    it('reserves discarded numbers even in older files where the count fell to zero', () => {
        const discarded = edit(logged, {mode: 'discard', date: today, nextStatus: 'Queue'}, today);
        const replay = edit(discarded.replace(/In Progress Count: \d+/u, 'In Progress Count: 0'), {mode: 'start', date: today}, today);
        expect(replay).toContain('| 2 | In Progress |');
        expect(replay).toContain('First run');
    });
});

describe('Game history boundaries', () => {
    it('ignores example captions and other sections when reserving a number or checking dates', () => {
        const example = '#### Playthrough 9 · 2026-12-20 · Session · 1 h';
        const content = start + '\n~~~md\n' + example.replace('9 ·', '1 ·') + '\n~~~\n## Notes\n' + example + '\n';
        const finished = edit(content, {mode: 'finish', date: later}, today);
        expect(edit(finished, {mode: 'start', date: later}, today)).toContain('| 2 | In Progress |');
    });
    it('refuses to round old row hours in a different action', () => {
        expect(() => edit(logged.replace('| 2 | — |', '| 2.125 | — |'), {mode: 'finish', date: today}, today)).toThrow(/hours/u);
    });
    it('guards against a session when the lifetime total is less than the active hours', () => {
        expect(() => edit(logged.replace('Time Played: 2', 'Time Played: 1'), {mode: 'session', date: today, hours: 1}, today)).toThrow();
    });
    it('checks the ledger even if a journal caption was removed', () => {
        const content = logged.slice(0, logged.indexOf('#### Playthrough'));
        expect(() => edit(content, {mode: 'finish', date}, today)).toThrow(/session/u);
    });
    it('refuses to erase the recorded end of a hand-edited active row', () => {
        const edited = logged.replace('In Progress | 2026-12-10 | —', 'In Progress | 2026-12-10 | 2026-12-16');
        expect(() => edit(edited, {mode: 'finish', date: today}, today)).toThrow();
    });
});
