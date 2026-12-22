import {expect, it} from 'vitest';
import type LibraryPlugin from '../src/main';
import {previewBatch} from '../src/document-batch';
import {arrangeExisting,compileDocument} from '../src/document-layout';
import {exampleNote} from '../src/document-actions';
import {stockTemplate, wrapWriting} from '../src/document-template';
import {appendMovieLogReview,deferMovieReview} from '../src/movie-folder-log-plan';
import {setReview} from '../src/review-order';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {createMockApp,TFile,TFolder} from './obsidian-mock';

const movie = stockTemplate('movie');
const front = '---\nType: movie\nTitle: Film\n---\n';
it('keeps a private task and inserts and retires only the outside task',()=>{
    const path='Films/Film.md';
    const task='- [ ] Add Review of [[Films/Film|Film]] 📅 2026-12-18';
    const writing='## Journal\n\n'+task;
    const draft=movie.replace('{{ block:review }}', wrapWriting(writing)+'\n\n{{ block:review }}');
    const before=compileDocument('movie',draft,front).content;
    expect(appendMovieLogReview(before,path,'New')).toContain(writing);
    const appended=compileDocument('movie',movie,front).content+'\n'+writing+'\n';
    expect(setReview(appended,'New',path)).toContain(writing);
    expect(appendMovieLogReview(appended,path,'New')).toContain(writing);
    const pending=deferMovieReview(before,path,'2026-12-20');
    expect(pending.indexOf('2026-12-20')).toBeGreaterThan(0);
    expect(pending.indexOf('2026-12-20')).toBeLessThan(pending.indexOf('<!-- folio-slot:'));
    for (const result of [appendMovieLogReview(pending,path,'New'),setReview(pending,'New',path)]) {
        expect(result).toContain(writing);
        expect(result).not.toContain('2026-12-20');
    }
});

it('refuses moving a section into a different heading parent',()=>{
    const before=front+'# Diary\n\n## Notes\n\nOne.\n\n# Catalog\n\n## Review\n\nTwo.\n';
    expect(()=>arrangeExisting('movie',movie,before)).toThrow();
    expect(arrangeExisting('movie',movie,before.replace('# Catalog\n\n',''))).toContain('# Diary\n\n## Review');
});

it.each(['movie-index','book-index','tv-index','game-index'] as const)('moves index controls in %s',kind=>{
    const body=stockTemplate(kind);
    const before=exampleNote(kind,body).content;
    const draft=body.replace(/^(\{\{ block:overview(?: off)? \}\})\n\n(\{\{ block:counts \}\})/u,'$2\n\n$1');
    const after=arrangeExisting(kind,draft,before);
    expect(after).toContain('"section":"counts"');
    expect(after.indexOf('"section":"counts"')).toBeLessThan(after.indexOf('"section":"overview"'));
    expect(arrangeExisting(kind,draft,after)).toBe(after);
});

it.each(['Library/TV','Personal','Library/Video Games'])('limits layout writes to identified titles in %s',async folder=>{
    const m=createMockApp(),v=m.raw.vault,dir=new TFolder(folder);
    m.files.set(folder,dir);
    const game=folder==='Library/Video Games', kind=game?'game':'tv-episode';
    const rows=game ? [['Journal','Status: Draft'],['Other','Status: Queue\nType: game\nSeries: true'],['Example','Type: game\nStatus: Queue']]
        : [['Diary','Episode: podcast'],['S01E01','Title: My journal'],['Show','Series: true\nType: tv\nCode: S01E01'],
            ['Different - S01E05','Type: tv-episode\nSeason: 1\nEpisode: 4'],
            ['Show - S01E02 - Last Crossing','Type: tv-episode\nShow: "[[Show]]"\nSeason: 1\nEpisode Number: 2']];
    const files=rows.map(([name,yaml])=>m.addFile(folder+'/'+name+'.md','---\n'+yaml+'\n---\n## Notes\n\nKeep.\n'));
    const before=[...m.texts];
    Object.assign(m.raw.metadataCache,{resolvedLinks:{}});
    const process=v.process;
    Object.assign(v,{process:async(file:TFile,edit:(before:string)=>string)=>{
        const text=await process(file,edit);
        file.stat.size=new TextEncoder().encode(text).length;
        file.stat.mtime++;
        return text;
    },configDir:'.obsidian',getFolderByPath:(p:string)=>m.files.get(p),
        readBinary:async(f:TFile)=>new TextEncoder().encode(m.texts.get(f.path)).buffer});
    Object.assign(v.adapter,{stat:async(p:string)=>({type:'file',...v.getFileByPath(p)?.stat})});
    const selection=folder==='Personal'?{version:1,paths:{tv:folder}}:undefined;
    const plugin={app:m.app,runtimeReady:true,disposed:false,readMediaFolderRevision:()=>({revision:0,selection})} as unknown as LibraryPlugin;
    // A stale cache may still describe every file as the valid title.
    Object.assign(m.raw.metadataCache,{getFileCache:()=>({frontmatter:splitMediaFrontmatter(m.texts.get(files.at(-1)!.path)!).fm})});
    const plan=await previewBatch(plugin,kind,files as never,stockTemplate(kind),()=>true);
    expect(plan.rows.map(r=>r.status)).toEqual([...rows.slice(1).map(()=>'skipped'),'ready']);
    const result=await plan.apply();
    expect(m.writes.map(w=>w.path)).toEqual([files.at(-1)!.path]);
    await result.undo!();
    expect([...m.texts]).toEqual(before);
});
