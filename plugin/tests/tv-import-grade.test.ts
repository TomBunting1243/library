import {statusMirrors} from '../src/status-change-core';
import {createRequire} from 'node:module';
import {expect,it,vi} from 'vitest';
import {bindDocumentDefaults} from '../src/document-defaults';
import {createTvScopedImportPort, type TvImportResult} from '../src/list-add-tv';
import {editMediaFrontmatter,splitMediaFrontmatter} from '../src/media-frontmatter';
import {createMockApp,TFolder} from './obsidian-mock';

const importer = createRequire(import.meta.url)('../vendor/add-media/tvAddShowByStatus.js') as {
    confirmScopedCompletion(tp:unknown, show:unknown):Promise<unknown>;
    importShowsToStatus(tp:unknown, target:string, shows:unknown[], options:unknown):Promise<TvImportResult>;
};
const mark = '<!-- library-grade:v1 -->';
it.each([['local','Completed',true],['tmdb','Completed',true],['local','Completed',false],['tmdb','Watching',true]] as const)
('existing %s Add to %s, write Markdown grade = %s',async(source,status,enabled)=>{
    const h = createMockApp(), root = 'Library/TV', parent = root + '/Tide (2025)';
    for(const path of [root,parent]) h.files.set(path,new TFolder(path));
    Object.assign(h.raw.vault,{configDir:'.obsidian',getFolderByPath:(path:string)=>h.files.get(path)??null});
    const before=['---','Type: tv','Title: Tide','Series: true','tmdb_id: 77','Status: Watching','Rating: B','---','## Review','','A [[ferry]] in fog.  ',''].join('\r\n');
    const file=h.addFile(parent + '/Tide (2025).md',before);
    const tp = {app:h.app,date:{now:()=> '2026-12-22'}, user:{
        statusMirrors,editMediaFrontmatter,mediaNoteCreationSchema:()=>({ensureTVSeries:async()=>{}}),tvSeasonFolderNotes:()=>({}),
        MovieGeneratorClasses:()=>({}),openTvFinish:async()=>({rating:'B',date:'2026-12-21'}),
        tvFinishPatch:()=>({'Date Completed':'2026-12-21'}),
        addProviders:()=>({tmdb:{request:vi.fn(async()=>({id:77,first_air_date:'2025-01-01',seasons:[]}))}}),
    }};
    bindDocumentDefaults(h.app,()=>undefined,()=>true,()=>enabled);
    const scopedImport=createTvScopedImportPort(h.app,()=>({selection:{version:1,paths:{tv:root}},revision:1}));
    const show={id:77,name:'Tide',year:'2025',source};
    const selected=status==='Completed' ? await importer.confirmScopedCompletion(tp,show) : show;
    const result=await importer.importShowsToStatus(tp,status,[selected],{scopedImport});
    expect(result.failures).toEqual([]);
    expect(result.files).toEqual([file]);
    expect(result.savedKind).toBe(status === 'Completed' ? 'log' : undefined);
    if (status === 'Completed') {
        const repeated = await importer.confirmScopedCompletion(tp, show);
        const retry = await importer.importShowsToStatus(tp, status, [repeated], {scopedImport});
        expect(retry.failures).toEqual([]);
        expect(retry.files).toEqual([file]);
        expect(retry.savedKind).toBeUndefined(); // A successful no-op still returns the file.
    }
    const {fm,body}=splitMediaFrontmatter(h.texts.get(file.path)!);
    expect(fm.Rating).toBe('B');expect(body).toContain('A [[ferry]] in fog.  ');
    expect(body.includes('**B** '+mark)).toBe(status==='Completed' && enabled);
    await result.undo();expect(h.texts.get(file.path)).toBe(before);
});
