import {describe,expect,it,vi} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp} from './obsidian-mock';
import {chooseMediaStatus,headerStatusChoices,type HeaderActions} from '../src/page-header-entry';
import {editorMediaFromFrontmatter} from '../src/editor-media';
import {sharedStatuses} from '../src/editor-surfaces';
import {bindWishlist} from '../src/wishlist';

describe('Wishlist status pickers',()=>{
 it.each(['book','game'])('isolates the %s preference across vaults and rebinds',kind=>{
  const {app}=createMockApp(),other=createMockApp();
  const choices=(current='Backlog')=>headerStatusChoices(kind,current,false,undefined,app);
  expect(choices()).not.toContain('Wishlist');
  expect(choices('Wishlist')).toContain('Wishlist');
  const release=bindWishlist(app,()=>true);
  try{
   expect(choices()).toEqual([kind==='book'?'Reading':'In Progress','Queue','Backlog','Wishlist','Index','Completed']);
   expect(headerStatusChoices(kind,'Queue',false,undefined,other.app)).not.toContain('Wishlist');
   expect(headerStatusChoices('movie','Queue',false,undefined,app)).not.toContain('Wishlist');
   expect(headerStatusChoices('tv-show','Queue',false,undefined,app)).not.toContain('Wishlist');
  }finally{release();}
  const reload=bindWishlist(app,()=>false);
  try{
   expect(choices()).not.toContain('Wishlist');
   expect(choices('Wishlist').filter(value=>value==='Wishlist')).toHaveLength(1);
   expect(choices('Personal status')).toContain('Personal status');
  }finally{reload();}
 });
 it('only offers shared destinations when every selected title supports them',()=>{
  const {app,addFile}=createMockApp();
  const item=(type:string,status='Backlog')=>editorMediaFromFrontmatter(addFile(type+'.md','') as unknown as TFile,{Type:type,Status:status})!;
  const book=item('book'),game=item('game');
  expect(sharedStatuses([book,game],app)).not.toContain('Wishlist');
  expect(sharedStatuses([item('game','Wishlist'),item('book','Wishlist')],app)).not.toContain('Wishlist');
  const release=bindWishlist(app,()=>true);
  try{
   expect(sharedStatuses([book,game],app)).toEqual(['Queue','Backlog','Wishlist','Index','Completed']);
   for(const extra of [item('movie'),item('tv-show'),item('game','In Progress')]){
    expect(sharedStatuses([book,game,extra],app)).not.toContain('Wishlist');
   }
  }finally{release();}
 });
 it('rejects stale destinations, preserves a current value and routes active moves through confirmation',async()=>{
  const {app,addFile}=createMockApp(),file=addFile('A game.md','') as unknown as TFile;
  const setStatus=vi.fn(),moveActiveGame=vi.fn(async()=>false);
  const actions={setStatus,moveActiveGame} as unknown as HeaderActions;
  let enabled=true;
  const release=bindWishlist(app,()=>enabled);
  try{
   await expect(chooseMediaStatus(actions,file,'game','In Progress','Wishlist',app)).resolves.toBe(false);
   expect(moveActiveGame).toHaveBeenCalledExactlyOnceWith(file,'Wishlist');
   enabled=false;
   for(const kind of ['game','book']){
    await expect(chooseMediaStatus(actions,file,kind,'Backlog','Wishlist',app)).rejects.toThrow('Wishlist is off.');
    await expect(chooseMediaStatus(actions,file,kind,'Wishlist','Wishlist',app)).resolves.toBe(false);
   }
   await expect(chooseMediaStatus(actions,file,'game','In Progress','Wishlist',app)).rejects.toThrow('Wishlist is off.');
   expect(moveActiveGame).toHaveBeenCalledOnce();
   expect(setStatus).not.toHaveBeenCalled();
   await chooseMediaStatus(actions,file,'game','Wishlist','Queue',app);
   expect(setStatus).toHaveBeenCalledExactlyOnceWith(file,'Queue');
  }finally{release();}
 });
});
