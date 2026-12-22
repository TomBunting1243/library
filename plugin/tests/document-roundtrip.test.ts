import {expect,it} from 'vitest';
import type LibraryPlugin from '../src/main';
import {previewBatch} from '../src/document-batch';
import {createMockApp,TFile,TFolder} from './obsidian-mock';
import {arrangeExisting,describeArrangement} from '../src/document-layout';
import {exampleNote} from '../src/document-actions';
import {wrapWriting} from '../src/document-template';
import {documentSlots,reviewBody,setReview} from '../src/review-order';

const opening = '{{ block:quick-note }}\n\n{{ block:summary }}';
const layout = (...rows:string[]) => [opening,...rows.map(id => id.startsWith('writing-') ? id : '{{ block:'+id+' }}')].join('\n\n');
const front = '---\nType: movie\nTitle: Day\nReview Added: true\n---\n';
const chart = '```library\nview media-chart\n```';

it.each(['media-chart'])('retains %s when editing a rearranged legacy Review',view => {
    const source = front+'## Review\n\nBefore.\n\n'+chart.replace('media-chart',view)+'\n\n## Notes\n\nMy notes.\n';
    const draft = layout('notes','review');
    const moved = arrangeExisting('movie',draft,source);
    expect(setReview(moved,'After.','Day.md')).toBe(moved.replace('Before.','After.'));
});

it('round-trips edited writing through omission, a changed template prompt and a Review edit',() => {
    const prompt = wrapWriting('## Questions\n\nOriginal prompt.');
    const draft = layout(prompt,'review','notes');
    const source = exampleNote('movie',draft).content.replace('Original prompt.','My answer.  \n[[A#B]]');
    const omitted = layout('notes','review');
    const moved = arrangeExisting('movie',omitted,source);
    expect(describeArrangement('movie',omitted,source,moved).preserved).toContain('Questions');
    const updated = setReview(moved,'New review.','Day.md');
    const restored = arrangeExisting('movie',draft.replace('Original prompt.','Changed prompt.'),updated);
    expect(restored).toBe(setReview(source,'New review.','Day.md'));
    expect(documentSlots(restored).map(s => s.name)).toEqual(documentSlots(source).map(s => s.name));
    expect(arrangeExisting('movie',draft,restored)).toBe(restored);
});

it('retains exact heading and chart bytes across repeated reversals around an omitted section',() => {
    const box = '  ## bOx oFfiCe ###  \n\n'+chart+'\n\n| Day | Total |\n| --- | --- |\n| 1 | $25 |';
    const gap = '## Journal\n\nCafé  \n[[Film#Notes]]';
    const notes = 'Notes\n-----\n\nNo trailing newline.';
    const note = (...sections:string[]) => '\uFEFF'+(front+sections.join('\n\n')).replaceAll('\n','\r\n');
    const source = note(box,gap,notes);
    const moved = arrangeExisting('movie',layout('notes','box-office'),source);
    expect(moved).toBe(note(notes,gap,box));
    expect(arrangeExisting('movie',layout('notes','box-office'),moved)).toBe(moved);
    expect(arrangeExisting('movie',layout('box-office','notes'),moved)).toBe(source);
});

it('skips a duplicate Summary and refuses Undo only for a same-size hand edit after re-preview',async () => {
    const m = createMockApp(), vault = m.raw.vault;
    const folder = 'Library/Movies';
    m.files.set(folder,new TFolder(folder));
    const source = front+'> [!summary]\n> West.\n\n## Notes\n\nMine.\n\n## Review\n\nFine.\n';
    const conflict = source+'\n> [!summary]\n> Extra.\n';
    const files = [source,source,conflict].map((text,i) => m.addFile(folder+'/'+i+'.md',text));
    Object.assign(m.raw.metadataCache,{resolvedLinks:{},getFileCache:() => ({frontmatter:{Type:'movie'}})});
    // The reorder and the subsequent hand edit preserve the ASCII byte count and timestamps.
    Object.assign(vault,{configDir:'.obsidian',getFolderByPath:(path:string) => m.files.get(path),
        readBinary:async (file:TFile) => new TextEncoder().encode(m.texts.get(file.path)).buffer});
    Object.assign(vault.adapter,{stat:async (path:string) => ({type:'file',...vault.getFileByPath(path)?.stat})});
    const plugin = {app:m.app,runtimeReady:true,disposed:false,readMediaFolderRevision:()=>({revision:0})} as unknown as LibraryPlugin;
    const preview = () => previewBatch(plugin,'movie',files as never,layout('review','notes'),()=>true);
    const plan = await preview();
    expect(plan.rows.map(r => r.status)).toEqual(['ready','ready','skipped']);
    expect(m.writes).toEqual([]);
    const result = await plan.apply();
    expect((await preview()).rows.map(r => r.status)).toEqual(['unchanged','unchanged','skipped']);
    const edited = plan.rows[0].after!.replace('West.','East.');
    m.texts.set(files[0].path,edited);
    expect((await result.undo!()).rows.map(r => r.status)).toEqual(['skipped','undone','skipped']);
    expect(files.map(file => m.texts.get(file.path))).toEqual([edited,source,conflict]);
    expect(m.writes.map(write => write.path)).toEqual([files[0].path,files[1].path,files[1].path]);
});

function adjacentReview(tail:string, slotted:boolean) {
    const section = '## Review\n\nBefore.\n\n'+tail+'\n\n';
    return front+(slotted ? '<!-- folio-slot:review -->\n\n'+section+'<!-- /folio-slot:review -->\n\n' : section)
        +'## Notes\n\nKeep these notes.\n';
}

it.each([
    ['```library','view tv-episode-review {"episodeNumber":1}','```'],
    ['   ````library','view media-chart','   ````'],
    ['  ~~~base','views:\n  - type: table','  ~~~'],
    [' ```dataview','TABLE file.name',' ```'],
    ['~~~dataviewjs','dv.list([])','~~~'],
])('protects %s and all following writing with or without Review slots', (open,query,close) => {
    const tail = [open,query,close,'','Unrelated writing.  ','[[A#B]]'].join('\n');
    for (const slotted of [false,true]) {
        const note = adjacentReview(tail,slotted);
        const moved = arrangeExisting('movie',layout('notes','review'),note);
        for (const content of [note,moved]) {
            expect(reviewBody(content)).toBe('Before.');
            expect(setReview(content,'After.','Day.md')).toBe(content.replace('Before.','After.'));
            expect(setReview(content,'','Day.md')).toBe(content.replace('\nBefore.\n',''));
        }
    }
});

it('ignores fake sections, slots and chart controls inside an outer literal example',() => {
    const example = ['````text','## Review','<!-- folio-slot:review -->',chart,'## Notes','````'].join('\n');
    const note = front+example+'\n\n## Review\n\nBefore.\n\n## Notes\n\nKept.\n';
    const moved = arrangeExisting('movie',layout('notes','box-office','review'),note);
    expect(moved).toBe(front+example+'\n\n## Notes\n\nKept.\n\n## Review\n\nBefore.\n');
    expect(setReview(moved,'After.','Day.md')).toBe(moved.replace('Before.','After.'));
});

it('refuses an unfinished active fence even with a shorter apparent close',() => {
    for (const slotted of [false,true]) {
        const note = adjacentReview('   ````library\nview media-chart\n```\nPrivate prose.',slotted);
        expect(() => arrangeExisting('movie',layout('notes','review'),note)).toThrow();
        expect(() => setReview(note,'After.','Day.md')).toThrow();
        expect(() => setReview(note,'','Day.md')).toThrow();
    }
});
