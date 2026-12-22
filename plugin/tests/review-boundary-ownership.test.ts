import {describe,expect,it} from 'vitest';
import {stockTemplate} from '../src/document-template';
import {arrangeExisting} from '../src/document-layout';
import {readQuickNote,writeQuickNote} from '../src/quick-note-text';
import {appendReview,reviewBody,setReview} from '../src/review-order';
import {tvReviewBody} from '../src/tv-writer-core';

const header = '---\nType: movie\nTitle: Arrival\nReview Added: true\n---\n';
const path = 'Arrival.md';
const template = stockTemplate('movie');

describe.each(['\n','\r\n'])('Review boundaries with %j', nl => {
    const lines = (s: string) => s.replace(/\n/gu,nl);
    it.each(['> [!summary|custom] Summary','  > [!Summary|color:blue]+ Plot','> [!quick-note|custom]- Private'])(
        'preserves %s and the whole suffix on replacement, append and clear', title => {
        const suffix = lines(title + '\n> Keep.\n\nAdjacent prose.  \n\n## Notes\nMine.\n');
        const body = lines('## Review\n\nOld.\n\n') + suffix;
        const before = lines(header) + body;
        expect(reviewBody(before)).toBe('Old.');
        expect(setReview(before,'New.',path)).toBe(before.replace('Old.','New.'));
        expect(setReview(before,'',path)).toBe(lines(header+'## Review\n\n') + suffix);
        expect(appendReview(before,'New.')).toBe(before.replace('Old.',lines('Old.\n\nNew.')));
        const tv = lines('## Review\nOld.\n\n') + suffix;
        expect(tvReviewBody(tv,'New.')).toBe(tv.replace('Old.','New.'));
        expect(tvReviewBody(tv,'')).toContain(suffix);
        expect(()=>arrangeExisting('movie',template,before)).toThrow();
    });
    it.each(['| Header |\n| --- |\n| Keep |','| Left\n| :---\n| Keep','Right |\n---: |\nKeep |','A | B\n--- | ---\nKeep | Me'])(
        'refuses to replace or clear an unscoped table %s', table => {
        const body = lines('## Review\n\nOld.\n\n'+table+'\n\n## Notes\nMine.');
        for (const value of ['New.','']) {
            expect(()=>setReview(lines(header)+body,value,path)).toThrow('Review section needs review');
            expect(()=>tvReviewBody(body,value)).toThrow('Review section needs review');
        }
    });
    it('leaves literal examples editable inside a review', () => {
        const text = lines('```md\n> [!summary|custom] Sample\n| Header |\n| --- |\n```');
        const before = lines(header+'## Review\n\n') + text + lines('\n\n## Notes\nMine.');
        expect(reviewBody(before)).toBe(text);
        expect(setReview(before,'New.',path)).toBe(before.replace(text,'New.'));
    });
});

it('recognizes a custom Summary as a boundary for a legacy Quick note heading', () => {
    const before = header+'## Quick note\n\nMy note.\n\n> [!summary|custom] Plot\n> Keep.\n\n## Review\nOld.';
    expect(readQuickNote(before).value).toBe('My note.');
    expect(writeQuickNote(before,'New.')).toContain('> [!summary|custom] Plot\n> Keep.\n\n## Review\nOld.');
});

it.each(['summary','quick-note'])('preserves %s metadata and refuses a visibility change it cannot own', name => {
    const callout = '> [!'+name+'|user-theme] Custom\n> My words.';
    const before = header+callout+'\n\n## Review\nOld.\n';
    const hidden = template.replace('{{ block:'+name+' }}','{{ block:'+name+' hidden }}');
    expect(hidden).not.toBe(template);
    expect(arrangeExisting('movie',template,before)).toContain(callout);
    expect(()=>arrangeExisting('movie',hidden,before)).toThrow();
});
