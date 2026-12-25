import {gradeSnapshot, titleGrade} from './title-grade';
import {mediaPage,pageGroups,type PageItem} from './note-page-actions';
import {stringValue} from './lens';
import {tvSeasonIsComplete} from './tv-model';
import {movieLogLabel,movieVersion,recordMovieTable} from './movie-log-label';
import {tvToday} from './tv-writer-core';
import {canLogFirstBookFinish} from './book-signals-core';
import {showFailure} from './failure-notice';
import {NotePicker,type PickerRow} from './note-picker';



import {MarkdownView,Notice,type App,type Plugin,type TFile} from 'obsidian';
import {displayGrade,displayStatus,gradeOffered} from './display-format';
import {editorMedia,type EditorMedia} from './editor-media';
import {GRADES} from './media-lens-schemas';
import {resolveFrontmatter, resolveProperty} from './props';
import {trackingWriteRetired} from './tracking-write-retired';
import {isReservedHubPath} from './hub-ownership';
import {captureMediaWrite,capturePlaylistEdit,requiresScopedTitle} from './media-edit-scope';
import type {MediaFolderRevision} from './media-folders';
import {assertWishlistDestination} from './wishlist';
import {chooseMediaStatus,hasPageActions,headerStatusChoices,openPageActions,type HeaderActions} from './page-header-entry';

export interface NoteCommandPorts {
 live():boolean;
 highlight?(file:TFile,active:()=>boolean):Promise<void>;
 review?(file:TFile):(()=>Promise<unknown>)|null;
 folder?(file:TFile):{label:string;run:()=>Promise<unknown>}|null|undefined;
 tv?(file:TFile,action:string):(()=>Promise<unknown>)|null;
 tvSeason?(file:TFile):HeaderActions|null;
 tvShow?(file:TFile):HeaderActions|null;
 seriesId?(file:TFile):unknown;
 art?(file:TFile,kind:string,role:'poster'|'banner'):Promise<boolean>;
 downloadPoster?(file:TFile,kind:string,active:()=>boolean):(()=>Promise<void>)|null;
 readMediaFolders?:()=>MediaFolderRevision;
 production(file:TFile):HeaderActions|null;
 admitBook?(file:TFile):boolean;
 scopedTvEpisode?(file:TFile):{actions:HeaderActions;active():boolean}|null;
 kindOf(file:TFile):string;
 quickSheet(file:TFile):void;
}
interface NoteContext {scopedTv:boolean;pageOnly:boolean;refresh():NoteContext|null;poster?:()=>Promise<void>;review?:()=>Promise<unknown>;app:App;ports:NoteCommandPorts;file:TFile;kind:string;actions:HeaderActions;fm:Record<string,unknown>;media:EditorMedia|null;active:()=>boolean;}
interface NoteCommand {id:string;name:string;icon:string;applies(note:NoteContext):boolean;run(note:NoteContext):unknown;}

const fail=(error:unknown)=>showFailure(error,'Couldn’t do that · try again');
const can=(note:NoteContext,name:string)=>note.actions.supports?.(name,note.kind)===true;
// A legacy selected show without personal fields grants only the playlist command alongside Page actions.
function available(note:NoteContext,command:NoteCommand):boolean{
 if(!note.pageOnly||command.id==='note-page-actions'||command.id==='note-download-poster')return command.applies(note);
 if(note.kind==='tv-show')return command.id==='note-add-to-playlist'&&command.applies(note);
 if(note.kind!=='tv-season')return false;
 if(command.id==='note-grade')return typeof note.actions.rate==='function'&&command.applies(note);
 if(command.id==='note-toggle-favourite')return typeof note.actions.favorite==='function'&&command.applies(note);
 return false;
}
function displayedGrade(note:NoteContext):string{
 return titleGrade(note.fm);
}
const frontmatter=(app:App,file:TFile):Record<string,unknown>=>app.metadataCache.getFileCache(file)?.frontmatter??{};
const title=(note:NoteContext)=>note.media?.title??note.file.basename;
const statusChoices=(note:NoteContext)=>{const status=note.media?.status??'';return headerStatusChoices(note.kind,status,note.kind==='game'&&status==='In Progress',note.actions,note.app);};
function picker(note:NoteContext,placeholder:string,rows:PickerRow[],write:(value:string|undefined)=>Promise<unknown>):void{
 new NotePicker(note.app,placeholder,rows,row=>{
  if(row.on)return;
  if(!note.active()){new Notice('That note moved');return;}
  void Promise.resolve().then(()=>note.active()?write(row.value):undefined).catch(fail);
 }).open();
}

// One toggle at a time per note, each from the note as it then stands: the bridge compares against the metadata cache, so a second press on a stale cache would be lost.
const toggles=new Map<string,Promise<unknown>>();
function isFavourite(app:App,file:TFile,bound:boolean):boolean {
 const fm=frontmatter(app,file);return (bound?resolveProperty(fm,'Favorite').value:fm.Favorite)===true;
}
async function favouriteHolds(app:App,file:TFile,on:boolean,bound:boolean):Promise<void>{for(let i=0;i<40&&isFavourite(app,file,bound)!==on;i++)await new Promise(resolve=>window.setTimeout(resolve,50));}
function toggleFavourite({app,file,actions,active}:NoteContext):Promise<unknown>{
 const next=(toggles.get(file.path)??Promise.resolve()).then(async()=>{if(!active())return;const bound=Boolean(actions.favorite),on=!isFavourite(app,file,bound);
  if(actions.favorite)await actions.favorite(file,on);
  else await actions.change(file,front=>{front.Favorite=on;},on?'Added to favourites':'Removed from favourites');
  await favouriteHolds(app,file,on,bound);}).catch(fail).finally(()=>{if(toggles.get(file.path)===next)toggles.delete(file.path);});
 toggles.set(file.path,next);return next;
}
const activeContainer=(app:App)=>app.workspace.getActiveViewOfType(MarkdownView)?.containerEl??null;

function pageItems(note:NoteContext):PageItem[] {
 const {app,file,kind,actions,ports,active,media}=note;
 const fm=media?.fm??note.fm,rows:PageItem[]=[];
 const status=kind==='tv-season'&&tvSeasonIsComplete(fm)?'Completed':media?.status??'';
 const add=(id:string,label:string,icon:string,run:(()=>unknown)|null|undefined)=>{if(run)rows.push({id,label,icon,run});};
 const tv=(action:string)=>ports.tv?.(file,action)??null;
 const folder=ports.folder?.(file);
 if(kind==='tv-show'){
  add('continue','Continue watching','play',tv('continue'));
  add('log-next','Log next episode…','check-circle',tv('log-next'));
 }
 if(kind==='tv-episode'){
  if(fm['Date Watched']||fm.Completed===true){
   add('unwatched','Mark episode unwatched','undo',tv('unwatched'));
   add('watched-date','Change watched date…','calendar',tv('watched-date'));
  }
  else add('watched','Mark episode watched','check',tv('watched'));
 }
 if(kind==='tv-season'){
  if(status==='Completed'){
   if(!note.scopedTv&&!displayedGrade(note))add('season-finish','Finish season…','check-check',tv('season-finish'));
  }else if(status!=='Abandoned')add('review-next','Review next episode…','notebook-pen',tv('review-next'));
 }
 if(folder&&!rows.length)add('folder',folder.label,'play',folder.run);
 else if(kind==='movie'&&can(note,'log'))add('watch',movieLogLabel(app,file,status,fm),'check-circle',()=>actions.log(file));
 else if(kind==='game'&&can(note,'game')){
  const playing=status==='In Progress';
  add(playing?'session':'start',playing?'Log session…':status==='Completed'?'Play again…':'Start playing…','gamepad-2',()=>actions.game(file,playing?'session':'start'));
 }else if(kind==='book'&&folder===undefined&&status!=='Completed'&&can(note,'note:progress'))
  add('progress','Update progress…','book-open',()=>actions.noteControls(file,'progress'));
 const reread=kind==='book'&&can(note,'note:reread');
 if(reread&&status==='Completed')add('reread','Read again…','rotate-ccw',()=>actions.noteControls(file,'reread'));
 for(const id of ['note-quick-note','note-toggle-favourite','note-grade','note-set-status','note-add-to-playlist','note-edit-review']){
  const command=NOTE_COMMANDS.find(c=>c.id===id)!;
  if(available(note,command))add(id,command.name,command.icon,()=>command.run(note));
 }
 if(kind==='tv-episode')add('review','Review episode…','notebook-pen',tv('review'));
 if(kind==='book'&&can(note,'note:finish')&&(!reread&&status==='Completed'||canLogFirstBookFinish(status,fm)))
  add('finish-book',status==='Completed'?'Edit finish…':'Log finished…','check-circle',()=>actions.noteControls(file,'finish'));
 if(kind==='game'&&actions.platform&&can(note,'platform'))add('platform','Set platform…','gamepad-2',()=>actions.platform!(file));
 const view=app.workspace.getActiveViewOfType(MarkdownView);
 const ownView=view?.file===file?view:null;
 const scoped=actions.folderPersonal||note.scopedTv;
 const source=kind==='game'?fm['IGDB ID']:kind==='tv-season'?ports.seriesId?.(file):fm.tmdb_id;
 const downloadPoster=note.poster;
 const art=!scoped&&!actions.scopedBook&&ports.art&&['movie','game','book','tv-show','tv-season'].includes(kind)
  &&(kind==='book'||/^[1-9]\d*$/u.test(stringValue(source??'')))?(role:'poster'|'banner')=>ports.art!(file,kind,role):undefined;
 const cache=app.metadataCache.getFileCache(file);
 const stills=cache?.headings?.find(h=>/^(Stills|Screenshots)$/u.test(h.heading));
 const jump=ownView&&stills?()=>ownView.setEphemeralState({subpath:'#'+stills.heading,scroll:stills.position.start.line}):undefined;
 rows.push(...pageGroups({file,kind,status,fm,actions,current:active,art,downloadPoster,stills:stills?.heading,jump,reread,tv,picker:true}).flat());
 if(kind==='book'&&ports.highlight&&cache?.sections?.some(section=>section.type==='blockquote'&&
  cache.headings?.filter(h=>h.position.start.line<section.position.start.line&&h.level<=2).at(-1)?.heading==='Highlights'))
  add('highlight','Make a note from a highlight…','file-plus',()=>ports.highlight!(file,active));
 if(ownView)add('properties','Edit properties','list',()=>{
  ownView.containerEl.addClass('library-show-properties');
  const properties=ownView.containerEl.querySelector<HTMLElement>('.metadata-container');
  if(properties?.getClientRects().length)properties.scrollIntoView({block:'start'});
  else if(ownView.getMode()==='source'){ownView.editor.setCursor({line:0,ch:0});ownView.editor.focus();}
  else new Notice('Show properties in Obsidian or switch to source mode');
 });
 if(!scoped&&actions.deleteNote)rows.push({id:'delete',label:'Delete note…',icon:'trash-2',warning:true,run:()=>actions.deleteNote(file)});
 return rows;
}
async function openPagePicker(note:NoteContext){
 const modified=note.file.stat?.mtime,shown=JSON.stringify(note.fm);
 let items=pageItems(note);
 if(note.kind==='movie'&&items.some(row=>row.label==='Log viewing…')){
  const {app,file}=note,version=movieVersion(file);
  const text=await app.vault.cachedRead(file).catch(()=>undefined);
  if(text!==undefined){
   const watched=/^#{2,3} (?:Completion History|Rewatches)[ \t]*$/mu.test(text)
    &&(await import('./movie-folder-log-plan')).hasMovieWatchTable(text,tvToday());
   recordMovieTable(file,version,watched);
  }
  if(!note.active()||movieVersion(file)!==version)return;
  items=pageItems(note);
 }
 if(!items.length){new Notice('No actions available for this note');return;}
 const year=note.media?.year||/\((\d{4})\)(?: \(Folio\))?$/u.exec(note.file.basename)?.[1];
 const label=title(note)+(year&&!title(note).endsWith('('+year+')')?' ('+year+')':'');
 const rows=items.map(item=>({value:item.id,label:item.label,on:false,warning:item.warning}));
 new NotePicker(note.app,'Page actions · '+label,rows,row=>{
  void Promise.resolve().then(()=>{
   const item=items.find(entry=>entry.id===row.value);
   const fresh=note.active()?note.refresh():null;
   if(!item||!fresh||fresh.file!==note.file||fresh.kind!==note.kind||modified!==note.file.stat?.mtime||shown!==JSON.stringify(fresh.fm)||
    !pageItems(fresh).some(entry=>entry.id===item.id&&entry.label===item.label)){
    new Notice('This note changed · reopen page actions');return;
   }
   return item.run();
  }).catch(fail);
 }).open();
}

export const NOTE_COMMANDS:readonly NoteCommand[]=[
 {id:'note-grade',name:'Grade…',icon:'star',applies:note=>can(note,'rate')&&gradeOffered(note.kind,note.media?.status??stringValue(note.fm.Status??note.fm.status??''),displayedGrade(note),note.media?.fm??note.fm),run:note=>{const grade=displayedGrade(note),expected=gradeSnapshot(note.app,note.file,note.kind),rows:PickerRow[]=GRADES.map(value=>({value,label:displayGrade(value),on:value===grade}));if(grade)rows.push({value:undefined,label:'Clear grade',on:false});picker(note,`Grade ${title(note)}`,rows,value=>note.actions.rate(note.file,value,grade,expected));}},
 {id:'note-set-status',name:'Set status…',icon:'circle-dot',applies:note=>can(note,'setStatus')&&statusChoices(note).length>0,run:note=>{const status=note.media?.status??'';picker(note,`Set status of ${title(note)}`,statusChoices(note).map(value=>({value,label:displayStatus(value,note.media?.medium),on:value===status})),value=>{
  if(note.kind==='game'||value==='Wishlist'){
   assertWishlistDestination(note.app,note.kind,value!,status);
   const fresh=note.refresh();
   if(!fresh||fresh.file!==note.file||fresh.kind!==note.kind||fresh.media?.status!==status||!can(fresh,'setStatus')||!statusChoices(fresh).includes(value!))throw Error('The title or available statuses changed. Reopen the menu.');
  }
  return chooseMediaStatus(note.actions,note.file,note.kind,status,value!,note.app);
 });}},
 {id:'note-toggle-favourite',name:'Toggle favourite',icon:'heart',applies:note=>can(note,'favorite'),run:toggleFavourite},
 {id:'note-quick-note',name:'Quick note…',icon:'sticky-note',applies:note=>can(note,'note:note'),run:note=>note.actions.noteControls(note.file,'note')},
 {id:'note-add-to-playlist',name:'Add to playlist…',icon:'list-plus',applies:note=>can(note,'playlist'),run:note=>note.actions.addToPlaylist(note.file)},
 {id:'note-quick-actions',name:'Quick actions…',icon:'zap',applies:note=>Boolean(note.kind),run:note=>note.ports.quickSheet(note.file)},
 {id:'note-download-poster',name:'Download current poster',icon:'download',applies:note=>!!note.poster,run:note=>note.poster?.()},
 {id:'note-page-actions',name:'Page actions…',icon:'more-horizontal',applies:note=>{if(mediaPage(note.kind))return true;const container=activeContainer(note.app);return container!==null&&hasPageActions(container,note.file);},run:note=>{if(mediaPage(note.kind))return openPagePicker(note);const container=activeContainer(note.app);if(!container||!openPageActions(container,note.file,container.querySelector<HTMLElement>('.view-content')??container))new Notice('Couldn’t open that · show the note’s header and try again');}},
 {id:'note-update-info',name:'Update info…',icon:'refresh-cw',applies:note=>['movie','game','book'].includes(note.kind)&&!!note.actions.updateInfo&&can(note,'update-info'),run:note=>note.actions.updateInfo!(note.file)},
 {id:'note-edit-review',name:'Edit review…',icon:'notebook-pen',applies:note=>!!note.review,run:note=>note.review!()},
];

export function registerNoteCommands(plugin:Plugin,app:App,ports:NoteCommandPorts):void {
 const context=():NoteContext|null=>{
  const file=app.workspace.getActiveFile();
  if(!file||!ports.live())return null;
  const path=file.path,legacy=path.startsWith('Library/');
  if(isReservedHubPath(path))return null; // Hub navigation owns these paths, never personal note actions.
  const book=!legacy&&ports.admitBook?.(file);
  const scoped=(legacy&&!requiresScopedTitle(path,ports.readMediaFolders))||book?null:ports.scopedTvEpisode?.(file);
  if(!legacy&&!book&&!scoped&&!ports.readMediaFolders)return null;
  const production=scoped?.actions??ports.production(file);
  const season=production?null:ports.tvSeason?.(file);
  const show=production||season?null:ports.tvShow?.(file);
  const actions=production??season??show;
  if(!legacy&&!book&&!scoped&&!season&&!show&&!actions?.folderPersonal)return null;
  const declared=ports.kindOf(file);
  const kind=show?'tv-show':season?'tv-season':scoped?'tv-episode':actions?.folderPersonal?.kind??declared;
  // A generic production bridge can also serve old page types. Only confirmed
  // titles and collection playlists belong in the personal command palette.
  if((!mediaPage(kind)&&kind!=='playlist')||trackingWriteRetired(app,file,kind))return null;
  const current=kind==='playlist'?capturePlaylistEdit(app,file,ports.readMediaFolders):captureMediaWrite(app,file,ports.readMediaFolders);
  let revision:number|undefined;
  try{revision=ports.readMediaFolders?.().revision;}catch{return null;}
  const sameRevision=()=>{try{return ports.readMediaFolders?.().revision===revision;}catch{return false;}};
  const active=()=>ports.live()&&app.workspace.getActiveFile()===file&&sameRevision()&&current()&&file.path===path&&app.vault.getFileByPath(path)===file&&
   ports.kindOf(file)===declared&&!Object.hasOwn(frontmatter(app,file),'jack_preview_of')&&!trackingWriteRetired(app,file,declared)&&(scoped?.active()??true)&&(actions?.folderPersonal?.active()??true);
  const fm=frontmatter(app,file);
  if(!actions||!active())return null;
  let review:(()=>Promise<unknown>)|null|undefined, poster:(()=>Promise<void>)|null|undefined;
  return {get poster(){
   if(poster===undefined){
    const view=app.workspace.getActiveViewOfType(MarkdownView);
    poster=view?.file===file ? ports.downloadPoster?.(file,kind,()=>app.workspace.getActiveViewOfType(MarkdownView)===view&&active())??null : null;
   }
   return poster??undefined;
  },refresh:context,pageOnly:!!(season||show),scopedTv:!!(scoped||season||show),get review(){
   if(review===undefined)review=['movie','game','book'].includes(kind)?ports.review?.(file)??null:null;
   return review??undefined;
  },app,ports,file,kind,actions,fm:kind==='tv-episode'?resolveFrontmatter(fm):fm,media:editorMedia(app,file),active};
 };
 for(const command of NOTE_COMMANDS)plugin.addCommand({id:command.id,name:command.name,icon:command.icon,checkCallback:checking=>{
  const note=context();if(!note||!available(note,command))return false;
  if(!checking)void Promise.resolve().then(()=>note.active()?command.run(note):undefined).catch(fail);
  return true;
 }});
}
