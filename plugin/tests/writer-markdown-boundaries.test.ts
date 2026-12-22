import {describe, expect, it} from 'vitest';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {readQuickNote, writeQuickNote} from '../src/quick-note-text';
import {appendReview, reviewBody, setReview} from '../src/review-order';

describe.each(['\n', '\r\n'])('writer Markdown boundaries with %j', nl => {
    const lines = (...rows: string[]) => rows.join(nl);
    const header = lines('---', 'Type: movie', 'Review Added: true', '---');
    const saveReview = (source: string) => setReview(source, 'New', 'X.md');

    it.each(['    ', '\t', '  \t'])('keeps headings after an indented comment example %j', indent => {
        const tail = lines('## Notes', 'KEEP', '', indent + '-->', '');
        const before = (title: string) => lines(header, '## ' + title, 'Old', '', indent + '<!--', '') + tail;
        for (const saved of [saveReview(before('Review')), writeQuickNote(before('Quick note'), 'New')]) {
            expect(saved.endsWith(tail)).toBe(true);
        }
    });

    it.each(['<em>Notes</em>', '<https://example.org>', '[Notes](https://example.org)'])('keeps Setext headings starting with %s', title => {
        const before = lines(header, '## Review', 'Old', '', title, '---', 'KEEP', '');
        expect(reviewBody(before)).toBe('Old');
        expect(saveReview(before)).toBe(before.replace('Old', 'New'));
    });

    it('preserves a Quick note example between single dollars', () => {
        const before = lines(header, '$', '## Quick note', 'KEEP', '$', '');
        const saved = writeQuickNote(before, 'New');
        expect(saved.endsWith(before.slice(header.length))).toBe(true);
        expect(readQuickNote(saved).value).toBe('New');
    });

    it('refuses to extend Quick note across a possible Notes heading inside dollars', () => {
        const before = lines(header, '## Quick note', 'Old', '', '$', '## Notes', 'KEEP', '$', '');
        expect(() => writeQuickNote(before, 'New')).toThrow('section breaks');
    });

    it.each([header, lines('---', 'Type: movie', '---')])('separates first Review from YAML ending at EOF %j', yaml => {
        for (const saved of [saveReview(yaml), appendReview(yaml, 'New')]) {
            expect(splitMediaFrontmatter(saved).fm.Type).toBe('movie');
            expect(saved).toContain(lines('---', '## Review', '', 'New'));
            expect(reviewBody(saved)).toBe('New');
        }
    });
});
