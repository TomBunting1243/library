import {currentPosterUrl} from './current-poster';
import {splitMediaFrontmatter} from './media-frontmatter';
import {reconcileMarkdownGrade} from './markdown-grade';
import {requireTitlePath} from './hub-ownership';
import {assertWishlistDestination} from './wishlist';
import {prepareNewNote} from './document-layout';
// Lazy creation backend: prepares and commits new media notes through the WriteQueue.
import {playlistMembershipText} from './media-frontmatter';
import {deferMovieReview} from './movie-folder-log-plan';
import {requireMoviePlaylistChoices, type MoviePlaylistChoices, type MoviePlaylistGuard} from './movie-add-playlists';
import {loadChunk} from './module-loader';
import {type App,TFile,parseYaml} from 'obsidian';
import {WriteQueue,type WriteOp,type BatchWriteResult,type BatchPresentation} from './write-queue';
import {checkCurrentGameScope,checkCurrentMovieScope,type GameCreationScope,type MovieCreationScope} from './media-folders';
import {checkCurrentBookFolder,type BookFolderScope} from './book-folder-scope';
import {isGameCreateDestination} from './game-note-eligibility';
import type {FinishDraft,BookProgressDraft} from './media-add-writer';
import {CREATION_ROOTS,CREATION_PREVIEWS,prepareCreationSync,providerIdentities,type CreationMedium,type CreationTarget,type CreationRequest,type CreationDocument} from './media-creation-core';
export {CREATION_ROOTS,CREATION_PREVIEWS,assertM10Shape,providerIdentities} from './media-creation-core';
export type {CreationMedium,CreationTarget,CreationRequest,CreationDocument} from './media-creation-core';
export type {MovieCreationScope} from './media-folders';

export const DISTRIBUTOR_APPROVED=false;
/** Pure production blueprint; preview differs only in path and provenance. */
export async function prepareCreation(request:CreationRequest,target:CreationTarget='preview',qualify=false,peopleVault?:App['vault']):Promise<CreationDocument>{
 return prepareCreationSync(request,target,qualify,peopleVault);
}
/** One medium/target with prepared-document attestation, gate rechecks and exact WriteQueue Undo. */
export class MediaCreationWriter {
 readonly #movieCreation?:MovieCreationScope;
 readonly #playlistGuards=new WeakMap<CreationDocument,MoviePlaylistGuard>();
 readonly #bookCreation?:BookFolderScope;
 readonly #gameCreation?:GameCreationScope;
 readonly #posters=new WeakMap<CreationDocument,string>();
 readonly #queue:WriteQueue;readonly #prepared=new WeakSet<CreationDocument>();readonly #identities=new WeakMap<CreationDocument,TFile>();private disposed=false;
 constructor(private readonly app:App,readonly medium:CreationMedium,readonly target:CreationTarget='preview',private readonly gate:()=>boolean=()=>false,private readonly distributor:{enabled:()=>boolean;lookup:(id:string)=>Promise<string|undefined>}={enabled:()=>DISTRIBUTOR_APPROVED,lookup:async id=>{const m=await loadChunk<{boundedDistributor:(id:string)=>Promise<string|undefined>}>('add-flows');return m.boundedDistributor(id);}},movieCreation?:MovieCreationScope,bookCreation?:BookFolderScope,gameCreation?:GameCreationScope){
  if(movieCreation&&(medium!=='movie'||target!=='production'))throw Error('Library: selected Movie folder requires production Movie creation');
  if(bookCreation&&(medium!=='book'||target!=='production'))throw Error('Library: selected Books folder requires production Book creation');
  if(gameCreation&&(medium!=='game'||target!=='production'))throw Error('Library: selected Game folder requires production Game creation');
  this.#gameCreation=gameCreation;
  this.#movieCreation=movieCreation;
  this.#bookCreation=bookCreation;
  this.#queue=new WriteQueue(app,{approved:()=>!this.disposed&&(target==='preview'||gate()),...(target==='production'?{productionScope:{medium,approved:()=>!this.disposed&&gate(),movieCreation,bookCreation,gameCreation}}:{})});
 }
 private live():void{if(this.disposed)throw Error('Library: writer disposed');}
 private approved():void{this.live();if(this.target==='production'&&!this.gate())throw Error('Library: this medium awaits G10 approval');}
 async prepare(request:CreationRequest,moviePlaylists?:MoviePlaylistChoices):Promise<CreationDocument>{this.live();if(request.medium!==this.medium)throw Error('Library: wrong medium');
  const movieCreation=this.#movieCreation;
  const bookCreation=this.#bookCreation;
  const gameCreation=this.#gameCreation;
  if(this.target==='production')assertWishlistDestination(this.app,request.medium,request.status);
  const reviewLater=request.medium==='movie'&&request.reviewLater===true;
  if(reviewLater&&(!movieCreation||request.metadata.id===undefined||request.status!=='Completed'||
   typeof request.finish?.reviewText!=='string'||request.finish.reviewText.trim()))throw Error('Library: Review later requires a watched Movie from search without review text');
  if(movieCreation)checkCurrentMovieScope(this.app.vault,movieCreation);
  if(bookCreation)checkCurrentBookFolder(this.app.vault,bookCreation);
  if(gameCreation){
   checkCurrentGameScope(this.app.vault,gameCreation);
   if(!isGameCreateDestination(request.status))throw Error('Library: selected Game folder allows new notes only');
  }
  let input=request;
  let membership: {links: string[]; check: MoviePlaylistGuard} | undefined;
  if(request.medium==='movie'){
   const details={...request.details};delete details.distributor;
   if(movieCreation && details.playlistLinks !== undefined){
    if(!Array.isArray(details.playlistLinks))throw Error('Library: choose valid playlists');
    const links=[...new Set(details.playlistLinks)];
    delete details.playlistLinks;
    if(links.length){
     const choices=requireMoviePlaylistChoices(moviePlaylists,movieCreation);
     membership={links,check:await choices.review(links)};
    }
   }
   if(this.distributor.enabled()){
    const id=request.metadata.external_ids?.wikidata_id;
    if(id){let timer:number|undefined;try{details.distributor=await Promise.race([Promise.resolve().then(()=>this.distributor.lookup(id)).catch(()=>{/* expected: optional lookup does not prevent Add. */return undefined;}),new Promise<undefined>(resolve=>{timer=window.setTimeout(()=>resolve(undefined),1500);})]);}finally{window.clearTimeout(timer);}}
   }
   input={...request,details};
  }
  let d=await prepareCreation(input,this.target,false,this.app.vault);
  // Books: a plain title already taken by a different book gets its author, as the library names them.
  if(request.medium==='book'){
   const path=bookCreation?bookCreation.path+'/'+d.productionPath.split('/').pop()!:d.path;
   if(this.target==='production')requireTitlePath(path);
   if(this.app.vault.getFileByPath(path))d=await prepareCreation(request,this.target,true);
  }
  this.live();
  // Pin only the reviewed metadata's image, not a template-injected or related URL.
  const reviewed=(movieCreation||bookCreation||gameCreation)&&this.target==='production'
   && !('manual' in request.metadata && request.metadata.manual)
   && providerIdentities(request.medium,splitMediaFrontmatter(d.content).fm).length>0
   ?currentPosterUrl(request.medium,splitMediaFrontmatter(d.content).fm):null;
  if(this.target==='production'){
   const title=request.medium==='game'?request.metadata.name:request.metadata.title;
   const content=prepareNewNote(this.app,request.medium,d.content,title);
   if(content!==d.content)d=Object.freeze({...d,content});
  }
  if(movieCreation){
   checkCurrentMovieScope(this.app.vault,movieCreation);
   const path=movieCreation.path+'/'+d.productionPath.split('/').pop()!;
   // Scoped creation writes the same membership property that Search and existing titles read.
   let content=membership?playlistMembershipText(d.content,membership.links):d.content;
   // The link belongs to the chosen final path. Include it in the same attested create and Undo.
   if(reviewLater)content=deferMovieReview(content,path,request.today);
   d=Object.freeze({...d,path,productionPath:path,content});
   if(membership)this.#playlistGuards.set(d,membership.check);
  }
  if(bookCreation){
   checkCurrentBookFolder(this.app.vault,bookCreation);
   const path=bookCreation.path+'/'+d.productionPath.split('/').pop()!;
   d=Object.freeze({...d,path,productionPath:path});
  }
  if(gameCreation){
   checkCurrentGameScope(this.app.vault,gameCreation);
   const path=gameCreation.path+'/'+d.productionPath.split('/').pop()!;
   d=Object.freeze({...d,path,productionPath:path});
  }
  if(this.target==='production')requireTitlePath(d.path);
  if(reviewed)this.#posters.set(d,reviewed);
  this.#prepared.add(d);return d;
 }
 /** No vault reads/writes: blueprints can be reviewed before promotion. */
 dryRun(docs:ReadonlyArray<CreationDocument>):ReadonlyArray<CreationDocument>{this.live();for(const d of docs)if(!this.#prepared.has(d))throw Error('Library: use this writer’s prepared document');return [...docs];}
 async commit(docs:ReadonlyArray<CreationDocument>,label='Media added',presentation:Pick<BatchPresentation,'silent'|'captureCreatedFile'|'captureCreatedFiles'|'beforeCreate'|'beforeUndo'>={}):Promise<BatchWriteResult>{
  this.approved();
  const movieCreation=this.#movieCreation;
  const bookCreation=this.#bookCreation;
  const gameCreation=this.#gameCreation;
  if(movieCreation)checkCurrentMovieScope(this.app.vault,movieCreation);
  if(bookCreation)checkCurrentBookFolder(this.app.vault,bookCreation);
  if(gameCreation)checkCurrentGameScope(this.app.vault,gameCreation);
  if(!docs.length)throw Error('Library: nothing to save');for(const d of docs)if(!this.#prepared.has(d))throw Error('Library: document identity needs review');const seen=new Set<string>();
  if(!movieCreation&&!bookCreation&&!gameCreation){
   const identities=new Set<string>();for(const d of docs){const fm=parseYaml(/^---\r?\n([\s\S]*?)\r?\n---/u.exec(d.content)?.[1]??'') as Record<string,unknown>;for(const id of providerIdentities(this.medium,fm)){if(identities.has(id))throw Error('Library: duplicate provider identity · open the existing note');identities.add(id);}}
   const scope=(this.target==='production'?CREATION_ROOTS[this.medium]:CREATION_PREVIEWS[this.medium])+'/';if(identities.size)for(const f of this.app.vault.getMarkdownFiles()){if(f.path==='Library/Movies/RESUME_SESSION.md'||!f.path.startsWith(scope)||docs.some(d=>d.path===f.path&&d.before!==undefined))continue;const fm=this.app.metadataCache.getFileCache(f)?.frontmatter;if(fm&&providerIdentities(this.medium,fm).some(id=>identities.has(id)))throw Error('Library: provider item already exists · open it');}
  }
  const operations:WriteOp[]=docs.map(d=>{if(!this.#prepared.has(d)||d.medium!==this.medium||d.target!==this.target||seen.has(d.path))throw Error('Library: document identity needs review');seen.add(d.path);
   if(d.path==='Library/Movies/RESUME_SESSION.md')throw Error('Library: reserved note name');const f=this.app.vault.getFileByPath(d.path),guard=()=>{
    this.approved();
    this.#playlistGuards.get(d)?.();
    // Prepared process documents keep their immutable opening identity while queued and through Undo.
    if(d.before!==undefined&&(f?.path!==d.path||this.app.vault.getFileByPath(d.path)!==f))throw Error('Library: note moved or disappeared');
    return true;
   };
   if(d.before!==undefined){if(!(f instanceof TFile)||this.#identities.get(d)!==f)throw Error('Library: note moved or disappeared');return {kind:'process',file:f,expectedContent:d.before,process:()=>d.content,approved:true,guard};}
   if(f)throw Error('Library: note already exists · open it');
   return {kind:'create',path:d.path,content:d.content,approved:true,guard,verifyPlaylists:this.#playlistGuards.get(d)?.verifyBytes,posterUrl:this.#posters.get(d)};
  });
  return this.#queue.batch(operations,label,presentation);
 }
 async bookChange(file:TFile,before:string,action:{kind:'finish'|'reread'|'edit-finish';draft:FinishDraft}|{kind:'progress';draft:BookProgressDraft},today:string):Promise<CreationDocument>{
  this.live();if(this.medium!=='book'||!file.path.startsWith((this.target==='production'?CREATION_ROOTS.book:CREATION_PREVIEWS.book)+'/'))throw Error('Library: choose a book in this writer’s scope');
  const M=await import('./media-add-writer'),changed=action.kind==='progress'?M.updateBookProgress(before,structuredClone(action.draft),today):action.kind==='reread'?M.rereadBook(before,structuredClone(action.draft),today):action.kind==='edit-finish'?M.editBookFinish(before,structuredClone(action.draft),today):M.completeBook(before,structuredClone(action.draft),today);
  const content=this.target==='production'&&action.kind!=='progress'?reconcileMarkdownGrade(this.app,before,changed,action.kind==='finish'&&!!action.draft.grade):changed;
  const d=Object.freeze({medium:this.medium,target:this.target,path:file.path,productionPath:CREATION_ROOTS.book+'/'+file.name,content,before});this.#prepared.add(d);this.#identities.set(d,file);return d;
 }
 preflightCreationPosters(id:string):Promise<()=>void>{this.live();return this.#queue.preflightCreationPosters(id);}
 preflightSelectedUndo(id:string):Promise<void>{this.live();return this.#queue.preflightSelectedUndo(id);}
 undo(id:string,checkScopedUndo?:()=>void):Promise<void>{this.live();return this.#queue.undo(id,checkScopedUndo);}
 dispose():void{this.disposed=true;this.#queue.dispose();}
}
