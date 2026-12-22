import {afterEach,describe,expect,it,vi} from 'vitest';
import {MarkdownView,type TFile,type WorkspaceLeaf} from 'obsidian';
import {bindPlaylistHeader,unchangedPlaylistHeader} from '../src/playlist-header-lifetime';
import {AutoHeader} from '../src/auto-header';
import {createMockApp,installObsidianDom} from './obsidian-mock';
import {BlockHeights} from '../src/view-shim';
const pause=()=>new Promise(resolve=>setTimeout(resolve,25));
const live:AutoHeader[]=[];
afterEach(()=>{for(const h of live.splice(0))h.unload();document.body.replaceChildren();vi.unstubAllGlobals();});
function setup(read?:()=>Promise<string>,{heights,state=()=>({source:false})}:{heights?:BlockHeights;state?:()=>{source:boolean}}={}){
 installObsidianDom();
 const m=createMockApp(),file=m.addFile('Library/Movies/Example.md','---\nType: movie\n---\n') as unknown as TFile;
 const container=document.body.createDiv(),reading=container.createDiv({cls:'markdown-reading-view'}),sizer=reading.createDiv({cls:'markdown-preview-sizer'}),source=container.createDiv({cls:'markdown-source-view is-live-preview'}),cm=source.createDiv({cls:'cm-sizer'});sizer.createDiv({cls:'mod-header'});cm.createDiv({cls:'cm-contentContainer'});
 const view=Object.assign(new MarkdownView({} as WorkspaceLeaf),{containerEl:container,file,getMode:()=> 'preview',getState:state});Object.assign(m.app.workspace,{getLeavesOfType:()=>[{view}],onLayoutReady:()=>{}});
 if(read)m.raw.vault.cachedRead=read as never;
 vi.stubGlobal('createDiv',(options?:{cls?:string})=>{const e=document.createElement('div');if(options?.cls)e.className=options.cls;return e;});
 const mount=vi.fn(async(root:HTMLElement)=>{root.addClass('library-header');root.createEl('h1',{cls:'library-header-title',text:'Example'});});
 Object.assign(m.raw.metadataCache,{on:m.raw.vault.on,offref:m.raw.vault.offref});
 const header=new AutoHeader({app:m.app,eligible:()=>true,likely:()=>true,ready:()=>true,mount,heights});live.push(header);header.load();return {header,mount,source,sizer,cm,container,reading,view,file,emit:m.emit};
}
it('keeps only the unchanged playlist pane and releases the comparison when its mount retires',async()=>{
 const {header,mount,emit,file,sizer,cm}=setup();
 const check=vi.fn((target:TFile,data:string)=>target===file&&data==='unchanged');
 mount.mockImplementation(async (root:HTMLElement,...args:unknown[])=>{
  const body=root.createDiv({cls:'library-playlist-header'});
  if(sizer.contains(root))bindPlaylistHeader(body,args[1] as import('obsidian').Component,check);
 });
 await header.refresh();await pause();
 const reading=sizer.querySelector<HTMLElement>('.library-playlist-header')!,editor=cm.querySelector('.library-playlist-header')!;
 const oldRoot=reading.parentElement!;
 emit('changed',file,'unchanged');await pause();
 expect(reading.isConnected).toBe(true);
 expect(editor.isConnected).toBe(false);
 emit('changed',file,'different');await pause();
 expect(reading.isConnected).toBe(false);
 expect(unchangedPlaylistHeader(oldRoot,file,'unchanged')).toBe(false);
 expect(check).toHaveBeenCalledTimes(2);
});

describe('visible media controls across header redraws', () => {
 async function records() {
  vi.stubGlobal('activeDocument', document);
  const {header,mount,sizer,cm,file}=setup();
  let delay: Promise<void> | undefined;
  let url='https://example.org/movie/1';
  mount.mockImplementation(async (root: HTMLElement) => {
   root.addClass('library-header');
   root.createEl('h1',{cls:'library-header-title',text:'Example'});
   root.createDiv({cls:'library-header-links'}).createEl('a',{text:'Movie database',attr:{href:url}});
   root.createEl('button',{cls:'library-header-chip is-grade',text:'A'});
   await delay;
  });
  await header.refresh();await pause();
  const record=(area=sizer)=>area.querySelector<HTMLElement>('.library-header')!;
  expect(record(cm)).toBeTruthy();
  const redraw=()=>header.invalidate(path=>path===file.path);
  const slow=()=>{let done!:()=>void;delay=new Promise<void>(resolve=>{done=resolve;});redraw();return done;};
  return {record,cm,redraw,slow,changeLink:()=>{url='https://example.org/movie/2';}};
 }
 it.each(['button','a'])('keeps the focused %s local to the current pane',async selector=>{
  const {record,cm,redraw}=await records();
  const previous=record();
  previous.querySelector<HTMLElement>(selector)!.focus();
  redraw();await pause();
  expect(previous.isConnected).toBe(false);
  expect(record(cm).contains(document.activeElement)).toBe(false);
  expect(document.activeElement).toBe(record().querySelector(selector));
 });
 it('follows the control actually focused at swap time',async()=>{
  const {record,slow}=await records();
  record().querySelector('button')!.focus();
  const finish=slow();
  record().querySelector('a')!.focus();
  finish();await pause();
  expect(document.activeElement).toBe(record().querySelector('a'));
 });
 it('does not refocus a different provider destination under the same label',async()=>{
  const {record,redraw,changeLink}=await records();
  const link=record().querySelector('a')!;
  link.focus();changeLink();redraw();await pause();
  expect(record().querySelector('a')?.href).not.toBe(link.href);
  expect(document.activeElement).not.toBe(record().querySelector('a'));
 });
 it('does not take focus back from the editor after a slow redraw',async()=>{
  const {record,slow}=await records();
  record().querySelector('button')!.focus();
  const finish=slow(),editor=document.body.createEl('textarea');
  editor.focus();
  finish();await pause();
  expect(document.activeElement).toBe(editor);
 });
});
describe('automatic header refresh lifecycle',()=>{
 it('uses loaded source for first-paint typography and respects the existing custom-header opt-out without a read',()=>{
  const m=createMockApp(),file=m.addFile('Library/Books/Example.md','') as unknown as TFile,read=vi.spyOn(m.app.vault,'cachedRead');
  const header=new AutoHeader({app:m.app,ready:()=>true,eligible:()=>true,likely:()=>true,mount:async()=>{}});
  expect(header.classForLoadedSource(file,'## Highlights\n> Text\n')).toBe('library-has-header');
  expect(header.classForLoadedSource(file,'```library\nview media-header\n```\n')).toBe('');
  expect(read).not.toHaveBeenCalled();
 });
 it('does not mount the previous header when navigation into tracking wins an awaited read', async () => {
  let release!: (text: string) => void;
  const pending = new Promise<string>(resolve => {release = resolve;});
  const read = vi.fn(() => pending);
  const {header, mount, view, file, container} = setup(read);
  const refresh = header.refresh();
  view.file = {...file, path: 'Library/Articles/Private.md'} as TFile;
  release('');
  await refresh;
  await header.refresh();
  expect(read).toHaveBeenCalledExactlyOnceWith(file);
  expect(mount).not.toHaveBeenCalled();
  expect(container.querySelector('.library-auto-header, .library-has-header, .library-keeps-toolbar')).toBeNull();
 });
 it('does not feed its own source-class observer or rewrite unchanged classes while idle',async()=>{const {header,mount,source}=setup();await header.refresh();await pause();const refresh=vi.spyOn(header,'refresh'),calls=mount.mock.calls.length;source.classList.add('library-keeps-toolbar');await pause();await header.refresh();await pause();expect(refresh.mock.calls.length).toBe(1);expect(mount.mock.calls.length).toBe(calls);});
 it('still follows real Live Preview mode transitions and restores a silently removed host',async()=>{const {header,source,cm,sizer}=setup();await header.refresh();source.classList.remove('is-live-preview');await pause();expect(cm.querySelector('.library-auto-header')).toBeNull();source.classList.add('is-live-preview');await pause();expect(cm.querySelectorAll('.library-auto-header')).toHaveLength(1);sizer.querySelector('.library-auto-header')!.remove();await pause();expect(sizer.querySelectorAll('.library-auto-header')).toHaveLength(1);});
 it('coalesces overlapping async refreshes instead of dropping or duplicating hosts',async()=>{let release!:(s:string)=>void;const pending=new Promise<string>(resolve=>{release=resolve;});const {header,sizer,cm,mount}=setup(()=>pending);const first=header.refresh();await header.refresh();release('');await first;await pause();expect(sizer.querySelectorAll('.library-auto-header')).toHaveLength(1);expect(cm.querySelectorAll('.library-auto-header')).toHaveLength(1);expect(mount).toHaveBeenCalledTimes(2);});
 it('does not resurrect a header if unloaded during an awaited note read or queued refresh',async()=>{let release!:(s:string)=>void;const pending=new Promise<string>(resolve=>{release=resolve;});const {header,mount}=setup(()=>pending);const first=header.refresh();header.schedule();header.unload();release('');await first;await pause();expect(mount).not.toHaveBeenCalled();expect(document.querySelector('.library-auto-header')).toBeNull();await header.refresh();expect(mount).not.toHaveBeenCalled();});
 it('removes header hosts it does not own, from earlier instances, even on a note it skips, and on unload',async()=>{
  const {header,sizer,cm}=setup(async()=>'```library\nview media-header\n```\n');
  for(const parent of [sizer,cm]){const orphan=document.createElement('div');orphan.className='library-auto-header';orphan.dataset.skeleton='true';parent.prepend(orphan);}
  await header.refresh();
  expect(document.querySelectorAll('.library-auto-header').length).toBe(0);
  const stray=document.createElement('div');stray.className='library-auto-header';sizer.prepend(stray);header.unload();
  expect(document.querySelectorAll('.library-auto-header').length).toBe(0);
 });
});

describe('automatic header observer ownership',()=>{
 it('disconnects replaced targets without accumulating component cleanup closures and observes their replacements',async()=>{
  const native=MutationObserver,observers:{target?:Node;disconnect:ReturnType<typeof vi.fn>}[]=[];
  vi.stubGlobal('MutationObserver',class extends native{
   entry={target:undefined as Node|undefined,disconnect:vi.fn()};
   constructor(callback:MutationCallback){super(callback);observers.push(this.entry);}
   override observe(target:Node,options:MutationObserverInit){this.entry.target=target;super.observe(target,options);}
   override disconnect(){this.entry.disconnect();super.disconnect();}
  });
  const {header,container,reading}=setup(),register=vi.spyOn(header,'register');
  await header.refresh();await pause();
  for(let i=0;i<6;i++){
   const oldSizer=reading.querySelector('.markdown-preview-sizer')!,oldSource=container.querySelector('.markdown-source-view')!;
   const old=observers.filter(o=>o.target===oldSizer||o.target===oldSource||oldSizer.contains(o.target!)||oldSource.contains(o.target!));
   const sizer=document.createElement('div');sizer.className='markdown-preview-sizer';sizer.createDiv({cls:'mod-header'});oldSizer.replaceWith(sizer);
   const source=document.createElement('div');source.className='markdown-source-view is-live-preview';const cm=source.createDiv({cls:'cm-sizer'});cm.createDiv({cls:'cm-contentContainer'});oldSource.replaceWith(source);
   await header.refresh();await pause();
   expect(old.every(o=>o.disconnect.mock.calls.length>0)).toBe(true);
   expect(observers.filter(o=>!o.disconnect.mock.calls.length)).toHaveLength(4);
   source.classList.remove('is-live-preview');await pause();expect(cm.querySelector('.library-auto-header')).toBeNull();
   source.classList.add('is-live-preview');await pause();expect(cm.querySelectorAll('.library-auto-header')).toHaveLength(1);
  }
  expect(register).not.toHaveBeenCalled();header.unload();
  expect(observers.every(o=>o.disconnect.mock.calls.length>0)).toBe(true);
 });
 it('keeps the built header through virtualization, including a refresh while its home is detached',async()=>{
  const {header,sizer,mount}=setup();await header.refresh();await pause();
  const home=sizer.querySelector('.mod-header')!,host=home.querySelector('.library-auto-header'),calls=mount.mock.calls.length;
  home.remove();await pause();await header.refresh();await pause();
  const replacement=sizer.createDiv({cls:'mod-header'});await pause();
  expect(replacement.querySelector('.library-auto-header')).toBe(host);expect(mount).toHaveBeenCalledTimes(calls);
  replacement.querySelector('.library-auto-header')!.remove();await pause();expect(replacement.querySelector('.library-auto-header')).toBe(host);
 });
 it('reconnects a returning sizer before its virtualized mod-header returns',async()=>{
  const {header,sizer,reading}=setup();await header.refresh();await pause();
  sizer.querySelector('.mod-header')!.remove();await pause();sizer.remove();await header.refresh();await pause();
  reading.append(sizer);await header.refresh();await pause();
  expect(sizer.querySelector('.library-auto-header')).toBeNull();
  const replacement=sizer.createDiv({cls:'mod-header'});await pause();await pause();
  expect(replacement.querySelectorAll('.library-auto-header')).toHaveLength(1);
 });
});

describe('row 148: a note opening in Live Preview',()=>{
 const frames=()=>new Promise(resolve=>setTimeout(resolve,80));
 const load=(found:ReturnType<typeof setup>)=>{found.source.classList.remove('is-live-preview');Object.assign(found.view,{getMode:()=>'source'});found.header.beforeLoad(found.view,found.file);};
 const hostOf=(cm:HTMLElement)=>cm.querySelector<HTMLElement>(':scope > .library-auto-header');
 const known=(height:number)=>{const heights=new BlockHeights();heights.set('Library/Movies/Example.md::header',height);return heights;};
 it('holds the note\'s stored height from before the first frame, then swaps the header in and releases it',async()=>{
  const found=setup(undefined,{heights:known(386)}),{cm,source,header,mount}=found;load(found);
  const host=hostOf(cm)!;
  expect(host.nextElementSibling).toBe(cm.querySelector('.cm-contentContainer'));
  expect(host.style.getPropertyValue('--library-header-reserve')).toBe('386px');
  expect(host.classList.contains('library-header-reserving')).toBe(true);
  expect(cm.classList.contains('library-awaiting-header')).toBe(false);
  expect(source.classList.contains('library-has-header')).toBe(true);
  source.classList.add('is-live-preview');await header.refresh();await frames();
  expect(hostOf(cm)).toBe(host);
  expect(mount.mock.calls.filter(call=>cm.contains(call[0] as HTMLElement))).toHaveLength(1);
  expect(host.classList.contains('library-header-reserving')).toBe(false);
  expect(host.querySelector('.library-header-title')).not.toBeNull();
 });
 it('keeps the held host through a pass that comes before Live Preview\'s class, and upgrades it when the class arrives',async()=>{
  const found=setup(undefined,{heights:known(386)}),{cm,source,header}=found;load(found);
  const host=hostOf(cm)!;
  await header.refresh();
  expect(hostOf(cm)).toBe(host);
  expect(host.querySelector('.library-header-title')).toBeNull();
  source.classList.add('is-live-preview');await frames();await header.refresh();await frames();
  expect(hostOf(cm)).toBe(host);
  expect(host.querySelector('.library-header-title')).not.toBeNull();
 });
 it('keeps a note it hasn\'t seen unseen until the header has drawn, then remembers the height',async()=>{
  const heights=new BlockHeights(),found=setup(undefined,{heights}),{cm,source,header}=found;load(found);
  const box=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue({height:216} as DOMRect);
  expect(cm.classList.contains('library-awaiting-header')).toBe(true);
  expect(hostOf(cm)!.classList.contains('library-header-reserving')).toBe(false);
  source.classList.add('is-live-preview');await header.refresh();await frames();
  expect(cm.classList.contains('library-awaiting-header')).toBe(false);
  expect(heights.get('Library/Movies/Example.md::header')).toBe(216);
  box.mockRestore();
 });
 it('never leaves a page hidden when its header doesn\'t arrive',async()=>{
  const found=setup(undefined,{heights:new BlockHeights()}),{cm,source,header,mount}=found;
  mount.mockImplementation(()=>new Promise<void>(()=>{}));
  const timer=vi.spyOn(window,'setTimeout');load(found);
  const safety=timer.mock.calls.find(call=>call[1]===1500)![0] as ()=>void;
  source.classList.add('is-live-preview');await header.refresh();
  expect(cm.classList.contains('library-awaiting-header')).toBe(true);
  safety();
  expect(cm.classList.contains('library-awaiting-header')).toBe(false);
 });
 it('lets go of a note that turns out to carry its own header block',async()=>{
  const found=setup(async()=>'```library\nview media-header\n```\n',{heights:new BlockHeights()}),{cm,source,header}=found;load(found);
  source.classList.add('is-live-preview');await header.refresh();
  expect(hostOf(cm)).toBeNull();
  expect(cm.classList.contains('library-awaiting-header')).toBe(false);
  expect(source.classList.contains('library-has-header')).toBe(false);
 });
 it('lets go when the view moves on to another note before the pass',async()=>{
  const found=setup(undefined,{heights:new BlockHeights()}),{cm,source,header,view}=found;load(found);
  const other=Object.assign(Object.create(Object.getPrototypeOf(found.file)) as TFile,found.file,{path:'Library/Movies/Other.md'});
  source.classList.add('is-live-preview');view.file=other;await header.refresh();await frames();
  expect(hostOf(cm)!.querySelector('.library-header-title')).not.toBeNull();
  expect(cm.classList.contains('library-awaiting-header')).toBe(false);
 });
 it('holds nothing in Source mode, on a note with a known header block, or over the previous note\'s header',async()=>{
  const sourceMode=setup(undefined,{heights:known(386),state:()=>({source:true})});load(sourceMode);
  expect(hostOf(sourceMode.cm)).toBeNull();
  const block=setup(async()=>'```library\nview media-header\n```\n',{heights:known(386)});await block.header.refresh();load(block);
  expect(hostOf(block.cm)).toBeNull();
  const previous=setup(undefined,{heights:known(386)});await previous.header.refresh();await frames();
  const old=hostOf(previous.cm)!;Object.assign(previous.view,{getMode:()=>'source'});previous.header.beforeLoad(previous.view,previous.file);
  expect(previous.cm.querySelectorAll(':scope > .library-auto-header')).toHaveLength(1);expect(hostOf(previous.cm)).toBe(old);
 });
 it('leaves Reading view alone',()=>{
  const found=setup(undefined,{heights:known(386)}),{cm,source,reading,header,view,file}=found;
  header.beforeLoad(view,file);
  expect(hostOf(cm)).toBeNull();
  expect(source.classList.contains('library-has-header')).toBe(false);
  expect(reading.classList.contains('library-has-header')).toBe(false);
 });
 it('removes a held host on unload, with the page shown',()=>{
  const found=setup(undefined,{heights:new BlockHeights()}),{cm,header}=found;load(found);
  header.unload();
  expect(hostOf(cm)).toBeNull();
  expect(cm.classList.contains('library-awaiting-header')).toBe(false);
 });
});
