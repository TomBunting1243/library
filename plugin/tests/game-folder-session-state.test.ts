import {describe, expect, it} from 'vitest';
import {END, START, gameHistoryTable} from '../src/game-edits-core';
import {checkFolderFinish} from '../src/game-folder-session-finish';
import {inspectFolderGame, prepareFolderPlay} from '../src/game-folder-session-state';
import {splitMediaFrontmatter} from '../src/media-frontmatter';

const root = 'Games', today = '2026-12-11', start = '2026-12-02';
const heading = '## Playthroughs\n\n', empty = gameHistoryTable([]);
const activeRow = '| 1 | In Progress | 2026-12-02 | — | 0 | 0 | — |';
const table = empty.replace(END, activeRow + '\n' + END);
const review = '## Review\n\nPrivate words.  \n\n## Notes\n\nPersonal notes.\n\n';
const tail = '\n\n## Details\n\nOriginal text.\n';
const fresh = '---\nType: game\nTitle: Signal\nStatus: Backlog\n---\n' + review + heading + empty + tail;
const playing = fresh.replace('Status: Backlog', 'Status: In Progress\nDate Started: ' + start + '\nIn Progress Count: 1').replace(empty, table);
const inspect = (content: string, mode: 'start' | 'session' = 'session') => inspectFolderGame(content, root, mode, today);
const session = (hours: string | number, notes = '', date = today) => prepareFolderPlay(playing, root, 'session',
    {mode: 'session', date, hours, notes, platform: 'Unselected', grade: 'B', review: 'Wrong field'}, today);

describe('a date-only finish of a positively identified, current Game run', () => {
    const finish = (text: string, date = today) => prepareFolderPlay(text, root, 'session', {mode: 'finish', date}, today);
    const logged = session('1.25', 'My day.', '2026-12-08').after;
    const earlier = '| 1 | Completed | 2026-10-01 | 2026-10-05 | 4 | 3.25 | A |';
    const replay = playing.replace('In Progress Count: 1', 'In Progress Count: 2\nTime Played: 3.25\nDate-Completed: 2026-10-05\nRating: A\nIn Progress Ended: ""')
        .replace(activeRow, earlier + '\n' + activeRow.replace('| 1 |', '| 2 |'));

    it('closes only the active replay and keeps the earlier grade, dates, notes and title Rating', () => {
        const {after, draft} = finish(replay);
        expect(draft).toEqual({mode: 'finish', date: today});
        const {fm, body} = splitMediaFrontmatter(after);
        expect(fm).toEqual({...splitMediaFrontmatter(replay).fm, Status: 'Completed', 'Date-Completed': today,
            'In Progress Ended': today, 'Completion Percentage': 100});
        expect(body).toBe(splitMediaFrontmatter(replay).body.replace('| 2 | In Progress | 2026-12-02 | — | 0 | 0 | — |',
            '| 2 | Completed | 2026-12-02 | 2026-12-11 | 9 | 0 | — |'));
        expect(() => finish(after)).toThrow();
    });

    it('uses the latest played day even when the most recently entered session was backdated', () => {
        const backdated = prepareFolderPlay(logged, root, 'session', {mode: 'session', date: start, hours: 0.5}, today).after;
        expect(inspect(backdated)).toMatchObject({finishFrom: '2026-12-08'});
        expect(() => finish(backdated, '2026-12-07')).toThrow();
        expect(finish(backdated, '2026-12-08').after).toContain('| 1 | Completed | 2026-12-02 | 2026-12-08 | 6 | 1.75 | — |');
    });

    it('adds each rounded duration once to both the replay and the lifetime total', () => {
        let text = replay;
        for (const [hours, caption, active, lifetime] of [
            [1, '1', '1', 4.25], ['0.005', '0.01', '1.01', 4.26], ['.005', '0.01', '1.02', 4.27],
            ['1.005', '1.01', '2.03', 5.28], [0.145, '0.15', '2.18', 5.43], [0.0149, '0.01', '2.19', 5.44],
        ] as const) {
            text = prepareFolderPlay(text, root, 'session', {mode: 'session', date: today, hours}, today).after;
            expect(splitMediaFrontmatter(text).fm['Time Played']).toBe(lifetime);
            expect(text).toContain(earlier + '\n| 2 | In Progress | ' + start + ' | — | 9 | ' + active + ' | — |');
            expect(text).toContain(END + '\n\n#### Playthrough 2 · ' + today + ' · Session · ' + caption + ' h\n');
            expect(inspect(text).finishFrom).toBe(today);
        }
        expect(finish(text).after).toContain(earlier + '\n| 2 | Completed | ' + start + ' | ' + today + ' | 9 | 2.19 | — |');
    });

    it('keeps same-day sessions with balanced spoilers, a fenced example and personal prose', () => {
        const notes = 'Great %%spoiler%%\n\n~~~\n#### Playthrough 1 · 2026-12-09 · Session · 2 h\n~~~';
        const sameDay = prepareFolderPlay(logged, root, 'session', {mode: 'session', date: '2026-12-08', hours: 0.5, notes}, today).after;
        const {body} = splitMediaFrontmatter(finish(sameDay, '2026-12-08').after);
        expect(body.slice(body.indexOf(END))).toEqual(sameDay.slice(sameDay.indexOf(END)));
        expect(body).toContain(notes);
        expect(body).toContain('My day.');
    });

    it('keeps Finish available when a fenced example ends the final session at end of file', () => {
        const notes = '### Final checkpoint\n\n~~~md\n#### Playthrough 1 · 2026-12-11 · Session · 3 h\n~~~';
        const {after} = prepareFolderPlay(playing.replace(tail, ''), root, 'session', {mode: 'session', date: today, hours: 1, notes}, today);
        expect(finish(after).after.endsWith(notes + '\n')).toBe(true);
    });

    it.each([['%%', '%%'], ['<!--', '-->'], ['$$', '$$'], ['<details>', '</details>']])(
        'does not credit a hidden earlier session inside %s as proof of a complete run', (open, close) => {
            const another = prepareFolderPlay(logged, root, 'session', {mode: 'session', date: today, hours: 0.5}, today).after;
            const hidden = another.replace('#### Playthrough 1 · 2026-12-08', () => open + '\n#### Playthrough 1 · 2026-12-08')
                .replace('My day.', () => 'My day.\n' + close);
            expect(inspect(hidden)).not.toHaveProperty('finishFrom');
            expect(() => finish(hidden)).toThrow();
        });

    it('refuses a proposed finish which drops a personal tag, grade, note or earlier run', () => {
        const tagged = replay.replace('Title:', 'tags: [personal, Status/In Progress]\nTitle:');
        const {after} = finish(tagged);
        for (const changed of [after.replace(/^[^\n]*personal[^\n]*\n/mu, ''), after.replace('personal', 'other'), after.replace('Rating: A', 'Rating: B'),
            after.replace('Private words.', 'Other words.'), after.replace(earlier, '')]) {
            expect(changed).not.toBe(after);
            expect(() => checkFolderFinish(tagged, changed, today)).toThrow();
        }
    });

    it.each(['', '2026-12-01', '2026-12-12', '2026-02-29', '0000-01-01'])('refuses an invalid finish day %s', date => {
        expect(() => finish(playing, date)).toThrow();
    });

    it.each(['1', '0', 'false', '"soon"', '{reason: "Play with Sam"}', '[2]'])(
        'does not offer Finish for a conflicting Queue Position of %s, while preserving ordinary logging', value => {
            const text = playing.replace('Title:', 'Queue Position: ' + value + '\nTitle:');
            expect(inspect(text)).not.toHaveProperty('finishFrom');
            expect(() => finish(text)).toThrow();
            const {after} = prepareFolderPlay(text, root, 'session', {mode: 'session', date: start, hours: 1}, today);
            expect(after).toContain('Queue Position: ' + value);
        });

    it.each([
        ['absent row', playing.replace(activeRow, '')],
        ['missing earlier run', replay.replace(earlier + '\n', '')],
        ['partial earlier run', replay.replace('2026-10-01 | 2026-10-05 | 4', '— | 2026-10-05 | —')],
        ['overlap', replay.replaceAll('2026-10-05', '2026-12-03').replace(' | 4 | ', ' | 63 | ')],
        ['conflicting completion spellings', replay.replace('Date-Completed:', 'Date Completed: 2026-10-05\nDate-Completed:')],
        ['unsupported completion alias', replay.replace('Date-Completed:', 'Date Finished:')],
        ['unowned progress', playing.replace('Title:', 'Completion Percentage: {chapter: five}\nTitle:')],
        ['unusable status mirror', playing.replace('Title:', 'tags: Status/In Progress\nTitle:')],
        ['duplicated status mirror', playing.replace('Title:', 'tags: [Status/In Progress, Status/In Progress]\nTitle:')],
        ['mismatched hours', logged.replace('Time Played: 1.25', 'Time Played: 2')],
        ['nonmatching fractional hours', logged.replace('Time Played: 1.25', 'Time Played: 1.251')],
        ['missing session record', logged.replace('#### Playthrough 1', '#### Other')],
        ['mismatched session date', logged.replace('2026-12-08 · Session', '2026-12-09 · Session')],
        ['conflicting session duration', logged.replace('Session · 1.25 h', 'Session · 2 h')],
        ['wrong run', logged.replace('#### Playthrough 1', '#### Playthrough 2')],
        ['invalid day', playing.replaceAll(start, '0000-12-02')],
        ['misplaced markers', playing.replace(heading, '## Review\n')],
    ])('does not silently repair %s', (_reason, text) => {
        expect(() => finish(text)).toThrow();
    });

    it.each([{hours: 1}, {notes: 'Draft'}, {grade: 'A'}, {review: 'Other'}, {nextStatus: 'Queue'}, {platform: 'PC'}, {retro: true}])(
        'refuses additional inputs on Finish (%o)', extra => {
            expect(() => prepareFolderPlay(playing, root, 'session', {mode: 'finish', date: today, ...extra}, today)).toThrow();
        });
});

describe('only current, unambiguous Game history is eligible', () => {
    it('round-trips empty history and the current production layout without changing other bytes', () => {
        expect(inspect(fresh, 'start').playthrough).toBeUndefined();
        const planned = prepareFolderPlay(fresh, root, 'start', {mode: 'start', date: start}, today);
        expect(planned.after).toBe(playing);
        expect(inspect(playing)).toMatchObject({playthrough: 1, started: start});
        const {after} = session('1.5', 'Notes\n\nwith [[links]].');
        const {fm, body} = splitMediaFrontmatter(after);
        expect(fm).toEqual({...splitMediaFrontmatter(playing).fm,
            'Time Played': 1.5, 'Played On': [today], 'Last Session Date': today});
        expect(body).toBe(review + heading + table.replace('0 | 0', '9 | 1.5')
            + '\n\n#### Playthrough 1 · 2026-12-11 · Session · 1.5 h\n\nNotes\n\nwith [[links]].\n' + tail);
    });

    it.each(['tags: [Status/Loaned, personal]', 'tags: Status/Loaned'])('keeps %s through start, session and finish', tags => {
        const text = fresh.replace('Title:', tags + '\nTitle:');
        const started = prepareFolderPlay(text, root, 'start', {mode:'start', date:start}, today).after;
        const played = prepareFolderPlay(started, root, 'session', {mode:'session', date:today, hours:1}, today).after;
        const done = prepareFolderPlay(played, root, 'session', {mode:'finish', date:today}, today).after;
        for (const saved of [started, played, done]) expect(saved).toContain(tags);
    });

    it('accepts fresh game aliases and a missing or empty Playthroughs section', () => {
        for (const section of ['', heading]) {
            const before = fresh.replace('Type: game', 'type: video game').replace(heading + empty, section);
            expect(inspect(before, 'start').frontmatter.Type).toBe('video game');
            const {after} = prepareFolderPlay(before, root, 'start', {mode: 'start', date: start}, today);
            expect(inspect(after).playthrough).toBe(1);
            expect(after).toContain(review);
            expect(after).toContain('type: video game');
        }
    });

    it.each(['{reason: "Play with Sam"}', '[2]', 'true', '"Top"', '" "', '0', '-1', '"1e2"', '.inf', '9007199254740992'])(
        'refuses unsafe Queue Position %s at both Start admission and planning', position => {
            const before = fresh.replace('Title:', 'Queue Position: ' + position + '\nTitle:');
            expect(() => inspect(before, 'start')).toThrow(/Queue Position/u);
            expect(() => prepareFolderPlay(before, root, 'start', {mode: 'start', date: start}, today)).toThrow(/Queue Position/u);
        });

    it.each(['null', '""', '1', '3.75', '" 2.5 "'])('accepts empty and positive Queue Position %s for Start', position => {
        const before = fresh.replace('Title:', 'Queue Position: ' + position + '\nTitle:');
        expect(inspect(before, 'start').frontmatter.Status).toBe('Backlog');
        const {after} = prepareFolderPlay(before, root, 'start', {mode: 'start', date: start}, today);
        expect(inspect(after).frontmatter.Status).toBe('In Progress');
    });

    it('preserves an unrelated Queue Position when logging an active session', () => {
        const authored = 'Queue Position: {reason: "Play with Sam"}';
        const before = playing.replace('Title:', authored + '\nTitle:');
        expect(inspect(before).started).toBe(start);
        const {after} = prepareFolderPlay(before, root, 'session', {mode: 'session', date: start, hours: 1}, today);
        expect(after).toContain(authored);
    });

    it('keeps blank optional dates and ordinary Markdown usable across Start and backdated sessions', () => {
        const before = fresh.replace('Title:', 'Last Session Date: ""\nPlayed On: []\nTitle:')
            .replace('Private words.', '<https://example.org>\n\nPrivate words.');
        expect(inspect(before, 'start').frontmatter.Status).toBe('Backlog');
        const first = prepareFolderPlay(before, root, 'start', {mode: 'start', date: start}, today);
        const once = prepareFolderPlay(first.after, root, 'session', {mode: 'session', date: today, hours: 1}, today);
        const twice = prepareFolderPlay(once.after, root, 'session', {mode: 'session', date: start, hours: 1}, today);
        expect(inspect(twice.after).frontmatter).toMatchObject({'Time Played': 2, 'Last Session Date': start, 'Played On': [start, today]});
        expect(twice.after).toContain('<https://example.org>\n\nPrivate words.');
    });

    it.each([
        ['status-only inference', playing.replace(table, '')],
        ['empty table', playing.replace(table, empty)],
        ['unowned history in Review', playing.replace(review + heading, '## Review\n\n')],
        ['fenced example in Review', playing.replace(heading + table, '~~~md\n' + heading + table + '\n~~~')],
        ['a heading inside raw HTML', playing.replace(heading + table, '<pre>\n' + heading + table + '\n</pre>')],
        ['commented heading', playing.replace(heading + table, '%%\n' + heading + table + '\n%%')],
        ['second heading', playing + heading],
        ['second table', playing + table],
        ['second unmarked table', playing + table.replace(START, '').replace(END, '')],
        ['same heading but no owner', playing.replace(heading, '## Review\n\n')],
        ['no dates for recorded hours', playing.replace('Title:', 'Time Played: 1\nTitle:').replace('0 | 0 | —', '0 | 1 | —')],
        ['completed without any finished run', playing.replace('Title:', 'Date Completed: 2026-11-15\nTitle:')],
        ['extra end marker', playing + END],
        ['missing end', playing.replace(END, '')],
        ['stray marker', playing.replace(START, 'Example ' + START)],
        ['legacy callout', playing + '> [!warning|no-icon] Playthrough 1\n'],
        ['folded legacy callout', playing + ' > [!info]- Playthrough 2\n'],
        ['old eight-column table', playing.replace(table, START + '\n| Playthrough | Outcome | Started | Finished / abandoned | Grade | Hours | Elapsed days | Source |\n'
            + '| --- | --- | --- | --- | --- | --- | --- | --- |\n| 1 | In Progress | 2026-12-02 | — | — | 0 | 0 | Private |\n' + END)],
        ['duplicate active rows', playing.replace(activeRow, activeRow + '\n' + activeRow.replace('1', '2'))],
        ['closed row', playing.replace(activeRow, activeRow.replace('In Progress', 'Completed'))],
        ['active row with a finish', playing.replace(activeRow, activeRow.replace('—', today))],
        ['mismatched start date', playing.replace('Date Started: ' + start, 'Date Started: 2026-12-01')],
        ['divergent start aliases', playing.replace('Date Started:', 'Started: 2026-11-29\nDate Started:')],
        ['mismatched status mirror', playing.replace('Status:', 'status: Queue\nStatus:')],
        ['mismatched type mirror', playing.replace('Type:', 'type: book\nType:')],
        ['malformed count', playing.replace('Count: 1', 'Count: 9')],
        ['invalid total', playing.replace('Title:', 'Time Played: unknown\nTitle:')],
        ['invalid dates', playing.replace('Title:', 'Played On: [2026-02-30]\nTitle:')],
        ['unconfirmed preview', playing.replace('Title:', 'jack_preview_of: old\nTitle:')],
        ['only a book', playing.replace('Type: game', 'Type: book')],
    ])('rejects %s', (_case, text) => {
        expect(() => inspect(text)).toThrow();
    });

    it.each([
        'In Progress Ended: 2026-01-10', 'Date Completed: 2026-01-10', 'Date-Completed: 2026-01-10',
        'Started: 2026-01-10\nDate Started: null', 'In Progress Count: 2', 'In Progress Started: 2026-01-02',
        'Played On: [2026-11-20]\nLast Session Date: 2026-11-20', 'tags: [Status/Completed, custom]', 'Time Played: unknown',
    ])('refuses to start over prior history (%s)', field => {
        expect(() => inspect(fresh.replace('Title:', field + '\nTitle:'), 'start')).toThrow();
    });
    it.each(['Completed', 'Abandoned', 'In Progress', 'Unknown', ''])('refuses Start from %s', status => {
        expect(() => inspect(fresh.replace('Backlog', status), 'start')).toThrow();
    });
    it.each(['0', '-1', 'n/a', '', '0.001', '1e309', Number.NaN, Infinity, 1e21])('refuses unusable hours %s', value => {
        expect(() => session(value)).toThrow();
    });
    it.each(['2026-02-29', '2026-12-01', '2026-12-12'])('refuses an invalid session date %s', date => {
        expect(() => session(1, '', date)).toThrow();
    });
    it.each([START, END, '## Playthroughs', '    ## Review\nDuplicate review', '~~~markdown\nhidden', '<pre>\nhidden', '%%\nhidden',
        'My notes\n\n#### Playthrough 1 · 2026-12-11 · Session · 1 h', '#### Playthrough 1 · 2026-12-02 · Started',
        '### Level\n   ####\tplaythrough 2', '%% crossed <!-- span %% -->', '| # | Outcome | Started | Ended |', '> [!note] Playthrough 1'])(
        'refuses to turn notes into structural edits (%s)', notes => {
            expect(() => session(1, notes)).toThrow();
        });
});

it('keeps a personal platform outside the release list and refuses unrelated choices', () => {
    const link = '[[Gear/PC|Steam Deck]]';
    const before = fresh.replace('Status: Backlog', 'Status: Backlog\nPlatforms: [PC]\nPrimary Platform: "' + link + '"');
    const play = (platform: string) => prepareFolderPlay(before, root, 'start', {mode: 'start', date: today, platform}, today);
    expect(splitMediaFrontmatter(play(link).after).fm['Primary Platform']).toBe(link);
    expect(() => play('Unlisted')).toThrow('listed platform');
});
