import {Component,TFile,normalizePath,type App} from 'obsidian';
import {canonicalNotePath} from './command-context';
import {WriteQueue,type WriteResult,type BatchWriteResult,type WriteOp} from './write-queue';
import {MOVIE_PREVIEW_ROOT,renderMovie,applyMovieLog,splitMovie,type MovieMetadata,type MovieDocument,type MovieLogResult,type MovieAddDetails} from './movie-writer';
import {tvToday} from './tv-writer';

export interface MovieEditOptions {expectedContent:string;rewatch:boolean;guard?:()=>boolean;operationId?:string;}
export interface MovieCommitOptions {guard?:()=>boolean;}
/** Host-only preview writer. Neither its queue nor a production override is exposed. */
export class MovieEdits extends Component {
 readonly #queue:WriteQueue;
 private disposed=false;
 private readonly submissions=new WeakMap<MovieLogResult,string>();
 constructor(private readonly app:App,private readonly today:()=>string=tvToday){super();this.#queue=new WriteQueue(app,{approved:()=>!this.disposed});}
 private available():void{if(this.disposed)throw Error('Library: movie edits disposed');}
 private path(path:string):void {
  this.available();if(!canonicalNotePath(path)||normalizePath(path)!==path||!path.startsWith(MOVIE_PREVIEW_ROOT+'/')||path.split('/').some(p=>p.startsWith('.'))||!path.endsWith('.md'))throw Error('Library: choose an isolated movie preview');
 }
 private identity(file:TFile,path:string):void{this.path(path);if(!(file instanceof TFile)||file.path!==path||this.app.vault.getFileByPath(path)!==file)throw Error('Library: movie preview moved or was replaced');}
 private preview(content:string):void {
  const {fm}=splitMovie(content),marker=fm.jack_preview_of,match=typeof marker==='string'?/^\[\[([^\]|#[]+)\]\]$/u.exec(marker):null;
  if(fm.Type!=='movie'||!match||!canonicalNotePath(match[1])||!match[1].startsWith('Library/Movies/')||match[1].split('/').some(p=>p.startsWith('.')))throw Error('Library: identified movie preview required');
 }
 prepare(metadata:MovieMetadata,status:string,draft?:MovieLogResult,details:MovieAddDetails={}):MovieDocument {this.available();const doc=renderMovie(structuredClone(metadata),status,draft?structuredClone(draft):undefined,this.today(),structuredClone(details));this.path(doc.path);this.preview(doc.content);Object.freeze(doc);return doc;}
 create(metadata:MovieMetadata,status:string,draft?:MovieLogResult,options:MovieCommitOptions={}):Promise<BatchWriteResult>{return this.commit([this.prepare(metadata,status,draft)],'Movie added',options);}
 async commit(documents:MovieDocument[]|MovieDocument,label='Movies saved',options:MovieCommitOptions={}):Promise<BatchWriteResult>{
  this.available();const captured=(Array.isArray(documents)?documents:[documents]).map(doc=>({...doc})),callerGuard=options.guard;let saving=true;
  const operations:WriteOp[]=captured.map(doc=>{
   this.path(doc.path);this.preview(doc.content);const file=this.app.vault.getFileByPath(doc.path),path=doc.path,guard=()=>{this.path(path);if(file)this.identity(file,path);return !saving||!callerGuard||callerGuard()===true;};
   if(file){if(typeof doc.before!=='string')throw Error('Library: movie preview already exists');this.preview(doc.before);return {kind:'process',file,expectedContent:doc.before,process:()=>doc.content,approved:true,guard};}
   if(doc.before!==undefined)throw Error('Library: movie preview disappeared');return {kind:'create',path,content:doc.content,approved:true,guard};
  });
  return this.#queue.batch(operations,label).finally(()=>{saving=false;});
 }
 async log(file:TFile,result:MovieLogResult,options:MovieEditOptions):Promise<WriteResult>{
  const path=file.path;this.identity(file,path);if(typeof options?.expectedContent!=='string')throw Error('Library: expected movie content required');this.preview(options.expectedContent);
  const expectedContent=options.expectedContent,callerGuard=options.guard,rewatch=options.rewatch,today=this.today();
  let operationId=options.operationId??this.submissions.get(result);if(!operationId){operationId=crypto.randomUUID();this.submissions.set(result,operationId);}
  const snapshot=structuredClone(result);let saving=true;
  const guard=()=>{this.identity(file,path);return !saving||!callerGuard||callerGuard()===true;};
  return this.#queue.process(file,current=>{this.preview(current);return applyMovieLog(current,snapshot,{rewatch,today,operationId});},{approved:true,expectedContent,guard,label:rewatch?'Movie rewatch saved':'Movie watch saved'}).finally(()=>{saving=false;});
 }
 undo(id:string):Promise<void>{this.available();return this.#queue.undo(id);}
 onunload():void{this.disposed=true;this.#queue.dispose();}
}
