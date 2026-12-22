import {describe, expect, it} from 'vitest';
import {appendReview, replaceTvReviewBody, reviewBody, setReview} from '../src/review-order';
import {reviewProse} from '../src/tv-writer-core';

const path = 'Example.md';
const table = '| Day | Score |\n| --- | --- |\n| Sat | A |';
describe.each(['\n', '\r\n'])('Review prose round trips with %j', nl => {
    const lines = (text: string) => text.replace(/\n/gu, nl);
    const prefix = lines('---\nType: movie\nReview Added: true\n---\n');
    const tail = lines('## Notes\n\nOther words.  \n');
    const body = lines('## Review\n \t\n\nOld.\n\n \t\n') + tail;

    it('rejects a draft table before creating a Review that cannot be edited again', () => {
        for (const before of [body, tail]) {
            expect(() => setReview(prefix + before, table, path)).toThrow(/table.*fence/iu);
            expect(() => appendReview(prefix + before, table)).toThrow(/table.*fence/iu);
            expect(() => replaceTvReviewBody(before, table, prefix + before)).toThrow(/table.*fence/iu);
        }
        const literal = '~~~md\n' + table + '\n~~~';
        const saved = setReview(prefix + body, literal, path);
        expect(reviewBody(saved)).toBe(lines(literal));
        expect(setReview(saved, 'Old.', path)).toBe(prefix + body);
    });

    it.each(['    first()\n    last()  ', '\tfirst()\n\tlast()', '    ## Notes\n    example'])(
        'keeps code indentation through insert, read, retry, replace and append (%j)', code => {
            const created = setReview(prefix + tail, code, path);
            expect(reviewBody(created)).toBe(lines(code));
            expect(reviewProse(reviewBody(created))).toBe(lines(code));
            expect(setReview(created, code, path)).toBe(created);
            expect(setReview(created, 'Revised.', path)).toBe(created.replace(lines(code), 'Revised.'));
            const appended = appendReview(prefix + body, code);
            expect(reviewBody(appended).endsWith(lines(code))).toBe(true);
            expect(appendReview(appended, code)).toBe(appended);
            expect(replaceTvReviewBody(body, code, prefix + body)).toBe(body.replace('Old.', lines(code)));
        });

    it('preserves authored gaps, generated commands, and end-of-file on TV replacement', () => {
        for (const before of [body, lines('## Review\nOld.'), lines('## Review\n\nOld.\n```library\nview details\n```\n')]) {
            expect(replaceTvReviewBody(before, 'New.', prefix + before)).toBe(before.replace('Old.', 'New.'));
        }
    });
});
