import type {App} from 'obsidian';
import {WriteQueue,type WriteOp,type BatchPresentation} from './write-queue';
import {MEDIA_ADD_ROOT,type MediaDocument} from './media-add-writer-core';
export * from './media-add-writer-core';
export class PreviewMediaWriter{
 constructor(private app:App,private queue:WriteQueue,private live:()=>boolean){}
 async commit(documents:MediaDocument[],label:string,presentation:BatchPresentation={}){const operations:WriteOp[]=documents.map(doc=>{if(!doc.path.startsWith(MEDIA_ADD_ROOT+'/Books/')&&!doc.path.startsWith(MEDIA_ADD_ROOT+'/Games/')||doc.path.split('/').some(p=>!p||p==='.'||p==='..')||doc.path.includes('\\')||!doc.path.endsWith('.md'))throw Error('Open an isolated book or game preview');const file=this.app.vault.getFileByPath(doc.path);if(file){if(doc.before===undefined)throw Error('Preview target exists; choose it from Library');return {kind:'process',file,expectedContent:doc.before,process:()=>doc.content,guard:this.live,approved:true};}return {kind:'create',path:doc.path,content:doc.content,guard:this.live,approved:true};});return this.queue.batch(operations,label,presentation);}
}
