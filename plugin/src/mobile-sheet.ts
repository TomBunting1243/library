import {bindDesktopFinishFocus} from './desktop-sheet-focus';
import {libraryMotionReduced, onLibraryMotionChange} from './motion-preference';
/** Opt-in Library native presentation. Native Modal retains its focus/keyboard scope. */
import {reportError} from './error-report';
import type {Menu} from 'obsidian';
import {Modal, SuggestModal, FuzzySuggestModal, Platform, Scope, type FuzzyMatch} from 'obsidian';
export type SheetSize = 'content' | 'task';
const active = new WeakMap<Document, MobileSheetPresentation>();
type BindSheet = (root: HTMLElement) => (() => void) | undefined;
const looks = new WeakMap<Modal['app'], BindSheet>();
// Only the adapter's own root opts in. Shared pieces inside other dialogs do not confer ownership.
const publicSheet = [
 '.library-ui:is(.library-match-picker,.library-person-picker,.library-hub-action,.library-waiting-sheet)',
 '.library-ui:is(.library-search,.library-finish-modal,.library-title-history)',
 '.library-ui:is(.library-list-add,.library-playlist-add,.library-playlist-suggest)',
 '.library-ui:is(.library-checkup,.library-art-modal,.library-lens-sheet)',
 '.library-ui:is(.library-marginalia-sheet,.library-slotbox-sheet,.library-theater-add,.library-card-sheet)',
 '.library-note-picker,.library-confirm-sheet,.library-shots-modal',
 '.library-list-candidate,.library-game-platform-picker,.library-book-update-picker,.library-tv-episode-picker',
 '.library-wrap-line-picker,.library-connections-hide,.library-theater-film-picker',
].join(',');
/** A modal belongs to an app, including when Obsidian adopts it into a popout. */
export function registerSheetAppearance(app: Modal['app'], bind: BindSheet): () => void {
 const current: BindSheet = root => bind(root);
 looks.set(app,current);
 return () => {if (looks.get(app) === current) looks.delete(app);};
}
/** For Library controls outside the adapter. Release when that control is retired. */
export function bindOwnedRoot(app: Modal['app'], root: HTMLElement): (() => void) | undefined {
 return looks.get(app)?.(root);
}
const presentations = new WeakMap<Modal, MobileSheetPresentation>();
const ownedElements = new WeakSet<HTMLElement>();
const focusResolvers = new WeakMap<HTMLElement,()=>HTMLElement|null>();
const reviewField = '.library-finish-group.is-review textarea, .library-qs-review textarea';
const fieldMaxHeight = '--library-sheet-field-max-height';
export const registerSheetFocusResolver=(control:HTMLElement,resolve:()=>HTMLElement|null):void=>{focusResolvers.set(control,resolve);};
export const sheetFocusResolver=(control:HTMLElement|null):(()=>HTMLElement|null)|undefined=>control?focusResolvers.get(control):undefined;
export class MobileSheetPresentation {
 private unbind?: () => void;
 private releaseDesktopFocus?: () => void;
 releaseAppearance():void {this.releaseDesktopFocus?.();this.releaseDesktopFocus=undefined;this.unbind?.();this.unbind=undefined;}
 private entering=false;
 private animations: Animation[]=[]; private frame=0; private stopped=false; private closing?:Promise<void>;
 private cappedField?:{area:HTMLTextAreaElement;before:string};
 private cleanup:Array<()=>void>=[]; private moved:HTMLElement[]=[]; private parent?:MobileSheetPresentation;
 private invoker:HTMLElement|null; private focusKey:string|null=null; private win:Window|null=null;
 readonly mobile:boolean;
 constructor(readonly owner:Modal,_size:SheetSize,private resolveInvoker?:()=>HTMLElement|null){
  presentations.set(owner,this);const doc=owner.modalEl.ownerDocument;this.invoker=doc.activeElement as HTMLElement|null;this.focusKey=this.invoker?.id||null;this.resolveInvoker??=sheetFocusResolver(this.invoker);owner.modalEl.inert=false;
  this.mobile=Platform.isMobile||doc.body.classList.contains('is-mobile');if(!this.mobile)return;
  owner.modalEl.inert=false;ownedElements.add(owner.modalEl);owner.modalEl.classList.add('library-mobile-sheet');// Legacy callers may still request content; every owned mobile sheet now shares one available-height shell.
  owner.modalEl.dataset.sheetSize='task';
  const native=owner as Modal&{shouldAnimateOpen?:boolean};if('shouldAnimateOpen' in native)native.shouldAnimateOpen=false;
 }
 present():void{
  const {owner}=this,doc=owner.modalEl.ownerDocument,win=doc.defaultView;
  const bind=looks.get(owner.app);
  if(bind&&!this.stopped&&!this.closing&&!this.unbind&&owner.modalEl.matches(publicSheet)) this.unbind=bind(owner.modalEl);
  if(!win||this.stopped||this.closing)return;
  if(!this.mobile){this.releaseDesktopFocus??=bindDesktopFinishFocus(owner.modalEl);return;}
  // Native open can adopt the modal into the phone sidebar's document.
  this.win=win;
  this.parent=active.get(doc);
  // A child covers its parent: the parent stays under it, inert, so nothing flashes on the way in or out and one scrim dims the page.
  if(this.parent&&this.parent!==this){this.parent.owner.containerEl.classList.add('library-sheet-suspended');this.parent.owner.containerEl.inert=true;owner.containerEl.classList.add('library-sheet-stacked');}
  active.set(doc,this);
  const blockClosing=(event:Event)=>{if(this.closing){event.preventDefault();event.stopImmediatePropagation();}};
  owner.containerEl.addEventListener('click',blockClosing,true);this.cleanup.push(()=>owner.containerEl.removeEventListener('click',blockClosing,true));
  this.layout();this.attachReviewTapAway(doc);this.attachDrag();
  this.cleanup.push(onLibraryMotionChange(doc, reduced => {if (reduced) this.cancelAnimations();}));
  const apply=()=>{this.frame=0;const vv=win.visualViewport;
   // One viewport owner; innerHeight/100dvh fallback when visualViewport is unavailable.
   const values:Record<string,string>={'--library-sheet-height':`${Math.round(vv?.height??win.innerHeight)}px`,'--library-sheet-width':`${Math.round(vv?.width??win.innerWidth)}px`,'--library-sheet-top':`${Math.round(vv?.offsetTop??0)}px`,'--library-sheet-left':`${Math.round(vv?.offsetLeft??0)}px`,'--jp-vv':`${Math.round(vv?.height??win.innerHeight)}px`,'--jp-vv-top':`${Math.round(vv?.offsetTop??0)}px`};
   for(const [name,value] of Object.entries(values))if(owner.modalEl.style.getPropertyValue(name)!==value)owner.modalEl.style.setProperty(name,value);this.revealFocus();};
  const queue=()=>{if(!this.frame)this.frame=win.requestAnimationFrame(apply);};apply();
  for(const [target,event] of [[win.visualViewport,'resize'],[win.visualViewport,'scroll'],[win,'orientationchange'],[win,'resize']] as const){target?.addEventListener(event,queue);this.cleanup.push(()=>target?.removeEventListener(event,queue));}
  for(const event of ['focusin','focusout','input','select']){owner.contentEl.addEventListener(event,queue);this.cleanup.push(()=>owner.contentEl.removeEventListener(event,queue));}
  if(owner.modalEl.matches('.jp-sheet')){
   // Home/End can keep scrolling the step after the phone has resized. Recheck
   // only the same title field inside its own scroller. A fresh gesture wins.
   const lifetime=new win.AbortController(),options={signal:lifetime.signal,capture:true};
   let title:Element|null=null,until=0;
   const watch=()=>{
    const field=doc.activeElement;
    until=win.performance.now()+100;
    title=owner.contentEl.contains(field)&&field?.matches('.jp-step-body input.jp-input')?field:null;
   };
   const cancel=()=>{title=null;};
   owner.contentEl.addEventListener('keydown',event=>{
    if(!event.isComposing&&(event.key==='Home'||event.key==='End'))watch();else cancel();
   },options);
   win.addEventListener('resize',watch,options);
   win.visualViewport?.addEventListener('resize',watch,options);
   for(const event of ['wheel','pointerdown','touchstart','focusout'])owner.contentEl.addEventListener(event,cancel,{...options,passive:true});
   owner.contentEl.addEventListener('scroll',event=>{
    if(!title||title!==doc.activeElement||title.closest('.jp-step-body')!==event.target)return;
    const now=win.performance.now();
    if(now>until){cancel();return;}
    until=now+100;queue();
   },options);
   // A scrollend for our own correction can arrive before the keyboard's
   // inertial scroll finishes. Expire after a quiet gap, before further navigation.
   this.cleanup.push(()=>lifetime.abort());
  }
  this.cleanup.push(()=>this.clearFieldCap());
  const selection=()=>{if(owner.modalEl.contains(doc.activeElement))queue();};doc.addEventListener('selectionchange',selection);this.cleanup.push(()=>doc.removeEventListener('selectionchange',selection));
  // Focus may arrive while the entrance transform is still below the viewport, producing a temporary zero field cap.
  this.entering=true;
  void this.animate(false).then(()=>{this.entering=false;if(!this.stopped&&!this.closing)queue();});
 }
 private layout():void{const {owner}=this;
  const foot=owner.contentEl.querySelector<HTMLElement>('.library-finish-actions, .modal-button-container');if(foot){foot.classList.add('library-mobile-sheet-footer');owner.modalEl.append(foot);this.moved.push(foot);}
 }
 private attachReviewTapAway(doc:Document):void{
  const {owner}=this,body=owner.contentEl;
  const controls='textarea,input,select,button,a,label,summary,[contenteditable],[tabindex]:not([tabindex="-1"]),[role="button"],[role="switch"],[role="checkbox"],[role="link"],[role="slider"],[role="combobox"]';
  const outsideControl=(target:EventTarget|null)=>!(target as Element|null)?.closest?.(controls);
  let tap:{id:number;x:number;y:number;area:HTMLElement;touch:boolean;moved:boolean;released:boolean}|undefined;
  const start=(event:PointerEvent)=>{
   const area=doc.activeElement as HTMLElement|null;
   tap=event.isPrimary&&event.button===0&&area?.matches(reviewField)&&body.contains(area)&&outsideControl(event.target)
    ?{id:event.pointerId,x:event.clientX,y:event.clientY,area,touch:event.pointerType==='touch',moved:false,released:false}:undefined;
  };
  const track=(event:PointerEvent)=>{
   if(tap?.id!==event.pointerId)return;
   if(event.type==='pointercancel'){tap=undefined;return;}
   if(Math.hypot(event.clientX-tap.x,event.clientY-tap.y)>=6)tap.moved=true;
   if(event.type==='pointerup')tap.released=outsideControl(event.target);
  };
  // Some browsers still send a compatibility mouse event after a short touch drag.
  const keepFocus=(event:MouseEvent)=>{
   if(tap?.touch&&tap.moved&&tap.released&&doc.activeElement===tap.area&&outsideControl(event.target))event.preventDefault();
  };
  const dismiss=(event:MouseEvent)=>{
   const gesture=tap;tap=undefined;
   if(!gesture?.released||gesture.moved||event.defaultPrevented||this.stopped||this.closing||active.get(doc)!==this)return;
   if(doc.activeElement===gesture.area&&outsideControl(event.target))gesture.area.blur();
  };
  body.addEventListener('pointerdown',start,true);
  for(const event of ['pointermove','pointerup','pointercancel'] as const)body.addEventListener(event,track,true);
  body.addEventListener('mousedown',keepFocus,true);
  body.addEventListener('click',dismiss);
  this.cleanup.push(()=>{
   body.removeEventListener('pointerdown',start,true);
   for(const event of ['pointermove','pointerup','pointercancel'] as const)body.removeEventListener(event,track,true);
   body.removeEventListener('mousedown',keepFocus,true);
   body.removeEventListener('click',dismiss);
  });
 }
 private clearFieldCap():void{
  const cap=this.cappedField;if(!cap)return;
  if(cap.before)cap.area.style.setProperty(fieldMaxHeight,cap.before);else cap.area.style.removeProperty(fieldMaxHeight);
  this.cappedField=undefined;
 }
 /** Gesture listeners and policy load only when an owned phone sheet is presented. */
 private attachDrag():void{
  void import('./sheet-swipe').then(({attachSheetSwipe})=>{
   if(this.stopped||this.closing)return;
   const el=this.owner.modalEl,grabber=el.createDiv({cls:'library-sheet-grabber'});el.prepend(grabber);this.moved.push(grabber);
   this.cleanup.push(attachSheetSwipe({el,background:this.owner.containerEl.querySelector<HTMLElement>('.modal-bg'),begin:()=>this.cancelAnimations(),active:()=>!this.stopped&&!this.closing&&active.get(el.ownerDocument)===this&&!this.owner.containerEl.inert,close:()=>{
    this.owner.close();
    // A pending save or a discard confirmation can veto the committed drag.
    if(!this.closing){
     el.style.removeProperty('transform');
     this.owner.containerEl.querySelector<HTMLElement>('.modal-bg')?.style.removeProperty('opacity');
    }
   }}));
  }).catch(error=>reportError('runtime',error));
 }
 private revealFocus():void{
  const {owner,win}=this,el=owner.modalEl.ownerDocument.activeElement as HTMLElement|null;
  if(this.cappedField?.area!==el)this.clearFieldCap();
  if(!el||!win||!owner.modalEl.contains(el))return;
  // The Add picker moves its active option into view on keyboard navigation.
  // Revealing the entire listbox after a selection would scroll back to row one.
  if(el.matches('.jp-results > [role="listbox"]'))return;
  let body=el.parentElement;
  while(body&&body!==owner.modalEl){
   const overflow=win.getComputedStyle(body).overflowY;
   if(body.matches('.jp-step-body,.jp-results,.prompt-results')||overflow==='auto'||overflow==='scroll')break;
   body=body.parentElement;
  }
  if(!body||body===owner.modalEl)return;
  const box=body.getBoundingClientRect(),vv=win.visualViewport;
  const foot=owner.modalEl.querySelector<HTMLElement>('.library-mobile-sheet-footer,.jp-step>.jp-foot,.jp>.jp-foot');
  const footerTop=foot?.getBoundingClientRect().top;
  const bottom=Math.min(box.bottom,(vv?.offsetTop??0)+(vv?.height??win.innerHeight),footerTop&&footerTop>box.top?footerTop:Infinity);
  const top=Math.max(box.top,vv?.offsetTop??0);
  // A definite pixel cap keeps inline textareas inside the actual visible scroll body.
  // Native textarea scrolling then reveals end/middle selections without growing beneath the keyboard.
  if(el.tagName==='TEXTAREA'){
   const area=el as HTMLTextAreaElement,value=`${Math.max(0,Math.floor(bottom-top-16))}px`;
   this.cappedField??={area,before:area.style.getPropertyValue(fieldMaxHeight)};
   if(area.style.getPropertyValue(fieldMaxHeight)!==value)area.style.setProperty(fieldMaxHeight,value);
  }
  // The moving sheet can put every field below the viewport. Reveal it once at
  // the resting position instead of scrolling the first actions out of sight.
  if(this.entering)return;
  const field=el.getBoundingClientRect();
  // Oversized non-text fields own their inner scrolling; never oscillate the outer body between their ends.
  if(field.height>bottom-top){if(field.top<top||field.top>bottom-44)body.scrollTop+=field.top-top;return;}
  if(field.bottom>bottom)body.scrollTop+=field.bottom-bottom+8;
  else if(field.top<top)body.scrollTop-=top-field.top+8;
 }
 private cancelAnimations():void{for(const a of this.animations)a.cancel();this.animations=[];}
 private animate(exit:boolean):Promise<void>{const {owner,win}=this,transform=win?.getComputedStyle(owner.modalEl).transform;this.cancelAnimations();if(!win||libraryMotionReduced(this.owner.modalEl)||typeof owner.modalEl.animate!=='function')return Promise.resolve();const css=win.getComputedStyle(owner.modalEl);
  const duration=(name:string,fallback:number)=>{const value=css.getPropertyValue(name).trim(),n=parseFloat(value);return Number.isFinite(n)?n*(value.endsWith('ms')?1:1000):fallback;},easing=css.getPropertyValue('--folio-ease').trim()||'cubic-bezier(.2,.8,.2,1)';
  this.animations.push(owner.modalEl.animate(exit?[{transform:transform||'none'},{transform:'translateY(100%)'}]:[{transform:'translateY(100%)'},{transform:'none'}],{duration:duration(exit?'--folio-motion-move':'--folio-motion-settle',exit?160:240),easing,fill:'both'}));
  const bg=owner.containerEl.querySelector<HTMLElement>('.modal-bg');if(bg&&typeof bg.animate==='function'){const opacity=win.getComputedStyle(bg).opacity;this.animations.push(bg.animate(exit?[{opacity},{opacity:0}]:[{opacity:0},{opacity}],{duration:duration('--folio-motion-fade',120),easing,fill:'both'}));}return Promise.all(this.animations.map(a=>a.finished.catch(()=>undefined))).then(()=>undefined);
 }
 settledClose():Promise<void>|undefined{return this.closing;}
 close(finish:()=>void):Promise<void>{
  if(this.closing)return this.closing;
  // Set the latch before finishing: native onClose can re-enter close.
  this.owner.modalEl.inert=true;
  // A native transient scope blocks the real registered Enter/Mod+Enter/Suggest handlers until native close pops its scope.
  const keymap=this.owner.app?.keymap;
  if(this.mobile&&keymap&&typeof Scope==='function'){
   const guard=new Scope();guard.register(null,null,event=>{event.preventDefault();return false;});keymap.pushScope(guard);
   this.cleanup.push(()=>keymap.popScope(guard));
  }
  let resolve!:()=>void;this.closing=new Promise<void>(done=>{resolve=done;});
  const complete=()=>{if(this.stopped)return;this.stopped=true;presentations.delete(this.owner);ownedElements.delete(this.owner.modalEl);
   this.releaseAppearance();
   if(this.frame)this.win?.cancelAnimationFrame(this.frame);for(const remove of this.cleanup)remove();this.cleanup=[];this.cancelAnimations();
   const native=this.owner as Modal&{isAnimated?:boolean};if(this.mobile&&'isAnimated' in native)native.isAnimated=false;
   try{finish();}finally{
    for(const el of this.moved)el.remove();this.moved=[];
    const doc=this.owner.modalEl.ownerDocument,ownsFocus=active.get(doc)===this;
    if(ownsFocus){active.delete(doc);if(this.parent&&!this.parent.stopped){this.parent.owner.containerEl.classList.remove('library-sheet-suspended');this.parent.owner.containerEl.inert=false;active.set(doc,this.parent);}}
    const focus=this.invoker?.isConnected?this.invoker:this.resolveInvoker?.()??(this.focusKey?doc.getElementById(this.focusKey):null);
    if(ownsFocus&&focus?.isConnected)focus.focus({preventScroll:true});resolve();
   }
  };
  if(!this.mobile||libraryMotionReduced(this.owner.modalEl)||typeof this.owner.modalEl.animate!=='function')complete();else void this.animate(true).then(complete);
  return this.closing;
 }

}
/** Constructor adapters opt in explicitly. Never patch Obsidian globally. */
export class MobileModal extends Modal {
 protected sheetSize:SheetSize='task';protected resolveInvoker?:()=>HTMLElement|null;private presentation?:MobileSheetPresentation;private opened=false;private openGeneration=0;private disposed=false;
 open():void{if(this.opened||this.disposed)return;const generation=++this.openGeneration,pending=active.get(this.modalEl.ownerDocument)?.settledClose();if(pending){void pending.then(()=>{if(generation===this.openGeneration&&!this.disposed)this.open();});return;}this.opened=true;this.presentation=new MobileSheetPresentation(this,this.sheetSize,this.resolveInvoker);super.open();this.presentation?.present();}
 close():void{this.openGeneration++;if(!this.opened)return;const finish=()=>{this.presentation?.releaseAppearance();super.close();this.opened=false;this.presentation=undefined;};if(this.presentation?.mobile)void this.presentation.close(finish);else finish();}
 dispose():void{this.disposed=true;this.close();}
 whenClosed():Promise<void>{this.openGeneration++;return this.presentation?.close(()=>{super.close();this.opened=false;this.presentation=undefined;})??Promise.resolve();}
}
export abstract class MobileSuggestModal<T> extends SuggestModal<T> {
 private presentation?:MobileSheetPresentation;private opened=false;private openGeneration=0;private disposed=false;
 open():void{if(this.opened||this.disposed)return;const generation=++this.openGeneration,pending=active.get(this.modalEl.ownerDocument)?.settledClose();if(pending){void pending.then(()=>{if(generation===this.openGeneration&&!this.disposed)this.open();});return;}this.opened=true;this.presentation=new MobileSheetPresentation(this,'task');super.open();this.presentation?.present();}
 selectSuggestion(value:T,event:MouseEvent|KeyboardEvent):void{if(!this.opened||this.presentation?.settledClose())return;super.selectSuggestion(value,event);}
 dispose():void{this.disposed=true;this.close();}
 close():void{this.openGeneration++;if(!this.opened)return;const finish=()=>{this.presentation?.releaseAppearance();super.close();this.opened=false;this.presentation=undefined;};if(this.presentation?.mobile)void this.presentation.close(finish);else finish();}
}
export abstract class MobileFuzzySuggestModal<T> extends FuzzySuggestModal<T> {
 private presentation?:MobileSheetPresentation;private opened=false;private openGeneration=0;private disposed=false;
 open():void{if(this.opened||this.disposed)return;const generation=++this.openGeneration,pending=active.get(this.modalEl.ownerDocument)?.settledClose();if(pending){void pending.then(()=>{if(generation===this.openGeneration&&!this.disposed)this.open();});return;}this.opened=true;this.presentation=new MobileSheetPresentation(this,'task');super.open();this.presentation?.present();}
 selectSuggestion(value:FuzzyMatch<T>,event:MouseEvent|KeyboardEvent):void{if(!this.opened||this.presentation?.settledClose())return;super.selectSuggestion(value,event);}
 dispose():void{this.disposed=true;this.close();}
 close():void{this.openGeneration++;if(!this.opened)return;const finish=()=>{this.presentation?.releaseAppearance();super.close();this.opened=false;this.presentation=undefined;};if(this.presentation?.mobile)void this.presentation.close(finish);else finish();}
}

export class MobileTaskModal extends MobileModal {protected sheetSize:SheetSize='task';}
/** Optional compatibility injection: old scripts ignore it; new scripts with old plugins keep native fallback. */
export const mobileSheet = {
 Modal: MobileTaskModal,
 owns(owner:Modal):boolean {return presentations.get(owner)?.mobile===true;},
 ownsElement(el:HTMLElement):boolean {return ownedElements.has(el);},
 attach(owner:Modal,size:SheetSize='task'):boolean {
  if(presentations.has(owner))return presentations.get(owner)!.mobile;
  const presentation=new MobileSheetPresentation(owner,size);if(!presentation.mobile)return false;
  const close=owner.close.bind(owner);owner.close=()=>{void presentation.close(()=>{owner.close=close;close();});};
  queueMicrotask(()=>presentation.present());return true;
 },
};
export function withMobileSheetApi<T extends object>(api:T):T&{mobileSheet:typeof mobileSheet}{return {...api,mobileSheet};}

/** Library-owned native More is an explicit opt-in to the same lazy gesture policy. */
export function enableMenuSwipe(menu:Menu,doc:Document):void {
 if(!Platform.isMobile&&!doc.body.classList.contains('is-mobile'))return;
 void import('./sheet-swipe').then(({attachMenuSwipe})=>attachMenuSwipe(menu,doc)).catch(error=>reportError('runtime',error));
}
