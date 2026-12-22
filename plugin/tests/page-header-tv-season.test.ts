import {afterEach,describe,expect,it,vi} from 'vitest';
import {Component} from 'obsidian';
import {mountPageHeader,type HeaderDeps} from '../src/page-header';
import {createMockApp,installObsidianDom} from './obsidian-mock';
afterEach(()=>{document.body.replaceChildren();vi.unstubAllGlobals();});
describe('real season header completion boundary',()=>{
 it.each([['Abandoned','Mark season watched…'],['Completed',null]])('a fully tracked %s season: primary %s',async(status,expected)=>{
  installObsidianDom();
  Object.defineProperty(HTMLElement.prototype,'appendText',{configurable:true,value:function(this:HTMLElement,text:string){this.append(text);}});
  vi.stubGlobal('createSvg',()=>{const svg=document.createElement('svg');Object.assign(svg,{createSvg:()=>document.createElement('path')});return svg;});
  const mock=createMockApp(),file=mock.addFile('Library/TV/Show/Season 1.md','---\nStatus: '+status+'\n---\n');
  Object.assign(mock.app.workspace,{getLeavesOfType:()=>[]});
  const tv=vi.fn(async()=>undefined),pages={kindOf:()=> 'tv-season',fmOf:()=>({Status:status}),sourceOf:()=>file,isPreview:()=>false,previewIndex:()=>new Map(),seasonNumber:()=>1,showOf:()=>null,year:()=>'',coverCandidates:()=>[],formatDate:()=>'',isAired:()=>true,episodesOf:async()=>[{n:1,code:'S01E01',watched:true,aired:'2020-01-01'}]};
  const loaded:string[]=[],deps={app:mock.app,pages:async()=>{loaded.push('typed model');return pages;},images:{display:()=>null},actions:{supports:(name:string)=>name==='tv:season-watched',plexOnline:()=>null,tv}} as unknown as HeaderDeps;
  const root=document.body.createDiv();await mountPageHeader(root,file as never,new Component(),deps);
  expect(loaded).toEqual(['typed model']);
  const primary=root.querySelector<HTMLButtonElement>('.library-header-primary');if(expected===null){expect(primary).toBeNull();return;}expect(primary?.textContent).toBe(expected);primary!.click();await Promise.resolve();expect(tv).toHaveBeenCalledWith('season-watched',file);
 });
 it('offers finishing a completed season with a numeric rating',async()=>{
  installObsidianDom();Object.defineProperty(HTMLElement.prototype,'appendText',{configurable:true,value:function(this:HTMLElement,text:string){this.append(text);}});vi.stubGlobal('createSvg',()=>{const svg=document.createElement('svg');Object.assign(svg,{createSvg:()=>document.createElement('path')});return svg;});
  const mock=createMockApp(),file=mock.addFile('Library/TV/Show/Season 1.md','');Object.assign(mock.app.workspace,{getLeavesOfType:()=>[]});
  const pages={kindOf:()=> 'tv-season',fmOf:()=>({Status:'Completed',Rating:7.8}),sourceOf:()=>file,isPreview:()=>false,previewIndex:()=>new Map(),seasonNumber:()=>1,showOf:()=>null,year:()=>'',coverCandidates:()=>[],formatDate:()=>'',isAired:()=>true,episodesOf:async()=>[{n:1,watched:true,aired:'2020-01-01'}]};
  const deps={app:mock.app,pages:async()=>pages,images:{display:()=>null},actions:{supports:(name:string)=>name==='tv:season-finish',plexOnline:()=>null,tv:vi.fn()}} as unknown as HeaderDeps;
  const root=document.body.createDiv();await mountPageHeader(root,file as never,new Component(),deps);expect(root.querySelector('.library-header-primary')?.textContent).toBe('Finish season…');
 });
 it('keeps the existing Favourite action available on a real episode before its cross-note input retires',async()=>{
  installObsidianDom();
  Object.defineProperty(HTMLElement.prototype,'appendText',{configurable:true,value:function(this:HTMLElement,text:string){this.append(text);}});
  vi.stubGlobal('createSvg',()=>{const svg=document.createElement('svg');Object.assign(svg,{createSvg:()=>document.createElement('path')});return svg;});
  const mock=createMockApp(),file=mock.addFile('Library/TV/Show/Show - S01E01.md','---\nCompleted: true\nFavorite: false\n---\n');
  Object.assign(mock.app.workspace,{getLeavesOfType:()=>[]});
  const change=vi.fn(async(_file:unknown,edit:(fm:Record<string,unknown>)=>void)=>{const fm={Favorite:false};edit(fm);expect(fm.Favorite).toBe(true);}),pages={kindOf:()=> 'tv-episode',fmOf:()=>({Title:'Pilot',Code:'S01E01',Completed:true,Favorite:false}),sourceOf:()=>file,episodeNumberOf:()=>1,seasonOfEpisode:()=>null,showOf:()=>null,coverCandidates:()=>[],formatDate:()=>''};
  const deps={app:mock.app,pages:async()=>pages,images:{display:()=>null},actions:{supports:(name:string)=>['rate','favorite','tv:review'].includes(name),plexOnline:()=>null,change}} as unknown as HeaderDeps;
  const observe=vi.fn(),disconnect=vi.fn();vi.stubGlobal('ResizeObserver',class {observe=observe;disconnect=disconnect;});
  const scope=new Component(),root=document.body.createDiv();await mountPageHeader(root,file as never,scope,deps);expect(observe).toHaveBeenCalledWith(root.querySelector('.library-header-facts'));expect(disconnect).not.toHaveBeenCalled();const heart=root.querySelector<HTMLButtonElement>('.is-favorite');expect(heart?.getAttribute('aria-pressed')).toBe('false');heart!.click();await Promise.resolve();expect(change).toHaveBeenCalledOnce();scope.unload();expect(disconnect).toHaveBeenCalledOnce();
 });

});
