import {describe, expect, it} from 'vitest';
import {installObsidianDom, TFile} from './obsidian-mock';
import type {LibraryIndex, MediaRow} from '../src/lens-index';
import type {LibraryBaseEntry} from '../src/bases-model';
import {buildTimelineModel, renderTimeline} from '../src/bases-timeline';
import {bookTitleHistory} from '../src/book-title-history';
import {bookReadTable, rereadBook, splitMedia} from '../src/media-add-writer-core';
import {movieTitleHistory} from '../src/movie-title-history';
import {finishes, monthBars, runtimeMinutes, yearStats} from '../src/home-model';
import {finishGrade} from '../src/home-view';
import {logCandidates} from '../src/log-anything';
import {affectsNow} from '../src/now-view';

installObsidianDom();
const day = '2026-03-08', today = new Date(2026, 2, 8, 0, 15);
const file = new TFile('My shelf/Book.md');

describe('Activity across readers', () => {
    it.each([day, '2026-03-01', '2026-03'])('keeps both reads after a first finish on %s', first => {
        const before = '---\nType: book\nStatus: Completed\nDate Completed: ' + first + '\nRating: A\n---\n\n## Review\n\nKeep this.\n';
        const saved = rereadBook(before, {date: day, grade: 'B'}, day);
        const {fm, body} = splitMedia(saved);
        expect(body).toContain('Keep this.');
        const row = {frontmatter: fm, file, title: 'Book', year: ''} as unknown as MediaRow;
        const events = finishes({book: [row], game: [], movie: [], tv: []});
        expect(events.map(finishGrade)).toEqual(['', '']);
        expect(monthBars(events, today).at(-1)?.counts.book).toBe(2);
        expect(yearStats(events, today).find(stat => stat.medium === 'book')?.count).toBe(2);
        expect(bookTitleHistory(fm, body, bookReadTable)).toEqual([
            {date: day, label: 'Reread', detail: 'B'}, {date: first, label: 'Finished reading', detail: 'A'}
        ]);
        expect(bookTitleHistory(fm, body.replace(day, '2025-01-01'), bookReadTable).map(event => event.detail)).toEqual([undefined, undefined]);
        const entry = {medium: 'book', file, title: 'Book', properties: fm, grade: 'B'} as unknown as LibraryBaseEntry;
        const model = buildTimelineModel([entry], {dateProperties: {book: 'Date Completed'}});
        const host = document.createElement('div');
        const view = renderTimeline(host, model, {displayCover: () => '', virtualize: false});
        expect([...host.querySelectorAll('.library-timeline-meta')].map(node => node.textContent).sort()).toEqual(['', 'Reread']);
        view.destroy();
    });

    it('keeps recorded precision and checks the whole play stamp', () => {
        expect(movieTitleHistory({'Date Completed': '2026-03', TimesCompleted: '1'}, '')).toEqual([{date: '2026-03', label: 'Watched'}]);
        expect(movieTitleHistory({'Date Completed': day + 'T23:20:00-08:00', TimesCompleted: '1'}, '')).toEqual([{date: day, label: 'Watched'}]);
        expect(logCandidates({movie: [{file, frontmatter: {plex_last_watched: day + 'garbage'}} as unknown as MediaRow], tv: [], book: [], game: []}, null)).toEqual([]);
        expect(runtimeMinutes('1.5 h')).toBe(90);
    });

    it('refreshes a custom root and ignores its old default and unassigned media', () => {
        const index = {scopedFolderPath: (medium: string) => medium === 'book' ? 'My shelf' : null} as unknown as LibraryIndex;
        expect(affectsNow([file.path], index)).toBe(true);
        expect(affectsNow(['Library/Books/Book.md', 'Library/TV/Show.md'], index)).toBe(false);
    });
});
