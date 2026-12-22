import {expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp} from './obsidian-mock';
import {bindDocumentDefaults} from '../src/document-defaults';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {currentEpisodeReview} from '../src/tv-season-review';
import type {TvLogCapture, TvLogNote, TvLogWriteCapture} from '../src/tv-log-scope';
import {writeTvLog, writeTvReview} from '../src/tv-log-write';

vi.mock('../src/undo-toast', async original => ({...await original<object>(),undoToast:vi.fn()}));
const mark = '<!-- library-grade:v1 -->';
function setup(hasEpisode: boolean, inline = '') {
    const h = createMockApp();
    bindDocumentDefaults(h.app,()=>undefined,()=>true);
    function note(path:string,before:string,kind:TvLogNote['kind']): TvLogNote {
        h.addFile(path,before);
        return {path,file:h.app.vault.getFileByPath(path)!,before,fm:splitMediaFrontmatter(before).fm,kind,checkLocation() {}};
    }
    const episode = note('Test/Episode.md','---\nCode: S01E01\nStatus: Watching\nrating: B\n---\n## Notes\n\nUser words.  \n','tv-episode');
    const season = note('Test/Season.md','---\nSeason: 1\nStatus: Watching\nRating: C\n---\n# Guide\n### Episode 1: First\n\n' + inline + '### Episode 2: Second\n','tv-season');
    const known = new Set([season,...(hasEpisode ? [episode] : [])]);
    const capture = {active:()=>true, checkCurrent(){},checkOriginal(n:TvLogNote){expect(known.has(n)).toBe(true);},
        owns:(n:TvLogNote)=>known.has(n), readOriginal:async(n:TvLogNote)=>h.texts.get(n.path)!,
        verify:async(images:ReadonlyMap<TvLogNote,string>=new Map())=>{
            for(const n of known) expect(h.texts.get(n.path)).toBe(images.get(n)??n.before);
        }};
    const review = {...capture,target:season,season,episodes:[{n:1,note:hasEpisode ? episode.file : undefined}],
        episodeNote:(file:TFile)=>file===episode.file && hasEpisode ? episode : undefined} as unknown as TvLogCapture;
    return {...h,capture:capture as TvLogWriteCapture,episode,season,review,bytes:(n:TvLogNote)=>h.texts.get(n.path)!};
}
it('retains exact distinct Season and Episode grades for a two-note save, Undo and stale Undo',async()=>{
    const f=setup(true);
    const save = () => writeTvLog(f.app, f.capture, [{note:f.episode,patch:{rating:'B+'}},{note:f.season,patch:{Rating:'A-','ep-1-rating':'D'}}],'Grade');
    const undo = await save();
    expect(splitMediaFrontmatter(f.bytes(f.season)).body).toContain('**A-** '+mark);
    expect(splitMediaFrontmatter(f.bytes(f.season)).body).not.toContain('**D**');
    expect(splitMediaFrontmatter(f.bytes(f.episode)).body).toContain('**B+** '+mark);
    await undo(); expect(f.bytes(f.season)).toBe(f.season.before);expect(f.bytes(f.episode)).toBe(f.episode.before);
    const undo2=await save();
    const newer=f.bytes(f.episode) + 'A later edit.\n', season=f.bytes(f.season);
    f.texts.set(f.episode.path,newer);
    await expect(undo2()).rejects.toThrow();
    expect(f.bytes(f.episode)).toBe(newer);expect(f.bytes(f.season)).toBe(season);
});
it.each([true,false])('review writes the Episode grade to its own note only: episode exists = %s',async hasEpisode=>{
    const prose='My review with [[Tide|the ferry]].', f=setup(hasEpisode,'#### Review\n'+prose+'\n\n');
    const undo=await writeTvReview(f.app,f.review,1,{date:'2026-02-12',grade:'A',review:prose},'Review');
    expect(f.bytes(f.season)).not.toContain(mark);
    expect(f.bytes(f.episode).includes('**A** '+mark)).toBe(hasEpisode);
    expect(currentEpisodeReview(f.bytes(f.season),1,hasEpisode?f.bytes(f.episode):'')).toBe(prose);
    await undo();expect(f.bytes(f.season)).toBe(f.season.before);expect(f.bytes(f.episode)).toBe(f.episode.before);
});
