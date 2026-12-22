import {expect, it} from 'vitest';
import type {Editor, Menu, TFile} from 'obsidian';
import {createMockApp, installObsidianDom, parseYaml, TFolder} from './obsidian-mock';
import {EditorSurfaces} from '../src/editor-surfaces';
import {editorMedia} from '../src/editor-media';
import {createPageCore} from '../src/page-core';
import {ModuleLoader} from '../src/module-loader';
import {ProductionEdits} from '../src/production-edits';
import {capturePlaylistEdit} from '../src/media-edit-scope';
import {QueueJournal} from '../src/queue-journal';
import type {MediaFolderRevision} from '../src/media-folders';
import {DEFAULT_SETTINGS} from '../src/settings';

function fixture(folder:string, yaml:string, selected=true){
    installObsidianDom();
    const h=createMockApp(), {app}=h;
    for(const path of [folder,'Collection/Shows','Library/TV'])h.files.set(path,new TFolder(path));
    const before='---\n'+yaml+'\nStatus: Index\n---\nBody\n';
    const files=['A','B'].map(name=>h.addFile(folder+'/'+name+'.md',before) as unknown as TFile);
    Object.assign(h.raw.vault,{configDir:'.obsidian',getFolderByPath:(key:string)=>h.files.get(key)??null,
        readBinary:(f:TFile)=>Promise.resolve(new TextEncoder().encode(h.texts.get(f.path)).buffer)});
    Object.assign(h.raw.metadataCache,{getFileCache:(file:TFile)=>({frontmatter:parseYaml(h.texts.get(file.path)!.split('---')[1])})});
    const read=():MediaFolderRevision=>({revision:1,selection:selected?{version:1,paths:{tv:'Collection/Shows'}}:undefined});
    ProductionEdits.beginSession(app,{scopedBooks:true,readMediaFolders:read});
    const modules=new ModuleLoader(app), host=new EditorSurfaces(app,modules,{} as never,async()=>true,()=>DEFAULT_SETTINGS);
    host.bookFolders=read;
    host.kindOf=createPageCore(app,modules,()=>true,()=>read().selection?.paths.tv).kindOf;
    const offered=()=>{
        let shown=false;
        host.filesMenu({addSeparator(){},addItem(){shown=true;}} as unknown as Menu,files);
        return shown;
    };
    const journal=new QueueJournal(app);
    const write=()=>journal.setStatuses(files.map(file=>({file,status:'Watching'})));
    return {...h,files,before,host,offered,journal,write};
}

it.each(['Series: true','tags: [TV/Series]','Code: S01E01','Show: Example\nSeason: 1'])('rejects an explicit project type despite %s',async signal=>{
    const h=fixture('Library/Research','Type: project\n'+signal);
    expect.soft(h.host.kindOf(h.files[0])).toBe('');
    expect.soft(editorMedia(h.app,h.files[0])).toBeNull();
    expect.soft(h.offered()).toBe(false);
    await expect(h.write()).rejects.toThrow();
    expect(h.writes).toHaveLength(0);
});

it.each([true,false])('requires a resolved TV root even for legacy signals, configured=%s',async selected=>{
    const h=fixture('Library/Research','Series: true',selected);
    expect(h.host.kindOf(h.files[0])).toBe('');
    expect.soft(h.offered()).toBe(false);
    await expect(h.write()).rejects.toThrow();
    expect(h.writes).toHaveLength(0);
});

it('does not grant a queue write on folder name alone',async()=>{
    const h=fixture('Library/TV','Title: Office',false);
    await expect(h.write()).rejects.toThrow();
    expect(h.writes).toHaveLength(0);
});

it('retains selected standard TV edits and exact Undo',async()=>{
    const h=fixture('Library/TV','Type: tv\nSeries: true',false);
    expect(h.offered()).toBe(true);
    const result=await h.write();
    for(const file of h.files)expect(h.texts.get(file.path)).toContain('Status: Watching');
    await h.journal.undo(result.id);
    for(const file of h.files)expect(h.texts.get(file.path)).toBe(h.before);
});

it('retains legacy TV display at the selected root while refusing the generic menu there',()=>{
    const h=fixture('Collection/Shows','Series: true');
    expect(h.host.kindOf(h.files[0])).toBe('tv-show');
    expect(h.offered()).toBe(false);
});

it('refuses a stale TV cache when fresh bytes identify a project',async()=>{
    const h=fixture('Library/TV','Type: tv\nSeries: true',false);
    const check=ProductionEdits.forwardGuard(h.app,h.files[0],'queue');
    expect(()=>check(h.before.replace('Type: tv','Type: project'))).toThrow();
    expect(h.writes).toHaveLength(0);
});

it('refuses a mixed selection including a project in the TV folder',async()=>{
    const h=fixture('Library/TV','Type: tv\nSeries: true',false);
    h.texts.set(h.files[1].path,h.before.replace('Type: tv','Type: project'));
    expect(h.offered()).toBe(false);
    await expect(h.write()).rejects.toThrow();
    expect(h.writes).toHaveLength(0);
});

it('does not offer a title status menu for seasons',()=>{
    const h=fixture('Library/TV','Show: Orbit\nSeason: 1',false);
    expect(h.offered()).toBe(false);
});

it.each(['Type: project\nSeries: true','Type: tv','Type: movie\njack_preview_of: "[[Other]]"','Type: article'])('rejects unowned cards and links for %s',async yaml=>{
    const h=fixture('Library/Research',yaml);
    const cursor={getCursor:()=>({line:0,ch:3}),getLine:()=> '[[A]]'} as unknown as Editor;
    expect(h.host.showCard(cursor,h.files[1])).toBe(false);
    for(const action of ['open','quick','status','log','rate','actions'])await h.host.dispatch({do:action,path:h.files[0].path});
    expect(h.opened).toHaveLength(0);
    expect(h.writes).toHaveLength(0);
});

it.each(['movie','book','game','tv'] as const)('binds a generated %s playlist to its directory and source',medium=>{
    const h=createMockApp(),root=new TFolder('Chosen'),directory=new TFolder('Chosen/Playlists');
    Object.assign(directory,{parent:root});
    for(const folder of [root,directory])h.files.set(folder.path,folder);
    Object.assign(h.raw.vault,{configDir:'.obsidian',getFolderByPath:(path:string)=>h.files.get(path)});
    const file=h.addFile(directory.path+'/One.md','') as unknown as TFile;
    const fields={Type:'Playlist','Media Type':medium,'Playlist Kind':'Explicit','Playlist Source Folder':'Chosen'};
    Object.assign(h.raw.metadataCache,{getFileCache:()=>({frontmatter:fields})});
    const read=():MediaFolderRevision=>({revision:1,selection:{version:1,paths:{[medium]:root.path}}});
    const allowed=capturePlaylistEdit(h.app,file,read);
    expect(allowed(fields)).toBe(true);
    expect(allowed({...fields,'Playlist Source Folder':'Other'})).toBe(false);
    expect(allowed({...fields,'Media Type':medium==='book'?'TV':'Book'})).toBe(false);
    h.files.set(directory.path,new TFolder(directory.path));
    expect(allowed()).toBe(false);
});
