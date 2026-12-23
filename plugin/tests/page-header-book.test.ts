import {bindWishlist} from '../src/wishlist';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {Component} from 'obsidian';
import {mountPageHeader,type HeaderDeps} from '../src/page-header';
import {createMockApp,installObsidianDom} from './obsidian-mock';
const menus=vi.hoisted(()=>[] as Array<{items:Array<{title:string;click?:()=>unknown}>}>);
vi.mock('obsidian',async importOriginal=>{
 const actual=await importOriginal<Record<string,unknown>>();
 class Item {title='';click?:()=>unknown;setTitle(v:string){this.title=v;return this;}setIcon(){return this;}setWarning(){return this;}setDisabled(){return this;}setChecked(){return this;}onClick(v:()=>unknown){this.click=v;return this;}}
 class Menu {items:Item[]=[];constructor(){menus.push(this);}addItem(fn:(i:Item)=>unknown){const i=new Item();fn(i);this.items.push(i);return this;}addSeparator(){return this;}showAtPosition(){return this;}}
 return {...actual,Menu};
});
afterEach(()=>{document.body.replaceChildren();menus.length=0;vi.unstubAllGlobals();});
describe('Read again header',()=>{
 it.each([['Completed',true,'Read again…','reread'],['Completed',false,'Edit finish…','finish'],['Reading',true,'Update progress…','progress'],['Completed',null,'Log finished…','finish']] as const)('%s with reread support %s: %s',async(status,reread,label,mode)=>{
  installObsidianDom();Object.defineProperty(HTMLElement.prototype,'appendText',{configurable:true,value:function(this:HTMLElement,text:string){this.append(text);}});
  vi.stubGlobal('createSvg',()=>{const svg=document.createElement('svg');Object.assign(svg,{createSvg:()=>document.createElement('path')});return svg;});
  const mock=createMockApp(),file=mock.addFile('Library/Books/Book.md','---\nType: book\n---\n## Review\n');Object.assign(mock.app.workspace,{getLeavesOfType:()=>[]});
  const noteControls=vi.fn(async()=>undefined),pages={kindOf:()=> 'book',isPreview:()=>reread===null,fmOf:()=>({Type:'book',Status:status,Title:'Book',Author:[],Pages:400,'Current Page':399}),sourceOf:()=>file,year:()=>'',names:()=>[],coverCandidates:()=>[],formatDate:()=>''};
  const deps={app:mock.app,...(status==='Reading'?{bindAppearance:()=>()=>{}}:{}),pages:async()=>pages,images:{display:()=>null},actions:{...(reread===null?{}:{supports:(name:string)=>name==='note:reread'?reread:['note:finish','note:progress'].includes(name)}),plexOnline:()=>null,noteControls}} as unknown as HeaderDeps;
  const root=document.body.createDiv();await mountPageHeader(root,file as never,new Component(),deps);
  if(status==='Reading')expect(root.querySelector('.lh-progress-percent')?.textContent).toBe('99%');
  const primary=root.querySelector<HTMLButtonElement>('.library-header-primary')!;expect(primary.textContent).toBe(label);primary.click();await Promise.resolve();expect(noteControls).toHaveBeenCalledWith(file,mode);
  root.querySelector<HTMLButtonElement>('.library-header-more')!.click();
  const items=menus.at(-1)!.items.filter(item=>item.title);
  if(status==='Completed'&&reread){expect(items[0].title).toBe('Edit finish…');items[0].click?.();await Promise.resolve();expect(noteControls).toHaveBeenLastCalledWith(file,'finish');}else expect(items.map(item=>item.title)).not.toContain('Edit finish…');
 });
});

describe('header Grade eligibility',()=>{
 it.each(['failure','cancellation'])('updates optimistically, restores after %s, and follows a rerender for Undo',async outcome=>{
  installObsidianDom();vi.stubGlobal('createSvg',()=>{const svg=document.createElement('svg');Object.assign(svg,{createSvg:()=>document.createElement('path')});return svg;});
  const mock=createMockApp(),file=mock.addFile('Library/Books/Book.md','');Object.assign(mock.app.workspace,{getLeavesOfType:()=>[]});
  const fm={Type:'book',Status:'Backlog',Title:'Book',Author:[],Pages:400,'Current Page':399};
  const pages={kindOf:()=> 'book',fmOf:()=>fm,sourceOf:()=>file,year:()=>'',names:()=>[],coverCandidates:()=>[],formatDate:()=>''};
  let fail:(error:Error)=>void=()=>undefined;
  const setStatus=vi.fn(()=>new Promise((resolve,reject)=>{fail=outcome==='failure'?reject:()=>resolve(false);}));
  const deps={app:mock.app,...(status==='Reading'?{bindAppearance:()=>()=>{}}:{}),pages:async()=>pages,images:{display:()=>null},actions:{supports:()=>true,plexOnline:()=>null,setStatus}} as unknown as HeaderDeps;
  const root=document.body.createDiv(),scope=new Component();scope.load();
  const paint=async()=>{root.empty();await mountPageHeader(root,file as never,scope,deps);};await paint();
  const grade=()=>root.querySelector<HTMLButtonElement>('.is-grade')!;
  expect(grade().hidden).toBe(true);
  expect(grade().getAttribute('aria-label')).toBe('Grade');
  expect(grade().style.getPropertyValue('--no-tooltip')).toBe('true');
  const statusChip=root.querySelector<HTMLButtonElement>('.is-status')!;
  expect(statusChip.style.getPropertyValue('--no-tooltip')).toBe('true');
  expect(statusChip.getAttribute('aria-label')).toBe('Status Backlog');
  const icon=root.querySelector<HTMLButtonElement>('.library-header-more')!;
  expect(icon.style.getPropertyValue('--no-tooltip')).toBe('');
  expect(icon.getAttribute('aria-label')).toContain('More actions');
  root.querySelector<HTMLButtonElement>('.is-status')!.click();menus.at(-1)!.items.find(i=>i.title==='Finished')!.click?.();
  const spoken=()=>root.querySelector('.is-status')!.getAttribute('aria-label');
  expect(spoken()).toBe('Status Finished');
  expect(grade().hidden).toBe(false);await Promise.resolve();fail(new Error('write failed'));
  await vi.waitFor(()=>expect(grade().hidden).toBe(true));
  expect(spoken()).toBe('Status Backlog');
  fm.Status='Completed';await paint();expect(grade().hidden).toBe(false);
  fm.Status='Backlog';await paint();expect(grade().hidden).toBe(true);scope.unload();
 });
});

it('keeps an existing Book Wishlist visible and refuses a new stale assignment in the header',async()=>{
 installObsidianDom();
 vi.stubGlobal('createSvg',()=>{const svg=document.createElement('svg');Object.assign(svg,{createSvg:()=>document.createElement('path')});return svg;});
 const mock=createMockApp(),file=mock.addFile('Shelf/Book.md','');Object.assign(mock.app.workspace,{getLeavesOfType:()=>[]});
 const fm={Type:'book',Status:'Wishlist',Title:'Island',Author:[]};
 const pages={kindOf:()=> 'book',fmOf:()=>fm,sourceOf:()=>file,year:()=>'',names:()=>[],coverCandidates:()=>[],formatDate:()=>''};
 const setStatus=vi.fn(async(_file:unknown,value:string)=>{fm.Status=value;});
 const deps={app:mock.app,pages:async()=>pages,images:{display:()=>null},actions:{supports:()=>true,plexOnline:()=>null,setStatus}} as unknown as HeaderDeps;
 const root=document.body.createDiv(),scope=new Component();scope.load();
 const paint=async()=>{root.empty();await mountPageHeader(root,file as never,scope,deps);};
 const options=()=>{root.querySelector<HTMLButtonElement>('.is-status')!.click();return menus.at(-1)!.items;};
 let enabled=false;
 const release=bindWishlist(mock.app,()=>enabled);
 try{
  await paint();
  expect(root.querySelector('.is-status')?.getAttribute('aria-label')).toBe('Status Wishlist');
  const existing=options();
  existing.find(item=>item.title==='Wishlist')!.click?.();
  expect(setStatus).not.toHaveBeenCalled();
  existing.find(item=>item.title==='Backlog')!.click?.();
  await vi.waitFor(()=>expect(fm.Status).toBe('Backlog'));
  await paint();
  expect(options().map(item=>item.title)).not.toContain('Wishlist');
  enabled=true;
  const stale=options().find(item=>item.title==='Wishlist')!;
  enabled=false;
  stale.click?.();
  await vi.waitFor(()=>expect(root.querySelector('.is-status')?.getAttribute('aria-label')).toBe('Status Backlog'));
  expect(setStatus).toHaveBeenCalledExactlyOnceWith(file,'Backlog');
 }finally{release();scope.unload();}
});
