import {TFile,type App} from 'obsidian';
import {WriteQueue,type WriteOp,type BatchPresentation,type BatchWriteResult} from './write-queue';
import {TV_PREVIEW_ROOT,splitTvNote,type TvDocument,type TvWritePlan} from './tv-writer-core';
import {ProductionEdits} from './production-edits';
export * from './tv-writer-core';
/** The only executor for typed TV plans. It cannot target production or follow preview source links. */
export class TvWriter {
 constructor(private app:App,private queue:WriteQueue,private available:()=>boolean=()=>true,private decorate:(doc:TvDocument)=>TvDocument=doc=>doc){}
 async commit(plan:TvWritePlan,presentation:BatchPresentation={}):Promise<BatchWriteResult>{
 const operations:WriteOp[]=[];
 for(const raw of plan.documents){const doc=raw.before===undefined?this.decorate(raw):raw;if(!doc.path.startsWith(TV_PREVIEW_ROOT+'/'))throw new Error('TV writes require an isolated preview');
 const file=this.app.vault.getFileByPath(doc.path),preview=ProductionEdits.previewGuard(this.app,file);
 const guard=()=>this.available()&&preview();
 if(!guard()||!preview(splitTvNote(doc.content).fm))throw new Error('TV writes require an isolated preview');
 if(file){if(doc.before===undefined)throw new Error('TV preview target already exists');const before=doc.before;
 if(!preview(splitTvNote(before).fm))throw new Error('The TV preview changed');
 operations.push({kind:'process',file,expectedContent:before,process:current=>{
  if(!preview(splitTvNote(current).fm))throw new Error('The TV preview changed');
  return doc.content;
 },approved:true,guard});}
 else operations.push({kind:'create',path:doc.path,content:doc.content,approved:true,guard});}
 return this.queue.batch(operations,plan.label,presentation);
 }
 async change(file:TFile,transform:(text:string)=>string,label:string):Promise<BatchWriteResult>{const content=await this.app.vault.read(file);return this.commit({documents:[{path:file.path,before:content,content:transform(content)}],changes:[],label});}
}
