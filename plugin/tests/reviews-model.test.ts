import {describe, expect, it} from 'vitest';
import {archivePick, bookFinished, byYear, filtered, previewText, documentReview, reviewText, reviewPreviewProse, type ReviewEntry, type ReviewFilter} from '../src/reviews-model';
import {reviewProse} from '../src/tv-writer';
const entry = (patch: Partial<ReviewEntry> = {}): ReviewEntry => ({path: 'a.md', kind: 'movie', medium: 'movie', title: 'A', grade: 'A', date: '2026-10-17', text: 'A fine moving story', small: null, label: '', ...patch});
const filter: ReviewFilter = {medium: '', grade: '', year: '', query: '', small: false};
describe('Reviews: only authored words', () => {
    it.each(['\n', '\r\n'])('shares raw and precleaned review inputs with Year using %j', newline => {
        const raw = ['```meta-bind', 'INPUT[text:Review]', '```', '<!-- hidden -->', '`INPUT[text:Rating]`', '***', '- [ ] Add Review', 'Rating:: A', 'Comments:: His words.', '![[Poster.jpg]]'].join(newline);
        const expected = 'His words.\n![[Poster.jpg]]';
        expect(reviewText(raw)).toBe(expected);
        expect(reviewText(reviewProse(raw))).toBe(expected);
    });
    it.each([
        ['***', ''], ['---\n___', ''], ['- [x] Add Review of [[Curb Your Enthusiasm]]', ''],
        ['- [ ] Add Review\n- [X] Add Review', ''],
        ['Rating:: **A-**\nfinishedDate:: 2023-08-01\nA fine read.', 'A fine read.'],
        ['Rating:: B\nComments:: An engrossing look', 'An engrossing look'], ['Near GOAT', 'Near GOAT'],
    ])('cleans %s', (input, output) => expect(reviewText(input)).toBe(output));
    it('keeps images in Markdown, hides them in the clamp, and displays links without markup', () => {
        const text = '![](https://image.tmdb.org/x.jpg)\nNear GOAT';
        expect(reviewText(text)).toBe(text); expect(previewText(text)).toBe('Near GOAT');
        expect(previewText('![[Poster.jpg]]\n**[[Movies/Heat|Heat]]** and [a link](https://example.com)')).toBe('Heat and a link');
        expect(previewText('![[only.jpg]]')).toBe('');
    });
    it('gets the book fallback before inline fields are removed', () => expect(bookFinished('Rating:: **A-**\nfinishedDate:: 2023-08-01\nA fine read.')).toBe('2023-08-01'));
    it('isolates Review, Season Review, and Series Review without consuming Notes', () => {
        for (const heading of ['Review', 'Season Review', 'Series Review']) expect(documentReview(`## ${heading}\nWords.\n### A thought\nMore.\n## Notes\nOther` )?.text).toBe('Words.\n### A thought\nMore.\n');
    });
});
describe('Reviews filtering and ordering', () => {
    it('combines every filter and requires every case-insensitive query word', () => {
        const wanted = entry({medium: 'book', grade: 'B', date: '2023-08-01', text: 'An engrossing fine read'});
        const all = [wanted, entry(), {...wanted, grade: 'A'}, {...wanted, date: '2022-01'}, {...wanted, medium: 'movie' as const}];
        expect(filtered(all, {...filter, medium: 'book', grade: 'B', year: '2023', query: 'READ engrossing'})).toEqual([wanted]);
        expect(filtered(all, {...filter, query: 'fine missing'})).toEqual([]);
    });
    it('excludes small entries by default and includes both with the toggle', () => {
        const all = [entry(), entry({small: 'quick-note'}), entry({small: 'episode'})];
        expect(filtered(all, filter)).toHaveLength(1); expect(filtered(all, {...filter, small: true})).toHaveLength(3);
    });
    it('sorts full and month-only dates descending, title breaks ties, undated last', () => {
        const groups = byYear([entry({title: 'Z', date: ''}), entry({title: 'B', date: '2025-12'}), entry({title: 'C'}), entry({title: 'A'}), entry({date: '2026-09'})]);
        expect(groups.map(group => group.year)).toEqual(['2026', '2025', 'No date']);
        expect(groups[0].entries.map(e => e.title)).toEqual(['A', 'C', 'A']);
    });
    it('picks only full reviews of at least 30 visible words', () => {
        expect(archivePick([entry()], () => 0)).toBeNull();
        const long = entry({text: 'word '.repeat(30)}), another = {...long, title: 'Other'};
        expect(archivePick([entry({text: 'word '.repeat(29)}), long, another, {...long, small: 'episode'}], () => 0)).toBe(long);
        expect(archivePick([long, another], () => .9)).toBe(another);
    });
});

describe('Timeline prose projection preserves Reviews inputs', () => {
    it.each([
        ['- [ ] Add Review of [[A Nightmare]]', 'C+', ''],
        ["D+\n\nIt's pretty tragic", 'D+', "It's pretty tragic"],
        ['A forceful and astonishing odyssey', 'A+', 'A forceful and astonishing odyssey'],
        ['**A−**\nA fine film', 'A-', 'A fine film'],
        ['- [x] Done\n[[Heat|A film]] and [words](https://example.com)', 'A', 'A film and words'],
    ])('projects %s without changing shared review cleaning', (raw, grade, expected) => {
        const cleaned = reviewText(raw);
        expect(reviewPreviewProse(cleaned, grade)).toBe(expected);
        if (raw.startsWith('D+')) expect(cleaned).toContain('D+');
    });
});
