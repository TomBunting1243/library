import {describe,expect,it,vi} from 'vitest';
import {allFavourites,countOf,favouriteItems,mountSelectionBar,needsSheet,playlistItems,playlistMedium,statusItems,statusRows} from '../src/hub-batch';
import {HubSelection} from '../src/hub-selection';
import {ProductionEdits} from '../src/production-edits';
import * as toasts from '../src/undo-toast';
import * as ui from '../src/dashboard-ui';
import {createMockApp,installObsidianDom,TFolder} from './obsidian-mock';
import {QueueJournal} from '../src/queue-journal';
import type {EditorMedia} from '../src/editor-media';
type FM=Record<string,unknown>;
const vaultOf=(notes:Record<string,FM>)=>{
 const files=Object.keys(notes).map(path=>({path,basename:path.split('/').pop()!.replace(/\.md$/u,''),extension:'md'}));
 return {files,app:{vault:{getMarkdownFiles:()=>files,getFileByPath:(p:string)=>files.find(f=>f.path===p)??null},metadataCache:{getFileCache:(f:{path:string})=>({frontmatter:notes[f.path]}),getFirstLinkpathDest:()=>null}} as never};
};
const media=(files:Array<{path:string}>,notes:Record<string,FM>,medium:string,kind=medium):EditorMedia[]=>files.filter(f=>!f.path.includes('/Other')).map(file=>({file,medium,kind,fm:notes[file.path],title:file.path,year:'',status:String(notes[file.path].Status??'')})) as never;
describe('hub batch writes (feature 31)',()=>{
 it('fits the actual selection row to its pane and stops measuring when hidden or disposed',()=>{
  installObsidianDom();
  const mock=createMockApp(),host=document.body.createDiv();
  Object.assign(mock.app.workspace,{iterateAllLeaves:()=>{}});
  let width=346,fullRow=660,resize=()=>{};
  const observe=vi.fn(),disconnect=vi.fn();
  vi.stubGlobal('ResizeObserver',class{
   constructor(callback:()=>void){resize=callback;}
   observe=observe;
   disconnect=disconnect;
  });
  Object.defineProperty(host,'clientWidth',{get:()=>width});
  const selection=new HubSelection(host);
  const dispose=mountSelectionBar(selection,{app:mock.app,resumed:()=>{}});
  try{
   const bar=host.querySelector<HTMLElement>('.library-select-bar')!;
   const compact=()=>bar.classList.contains('is-compact');
   const controls=[...bar.querySelectorAll('button')];
   Object.defineProperty(bar,'offsetWidth',{get:()=>compact()?width-16:fullRow});
   expect(observe).not.toHaveBeenCalled();
   selection.begin();
   expect(compact()).toBe(true);
   expect(observe).toHaveBeenCalledWith(host);
   width=683;resize();expect(compact()).toBe(true);
   width=684;resize();expect(compact()).toBe(false);
   fullRow=720;resize();expect(compact()).toBe(true);
   width=1200;resize();expect(compact()).toBe(false);
   expect([...bar.querySelectorAll('button')]).toEqual(controls);
   expect(controls.map(el=>el.textContent)).toEqual(['Done','Set status','Add to queue','Add to playlist','Favourite','Copy']);
   selection.clear();
   expect(disconnect).toHaveBeenCalled();
   width=346;resize();expect(compact()).toBe(false);
   selection.begin();expect(compact()).toBe(true);
   disconnect.mockClear();
   dispose();
   expect(disconnect).toHaveBeenCalledOnce();
   width=1200;resize();expect(compact()).toBe(true);
  }finally{dispose();host.remove();vi.unstubAllGlobals();}
 });
 it.each(['movie','tv'])('Copy is last, keeps chosen order and never clears %s selection',async medium=>{
  installObsidianDom();const mock=createMockApp(),host=document.createElement('div');document.body.append(host);
  const hub=mock.addFile(medium==='tv'?'Library/TV/TV.md':'Library/Movies/Movies.md','hub');
  const a=mock.addFile('Library/Movies/A.md','a'),b=mock.addFile('Library/Movies/B.md','b');
  const leaf={view:{containerEl:host,file:hub}};
  Object.assign(mock.app.workspace,{iterateAllLeaves:(visit:(value:unknown)=>void)=>visit(leaf)});
  let graded=true;
  vi.spyOn(mock.app.metadataCache,'getFileCache').mockImplementation(file=>({frontmatter:{Type:medium,Series:medium==='tv',Title:file===a?'Heat':'Amélie',Year:file===a?1995:2001,...(graded&&file===a?{Rating:'B+'}:{})}}) as never);
  const writeText=vi.fn().mockResolvedValue(undefined), prior=Object.getOwnPropertyDescriptor(navigator,'clipboard');
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
  vi.spyOn(toasts,'showToast').mockReturnValue({} as never);
  let hide=()=>{};
  const menu=vi.spyOn(ui,'menuFrom').mockReturnValue({onHide:(callback:()=>void)=>{hide=callback;}} as never),edits=vi.spyOn(ProductionEdits.prototype,'editMany');
  const selection=new HubSelection(host);selection.begin();const dispose=mountSelectionBar(selection,{app:mock.app,resumed:()=>{}});
  try{
   const buttons=[...host.querySelectorAll<HTMLButtonElement>('.library-select-action')];
   expect(buttons).toHaveLength(5);expect(buttons.at(-1)?.textContent).toBe('Copy');expect(buttons.at(-1)?.disabled).toBe(true);
   selection.toggle(b.path);selection.toggle(a.path);
   expect(buttons.filter(button=>!button.hidden)).toHaveLength(medium==='tv'?4:5);
   buttons.at(-1)!.click();
   const entries=menu.mock.calls.at(-1)![1].filter((entry):entry is Exclude<ui.MenuEntry,'-'>=>entry!=='-');
   expect(entries.map(entry=>entry.label)).toEqual(['Copy as list','Copy with grades']);expect(entries[1].disabled).toBe(false);
   await entries[0].run();expect(writeText).toHaveBeenLastCalledWith('Amélie (2001)\nHeat (1995)');
   await entries[1].run();expect(writeText).toHaveBeenLastCalledWith('Amélie (2001)\nHeat (1995) · B+');
   expect(selection.paths).toEqual([b.path,a.path]);expect(edits).not.toHaveBeenCalled();
   graded=false;buttons.at(-1)!.click();expect((menu.mock.calls.at(-1)![1][1] as Exclude<ui.MenuEntry,'-'>).disabled).toBe(true);
   // The host may have dismissed its menu before our first listener sees the key.
   hide();await Promise.resolve();
   const escape=()=>buttons.at(-1)!.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
   escape();expect(selection.paths).toEqual([b.path,a.path]);
   await new Promise(resolve=>window.setTimeout(resolve,0));
   escape();expect(selection.active).toBe(false);
  }finally{dispose();host.remove();if(prior)Object.defineProperty(navigator,'clipboard',prior);else Reflect.deleteProperty(navigator,'clipboard');vi.restoreAllMocks();}
 });
 it.each(['menu','modal-container','prevented'])('keeps the selection when %s consumes Escape before window bubble',kind=>{
  installObsidianDom();
  const mock=createMockApp(),host=document.createElement('div'),overlay=document.createElement('div');
  document.body.append(host);
  Object.assign(mock.app.workspace,{iterateAllLeaves:()=>{}});
  const files=['Little Women','Clueless'].map(name=>mock.addFile('Library/Movies/'+name+'.md','movie'));
  vi.spyOn(mock.app.metadataCache,'getFileCache').mockReturnValue({frontmatter:{Type:'movie'}} as never);
  const selection=new HubSelection(host);
  const dispose=mountSelectionBar(selection,{app:mock.app,resumed:()=>{}});
  try{
   files.forEach(file=>selection.toggle(file.path));
   const bar=host.querySelector<HTMLElement>('.library-select-bar')!;
   const copy=bar.querySelectorAll('button.library-select-action')[4];
   if(kind!=='prevented'){overlay.className=kind;document.body.append(overlay);}
   copy.addEventListener('keydown',event=>{
    if(kind==='prevented')event.preventDefault();
    else overlay.remove();
   },{once:true});
   const escape=()=>copy.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
   escape();
   expect(selection.paths).toEqual(files.map(file=>file.path));
   expect(bar.hidden).toBe(false);
   expect(bar.querySelector('.library-select-count')?.textContent).toBe('2 selected');
   escape();
   expect(selection.active).toBe(false);
   expect(bar.hidden).toBe(true);
  }finally{dispose();overlay.remove();host.remove();vi.restoreAllMocks();}
 });
 it('titles joining a queue take the next places in the order chosen, after the queue’s end',()=>{
  const notes={'Library/Movies/A.md':{Status:'Backlog','Backlog Position':3},'Library/Movies/B.md':{Status:'Index'},'Library/Movies/Other.md':{Status:'Queue','Queue Position':7},'Library/Movies/Playlists/P.md':{Status:'Queue','Queue Position':99}};
  const {app,files}=vaultOf(notes),chosen=media(files.slice(0,2),notes,'movie');
  expect(statusItems(app,chosen,'Queue').map(i=>i.patch)).toEqual([{Status:'Queue','Backlog Position':undefined,'Queue Position':8},{Status:'Queue','Queue Position':9}]);
 });
 it('titles already in the queue keep their place and write nothing',()=>{
  const notes={'Library/Books/A.md':{Status:'Queue','Queue Position':2},'Library/Books/B.md':{Status:'Index'}};const {app,files}=vaultOf(notes);
  const items=statusItems(app,media(files,notes,'book'),'Queue');expect(items.length).toBe(1);expect(items[0].patch).toEqual({Status:'Queue','Queue Position':3});
 });
 it('leaving a queue drops the position; mirrors follow Status',()=>{
  const notes={'Library/Movies/A.md':{Status:'Queue',status:'Queue','Queue Position':2,tags:['Status/Queue','Film']}};const {app,files}=vaultOf(notes);
  expect(statusItems(app,media(files,notes,'movie'),'Index')[0].patch).toEqual({Status:'Index',status:'Index',tags:['Status/Index','Film'],'Queue Position':undefined});
 });
 it('shows take no queue position, as their header writes it',()=>{
  const notes={'Library/TV/A/A.md':{Status:'Index'}};const {app,files}=vaultOf(notes);
  expect(statusItems(app,media(files,notes,'tv','tv-show'),'Queue')[0].patch).toEqual({Status:'Queue'});
 });
 it('finishing needs its sheet: a date to log, a playthrough to record',()=>{
  const m=(medium:string,status:string,fm:FM={})=>({medium,status,fm}) as EditorMedia;
  expect(needsSheet(m('movie','Queue'),'Completed')).toBe(true);
  expect(needsSheet(m('movie','Queue',{'Date Completed':'2020-01-01'}),'Completed')).toBe(false);
  expect(needsSheet(m('book','Index'),'Completed')).toBe(true);
  expect(needsSheet(m('tv','Watching'),'Completed')).toBe(true);
  expect(needsSheet(m('game','Index',{'Date Completed':'2020-01-01'}),'Completed')).toBe(true);
  expect(needsSheet(m('game','Index'),'In Progress')).toBe(true);
  expect(needsSheet(m('game','In Progress'),'Queue')).toBe(true);
  expect(needsSheet(m('game','In Progress'),'In Progress')).toBe(false);
  expect(needsSheet(m('game','Completed'),'Queue')).toBe(false);
 });
 it('the menu marks those, and a batch never writes them',()=>{
  const notes={'Library/Movies/A.md':{Status:'Queue'},'Library/Movies/B.md':{Status:'Index','Date Completed':'2020-01-01'}};const {app,files}=vaultOf(notes),chosen=media(files,notes,'movie');
  expect(statusRows(chosen)).toEqual([{value:'Index',blocked:false},{value:'Backlog',blocked:false},{value:'Queue',blocked:false},{value:'Completed',blocked:true}]);
  expect(statusItems(app,chosen,'Completed').map(i=>(i.file as {path:string}).path)).toEqual(['Library/Movies/B.md']);
 });
 it('across media only the statuses they share',()=>{
  const m=(medium:string)=>({medium,status:'Queue',fm:{}}) as EditorMedia;
  expect(statusRows([m('book'),m('game')]).map(r=>r.value)).toEqual(['Queue','Backlog','Index','Completed']);
  expect(statusRows([])).toEqual([]);
 });
 it('Favourite turns all on, or all off when all are on',()=>{
  const m=(fav:boolean,path:string)=>({file:{path},fm:{Favorite:fav}}) as unknown as EditorMedia;
  expect(favouriteItems([m(true,'a'),m(false,'b')]).map(i=>[(i.file as {path:string}).path,i.patch])).toEqual([['b',{Favorite:true}]]);
  expect(allFavourites([m(true,'a')])).toBe(true);expect(allFavourites([])).toBe(false);
  expect(favouriteItems([m(true,'a'),m(true,'b')]).map(i=>i.patch)).toEqual([{Favorite:false},{Favorite:false}]);
 });
 it('Add to playlist uses disk memberships, skips existing titles and refuses changed sources and lists',async()=>{
  const m=createMockApp(), notes:Record<string,FM>={};
  const a=m.addFile('Library/Movies/A.md','---\nType: Movie\nPlaylists: ["[[Old|Alias]]"]\n---\nProse');
  const b=m.addFile('Library/Movies/B.md','---\nType: Movie\nPlaylists: ["[[New|Already there]]"]\n---\n');
  const playlist=m.addFile('Library/Movies/Playlists/New.md','---\nType: Folio Playlist\n---\n');
  Object.assign(m.raw.metadataCache,{getFileCache:()=>({frontmatter:{Type:'Folio Playlist'}})});
  notes[a.path]={};notes[b.path]={};
  const batch=()=>playlistItems(m.app,media([a,b],notes,'movie'),playlist as never);
  const {items,verify}=await batch();
  expect(items).toEqual([{file:a,expectedContent:m.texts.get(a.path),patch:{Playlists:['[[Old|Alias]]','[[Library/Movies/Playlists/New|New]]']}}]);
  const validate=await verify();
  m.texts.set(a.path,'---\nType: Movie\nPlaylists: New\n---\n');
  await expect(batch()).rejects.toThrow(/Playlists/u);
  await expect(new ProductionEdits(m.app,()=>{}).editMany(items,'Add',{preservePlaylists:true,validate})).rejects.toThrow(/changed/u);
  expect(m.texts.get(a.path)).toContain('Playlists: New');
  m.texts.set(playlist.path,'---\nType: Collection\n---\n');
  await expect(verify()).rejects.toThrow(/playlist changed/u);
  playlist.stat.mtime++;
  expect(validate).toThrow(/playlist changed/u);
 });
 it('counts in the medium’s own words',()=>{
  const m=(medium:string)=>({medium}) as EditorMedia;
  expect(countOf([m('movie'),m('movie')])).toBe('2 movies');expect(countOf([m('tv')])).toBe('1 show');expect(countOf([m('book'),m('game')])).toBe('2 titles');expect(countOf([m('game'),m('game')],1)).toBe('1 game');
 });
 it('a playlist picker needs one medium that has playlists',()=>{
  const m=(medium:string)=>({medium}) as EditorMedia;
  expect(playlistMedium([m('movie'),m('movie')])).toBe('movie');expect(playlistMedium([m('tv')])).toBeNull();expect(playlistMedium([m('book'),m('game')])).toBeNull();expect(playlistMedium([])).toBeNull();
 });
 it('disposes closed tabs once, releasing refs and keydown without retaining the disposer',()=>{
  installObsidianDom();const mock=createMockApp(),host=document.createElement('div');document.body.append(host);
  Object.assign(mock.app.workspace,{iterateAllLeaves:()=>{}});
  const selection=new HubSelection(host);selection.begin();const disposed=vi.fn(),remove=vi.spyOn(window,'removeEventListener');
  const dispose=mountSelectionBar(selection,{app:mock.app,resumed:()=>{},disposed});
  expect(mock.listeners.get('file-open')?.size).toBe(1);host.remove();mock.emit('layout-change');
  expect(selection.active).toBe(false);expect(host.querySelector('.library-select-bar')).toBeNull();
  expect(mock.listeners.get('file-open')?.size).toBe(0);expect(mock.listeners.get('layout-change')?.size).toBe(0);
  expect(remove.mock.calls.some(([type])=>type==='keydown')).toBe(true);expect(disposed).toHaveBeenCalledExactlyOnceWith(dispose);
  dispose();expect(disposed).toHaveBeenCalledTimes(1);
 });
 it('animates the bar on activation only, never when selection repaints',()=>{
  installObsidianDom();const mock=createMockApp(),host=document.createElement('div');document.body.append(host);
  Object.assign(mock.app.workspace,{iterateAllLeaves:()=>{}});
  const selection=new HubSelection(host);selection.begin();const dispose=mountSelectionBar(selection,{app:mock.app,resumed:()=>{}});
  try{const bar=host.querySelector('.library-select-bar')!;expect(bar.classList.contains('is-arriving')).toBe(true);
   bar.dispatchEvent(new Event('animationend'));selection.toggle('missing');expect(bar.classList.contains('is-arriving')).toBe(false);
   selection.clear();selection.begin();expect(bar.classList.contains('is-arriving')).toBe(true);
  }finally{dispose();host.remove();}
 });
 it('the rendered Favourite control writes the selected external Book and offers one exact Undo', async () => {
  installObsidianDom();
  const mock=createMockApp(), host=document.createElement('div'), path='Catalogue/Books';
  document.body.append(host);
  mock.files.set(path,new TFolder(path));
  const before='\uFEFF---\r\nType: Book\r\nFavorite: false\r\n---\r\nPersonal notes\r\n';
  const file=mock.addFile(path+'/Title.md',before), hub=mock.addFile('Library/Books/Books.md','hub');
  const leaf={view:{containerEl:host,file:hub}};
  Object.assign(mock.app.workspace,{iterateAllLeaves:(visit:(value:unknown)=>void)=>visit(leaf)});
  Object.assign(mock.raw.vault,{
   configDir:'.obsidian',
   getFolderByPath:(target:string)=>mock.files.get(target)??null,
   readBinary:async (current:typeof file)=>new TextEncoder().encode(await mock.raw.vault.adapter.read(current.path)).buffer,
  });
  const cache=vi.spyOn(mock.app.metadataCache,'getFileCache').mockReturnValue({frontmatter:{Type:'Book',Favorite:false}} as never);
  const fail=vi.fn(), progress=vi.spyOn(toasts,'showToast').mockReturnValue({host:{},fail,hide:vi.fn(),done:vi.fn()});
  const toast=vi.spyOn(toasts,'undoToast').mockReturnValue({} as never);
  const selection=new HubSelection(host);selection.toggle(file.path);
  const journal=new QueueJournal(mock.app);
  const dispose=mountSelectionBar(selection,{
   app:mock.app,journal,resumed:()=>{},bookFolders:()=>({selection:{version:1,paths:{book:path}},revision:0}),
  });
  try {
   const button=[...host.querySelectorAll<HTMLButtonElement>('.library-select-action')].find(item=>item.textContent==='Favourite');
   expect(button).toBeDefined();
   button!.click();
   await vi.waitFor(()=>expect(toast).toHaveBeenCalledOnce());
   expect(fail).not.toHaveBeenCalled();
   expect(mock.texts.get(file.path)).toBe(before.replace('false','true'));
   await toast.mock.calls[0][1]!();
   expect(mock.texts.get(file.path)).toBe(before);
  } finally {dispose();journal.dispose();host.remove();cache.mockRestore();progress.mockRestore();toast.mockRestore();}
 });
 it.each(['stay','navigate','return','close','new selection'])('a pending write failure respects ownership: %s',async scenario=>{
  installObsidianDom();const mock=createMockApp(),host=document.createElement('div');document.body.append(host);
  const hub=mock.addFile('Library/Movies/Movies.md','hub'),other=mock.addFile('Library/Movies/Other.md','other'),file=mock.addFile('Library/Movies/A.md','movie');
  const leaf={view:{containerEl:host,file:hub}};
  Object.assign(mock.app.workspace,{iterateAllLeaves:(visit:(value:unknown)=>void)=>visit(leaf)});
  vi.spyOn(mock.app.metadataCache,'getFileCache').mockReturnValue({frontmatter:{Type:'movie',Status:'Index'}} as never);
  let reject!:(error:Error)=>void;const pending=new Promise<()=>Promise<void>>((_resolve,fail)=>{reject=fail;});
  vi.spyOn(ProductionEdits.prototype,'editMany').mockReturnValue(pending);
  const fail=vi.fn();vi.spyOn(toasts,'showToast').mockReturnValue({host:{},fail,hide:vi.fn(),done:vi.fn()});
  const selection=new HubSelection(host);selection.toggle(file.path);
  const dispose=mountSelectionBar(selection,{app:mock.app,resumed:()=>{}});
  try{
   [...host.querySelectorAll('button')].find(button=>button.textContent==='Favourite')!.click();
   expect(selection.active).toBe(false);
   if(scenario==='navigate'||scenario==='return'){leaf.view.file=other;mock.emit('file-open',other);}
   if(scenario==='return'){leaf.view.file=hub;mock.emit('file-open',hub);}
   if(scenario==='close'){host.remove();mock.emit('layout-change');}
   if(scenario==='new selection')selection.toggle(other.path);
   reject(new Error('delayed write failure'));await vi.waitFor(()=>expect(fail).toHaveBeenCalledOnce());
   expect(selection.paths).toEqual(scenario==='stay'?[file.path]:scenario==='new selection'?[other.path]:[]);
   if(scenario==='close')expect(host.querySelector('.library-select-bar')).toBeNull();
  }finally{dispose();host.remove();vi.restoreAllMocks();}
 });
});

describe('Favourite ownership during scoped Book and Movie group saves', () => {
 it.each([
  'Movie pair cache miss after save', 'Movie pair empty cache object', 'Movie pair pending cache miss', 'Movie pair tracking alias', 'Movie pair changed role',
  'Movie pair changed revision', 'Movie pair replaced note', 'Movie pair stale selection', 'Movie pair changed bytes',
  'cache miss after X', 'cache miss before click', 'empty metadata', 'changed Type', 'tracking alias',
  'folder revision', 'new selection', 'other leaf', 'other hub', 'detached host', 'moved Y',
  'replaced Y', 'missing Movie metadata', 'tracking bytes at Y',
 ])('%s', async scenario => {
  installObsidianDom();
  const mock=createMockApp(), {app}=mock, host=document.body.appendChild(document.createElement('div'));
  const root='Library/Catalogue/Books', movies='Library/Movies';
  for(const path of [root,movies]) mock.files.set(path,new TFolder(path));
  const make=(title:string,movie=false)=>{
   const path=(movie?movies:root)+'/'+title+'.md', type=movie?'Movie':'Book';
   const before=['\uFEFF---','Type: '+type,'Title: '+title,'Status: '+(movie?'Backlog':'Reading'),
    'Favorite: false','Private: [one, two] # exact','---',title+' body.  ',''].join('\r\n');
   return {path,type,file:mock.addFile(path,before),before,after:before.replace('Favorite: false','Favorite: true')};
  };
  const pair=scenario.startsWith('Movie pair');
  const x=make('X',pair), y=make('Y',pair||scenario==='missing Movie metadata'), z=make('Z'), notes=pair?[x,y]:[x,y,z];
  const hub=mock.addFile(pair?'Friday Night.base':'Library/Books/Books.md','hub');
  let leaf={view:{containerEl:host,file:hub}}, revision=1, published=false, recovered=false, misses=0;
  Object.assign(app.workspace,{iterateAllLeaves:(visit:(value:unknown)=>void)=>visit(leaf)});
  const folders=()=>({selection:{version:1 as const,paths:{book:root,movie:movies}},revision});
  const selection=new HubSelection(host);
  const tracking=y.before.replace('Type: '+y.type,'Type: Article');
  const process=mock.raw.vault.process;
  Object.assign(mock.raw.vault,{
   configDir:'.obsidian',
   getFolderByPath:(path:string)=>mock.files.get(path)??null,
   readBinary:async (file:typeof x.file)=>new TextEncoder().encode(await mock.raw.vault.adapter.read(file.path)).buffer,
   process:async (file:typeof x.file,transform:(text:string)=>string)=>{
    const saved=await process(file,transform);
    // The first replacement really reached the vault. Change only the named witness before Y.
    if(file===x.file && !published && saved===x.after){
     published=true;
     switch(scenario){
      case 'Movie pair changed bytes': mock.texts.set(y.path,tracking); break;
      case 'Movie pair changed revision':
      case 'folder revision': revision++; break;
      case 'Movie pair stale selection':
      case 'new selection': selection.toggle(z.path); break;
      case 'other leaf': leaf={view:{...leaf.view}}; break;
      case 'other hub': leaf.view.file=z.file; break;
      case 'detached host': host.remove(); break;
      case 'moved Y': y.file.path=root+'/Moved.md'; break;
      case 'Movie pair replaced note':
      case 'replaced Y': mock.addFile(y.path,y.before); break;
      case 'tracking bytes at Y': mock.texts.set(y.path,tracking); break;
     }
    }
    return saved;
   },
  });
  let beforeClick=false;
  vi.spyOn(app.metadataCache,'getFileCache').mockImplementation(file=>{
   if(file.path===x.path && (beforeClick || published && !recovered)){
    if(scenario==='Movie pair tracking alias') return {frontmatter:{Type:'Movie',type:'Article'}} as never;
    if(scenario==='Movie pair changed role') return {frontmatter:{Type:'TV'}} as never;
    if(scenario==='empty metadata'||scenario==='Movie pair empty cache object') return {};
    if(scenario==='changed Type') return {frontmatter:{Type:'Movie'}} as never;
    if(scenario==='tracking alias') return {frontmatter:{Type:'Book',type:'Article'}} as never;
    misses++;
    return null;
   }
   if(scenario==='Movie pair cache miss after save' && file===y.file && !recovered && mock.texts.get(y.path)===y.after) return null;
   if(published && file.path===y.path && (scenario==='missing Movie metadata'||scenario==='Movie pair pending cache miss')) return null;
   const item=notes.find(entry=>entry.path===file.path);
   return item?{frontmatter:{Type:item.type,Favorite:mock.texts.get(item.path)===item.after}} as never:null;
  });
  ProductionEdits.beginSession(app,{scopedBooks:true,readMediaFolders:folders});
  const journal=new QueueJournal(app), group=vi.spyOn(journal,'setFavourites');
  const fail=vi.fn(), toast=vi.spyOn(toasts,'undoToast').mockReturnValue({} as never);
  vi.spyOn(toasts,'showToast').mockReturnValue({host:{},fail,hide:vi.fn(),done:vi.fn()});
  for(const item of notes) selection.toggle(item.path);
  const dispose=mountSelectionBar(selection,{app,journal,bookFolders:folders,resumed:()=>{}});
  try {
   const button=[...host.querySelectorAll<HTMLButtonElement>('.library-select-action')].find(el=>el.textContent==='Favourite')!;
   expect(button.isConnected && !button.disabled).toBe(true);
   beforeClick=scenario==='cache miss before click';
   button.click();
   const images=()=>notes.map(item=>mock.texts.get(item.path));
   const writes=()=>mock.writes.map(({path,content})=>[path,content]);
   if(beforeClick){
    expect(misses).toBeGreaterThan(0);
    expect(group).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
    expect(images()).toEqual(notes.map(item=>item.before));
    expect(toast).not.toHaveBeenCalled();
    return;
   }
   expect(group).toHaveBeenCalledOnce();
   expect(group.mock.calls[0][0].map(target=>target.expectedMedium)).toEqual(notes.map(item=>item.type.toLowerCase()));
   const result=group.mock.results[0].value;
   if(scenario==='cache miss after X'||scenario==='Movie pair cache miss after save'){
    await expect(result).resolves.toMatchObject({changed:notes.length});
    expect(misses).toBeGreaterThan(0);
    expect(fail).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledOnce();
    expect(images()).toEqual(notes.map(item=>item.after));
    expect(writes()).toEqual(notes.map(item=>[item.path,item.after]));
    recovered=true;
    await toast.mock.calls[0][1]!();
    expect(images()).toEqual(notes.map(item=>item.before));
    expect(writes()).toEqual([...notes.map(item=>[item.path,item.after]),...[...notes].reverse().map(item=>[item.path,item.before])]);
   }else{
    await expect(result).rejects.toThrow();
    expect(published).toBe(true);
    expect(fail).toHaveBeenCalledOnce();
    expect(toast).not.toHaveBeenCalled();
    expect(writes()).toEqual([[x.path,x.after],[x.path,x.before]]);
    expect(images()).toEqual(notes.map(item=>item===y&&(scenario==='tracking bytes at Y'||scenario==='Movie pair changed bytes')?tracking:item.before));
    if(scenario==='new selection'||scenario==='Movie pair stale selection') expect(selection.paths).toEqual([z.path]);
   }
  } finally {dispose();journal.dispose();ProductionEdits.dispose(app);host.remove();vi.restoreAllMocks();}
 });
});
