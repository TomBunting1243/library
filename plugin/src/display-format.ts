/** Shared, locale-independent display only; persisted dates/grades remain unchanged. */
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
/** A finish remembered to the month ("2022-03"), or null. */
export function monthDate(value:unknown):string|null {return typeof value==='string'&&/^\d{4}-(?:0[1-9]|1[0-2])$/u.test(value.trim())?value.trim():null;}
export function displayDate(value:unknown,includeYear=true):string {
 if(typeof value!=='string')return '';const text=value.slice(0,10),month=monthDate(text);
 if(month)return `${MONTHS[Number(month.slice(5))-1]}${includeYear?' '+month.slice(0,4):''}`;
 if(!/^\d{4}-\d{2}-\d{2}$/u.test(text))return '';
 const date=new Date(text+'T12:00:00Z');if(!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==text)return '';
 return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}${includeYear?' '+date.getUTCFullYear():''}`;
}
export function displayGrade(value:string):string {return value.replace(/-/gu,'−');}


export function displayStatus(value:string,medium=''):string {
 if(value==='Completed')return medium==='movie'?'Watched':'Finished';
 return value==='In Progress'?'In progress':value==='Want to Watch'?'Want to watch':value;
}

export const MARK_FINISHED='Mark finished',ADD_TO_FINISHED='Add to finished';
/** The Undo notice after a status change: "Heat → Watched". The note gets the value; the notice shows the word. */
export function statusLine(title:string,value:string,medium=''):string {return `${title} → ${displayStatus(value,medium)}`;}
export function plainQuickNote(value:unknown):string {
 if(typeof value!=='string')return '';
 return value.replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu,(_,target:string,label:string|undefined)=>label??target.split('#')[0])
 .replace(/\[([^\]]+)\]\([^)]*\)/gu,'$1').replace(/(\*{1,3}|_{1,3}|~~|==|`{1,3})(?=\S)([\s\S]*?\S)\1/gu,'$2')
 .replace(/\r\n?/gu,'\n').replace(/\n[ \t]*\n(?:[ \t]*\n)*/gu,'\n\n').trim();
}

export function episodeAct(started:boolean,season:number,episode:number):string {return `${started?'Continue':'Start'} S${season} E${episode}`;}

export function durationText(ms:number):string {const minutes=Math.max(0,Math.round(ms/60000)),hours=Math.floor(minutes/60);return hours?`${hours}h ${minutes%60}m`:`${minutes}m`;}

export function fileSize(bytes: number): string {return bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(bytes / 1e6)) + ' MB';}

/** A title can keep an earlier grade when queued again. Finish and review flows own their in-progress grading. */
export function gradeOffered(kind:string,status:string,grade:string,fm:Record<string,unknown>):boolean {
 if(grade||status==='Completed'||kind==='podcast-show'||kind==='youtube-channel')return true;
 if(kind==='book')return status==='Read';
 if(kind==='tv-season')return /^(?:complete|finished)$/iu.test(status);
 return kind==='tv-episode'&&(Boolean(displayDate(fm['Date Watched']))||fm.Completed===true);
}
