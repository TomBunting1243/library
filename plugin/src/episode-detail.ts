import {Notice,Setting,type App,type EventRef,type TFile} from 'obsidian';
import {MobileModal} from './mobile-sheet';
import type {Episode} from './tv-model';
import {displayDate,displayGrade} from './display-format';
const active=new WeakMap<App,{key:string;sheet:EpisodeDetail}>();
/** Note-less episodes remain season data. Open reads the already-loaded episode; it never promotes it to a note. */
class EpisodeDetail extends MobileModal {
 private refs:EventRef[]=[];
 constructor(app:App,private season:TFile,private episode:Readonly<Episode>,private sourcePath:string,private sourceRoot:Document|HTMLElement,private today:string,private closed:()=>void){
  super(app);this.resolveInvoker=()=>{
   if(!sourceRoot.isConnected)return null;
   const rows=[...sourceRoot.querySelectorAll<HTMLElement>('.library-ep-row')].filter(row=>row.isConnected&&row.dataset.seasonPath===sourcePath&&row.dataset.episodeNumber===String(episode.n));
   const visible=rows.find(row=>row.getBoundingClientRect().height>0&&row.ownerDocument.defaultView?.getComputedStyle(row).visibility!=='hidden'&&!row.closest('[hidden],[inert]'));
   return visible??null;
  };
 }
 open():void{if(this.app.vault.getFileByPath(this.sourcePath)!==this.season){this.dispose();this.closed();new Notice('The season note changed. Reopen the season to view this episode.');return;}if(!this.containerEl.isConnected)this.resolveInvoker?.()?.focus({preventScroll:true});super.open();}
 onOpen():void{
  if(this.app.vault.getFileByPath(this.sourcePath)!==this.season){this.close();new Notice('The season note changed. Reopen the season to view this episode.');return;}
  this.setTitle(this.episode.title||`Episode ${this.episode.n}`);this.modalEl.addClass('library-finish-modal','library-episode-detail','library-ui');
  const ep=this.episode,facts=this.contentEl.createDiv({cls:'library-finish-group'}),fact=(name:string,value:string)=>{new Setting(facts).setName(name).controlEl.createSpan({text:value});};
  fact('Episode',ep.code||String(ep.n));
  if(ep.aired)fact(ep.aired>this.today?'Airs':'Aired',displayDate(ep.aired));
  if(ep.runtime)fact('Runtime',ep.runtime);
  fact('Status',ep.watched?'Watched':ep.aired&&ep.aired>this.today?'Upcoming':'Unwatched');
  if(ep.watchedDate)fact('Watched',displayDate(ep.watchedDate));
  if(ep.grade)fact('Grade',displayGrade(ep.grade));
  if(ep.favorite)fact('Favourite','Yes');
  const section=(heading:string,value:string)=>{if(!value.trim())return;this.contentEl.createEl('h3',{text:heading});for(const paragraph of value.trim().split(/\n\s*\n/u)){const p=this.contentEl.createEl('p');paragraph.split('\n').forEach((line,index)=>{if(index)p.createEl('br');p.append(line);});}};
  section('Summary',ep.summary);
  section('Your review',ep.reviewText);
  this.refs.push(this.app.vault.on('delete',file=>{if(file===this.season||file.path===this.sourcePath)this.dispose();}));
  this.refs.push(this.app.vault.on('rename',(file,oldPath)=>{if(file===this.season||oldPath===this.sourcePath)this.dispose();}));
 }
 onClose():void{
  for(const ref of this.refs)this.app.vault.offref(ref);this.refs=[];this.contentEl.empty();this.closed();
  // Native/workspace focus restoration may run after onClose. Restore only within the invoking pane;
  // never take focus from a newer modal or a control the user chose elsewhere.
  const doc=this.modalEl.ownerDocument,restore=()=>{
   if(active.has(this.app)||doc.querySelector('.modal-container'))return;
   const row=this.resolveInvoker?.(),current=doc.activeElement;
   if(!row?.isConnected)return;
   const scope=this.sourceRoot instanceof HTMLElement?this.sourceRoot:doc.body;
   const nativeContainer=!!current?.instanceOf(HTMLElement)&&scope.contains(current)&&current.matches('.markdown-preview-view,.markdown-reading-view,.cm-editor,.cm-content');
   if(current===row||current===doc.body||!current?.isConnected||nativeContainer)row.focus({preventScroll:true});
  };
  queueMicrotask(()=>{restore();doc.defaultView?.requestAnimationFrame?.(()=>restore());});
 }
}
export function openEpisodeDetail(app:App,season:TFile,episode:Readonly<Episode>,invoker:HTMLElement,today:string):void{
 const path=season.path,key=path+'#'+episode.n,current=active.get(app);
 if(current?.key===key)return;
 if(app.vault.getFileByPath(path)!==season){new Notice('The season note changed. Reopen the season to view this episode.');return;}
 current?.sheet.close();
 const sheet=new EpisodeDetail(app,season,episode,path,invoker.closest<HTMLElement>('.workspace-leaf')??invoker.ownerDocument,today,()=>{if(active.get(app)?.sheet===sheet)active.delete(app);});
 active.set(app,{key,sheet});sheet.open();
}
