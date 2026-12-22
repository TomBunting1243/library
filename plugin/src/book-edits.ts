import {Component,TFile,normalizePath,type App} from 'obsidian';
import {canonicalNotePath} from './command-context';
import type {FinishDraft, BookProgressDraft} from './media-add-writer-core';
type BookWriter = typeof import('./media-add-writer-core');
import {keepBom,withoutBom} from './note-bom';
import {tvToday} from './tv-writer';
import {WriteQueue,type WriteResult} from './write-queue';
export interface BookEditOptions {expectedContent:string;guard?:()=>boolean;active?:()=>boolean;}
/** Host-only, session-scoped personal book edits. Every mutation is confined to an identified preview. */
export class BookEdits extends Component {
 readonly #queue:WriteQueue;
 private disposed=false;
 constructor(private readonly app:App,private readonly today:()=>string=tvToday){super();this.#queue=new WriteQueue(app,{approved:()=>!this.disposed,notice:()=>({})});}
 private identity(file:TFile,path:string,{MEDIA_ADD_ROOT}:BookWriter):void {
  if(this.disposed)throw Error('Library: book edits disposed');
  if(!(file instanceof TFile)||file.path!==path||this.app.vault.getFileByPath(path)!==file)throw Error('Library: book preview moved or was replaced');
  if(!canonicalNotePath(path)||normalizePath(path)!==path||!path.startsWith(MEDIA_ADD_ROOT+'/Books/')||path.split('/').some(p=>p.startsWith('.'))||!path.endsWith('.md'))throw Error('Library: choose an isolated book preview');
 }
 private preview(content:string,{splitMedia}:BookWriter):void {
  const {fm}=splitMedia(withoutBom(content)),marker=fm.jack_preview_of;
  const match=typeof marker==='string'?/^\[\[([^\]|#[]+)\]\]$/u.exec(marker):null;
  if(String(fm.Type).toLowerCase()!=='book'||!match||!canonicalNotePath(match[1])||match[1].split('/').some(p=>p.startsWith('.')))throw Error('Library: identified book preview required');
 }
 private async edit(file:TFile,options:BookEditOptions,transform:(content:string,today:string,writer:BookWriter)=>string,label:string):Promise<WriteResult>{
  const path=file.path;
  if(typeof options?.expectedContent!=='string')throw Error('Library: expected book content required');
  const expectedContent=options.expectedContent,callerGuard=options.guard,active=options.active,today=this.today();
  // The preview editor is optional. Capture the submission before awaiting its writer.
  const writer=await import('./media-add-writer-core');
  this.identity(file,path,writer);
  this.preview(expectedContent,writer);
  // The modal guard expires after Save. Its owning runtime must also be current during Undo.
  let saving=true;const guard=()=>{this.identity(file,path,writer);return (!active||active()===true)&&(!saving||!callerGuard||callerGuard()===true);};
  return this.#queue.process(file,current=>{this.preview(current,writer);return keepBom(current,transform(withoutBom(current),today,writer));},{approved:true,expectedContent,guard,label}).finally(()=>{saving=false;});
 }
 async progress(file:TFile,draft:BookProgressDraft,options:BookEditOptions):Promise<WriteResult>{const snapshot={...draft};return this.edit(file,options,(content,today,writer)=>writer.updateBookProgress(content,snapshot,today),'Reading progress saved');}
 async finish(file:TFile,draft:FinishDraft,options:BookEditOptions):Promise<WriteResult>{const snapshot={...draft};return this.edit(file,options,(content,today,writer)=>writer.completeBook(content,snapshot,today,{clearPreviewGrade:snapshot.grade===''}),'Book finished');}
 undo(id:string):Promise<void>{return this.#queue.undo(id);}
 onunload():void{this.disposed=true;this.#queue.dispose();}
}
