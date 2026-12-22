export type HubKey = 'left'|'right'|'up'|'down'|'home'|'end'|'first'|'last';
export function nextCard(layout:readonly (readonly string[])[],path:string,key:HubKey):string {
 const rows=layout.filter(row=>row.length),r=rows.findIndex(row=>row.includes(path));if(r<0)return path;
 const c=rows[r].indexOf(path),all=rows.flat(),i=all.indexOf(path);
 if(key==='first')return all[0];if(key==='last')return all[all.length-1];
 if(key==='home')return rows[r][0];if(key==='end')return rows[r][rows[r].length-1];
 if(key==='left')return all[Math.max(0,i-1)];if(key==='right')return all[Math.min(all.length-1,i+1)];
 const target=key==='up'?r-1:r+1;return rows[target]?.[Math.min(c,rows[target].length-1)]??path;
}
export function hubKeyOf(event:Pick<KeyboardEvent,'key'|'metaKey'|'ctrlKey'|'altKey'|'shiftKey'>):{move?:HubKey;extend?:boolean;open?:'same'|'tab';sheet?:'plain'|'grade'|'status'}|null {
 const {key,metaKey,ctrlKey,altKey,shiftKey}=event;if(ctrlKey||altKey)return null;
 const arrows:Record<string,HubKey>={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'};
 if(arrows[key]){if(metaKey){if(shiftKey||!['ArrowUp','ArrowDown'].includes(key))return null;return {move:key==='ArrowUp'?'first':'last'};}return {move:arrows[key],...(shiftKey?{extend:true}:{})};}
 if(metaKey)return key==='Enter'&&!shiftKey?{open:'tab'}:null;
 if(shiftKey)return null;
 if(key==='Home'||key==='End')return {move:key==='Home'?'home':'end'};
 if(key==='Enter')return {open:'same'};if(key===' ')return {sheet:'plain'};
 if(key.toLowerCase()==='g')return {sheet:'grade'};if(key.toLowerCase()==='s')return {sheet:'status'};return null;
}
