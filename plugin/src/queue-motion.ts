import {libraryMotionReduced, onLibraryMotionChange} from './motion-preference';
import {animateDecoration} from './motion-runtime';

export interface QueueSlot {path:string;top:number;height:number;ranked?:boolean;}
export class QueueDragMotion {
    private stopMotion:()=>void;reduced:boolean;readonly ghost:HTMLElement;target:number;private frame:number|undefined;private stopped=false;private animations:Animation[]=[];
    private touched=new Set<HTMLElement>();private rowTransforms=new WeakMap<HTMLElement,string>();private ghostTransform="";
    get destinationPath():string{return this.slots[this.target].path;}
    private start:number|null=null;private scrollPos=0;private onScroll=():void=>{this.scrollPos=this.scroll.scrollTop;};private pointer:number;private origin:number;private bounds:DOMRect;private rect:DOMRect;private maxScroll:number;private initialScroll:number;private delta=0;
    constructor(private root:HTMLElement,private scroll:HTMLElement,private row:HTMLElement,readonly path:string,private slots:QueueSlot[],pointer:number,private refresh:(height:number)=>void) {
        const win=root.ownerDocument.defaultView!;this.reduced=libraryMotionReduced(root);this.pointer=pointer;this.origin=slots.findIndex(s=>s.path===path);this.target=this.origin;this.bounds=scroll.getBoundingClientRect();this.rect=row.getBoundingClientRect();this.maxScroll=Math.max(0,scroll.scrollHeight-scroll.clientHeight);this.initialScroll=scroll.scrollTop;this.scrollPos=this.initialScroll;


        scroll.addEventListener('scroll',this.onScroll,{capture:true,passive:true});
        this.ghost=row.cloneNode(true) as HTMLElement;this.ghost.classList.add('library-queue-ghost','is-lifted');this.ghost.setAttribute('aria-hidden','true');this.ghost.inert=true;
        const rootRect=root.getBoundingClientRect();Object.assign(this.ghost.style,{position:'absolute',left:(this.rect.left-rootRect.left)+'px',top:(this.rect.top-rootRect.top)+'px',width:this.rect.width+'px',height:this.rect.height+'px',margin:'0',pointerEvents:'none',willChange:'transform'});root.append(this.ghost);root.classList.add('is-dragging');root.classList.toggle('is-reduced-drag',this.reduced);this.applyRows();this.frame=win.requestAnimationFrame(t=>this.tick(t));
        this.stopMotion=onLibraryMotionChange(root, reduced=>{
            this.reduced=reduced;
            root.classList.toggle('is-reduced-drag',reduced);
            for(const row of this.touched)row.style.transition=reduced?'none':'transform 160ms cubic-bezier(.2,.8,.2,1)';
            this.applyRows();
            if(!this.stopped)this.flush();
        });
    }
    update(pointer:number):void {this.pointer=pointer;}
    private originPointer=0;
    begin(pointer:number):void {this.originPointer=pointer;}
    private tick(time:number):void {
        this.frame=undefined;if(this.stopped)return;this.start??=time;
        const edge=this.pointer<this.bounds.top+48?-Math.min(1,(this.bounds.top+48-this.pointer)/48):this.pointer>this.bounds.bottom-48?Math.min(1,(this.pointer-(this.bounds.bottom-48))/48):0;
        const before=this.scrollPos;if(edge){const next=Math.max(0,Math.min(this.maxScroll,before+edge*18));if(next!==before){this.scrollPos=next;this.scroll.scrollTop=next;this.refresh(this.bounds.height);}}
        this.flush(false,this.scrollPos);
        const p=Math.min(1,(time-this.start)/120),scale=this.reduced?1:1+.02*(1-Math.pow(1-p,3));this.setGhostTransform(`translate3d(0,${this.delta}px,0) scale(${scale})`);
        this.frame=this.root.ownerDocument.defaultView!.requestAnimationFrame(t=>this.tick(t));
    }
    private setGhostTransform(transform:string):void {if(this.ghostTransform!==transform){this.ghostTransform=transform;this.ghost.style.transform=transform;}}
    flush(renderGhost=true,scrollTop=this.scrollPos):void {
        this.delta=this.pointer-this.originPointer;const center=this.slots[this.origin].top+this.slots[this.origin].height/2+this.delta+scrollTop-this.initialScroll;
        let target=0,distance=Infinity;for(let i=0;i<this.slots.length;i++){const d=Math.abs(center-this.slots[i].top-this.slots[i].height/2);if(d<distance){distance=d;target=i;}}
        if(target!==this.target){this.target=target;this.applyRows();}
        if(renderGhost)this.setGhostTransform(`translate3d(0,${this.delta}px,0) scale(${this.reduced?1:1.02})`);
    }
    apply(row:HTMLElement):void {
        const index=this.slots.findIndex(slot=>slot.path===row.dataset.path);if(index<0)return;const first=!this.touched.has(row);this.touched.add(row);const position=row.querySelector('.library-queue-position');if(position&&this.slots[index].ranked!==false){const ordinal=index===this.origin?this.target+1:this.target>this.origin&&index>this.origin&&index<=this.target?index:this.target<this.origin&&index>=this.target&&index<this.origin?index+2:index+1;if(position.textContent!==String(ordinal))position.textContent=String(ordinal);}if(!row.classList.contains('is-motion-animated'))row.classList.add('is-motion-animated');const transition=this.reduced?'none':'transform 160ms cubic-bezier(.2,.8,.2,1)';if(first)row.style.transition=transition;
        if(index===this.origin){if(!row.classList.contains('is-motion-source'))row.classList.add('is-motion-source');return;}
        const offset=this.target>this.origin&&index>this.origin&&index<=this.target?-this.slots[this.origin].height:this.target<this.origin&&index>=this.target&&index<this.origin?this.slots[this.origin].height:0;


        const shift=this.reduced?0:offset,transform=shift?`translateY(${shift}px)`:'';if(this.rowTransforms.get(row)!==transform){this.rowTransforms.set(row,transform);if(transform)row.style.transform=transform;else row.style.removeProperty('transform');}
        row.classList.toggle('is-drop-target',this.reduced&&index===this.target&&index!==this.origin);row.classList.toggle('is-drop-after',this.reduced&&this.target>this.origin&&index===this.target);
    }
    private applyRows():void {const position=this.ghost.querySelector('.library-queue-position');if(position)position.textContent=String(this.target+1);this.root.querySelectorAll<HTMLElement>('.library-queue-row:not(.library-queue-ghost)').forEach(row=>this.apply(row));}
    release():void {this.flush();this.stopFrame();}
    private stopFrame():void {this.scroll.removeEventListener('scroll',this.onScroll,{capture:true});this.stopped=true;if(this.frame!==undefined)this.root.ownerDocument.defaultView!.cancelAnimationFrame(this.frame);this.frame=undefined;}
    private animate(node:HTMLElement,from:string,to:string,duration:number):Promise<void> {
        if(this.reduced||typeof node.animate!=='function'){node.style.transform=to;return Promise.resolve();}
        const animation=node.animate([{transform:from},{transform:to}],{duration,easing:'ease-out',fill:'forwards'});this.animations.push(animation);const win=node.ownerDocument.defaultView!;return new Promise<void>(resolve=>{
            let settled=false;
            const settle=()=>{if(settled)return;settled=true;win.clearTimeout(timer);stop();resolve();};
            const finish=()=>{try{animation.finish();}catch{node.style.transform=to;animation.cancel();}settle();};
            const timer=win.setTimeout(finish,duration+50);
            const stop=onLibraryMotionChange(node,reduced=>{if(reduced)finish();});
            void animation.finished.then(settle,settle);
        });
    }
    async drop(write:()=>Promise<void>):Promise<void> {
        this.stopFrame();if(this.target===this.origin){await this.cancel();return;}
        const destination=this.slots[this.target].top-this.slots[this.origin].top+this.initialScroll-this.scrollPos;
        const glide=this.animate(this.ghost,this.ghost.style.transform,`translate3d(0,${destination}px,0) scale(1)`,180);
        await Promise.all([glide,write()]);
    }
    async cancel():Promise<void> {
        this.stopFrame();this.target=this.origin;this.applyRows();await this.animate(this.ghost,this.ghost.style.transform,`translate3d(0,${this.initialScroll-this.scrollPos}px,0) scale(1)`,180);
    }
    dispose():void {
        this.stopMotion();this.stopFrame();this.animations.forEach(a=>a.cancel());this.animations=[];this.ghost.remove();this.root.classList.remove('is-dragging','is-reduced-drag');this.touched.forEach(row=>{row.style.removeProperty('transform');row.style.removeProperty('opacity');row.style.removeProperty('transition');row.style.removeProperty('will-change');row.classList.remove('is-drop-target','is-drop-after','is-motion-animated','is-motion-source');});this.touched.clear();
    }
}
export type QueueFrame=Map<string,{top:number;node:HTMLElement;focused:boolean}>;
export function captureQueueFrame(root:HTMLElement):QueueFrame {return new Map([...root.querySelectorAll<HTMLElement>('.library-queue-row:not(.library-queue-ghost)')].map(node=>[node.dataset.path!,{top:node.getBoundingClientRect().top,node,focused:node.contains(root.ownerDocument.activeElement)}]));}
/** FLIP after native data refresh; focus follows the moved row, never a stale ordinal. */
export async function flipQueue(root:HTMLElement,before:QueueFrame,path:string,duration=160):Promise<void> {
    const reduced=libraryMotionReduced(root),animations:Promise<void>[]=[];
    for(const node of root.querySelectorAll<HTMLElement>('.library-queue-row:not(.library-queue-ghost)')){const old=before.get(node.dataset.path!);if(!old)continue;const delta=old.top-node.getBoundingClientRect().top;if(delta&&!reduced&&typeof node.animate==='function'){node.classList.add('is-motion-animated');animations.push(animateDecoration(node, [{transform:`translate3d(0,${delta}px,0)`},{transform:'translate3d(0,0,0)'}],{duration,easing:duration===160?'cubic-bezier(.2,.8,.2,1)':'ease-out'}));}}
    const moved=[...root.querySelectorAll<HTMLElement>('.library-queue-row')].find(node=>node.dataset.path===path);if(moved&&before.get(path)?.focused)moved.focus({preventScroll:true});
    await Promise.all(animations);root.querySelectorAll<HTMLElement>('.library-queue-row').forEach(node=>node.classList.remove('is-motion-animated'));
}
