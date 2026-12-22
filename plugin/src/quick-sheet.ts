import {registerSheetFocusResolver} from './mobile-sheet';







import {setIcon,Platform} from 'obsidian';

export function cardMoreButton(parent:HTMLElement,title:string,open:()=>void,focusKey?:string):HTMLButtonElement{
 const doc=parent.ownerDocument,context=parent.closest('.workspace-leaf')??doc;
 const b=parent.ownerDocument.defaultView!.createEl('button',{cls:'library-card-more',attr:{type:'button'}});setIcon(b,'more-horizontal');b.createSpan({cls:'library-visually-hidden',text:'Quick sheet · '+title});
 for(const type of ['pointerdown','mousedown','touchstart'] as const)b.addEventListener(type,event=>event.stopPropagation());
 b.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();});
 b.dataset.libraryFocusKey=focusKey??parent.getAttribute('data-path')??parent.getAttribute('data-href')??title;
 registerSheetFocusResolver(b,()=>[...context.querySelectorAll<HTMLButtonElement>('.library-card-more')].find(node=>node.dataset.libraryFocusKey===b.dataset.libraryFocusKey)??null);
 b.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();b.focus({preventScroll:true});open();});b.draggable=false;
 parent.append(b);return b;
}

const queueChipActions=new WeakMap<HTMLElement,{busy:boolean;button:HTMLButtonElement}>();
/** The hub's one-tap Queue action shares the header writer and its Undo. */
export function cardQueueChip(parent:HTMLElement,title:string,run:()=>Promise<unknown>,focusKey?:string):HTMLButtonElement{
 const doc=parent.ownerDocument,context=parent.closest('.workspace-leaf')??doc;
 const b=doc.defaultView!.createEl('button',{cls:'library-card-queue',attr:{type:'button'}});setIcon(b,'plus');b.createSpan({cls:'library-card-queue-word',text:'Queue'});b.createSpan({cls:'library-visually-hidden',text:' · '+title});
 for(const type of ['pointerdown','mousedown','touchstart'] as const)b.addEventListener(type,event=>event.stopPropagation());
 b.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();});b.draggable=false;
 b.dataset.libraryFocusKey='queue:'+(focusKey??parent.getAttribute('data-path')??parent.getAttribute('data-href')??title);
 registerSheetFocusResolver(b,()=>[...context.querySelectorAll<HTMLButtonElement>('.library-card-queue')].find(node=>node.dataset.libraryFocusKey===b.dataset.libraryFocusKey)??null);
 // The cached card owns the pending action; replacement and detached chips share its state.
 const action=queueChipActions.get(parent)??{busy:false,button:b};action.button=b;queueChipActions.set(parent,action);
 const paint=()=>{action.button.disabled=action.busy;action.button.classList.toggle('is-busy',action.busy);};paint();
 b.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();if(action.busy)return;action.busy=true;paint();b.focus({preventScroll:true});void (async()=>{try{await run();}finally{action.busy=false;paint();}})();});
 parent.append(b);return b;
}

/** iOS and Android don't send contextmenu to the page: a 500ms still press opens the sheet, and the tap that ends it is swallowed. */
export function attachLongPress(el:HTMLElement,open:()=>void,delay=500):void{
 const win=el.ownerDocument.defaultView!;let timer:number|undefined,x=0,y=0;if(Platform.isMobile)el.draggable=false;const clear=()=>{if(timer!==undefined)win.clearTimeout(timer);timer=undefined;};
 el.addEventListener('pointerdown',event=>{if(event.pointerType==='mouse'||(event.target as HTMLElement).closest('.library-card-more'))return;x=event.clientX;y=event.clientY;clear();timer=win.setTimeout(()=>{timer=undefined;if(!el.isConnected)return;el.dataset.suppressClick='1';el.querySelector<HTMLElement>('.library-card-more')?.focus({preventScroll:true});open();},delay);});
 el.addEventListener('pointerup',clear);el.addEventListener('pointercancel',clear);el.addEventListener('pointermove',event=>{if(Math.hypot(event.clientX-x,event.clientY-y)>8)clear();});
 el.addEventListener('click',event=>{if(!el.dataset.suppressClick)return;delete el.dataset.suppressClick;event.preventDefault();event.stopImmediatePropagation();},{capture:true});
}
