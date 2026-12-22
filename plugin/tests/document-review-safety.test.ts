import {expect,it} from 'vitest';
import {appendReview,insertTopSection,leadPlotSummary,reviewBody,setReview} from '../src/review-order';
import {tvReviewBody} from '../src/tv-writer-core';
import {bookReadTable,rereadBook} from '../src/media-add-writer-core';
import {documentReview} from '../src/reviews-model';

const reviewStart = '<!-- folio-slot:review -->';
const reviewEnd = '<!-- /folio-slot:review -->';
const notesStart = '<!-- folio-slot:notes -->';
const notesEnd = '<!-- /folio-slot:notes -->';
const placeholder = '```library\nview document-block {"block":"review"}\n```';
const path = 'Example.md';
const header = '---\nType: movie\nReview Added: true\n---\n';

it.each(['\n','\r\n'])('keeps a legacy relocated Summary and everything after it with %j', nl => {
    const body = '## Review\nOld.\n\n> [!summary]\n> Plot.\n\nMy adjoining words.  \n## Details\nKeep.';
    const lines = (s: string) => s.replace(/\n/gu,nl);
    expect(leadPlotSummary(lines(body))).toBe('Plot.');
    expect(reviewBody(lines(body))).toBe('Old.');
    expect(setReview(lines(header + body),'New.',path)).toBe(lines(header + body.replace('Old.','New.')));
    expect(tvReviewBody(lines(body),'New.')).toBe(lines(body.replace('Old.','New.')));
});

it.each(['\n','\r\n'])('uses the empty or generated Review slot before an authored heading, with %j', nl => {
    const lines = (s: string) => s.replace(/\n/gu,nl);
    const lead = '> [!quick-note] Quick note\n> First.\n\n> [!summary]\n> Second.\n\n' + notesStart + '\n\n## Notes\n\nMine.  \n\n' + notesEnd + '\n\n';
    const tail = reviewEnd + '\n\n## Review\nQuoted source material.  \n';
    for (const payload of ['', '\n' + placeholder + '\n\n']) {
        const before = lines(lead + reviewStart + '\n' + payload + tail);
        const written = lines(lead + reviewStart + '\n\n## Review\n\nNew.\n\n' + tail);
        expect(reviewBody(before)).toBe('');
        expect(appendReview(before,'New.')).toBe(written);
        expect(tvReviewBody(before,'New.')).toBe(written);
        expect(setReview(lines(header) + before,'New.',path)).toBe(lines(header) + written);
        const changed = written.replace('New.','Second pass.');
        expect(setReview(lines(header) + written,'Second pass.',path)).toBe(lines(header) + changed);
        expect(tvReviewBody(written,'Second pass.')).toBe(changed);
        expect(reviewBody(changed)).toBe('Second pass.');
        const cleared = changed.replace(lines('Second pass.\n\n'), '');
        expect(setReview(lines(header) + changed,'',path)).toBe(lines(header) + cleared);
        expect(tvReviewBody(changed,'')).toBe(cleared);
        expect(appendReview(changed,'Third pass.')).toBe(changed.replace('Second pass.',lines('Second pass.\n\nThird pass.')));
    }
});

it('writes only the Notes payload and starts Quick note above all body content', () => {
    const body = '> [!summary]\n> Plot.\n\n' + notesStart + '\n' + notesEnd + '\n\n' + reviewStart + '\n\n## Review\n\nFirst.\n\n' + reviewEnd;
    expect(insertTopSection(body,'Notes','Mine.')).toBe(body.replace(notesEnd,'\n## Notes\n\nMine.\n\n' + notesEnd));
    expect(insertTopSection('Preface.\n\n' + body,'Quick note','Mine.')).toBe('> [!quick-note] Quick note\n> Mine.\n\nPreface.\n\n' + body);
});

it('rejects Notes payload text that hides its closing marker', () => {
    const body = notesStart + '\n' + notesEnd;
    expect(() => insertTopSection(body,'Notes','<!-- unfinished')).toThrow('Review section needs review');
    expect(() => insertTopSection(body,'Notes',reviewStart + '\n' + reviewEnd)).toThrow('Review section needs review');
});

it('keeps a reminder in another block when saving a Review', () => {
    const task = '- [ ] Add Review of [[Example]] 📅 2026-12-20';
    const notes = notesStart + '\n\n## Notes\n\n' + task + '\n\n' + notesEnd;
    const body = reviewStart + '\n' + reviewEnd + '\n\n' + notes;
    const after = setReview(header + body,'New.',path);
    expect(after).toBe(header + body.replace(reviewEnd,'\n## Review\n\nNew.\n\n' + reviewEnd));
});

it('does not let an unmarked Review own a later Notes slot', () => {
    const review = '## Review\n\nOld.\n\n';
    const notes = notesStart + '\n\nMy scratchpad.\n\n## Review\nAn example heading.\n\n' + notesEnd;
    expect(reviewBody(review + notes)).toBe('Old.');
    expect(setReview(header + review + notes,'New.',path)).toBe(header + review.replace('Old.','New.') + notes);
    expect(appendReview(notes,'First.')).toBe(review.replace('Old.','First.') + notes);
});

it.each([
    reviewStart + '\n',
    reviewEnd,
    reviewStart + '\n' + notesStart + '\n' + reviewEnd + '\n' + notesEnd,
    reviewStart + '\n' + reviewEnd + '\n' + reviewStart + '\n' + reviewEnd,
    '<!-- folio-slot:review-->' + '\n' + reviewEnd,
    reviewStart + '\n## Review\nOld.\n' + reviewEnd,
    reviewStart + '\n\nPersonal words.\n\n' + reviewEnd,
    reviewStart + '\n\n## Review\nFirst.\n\n## Review\nSecond.\n\n' + reviewEnd,
    reviewStart + '\n\n```md\n' + reviewEnd,
])('refuses a damaged or ambiguous slot %j', body => {
    expect(() => reviewBody(body)).toThrow('Review section needs review');
    expect(() => appendReview(body,'New.')).toThrow('Review section needs review');
    expect(() => setReview(header + body,'New.',path)).toThrow('Review section needs review');
    expect(() => tvReviewBody(body,'New.')).toThrow('Review section needs review');
});

it('ignores markers and Summary examples hidden in literal blocks', () => {
    const example = '```md\n' + reviewStart + '\n> [!summary]\n> Example.\n' + reviewEnd + '\n```\n\n';
    const hidden = '<!--\n> [!summary]\n> Also an example.\n-->\n\n';
    const before = example + hidden + '> [!summary]\n> Actual plot.\n\n## Notes\nMine.';
    expect(leadPlotSummary(before)).toBe('Actual plot.');
    expect(appendReview(before,'New.')).toBe(before.replace('## Notes','## Review\n\nNew.\n\n## Notes'));
});

it('retains literal examples outside Review when its prose is cleared', () => {
    const literal = '~~~md\n## Review\nExample.\n~~~';
    const review = '## Review\n\nOld.\n\n';
    const tail = '> [!summary]\n> Still here.\n\n' + literal + '\n\n## Notes\nMine.';
    const before = review + tail;
    expect(setReview(header + before,'',path)).toBe(header + '## Review\n\n' + tail);
    expect(reviewBody(before)).toBe('Old.');
    expect(documentReview(before)?.text.trim()).toBe('Old.');
    expect(documentReview(reviewStart + '\n')).toBeUndefined();
});

it('keeps Rereads parseable when adding a second history row and editing the slotted Review', () => {
    const bookFm = '---\nType: book\nStatus: Completed\nDate Completed: 2026-01-01\nReview Added: true\n---\n';
    const body = reviewStart + '\n\n## Review\n\nOld.\n\n' + reviewEnd + '\n\n## Notes\n\nKeep.  \n';
    const read = rereadBook(bookFm + body, {date: '2026-04-01', grade: 'A', note: 'Second reading.'}, '2026-12-20');
    const reread = rereadBook(read, {date: '2026-05-01', grade: 'A-', note: 'Third reading.'}, '2026-12-20');
    const last = setReview(reread, 'My update.', path);
    for (const text of [reread, last]) {
        expect(bookReadTable(text)?.rows.map(row => row.date)).toEqual(['2026-05-01', '2026-04-01', '2026-01-01']);
        expect(text.slice(text.indexOf(reviewEnd))).toBe(body.slice(body.indexOf(reviewEnd)));
    }
    expect(reviewBody(last)).toBe('My update.');
});
