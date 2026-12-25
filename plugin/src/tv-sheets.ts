import {guardDraft, type DraftGuard} from './draft-guard';
import type {TvReviewRecoveryError} from './tv-log-write';
import {artGlow} from './art-glow';
import {finishArt} from './finish-identity';
import {MetadataUpdateModal} from './metadata-update-modal';
import {MobileModal} from './mobile-sheet';
import {Notice,Setting,SettingGroup,type App,ButtonComponent} from 'obsidian';
import {GRADES} from './media-lens-schemas';
import {displayGrade,MARK_FINISHED} from './display-format';
import {attachQuickDates} from './quick-dates';
import {tvToday,validateTvDate,type TvWritePlan} from './tv-writer';
import {TvGuideOwnershipError} from './tv-guide-plan';
type DateParser = (text:string)=>Date|null;
const addGrades = GRADES.filter(grade=>grade!=='D+'&&grade!=='D-');
export interface TvFinishValue {grade:string;date:string;review:string;favorite?:boolean;}
export interface TvFinishOptions {
 title:string;itemTitle:string;subtitle:string;year?:string;image?:string;episode?:boolean;

 withReview?:boolean;
 scopedAdd?:{parseNaturalDate:DateParser;opened?:(root:HTMLElement)=>void};
 grade?:string;date?:string;review?:string;favorite?:boolean;required:boolean;primary:string;
 /** The day it aired, for the date's On release choice. */
 release?:string;
 save:(value:TvFinishValue)=>Promise<void>;cancel?:()=>void;
 /** Once a saved sheet has closed, so the next sheet opens on a clear screen. */
 saved?:()=>void;
 retainDraft?:(error:unknown)=>boolean;
}
/** Shared native controls, hosted either in the picker step or a standalone command modal. */
export class TvFinishForm {
 private primary?:ButtonComponent;private error!:HTMLElement;private meta?:HTMLElement;private value:TvFinishValue;private busy=false;
 private phrase?:HTMLInputElement;
 private reviewInput?:HTMLTextAreaElement;
 private recovering=false;
 get recovery():boolean{return this.recovering;}
 get saving():boolean{return this.busy&&!this.retired;}
 private readonly initial:TvFinishValue;
 get completion(){return {grade:this.value.grade,date:this.value.date};}
 get dirty():boolean{
  const a=this.initial,b=this.value;
  return a.grade!==b.grade||a.date!==b.date||a.favorite!==b.favorite||a.review!==b.review;
 }
 private guarded=false;
 private retired=false;
 private releaseRetry?:()=>void;
 constructor(private contentEl:HTMLElement,private options:TvFinishOptions,private close:()=>void,private sheet?:HTMLElement,private confirming?:()=>boolean){this.value={grade:options.grade??'',date:sheet?(options.date||tvToday()):(options.date??tvToday()),review:options.review??'',...(options.favorite===undefined?{}:{favorite:options.favorite})};this.initial={...this.value};}

 mount():void {
 const root=this.contentEl;root.empty();root.addClass('library-finish');
 const item=root.createDiv({cls:'library-finish-item'+(this.options.episode?' is-episode':'')});
 const art=item.createDiv({cls:'library-finish-art'});
 const image=this.options.image&&/^(?:https:\/\/image\.tmdb\.org\/t\/p\/|app:\/\/|data:image\/|blob:)/u.test(this.options.image)?this.options.image:undefined;
 const modal=root.closest<HTMLElement>('.modal');
 if(image)artGlow(modal,image);
 finishArt(art,image,'tv',()=>{if(modal?.contains(art))artGlow(modal,null);});
 const identity=item.createDiv({cls:'library-finish-identity'}),title=identity.createEl('h3',{text:this.options.itemTitle});
 if(this.options.year)title.createSpan({cls:'library-finish-year',text:' '+this.options.year});
 this.meta=identity.createDiv({cls:'library-finish-meta',text:this.options.subtitle});

 const add=this.options.scopedAdd;
 let applyDate:(day:string)=>void;
 let clearPhrase:()=>void;
 const group=new SettingGroup(root.createDiv({cls:'library-finish-group'})).addSetting(setting=>{
  const label=this.options.episode?'Watched':'Finished';
  setting.setName(label).addText(text=>{
   text.inputEl.type='date';
   text.inputEl.setAttribute('aria-label',label);
   if(add)text.inputEl.max=tvToday();
   const pick=(value:string)=>{this.value.date=value;clearPhrase?.();this.validate();};
   text.setValue(this.value.date).onChange(pick);
   const quick=attachQuickDates(setting,text,this.options.release,new Date(),{pick});
   applyDate=day=>{text.setValue(day);pick(day);quick.refresh();};
  });
 }).addSetting(setting=>{setting.setName('Grade').addDropdown(dropdown=>{
  dropdown.selectEl.setAttribute('aria-label','Grade');
  dropdown.addOption('',this.options.required?'Choose…':'No grade');
  for(const grade of add?addGrades:GRADES)dropdown.addOption(grade,displayGrade(grade));
  dropdown.setValue(this.value.grade).onChange(value=>{this.value.grade=value;this.validate();});
 });});
 if(add)group.addSetting(setting=>{
  setting.setName('Date phrase').setClass('library-tv-date-phrase').addText(text=>{
   const field=this.phrase=text.inputEl;
   field.setAttribute('aria-label','Date phrase');
   text.setPlaceholder('e.g. last Friday');
   const preview=setting.controlEl.createSpan({attr:{role:'status'}});
   let day='';
   clearPhrase=()=>{text.setValue('');preview.empty();day='';};
   const use=()=>{if(day){applyDate(day);field.focus();}};
   text.onChange(value=>{
    preview.empty();day='';
    this.validate();
    if(!value.trim())return;
    const parsed=add.parseNaturalDate(value);
    if(!parsed||!Number.isFinite(parsed.getTime())){preview.setText('Not recognized');return;}
    const iso=tvToday(parsed);
    if(iso>tvToday()){preview.setText('Choose today or earlier');return;}
    try{validateTvDate(iso);}catch{preview.setText('Not recognized');return;}
    day=iso;
    new ButtonComponent(preview).setButtonText('Use '+parsed.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'})).onClick(use);
   });
   field.addEventListener('keydown',event=>{
    if(event.key!=='Enter'||event.isComposing)return;
    event.preventDefault();event.stopPropagation();use();
   });
  });
 });
 if(this.value.favorite!==undefined)group.addSetting(setting=>{setting.setName('Favourite').addToggle(toggle=>{toggle.setValue(this.value.favorite===true).onChange(value=>{this.value.favorite=value;});});});
 if(this.options.episode||this.options.withReview)new SettingGroup(root.createDiv({cls:'library-finish-group is-review'})).addSetting(setting=>{setting.setName('Review').setClass('library-tv-review').addTextArea(area=>{this.reviewInput=area.inputEl;area.inputEl.rows=4;area.inputEl.setAttribute('aria-label', 'Review');area.setValue(this.value.review).onChange(value=>{this.value.review=value;});});});
 this.error=root.createDiv({cls:'library-finish-error',attr:{role:'status'}});
 const actions=root.createDiv({cls:'modal-button-container library-finish-actions'});
 if(add)new ButtonComponent(actions).setButtonText('Cancel').onClick(()=>this.close());
 this.primary=new ButtonComponent(actions).setButtonText(this.options.primary).setCta().onClick(()=>{void this.submit();});
 this.validate();
 }
 /** Facts that arrive after the step opens (network, seasons) fill the meta line in place. */
 setMeta(text:string):void{if(this.meta&&text)this.meta.textContent=text;}
 private validate():void {let valid=this.options.scopedAdd
  ? addGrades.includes(this.value.grade)&&this.value.date<=tvToday()&&!this.phrase?.value.trim()
  : !this.options.required||GRADES.includes(this.value.grade);try{validateTvDate(this.value.date);}catch{valid=false;}this.primary?.setDisabled(!valid||this.busy);}
 private guardDraft(guard:boolean):void {
  this.guarded=guard;
  if(guard)this.sheet?.setAttribute('data-sheet-swipe-ignore','');
  else this.sheet?.removeAttribute('data-sheet-swipe-ignore');
 }
 preventDismissal():boolean {
  if(!this.guarded)return false;
  this.reviewInput?.focus();
  return true;
 }
 retire():void {
  this.retired=true;
  this.releaseRetry?.();
  this.releaseRetry=undefined;
  if(this.guarded)this.guardDraft(false);
 }
 private recoverDraft(input:HTMLTextAreaElement,message:string,error:unknown):void {
  // Retry restores note images independently. It cannot acknowledge the submitted draft.
  this.recovering=true;
  const actions=this.primary!.buttonEl.parentElement!;
  this.primary!.buttonEl.remove();
  this.primary=undefined;
  const warning='This draft may be the only copy.';
  this.error.id='library-tv-draft-'+crypto.randomUUID();
  input.setAttribute('aria-describedby',this.error.id);
  this.error.setText(warning+' Copy or discard it before closing. '+message);
  const discard=new ButtonComponent(actions).setButtonText('Discard draft').onClick(()=>{
   if(this.retired)return;
   this.guardDraft(false);
   this.close();
  });
  const copy=new ButtonComponent(actions).setButtonText('Copy draft').setCta().onClick(()=>{
   if(this.retired||!this.guarded||copy.buttonEl.disabled)return;
   copy.setDisabled(true);
   const manual=()=>{
    if(this.retired||!this.guarded)return;
    copy.setDisabled(false);
    this.error.setText(warning+' Draft selected. Copy it manually before discarding it.');
    input.focus();
    input.select();
   };
   try {
    const clipboard=input.ownerDocument.defaultView?.navigator.clipboard;
    if(!clipboard?.writeText){manual();return;}
    void clipboard.writeText(input.value).then(()=>{
     if(this.retired||!this.guarded)return;
     this.guardDraft(false);
     this.error.setText('Draft copied. Check both notes before trying again.');
     discard.setButtonText('Close');
     discard.buttonEl.focus();
    },manual);
   }catch{manual();}
  });
  if(this.sheet?.classList.contains('library-mobile-sheet')&&this.sheet.isConnected&&error instanceof Error){
   const recovery=(error as TvReviewRecoveryError).takeRetry?.(input.ownerDocument);
   if(recovery){
    this.releaseRetry=()=>recovery.release();
    // The footer is fixed. Keep the third action in the scrollable body and
    // remove unrelated editing controls from the guarded draft's tab order.
    this.contentEl.querySelector<HTMLElement>('.library-finish-group:not(.is-review)')?.hide();
    const retry=new ButtonComponent(this.contentEl).setButtonText('Retry recovery');
    const button=retry.buttonEl;
    button.setAttribute('aria-describedby',this.error.id);
    button.addClass('library-tv-retry');
    retry.onClick(async()=>{
     if(this.retired||button.disabled||!button.isConnected)return;
     retry.setDisabled(true);
     const result=await recovery.retry();
     if(this.retired||!button.isConnected)return;
     if(result.retryable)retry.setDisabled(false);
     else button.remove();
     const prefix=this.guarded?warning+' Copy or discard it before closing. ':'Draft copied. ';
     this.error.setText(prefix+result.message);
     if(input.ownerDocument.activeElement===input.ownerDocument.body&&!this.sheet?.closest('[inert]'))input.focus();
    });
   }
  }
  input.focus();
 }
 async submit():Promise<void>{
  if(this.retired||this.recovering||this.busy||this.confirming?.())return;
  this.validate();
  if(this.primary?.buttonEl.disabled)return;
  this.busy=true;
  this.validate();
  this.contentEl.inert=true;
  const input=this.options.retainDraft&&this.reviewInput;
  if(input){
   input.readOnly=true;
   this.guardDraft(true);
  }
  try{
   const {favorite,...rest}=this.value;
   await this.options.save(favorite===undefined||favorite===this.options.favorite?rest:{...rest,favorite});
   if(this.retired)return;
   if(input)this.guardDraft(false);
   this.close();
  }catch(error){
   if(this.retired)return;
   this.contentEl.inert=false;
   const message=error instanceof Error?error.message:'Couldn’t save · preview unavailable';
   if(input&&this.options.retainDraft?.(error)){
    this.recoverDraft(input,message,error);
    return;
   }
   if(input){
    this.guardDraft(false);
    input.readOnly=false;
   }
   this.error.textContent=message;
  }finally{
   this.busy=false;
   if(!this.retired&&!this.recovering)this.validate();
  }
 }
}
export class TvFinishModal extends MobileModal {
 private draft?:DraftGuard;
 private form?:TvFinishForm;private saved=false;
 constructor(app:App,private options:TvFinishOptions){super(app);}
 onOpen():void{this.setTitle(this.options.title);this.modalEl.addClass('library-tv-native','library-finish-modal','library-ui');this.form=new TvFinishForm(this.contentEl,{...this.options,save:async value=>{await this.options.save(value);this.saved=true;}},()=>this.close(),this.modalEl,()=>Boolean(this.draft?.confirming));this.form.mount();
 if(this.options.scopedAdd)this.options.scopedAdd.opened?.(this.modalEl);
 else this.draft=guardDraft(this,this.options.episode||this.options.withReview?'review':'activity',()=>Boolean(this.form?.dirty));
 this.scope.register(['Mod'],'Enter',()=>{void this.form?.submit();return false;});
 this.scope.register([],'Enter',event=>{
  const tag=(event.target as HTMLElement|null)?.tagName;
  if(tag==='TEXTAREA'||tag==='BUTTON'||(event.target as HTMLElement|null)?.closest('.library-tv-date-phrase'))return;
  void this.form?.submit();return false;
 });}
 close():void{
  if(this.form?.preventDismissal()||(!this.saved&&this.form?.saving))return;
  const finish=()=>{this.form?.retire();super.close();};
  // An uncertain write already has its own Copy / Discard recovery controls.
  if(this.saved||this.form?.recovery||!this.draft)finish();
  else this.draft.dismiss(finish);
 }
 dispose():void{this.draft?.dispose();this.form?.retire();super.dispose();}
 onClose():void{this.draft?.dispose();this.form?.retire();if(!this.saved)this.options.cancel?.();this.contentEl.empty();if(this.saved)this.options.saved?.();}
}
export type TvAddFinishArgs = [
 show:{name:string;year?:string;poster?:string;network?:string},
 dates:{date:string;releaseDate?:string},
 bind:((root:HTMLElement)=>(()=>void)|undefined)|undefined,
 parseNaturalDate:DateParser,
 parent:HTMLElement,
];
type TvSelection={rating:string;date:string};

/** Return only a selection. The scoped picker still confirms each identity and owns the import. */
export async function openTvFinish(app:App,signal:AbortSignal,...[show,dates,bind,parseNaturalDate,parent]:TvAddFinishArgs):Promise<TvSelection|null>{
 if(signal.aborted||!parent.isConnected)return null;
 let release:(()=>void)|undefined,observer:MutationObserver|undefined,abort:(()=>void)|undefined;
 try{
  return await new Promise<TvSelection|null>(resolve=>{
   let selection:TvSelection|null=null;
   const modal=new TvFinishModal(app,{
    title:MARK_FINISHED,itemTitle:show.name,year:show.year,subtitle:show.network||'Series',image:show.poster,
    date:dates.date,release:dates.releaseDate,required:true,primary:'Select',
    scopedAdd:{parseNaturalDate,opened:root=>{release=bind?.(root);}},
    save:async({grade,date})=>{selection={rating:grade,date};},
    saved:()=>resolve(parent.isConnected&&!signal.aborted?selection:null),cancel:()=>resolve(null),
   });
   abort=()=>{modal.dispose();resolve(null);};
   signal.addEventListener('abort',abort,{once:true});
   observer=new MutationObserver(()=>{if(!parent.isConnected)abort?.();});
   observer.observe(parent.ownerDocument.body,{childList:true,subtree:true});
   modal.open();
  });
 }finally{
  observer?.disconnect();
  if(abort)signal.removeEventListener('abort',abort);
  release?.();
 }
}
export interface EpisodeReviewForm {code:string;title:string;show:string;still?:string;grade:string;date:string;review:string;favorite?:boolean;}
export class TvReviewSheet extends TvFinishModal {
 constructor(app:App,form:EpisodeReviewForm,save:(value:EpisodeReviewForm)=>Promise<void>,retainDraft?:TvFinishOptions['retainDraft']){super(app,{retainDraft,title:'Review episode',itemTitle:form.title,subtitle:form.show+' · '+form.code,image:form.still,episode:true,required:false,grade:form.grade,date:form.date,review:form.review,favorite:form.favorite,primary:'Save',save:value=>save({...form,...value,favorite:value.favorite})});}
}
export interface UpdateSheetPlan extends TvWritePlan {
 openLibrary?: {key: string; facts: string};
 googleBooks?: {id: string};
 details?: {synced: string[]; skipped: string[]};
}
function showBookSource(rows: HTMLElement, {key, facts}: NonNullable<UpdateSheetPlan['openLibrary']>): HTMLElement {
 const record = rows.createDiv({cls:'library-book-update-source'});
 if (/^\/(?:works\/OL\d+W|books\/OL\d+M)$/u.test(key)) {
  record.createEl('a', {
   text: key.endsWith('W') ? 'Open Library · Work' : 'Open Library · Edition',
   attr: {href:'https://openlibrary.org' + key, target:'_blank', rel:'noopener noreferrer'},
  });
 }
 record.createDiv({cls:'setting-item-description', text:facts});
 return record;
}
function showPropertyChanges(rows: HTMLElement, changes: TvWritePlan['changes'], details: NonNullable<UpdateSheetPlan['details']>, book: boolean): void {
 for (const both of [true, false]) {
  const group = changes.filter(change => details.synced.includes(change.label) === both);
  if (!group.length) continue;
  new Setting(rows).setName(both ? 'Properties and Details' : 'Properties only').setHeading();
  for (const change of group) {
   const display = (value = '') => book && change.label === 'Progress' && /^\d+(?:\.\d+)?$/u.test(value) ? value + '%' : value;
   const description = change.before ? display(change.before) + ' → ' + display(change.after) : display(change.after);
   new Setting(rows).setName(change.label).setDesc(description);
   if (details.skipped.includes(change.label)) {
    rows.createDiv({cls:'setting-item-description', text:`Details left unchanged. Check the ${change.label} row after saving.`});
   }
  }
 }
}
interface EditionChoice {
 pick: (active: () => boolean) => Promise<boolean>;
 back: () => void;
 close?: () => void;
}
export class TvUpdateSheet extends MetadataUpdateModal {
 private reviewingEdition = false;
 private editionAction?: ButtonComponent;
 private generation=0;private primary?:ButtonComponent;private plan?:TvWritePlan;private rows!:HTMLElement;private message!:HTMLElement;
 constructor(app:App,private itemTitle:string,private loadPlan:()=>Promise<UpdateSheetPlan>,private write:(plan:TvWritePlan)=>Promise<void>,private source='TMDB',private markChecked?:()=>Promise<void>,private edition?:EditionChoice,private dismissed?:()=>void){super(app);}
 onOpen():void{this.setTitle('Update '+this.itemTitle);this.modalEl.addClass('library-tv-native','library-finish-modal','library-ui');this.contentEl.empty();this.contentEl.addClass('library-update');this.message=this.contentEl.createDiv({cls:'setting-item-description',attr:{role:'status'}});this.rows=this.contentEl.createDiv();const buttons=this.contentEl.createDiv({cls:'modal-button-container library-finish-actions'});this.primary=new ButtonComponent(buttons).setButtonText(this.markChecked?'Save':'Update').setCta().setDisabled(true).onClick(()=>{void this.submit();});void this.check();}
 private addEditionAction(record: HTMLElement, generation: number, focus: boolean): void {
  const choice = this.edition;
  if (!choice) return;
  const active = () => generation === this.generation && this.modalEl.isConnected;
  const action = this.editionAction = new ButtonComponent(record)
   .setButtonText(this.reviewingEdition ? 'Back to work' : 'Find edition by ISBN…');
  action.onClick(async () => {
   if (!active() || this.modalEl.inert || action.buttonEl.disabled) return;
   action.setDisabled(true);
   if (this.reviewingEdition) {
    choice.back();
    this.reviewingEdition = false;
    await this.check(true);
    return;
   }
   const disabled = this.primary?.buttonEl.disabled ?? true;
   this.primary?.setDisabled(true);
   let picked = false;
   try { picked = await choice.pick(active); }
   catch { if (active()) this.message.setText('Couldn’t reach Open Library. Try again.'); }
   if (!active()) return;
   if (picked) {
    this.reviewingEdition = true;
    await this.check(true);
   } else {
    action.setDisabled(false);
    this.primary?.setDisabled(disabled);
    action.buttonEl.focus();
   }
  });
  if (focus) action.buttonEl.focus();
 }
 private async check(focus = false):Promise<void>{
  this.editionAction = undefined;
  const generation=++this.generation;this.plan=undefined;this.primary?.setDisabled(true);this.message.setText('Checking '+this.source+'…');this.rows.empty();
  try{
   const plan=await this.loadPlan();if(generation!==this.generation||!this.modalEl.isConnected)return;
   if(this.source==='Open Library'&&plan.openLibrary){
    const record = showBookSource(this.rows,plan.openLibrary);
    if(this.reviewingEdition || /^\/works\/OL\d+W$/u.test(plan.openLibrary.key))this.addEditionAction(record,generation,focus);
   }
   if(this.source==='Google Books' && plan.googleBooks && /^[A-Za-z0-9_-]{1,128}$/u.test(plan.googleBooks.id)) {
    this.rows.createDiv({cls:'library-book-update-source'}).createEl('a',{text:'Google Books · Edition',attr:{href:'https://books.google.com/books?id='+encodeURIComponent(plan.googleBooks.id),target:'_blank',rel:'noopener noreferrer'}});
   }
   if(!plan.changes.length){
    if(!this.markChecked){new Notice(this.itemTitle+' is up to date');this.close();return;}
    this.plan=plan;this.message.setText('No changes from '+this.source);this.primary?.setButtonText('Mark checked').setDisabled(false);return;
   }
   this.message.empty();this.plan=plan;this.primary?.setButtonText(this.markChecked?'Save':'Update');
   if(plan.details)showPropertyChanges(this.rows,plan.changes,plan.details,this.source==='Open Library'||this.source==='Google Books');
   else for(const group of ['New','Changed','Removed on TMDB'] as const){const changes=plan.changes.filter(c=>c.group===group);if(!changes.length)continue;new Setting(this.rows).setName(group).setHeading();for(const change of changes.slice(0,group==='Changed'?8:changes.length))new Setting(this.rows).setName(updateLabel(change.label,this.itemTitle)).setDesc(change.before!==undefined?change.before+' → '+change.after:'');if(group==='Changed'&&changes.length>8)new Setting(this.rows).setDesc(`and ${changes.length-8} more`);}
   this.primary?.setDisabled(!plan.documents.length);
  }catch(error){
   if(generation!==this.generation||!this.modalEl.isConnected)return;
   if(error instanceof TvGuideOwnershipError){this.message.setText(error.message);return;}
   this.message.setText(this.source==='TMDB'?"TMDB didn’t answer":error instanceof Error?error.message:'Couldn’t reach Open Library · try again');
   if(this.reviewingEdition)this.addEditionAction(this.rows.createDiv({cls:'library-book-update-source'}),generation,true);
   new Setting(this.rows).addButton(button=>button.setButtonText('Try again').onClick(()=>{if(generation===this.generation)void this.check();}));
  }
 }
 private async submit():Promise<void>{
  const plan=this.plan;
  if(!plan||this.primary?.buttonEl.disabled)return;
  this.plan=undefined;
  this.primary?.setDisabled(true);
  this.editionAction?.setDisabled(true);
  await this.commitUpdate(this.message,()=>!plan.changes.length&&this.markChecked?this.markChecked():this.write(plan));
 }
 onClose():void{this.generation++;this.dismissed?.();this.edition?.close?.();this.contentEl.empty();}
}
/** Rows sit under "Update <show>", so a label that repeats the show ("Chernobyl (2019) · Airing Status")
 * keeps only its field, in sentence case ("Airing status"). Episode labels ("S2 E4 title") are kept. */
export function updateLabel(label:string,itemTitle:string):string {
 const parts=label.split(' · ');if(parts.length<2)return label;
 const head=parts[0].replace(/\s*\(\d{4}\)$/u,'').trim();if(head.toLowerCase()!==itemTitle.replace(/\s*\(\d{4}\)$/u,'').trim().toLowerCase())return label;
 const rest=parts.slice(1).join(' · ').replace(/_/gu,' ');return rest.charAt(0).toUpperCase()+rest.slice(1).replace(/\b([A-Z])([a-z]+)/gu,(_m,a:string,b:string)=>a.toLowerCase()+b);
}
