import {connectLibraryMotion} from '../src/motion-preference';
import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
vi.mock('obsidian',()=>{
 class Scope {handlers:Array<(event:KeyboardEvent)=>unknown>=[];register(_mods:unknown,_key:unknown,fn:(event:KeyboardEvent)=>unknown){this.handlers.push(fn);}}
 class Modal {
  containerEl=document.createElement('div');modalEl=document.createElement('div');contentEl=document.createElement('div');shouldAnimateOpen=true;isAnimated=true;
  scope=new Scope();constructor(public app:unknown){this.modalEl.className='modal';this.contentEl.className='modal-content';this.modalEl.append(this.contentEl);this.containerEl.append(this.modalEl);const bg=document.createElement('div');bg.className='modal-bg';this.containerEl.append(bg);}
  open(){document.body.append(this.containerEl);this.onOpen();}close(){this.onClose();this.containerEl.remove();}onOpen(){}onClose(){}
 }
 class Suggest extends Modal {selectSuggestion(value:unknown,event:KeyboardEvent){this.close();this.onChooseSuggestion(value,event);}onChooseSuggestion(_v:unknown,_e:KeyboardEvent){}}
 return {Modal,Scope,SuggestModal:Suggest,FuzzySuggestModal:Suggest,Platform:{isMobile:true}};
});
import {MobileModal,MobileSuggestModal,mobileSheet} from '../src/mobile-sheet';
class Sheet extends MobileModal {closes=0;onClose(){this.closes++;this.close();}}
HTMLElement.prototype.createDiv=function(this:HTMLElement,o?:{cls?:string}){const d=document.createElement('div');d.className=o?.cls??'';this.append(d);return d;} as never;
let vv:EventTarget&{height:number;width:number;offsetTop:number;offsetLeft:number};
let preference:EventTarget&{matches:boolean};
let motions:Array<{finish:()=>void;cancel:ReturnType<typeof vi.fn>;options:KeyframeAnimationOptions;frames:Keyframe[]}>;
beforeEach(()=>{
 document.body.innerHTML='';document.body.className='is-mobile';
 vv=Object.assign(new EventTarget(),{height:600,width:320,offsetTop:20,offsetLeft:0});
 Object.defineProperty(window,'visualViewport',{configurable:true,value:vv});
 preference=Object.assign(new EventTarget(),{matches:false});vi.stubGlobal('matchMedia',()=>preference);
 Object.defineProperty(HTMLElement.prototype,'animate',{configurable:true,writable:true,value:()=>undefined});
 motions=[];vi.spyOn(HTMLElement.prototype,'animate').mockImplementation(function(frames,options){
  let finish!:()=>void;const finished=new Promise<void>(done=>{finish=done;});const cancel=vi.fn(finish);motions.push({finish,cancel,frames:frames as Keyframe[],options:options as KeyframeAnimationOptions});return {finished,cancel} as unknown as Animation;
 });
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
const flush=async()=>{for(let n=0;n<8;n++)await Promise.resolve();};
describe('owned native mobile sheet lifecycle',()=>{
 it('initializes viewport synchronously, coalesces changes, and unregisters on final close',async()=>{
  const add=vi.spyOn(vv,'addEventListener'),remove=vi.spyOn(vv,'removeEventListener');const sheet=new Sheet({} as never);sheet.open();
  expect(sheet.modalEl.style.getPropertyValue('--library-sheet-height')).toBe('600px');expect(sheet.modalEl.style.getPropertyValue('--library-sheet-width')).toBe('320px');
  const raf=vi.spyOn(window,'requestAnimationFrame');vv.height=340;vv.dispatchEvent(new Event('resize'));vv.dispatchEvent(new Event('scroll'));expect(raf).toHaveBeenCalledTimes(1);
  sheet.close();for(const m of motions)m.finish();await flush();expect(sheet.closes).toBe(1);expect(remove.mock.calls.map(c=>c[0])).toEqual(add.mock.calls.map(c=>c[0]));expect(sheet.containerEl.isConnected).toBe(false);
 });
 it('cancels reveal and closes once through repeated Escape/backdrop/native close paths',async()=>{
  const sheet=new Sheet({} as never);sheet.open();sheet.open();expect(motions).toHaveLength(2);const opening=[...motions];sheet.close();sheet.close();
  expect(opening.every(m=>m.cancel.mock.calls.length===1)).toBe(true);expect(motions).toHaveLength(4);for(const m of motions)m.finish();await flush();expect(sheet.closes).toBe(1);
 });
 it('blocks a second rendered CTA while the native close animation is settling',async()=>{
  const sheet=new Sheet({} as never),work=vi.fn();const button=document.createElement('button');sheet.contentEl.append(button);button.addEventListener('click',()=>{work();sheet.close();});sheet.open();button.click();button.click();expect(work).toHaveBeenCalledTimes(1);for(const m of motions)m.finish();await flush();
 });
 it('waits for an outgoing presentation before opening a new native focus scope',async()=>{
  const first=new Sheet({} as never);first.open();first.close();const next=new Sheet({} as never);next.open();expect(next.containerEl.isConnected).toBe(false);for(const m of motions)m.finish();await flush();expect(first.closes).toBe(1);expect(next.containerEl.isConnected).toBe(true);preference.matches=true;next.close();
 });
 it('cancels queued opens on close and dispose before the predecessor finishes',async()=>{
  const first=new Sheet({} as never);first.open();first.close();const cancelled=new Sheet({} as never),disposed=new Sheet({} as never);cancelled.open();disposed.open();cancelled.close();disposed.dispose();for(const m of motions)m.finish();await flush();expect(cancelled.containerEl.isConnected).toBe(false);expect(disposed.containerEl.isConnected).toBe(false);disposed.open();expect(disposed.containerEl.isConnected).toBe(false);
 });
 it('guards native Suggest selection after its first close-then-choose callback',async()=>{
  class Picker extends MobileSuggestModal<string>{chosen=vi.fn();getSuggestions(){return ['one'];}renderSuggestion(){}onChooseSuggestion(value:string){this.chosen(value);}}
  const picker=new Picker({} as never);picker.open();picker.selectSuggestion('one',new KeyboardEvent('keydown',{key:'Enter'}));picker.selectSuggestion('two',new KeyboardEvent('keydown',{key:'Enter'}));expect(picker.chosen).toHaveBeenCalledExactlyOnceWith('one');for(const m of motions)m.finish();await flush();
 });
 it.each(['jp-list','jp-grid'])('keeps the focused Add %s at the selected row through a footer resize, while still revealing a text input',async cls=>{
  preference.matches=true;
  const sheet=new Sheet({} as never),pane=sheet.contentEl.createDiv({cls:'jp-results'}),box=pane.createDiv({cls});
  box.tabIndex=0;box.setAttribute('role','listbox');box.setAttribute('aria-activedescendant','middle');
  const row=box.createDiv();row.id='middle';row.setAttribute('role','option');
  const input=document.createElement('input');pane.append(input);
  const frame=()=>new Promise<void>(done=>window.requestAnimationFrame(()=>done()));
  let bottom=500;
  vi.spyOn(pane,'getBoundingClientRect').mockImplementation(()=>({top:100,bottom} as DOMRect));
  vi.spyOn(box,'getBoundingClientRect').mockImplementation(()=>({top:100-pane.scrollTop,bottom:1300-pane.scrollTop,height:1200} as DOMRect));
  vi.spyOn(input,'getBoundingClientRect').mockImplementation(()=>({top:920-pane.scrollTop,bottom:960-pane.scrollTop,height:40} as DOMRect));
  sheet.open();
  try{
   pane.scrollTop=425;box.focus({preventScroll:true});await frame();
   expect(pane.scrollTop).toBe(425);
   bottom=450;vv.dispatchEvent(new Event('resize'));await frame();
   expect(pane.scrollTop).toBe(425);
   input.focus();await frame();expect(pane.scrollTop).toBe(518);
  }finally{sheet.close();}
 });
 it('reveals the focused bottom field in the actual nested scrolling body above its footer',async()=>{
  preference.matches=true;const sheet=new Sheet({} as never);sheet.contentEl.style.overflowY='hidden';const body=document.createElement('div');body.className='jp-step-body';const input=document.createElement('input');body.append(input);sheet.contentEl.append(body);document.body.append(sheet.containerEl);input.focus();
  vi.spyOn(body,'getBoundingClientRect').mockReturnValue({top:100,bottom:580} as DOMRect);vi.spyOn(input,'getBoundingClientRect').mockReturnValue({top:480,bottom:530} as DOMRect);vv.height=450;
  sheet.open();input.focus();await new Promise<void>(done=>window.requestAnimationFrame(()=>done()));expect(body.scrollTop).toBe(68);expect(sheet.contentEl.scrollTop).toBe(0);expect(window.scrollY).toBe(0);sheet.close();
 });
 it.each(['keyboard','viewport','inertia','settled','wheel','touch','blur','closed'] as const)('settles the active Add title when a scroll outlasts a resize, %s',async mode=>{
  preference.matches=true;
  const sheet=new Sheet({} as never),body=sheet.contentEl.createDiv({cls:'jp-step-body'});
  const field=document.createElement('input');
  field.className='jp-input';body.appendChild(field);
  sheet.modalEl.classList.add('jp-sheet');
  vi.spyOn(body,'getBoundingClientRect').mockReturnValue({top:60,bottom:307} as DOMRect);
  vi.spyOn(field,'getBoundingClientRect').mockImplementation(()=>({top:118-body.scrollTop,bottom:162-body.scrollTop,height:44} as DOMRect));
  const frame=()=>new Promise<void>(done=>window.requestAnimationFrame(()=>done()));
  sheet.open();field.focus();await frame();
  field.value='The last ferry';field.setSelectionRange(4,8);
  if(mode!=='viewport')field.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));
  if(mode!=='keyboard'){vv.height=360;vv.dispatchEvent(new Event('resize'));}
  await frame();
  if(mode==='wheel'||mode==='touch')field.dispatchEvent(Object.assign(new Event(mode==='wheel'?'wheel':'touchstart',{bubbles:true}),{touches:[],changedTouches:[]}));
  if(mode==='blur')field.blur();
  if(mode==='closed')sheet.close();
  if(mode==='settled')await new Promise(resolve=>window.setTimeout(resolve,135));
  if(mode==='inertia'){
   // Chromium can report scrollend for the correction, then continue its own End gesture.
   body.scrollTop=64;body.dispatchEvent(new Event('scroll'));await frame();
   body.dispatchEvent(new Event('scrollend'));await frame();
  }
  body.scrollTop=145;body.dispatchEvent(new Event('scroll'));body.dispatchEvent(new Event('scrollend'));await frame();
  expect(body.scrollTop).toBe(mode==='keyboard'||mode==='viewport'||mode==='inertia'?50:145);
  expect([field.selectionStart,field.selectionEnd]).toEqual([4,8]);
  expect(sheet.contentEl.scrollTop).toBe(0);
  if(mode!=='closed')sheet.close();
 });
 it('uses the full task shell even for explicit legacy content requests and keeps artwork in the body',()=>{
  preference.matches=true;const sheet=new Sheet({} as never),identity=document.createElement('div');identity.className='library-qs-identity';sheet.contentEl.append(identity);sheet.open();expect(sheet.modalEl.dataset.sheetSize).toBe('task');expect(identity.parentElement).toBe(sheet.contentEl);sheet.close();
  const legacy=new Sheet({} as never);expect(mobileSheet.attach(legacy,'content')).toBe(true);expect(legacy.modalEl.dataset.sheetSize).toBe('task');
 });
 it('tracks keyboard viewport offsets without guessing a keyboard height',async()=>{
  preference.matches=true;const sheet=new Sheet({} as never);sheet.open();vv.height=280;vv.offsetTop=42;vv.offsetLeft=3;vv.dispatchEvent(new Event('resize'));await new Promise<void>(done=>window.requestAnimationFrame(()=>done()));expect(sheet.modalEl.style.getPropertyValue('--library-sheet-height')).toBe('280px');expect(sheet.modalEl.style.getPropertyValue('--library-sheet-top')).toBe('42px');expect(sheet.modalEl.style.getPropertyValue('--library-sheet-left')).toBe('3px');sheet.close();
 });
 it('follows the viewport belonging to the document that received the native modal',async()=>{
  preference.matches=true;
  const frame=document.createElement('iframe');document.body.append(frame);
  const sidebar=frame.contentWindow!,doc=frame.contentDocument!;
  const sidebarViewport=Object.assign(new EventTarget(),{height:508,width:390,offsetTop:18,offsetLeft:0});
  Object.defineProperty(sidebar,'visualViewport',{configurable:true,value:sidebarViewport});
  Object.defineProperty(sidebar,'matchMedia',{configurable:true,value:()=>preference});
  class SidebarSheet extends Sheet {onOpen(){doc.body.append(this.containerEl);}}
  const sheet=new SidebarSheet({} as never);sheet.open();
  expect(sheet.modalEl.ownerDocument).toBe(doc);
  expect(sheet.modalEl.style.getPropertyValue('--library-sheet-height')).toBe('508px');
  sidebarViewport.height=392;sidebarViewport.offsetTop=31;
  sidebarViewport.dispatchEvent(new Event('resize'));
  await new Promise<void>(done=>sidebar.requestAnimationFrame(()=>done()));
  expect(sheet.modalEl.style.getPropertyValue('--library-sheet-height')).toBe('392px');
  expect(sheet.modalEl.style.getPropertyValue('--library-sheet-top')).toBe('31px');
  sheet.close();
 });
 it('dismisses a focused review on a form tap, preserving its draft and the Save action',()=>{
  preference.matches=true;
  const sheet=new Sheet({} as never),body=sheet.contentEl,group=document.createElement('div');
  group.className='library-finish-group is-review';
  const area=document.createElement('textarea'),save=document.createElement('button'),submit=vi.fn();
  const control=document.createElement('div');control.setAttribute('role','switch');
  const setting=document.createElement('div');setting.tabIndex=-1;
  save.textContent='Save';save.addEventListener('click',submit);
  const actions=document.createElement('div');actions.className='modal-button-container library-finish-actions';actions.append(save);
  group.append(area);body.append(control,group,setting,actions);sheet.open();
  const pointer=(target:HTMLElement,type:string,x=12)=>{
   const event=new Event(type,{bubbles:true,cancelable:true});
   Object.assign(event,{pointerId:1,pointerType:'touch',isPrimary:true,button:0,clientX:x,clientY:12});
   target.dispatchEvent(event);
  };
  area.value='My multiline\nreview';area.focus();area.setSelectionRange(3,3);
  expect([...actions.querySelectorAll('button')]).toEqual([save]);
  for(const target of [area,control]){
   pointer(target,'pointerdown');pointer(target,'pointerup');target.click();
   expect(document.activeElement).toBe(area);
  }
  pointer(setting,'pointerdown');pointer(setting,'pointermove',24);pointer(setting,'pointerup',24);
  const compatibilityMouse=new MouseEvent('mousedown',{bubbles:true,cancelable:true});
  expect(setting.dispatchEvent(compatibilityMouse)).toBe(false);
  body.click();
  expect(document.activeElement).toBe(area);
  pointer(body,'pointerdown');pointer(body,'pointercancel');body.click();
  expect(document.activeElement).toBe(area);
  body.click();expect(document.activeElement).toBe(area);
  pointer(setting,'pointerdown');pointer(setting,'pointerup');setting.click();
  expect(document.activeElement).not.toBe(area);
  expect(area.value).toBe('My multiline\nreview');
  expect(area.selectionStart).toBe(3);
  expect(submit).not.toHaveBeenCalled();
  expect(sheet.closes).toBe(0);
  save.click();expect(submit).toHaveBeenCalledOnce();
  sheet.close();
 });
 it('caps an inline textarea to the keyboard-visible body for end and middle selections',async()=>{
  preference.matches=true;const sheet=new Sheet({} as never),body=sheet.contentEl,area=document.createElement('textarea');body.style.overflowY='auto';body.append(area);area.value='Long authored note\n'.repeat(80);vv.height=240;
  vi.spyOn(body,'getBoundingClientRect').mockReturnValue({top:50,bottom:210} as DOMRect);
  vi.spyOn(area,'getBoundingClientRect').mockImplementation(()=>{const top=80-body.scrollTop,height=Math.min(400,parseFloat(area.style.getPropertyValue('--library-sheet-field-max-height'))||400);return {top,bottom:top+height,height} as DOMRect;});
  sheet.open();area.focus();area.scrollTop=190;area.setSelectionRange(area.value.length,area.value.length);area.dispatchEvent(new Event('input',{bubbles:true}));await new Promise<void>(done=>window.requestAnimationFrame(()=>done()));expect(area.style.getPropertyValue('--library-sheet-field-max-height')).toBe('144px');expect(area.getBoundingClientRect().bottom).toBeLessThanOrEqual(210);expect(area.getBoundingClientRect().top).toBeGreaterThanOrEqual(50);expect(area.selectionEnd).toBe(area.value.length);const position=body.scrollTop;
  area.setSelectionRange(40,40);document.dispatchEvent(new Event('selectionchange'));await new Promise<void>(done=>window.requestAnimationFrame(()=>done()));expect(body.scrollTop).toBe(position);expect(area.selectionStart).toBe(40);expect(area.scrollTop).toBe(190);expect(area.getBoundingClientRect().bottom).toBeLessThanOrEqual(210);expect(window.scrollY).toBe(0);sheet.close();expect(area.style.getPropertyValue('--library-sheet-field-max-height')).toBe('');
 });
 it('keeps the top actions visible when a filter gets focus during the entrance animation',async()=>{
  const sheet=new Sheet({} as never),body=sheet.contentEl,input=document.createElement('input');
  const frame=()=>new Promise<void>(done=>window.requestAnimationFrame(()=>done()));
  body.style.overflowY='auto';body.append(input);
  let top=665;
  vi.spyOn(body,'getBoundingClientRect').mockImplementation(()=>({top,bottom:top+540,height:540} as DOMRect));
  vi.spyOn(input,'getBoundingClientRect').mockImplementation(()=>({top:top+72-body.scrollTop,bottom:top+116-body.scrollTop,height:44} as DOMRect));
  sheet.open();input.focus({preventScroll:true});await frame();
  expect.soft(body.scrollTop).toBe(0);
  top=60;motions.forEach(motion=>motion.finish());await flush();await frame();
  expect(body.scrollTop).toBe(0);expect(document.activeElement).toBe(input);
  // A keyboard resize after the animation still reveals the focused field.
  vv.height=130;vv.dispatchEvent(new Event('resize'));await frame();
  expect(body.scrollTop).toBe(34);
  sheet.close();motions.forEach(motion=>motion.finish());await flush();
 });

 it('restores a focused textarea after the opening transform moves its body into the viewport',async()=>{
  const sheet=new Sheet({} as never),body=sheet.contentEl,area=document.createElement('textarea');body.style.overflowY='auto';body.append(area);let entering=true;
  vi.spyOn(body,'getBoundingClientRect').mockImplementation(()=>({top:entering?700:80,bottom:entering?1200:500} as DOMRect));
  vi.spyOn(area,'getBoundingClientRect').mockImplementation(()=>({top:entering?740:120,bottom:entering?836:216,height:96} as DOMRect));
  sheet.open();area.focus();await new Promise<void>(done=>window.requestAnimationFrame(()=>done()));expect(area.style.getPropertyValue('--library-sheet-field-max-height')).toBe('0px');
  entering=false;for(const motion of motions)motion.finish();await flush();await new Promise<void>(done=>window.requestAnimationFrame(()=>done()));expect(area.style.getPropertyValue('--library-sheet-field-max-height')).toBe('404px');expect(motions).toHaveLength(2);
  preference.matches=true;sheet.close();
 });
 it('uses Folio settle/move/fade timing and the computed backdrop resting opacity',async()=>{
  const sheet=new Sheet({} as never);sheet.containerEl.querySelector<HTMLElement>('.modal-bg')!.style.opacity='.4';sheet.open();
  expect(motions.map(m=>m.options.duration)).toEqual([240,120]);expect(motions[1].frames[1]).toEqual({opacity:'0.4'});sheet.close();expect(motions[2].options.duration).toBe(160);for(const m of motions)m.finish();await flush();
 });
 it('applies the Library switch during dismissal and restores focus once even when the system allows motion',async()=>{
  const settings=connectLibraryMotion({}, {containerEl:document.body,iterateAllLeaves:vi.fn(),on:vi.fn(),offref:vi.fn()} as never);
  try {
   const invoker=document.body.appendChild(document.createElement('button'));
   invoker.focus();
   const restore=vi.spyOn(invoker,'focus');
   const sheet=new Sheet({} as never);
   sheet.open();
   sheet.close();
   expect(motions).toHaveLength(4);
   settings.choose(true);
   await flush();
   expect(motions.every(m=>m.cancel.mock.calls.length===1)).toBe(true);
   expect(sheet.closes).toBe(1);
   expect(restore).toHaveBeenCalledOnce();
   expect(document.activeElement).toBe(invoker);
   const next=new Sheet({} as never);
   next.open();next.close();
   expect(next.closes).toBe(1);
   expect(motions).toHaveLength(4);
  } finally {settings.dispose();}
 });
 it('honors reduced motion at open and closes synchronously without animations',()=>{
  preference.matches=true;const sheet=new Sheet({} as never);sheet.open();sheet.close();expect(motions).toHaveLength(0);expect(sheet.closes).toBe(1);
 });
 it('cancels active animations when reduced motion changes during reveal or dismissal',async()=>{
  const sheet=new Sheet({} as never);sheet.open();preference.matches=true;preference.dispatchEvent(new Event('change'));expect(motions.every(m=>m.cancel.mock.calls.length===1)).toBe(true);sheet.close();expect(sheet.closes).toBe(1);await flush();
  preference.matches=false;const next=new Sheet({} as never);next.open();next.close();preference.matches=true;preference.dispatchEvent(new Event('change'));await flush();expect(next.closes).toBe(1);
 });
 it('retains parent geometry, scroll and focus without replaying its entrance',async()=>{
  preference.matches=true;const invoker=document.createElement('button');document.body.append(invoker);invoker.focus();const parent=new Sheet({} as never);parent.open();parent.contentEl.scrollTop=84;
  const launch=document.createElement('button');parent.contentEl.append(launch);launch.focus();const child=new Sheet({} as never);child.open();expect(parent.containerEl.isConnected).toBe(true);expect(parent.containerEl.inert).toBe(true);expect(child.containerEl.classList.contains('library-sheet-stacked')).toBe(true);
  child.close();await flush();expect(parent.containerEl.inert).toBe(false);expect(parent.contentEl.scrollTop).toBe(84);expect(document.activeElement).toBe(launch);expect(motions).toHaveLength(0);parent.close();expect(document.activeElement).toBe(invoker);
 });
 it('supports missing visualViewport and Web Animations, and moves actions outside body',()=>{
  Object.defineProperty(window,'visualViewport',{configurable:true,value:null});delete (HTMLElement.prototype as unknown as {animate?:unknown}).animate;
  const sheet=new Sheet({} as never);const foot=document.createElement('div');foot.className='modal-button-container';sheet.contentEl.append(foot);sheet.open();expect(foot.parentElement).toBe(sheet.modalEl);expect(sheet.modalEl.style.getPropertyValue('--library-sheet-height')).toBe(window.innerHeight+'px');sheet.close();expect(sheet.closes).toBe(1);expect(foot.isConnected).toBe(false);
 });
 it('exposes optional per-instance legacy ownership without replacing native globals',()=>{
  preference.matches=true;const sheet=new Sheet({} as never);sheet.open();expect(mobileSheet.owns(sheet)).toBe(true);expect(mobileSheet.ownsElement(sheet.modalEl)).toBe(true);expect(mobileSheet.attach(sheet,'task')).toBe(true);sheet.close();
 });
 it('falls back to an equivalent rendered invoker when its original node was replaced',()=>{
  preference.matches=true;const invoke=document.createElement('button');invoke.id='invoke-sheet';document.body.append(invoke);invoke.focus();const sheet=new Sheet({} as never);sheet.open();const replacement=invoke.cloneNode(true);invoke.replaceWith(replacement);sheet.close();expect(document.activeElement).toBe(replacement);
 });
});
describe('sheet drag',()=>{
 const pointer=(el:Element,type:string,y:number,timeStamp=0)=>{const e=new Event(type,{bubbles:true,cancelable:true}) as PointerEvent;Object.assign(e,{pointerId:1,clientY:y});Object.defineProperty(e,'timeStamp',{value:timeStamp});el.dispatchEvent(e);};
 const open=async()=>{const sheet=new Sheet({} as never);sheet.open();await vi.dynamicImportSettled();vi.spyOn(sheet.modalEl,'getBoundingClientRect').mockReturnValue({height:600} as DOMRect);return {sheet,grabber:sheet.modalEl.querySelector('.library-sheet-grabber')!};};
 it('adds one grabber, and removes it on close',async()=>{const {sheet,grabber}=await open();expect(grabber).toBeTruthy();sheet.close();for(const m of motions)m.finish();await flush();expect(sheet.modalEl.querySelector('.library-sheet-grabber')).toBeNull();});
 it('follows the finger, then settles back from a short slow drag',async()=>{const {sheet,grabber}=await open();pointer(grabber,'pointerdown',100,0);pointer(grabber,'pointermove',103,10);expect(sheet.modalEl.style.transform).toBe('');pointer(grabber,'pointermove',160,500);expect(sheet.modalEl.style.transform).toBe('translateY(60px)');pointer(grabber,'pointermove',161,1000);pointer(grabber,'pointerup',161,1100);expect(sheet.modalEl.style.transform).toBe('');expect(sheet.closes).toBe(0);});
 it('closes past a quarter of the height',async()=>{const {sheet,grabber}=await open();pointer(grabber,'pointerdown',100,0);pointer(grabber,'pointermove',320,4000);pointer(grabber,'pointermove',321,8000);pointer(grabber,'pointerup',321,9000);for(const m of motions)m.finish();await flush();expect(sheet.closes).toBe(1);});
 it('restores the sheet and backdrop after a committed swipe is intercepted',async()=>{
  const {sheet,grabber}=await open();
  const veto=vi.spyOn(sheet,'close').mockImplementation(()=>{});
  const bg=sheet.containerEl.querySelector<HTMLElement>('.modal-bg')!;
  pointer(grabber,'pointerdown',100,0);pointer(grabber,'pointermove',320,200);
  expect(sheet.modalEl.style.transform).toBe('translateY(220px)');
  expect(bg.style.opacity).not.toBe('');
  pointer(grabber,'pointerup',320,300);
  expect(veto).toHaveBeenCalledOnce();
  expect(sheet.modalEl.style.transform).toBe('');expect(bg.style.opacity).toBe('');
  veto.mockRestore();sheet.close();for(const m of motions)m.finish();await flush();
 });
 it('closes on a flick',async()=>{const {sheet,grabber}=await open();pointer(grabber,'pointerdown',100,0);pointer(grabber,'pointermove',110,5);pointer(grabber,'pointermove',150,20);pointer(grabber,'pointerup',150,22);for(const m of motions)m.finish();await flush();expect(sheet.closes).toBe(1);});
 it('leaves an editing field in the title bar alone',async()=>{const {sheet}=await open();const header=document.createElement('div');header.className='modal-header';const button=document.createElement('input');header.append(button);sheet.modalEl.append(header);pointer(button,'pointerdown',100,0);pointer(button,'pointermove',300,10);expect(sheet.modalEl.style.transform).toBe('');});
});
