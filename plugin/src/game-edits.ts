import {Component,TFile,normalizePath,parseYaml,type App} from 'obsidian';
import {canonicalNotePath} from './command-context';
import {WriteQueue,type WriteResult} from './write-queue';
import {applyGameEdit,localToday,type GameEditDraft} from './game-edits-core';
export {START,END,validDate,elapsed,parseGameRuns,gameHistoryTable,validateGameEdit,applyGameEdit} from './game-edits-core';
export type {GameRun,GameEditDraft,GameYamlApi} from './game-edits-core';
// HOST COMPONENT
export interface GameEditOptions {expectedContent:string;guard?:()=>boolean;}
export class GameEdits extends Component {
 readonly #queue:WriteQueue;private disposed=false;
 constructor(private readonly app:App,private readonly today:()=>string=localToday){super();this.#queue=new WriteQueue(app,{approved:()=>!this.disposed,notice:()=>({})});}
 private identity(file:TFile,path:string):void{if(this.disposed)throw Error('Library: game edits disposed');if(!(file instanceof TFile)||file.path!==path||this.app.vault.getFileByPath(path)!==file)throw Error('Library: game preview moved or was replaced');if(!canonicalNotePath(path)||normalizePath(path)!==path||!path.startsWith('Projects/Library System/Media Pages/Games/')||!path.endsWith('.md')||path.split('/').some(p=>p.startsWith('.')))throw Error('Library: choose an isolated game preview');}
 private preview(content:string):void{const front=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content),fm=front?parseYaml(front[1]) as Record<string,unknown>:null,marker=fm?.jack_preview_of,match=typeof marker==='string'?/^\[\[([^\]|#[]+)\]\]$/u.exec(marker):null;if(!fm||String(fm.Type).toLowerCase()!=='game'||!match||!canonicalNotePath(match[1])||match[1].split('/').some(p=>p.startsWith('.')))throw Error('Library: identified game preview required');}
 async apply(file:TFile,draft:GameEditDraft,options:GameEditOptions):Promise<WriteResult>{const path=file.path;this.identity(file,path);if(typeof options?.expectedContent!=='string')throw Error('Library: expected game content required');this.preview(options.expectedContent);const snapshot={...draft},expectedContent=options.expectedContent,callerGuard=options.guard,today=this.today();let saving=true;const guard=()=>{this.identity(file,path);return !saving||!callerGuard||callerGuard()===true;};return this.#queue.process(file,current=>{this.preview(current);return applyGameEdit(current,snapshot,today);},{approved:true,expectedContent,guard,label:'Playthrough saved'}).finally(()=>{saving=false;});}
 undo(id:string):Promise<void>{return this.#queue.undo(id);}
 onunload():void{this.disposed=true;this.#queue.dispose();}
}
