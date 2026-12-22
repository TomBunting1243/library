import {CM_SCROLLER} from './host-seams';
/** Fenwick tree of row heights. A newly measured row must not rebuild the entire list on scroll. */
class RowOffsets {
    private sums:number[]=[0];

    reset(heights:number[]):void {
        this.sums=[0,...heights];
        for(let i=1;i<this.sums.length;i++){
            const parent=i+(i&-i);
            if(parent<this.sums.length)this.sums[parent]+=this.sums[i];
        }
    }

    add(index:number,delta:number):void {
        for(let i=index+1;i<this.sums.length;i+=i&-i)this.sums[i]+=delta;
    }

    top(index:number):number {
        let y=0;
        for(let i=index;i>0;i-=i&-i)y+=this.sums[i];
        return y;
    }

    /** Row containing y, or the row count beyond the bottom. */
    at(y:number):number {
        let index=0;
        for(let step=2**Math.floor(Math.log2(this.sums.length));step>=1;step/=2){
            const next=index+step;
            if(next<this.sums.length&&this.sums[next]<=y){index=next;y-=this.sums[next];}
        }
        return index;
    }
}

interface ViewportAnchor {index:number;inset:number}

/** Bounded variable-height row virtualization, independent of global window. */
export class VirtualRows {
    private keys:string[]=[];private heights:number[]=[];private offsets=new RowOffsets();private active=new Map<string,HTMLElement>();private pool:HTMLElement[]=[];private top:HTMLElement;private body:HTMLElement;private bottom:HTMLElement;private disposed=false;private revision=0;private viewportHeight=560;private rendered=new WeakMap<HTMLElement,number>();

    private measured=new Map<string,number>();
    private rowObserver?:ResizeObserver;
    private rowIndices=new WeakMap<Element,number>();
    private onScroll=()=>{
        if(this.reservesPageHeight())return;
        if(!this.self)this.viewportHeight=this.scroll.clientHeight||560;
        this.self=true;
        this.refresh();
    };
    private page:HTMLElement|null=null;private frame=0;private seen:IntersectionObserver|null=null;
    /** Whether the list scrolls itself (decided when rows are set, or by its own scroll events), so scroll frames read no layout. */
    private self=true;
    private reservesPageHeight():boolean {return Boolean(this.page&&this.scroll.parentElement?.matches('.library-bases-view.is-reserved'));}
    private ownsScroll():boolean {
        // Temporary height reservation can clip new rows before the embed returns to its normal in-flow height.
        if(this.reservesPageHeight())return false;
        return this.scroll.scrollHeight>this.scroll.clientHeight+1&&/^(auto|scroll)$/u.test(this.scroll.ownerDocument.defaultView!.getComputedStyle(this.scroll).overflowY);
    }
    // On a page scroll (never on the list's own), re-decide the mode from layout: an embedded list that grew to its
    // content doesn't scroll itself, so the page's viewport decides what draws.
    private onPageScroll=()=>{if(this.frame)return;const win=this.scroll.ownerDocument.defaultView;if(!win)return;this.frame=win.requestAnimationFrame(()=>{this.frame=0;this.refreshPageViewport();});};



    readAhead=true;
    private onSeen=()=>this.refreshPageViewport();
    /** Reconcile the scroll owner when the page moves or a temporary section height is released. */
    refreshPageViewport():void {
        if(this.disposed||!this.page)return;
        const owns=this.ownsScroll(),changed=this.self!==owns;
        this.self=owns;
        if(owns&&changed)this.viewportHeight=this.scroll.clientHeight||560;
        if(!owns||changed)this.refresh();
    }
    /** The visible window in list coordinates: the list's own scroll, or the page viewport's overlap with the list. */
    private window(viewportHeight?:number):[number,number] {
        if(this.self||!this.page){const y=Math.max(0,this.scroll.scrollTop);return [y,y+((viewportHeight??this.viewportHeight)||560)];}
        const list=this.scroll.getBoundingClientRect(),view=this.page.getBoundingClientRect();
        const y=Math.max(0,view.top-list.top);return [y,y+Math.max(view.height,viewportHeight??0,560)];
    }

    constructor(private scroll:HTMLElement,private render:(node:HTMLElement,index:number)=>void,private measureContent=false,private uniform?:(key:string)=>boolean,private placed=Boolean(uniform),watchSizes=false) {const doc=scroll.ownerDocument;this.top=doc.defaultView!.createDiv();this.body=doc.defaultView!.createDiv();this.bottom=doc.defaultView!.createDiv();scroll.replaceChildren(this.top,this.body,this.bottom);scroll.addEventListener('scroll',this.onScroll,{passive:true});


        if(this.placed)this.body.classList.add('library-virtual-body','is-placed');
        // Only Up next has variable-height placed rows. Observe mounted wrappers, never the whole result.
        const Resize=doc.defaultView?.ResizeObserver;
        if(watchSizes&&Resize)this.rowObserver=new Resize(records=>{
            if(this.disposed)return;
            const changes=new Map<number,number>();
            for(const record of records){
                const index=this.rowIndices.get(record.target);
                if(index===undefined||this.active.get(this.keys[index])!==record.target)continue;
                const height=Math.ceil(record.borderBoxSize?.[0]?.blockSize??record.target.getBoundingClientRect().height);
                if(height>0&&height!==this.heights[index])changes.set(index,height);
            }
            if(changes.size)this.applyMeasurements(changes,this.window()[0]);
        });

        this.page=scroll.closest<HTMLElement>('.markdown-preview-view, '+CM_SCROLLER);this.page?.addEventListener('scroll',this.onPageScroll,{passive:true});
        const IO=doc.defaultView?.IntersectionObserver;if(this.page&&IO){this.seen=new IO(()=>this.onSeen(),{root:this.page,threshold:[0,0.25,0.5,0.75,1]});this.seen.observe(scroll);}}
    /** Only the list that actually spans the leading edge may reposition its owner. */
    rowInset(card:HTMLElement):number {
        const owner=this.self||!this.page?this.scroll:this.page;
        const row=card.parentElement?.getBoundingClientRect();
        return (row?.height?row:card.getBoundingClientRect()).top-owner.getBoundingClientRect().top;
    }

    anchor():ViewportAnchor|undefined {
        if(this.disposed||!this.keys.length||this.reservesPageHeight())return;
        const y=this.window()[0],index=this.offsets.at(y);
        if(y<=0||index>=this.keys.length)return;
        return {index,inset:this.offsets.top(index)-y};
    }

    setRows(keys:string[],heights:number[],anchor?:ViewportAnchor):void {
        if(this.disposed)return;
        const present=new Set(keys);
        if(keys.length!==heights.length||present.size!==keys.length||heights.some(x=>!Number.isFinite(x)||x<=0))throw new Error('invalid virtual rows');
        this.viewportHeight=this.scroll.clientHeight||560;
        // An in-flow embed can reserve its entire previous height while it rebuilds. Its visible window is the note viewport.
        this.self=!this.page||this.ownsScroll();
        for(const key of this.measured.keys())if(!present.has(key))this.measured.delete(key);
        this.revision++;this.keys=keys;
        this.heights=keys.map((key,i)=>this.measured.get(key)??(this.uniform?.(key)&&this.shared!==undefined?this.shared:heights[i]));
        this.offsets.reset(this.heights);
        if(anchor&&this.placed&&anchor.index>=0&&anchor.index<keys.length){
            this.setTotalHeight();
            const top=this.offsets.top(anchor.index)-anchor.inset;
            if(this.self||!this.page)this.scroll.scrollTop=top;
            else this.page.scrollTop+=this.scroll.getBoundingClientRect().top-this.page.getBoundingClientRect().top+top;
        }
        this.refresh();
        // A height-limited embed may only start overflowing once the rows establish the content height.
        if(!this.self&&this.ownsScroll()){
            this.self=true;
            this.viewportHeight=this.scroll.clientHeight||560;
            this.refresh();
        }
    }
    /** Shared height of uniform rows once one is measured. */
    private shared:number|undefined;
    /** Forget measured heights (the width changed, so every row reflows). */
    resetMeasured():void {this.measured.clear();this.shared=undefined;}
    private setTotalHeight():void {
        const total=this.offsets.top(this.keys.length)+'px';
        if(this.body.style.height!==total)this.body.style.height=total;
    }

    private applyMeasurements(changes:Map<number,number>,shownTop:number,viewportHeight?:number):void {
        const firstVisible=this.offsets.at(shownTop);
        // A uniform grid can change all at once on its first measurement at a new width.
        const rebuild=changes.size>this.keys.length/2;
        let shift=0;
        for(const [index,height] of changes){
            const delta=height-this.heights[index];
            if(!this.uniform?.(this.keys[index]))this.measured.set(this.keys[index],height);
            this.heights[index]=height;
            if(!rebuild)this.offsets.add(index,delta);
            if(index<firstVisible)shift+=delta;
        }
        if(rebuild)this.offsets.reset(this.heights);
        // Correct the current scroll by only the newly discovered height above it. Never replay a
        // previous scroll position, chase a drag, or pull a page back to an offscreen embed.
        if(this.placed&&shift&&firstVisible<this.keys.length&&viewportHeight===undefined
            &&!this.reservesPageHeight()&&!this.scroll.parentElement?.classList.contains('is-dragging')){
            const owner=this.self||!this.page?this.scroll:this.page;
            const target=owner.scrollTop+shift;
            this.setTotalHeight();
            owner.scrollTop=target;
        }
        this.refresh(false,viewportHeight);
    }

    refresh(measure=true,viewportHeight?:number):void {
        if(this.disposed)return;
        const [shownTop,shownEnd]=this.window(viewportHeight),ahead=this.readAhead?shownEnd-shownTop:0;
        const y=Math.max(0,shownTop-ahead),end=shownEnd+ahead;
        // Keep the established overscan bounds, including a row that ends exactly at y.
        const startIndex=this.offsets.at(y),endIndex=this.offsets.at(end);
        const first=Math.max(0,startIndex-(this.offsets.top(startIndex)===y?3:2));
        const last=Math.min(this.keys.length,endIndex+(this.offsets.top(endIndex)===end?2:3));
        const keep=new Set(this.keys.slice(first,last));
        for(const [key,node] of this.active)if(!keep.has(key)){
            this.active.delete(key);this.rowObserver?.unobserve(node);node.remove();
            if(this.pool.length<64)this.pool.push(node);
        }
        let cursor=this.body.firstChild;
        for(let i=first;i<last;i++){
            const key=this.keys[i];
            let node=this.active.get(key);
            if(!node){
                node=this.pool.pop()??this.scroll.ownerDocument.defaultView!.createDiv();
                this.active.set(key,node);
                this.rowObserver?.observe(node,{box:'border-box'});
            }
            if(this.rowObserver)this.rowIndices.set(node,i);
            const changed=node.dataset.virtualKey!==key;
            if(changed)node.dataset.virtualKey=key;
            if(changed||this.rendered.get(node)!==this.revision){this.render(node,i);this.rendered.set(node,this.revision);}
            if(node===cursor)cursor=cursor.nextSibling;else this.body.insertBefore(node,cursor);
        }
        // One synchronous measurement per new row. A poster grid shares its first measurement.
        if(this.measureContent&&measure){
            const changes=new Map<number,number>();
            for(let i=first;i<last;i++){
                const key=this.keys[i];
                if(this.measured.has(key)||this.shared!==undefined&&this.uniform?.(key))continue;
                const height=Math.ceil(this.active.get(key)!.getBoundingClientRect().height);
                if(height<=0)continue;
                if(this.uniform?.(key)){
                    this.shared=height;
                    if(this.heights[i]!==height){
                        this.keys.forEach((k,j)=>{if(this.uniform!(k))changes.set(j,height);});
                    }
                }else{
                    this.measured.set(key,height);
                    if(height!==this.heights[i])changes.set(i,height);
                }
            }
            if(changes.size){this.applyMeasurements(changes,shownTop,viewportHeight);return;}
        }
        if(this.placed){
            this.setTotalHeight();
            let offset=this.offsets.top(first);
            for(let i=first;i<last;i++){
                const node=this.active.get(this.keys[i])!,place=`translateY(${offset}px)`;
                if(node.style.transform!==place)node.style.transform=place;
                offset+=this.heights[i];
            }
            return;
        }
        const top=this.offsets.top(first)+'px',bottom=(this.offsets.top(this.keys.length)-this.offsets.top(last))+'px';
        if(this.top.style.height!==top)this.top.style.height=top;
        if(this.bottom.style.height!==bottom)this.bottom.style.height=bottom;
    }


    /** Whether a row is on screen now (its nodes are in use, so it can't be measured off the flow). */
    isActive(key:string):boolean {return this.active.has(key);}
    measureRow(index:number):number {if(this.disposed||index<0)return 0;const node=this.pool.pop()??this.scroll.ownerDocument.defaultView!.createDiv();this.render(node,index);node.classList.add('library-virtual-probe');this.scroll.append(node);const height=Math.ceil(node.getBoundingClientRect().height);node.remove();node.classList.remove('library-virtual-probe');node.style.removeProperty('transform');delete node.dataset.virtualKey;this.rendered.delete(node);node.replaceChildren();if(this.pool.length<64)this.pool.push(node);return height;}

    heightAt(index:number):number {return this.heights[index]??0;}
    reveal(key:string):void {const i=this.keys.indexOf(key);if(i<0||this.disposed)return;const height=this.viewportHeight,top=this.offsets.top(i),bottom=this.offsets.top(i+1);if(top<this.scroll.scrollTop)this.scroll.scrollTop=top;else if(bottom>this.scroll.scrollTop+height)this.scroll.scrollTop=Math.max(0,bottom-height);this.refresh();}
    revealInFlow(key:string):void {const i=this.keys.indexOf(key);if(i<0||this.disposed)return;if(this.self||!this.page){this.reveal(key);return;}const list=this.scroll.getBoundingClientRect(),view=this.page.getBoundingClientRect(),top=list.top+this.offsets.top(i),bottom=list.top+this.offsets.top(i+1);if(top<view.top)this.page.scrollTop+=top-view.top;else if(bottom>view.bottom)this.page.scrollTop+=bottom-view.bottom;this.refresh();}
    /** F1: scroll so row `key` starts `inset` px below the visible top (the list's own scroll, or the page's in flow). */
    alignTop(key:string,inset=0):boolean {
        const i=this.keys.indexOf(key);if(i<0||this.disposed)return false;
        this.self=this.ownsScroll();
        if(this.self||!this.page){this.scroll.scrollTop=Math.max(0,this.offsets.top(i)-inset);}
        else{const list=this.scroll.getBoundingClientRect(),view=this.page.getBoundingClientRect();this.page.scrollTop+=list.top+this.offsets.top(i)-view.top-inset;}
        this.refresh();return true;
    }
    dispose():void {this.disposed=true;this.scroll.removeEventListener('scroll',this.onScroll);this.page?.removeEventListener('scroll',this.onPageScroll);this.seen?.disconnect();this.rowObserver?.disconnect();if(this.frame)this.scroll.ownerDocument.defaultView?.cancelAnimationFrame(this.frame);this.active.clear();this.measured.clear();this.pool=[];this.scroll.replaceChildren();}
}
