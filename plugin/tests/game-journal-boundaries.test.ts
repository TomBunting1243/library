import {expect, it} from 'vitest';
import {applyLibraryGameEdit, historyLocation, journalDates, prepareGameMove} from '../src/game-library-edits';
import {parseGameRuns} from '../src/game-edits-core';
import {splitMediaFrontmatter} from '../src/media-frontmatter';

const today = '2026-10-05';
const game = '---\nType: game\nStatus: Backlog\n---\n## Playthroughs\n\n## Review\n\nKeep this.\n';
const started = applyLibraryGameEdit(game, {mode: 'start', date: '2026-10-01'}, today);
const played = applyLibraryGameEdit(started, {mode: 'session', date: '2026-10-04', hours: 1, notes: 'Older entry.'}, today);
const record = (notes: string) => applyLibraryGameEdit(played, {mode: 'session', date: '2026-10-02', hours: 1, notes}, today);
const caption = '#### Playthrough 7 · 2026-10-03 · Session · 1 h';

it.each(['## Thoughts\nMy notes', '# Thoughts', 'Thoughts\n---', '~~~md\nExample', '<!-- unfinished', caption])(
    'refuses notes that split, hide or impersonate journal entries (%s)', notes => {
        expect(() => record(notes)).toThrow(/notes/iu);
    });
it('checks notes when confirming a move too', () => {
    expect(() => prepareGameMove(played, today).confirm(
        {mode: 'abandon', date: today, nextStatus: 'Index', notes: '## Thoughts'},
        {Status: 'Index'})).toThrow(/notes/iu);
});
it('keeps older dates visible through blank lines, subheadings and fenced examples', () => {
    const notes = '### Thoughts\n\nFirst.\n\nSecond.\n\n~~~md\n## Thoughts\n' + caption + '\n~~~';
    const result = record(notes);
    const {body, fm} = splitMediaFrontmatter(result);
    const {old, section} = historyLocation(body);
    expect(body.slice(old!.end, section!.end)).toContain(notes);
    const active = parseGameRuns(body, fm, today)[0];
    expect(journalDates(body.slice(old!.end, section!.end), active)).toEqual({highest: 1, sessions: ['2026-10-02', '2026-10-04']});
    expect(prepareGameMove(result, today).finishFrom).toBe('2026-10-04');
    expect(body).toContain('Older entry.');
    expect(body).toContain('## Review\n\nKeep this.');
});

const legacyCallout = '> [!warning|no-icon] Playthrough 7';
it.each([legacyCallout, '~~~md\n' + legacyCallout + '\n~~~'])(
    'keeps old playthrough callouts out of Notes even inside a fence (%s)', notes => {
        expect(() => record(notes)).toThrow(/playthrough callout.*Notes/iu);
    });
it('keeps ordinary quotes and fenced examples usable on the next action', () => {
    const notes = '> [!warning|no-icon] Watch the timer\n\n~~~md\n> Playthrough 7\n~~~';
    const result = record(notes);
    expect(applyLibraryGameEdit(result, {mode: 'finish', date: today}, today)).toContain(notes);
});
