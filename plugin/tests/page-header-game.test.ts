import {bindWishlist} from '../src/wishlist';
import {afterEach,expect,it,vi} from 'vitest';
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
it.each([false,true])('holds the active status until the move is confirmed (saved %s)',async saved=>{
 installObsidianDom();
 vi.stubGlobal('createSvg',()=>{const svg=document.createElement('svg');Object.assign(svg,{createSvg:()=>document.createElement('path')});return svg;});
 const mock=createMockApp(),file=mock.addFile('Library/Video Games/Game.md','');Object.assign(mock.app.workspace,{getLeavesOfType:()=>[]});
 const fm={Type:'game',Status:'In Progress',Title:'Game'};
 const pages={kindOf:()=> 'game',fmOf:()=>fm,sourceOf:()=>file,year:()=>'',names:()=>[],coverCandidates:()=>[],formatDate:()=>''};
 let finish:()=>void=()=>undefined;
 const moveActiveGame=vi.fn(()=>new Promise(resolve=>{finish=()=>resolve(saved?vi.fn():false);}));
 const setStatus=vi.fn();
 const deps={app:mock.app,pages:async()=>pages,images:{display:()=>null},actions:{supports:()=>true,plexOnline:()=>null,playthrough:vi.fn(),moveActiveGame,setStatus}} as unknown as HeaderDeps;
 const root=document.body.createDiv();await mountPageHeader(root,file as never,new Component(),deps);
 const chip=root.querySelector<HTMLButtonElement>('button.is-status')!;
 chip.click();
 expect(menus.at(-1)!.items.map(row=>row.title)).not.toContain('Wishlist');
 const release=bindWishlist(mock.app,()=>true);
 chip.click();
 const rows=menus.at(-1)!.items;
 expect(rows.map(row=>row.title)).toEqual(['In progress','Queue','Backlog','Wishlist','Index','Finished']);
 release();
 rows[3].click?.();await new Promise(resolve=>setTimeout(resolve,0));
 expect(moveActiveGame).not.toHaveBeenCalled();
 expect(setStatus).not.toHaveBeenCalled();
 expect(chip.textContent).toContain('In progress');
 rows[0].click?.();rows[1].click?.();await Promise.resolve();
 expect(moveActiveGame).toHaveBeenCalledWith(file,'Queue');
 expect(setStatus).not.toHaveBeenCalled();
 expect(chip.textContent).toContain('In progress');
 finish();await new Promise(resolve=>setTimeout(resolve,0));
 expect(chip.textContent).toContain(saved?'Queue':'In progress');
});
