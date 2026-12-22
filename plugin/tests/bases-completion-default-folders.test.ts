import {describe, expect, it} from 'vitest';
import {LibraryBasesRenderer} from '../src/bases-renderer';
import {LEGACY_MEDIA_FOLDERS, type MediaFolderSelection} from '../src/media-folders';

type Medium = 'book' | 'movie';
type Scenario = {selection?: MediaFolderSelection; root?:string; missing?:boolean; foreignRow?:boolean; wrongQuery?:boolean; wrongIndex?:boolean; wrongType?:boolean};

// Exercise the renderer’s complete timeline query/row eligibility decision, not a stand-alone path helper.
function calendar(medium:Medium, options:Scenario = {}) {
    const {selection, root=LEGACY_MEDIA_FOLDERS[medium]}=options;
    const name=medium==='movie'?'By date watched':'By date finished', page=medium==='movie'?'Movies':'Books';
    const file={path:root+'/Example.md',name:'Example.md',basename:'Example',extension:'md'},folder={path:root};
    const descriptor={name,type:'library-timeline'};
    const and=medium==='movie'?[`file.folder == "${root}"`]:[`file.inFolder("${root}")`,'note.Type == "book"'];
    and.push(options.wrongQuery?'Status == "Queue"':'Status == "Completed"');
    const query={views:[descriptor],toString:()=>JSON.stringify({views:[descriptor],filters:{and}})};
    const renderer=Object.assign(Object.create(LibraryBasesRenderer.prototype),{
        kind:'timeline', nativeController:{currentFile:{path:`Library/${page}/${page}.md`},viewName:name,getQueryViewNames:()=>[name],query},
        view:{config:{name,get:()=>undefined},allProperties:[],data:{data:[{file}],groupedData:[]},app:{
            vault:{configDir:'.obsidian',getFolderByPath:(p:string)=>!options.missing&&p===root?folder:null},
            metadataCache:{getFileCache:()=>({frontmatter:{Type:options.wrongType?'recipe':medium,Status:'Completed'}})}
        }},
        services:{bookFolders:()=>({revision:0,selection}),openCompletionMonth:()=>undefined,
            index:{scopedFolderPath:()=>options.wrongIndex?'Different':root,isScopedMember:(_:Medium,f:unknown)=>!options.foreignRow&&f===file}}
    }) as {movieYearEligibility():{completionMedium?:Medium;movieEventYears?:boolean}};
    return renderer.movieYearEligibility();
}

describe.each(['movie','book'] as const)('completion timeline on %s titles', medium=>{
    const root=LEGACY_MEDIA_FOLDERS[medium];
    it('uses an existing standard root with no saved folder selection',()=>{
        const result=calendar(medium);expect(result.completionMedium).toBe(medium);
        expect(result.movieEventYears).toBe(medium==='movie'?true:undefined);
    });
    it('accepts an explicitly selected standard root',()=>{
        expect(calendar(medium,{selection:{version:1,paths:{[medium]:root}}}).completionMedium).toBe(medium);
    });
    it('does not grant an unassigned or invalid folder, an unintended query, or a mismatched index row',()=>{
        for(const options of [{selection:{version:1,paths:{}}},{selection:{version:2,paths:{[medium]:root}}},
            {missing:true},{wrongQuery:true},{wrongIndex:true},{foreignRow:true},{wrongType:true}]) {
            expect(calendar(medium,options).completionMedium).toBeUndefined();
        }
    });
});
it('keeps custom Book queries supported without granting a custom Movie writer',()=>{
    for(const medium of ['book','movie'] as const) {
        const root='My titles';const result=calendar(medium,{root,selection:{version:1,paths:{[medium]:root}}});
        expect(result.completionMedium).toBe(medium==='book'?'book':undefined);
    }
});
