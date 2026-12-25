import {cardPoster} from './images';
import {gradeSnapshot, titleGrade, type GradeSnapshot} from './title-grade';
import {showFailure} from './failure-notice';
import {UNSAVED_EDITOR} from './editor-write-guard';
import {artGlow} from './art-glow';
import {MobileModal} from './mobile-sheet';
import {mountFinishDateField} from './change-finish-date';






import {DropdownComponent,Notice,Setting,SettingGroup,TextAreaComponent,ToggleComponent,setIcon,type App,type EventRef,type Scope,type TFile} from 'obsidian';
import {chooseMediaStatus,headerStatusChoices,isActiveGameMove} from './page-header-entry';
import {assertWishlistDestination,watchWishlist} from './wishlist';
import {GRADES,mediaStatuses} from './media-lens-schemas';
import {displayGrade,displayStatus,plainQuickNote,gradeOffered} from './display-format';
import {stringValue} from './lens';
import {resolveProperty} from './props';
import {quickSheetMedia,mediaFacts,statusTone,type QuickSheetMedia} from './editor-media';
import {readQuickNote,writeQuickNote} from './quick-note-text';
import {sameNoteText} from './note-bom';
import {splitMediaFrontmatter} from './media-frontmatter';
import {gameDownloadState,ProductionEditCancelledError,ProductionEdits,productionTarget} from './production-edits';
import {toPropertiesFormatError} from './properties-format-error';
import type {HeaderActions} from './page-header';
import {notASummary} from './note-callouts';
import {leadPlotSummary,reviewSource,setReview,ReviewTableError} from './review-order';
import {platformName} from './production-bridge-game';
import {matchesRetainedWriteKind} from './tracking-write-retired';
import type {MediaEditGuard} from './media-edit-scope';
import {isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {openBookFolderNote} from './book-folder-replacement';

// Tab can land on the toggle wrapper while the accessibility tree exposes its inner checkbox.
function nameToggle(toggle:ToggleComponent,name:string):void {
 toggle.toggleEl.setAttribute('aria-label',name);
 toggle.toggleEl.querySelector('input[type="checkbox"]')?.setAttribute('aria-label',name);
}

export interface QuickSheetDeps {
 /** Forward actions retain the folder selection that admitted this sheet. */
 live?:MediaEditGuard;
 /** Runtime ownership alone survives folder reassignment for an existing Undo. */
 runtimeActive?:()=>boolean;
 bookScope?:BookFolderScope;
 allowDelete?:boolean;
 app:App;file:TFile;kind?:string;actions:HeaderActions;returnFocus?:()=>HTMLElement|null;focus?:'plain'|'grade'|'status';closed?:()=>void;
 images:{display(value:unknown,kind:'card',path:string):string|null};
 /** The header's primary for this title (Log watch…, Update progress…): its words for a status, and the flow it opens. */
 primary:{whenUnfinished?:boolean;label(status:string):string;run():Promise<unknown>}|null;

 playlists?:{
  list(file:TFile):Promise<Array<{path:string;title:string;on:boolean}>>;
  refreshOn?(file:TFile):boolean;
  toggle(file:TFile,path:string,on:boolean,expected:TFile|null):Promise<unknown>;
  add(file:TFile):Promise<unknown>;
 };
}
const ICON:Record<string,string>={movie:'film',tv:'tv',book:'book-open',game:'gamepad-2',article:'file-text',podcast:'mic','podcast-show':'podcast','podcast-episode':'podcast','youtube-channel':'youtube','youtube-video':'youtube',playlist:'list-ordered'};
const OTHER='\u0000other';
// Union with main's QuickSheetBody: its this.fail (liveness and cancellation filter) still calls this, now the shared showFailure.
const fail=(error:unknown):void=>{showFailure(error);};
function draftFailure(error: unknown): string {
 if(error instanceof ReviewTableError)return new ReviewTableError().message;
 const message=error instanceof Error ? error.message : '';
 if(typeof message==='string' && (message==='Library: the note changed; check again' || message.startsWith('Library: the note changed; check again · ')))return 'The note changed. Copy your draft before reopening it.';
 switch(message){
  case UNSAVED_EDITOR:
  case 'Review changed. Copy your draft before reopening.':
  case 'Check the callout or comment markers in Quick note.':
  case 'More than one Quick note section needs review.':
  case 'Both the Quick note callout and the Quick Note property need review.':
  case 'The Quick Note property needs review. Only text or an empty value can be replaced.':
  case 'Use smaller headings within Quick note.':
  case 'Check the section breaks in your Quick note.':return message;
  default:return 'Couldn’t confirm the save. Copy your draft and check the note.';
 }
}
/** Broken frontmatter read by the sheet itself reports the same friendly refusal as the shared writer (one collapsed notice). */
const parsed=<T,>(file:TFile,read:()=>T):T=>{try{return read();}catch(error){throw toPropertiesFormatError(error,{title:file.basename,lineOffset:1})??error;}};

interface QuickNoteSessionDraft {path:string;before:string;value:string;}
interface RetainedQuickNoteDraft extends QuickNoteSessionDraft {owner:object;version:number;failure?:{error:unknown};}
// Session-only drafts return only through an explicit existing-sheet reopen.
const noteDrafts=new WeakMap<App,Map<TFile,Map<string,RetainedQuickNoteDraft>>>();
function draftsFor(app:App,file:TFile):Map<string,RetainedQuickNoteDraft>{
 let files=noteDrafts.get(app);if(!files){files=new Map();noteDrafts.set(app,files);}
 let drafts=files.get(file);if(!drafts){drafts=new Map();files.set(file,drafts);}return drafts;
}
/** A detached snapshot; recovery never changes its CAS baseline to external bytes. */
export function retainedQuickNoteDraft(app:App,file:TFile,path=file.path):QuickNoteSessionDraft|undefined{
 const draft=noteDrafts.get(app)?.get(file)?.get(path);return draft?{path:draft.path,before:draft.before,value:draft.value}:undefined;
}

let hintId=0;
const autosaveHint='Saves when you leave this field.';
function describeAutosave(row:HTMLElement,field:HTMLTextAreaElement,text=autosaveHint){
 const hint=(row.querySelector<HTMLElement>('.setting-item-info')??row).createDiv({cls:'setting-item-description',text,attr:{role:'status'}});
 hint.id='library-autosave-'+(++hintId);
 field.setAttribute('aria-describedby',hint.id);
 return hint;
}

interface NoteWriteSlot {revision:number;pending?:{promise:Promise<void>};}
interface NoteRequest {value:string;explicit:boolean;version:number;owner:object|undefined;}
const sameNoteRequest=(a:NoteRequest|undefined,b:NoteRequest):boolean=>Boolean(a&&a.value===b.value&&a.version===b.version&&a.owner===b.owner);
const noteWrites=new WeakMap<App,WeakMap<TFile,Map<string,NoteWriteSlot>>>();
function writeSlot(app:App,file:TFile,path:string):NoteWriteSlot{
 let files=noteWrites.get(app);if(!files){files=new WeakMap();noteWrites.set(app,files);}
 let paths=files.get(file);if(!paths){paths=new Map();files.set(file,paths);}
 let slot=paths.get(path);if(!slot){slot={revision:0};paths.set(path,slot);}return slot;
}

export interface QuickSheetHost {
 root:HTMLElement; modalEl:HTMLElement|null; scope:Scope|null;
 alive():boolean; leave():Promise<void|false>;
}
export class QuickSheetBody {
 /** Reports a body write from admission through settlement to its embedded owner. */
 onOwnedSettled?:(work:Promise<unknown>)=>Promise<void>;
 private finishDate?:ReturnType<typeof mountFinishDateField>;
 private syncLength?:()=>void;private statusReadRevision=0;
 private publishingTitleStatus=false;private confirmingStatus=false;private cancelStatusMetadataWait?:()=>void;
 private statusChangeRevision=0;private statusModifyRef?:EventRef;private seenStatusFailure?:Error;
 private statusPicker?:DropdownComponent;private shownStatus='';
 private savedStatus:string|undefined;private statusUnconfirmed=true;private primaryDone=false;
 private readonly noteInputOwner={};private noteDraftOwner:object|undefined;private readonly notePath:string;
 private noteQueued:{value:string;explicit:boolean;version:number;owner:object|undefined}|undefined;private noteBefore:string|undefined;private noteDirty=false;private noteVersion=0;private noteRead=0;private media:QuickSheetMedia;private ref:EventRef|null=null;private segments=new Map<string,HTMLButtonElement>();private grade?:DropdownComponent;private gradeRow?:HTMLElement;private favourite?:ToggleComponent;private downloaded?:ToggleComponent;private note?:TextAreaComponent;private noteSaved='';private primaryEl?:HTMLButtonElement;private quiet=false;private busy=new Set<string>();private playlistList?:HTMLElement;private platform?:DropdownComponent;
 private reviewRefresh?:()=>void;private saveReview?:(draining?:boolean)=>void;
 private noteHint?:HTMLElement;private noteLoading?:Promise<void>;
 private playlistAddRow?:HTMLElement;private playlistRead=0;
 private playlistNoteMetadata?:{text:string;ready?:()=>void};private cancelPlaylistNoteWait?:()=>void;
 private noteAttempt?:NoteRequest;private noteFailure?:{error:unknown};private reviewFailure?:{error:unknown};
 private gradeFields?:GradeSnapshot;private alwaysGrade=false;private disposed=false;private pending=new Set<Promise<unknown>>();private ownedInFlight=0;
 constructor(private readonly deps:QuickSheetDeps,media:QuickSheetMedia,private readonly host:QuickSheetHost){this.notePath=deps.file.path;this.media=media;}
 // A rejected source must not become eligible again through a later cache-only check.
 private expired=false;
 private live:MediaEditGuard=(fresh,source)=>{
  if(this.expired)return false;
  // An owned status or Quick note publication may temporarily evict the title cache.
  // Keep the scope pinned and refuse cache-only operations until metadata is available again.
  if((this.publishingTitleStatus||this.playlistNoteMetadata)&&!fresh&&this.ownedTitleCacheMissing())return false;
  if(this.deps.live?.(fresh,source)??this.deps.runtimeActive?.()??true)return true;
  this.expired=true;return false;
 };
 private active():boolean{return !this.disposed&&this.host.alive()&&this.live();}
 private fail=(error:unknown):void=>{if(this.live()&&!(error instanceof ProductionEditCancelledError))fail(error);};
 startFocus():void{
  const selected=this.statusPicker?.selectEl??[...this.segments.values()].find(b=>b.getAttribute('aria-checked')==='true');
  if(this.deps.focus==='grade'&&!this.gradeRow?.hidden&&this.grade){this.grade.selectEl.focus({preventScroll:true});return;}
  if(selected&&(this.deps.focus==='status'||this.deps.focus==='grade'||this.host.root.ownerDocument.body.classList.contains('library-keyboard'))){selected.focus({preventScroll:true});return;}
  this.host.root.tabIndex=-1;this.host.root.focus({preventScroll:true});
 }
 private can(name:string):boolean{const {actions}=this.deps;return typeof actions.supports!=='function'||actions.supports(name,this.media.kind);}
 /** The control answers at once, holds a busy guard until the note confirms, and is put back (with the usual notice) if the write fails. */
 private optimistic(key:string,show:()=>void,restore:()=>void,work:()=>Promise<unknown>):void{
  if(this.busy.has(key)||!this.active())return;this.busy.add(key);this.quiet=true;try{show();}finally{this.quiet=false;}
  void this.track(Promise.resolve().then(()=>this.live()?work():undefined).then(()=>this.refresh(key!=='length'),(error:unknown)=>{this.quiet=true;try{restore();}finally{this.quiet=false;}this.fail(error);}).finally(()=>this.busy.delete(key)),true);
 }
 mountIdentity(root:HTMLElement,showPlot=false):void {
  const {file}=this.deps,media=this.media,fm=media.fm;
  // 1 · Identity: the cover, the title with its year, and the facts the card shows.
  const identity=root.createDiv({cls:'library-qs-identity'}),art=identity.createDiv({cls:'library-qs-art'}),src=this.deps.images.display(cardPoster(file,fm),'card',file.path);
  if(src){artGlow(this.host.modalEl,src);const img=art.createEl('img',{attr:{src,alt:'',decoding:'async'}});img.onerror=()=>{img.remove();artGlow(this.host.modalEl,null);art.addClass('is-art-missing');setIcon(art,ICON[media.kind]??ICON[media.medium??'']??'file-text');};}else{art.addClass('is-art-missing');setIcon(art,ICON[media.kind]??ICON[media.medium??'']??'file-text');}
  const copy=identity.createDiv({cls:'library-qs-copy'}),title=copy.createDiv({cls:'library-qs-title',text:media.title});if(media.year)title.createSpan({cls:'library-qs-year',text:' '+media.year});
  const facts=mediaFacts(media);if(facts)copy.createDiv({cls:'library-qs-meta',text:facts});
  // Identity stays in the scrolling body; native Close remains in the fixed sheet chrome.
  if(showPlot&&media.medium)void this.loadPlot(identity);
 }
 private async loadPlot(identity:HTMLElement):Promise<void> {
  const {app,file}=this.deps;
  const current=()=>this.active()&&identity.isConnected&&file.path===this.notePath&&app.vault.getFileByPath(this.notePath)===file;
  try{
   if(!current())return;
   const revision=file.stat.mtime;
   const text=await app.vault.cachedRead(file);
   if(!current()||file.stat.mtime!==revision)return;
   const {fm,body}=splitMediaFrontmatter(text);
   if(!this.live(fm))return;
   const summary=[leadPlotSummary(body),fm.Summary].map(plainQuickNote).find(value=>!notASummary(value));
   if(!summary)return;
   const plain=summary.replace(/\s+/gu,' '),limit=400;
   const characters=Array.from(plain);
   const cut=characters.slice(0,limit-1).join('');
   const excerpt=characters.length<=limit?plain:cut.replace(/ [^ ]*$/u,'').trimEnd()+'…';
   const plot=(identity.ownerDocument.win as typeof window).createEl('p');
   plot.className='library-qs-summary';
   plot.textContent=excerpt;
   identity.after(plot);
  }catch{
   // The plot is optional. A failed read leaves the sheet usable.
  }
 }
 private stopWishlist?:()=>void;
 private completionDisabled=false;
 private statusChoices(value:string):string[]{
  const {kind,medium}=this.media;
  if(kind==='book'||kind==='game'||kind==='tv-season')return headerStatusChoices(kind,value,kind==='game'&&value==='In Progress',this.deps.actions,this.deps.app);
  return medium?mediaStatuses(medium,value):[];
 }
 mountStatus(root:HTMLElement,{onComplete,disableCompletion=false,pickerGroup}:{onComplete?:()=>void;disableCompletion?:boolean;pickerGroup?:HTMLElement}={}):void {
  this.completionDisabled=disableCompletion;
  const {file,actions}=this.deps,media=this.media;
  // Status stays visible even when the embedded Seen pass owns an existing watch.
  if(media.medium&&this.can('setStatus')){
   if(media.medium==='book'||media.medium==='game'){
    this.stopWishlist?.();
    this.stopWishlist=watchWishlist(this.deps.app,()=>{
     if(this.active()&&!this.busy.has('status'))this.showStatusChoices(this.savedStatus??this.media.status);
    });
   }
   const choose=(value:string)=>{
     const current=this.savedStatus??this.media.status;
     if(this.quiet||this.busy.has('status')||!this.active()||value===current){
      this.statusPicker?.setValue(this.shownStatus);return;
     }
     if(!this.statusChoices(current).includes(value)){
      this.showStatusChoices(current);
      try{assertWishlistDestination(this.deps.app,media.kind,value,current);}catch(error){this.fail(error);}
      return;
     }
     if(value==='Completed'&&this.completionDisabled)return;
     if(value==='Completed'&&onComplete){onComplete();return;}
     this.busy.add('status');this.statusReadRevision++;this.statusUnconfirmed=true;
     // Moving an active game requires a separate confirmation before its status changes.
     const moving=isActiveGameMove(media.kind,current,value);
     this.showStatus(moving?current:value);
     // The existing action writes immediately (or cancels). Either outcome is confirmed from disk.
     let confirmSeenCommit=false,confirmTitleCommit=false,confirmed=false;
     void this.track(Promise.resolve().then(()=>{
      if(!this.live())return;
      this.publishingTitleStatus=media.kind==='book'||media.kind==='game';
      return this.host.modalEl===null&&media.kind==='movie'?actions.setStatus(file,value):chooseMediaStatus(actions,file,media.kind,current,value,this.deps.app);
     }).catch(this.fail).then(async receipt=>{
      confirmSeenCommit=typeof receipt==='function'&&this.completionDisabled&&media.kind==='movie'&&this.host.modalEl===null;
      confirmTitleCommit=this.publishingTitleStatus&&typeof receipt==='function';
      confirmed=await this.syncSavedStatus(confirmSeenCommit||confirmTitleCommit);
     }).finally(()=>{
      this.publishingTitleStatus=false;this.busy.delete('status');
      if(confirmTitleCommit&&!confirmed){
       this.expired=true;
       if(this.ref&&!this.disposed&&this.host.alive()&&this.deps.runtimeActive?.()!==false)new Notice(`Couldn't confirm the status · reopen the ${media.kind} to check.`);
      }
      if(confirmSeenCommit&&!confirmed){
       this.expired=true;
       this.seenStatusFailure=new Error("Couldn't confirm the status · reopen Seen to check.");
       if(this.ref&&!this.disposed&&this.host.alive()&&this.deps.runtimeActive?.()!==false)new Notice(this.seenStatusFailure.message);
      }
      if(!this.ref||!this.active())return;
      for(const [status,button] of this.segments)this.updateStatusAvailability(status,button);
      this.refresh();
     }),true);
   };
   if(pickerGroup){
    const row=new Setting(pickerGroup).setName('Status');row.settingEl.addClass('library-qs-status');
    row.addDropdown(d=>{this.statusPicker=d;d.selectEl.setAttribute('aria-label','Status');d.onChange(choose);});
    this.showStatus(media.status);return;
   }
   const seg=root.createDiv({cls:'library-segmented',attr:{role:'radiogroup'}});seg.createSpan({cls:'library-visually-hidden',text:'Status'});
   const choices=media.kind==='tv-season'?headerStatusChoices(media.kind,media.status,false):mediaStatuses(media.medium,media.status);
   for(const value of choices){
    const b=seg.createEl('button',{cls:'library-segment',text:displayStatus(value,media.medium),attr:{type:'button',role:'radio','aria-checked':'false'}});this.segments.set(value,b);
    b.addEventListener('click',()=>{if(!b.hidden&&!b.disabled)choose(value);});
   }
   seg.addEventListener('keydown',event=>{
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
    if(this.completionDisabled&&this.busy.has('status')){event.preventDefault();return;}
    if(!this.active())return;
    event.preventDefault();
    const buttons=[...this.segments.values()].filter(button=>!button.hidden&&!button.disabled);
    const index=buttons.indexOf(event.target as HTMLButtonElement);
    if(index<0)return;
    const backward=event.key==='ArrowLeft'||event.key==='ArrowUp';
    const next=buttons[(index+(backward?buttons.length-1:1))%buttons.length];
    next.focus();next.click();
   });
   this.showStatus(media.status);
  }
  // Bug 10: the native finish-date row shares Grade's group, padding and row sizing.
 }
 group(root:HTMLElement):HTMLElement{return new SettingGroup(root.createDiv({cls:'library-finish-group library-qs-group'})).listEl;}
 mountFinishDate(group:HTMLElement):void {
  const {app,file,actions}=this.deps,media=this.media;
  if(this.can('setStatus')&&typeof actions.supports==='function'){
   // A closing sheet no longer owns a pending date mutation. Completed Undo
   // receipts still use the runtime lifetime, independent of this field.
   const canEdit:MediaEditGuard=fresh=>!this.disposed&&this.host.alive()&&this.live(fresh);
   this.finishDate=mountFinishDateField(app,file,media.kind,new Setting(group),()=>this.active()&&this.shownStatus==='Completed',this.deps.runtimeActive??this.live,actions.finishDate?.(file),canEdit,
    ()=>media.kind==='book'&&this.can('note:finish')&&this.can('note:reread'));
  }
 }
 mountGrade(group:HTMLElement,{always=false}:{always?:boolean}={}):void {
  this.alwaysGrade=always;const {file,actions}=this.deps,media=this.media;
  if(this.can('rate')){
   // Seen owns its in-flow grading. Other entry points share the title rules.
   this.gradeFields=gradeSnapshot(this.deps.app,file,always?undefined:media.kind);
   const gradeRow=new Setting(group).setName('Grade');this.gradeRow=gradeRow.settingEl;gradeRow.addDropdown(d=>{this.grade=d;d.selectEl.setAttribute('aria-label','Grade');d.addOption('','No grade');for(const g of GRADES)d.addOption(g,displayGrade(g));d.setValue(this.currentGrade());
    let opened:{current:string;expected?:GradeSnapshot}|undefined;
    const capture=()=>{opened={current:this.currentGrade(),expected:this.gradeFields};};
    d.selectEl.addEventListener('pointerdown',capture);
    d.selectEl.addEventListener('keydown',event=>{if(event.key==='Escape')opened=undefined;else if(!opened)capture();});
    d.selectEl.addEventListener('blur',()=>{opened=undefined;});
    d.onChange(value=>{
     if(this.quiet||!this.active()||this.gradeRow?.hidden||!this.can('rate'))return;
     const {current,expected}=opened??{current:this.currentGrade(),expected:this.gradeFields};opened=undefined;
     this.optimistic('grade',()=>undefined,()=>{d.setValue(this.currentGrade());},()=>actions.rate(file,value||undefined,current,expected));
    });});
   this.gradeRow.toggleAttribute('hidden',!this.alwaysGrade&&!gradeOffered(media.kind,media.status,this.currentGrade(),media.fm));
  }
 }
 mountFavourite(group:HTMLElement):void {
  const {file,actions}=this.deps,fm=this.media.fm;
  if(this.can('favorite')){
   new Setting(group).setName('Favourite').addToggle(t=>{this.favourite=t;nameToggle(t,'Favourite');t.setValue(fm.Favorite===true);
    t.onChange(on=>{if(this.quiet||!this.active())return;this.optimistic('favourite',()=>undefined,()=>{t.setValue(!on);},()=>actions.favorite?actions.favorite(file,on):actions.change(file,front=>{front.Favorite=on;},on?'Added to favourites':'Removed from favourites'));});});
  }
 }
 private syncDownload():void{
  if(!this.downloaded)return;
  const value=gameDownloadState(this.media.fm);
  this.downloaded.setValue(value===true);
  this.downloaded.setDisabled(value==='incompatible');
 }
 mountGameRows(group:HTMLElement):void {
  const {file,actions}=this.deps,media=this.media,fm=media.fm;

  if(media.medium==='game'&&this.can('downloaded')){
   new Setting(group).setName('Downloaded').addToggle(t=>{
    this.downloaded=t;nameToggle(t,'Downloaded');this.syncDownload();
    t.onChange(on=>{
     if(this.quiet||!this.active())return;
     const expected=gameDownloadState(this.media.fm);
     if(expected==='incompatible')return;
     this.optimistic('downloaded',()=>undefined,()=>this.syncDownload(),()=>actions.change(file,front=>{
      if(gameDownloadState(front)!==expected)throw new Error('Library: Downloaded changed. Reopen the game.');
      if(on)front.Downloaded=true;else delete front.Downloaded;
     },on?'Marked downloaded':'Marked not downloaded'));
    });
   });
  }

  const setPlatform=this.deps.actions.platform;
  if(media.kind==='game'&&setPlatform&&this.can('platform')){
   const row=new Setting(group).setName('Platform');row.settingEl.addClass('library-qs-platform');
   row.addDropdown(d=>{this.platform=d;d.selectEl.setAttribute('aria-label','Platform');this.fillPlatforms();
    d.onChange(value=>{if(this.quiet||!this.active())return;const current=this.currentPlatform();
     if(value===OTHER){this.quiet=true;try{d.setValue(current);}finally{this.quiet=false;}void this.track(Promise.resolve().then(()=>this.live()?setPlatform(file):undefined).then(()=>this.refresh(),this.fail),true);return;}
     this.optimistic('platform',()=>undefined,()=>{d.setValue(current);},()=>setPlatform(file,value));});});
  }
  if(media.medium==='game'&&this.can('downloaded')&&!(Number(fm['HLTB Main'])>0)){
   let saved='';
   const row=new Setting(group).setName('Length');row.settingEl.addClass('library-qs-length');
   row.addText(t=>{
    t.setPlaceholder('Hours');const input=t.inputEl;input.type='number';input.inputMode='decimal';input.min='0';input.step='0.5';
    // Metadata changes (including Undo) confirm the saved value; unrelated changes preserve an unsaved draft.
    this.syncLength=()=>{const n=Number(this.media.fm['HLTB Main']),value=Number.isFinite(n)&&n>0?String(n):'';if(value!==(saved?String(Number(saved)):'')){saved=value;t.setValue(value);}};
    const save=()=>{
     if(!this.active())return;const value=t.getValue().trim();if(this.busy.has('length'))return;
     if(input.validity.badInput){new Notice('Enter hours as a number');return;}
     if(!value||value===saved)return;
     const hours=Number(value);if(!Number.isFinite(hours)){new Notice('Enter hours as a number');return;}if(hours<=0)return;
     const previous=saved;this.optimistic('length',()=>{saved=value;},()=>{saved=previous;t.setValue(previous);},()=>actions.change(file,front=>{front['HLTB Main']=hours;},`${media.title} → ~${hours} h`));
    };
    input.addEventListener('beforeinput',event=>{if(this.active()&&event.data&&/[^0-9eE+.-]/u.test(event.data)){event.preventDefault();new Notice('Enter hours as a number');}});
    input.addEventListener('blur',save);input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();save();}});
   });
   row.addButton(b=>b.setButtonText('Look up').onClick(()=>{if(this.active())window.open(stringValue(fm['HLTB URL']??'')||`https://howlongtobeat.com/?q=${encodeURIComponent(media.title)}`,'_blank','noopener');}));
  }
 }
 mountNote(group:HTMLElement):void {
  const {actions}=this.deps,fm=this.media.fm;
  // 4 · Quick note, inline: saves when you leave the field (or close the sheet) if the words changed; ⌘↵ saves too.
  if(this.can('note:note')&&actions.quickNote){
   const row=new Setting(group).setName('Quick note');row.settingEl.addClass('library-qs-note');
   const area=new TextAreaComponent(row.settingEl);area.inputEl.setAttribute('aria-label','Quick note');area.inputEl.rows=2;area.inputEl.addClass('library-quick-note-input');this.note=area;area.setDisabled(true);
   const seed=typeof fm['Quick Note']==='string'?fm['Quick Note']:'';this.noteSaved=seed;area.setValue(seed);
   this.noteLoading=this.loadNote(area).catch(this.fail);
   area.inputEl.addEventListener('input',()=>{if(!this.active()||area.inputEl.disabled||this.note!==area)return;this.warned=undefined;this.setNoteHint();this.noteDirty=true;this.noteVersion++;this.noteRead++;this.claimNoteInput(area.getValue());});
   area.inputEl.addEventListener('blur',()=>{if(this.active())this.saveNote(undefined,false,!!this.warned);});
   this.host.scope?.register(['Mod'],'Enter',evt=>{evt.preventDefault();if(this.active())this.saveNote(undefined,true);return false;});
  }
 }
 mountPlaylists(group:HTMLElement):void {
  // 5 · Playlists: the title's memberships as toggles, and one row to add another (the native picker).
  const playlists=this.deps.playlists;
  if(!playlists||!this.can('playlist'))return;
  const host=this.playlistList=group.createDiv({cls:'library-qs-playlists'});
  const row=this.playlistAddRow=new Setting(host).setName('Add to playlist…').settingEl;
  row.addClass('library-qs-add-playlist');
  this.rowButton(row,event=>{
   if(('repeat' in event&&event.repeat)||this.busy.has('playlist-picker')||row.closest('[inert]'))return;
   this.busy.add('playlist-picker');
   row.focus({preventScroll:true});
   void this.track((async()=>{
    await this.noteLoading;
    for(let pending=this.drainNote();pending;pending=this.drainNote())await pending;
    if(!this.sameStatusOwner()||!row.isConnected||row.closest('[inert]'))return;
    if(this.noteFailure||this.noteDirty){
     if(this.active()){
      this.setNoteHint('Couldn’t save. Your draft is still here.');
      if(this.host.root.contains(row.ownerDocument.activeElement))this.note?.inputEl.focus();
     }
     return;
    }
    // A successful Quick note write can return while the old cache is still present.
    // Wait for the publication of its exact postimage before starting the guarded picker.
    if(!await this.awaitPlaylistNoteMetadata()){
     if(this.sameStatusOwner())fail(new Error('Couldn’t confirm the Quick note update. Reopen Quick actions and try again.'));
     return;
    }
    if(!this.noteDirty&&this.active()&&row.isConnected&&!row.closest('[inert]'))await playlists.add(this.deps.file);
   })().catch(this.fail).finally(()=>this.busy.delete('playlist-picker')),true);
  });
  void this.paintPlaylists();
 }
 mountDelete(root:HTMLElement):void {
  if(this.deps.allowDelete===false)return;
  const {file,actions}=this.deps;


  const remove=new Setting(new SettingGroup(root.createDiv({cls:'library-finish-group library-qs-group library-qs-danger'})).listEl).setName('Delete note…');remove.settingEl.addClass('library-qs-delete');this.rowButton(remove.settingEl,()=>{void this.track(this.host.leave().then(left=>left!==false&&this.live()?actions.deleteNote(file):undefined),true);});
 }
 mountPrimary(root:HTMLElement):void {
  // 6 · One primary.
  if(this.deps.primary){
   const actionsEl=root.createDiv({cls:'modal-button-container library-finish-actions'}),primary=this.deps.primary;
   this.primaryEl=actionsEl.createEl('button',{cls:'mod-cta library-qs-primary',text:primary.label(this.media.status),attr:{type:'button'}});
   this.primaryEl.addEventListener('click',()=>{if(this.primaryEl?.disabled||!this.active())return;const done=!primary.whenUnfinished&&this.savedStatus!=='Completed';this.primaryEl!.disabled=true;void this.track(this.host.leave().then(left=>{if(left===false){this.updatePrimary();return;}return done||!this.live()?undefined:primary.run();}).catch(this.fail),true);});
  }
 }
 start():void {
  const {app,file}=this.deps;
  // The note is the truth: any change to it (a write here, an Undo from the notice, Sync) redraws the controls.
  this.ref=app.metadataCache.on('changed',(changed,data,cache)=>{
   const pending=this.playlistNoteMetadata;
   if(changed===file&&pending&&cache?.frontmatter&&typeof data==='string'&&sameNoteText(data,pending.text)){
    this.playlistNoteMetadata=undefined;
    pending.ready?.();
   }
   if(this.confirmingStatus&&changed.path===this.notePath){
    this.statusChangeRevision++;
    if(this.sameStatusOwner()&&app.metadataCache.getFileCache(file)?.frontmatter!=null)this.live();
    return;
   }
   if(changed===file)this.refresh(true,true);
   else if(this.deps.playlists?.refreshOn?.(changed))void this.paintPlaylists();
  });
  this.updatePrimary();void this.syncSavedStatus();
 }
 private currentGrade():string{return titleGrade(this.media.fm);}
 private updateStatusAvailability(status:string,button:HTMLButtonElement):void{
  const pending=this.busy.has('status');
  button.disabled=button.hidden||(this.completionDisabled?status==='Completed':pending);
  if(!this.completionDisabled||button.disabled)return;
  // The pending Seen selection keeps focus. The event handlers block activation until it settles.
  if(pending)button.setAttribute('aria-disabled','true');
  else button.removeAttribute('aria-disabled');
 }
 private showStatusChoices(value:string):void{
  this.shownStatus=value;
  const picker=this.statusPicker;
  if(picker&&this.media.medium){
   const choices=this.statusChoices(value),select=picker.selectEl;
   if(select.options.length!==choices.length||choices.some((choice,i)=>select.options[i].value!==choice)){
    select.empty();
    for(const choice of choices)picker.addOption(choice,displayStatus(choice,this.media.medium));
   }
   picker.setValue(value);
   select.disabled=this.busy.has('status');
  }else if(this.media.kind==='game'||this.media.kind==='book'){
   const choices=this.statusChoices(value);
   for(const [status,button] of this.segments)button.hidden=!choices.includes(status);
  }
  for(const [status,b] of this.segments){const on=status===value;this.updateStatusAvailability(status,b);b.setAttribute('aria-checked',String(on));b.tabIndex=on&&!(this.completionDisabled&&status==='Completed')?0:-1;b.toggleClass('is-on',on);for(const c of Array.from(b.classList))if(/^is-(?:green|blue|orange|purple|red|muted)$/u.test(c))b.removeClass(c);if(on)b.addClass('is-'+statusTone(value));}
  if(!this.segments.has(value)||(this.completionDisabled&&value==='Completed')){
   const first=[...this.segments.values()].find(button=>!button.hidden&&!button.disabled);
   if(first)first.tabIndex=0;
  }
 }
 private showStatus(value:string):void{
  this.showStatusChoices(value);
  this.gradeRow?.toggleAttribute('hidden',!this.can('rate')||!this.alwaysGrade&&!gradeOffered(this.media.kind,value,this.currentGrade(),this.media.fm));
  this.updatePrimary();void this.finishDate?.refresh();
 }
 private updatePrimary():void{
  if(this.primaryEl&&this.deps.primary){
   const done=!this.deps.primary.whenUnfinished&&this.savedStatus!=='Completed';
   if(done&&!this.primaryDone){const width=this.primaryEl.getBoundingClientRect().width;if(width>0)this.primaryEl.style.setProperty('--library-qs-primary-width',`${width}px`);}
   this.primaryDone=done;this.primaryEl.classList.toggle('is-done',done);this.primaryEl.textContent=done?'Done':this.deps.primary.label(this.savedStatus??this.media.status);
   this.primaryEl.disabled=this.statusUnconfirmed||this.busy.has('status');
  }
 }
 /** Only the latest disk read may choose the primary; metadata is a request to reread, not a saved-state receipt. */
 private async syncSavedStatus(confirmCommit=false):Promise<boolean>{
  if(!this.ref||this.confirmingStatus||!(confirmCommit?this.sameStatusOwner():this.active()))return false;
  const revision=++this.statusReadRevision;this.statusUnconfirmed=true;this.updatePrimary();
  this.confirmingStatus=confirmCommit;
  const {app,file}=this.deps;
  let waitedForMetadata=false;
  try{
   if(confirmCommit)this.statusModifyRef=app.vault.on('modify',changed=>{
    if(changed.path===this.notePath)this.statusChangeRevision++;
   });
   for(let attempt=0;attempt<(confirmCommit?3:1);attempt++){
    const changeRevision=this.statusChangeRevision;
    const raw=await app.vault.read(file);
    if(!this.ref||revision!==this.statusReadRevision)return false;
    if(confirmCommit){
     if(!this.sameStatusOwner())return false;
     // Obsidian may briefly drop frontmatter after acknowledging our own edit.
     if(app.metadataCache.getFileCache(file)?.frontmatter==null){
      if(waitedForMetadata)return false;
      waitedForMetadata=true;
      await this.waitForStatusMetadata();
      if(!this.sameStatusOwner()||app.metadataCache.getFileCache(file)?.frontmatter==null)return false;
      continue;
     }
     if(changeRevision!==this.statusChangeRevision)continue;
    }
    const status=this.readStatus(raw);
    if(!this.active())return false;
    if(confirmCommit&&changeRevision!==this.statusChangeRevision)continue;
    this.savedStatus=status;this.statusUnconfirmed=false;this.showStatus(status);
    return true;
   }
  }catch(error){if(!confirmCommit&&this.ref&&revision===this.statusReadRevision)this.fail(error);}
  finally{
   if(confirmCommit){this.stopStatusObserver();this.confirmingStatus=false;}
  }
  return false;
 }
 /** Re-reads the note and puts every control on what it says. */
 refresh(syncLength=true,metadataChanged=false):void{
  if(!this.ref||this.confirmingStatus||!this.active())return;
  const next=quickSheetMedia(this.deps.app,this.deps.file,this.deps.kind);if(!next){void this.finishDate?.refresh();return;}
  if(metadataChanged)void this.syncSavedStatus();
  this.media=next;if(syncLength)this.syncLength?.();this.quiet=true;
  try{this.showStatus(this.savedStatus??next.status);if(this.grade){this.gradeFields=gradeSnapshot(this.deps.app,this.deps.file,this.alwaysGrade?undefined:next.kind);this.grade.setValue(this.currentGrade());}this.favourite?.setValue(next.fm.Favorite===true);this.syncDownload();if(this.platform&&!this.busy.has('platform'))this.fillPlatforms();}finally{this.quiet=false;}
  if(this.note&&!this.note.inputEl.disabled&&this.noteBefore!==undefined&&!this.busy.has('note')&&!this.noteDirty&&this.note.getValue()===this.noteSaved&&this.deps.app.workspace.containerEl.ownerDocument.activeElement!==this.note.inputEl){
   const read=++this.noteRead;
   void this.readNote().then(text=>{
    if(!this.active()||!this.note||this.note.inputEl.disabled||read!==this.noteRead||this.busy.has('note')||this.noteDirty||this.note.getValue()!==this.noteSaved||this.deps.app.workspace.containerEl.ownerDocument.activeElement===this.note.inputEl)return;
    if(!this.noteSourceCurrent(text))return;
    const value=parsed(this.deps.file,()=>readQuickNote(text)).value;this.noteBefore=text;this.noteSaved=value;this.noteDraftOwner=undefined;this.note.setValue(value);
   }).catch(this.fail);
  }
  this.reviewRefresh?.();
  if(this.playlistList)void this.paintPlaylists();
 }
 private sameStatusOwner():boolean{
  const {app,file,runtimeActive}=this.deps;
  return !this.expired&&!this.disposed&&this.host.alive()&&runtimeActive?.()!==false
   &&file.path===this.notePath&&app.vault.getFileByPath(this.notePath)===file;
 }
 private ownedTitleCacheMissing():boolean{
  const {app,file}=this.deps;
  return this.sameStatusOwner()&&app.metadataCache.getFileCache(file)?.frontmatter==null;
 }
 private awaitPlaylistNoteMetadata():Promise<boolean>{
  const pending=this.playlistNoteMetadata;
  if(!pending)return Promise.resolve(true);
  const win=this.host.root.ownerDocument.defaultView;
  if(!win)return Promise.resolve(false);
  return new Promise(resolve=>{
   const finish=(confirmed:boolean)=>{
    win.clearTimeout(timer);pending.ready=undefined;this.cancelPlaylistNoteWait=undefined;resolve(confirmed);
   };
   const timer=win.setTimeout(()=>finish(false),1000);
   pending.ready=()=>finish(true);
   this.cancelPlaylistNoteWait=()=>finish(false);
  });
 }
 private waitForStatusMetadata():Promise<void>{
  const {app,file}=this.deps,cache=app.metadataCache,win=this.host.root.ownerDocument.defaultView;
  if(!win)return Promise.resolve();
  return new Promise(resolve=>{
   const finish=()=>{
    win.clearTimeout(timer);cache.offref(ref);this.cancelStatusMetadataWait=undefined;resolve();
   };
   const ref=cache.on('changed',changed=>{
    if(!this.sameStatusOwner()||changed===file&&cache.getFileCache(file)?.frontmatter!=null)finish();
   });
   const timer=win.setTimeout(finish,500);
   this.cancelStatusMetadataWait=finish;
   if(!this.sameStatusOwner()||cache.getFileCache(file)?.frontmatter!=null)finish();
  });
 }
 private stopStatusObserver():void{
  if(this.statusModifyRef)this.deps.app.vault.offref(this.statusModifyRef);
  this.statusModifyRef=undefined;
 }
 private readStatus(raw:string):string{
  const {fm}=parsed(this.deps.file,()=>splitMediaFrontmatter(raw));
  if(!this.live(fm))throw new ProductionEditCancelledError();
  return stringValue((this.media.medium?resolveProperty(fm,'Status').value:fm.Status)??'').replace(/["*]/gu,'').split('·')[0].trim();
 }
 private noteSourceCurrent(text:string):boolean{
  return !this.deps.live||this.live(parsed(this.deps.file,()=>splitMediaFrontmatter(text).fm),text);
 }
 private sameNote():boolean{
  const {app,file,kind,actions,bookScope}=this.deps;
  if(!this.live()||file.path!==this.notePath||app.vault.getFileByPath(this.notePath)!==file)return false;
  if(actions.folderPersonal)return actions.folderPersonal.kind===kind&&actions.folderPersonal.active();
  return productionTarget(file)||Boolean(kind==='book'&&actions.scopedBook&&bookScope&&isScopedBookPath(this.notePath,bookScope));
 }
 private async readNote():Promise<string>{
  const {app,file,bookScope}=this.deps;
  if(!this.sameNote())throw Error('Library: the note moved; reopen Quick note');
  if(this.deps.actions.folderPersonal)return this.deps.actions.folderPersonal.readNote();
  if(bookScope)return (await openBookFolderNote(app,file,this.notePath,bookScope,this.live)).before;
  return app.vault.cachedRead(file);
 }
 private async loadNote(area:TextAreaComponent):Promise<void>{
  const {app,file}=this.deps,slot=writeSlot(app,file,this.notePath);
  while(this.note===area&&this.active()){
   if(slot.pending){await slot.pending.promise;continue;}
   const revision=slot.revision,draft=retainedQuickNoteDraft(app,file,this.notePath);
   const text=draft?.before??await this.readNote();
   if(this.note!==area||!this.active())return;
   // A write that started (even if it finished) during the read invalidates that read.
   if(slot.pending||slot.revision!==revision)continue;
   if(!this.sameNote())throw Error('Library: the note moved; reopen Quick note');
   const retained=noteDrafts.get(app)?.get(file)?.get(this.notePath),before=retained?.before??text;
   if(!this.noteSourceCurrent(before))return;
   this.noteSaved=parsed(file,()=>readQuickNote(before)).value;this.noteBefore=before;this.noteDirty=Boolean(retained);this.noteVersion=retained?.version??0;this.noteRead++;
   this.noteDraftOwner=retained?.owner;
   // A shell refusal redraw is not new input or an explicit retry of this retained revision.
   this.noteFailure=retained?.failure;
   if(retained?.failure)this.noteAttempt={value:retained.value,explicit:false,version:retained.version,owner:retained.owner};
   area.setValue(retained?.value??this.noteSaved);area.setDisabled(false);
   if(retained?.failure)this.setNoteHint('Couldn’t save. Your draft is still here.');
   return;
  }
 }
 /** Only the live input handler may create or replace a retained draft. */
 private claimNoteInput(value:string):void{
  if(this.noteBefore===undefined)return;
  this.noteDraftOwner=this.noteInputOwner;
  draftsFor(this.deps.app,this.deps.file).set(this.notePath,{owner:this.noteInputOwner,version:this.noteVersion,path:this.notePath,before:this.noteBefore,value});
 }
 private confirmNote(before:string,after:string,value:string,version:number,owner:object|undefined):void{
  const drafts=noteDrafts.get(this.deps.app)?.get(this.deps.file),current=drafts?.get(this.notePath);
  if(!drafts||!current||current.before!==before)return;
  // Reopened sheets may confirm the exact authority they witnessed, but cannot
  // claim it or advance a later input belonging to that other physical sheet.
  if(current.owner===owner&&current.version===version&&current.value===value){drafts.delete(this.notePath);if(!drafts.size){const files=noteDrafts.get(this.deps.app)!;files.delete(this.deps.file);if(!files.size)noteDrafts.delete(this.deps.app);}}
  else if(current.owner===this.noteInputOwner&&current.version>version)drafts.set(this.notePath,{...current,before:after});
 }
 private saveNote(value=this.note?.getValue(),explicit=false,draining=false):void{
  const quickNote=this.deps.actions.quickNote;if(!this.live()||value===undefined||!quickNote||this.noteBefore===undefined||!this.note||this.note.inputEl.disabled)return;
  const request={value,explicit,version:this.noteVersion,owner:this.noteDraftOwner};
  if(draining&&sameNoteRequest(this.noteAttempt,request))return;
  if(this.busy.has('note')){if(!sameNoteRequest(this.noteAttempt,request))this.noteQueued=request;return;}
  if(value===this.noteSaved&&!explicit&&!this.noteDirty)return;
  this.noteAttempt=request;this.noteRead++;this.busy.add('note');
  const slot=writeSlot(this.deps.app,this.deps.file,this.notePath),prior=slot.pending,pending={promise:Promise.resolve()};
  slot.pending=pending;slot.revision++;
  // One key-wide promise includes the whole queue, so a reopened sheet cannot start
  // another writer before every request from the old sheet has settled.
  pending.promise=Promise.resolve(prior?.promise).then(async()=>{
   let next:typeof request|undefined=request;
   while(next&&this.live()){
    this.noteAttempt=next;this.noteFailure=undefined;
    const {value,explicit,version,owner}=next,before=this.noteBefore!;
    let publication:typeof this.playlistNoteMetadata;
    try{
     if(!this.sameNote())throw Error('Library: the note moved; reopen Quick note');
     if(!this.noteSourceCurrent(before))return;
     if(value!==this.noteSaved||explicit||this.noteDirty){
      if(value!==this.noteSaved||Object.hasOwn(splitMediaFrontmatter(before).fm,'Quick Note')){
       const after=writeQuickNote(before,value);
       if(this.deps.live&&this.playlistAddRow&&after!==before){
        publication={text:after};this.playlistNoteMetadata=publication;
       }
       if(this.deps.live||this.deps.runtimeActive){
        // Save uses the full sheet admission. A confirmed Undo retains the editor lifetime
        // separately so losing this title cannot masquerade as a runtime shutdown.
        const forward=this.deps.runtimeActive?Object.assign(()=>this.live(),{runtimeActive:this.deps.runtimeActive}):this.live;
        await quickNote(this.deps.file,value,before,forward);
       }else await quickNote(this.deps.file,value,before);
       if(!this.live()&&!(publication&&this.playlistNoteMetadata===publication&&this.ownedTitleCacheMissing()))return;
       this.confirmNote(before,after,value,version,owner);this.noteBefore=after;this.noteSaved=value;
      }
      if(version===this.noteVersion){this.noteDirty=false;this.setNoteHint();}
     }
    }catch(error:unknown){if(publication&&this.playlistNoteMetadata===publication)this.playlistNoteMetadata=undefined;this.noteDirty=true;if(this.live()&&!(error instanceof ProductionEditCancelledError)){this.noteFailure={error};
     const drafts=draftsFor(this.deps.app,this.deps.file),draft=drafts.get(this.notePath);
     if(draft&&draft.owner===owner&&draft.version===version&&draft.before===before)drafts.set(this.notePath,{...draft,failure:{error}});
     this.setNoteHint('Couldn’t save. Your draft is still here.');
     showFailure(error,draftFailure(error));}}
    next=this.noteQueued;this.noteQueued=undefined;
   }
  }).finally(()=>{this.busy.delete('note');if(slot.pending===pending)slot.pending=undefined;});
  void this.track(pending.promise,true);
 }
 // Wait only for this editor. Primary and Delete are themselves tracked and
 // await departure, so waiting for the entire sheet here would deadlock.
 drainNote():Promise<void>|undefined{
  if(!this.active()||!this.note||this.note.inputEl.disabled)return;
  this.saveNote(undefined,false,true);
  if(this.busy.has('note')){
   this.setNoteHint('Saving…');
   return writeSlot(this.deps.app,this.deps.file,this.notePath).pending?.promise;
  }
 }
 private setNoteHint(message?:string):void{
  const field=this.note?.inputEl;
  if(!message){
   this.noteHint?.remove();this.noteHint=undefined;field?.removeAttribute('aria-describedby');
   return;
  }
  if(this.noteHint)this.noteHint.setText(message);
  else if(field){
   const row=field.closest<HTMLElement>('.library-qs-note');
   if(row)this.noteHint=describeAutosave(row,field,message);
  }
 }
 private warned?:NoteRequest;
 allowDeparture(followUp:boolean):boolean{
  if(!this.active()||!this.noteFailure||!this.note)return true;
  const draft=noteDrafts.get(this.deps.app)?.get(this.deps.file)?.get(this.notePath);
  if(!followUp&&(this.warned===this.noteAttempt||draft?.owner!==this.noteDraftOwner))return true;
  this.warned=this.noteAttempt;
  this.setNoteHint('Couldn’t save. Copy your draft before closing. Closing again keeps it for this session.');
  this.note.inputEl.focus();
  return false;
 }
 private async paintPlaylists():Promise<void>{
  const host=this.playlistList,add=this.playlistAddRow,playlists=this.deps.playlists;
  if(!host||!add||!playlists)return;
  const {app,file}=this.deps,read=++this.playlistRead;
  let items:Awaited<ReturnType<typeof playlists.list>>;
  try{items=await playlists.list(file);}catch{return;}
  if(!this.active()||this.playlistList!==host||read!==this.playlistRead)return;
  // Keep the picker invoker connected across metadata refreshes, including Quick note's blur save.
  for(const child of [...host.children])if(child!==add)child.remove();
  for(const item of items){
   const expected=app.vault.getFileByPath(item.path);
   const setting=new Setting(host).setName(item.title).addToggle(toggle=>{
    nameToggle(toggle,item.title);toggle.setValue(item.on);
    toggle.onChange(on=>{
     if(this.quiet||!this.active())return;
     this.optimistic('playlist:'+item.path,()=>undefined,()=>{toggle.setValue(!on);},()=>playlists.toggle(file,item.path,on,expected));
    });
   });
   host.insertBefore(setting.settingEl,add);
  }
 }
 /** A whole Setting row as one button (Add to playlist…, Plex, Delete note…): Enter and Space press it too. */
 private rowButton(el:HTMLElement,press:(event:MouseEvent|KeyboardEvent)=>void):void{
  el.setAttribute('role','button');el.tabIndex=0;el.addEventListener('click',event=>{if(this.active())press(event);});
  el.addEventListener('keydown',event=>{if(this.active()&&(event.key==='Enter'||event.key===' ')){event.preventDefault();press(event);}});
 }
 private currentPlatform():string{return platformName(this.media.fm['Primary Platform']);}
 /** Your usual platforms (the current one always among them), then Other platform…, which asks with the header's picker. */
 private fillPlatforms():void{
  const d=this.platform;if(!d)return;const current=this.currentPlatform(),choices=this.deps.actions.platformChoices?.(this.deps.file)??[];
  d.selectEl.empty();if(!current)d.addOption('','No platform');for(const name of choices.includes(current)||!current?choices:[...choices,current])d.addOption(name,name);d.addOption(OTHER,'Other platform…');d.setValue(current);
 }
 dispose():void{if(this.disposed)return;this.stopWishlist?.();this.stopWishlist=undefined;this.finishDate?.dispose();this.finishDate=undefined;this.statusReadRevision++;this.cancelStatusMetadataWait?.();this.cancelPlaylistNoteWait?.();this.stopStatusObserver();this.saveReview?.(true);this.saveNote(undefined,false,true);this.disposed=true;if(this.ref)this.deps.app.metadataCache.offref(this.ref);this.ref=null;this.syncLength=undefined;this.note=undefined;this.playlistList=undefined;this.playlistAddRow=undefined;this.platform=undefined;this.reviewRefresh=undefined;this.saveReview=undefined;}
 private track<T>(promise:Promise<T>,owned=false):Promise<T>{if(owned&&this.onOwnedSettled){const settled=this.onOwnedSettled(promise);promise=Promise.all([promise,settled]).then(([value])=>value);}this.pending.add(promise);if(owned)this.ownedInFlight++;const remove=()=>{this.pending.delete(promise);if(owned)this.ownedInFlight--;};void promise.then(remove,remove);return promise;}
 /** Seen's store-only answers: after draining Review and Quick note, true when no owned write is in flight or due and none
  *  failed, so the next film can draw at once (#102 r8: 64.9 ms on battery waiting for writes this body didn't have). */
 idle():boolean{
  if(this.active()){this.saveReview?.(true);this.saveNote(undefined,false,true);}
  return this.ownedInFlight===0&&!writeSlot(this.deps.app,this.deps.file,this.notePath).pending&&!this.noteFailure&&!this.reviewFailure&&!this.seenStatusFailure;
 }
 async settled():Promise<void>{
  // Draining flushes each input revision once. Only a new input or explicit field save can retry a refusal.
  let unexpected:{error:unknown}|undefined;
  for(;;){
   if(this.active()){this.saveReview?.(true);this.saveNote(undefined,false,true);}
   const slot=writeSlot(this.deps.app,this.deps.file,this.notePath).pending,pending=[...this.pending,...(slot?[slot.promise]:[])];
   if(!pending.length){if(this.seenStatusFailure)throw this.seenStatusFailure;if(!this.live())return;if(this.noteFailure)throw this.noteFailure.error;if(this.reviewFailure)throw this.reviewFailure.error;if(unexpected)throw unexpected.error;return;}
   for(const result of await Promise.allSettled(pending))if(result.status==='rejected')unexpected??={error:result.reason};
  }
 }
 // Review save: nr not ready, ia inactive, un unchanged, rq requested, wp waiting prior, rd reading, nc no change, wr writing, ok written, cx cancelled, f: error name.
 mountReview(group:HTMLElement):HTMLElement {
  const {app,file}=this.deps,row=new Setting(group).setName('Review');row.settingEl.addClass('library-qs-review');
  const state=(code:string)=>{row.settingEl.dataset.reviewSave=code;};
  const area=new TextAreaComponent(row.controlEl);area.inputEl.rows=3;area.setDisabled(true);describeAutosave(row.settingEl,area.inputEl);
  const refusal=row.settingEl.querySelector('.setting-item-info')?.createDiv({cls:'setting-item-description',attr:{role:'status'}});
  let saved='',owned:string|undefined,ready=false,revision=0,inputRevision=0,requested:string|undefined,attempted:{value:string;version:number}|undefined;
  area.inputEl.addEventListener('input',()=>{if(this.active())inputRevision++;});
  const load=async()=>{
   if(!this.active())return;
   const read=++revision,version=inputRevision;
   const text=await app.vault.read(file);
   if(!this.active()||read!==revision||version!==inputRevision||ready&&area.inputEl.ownerDocument.activeElement===area.inputEl)return;
   const source=reviewSource(text);
   owned=source.owned;area.setValue(source.value).setDisabled(false);saved=area.getValue();ready=true;
  };
  this.reviewRefresh=()=>{if(ready&&area.getValue()===saved&&area.inputEl.ownerDocument.activeElement!==area.inputEl)void this.track(load().catch(this.fail));};
  void this.track(load().catch(this.fail));
  const save=(draining=false)=>{
   if(!ready){state('nr');return;}if(!this.active()){state('ia');return;}
   const value=area.getValue();
   if(value===saved){state('un');if(inputRevision!==attempted?.version){this.reviewFailure=undefined;refusal?.setText('');}return;}
   if(value===requested||draining&&attempted?.value===value&&attempted.version===inputRevision){state('rq');return;}
   attempted={value,version:inputRevision};const read=++revision;requested=value;
   const slot=writeSlot(app,file,this.notePath),prior=slot.pending,pending={promise:Promise.resolve()};slot.pending=pending;slot.revision++;
   state('wp');pending.promise=Promise.resolve(prior?.promise).then(async()=>{
    if(!this.live()){state('cx');return;}this.reviewFailure=undefined;
    const expectedIdentity={path:this.notePath,file};
    const checkIdentity=()=>{if(!productionTarget(file)||file.path!==expectedIdentity.path||app.vault.getFileByPath(expectedIdentity.path)!==expectedIdentity.file)throw Error('Library: the note moved; reopen Review');};
    checkIdentity();state('rd');const before=await app.vault.read(file);if(!this.live()){state('cx');return;}checkIdentity();
    if(!matchesRetainedWriteKind(splitMediaFrontmatter(before).fm,'movie'))throw Error('Library: the media type changed; reopen Review');
    if(reviewSource(before).owned!==owned)throw Error('Review changed. Copy your draft before reopening.');
    const after=setReview(before,value,expectedIdentity.path);
    const wrote=reviewSource(after);
    refusal?.setText('');
    if(after===before){state('nc');if(read===revision)saved=value;return;}
    state('wr');
    await new ProductionEdits(app).replace([{file,before,after,expectedIdentity}],`${this.media.title} · review saved`,undefined,{guard:this.live});
    if(!this.live()){state('cx');return;}state('ok');owned=wrote.owned;
    // Our own serialized Review edit may advance this body's note baseline; external edits never do.
    const drafts=noteDrafts.get(app)?.get(file),draft=drafts?.get(this.notePath);
    const ownsDraft=this.noteDraftOwner===this.noteInputOwner&&draft?.owner===this.noteInputOwner&&draft.before===before;
    if(this.noteBefore===before&&(!this.noteDirty||ownsDraft)){
     this.noteBefore=after;
     if(ownsDraft)drafts!.set(this.notePath,{...draft,before:after});
    }
    if(read===revision)saved=value;
   }).catch((error:unknown)=>{if(this.live()&&!(error instanceof ProductionEditCancelledError)){state(`f:${error instanceof Error&&/^[A-Za-z][A-Za-z0-9]*$/u.test(error.name)?error.name:'Error'}`);this.reviewFailure={error};
    if(this.active())refusal?.setText('Review could not be saved. Copy your draft before reopening.');
    showFailure(error,draftFailure(error));}else state('cx');}).finally(()=>{if(requested===value)requested=undefined;if(slot.pending===pending)slot.pending=undefined;});
   void this.track(pending.promise,true);
  };
  this.saveReview=save;area.inputEl.addEventListener('blur',()=>save());
  return row.settingEl;
 }

}

export class QuickSheet extends MobileModal {
 private body!:QuickSheetBody;
 private draining?:Promise<void|false>;
 close():void{
  if(!this.body||this.deps.runtimeActive?.()===false||this.deps.live?.()===false){super.close();return;}
  void this.depart(false);
 }
 private depart(followUp:boolean):Promise<void|false>{
  if(this.draining)return Promise.resolve(false);
  const finish=()=>{
   if(!this.body.allowDeparture(followUp))return Promise.resolve(false as const);
   if(followUp)return super.whenClosed();
   super.close();return Promise.resolve();
  };
  const pending=this.body.drainNote();
  if(!pending)return finish();
  this.draining=(async()=>{
   try{
    await pending;
    // Include typing that occurred while a previous revision was saving.
    for(let next=this.body.drainNote();next;next=this.body.drainNote())await next;
    return await finish();
   }finally{this.draining=undefined;}
  })();
  return this.draining;
 }
 constructor(private readonly deps:QuickSheetDeps,private readonly media:QuickSheetMedia){super(deps.app);this.resolveInvoker=deps.returnFocus;}
 open():void{if((this.deps.live??this.deps.runtimeActive)?.()===false)return;super.open();if(this.modalEl.isConnected)this.body.startFocus();}
 onOpen():void {
  this.body=new QuickSheetBody(this.deps,quickSheetMedia(this.deps.app,this.deps.file,this.deps.kind)??this.media,{root:this.contentEl,modalEl:this.modalEl,scope:this.scope,alive:()=>this.modalEl.isConnected&&!this.modalEl.inert,leave:()=>this.depart(true)});
  this.modalEl.addClass('library-finish-modal','library-quick-sheet','library-ui');
  for(const close of this.modalEl.querySelectorAll<HTMLElement>(':scope > .modal-close-button, :scope > .modal-header-button:has(svg.lucide-x)'))close.setAttribute('aria-label','Close');
  const b=this.body,root=this.contentEl;b.mountIdentity(root,true);
  const mobile=this.modalEl.classList.contains('library-mobile-sheet');
  if(!mobile)b.mountStatus(root);
  const group=b.group(root);
  if(mobile)b.mountStatus(root,{pickerGroup:group});
  b.mountFinishDate(group);b.mountGrade(group);b.mountFavourite(group);b.mountGameRows(group);b.mountNote(group);b.mountPlaylists(group);b.mountDelete(root);b.mountPrimary(root);b.start();
 }
 refresh(syncLength=true,metadataChanged=false):void{this.body.refresh(syncLength,metadataChanged);}
 onClose():void{this.body.dispose();this.contentEl.empty();this.deps.closed?.();}
}

/** Opens the sheet for a Library note; null when the note isn't a media note. */
export function openQuickSheet(deps:QuickSheetDeps):QuickSheet|null{if((deps.live??deps.runtimeActive)?.()===false)return null;const media=quickSheetMedia(deps.app,deps.file,deps.kind);if(!media)return null;const sheet=new QuickSheet(deps,media);sheet.open();return sheet;}

/** The quiet ••• on a card: it opens the sheet and never reaches the card's own click, press or drag. */
