import {libraryMotionReduced, onLibraryMotionChange} from './motion-preference';
import type {Menu} from 'obsidian';

export const SHEET_SWIPE_FRACTION = .25;
export const SHEET_SWIPE_MIN_DISTANCE = 90;
export const SHEET_SWIPE_FLICK_SPEED = .5;
export const SHEET_SWIPE_FLICK_DISTANCE = 40;
export const SHEET_SWIPE_SLOP = 6;
export const SHEET_SWIPE_TOP_TOLERANCE = 1;
export const SHEET_SWIPE_FLICK_WINDOW = 100;
export const SHEET_SWIPE_SETTLE_MS = 240;
export const SHEET_SWIPE_CLICK_MS = 400;
export const sheetSwipeCloses = (distance:number,height:number,speed:number):boolean => distance >= Math.max(SHEET_SWIPE_MIN_DISTANCE,height*SHEET_SWIPE_FRACTION) || distance >= SHEET_SWIPE_FLICK_DISTANCE && speed >= SHEET_SWIPE_FLICK_SPEED;
export function sheetScrollAtTop(target:Element,sheet:HTMLElement):boolean {
    const win=sheet.ownerDocument.defaultView;
    for(let el:Element|null=target;el;el=el.parentElement){
        const node=el as HTMLElement,overflow=win?.getComputedStyle(el).overflowY;
        if((overflow==='auto'||overflow==='scroll')&&node.scrollHeight>node.clientHeight&&node.scrollTop>SHEET_SWIPE_TOP_TOLERANCE)return false;
        if(el===sheet)return true;
    }
    return false;
}
interface SwipeOptions {el:HTMLElement;close:()=>void;active?:()=>boolean;begin?:()=>void;background?:HTMLElement|null;}
/** Touch owns vertical scroll arbitration; pointers only provide the existing pen/grabber fallback. */
export function attachSheetSwipe({el,close,active=()=>true,begin,background}:SwipeOptions):()=>void {
    const doc=el.ownerDocument,win=doc.defaultView!;
    let state:{kind:'touch'|'pointer';id:number;x:number;y:number;lastY:number;lastT:number;speed:number;distance:number;height:number;rest:number;target:Element;dragging:boolean}|null=null;
    let animations:Animation[]=[],ignoreClickUntil=0,stopped=false;
    const cancelAnimations=()=>{for(const a of animations)a.cancel();animations=[];};
    const watch=(animation:Animation)=>{void animation.finished.catch(()=>undefined); // expected: cancelling a spring-back rejects its completion promise
        animations.push(animation);};
    const clear=()=>{el.style.removeProperty('transform');background?.style.removeProperty('opacity');};
    const selection=()=>{const s=doc.getSelection();return s&&!s.isCollapsed&&(el.contains(s.anchorNode)||el.contains(s.focusNode));};
    const excluded=(target:Element)=>!!target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="slider"],.library-ep-row,.library-ep-swipe,[data-ignore-swipe],[data-sheet-swipe-ignore]');
    const finish=(commit:boolean,time:number)=>{
        const last=state;state=null;if(!last?.dragging)return;
        ignoreClickUntil=win.performance.now()+SHEET_SWIPE_CLICK_MS;
        const speed=time-last.lastT<=SHEET_SWIPE_FLICK_WINDOW?last.speed:0;
        if(commit&&active()&&sheetSwipeCloses(last.distance,last.height,speed)){close();return;}
        const from=win.getComputedStyle(el).transform,opacity=win.getComputedStyle(background??el).opacity;
        clear();cancelAnimations();if(libraryMotionReduced(el)||typeof el.animate!=='function')return;
        const options={duration:SHEET_SWIPE_SETTLE_MS,easing:'cubic-bezier(.2,.8,.2,1)'};
        watch(el.animate([{transform:from},{transform:'none'}],options));
        if(background&&typeof background.animate==='function')watch(background.animate([{opacity},{opacity:String(last.rest)}],options));
    };
    const start=(kind:'touch'|'pointer',id:number,x:number,y:number,time:number,target:EventTarget|null)=>{
        if(stopped||state||!active())return;
        const element=target as Element|null;
        if(!element?.closest||!el.contains(element)||excluded(element)||selection()||!sheetScrollAtTop(element,el))return;
        cancelAnimations();clear();state={kind,id,x,y,lastY:y,lastT:time,speed:0,distance:0,height:1,rest:1,target:element,dragging:false};
    };
    const move=(kind:'touch'|'pointer',id:number,x:number,y:number,time:number,event:Event)=>{
        const s=state;if(!s||s.kind!==kind||s.id!==id)return;
        if(!active()||selection()){finish(false,time);return;}
        const dx=x-s.x,dy=y-s.y;
        if(!s.dragging){
            if(Math.hypot(dx,dy)<SHEET_SWIPE_SLOP)return;
            if(dy<=0||Math.abs(dx)>=dy||!sheetScrollAtTop(s.target,el)){state=null;return;}
            s.dragging=true;if(kind==='pointer')try{el.setPointerCapture?.(id);}catch{/* expected: a cancelled pointer ends through the cancel handler */}begin?.();s.height=el.getBoundingClientRect().height||1;s.rest=parseFloat(win.getComputedStyle(background??el).opacity)||0;
        }
        if(!event.cancelable){finish(false,time);return;}
        event.preventDefault();event.stopPropagation();
        const dt=time-s.lastT;if(y!==s.lastY&&dt>0){s.speed=(y-s.lastY)/dt;s.lastY=y;s.lastT=time;}
        s.distance=Math.max(0,dy);el.style.setProperty('transform',`translateY(${Math.round(s.distance)}px)`);
        background?.style.setProperty('opacity',String(s.rest*Math.max(0,1-s.distance/s.height)));
    };
    const touchStart=(e:TouchEvent)=>{if(e.touches.length!==1){finish(false,e.timeStamp);return;}const t=e.touches[0];start('touch',t.identifier,t.clientX,t.clientY,e.timeStamp,e.target);};
    const touchMove=(e:TouchEvent)=>{if(e.touches.length!==1){finish(false,e.timeStamp);return;}const t=e.touches[0];move('touch',t.identifier,t.clientX,t.clientY,e.timeStamp,e);};
    const touchEnd=(e:TouchEvent)=>{if(state?.kind!=='touch')return;const t=Array.from(e.changedTouches).find(t=>t.identifier===state?.id);if(t){if(e.type==='touchend')move('touch',t.identifier,t.clientX,t.clientY,e.timeStamp,e);finish(e.type==='touchend',e.timeStamp);}};
    const pointerDown=(e:PointerEvent)=>{if(e.pointerType==='touch'||e.pointerType==='mouse')return;start('pointer',e.pointerId,e.clientX||0,e.clientY,e.timeStamp,e.target);};
    const pointerMove=(e:PointerEvent)=>move('pointer',e.pointerId,e.clientX||0,e.clientY,e.timeStamp,e);
    const pointerEnd=(e:PointerEvent)=>{if(state?.kind==='pointer'&&state.id===e.pointerId){if(e.type==='pointerup')pointerMove(e);finish(e.type==='pointerup',e.timeStamp);}};
    const click=(e:MouseEvent)=>{if(win.performance.now()<ignoreClickUntil){e.preventDefault();e.stopImmediatePropagation();}};
    const multi=(e:TouchEvent)=>{if(state&&e.touches.length!==1)finish(false,e.timeStamp);};
    const motion=()=>{cancelAnimations();if(!state?.dragging)clear();};
    const options={capture:true,passive:false};
    el.addEventListener('touchstart',touchStart,{capture:true,passive:true});el.addEventListener('touchmove',touchMove,options);el.addEventListener('touchend',touchEnd,options);el.addEventListener('touchcancel',touchEnd,options);
    el.addEventListener('pointerdown',pointerDown,true);el.addEventListener('pointermove',pointerMove,true);el.addEventListener('pointerup',pointerEnd,true);el.addEventListener('pointercancel',pointerEnd,true);el.addEventListener('click',click,true);
    doc.addEventListener('touchstart',multi,{capture:true,passive:true});const stopMotion=onLibraryMotionChange(el, reduced => {if (reduced) motion();});
    el.dataset.sheetSwipe='ready';
    return ()=>{stopped=true;state=null;cancelAnimations();clear();delete el.dataset.sheetSwipe;
        el.removeEventListener('touchstart',touchStart,true);el.removeEventListener('touchmove',touchMove,true);el.removeEventListener('touchend',touchEnd,true);el.removeEventListener('touchcancel',touchEnd,true);
        el.removeEventListener('pointerdown',pointerDown,true);el.removeEventListener('pointermove',pointerMove,true);el.removeEventListener('pointerup',pointerEnd,true);el.removeEventListener('pointercancel',pointerEnd,true);el.removeEventListener('click',click,true);
        doc.removeEventListener('touchstart',multi,true);stopMotion();
    };
}
/** Explicit Library More-menu opt-in; no Obsidian prototype or global DOM patch. */
export function attachMenuSwipe(menu:Menu,doc:Document):void {
    const native=menu as Menu&{dom?:HTMLElement;items?:Array<{titleEl?:HTMLElement}>};
    const el=native.dom??native.items?.find(i=>i.titleEl?.isConnected)?.titleEl?.closest<HTMLElement>('.menu');
    if(!el?.isConnected||el.ownerDocument!==doc||el.dataset.sheetSwipe)return;
    let live=true;const stop=attachSheetSwipe({el,active:()=>live&&el.isConnected,close:()=>menu.hide()});
    menu.onHide(()=>{live=false;stop();});
}
