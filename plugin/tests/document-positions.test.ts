import {describe,expect,it} from 'vitest';
import {stockTemplate} from '../src/document-template';
import {arrangeExisting,compileDocument,describeArrangement} from '../src/document-layout';
import {placedDocumentBlocks} from '../src/document-blocks';
import {readQuickNote,writeQuickNote} from '../src/quick-note-text';
import {documentSlots,reviewBody,setReview} from '../src/review-order';
import {imageSection} from '../src/image-section';

const fence = (key:string) => '```library\nview document-block {"block":"'+key+'"}\n```';
const row = (id:string) => '{{ block:'+id+' }}';
const front = (type:string) => '---\nType: '+type+'\nTitle: Daylight\n---\n';
const quick = '> [!quick-note] Quick note\n> Sunday.';
const opener = [row('quick-note'),row('summary')].join('\n\n');
const sourceOf = (body:string, nl:string) => body.replace(/\n/gu,nl);

describe('empty and legacy document positions', () => {
    it.each(['movie','game'] as const)('keeps the first and second images at their selected %s position across a Review edit',kind => {
        const title = kind === 'movie' ? 'Stills' : 'Screenshots', id = title.toLowerCase();
        const draft = [opener,row('details'),row(id),row('review'),...kind === 'game' ? [row('playthroughs')] : []].join('\n\n');
        for (const nl of ['\n','\r\n']) {
            const raw = sourceOf(front(kind) + quick + '\n\n## Review\n\nA film I remember.\n',nl);
            const fresh = compileDocument(kind,draft,raw).content;
            const plain = compileDocument(kind,draft,raw,undefined,true).content;
            expect(plain).not.toContain('folio-slot:');
            expect(plain).not.toContain('```library');
            for (const note of [fresh,arrangeExisting(kind,draft,raw)]) {
                expect(note.indexOf('"block":"details"')).toBeLessThan(note.indexOf('folio-slot:'+id));
                const first = imageSection(note,title,nl)('![[One.jpg]]');
                const second = imageSection(first,title,nl)('![[Two.jpg]]');
                const changed = setReview(second,'Still here.','Daylight.md');
                expect(reviewBody(changed)).toBe('Still here.');
                expect(changed.indexOf('![[Two.jpg]]')).toBeLessThan(changed.indexOf('## Review'));
                const area = documentSlots(changed).find(s => s.name === id)!;
                expect(changed.slice(area.from,area.to)).toContain('## '+title);
                expect(changed.slice(area.from,area.to)).toContain('![[One.jpg]]');
                expect(changed.slice(area.from,area.to)).toContain('![[Two.jpg]]');
                expect(changed.replaceAll(nl,'')).not.toContain('\n');
                expect(arrangeExisting(kind,draft,changed)).toBe(changed);
            }
            const original = raw + sourceOf('\n## '+title+'\n\n![[First.jpg]]\n',nl);
            const arranged = arrangeExisting(kind,draft,original);
            expect(arranged).not.toContain('folio-slot:'+id);
            expect(arranged.split('![[First.jpg]]')).toHaveLength(2);
            expect(arranged.indexOf('![[First.jpg]]')).toBeLessThan(arranged.indexOf('## Review'));
        }
    });
    it.each(['tv-show','tv-season','tv-episode'] as const)('pins the fallback overview of %s before all movable rows',kind => {
        const draft = stockTemplate(kind), hide = draft.replace(row('summary'),row('summary hidden'));
        for (const nl of ['\n','\r\n']) {
            const base = sourceOf(front(kind) + quick + '\n\n## Notes\n\nMy own note.\n',nl);
            const expected = sourceOf(quick + '\n\n' + fence('summary'),nl);
            for (const source of [base,base+nl+sourceOf(fence('summary'),nl)+nl]) {
                const shown = arrangeExisting(kind,draft,source);
                expect(shown).toContain(expected);
                expect(shown.split('"block":"summary"')).toHaveLength(2);
                expect(shown).toContain('My own note.');
                expect(shown.replaceAll(nl,'')).not.toContain('\n');
                expect(arrangeExisting(kind,draft,shown)).toBe(shown);
                const hidden = arrangeExisting(kind,hide,shown);
                expect(hidden).toContain('[!summary|folio-hidden-auto]');
                expect(arrangeExisting(kind,draft,hidden)).toBe(shown);
                expect(describeArrangement(kind,draft,source,shown).changes.join(' ')).toContain(kind === 'tv-season' ? 'Season overview' : 'Summary');
            }
            const callout = sourceOf(front(kind)+quick+'\n\n> [!summary]\n> Text from the show.\n',nl);
            expect(arrangeExisting(kind,draft,callout)).not.toContain('"block":"summary"');
            for (const label of ['Summary','Season overview','Overview','Synopsis']) {
                const original = sourceOf(front(kind)+quick+'\n\n## '+label+'\n\nMy own plot.\n',nl);
                expect(arrangeExisting(kind,draft,original)).not.toContain('"block":"summary"');
                expect(() => arrangeExisting(kind,hide,original)).toThrow(/heading/iu);
            }
        }
    });
    it('hides the first Quick note without superseding the property or a later hand edit',() => {
        const file = '\uFEFF---\r\nType: movie\r\nQuick Note: My words\r\n---';
        const hide = opener.replace(row('quick-note'),row('quick-note hidden'));
        const hidden = arrangeExisting('movie',hide,file);
        expect(hidden.replaceAll('\r\n','')).not.toContain('\n');
        expect(readQuickNote(hidden).value).toBe('My words');
        expect(readQuickNote(arrangeExisting('movie',opener,hidden)).value).toBe('My words');
        const competing = hidden.replace('] Quick note','] Quick note\r\n> Also mine');
        expect(() => arrangeExisting('movie',opener,competing)).toThrow(/review/iu);
        const edited = writeQuickNote(hidden,'New words');
        expect(readQuickNote(edited).value).toBe('New words');
        expect(edited).toContain('|folio-hidden');
        expect(arrangeExisting('movie',opener,edited)).not.toContain('folio-hidden');
    });
    it('moves a standalone legacy shelf only once and keeps it out of Review writes',() => {
        const stacks = '```library\nview media-stacks\n```';
        const body = front('movie') + '## Review\n\nLove it.\n\n' + stacks + '\n';
        const draft = [opener,row('connections'),row('review')].join('\n\n');
        expect(reviewBody(body)).toBe('Love it.');
        expect(setReview(body,'More words.','Daylight.md')).toContain(stacks);
        const moved = arrangeExisting('movie',draft,body);
        expect(moved).toBe(front('movie')+stacks+'\n\n## Review\n\nLove it.\n');
        expect([...placedDocumentBlocks(moved,'movie').keys()]).toEqual(['connections']);
        expect(arrangeExisting('movie',draft,moved)).toBe(moved);
        expect(() => arrangeExisting('movie',draft,body+'\n'+stacks+'\n')).toThrow();
        expect(() => arrangeExisting('movie',draft,body+'\n'+fence('connections')+'\n')).toThrow();
    });
});
