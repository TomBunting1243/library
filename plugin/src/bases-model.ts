import type {TFile} from 'obsidian';
export interface LibraryBaseEntry {
    file:TFile; properties:Record<string,unknown>; title:string; medium:'movie'|'tv'|'book'|'game'|'other'; year:string; status:string; cover:string; grade:string; favorite:boolean; progress:number|null; fact:string; queuePosition:number|null; dateAdded:string;
}
export interface LibraryBaseGroup {key:string; entries:LibraryBaseEntry[];}

export function posterColumns(width:number):number {return width<300?2:width<480?3:Math.max(1,Math.floor((width+12)/140));}
export function queueOrder(entries:LibraryBaseEntry[]):LibraryBaseEntry[] {
    return entries.map((entry,order)=>({entry,order})).sort((a,b)=>{
        const x=a.entry.queuePosition,y=b.entry.queuePosition;
        if(x!==null&&y!==null)return x-y||a.order-b.order;
        if(x!==null)return -1;if(y!==null)return 1;
        return a.entry.dateAdded.localeCompare(b.entry.dateAdded)||a.order-b.order;
    }).map(x=>x.entry);
}
export function queueNeedsTidy(entries:LibraryBaseEntry[]):boolean {const positions=queueOrder(entries).map(x=>x.queuePosition).filter((x):x is number=>x!==null);return positions.some((x,i)=>i>0&&x-positions[i-1]<0.000001);}
export function movedQueuePosition(entries:LibraryBaseEntry[],path:string,target:number):number {
    const ranked=queueOrder(entries),item=ranked.find(x=>x.file.path===path);if(!item||!Number.isInteger(target)||target<0||target>=ranked.length)throw new Error('invalid queue move');
    const rest=ranked.filter(x=>x!==item);rest.splice(target,0,item);const before=rest.slice(0,target).reverse().find(x=>x.queuePosition!==null)?.queuePosition??undefined,after=rest.slice(target+1).find(x=>x.queuePosition!==null)?.queuePosition??undefined;
    if(before!==undefined&&after!==undefined&&after-before<0.000001)throw new Error('order needs tidying');
    const next=before===undefined?(after??1)-1:after===undefined?before+1:(before+after)/2;
    if(!Number.isFinite(next)||next===before||next===after)throw new Error('order needs tidying');return next;
}
