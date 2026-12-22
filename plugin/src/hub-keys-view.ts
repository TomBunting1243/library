import {hubKeyOf,nextCard} from './hub-keys';
import type {HubSelection} from './hub-selection';
interface HubKeyHost {
 layout():string[][];order():string[];node(path:string):HTMLElement|null;reveal(path:string):void;open(path:string,tab:boolean):void;
 canSelect(path:string):boolean;sheet(path:string,focus:'plain'|'grade'|'status',closed:()=>void):void;selection():HubSelection|null;stopKey():string;
}
const stops=new Map<string,string>();
export function attachHubKeys(root:HTMLElement,host:HubKeyHost):{beforePaint():void;paint():void;dispose():void} {
 let stop=stops.get(host.stopKey())??'',previous:string[]=[],disposed=false,focused='',focusIndex=-1;
 const scroll=root.querySelector<HTMLElement>('.library-bases-scroll')!;
 const remember=(path:string)=>{stop=path;const key=host.stopKey();if(key){stops.set(key,path);if(stops.size>64)stops.delete(stops.keys().next().value!);}};
 // The renderer changes the layout on paint. Virtual scrolling only changes the mounted subset.
 const positions=new Map<string,{row:number;column:number}>();
 const paintMounted=()=>{
  if(disposed||!positions.size)return;
  for(const el of scroll.querySelectorAll<HTMLElement>('.library-bases-group-heading,.library-bases-note'))el.setAttribute('role','presentation');
  const cards=Array.from(scroll.querySelectorAll<HTMLElement>('.library-poster[data-path],.library-queue-row[data-path]'));
  const tab=cards.find(card=>card.dataset.path===stop)??cards[0];
  for(const card of cards){
   const position=positions.get(card.dataset.path!);
   if(!position)continue;
   card.tabIndex=card===tab?0:-1;
   for(const child of card.querySelectorAll<HTMLElement>('button,a,input,select,textarea,[tabindex]'))child.tabIndex=-1;
   card.setAttribute('role','gridcell');card.setAttribute('aria-colindex',String(position.column));
   const parent=card.parentElement;
   if(parent){parent.setAttribute('role','row');parent.setAttribute('aria-rowindex',String(position.row));}
  }
 };
 const paint=()=>{
  if(disposed)return;
  const layout=host.layout(),order=host.order();
  positions.clear();
  if(!order.length){scroll.removeAttribute('role');scroll.removeAttribute('aria-rowcount');scroll.removeAttribute('aria-colcount');previous=[];return;}
  if(!order.includes(stop))remember(order[Math.min(Math.max(0,previous.indexOf(stop)),order.length-1)]);
  let columns=0;
  layout.forEach((row,i)=>{
   columns=Math.max(columns,row.length);
   row.forEach((path,j)=>positions.set(path,{row:i+1,column:j+1}));
  });
  scroll.setAttribute('role','grid');scroll.setAttribute('aria-rowcount',String(layout.length));scroll.setAttribute('aria-colcount',String(columns));
  previous=order;paintMounted();
 };
 const focus=(path:string)=>{remember(path);host.reveal(path);paintMounted();host.node(path)?.focus({preventScroll:true});};
 const onFocus=(event:FocusEvent)=>{const card=(event.target as HTMLElement).closest<HTMLElement>('.library-poster,.library-queue-row');if(card&&root.contains(card)&&card.dataset.path){if(event.target===card&&card.tabIndex===0&&stop!==card.dataset.path&&root.ownerDocument.body.classList.contains('library-keyboard')&&host.order().includes(stop)){focus(stop);return;}remember(card.dataset.path);paintMounted();}};
 const onEscape=(event:KeyboardEvent)=>{const card=event.target as HTMLElement,selection=host.selection();if(event.key!=='Escape'||event.defaultPrevented||!card.matches('.library-poster,.library-queue-row')||!root.contains(card)||!selection?.active||selection.overlayOwnsEscape?.(event)||root.ownerDocument.querySelector('.modal-container,.menu'))return;event.preventDefault();event.stopPropagation();selection.clear();card.focus({preventScroll:true});};
 const onKey=(event:KeyboardEvent)=>{const card=event.target as HTMLElement;if(event.defaultPrevented||!card.matches('.library-poster,.library-queue-row')||!root.contains(card)||!card.dataset.path||root.ownerDocument.querySelector('.modal-container:not(.is-hidden), .menu'))return;
  const action=hubKeyOf(event);if(!action)return;const path=card.dataset.path,layout=host.layout();if(action.move){if(card.classList.contains('library-queue-row')&&(action.move==='left'||action.move==='right'))return;const move=card.classList.contains('library-queue-row')&&action.move==='home'?'first':card.classList.contains('library-queue-row')&&action.move==='end'?'last':action.move;const dest=nextCard(layout,path,move);event.preventDefault();if(action.extend&&host.canSelect(path)){const selection=host.selection();if(selection){if(!selection.size)selection.toggle(path);selection.extend(dest,host.order());}}focus(dest);return;}
  if(action.open){event.preventDefault();host.open(path,action.open==='tab');return;}if(action.sheet){if(action.sheet==='plain'&&host.selection()?.active)return;event.preventDefault();host.sheet(path,action.sheet,()=>focus(host.order().includes(path)?path:stop));}
 };
 const observer=new MutationObserver(paintMounted);observer.observe(scroll,{childList:true,subtree:true});root.addEventListener('focusin',onFocus);root.addEventListener('keydown',onEscape,true);root.addEventListener('keydown',onKey);const active=root.ownerDocument.activeElement as HTMLElement|null;if(active&&root.contains(active)&&active.matches('.library-poster,.library-queue-row')&&active.dataset.path){if(stop&&host.order().includes(stop)&&root.ownerDocument.body.classList.contains('library-keyboard'))focus(stop);else remember(active.dataset.path);}paint();
 return {
  beforePaint(){
   const active=root.ownerDocument.activeElement as HTMLElement|null;
   focused=active&&root.contains(active)?active.dataset.path??'':'';
   focusIndex=focused?previous.indexOf(focused):-1;
  },
  paint(){
   paint();
   if(!focused)return;
   const path=focused;
   focused='';
   // A data refresh may replace a focused node. Keeping focus must not scroll a clipped row
   // to the top or counter a scroll that the user already made.
   if(positions.has(path)){
    const card=host.node(path);
    if(card&&root.contains(card)&&root.ownerDocument.activeElement!==card)card.focus({preventScroll:true});
   }else if(previous.length)focus(previous[Math.min(Math.max(0,focusIndex),previous.length-1)]);
  },
  dispose(){
   disposed=true;observer.disconnect();
   root.removeEventListener('focusin',onFocus);root.removeEventListener('keydown',onEscape,true);root.removeEventListener('keydown',onKey);
  }
 };
}
