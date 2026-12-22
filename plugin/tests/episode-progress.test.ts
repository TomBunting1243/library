import {describe, expect, it} from 'vitest';
import {firstUnwatchedAired} from '../src/episode-progress';
import {episodeRow} from '../src/tv-page-widgets';
import {installObsidianDom} from './obsidian-mock';
import type {Episode} from '../src/tv-model';
const ep = (n: number, watched = false, aired = '2026-10-01') => ({n, watched, aired} as Episode);
installObsidianDom();
describe('episode progress', () => {
    it('chooses the lowest numbered unwatched aired episode without reordering input', () => {
        const episodes = [ep(3), ep(1, true), ep(2), ep(4, false, '2026-11-01')];
        expect(firstUnwatchedAired(episodes, '2026-10-30')).toBe(2);
        expect(episodes.map(e => e.n)).toEqual([3, 1, 2, 4]);
        expect(firstUnwatchedAired([ep(1), ep(2)], '2026-10-30')).toBeNull();
        expect(firstUnwatchedAired([ep(1, false, ''), ep(2, false, '2026-11-01')], '2026-10-30')).toBeNull();
    });
    it.each([
        [ep(1), null], [ep(1, true), null], [ep(2), 2], [ep(3), 2], [ep(4, false, '2026-11-01'), 2],
        [ep(5, false, ''), 2],
    ] as const)('shows plot and still on first paint independently of watch and air date: %#', (episode, next) => {
        const item = {...episode, summary: 'Unexpected visitor', still: 'app://local/visitor.jpg'};
        const row = episodeRow(createDiv(), {} as never, item, '2026-10-30', null, false, undefined, item.n === next);
        expect(row.querySelector('.library-ep-summary')?.textContent).toBe('Unexpected visitor');
        expect(row.querySelector('.library-ep-still img')?.getAttribute('src')).toBe(item.still);
        expect(row.hasClass('is-watched')).toBe(episode.watched);
        expect(row.hasClass('is-guarded')).toBe(false);
        expect(row.querySelector('.library-ep-reveal')).toBeNull();
    });
    it('does not replace a personal review or fabricate a plot when an image fails', () => {
        const root = createDiv();
        const item = {...ep(2), still: 'missing.jpg', summary: 'A plot', reviewText: 'My words'};
        const row = episodeRow(root, {} as never, item);
        row.querySelector('img')!.dispatchEvent(new Event('error'));
        expect(row.querySelector('.library-ep-still.is-empty')).not.toBeNull();
        expect(row.querySelector('.library-ep-summary.is-yours')?.textContent).toBe('My words');
        expect(row.textContent).not.toContain(item.summary);
        expect(row.querySelector('.library-ep-reveal')).toBeNull();
        const empty = episodeRow(root, {} as never, {...item, summary: '', reviewText: '', still: ''});
        expect(empty.querySelector('.library-ep-summary, .library-ep-reveal, img')).toBeNull();
    });
    it('never treats unknown or upcoming dates as aired even in an active season', () => {
        expect(firstUnwatchedAired([ep(1, true), ep(2, false, ''), ep(3, false, '2026-11-01')], '2026-10-30')).toBeNull();
        expect(firstUnwatchedAired([ep(1, true), ep(2, false, '2026-10-30')], '2026-10-30')).toBe(2);
    });
});
