import {expect, it, vi} from 'vitest';
import {bindDocumentDefaults} from '../src/document-defaults';
import {checkupEdit} from '../src/checkup-view';
import {ProductionEdits} from '../src/production-edits';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {createMockApp} from './obsidian-mock';

const body = '## Review\n\nMy [[Review|notes]]  \n', mark = '<!-- library-grade:v1 -->';
function setup(kind: string, path: string, rating = 'Rating: B') {
    const h = createMockApp();
    const before = ['---','Type: ' + kind, 'Status: Completed',rating, '---',body].join('\n');
    h.addFile(path,before);
    const file = h.app.vault.getFileByPath(path)!;
    const bytes = () => h.texts.get(path)!;
    h.raw.metadataCache.getFileCache = () => ({frontmatter: splitMediaFrontmatter(bytes()).fm});
    bindDocumentDefaults(h.app, () => undefined, () => true);
    return {...h,file,before,bytes,edits:new ProductionEdits(h.app,vi.fn())};
}
it.each(['plain patch','with review','facts + grade','Checkup'])('projects only the patched Movie grade and returns exact Undo: %s',async route => {
    const f=setup('Movie','Library/Movies/The ferry.md');
    const undo = route === 'Checkup' ? await checkupEdit(f.app, f.edits, f.file,{Rating:'B+'},'Graded')
        : route === 'with review' ? await f.edits.editWithReview(f.file,{Rating:'B+'},'New review.','Finished')
        : await f.edits.edit(f.file,route === 'facts + grade' ? {Rating:'B+',Updated:'2026-12-22'} : {Rating:'B+'},'Graded');
    const after = splitMediaFrontmatter(f.bytes());
    expect(after.fm.Rating).toBe('B+');
    expect(after.body).toContain('## Grade\n\n**B+** ' + mark);
    expect(after.body).toContain('My [[Review|notes]]  ');
    if (route === 'with review') expect(after.body).toContain('New review.');
    await undo(); expect(f.bytes()).toBe(f.before);
});
it('repairs the displayed lowercase numeric rating, clears the grade, and restores each exact preimage',async()=>{
    const f=setup('Movie','Library/Movies/The ferry.md','rating: 8\nProvider Score: 9');
    const set = await checkupEdit(f.app,f.edits,f.file,{Rating:'B+'},'Save grade');
    const grade = f.bytes(), parsed = splitMediaFrontmatter(grade);
    expect(parsed.fm.rating).toBe('B+');expect(parsed.fm).not.toHaveProperty('Rating');
    expect(parsed.fm['Provider Score']).toBe(9);expect(parsed.body).toContain('**B+** '+mark);
    await set();expect(f.bytes()).toBe(f.before);
    await checkupEdit(f.app,f.edits,f.file,{Rating:'B+'},'Save grade');
    const clear=await checkupEdit(f.app,f.edits,f.file,{Rating:undefined},'Clear grade');
    const cleared=splitMediaFrontmatter(f.bytes());
    expect(cleared.fm).not.toHaveProperty('rating');expect(cleared.fm).not.toHaveProperty('Rating');
    expect(cleared.fm['Provider Score']).toBe(9);expect(cleared.body).toBe(body);
    await clear();expect(f.bytes()).toBe(grade);
});
it('refuses to remove the unshown numeric alias under a letter grade',async()=>{
    const f=setup('Movie','Library/Movies/The ferry.md','Rating: B\nrating: 9');
    await expect(checkupEdit(f.app,f.edits,f.file,{Rating:undefined},'Clear grade')).rejects.toThrow(/conflicting rating/iu);
    expect(f.bytes()).toBe(f.before);expect(f.writes).toHaveLength(0);
});
it.each([['Movie','Library/Movies/The ferry.md',{Favorite:true}],
    ['tv-season','Library/TV/Ferry (Season 1).md',{'ep-2-rating':'A'}],
    ['Playlist','Library/Playlists/My titles.md',{Rating:'A'}]] as const)('does not invent a title section for unrelated or non-title patches: %s',async(kind,path,patch) => {
    const f=setup(kind,path);
    await f.edits.edit(f.file,patch,'Edit');
    expect(splitMediaFrontmatter(f.bytes()).body).toBe(body);
});
