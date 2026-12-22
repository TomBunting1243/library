import {playlistDirectory} from './playlist-source';
import {gradeSnapshot, titleGrade} from './title-grade';
import {movieLogLabel} from './movie-log-label';
import {showFailure} from './failure-notice';
import {completionMonth,completionMonthDraft,type CompletionMonth} from './completion-month';
import {tvToday} from './tv-writer';
import {tvSeasonIsComplete} from './tv-model';
import {openHubSection} from './hub-section-commands';
import {hubSectionForKey} from './hub-sections';
import {isDownloaded,paintRowGlyphs} from './poster-signals';
import {MobileModal, sheetFocusResolver} from './mobile-sheet';
import {displayGrade,displayStatus,plainQuickNote,gradeOffered} from './display-format';
import {stringValue} from './lens';
import {undoToast} from './undo-toast';
import {App,Component,setIcon,MarkdownView,HoverPopover,Menu,Modal,Notice,Platform,TFile,type Editor,type MenuItem} from 'obsidian';
import type {ModuleLoader} from './module-loader';
import type {TemplaterCompat} from './templater-compat';
import {commandContext} from './command-context';
import {parseLibraryProtocol,type LibraryProtocolIntent} from './library-protocol';
import {assertWishlistDestination,wishlistDestinationAllowed} from './wishlist';
import {GRADES,type Medium} from './media-lens-schemas';
import {editorMedia,quickSheetMedia,mediaFacts,resumeLine,statusTone,completionContext,type EditorMedia} from './editor-media';
import {QueueJournal,QueuePartialError} from './queue-journal';
import {captureBookBatchScope,type BookBatchScope} from './book-batch-scope';
import {checkCurrentBookFolder,isScopedBookNote,isScopedBookPath} from './book-folder-scope';
import {captureQueueTitle,capturePlaylistEdit,captureMediaWrite,requiresScopedTitle,type MediaEditGuard} from './media-edit-scope';
import type {MediaFolderRevision} from './media-folders';
import {productionTarget} from './production-edits';
import {createImages} from './images';
import {trackingWriteRetired} from './tracking-write-retired';
import {chooseMediaStatus,headerStatusChoices,openPageActions,type HeaderActions} from './page-header-entry';
import {chunkNow,loadChunk} from './module-loader';
type QuickSheetChunk = typeof import('./chunks/quick-sheet');
import {PLAYLIST_ROOTS,playlistRows,reviewTitlePlaylist,toggledPlaylists} from './production-playlists';
import type {LibrarySettings} from './settings';
import type {TvController} from './tv-controller';
import {CM_EDITOR} from './host-seams';
function seasonAction(media:EditorMedia){
 if(!tvSeasonIsComplete(media.fm))return 'season-mark';
 return titleGrade(media.fm)?null:'season-finish';
}
function statusChoices(media:EditorMedia,app?:App,actions?:HeaderActions):string[]{
 return headerStatusChoices(media.kind,media.status,media.kind==='game'&&media.status==='In Progress',actions,app);
}
export function sharedStatuses(media:EditorMedia[],app?:App):string[]{
 // Batch menu entries are destinations only. There is no checked current value.
 return media.length?statusChoices(media[0],app).filter(value=>media.every(item=>
  wishlistDestinationAllowed(app,item.medium,value)&&statusChoices(item,app).includes(value))):[];
}

export function menuLabel(medium:Medium,status=''):string {
 if(medium==='book')return status==='Completed'?'Read again…':'Update progress…';
 if(medium==='game')return status==='In Progress'?'Log session…':status==='Completed'?'Play again…':'Start playing…';
 return status==='Completed'?'Log rewatch…':'Log watch…';
}
export function plexURL(media:EditorMedia,server:string):string|null {const key=stringValue(media.fm.plex_rating_key??'');if(!/^\d+$/u.test(key))return null;let url:URL;try{url=new URL(server);}catch{return null;}if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null;url.pathname='/web/index.html';url.search='';url.hash='!/details?key='+encodeURIComponent('/library/metadata/'+key);return url.href;}
export function linkAtCursor(editor:Editor):string|null {const pos=editor.getCursor(),line=editor.getLine(pos.line);for(const m of line.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/gu))if(pos.ch>=m.index&&pos.ch<=m.index+m[0].length)return m[1].split('#')[0];return null;}
export function renderMediaCard(root:HTMLElement,media:EditorMedia,images:ReturnType<typeof createImages>,now=Date.now(),openNote?:()=>void):void {
 root.classList.add('library-media-card');root.classList.toggle('is-reading',media.kind==='article');const cover=root.createEl('a',{cls:'library-media-card-cover',attr:{href:media.file.path}}),src=images.display(media.fm.Cover??media.fm.Poster??media.fm.poster_url,'card',media.file.path);
 if(media.kind==='article')cover.remove();
 if(src&&media.kind!=='article'){const img=cover.createEl('img',{attr:{src,alt:'',width:'72',height:'108'}});img.addClass('library-media-card-image');img.onerror=()=>img.remove();}
 const body=root.createDiv({cls:'library-media-card-body'}),title=body.createEl('a',{cls:'library-media-card-title',text:media.title,attr:{href:media.file.path}});if(media.year)title.createSpan({cls:'library-media-card-year',text:media.year});

 for(const link of [cover,title]){link.dataset.href=media.file.path;link.onclick=event=>{if(openNote){event.preventDefault();openNote();}};}
 body.createDiv({cls:'library-media-card-meta',text:mediaFacts(media)});const chips=root.ownerDocument.defaultView!.createDiv();chips.className='library-media-card-chips';
 if(media.status)chips.createSpan({cls:'library-status library-status-'+statusTone(media.status),text:displayStatus(media.status,media.medium)});const grade=media.kind==='article'?'':stringValue(media.fm.Rating??'');if(GRADES.includes(grade))chips.createSpan({cls:'library-grade',text:displayGrade(grade)});if(media.kind!=='article'&&media.fm.Favorite===true)chips.createSpan({cls:'library-media-card-heart',text:'♥'}).createSpan({cls:'library-link-status-text',text:'Favourite'});paintRowGlyphs(chips,{favorite:false,downloaded:isDownloaded(media.fm,media.medium)});if(chips.childNodes.length)body.append(chips);
 const context=(cls:string,icon:string,text:string)=>{if(!text)return;const line=body.createDiv({cls:'library-media-card-context '+cls}),mark=line.createSpan({cls:'library-media-card-context-icon'});mark.setAttribute('aria-hidden','true');setIcon(mark,icon);line.createSpan({text});};
 context('library-media-card-resume','play',resumeLine(media,now));context('library-media-card-history','clock',completionContext(media));
 const quick=plainQuickNote(media.fm['Quick Note']);if(quick)root.createDiv({cls:'library-media-card-note'}).createDiv({cls:'library-media-card-note-text',text:quick});
}
/** Per-menu ordering seam: native sort still owns separators, submenus and rendering. */
export function prepareLibraryMenu(menu:Menu):void {
 const host=menu as Menu&{sort?:()=>void;sections?:string[];items?:Array<{section?:string}>;libraryOrderPrepared?:boolean};
 if(!host.sort||!host.sections||!host.items||host.libraryOrderPrepared)return;host.libraryOrderPrepared=true;
 const nativeSort=host.sort;host.sort=function(){
  host.sort=nativeSort;const sections=[...new Set([...host.sections!,...host.items!.map(item=>item.section??'')])],library=sections.filter(s=>s.startsWith('library-')),danger=sections.filter(s=>/^(?:danger|delete)(?:\.|$)/u.test(s));
  host.sections!.splice(0,host.sections!.length,...sections.filter(s=>!library.includes(s)&&!danger.includes(s)),...library,...danger);nativeSort.call(host);
 };
}

export class EditorSurfaces extends Component {
 private journal:QueueJournal;private disposed=false;private busy=false;private cards=new Set<Modal>();private popovers=new Set<HoverPopover>();private hoverParent={hoverPopover:null as HoverPopover|null};readonly images;
 constructor(private app:App,_modules:ModuleLoader,private compat:TemplaterCompat,private ready:()=>Promise<boolean>,_settings:()=>LibrarySettings,_tv?:TvController){super();this.images=createImages(app);this.journal=new QueueJournal(app,()=>!this.disposed);this.register(()=>{this.disposed=true;this.journal.dispose();this.closeCard();for(const modal of this.cards)modal.close();this.cards.clear();});}
 /** The registered editor reuses the active title's production actions. */
 kindOf:(file:TFile)=>string=file=>editorMedia(this.app,file)?.kind??'';
 production:(file:TFile)=>HeaderActions|null=()=>null;
 scopedTvEpisode?:(file:TFile)=>{actions:HeaderActions;active():boolean}|null;
 /** The Book runtime's reader tracks revisions of all configured media folders. */
 bookFolders?:()=>MediaFolderRevision;
 private bulkMedia(file:TFile):EditorMedia|null{
  if(this.bookFolders&&isScopedBookNote(this.app.metadataCache.getFileCache(file)?.frontmatter??{})) {
   const media=quickSheetMedia(this.app,file,'book');if(media?.medium)return {...media,medium:media.medium};
  }
  return editorMedia(this.app,file);
 }
 private live(file:TFile):HeaderActions|null{return !trackingWriteRetired(this.app,file,this.kindOf(file))?this.production(file):null;}
 private marked(file:TFile):boolean{
  return Object.hasOwn(this.app.metadataCache.getFileCache(file)?.frontmatter??{},'jack_preview_of');
 }
 /** Retain the selection when offering the action, before a menu or sheet can outlive it. */
 private captureAction(file:TFile,kind=this.kindOf(file)){
  const path=file.path;
  const edit=kind==='playlist'?capturePlaylistEdit(this.app,file,this.bookFolders)
   :this.bookFolders?captureQueueTitle(this.app,file,this.bookFolders):captureMediaWrite(this.app,file);
  const book=kind==='book'&&this.bookFolders;
  const bookScope=book?captureBookBatchScope(this.app.vault,this.bookFolders,()=>!this.disposed)?.folder:undefined;
  const active:MediaEditGuard=(fresh,source)=>{
   if(this.disposed||file.path!==path||this.app.vault.getFileByPath(path)!==file||!edit(fresh,source)
    ||this.marked(file)||this.kindOf(file)!==kind||trackingWriteRetired(this.app,file,kind))return false;
   if(!book)return true;
   if(!bookScope||!isScopedBookPath(path,bookScope)||fresh&&!isScopedBookNote(fresh))return false;
   try{checkCurrentBookFolder(this.app.vault,bookScope);return true;}
   catch{return false;} // A stale or replaced Books folder revokes this offer.
  };
  return {active,bookScope};
 }
 private batchScope(files:TFile[]):BookBatchScope|undefined{
  if(!this.bookFolders)return;
  const guards=files.map(file=>this.captureAction(file).active);
  return captureBookBatchScope(this.app.vault,this.bookFolders,()=>!this.disposed&&guards.every(guard=>guard()));
 }
 private groupTarget(file:TFile,books:BookBatchScope):boolean{
  if(requiresScopedTitle(file.path,this.bookFolders)||this.marked(file))return false;
  const media=this.bulkMedia(file);
  if(!media||media.kind==='tv-season'||media.kind==='tv-episode')return false;
  return productionTarget(file)||Boolean(books.folder&&isScopedBookPath(file.path,books.folder)
   &&isScopedBookNote(this.app.metadataCache.getFileCache(file)?.frontmatter??{}));
 }
 private async run(action:()=>Promise<unknown>,active?:()=>boolean):Promise<void>{
  if(this.busy||this.disposed||active?.()===false)return;
  this.busy=true;
  try{
   const ready=await this.ready();
   if(this.disposed||active?.()===false)return;
   if(!ready)throw new Error('Library is still loading');
   await action();
  }catch(error){showFailure(error);}finally{this.busy=false;}
 }
 private submenu(item:MenuItem):Menu|null{const host=item as MenuItem&{setSubmenu?:()=>Menu};return typeof host.setSubmenu==='function'?host.setSubmenu():null;}
 fileMenu(menu:Menu,file:TFile):void {
 const live=this.live(file),kind=live?.folderPersonal?.kind??this.kindOf(file),{active:admitted}=this.captureAction(file);
 const active=()=>admitted()&&(live?.folderPersonal?.active()??true);
 if(!active())return;
 const native=editorMedia(this.app,file),media=native?.kind===kind?native:null;
 if(!live||!kind||kind.startsWith('awards-'))return;
 prepareLibraryMenu(menu);
 menu.addItem(item=>item.setSection('library-actions').setTitle('Quick actions…').setIcon('zap').onClick(()=>{if(active())this.quickSheet(file);}));
 if(!media)return;
 menu.addSeparator();
 const shownGrade=titleGrade(media.fm),expectedGrade=gradeSnapshot(this.app,file,media.kind);
 const run=(action:()=>Promise<unknown>)=>this.run(action,active);
 const setStatus=(value:string)=>run(()=>{
  if(media.kind==='game'||value==='Wishlist'){
   if(media.status===value)return Promise.resolve();
   assertWishlistDestination(this.app,media.kind,value,media.status);
   const fresh=editorMedia(this.app,file),actions=this.live(file);
   if(fresh?.kind!==media.kind||fresh.status!==media.status||Boolean(live)!==Boolean(actions)||!statusChoices(fresh,this.app,actions??undefined).includes(value))throw Error('The title or available statuses changed. Reopen the menu.');
  }
  return chooseMediaStatus(live,file,media.kind,media.status,value,this.app);
 });
 const rate=(grade:string|undefined)=>run(()=>live.rate(file,grade,shownGrade,expectedGrade));
 const tvChild=media.kind==='tv-season'||media.kind==='tv-episode';
 if(!live.folderPersonal){
  if(tvChild||media.kind==='tv-show'){
   const add=(route:string,label:string,icon:string)=>{
    if(!live?.supports?.('tv:'+route,media.kind))return;
    menu.addItem(item=>item.setSection('library-actions').setTitle(label).setIcon(icon).onClick(()=>run(async()=>{
     if(route==='season-mark'||route==='season-finish'){
      const fresh=editorMedia(this.app,file);
      if(fresh?.kind!=='tv-season'||seasonAction(fresh)!==route)throw new Error('The season changed · reopen the menu');
     }
     return live.tv(route,file,active);
    })));
   };
   if(media.kind==='tv-show')add('log-next','Log next episode…','check-circle');
   else if(media.kind==='tv-season'){
    const primary=seasonAction(media);
    if(primary)add(primary,primary==='season-finish'?'Finish season…':'Mark season watched…','check-check');
    add('review-pick','Review episode…','notebook-pen');
   }else{
    const watched=Boolean(media.fm['Date Watched'])||media.fm.Completed===true;
    add(watched?'unwatched':'watched',watched?'Mark episode unwatched':'Mark episode watched','check');
    add('review','Review episode…','notebook-pen');
   }
  }else{
   const label=media.medium==='movie'?movieLogLabel(this.app,file,media.status,media.fm)
    :menuLabel(media.medium,media.status);
   menu.addItem(item=>item.setSection('library-actions').setTitle(label).setIcon('check-circle').onClick(()=>run(()=>this.liveLog(live,file,media))));
  }
 }
 const choices=statusChoices(media,this.app,live??undefined);
 if(choices.length&&!live?.folderPersonal&&(!tvChild||!live||live.supports?.('setStatus',media.kind)))menu.addItem(item=>{
  item.setSection('library-actions').setTitle('Set status').setIcon('circle-dot');
  const fill=(sub:Menu)=>{for(const value of statusChoices(media,this.app,live))sub.addItem(row=>row.setTitle(displayStatus(value,media.medium)).setChecked(value===media.status).onClick(()=>setStatus(value)));};
  const sub=this.submenu(item);
  if(sub)fill(sub);
  else item.onClick(()=>{if(!active())return;const fallback=new Menu();fill(fallback);fallback.showAtPosition({x:0,y:0});});
 });
 if(gradeOffered(media.kind,media.status,shownGrade,media.fm)&&(!live?.supports||live.supports('rate',media.kind)))menu.addItem(item=>{item.setSection('library-actions').setTitle('Grade').setIcon('star');const fill=(sub:Menu)=>{for(const grade of GRADES)sub.addItem(row=>row.setTitle(displayGrade(grade)).setChecked(grade===shownGrade).onClick(()=>rate(grade)));if(shownGrade){sub.addSeparator();sub.addItem(row=>row.setTitle('Clear grade').onClick(()=>rate(undefined)));}};const sub=this.submenu(item);if(sub)fill(sub);else item.onClick(()=>{if(!active())return;const fallback=new Menu();fill(fallback);fallback.showAtPosition({x:0,y:0});});});


 const can=(name:string)=>!!live&&(!live.supports||live.supports(name,media.kind));
 if(live&&can('favorite')){const on=media.fm.Favorite===true;menu.addItem(item=>item.setSection('library-actions').setTitle('Favourite').setIcon('heart').setChecked(on).onClick(()=>run(()=>live.favorite ? live.favorite(file,!on) : live.change(file,front=>{front.Favorite=!on;},on?'Removed from favourites':'Added to favourites'))));}
 if(live&&can('note:note'))menu.addItem(item=>item.setSection('library-actions').setTitle('Quick note…').setIcon('sticky-note').onClick(()=>run(()=>live.noteControls(file,'note'))));
 // The playlist flow runs on the open note (its writer is the vault's command), so from a card it opens the title first.
 if(live&&can('playlist'))menu.addItem(item=>item.setSection('library-actions').setTitle('Add to playlist…').setIcon('list-plus').onClick(()=>run(async()=>{if(this.app.workspace.getActiveFile()!==file){const leaf=this.app.workspace.getLeaf('tab');await leaf.openFile(file);if(!active())return;this.app.workspace.setActiveLeaf(leaf,{focus:true});}if(active())return live.addToPlaylist(file);})));
 }
 filesMenu(menu:Menu,files:TFile[]):void {
  if(files.length<2)return;const media=files.map(file=>this.bulkMedia(file));if(media.some(item=>!item))return;
  const items=media as EditorMedia[],statuses=sharedStatuses(items,this.app);if(!statuses.length)return;
  const targets=files.map(file=>file.path),books=this.batchScope(files);
  if(!books||!books.active()||files.some(file=>!this.groupTarget(file,books)))return;
  prepareLibraryMenu(menu);menu.addSeparator();menu.addItem(item=>{
   item.setSection('library-actions').setTitle(`Set status for ${files.length} notes${new Set(items.map(m=>m.medium)).size>1?' (mixed media)':''}`).setIcon('circle-dot');
   const sub=this.submenu(item);
   if(sub)for(const value of statuses)sub.addItem(row=>row.setTitle(displayStatus(value,items.every(m=>m.medium==='movie')?'movie':'')).onClick(()=>this.run(()=>this.setStatus(files,value,books,targets,items.map(item=>item.medium)),books?.active)));
  });
 }
 urlMenu(menu:Menu,url:string):void {try{parseLibraryProtocol({do:'add',url});}catch{return;}prepareLibraryMenu(menu);menu.addSeparator();menu.addItem(item=>item.setSection('library-actions').setTitle('Add to Library…').setIcon('plus-circle').onClick(()=>this.run(()=>this.dispatch({do:'add',url}))));}
 async setStatus(files:TFile[],value:string,books:BookBatchScope|undefined=files.length>1?this.batchScope(files):undefined,paths=files.map(file=>file.path),expectedMedia?: readonly string[]):Promise<unknown>{
  if(this.disposed||files.some((file,i)=>file.path!==paths[i]||this.app.vault.getFileByPath(paths[i])!==file))throw Error('The note moved');
  if(books&&(!books.active()||files.some(file=>!this.groupTarget(file,books))))throw Error('Library: the selection changed · reopen the menu');
  if(files.length===1&&this.bookFolders&&this.kindOf(files[0])==='book'&&this.captureAction(files[0]).active()){
   const actions=this.live(files[0]);
   if(!actions?.scopedBook)throw new Error('Book controls are unavailable');
   assertWishlistDestination(this.app,'book',value);
   return actions.setStatus(files[0],value);
  }
  if(files.length<2||!books||!this.bookFolders)throw new Error('This action is unavailable for this note.');
  const media=files.map(file=>this.bulkMedia(file));
  if(value==='Wishlist')for(const item of media)if(item)assertWishlistDestination(this.app,item.medium,value);
  if(media.some(m=>!m)||!sharedStatuses(media as EditorMedia[],this.app).includes(value))throw new Error('status unavailable');
  const label=`${files.length} notes → ${displayStatus(value,media.every(m=>m?.medium==='movie')?'movie':'')}`;
  try{
   const changes=files.map((file,i)=>({file,status:value,expectedPath:paths[i],expectedMedium:expectedMedia?.[i]??media[i]?.medium}));
   const result=await this.journal.setStatuses(changes,books);
   if(result.changed)this.groupNotice(label,result.id);
   return result;
  }catch(error){if(error instanceof QueuePartialError)this.groupNotice(`${error.remaining} notes changed · newer edits preserved`,error.undoId);throw error;}
 }
 private groupNotice(label:string,id:string){undoToast(label,()=>this.journal.undo(id).catch(()=>{throw new Error('Undo unavailable · newer edits preserved');}));}
 /** Fallback callbacks do not own title edits. Each production bridge supplies its own. */
 rate(_file:TFile,_grade:string|undefined):Promise<never>{return Promise.reject(new Error('Grading is unavailable for this note.'));}
 log(_file:TFile):Promise<never>{return Promise.reject(new Error('Logging is unavailable for this note.'));}


 quickSheetDeps(file:TFile):Omit<import('./quick-sheet-modal').QuickSheetDeps,'returnFocus'|'focus'|'closed'>|null{if(this.disposed)return null;
  const {active:allowed,bookScope}=this.captureAction(file);
  if(!allowed())return null;
  const scoped=file.path.startsWith('Library/')&&!requiresScopedTitle(file.path,this.bookFolders)?null:this.scopedTvEpisode?.(file),live=scoped?.actions??this.live(file);
  const kind=scoped?'tv-episode':live?.folderPersonal?.kind??this.kindOf(file),media=quickSheetMedia(this.app,file,kind);if(!live||!media||kind.startsWith('awards-'))return null;
  const active:MediaEditGuard=(fresh,source)=>allowed(fresh,source)&&(scoped?.active()??true)&&(live.folderPersonal?.active()??true);
  if(!active())return null;
  const medium=media.medium;
  const tvAction=kind==='tv-show'?'log-next':kind==='tv-season'?'review-pick':kind==='tv-episode'?'review':null;
  const primary=!medium||scoped||live.folderPersonal?null:tvAction
   ?live.supports?.('tv:'+tvAction,kind)?{whenUnfinished:true,label:()=>tvAction==='log-next'?'Log next episode…':'Review episode…',run:()=>this.run(()=>live.tv(tvAction,file,active),active)}:null
   :{label:(status:string)=>menuLabel(medium,status),run:()=>this.run(()=>live.scopedBook?live.noteControls(file,'reread'):this.logTitle(file),active)};
  // Add uses the header's guarded picker. Existing membership toggles keep their own writer and Undo.
  const playlistRoot=medium==='tv'
   ?kind==='tv-show'&&live.playlistMembership?live.tvPlaylistRoot:undefined
   :medium==='book'&&bookScope?playlistDirectory('book',bookScope.path):medium?PLAYLIST_ROOTS[medium]:undefined;
  const name=(p:TFile)=>{const t=this.app.metadataCache.getFileCache(p)?.frontmatter?.Title as unknown;return typeof t==='string'&&t.trim()?t.trim():p.basename;};
  const member=async(target:TFile,playlist:TFile,on:boolean)=>{
   if(target!==file||!active()||!medium)return;
   if(live.playlistMembership)return live.playlistMembership(target,playlist,on);
   const check=await reviewTitlePlaylist(this.app,playlist,medium);
   if(!active())return;
   return live.change(target,fm=>{check();fm.Playlists=toggledPlaylists(this.app,target,playlist,on,fm);},on?`${media.title} → ${name(playlist)}`:`${media.title} · out of ${name(playlist)}`);
  };
  const playlists=!scoped&&!live.folderPersonal&&medium&&playlistRoot&&(!live.supports||live.supports('playlist',kind))?{
   list:(target:TFile)=>Promise.resolve(playlistRows(this.app,target,medium,playlistRoot)),
   refreshOn:(changed:TFile)=>changed.path.startsWith(playlistRoot+'/')
    ||medium==='book'&&changed.path.startsWith(PLAYLIST_ROOTS.book+'/'),
   toggle:(target:TFile,path:string,on:boolean,expected:TFile|null)=>{
    const playlist=this.app.vault.getFileByPath(path);
    if(!playlist||playlist!==expected)throw new Error('That playlist moved');
    return member(target,playlist,on);
   },
   add:async(target:TFile)=>{if(target===file&&active())return live.addToPlaylist(target);},
  }:undefined;
  return {app:this.app,file,kind,live:active,runtimeActive:()=>!this.disposed,bookScope:live.scopedBook?bookScope:undefined,allowDelete:!scoped&&!live.folderPersonal,actions:live,images:this.images,primary,playlists};
 }
 quickSheet(file:TFile,options?:{focus?:'plain'|'grade'|'status';closed?:()=>void}):void {
  if(this.disposed)return;const shared=this.quickSheetDeps(file);if(!shared){new Notice('Open the note to change it');return;}
  const returnFocus=sheetFocusResolver(this.app.workspace.containerEl.ownerDocument.activeElement as HTMLElement|null);
  const deps={...shared,returnFocus,...options},now=chunkNow<QuickSheetChunk>('quick-sheet');
  const open=(chunk:QuickSheetChunk)=>{if(!shared.live?.())return;let sheet:ReturnType<QuickSheetChunk['openQuickSheet']>=null;sheet=chunk.openQuickSheet({...deps,closed:()=>{if(sheet)this.cards.delete(sheet);options?.closed?.();}});if(sheet){if(this.disposed)sheet.close();else this.cards.add(sheet);}};
  if(now){open(now);return;}
  void loadChunk<QuickSheetChunk>('quick-sheet').then(open).catch(()=>{if(shared.live?.())new Notice('Library is still loading · try again in a moment');});}
 /** Shared primary for the Quick sheet and the note-free picker. */
 async logTitle(file:TFile):Promise<unknown>{const {active}=this.captureAction(file);if(!active())return;const media=editorMedia(this.app,file),live=this.live(file);if(!media||!live)throw new Error('Title unavailable');if(media.medium==='movie'&&media.status==='Completed'&&this.app.workspace.getActiveFile()!==file){const leaf=this.app.workspace.getLeaf('tab');await leaf.openFile(file);if(!active())return;this.app.workspace.setActiveLeaf(leaf,{focus:true});}if(active())return this.liveLog(live,file,media);}
 /** Month entry has a dedicated completion port; never progress, Start or global Log. */
 get completionMonthAvailable():boolean{return this.completionMonthFor('movie')||this.completionMonthFor('book');}
 /** One completion port per medium; a medium without its own port never borrows another's. */
 completionMonthFor(medium:CompletionMonth['medium']):boolean{if(this.disposed)return false;if(medium==='movie')return Boolean(this.movieCompletion)&&(!this.movieCompletionReady||this.movieCompletionReady());if(medium==='book')return Boolean(this.bookCompletion)&&(!this.bookCompletionReady||this.bookCompletionReady());return false;}
 async completeMonth(file:TFile,context:CompletionMonth):Promise<unknown>{
 const snapshot=completionMonth(context.medium,context.month,context.label),path=file.path,medium=snapshot?.medium,portOf=()=>medium==='movie'?this.movieCompletion:medium==='book'?this.bookCompletion:undefined,port=portOf();
 const check=()=>{const media=editorMedia(this.app,file);if(this.disposed||!snapshot||(medium!=='movie'&&medium!=='book')||!completionMonthDraft(snapshot,tvToday())||!(path.startsWith('Library/')||medium==='book'&&this.live(file)?.scopedBook)||file.path!==path||this.app.vault.getFileByPath(path)!==file||media?.medium!==medium||!this.completionMonthFor(medium)||!port||portOf()!==port)throw new Error(medium==='book'?'Book logging is unavailable':'Movie logging is unavailable');};
 check();if(!await this.ready())throw new Error('Library is still loading');check();
 // Each medium's adapter revalidates history/bytes and owns its guarded Save/Undo.
 return port!(file,snapshot!);
 }
 /** Production logging uses a guarded sheet even when note widgets are hidden. */
 private liveLog(actions:HeaderActions,file:TFile,media:EditorMedia):Promise<unknown>{
 if(media.medium==='book')return actions.noteControls(file,media.status==='Completed'?'reread':'progress');
 if(media.medium==='game')return actions.game(file,media.status==='In Progress'?'session':'start');
 if(media.medium==='movie')return actions.log(file);
 const route=media.kind==='tv-show'?'log-next':media.kind==='tv-season'?'season-mark':'review';
 if(!actions.supports?.('tv:'+route,media.kind))throw new Error('TV logging is unavailable for this note');
 return actions.tv(route,file,this.captureAction(file).active);
 }
 async actions(file:TFile):Promise<void>{
  const {active}=this.captureAction(file);
  if(!active()||!this.live(file))throw Error('This action is unavailable for this note.');
  const leaf=this.app.workspace.getLeavesOfType('markdown').find(l=>(l.view as MarkdownView).file===file)??this.app.workspace.getLeaf('tab');
  await leaf.openFile(file);
  const view=leaf.view as MarkdownView;
  if(!active()||view.file!==file)return;
  this.app.workspace.setActiveLeaf(leaf,{focus:true});
  for(let i=0;i<60;i++){
   if(!active()||leaf.view!==view||view.file!==file||this.bookFolders&&this.app.workspace.getActiveFile()!==file)return;
   if(openPageActions(view.containerEl,file))return;
   await new Promise<void>(resolve=>window.setTimeout(resolve,25));
  }
  throw Error('The header is not ready; reopen this title');
 }
 /** Ceremony rows and genre links use Add's own picker and writer. */
 async openMovieAdd(title:string):Promise<void>{return this.openAdd('movie',title);}
 async openAdd(...[medium,seed]:['movie'|'tv'|'game',string]|['movie',{name:import('./movie-genre').MovieGenre;current:()=>boolean}]):Promise<void>{
  const active=()=>!this.disposed&&(typeof seed==='string'||seed.current());
  if(!await this.ready()||this.disposed){if(typeof seed==='string')new Notice('Library is still loading · open the link again in a moment');return;}
  if(!active())return;
  try{
   const tp=commandContext(await this.compat.create('mediaAddLens',null),()=>!this.disposed),entry=tp.user.mediaAddLens;
   if(!active())return;
   if(typeof entry!=='function')throw new Error('add sheet unavailable');
   await entry(tp,typeof seed==='string'?{medium,initialSearch:seed}:{medium,initialMode:'local',initialGenre:{name:seed.name,current:active}});
  }catch(error){if(active())showFailure(error);}
 }
 async dispatch(input:Record<string,string>, vaultName?:()=>string):Promise<void>{
 let intent:LibraryProtocolIntent;
 try {
  const params={...input};delete params.action;
  intent=parseLibraryProtocol(params,params.vault===undefined?undefined:vaultName?.());
 } catch {
  new Notice('Library couldn’t open that link · it isn’t a Library link');return;
 }
 const hub=intent.action==='hub'?hubSectionForKey(intent.hub,intent.section):undefined;
 const active=()=>!this.disposed;
 // Action links must not re-resolve a replacement at the same path while awaiting readiness.
 const target='path' in intent?this.app.vault.getFileByPath(intent.path):undefined;
 if(target===null){new Notice('Library couldn’t open that link · the note is gone');return;}
 if(target&&!this.bookFolders)return;
 const current=target&&this.captureAction(target).active;
 if(current&&!current())return;
 if(!await this.ready()||this.disposed){new Notice('Library is still loading · open the link again in a moment');return;}
 if(current&&!current())return;
 if(intent.action==='hub'){await openHubSection(this.app,hub!,active);return;}
 if(intent.action==='now'){await this.openNow?.();return;}
 if(intent.action==='log-any'){this.openLog?.();return;}
 if(intent.action==='search'){this.openSearch?.(intent.query);return;}
 if(intent.action==='add'){const tp=commandContext(await this.compat.create('mediaAddLens',null),()=>!this.disposed),entry=tp.user.mediaAddLens;if(typeof entry!=='function')throw new Error('add sheet unavailable');await entry(tp,{medium:intent.medium??intent.link.medium??'movie',targetStatus:intent.status??undefined,pasted:intent.url,initialSearch:intent.url});return;}
 const file=target??this.app.vault.getFileByPath(intent.path);if(!file||!editorMedia(this.app,file)){new Notice('Library couldn’t open that link · the note is gone');return;}if(intent.action==='quick'){this.quickSheet(file);return;}if(intent.action==='open'){await this.app.workspace.getLeaf('tab').openFile(file);return;}if(intent.action==='rate'||intent.action==='status'){await this.chipMenu(file,intent.action==='rate'?'is-grade':'is-status');return;}
 try{if(intent.action==='actions')await this.actions(file);else await this.logTitle(file);}catch(error){new Notice('Library couldn’t open that link · '+(error instanceof Error?error.message:'try again'));}
 }

 openNow?:()=>Promise<void>;

 openLog?:()=>void;
 /** Optional completion-only movie capability. No global fallback when absent. */
 movieCompletion?: (file:TFile,context:CompletionMonth)=>Promise<unknown>;
 movieCompletionReady?:()=>boolean;
 /** FR001 book: completion-only (Log finished or Read again); no progress/Start fallback. */
 bookCompletion?: (file:TFile,context:CompletionMonth)=>Promise<unknown>;
 bookCompletionReady?:()=>boolean;
 openCompletionMonth?:(context:CompletionMonth)=>void;
 openSearch?:(query:string)=>void;

 private async chipMenu(file:TFile,chip:'is-grade'|'is-status'):Promise<void>{
  const {active}=this.captureAction(file);
  const scoped=file.path.startsWith('Library/')?null:this.scopedTvEpisode?.(file);
  if(!scoped&&!this.live(file))return;
  if(!active()||scoped?.active()===false)return;
  const leaf=this.app.workspace.getLeaf('tab');
  await leaf.openFile(file);
  const view=leaf.view as MarkdownView;
  const current=()=>active()&&scoped?.active()!==false&&leaf.view===view&&view.file===file&&this.app.workspace.getActiveFile()===file;
  for(let i=0;i<40;i++){
   if(!current())return;
   const el=view.containerEl.querySelector<HTMLElement>(`.library-header .library-header-chip.${chip}`);
   if(el){el.click();return;}
   await new Promise(r=>window.setTimeout(r,100));
  }
  if(current())new Notice('Library couldn’t open that link · this note has no '+(chip==='is-grade'?'grade':'status')+' to set');
 }
 closeCard():void {for(const popover of [...this.popovers]){const host=popover as HoverPopover&{hide?:()=>void};if(host.hide)host.hide();else{popover.hoverEl.remove();popover.unload();}}this.popovers.clear();this.hoverParent.hoverPopover=null;}
 showCard(editor:Editor,file:TFile):boolean {const link=linkAtCursor(editor),target=link?this.app.metadataCache.getFirstLinkpathDest(link,file.path):null,media=target&&editorMedia(this.app,target);
 if(!target||!media||!this.bookFolders)return false;
 const {active}=this.captureAction(target);
 if(!active())return false;
 const open=()=>{if(active())void this.app.workspace.openLinkText(media.file.path,file.path,false);};
 if(Platform.isMobile){const images=this.images,cards=this.cards;class Card extends MobileModal{onOpen(){this.modalEl.addClass('library-card-sheet','library-ui');this.contentEl.empty();renderMediaCard(this.contentEl.createDiv(),media!,images,Date.now(),()=>{open();this.close();});}onClose(){this.contentEl.empty();cards.delete(this);}}const modal=new Card(this.app);this.cards.add(modal);modal.open();}
 else{this.closeCard();const target=this.app.workspace.getActiveViewOfType(MarkdownView)?.containerEl.querySelector<HTMLElement>(CM_EDITOR)??null,coords=(editor as Editor&{coordsAtPos?:(position:ReturnType<Editor['getCursor']>)=>{left:number;bottom:number}|null}).coordsAtPos?.(editor.getCursor());const popover=new HoverPopover(this.hoverParent,target,0,coords?{x:coords.left,y:coords.bottom}:null);popover.hoverEl.addClass('library-card-popover');this.popovers.add(popover);popover.register(()=>this.popovers.delete(popover));renderMediaCard(popover.hoverEl.createDiv(),media,this.images,Date.now(),()=>{open();this.closeCard();});const host=popover as HoverPopover&{setIsFocused?:(value:boolean)=>void};host.setIsFocused?.(true);const doc=popover.hoverEl.ownerDocument;popover.registerDomEvent(doc,'keydown',event=>{if(event.key==='Escape')this.closeCard();});popover.registerDomEvent(doc,'pointerdown',event=>{if(!popover.hoverEl.contains(event.target as Node))this.closeCard();});}
 return true;
 }
}
