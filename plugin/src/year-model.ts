


/** The field a year note's ranking lives in, on each title's own note (1 is your favourite of the year). */
export const RANK_FIELD='Year Rank';
export type Medium='movie'|'tv'|'book'|'game';
/** Where each medium keeps the date it came out, for the calendar. */
export const RELEASE_FIELD:Record<Medium,string>={movie:'Release Date',tv:'First Aired',book:'Release Date',game:'Release Date'};
/** The date a finished title was finished on (the one the header's Finished chip writes). */
export const FINISHED_FIELD='Date Completed';

/** The year a title belongs to in its year note, read as the year notes' Bases read it: its own year field, else the
 *  year of its release date (movies Year, shows First Aired, books Publish Year, games Release Year). */
export function yearOf(medium:Medium,fm:Record<string,unknown>):number|null {
    const own=medium==='movie'?fm.Year:medium==='book'?fm['Publish Year']:medium==='game'?fm['Release Year']:null;
    const n=Number(typeof own==='string'?own.trim():own);if(own!=null&&own!==''&&Number.isInteger(n))return n;
    const day=dayOf(fm[RELEASE_FIELD[medium]]);return day?Number(day.slice(0,4)):null;
}
export interface YearStats {finished:number;coming:number;}
/** The header's counts: finished this year and dated today or later. */
export function yearStats(medium:Medium,year:number,rows:readonly Record<string,unknown>[],today:string):YearStats {
    const stats={finished:0,coming:0};
    for(const fm of rows){if(yearOf(medium,fm)!==year)continue;const status=typeof fm.Status==='string'?fm.Status:'';
        if(/^(?:Completed|Read)$/iu.test(status))stats.finished++;
        const day=dayOf(fm[RELEASE_FIELD[medium]]);if(day&&day>=today)stats.coming++;}
    return stats;
}

/** A stored rank: a positive whole or decimal number (a hand-typed "3" counts), else none. */
export function storedRank(value:unknown):number|null {
    const n=typeof value==='number'?value:typeof value==='string'&&/^\s*\d+(?:\.\d+)?\s*$/u.test(value)?Number(value):NaN;
    return Number.isFinite(n)&&n>0?n:null;
}
const LETTERS=['F','D-','D','D+','C-','C','C+','B-','B','B+','A-','A','A+'];
/** A letter grade's score from 0 (F) to 12 (A+). */
export function gradeScore(value:unknown):number|null {
    if(typeof value!=='string')return null;const text=value.trim().replace(/−/gu,'-').toUpperCase();
    const letter=LETTERS.indexOf(text);if(letter>=0)return letter;
    return null;
}
export interface RankItem {path:string;rank:number|null;grade:string;finished:string;}
const byGrade=(a:RankItem,b:RankItem)=>(gradeScore(b.grade)??-1)-(gradeScore(a.grade)??-1);
/** Ranked titles by their stored rank (a tie keeps the better grade first, then the earlier finish); then the unranked,
 *  best grade first and the most recently finished first within a grade. */
export function rankOrder<T extends RankItem>(items:readonly T[]):{ranked:T[];unranked:T[]} {
    const ranked=items.filter(x=>x.rank!==null).sort((a,b)=>a.rank!-b.rank!||byGrade(a,b)||a.finished.localeCompare(b.finished)||a.path.localeCompare(b.path));
    const unranked=items.filter(x=>x.rank===null).sort((a,b)=>byGrade(a,b)||b.finished.localeCompare(a.finished)||a.path.localeCompare(b.path));
    return {ranked,unranked};
}
/** Whether the stored ranks read anything other than 1, 2, 3… (a tie, a gap or a decimal). */
export function ranksNeedTidy(ranked:readonly RankItem[]):boolean {return ranked.some((x,i)=>x.rank!==i+1);}
/** The writes that make `order` read 1…N: only the titles whose stored rank differs. `removed` lose their rank. */
export function rankPatches(order:readonly RankItem[],removed:readonly RankItem[]=[]):Array<{path:string;rank:number|null}> {
    const patches:Array<{path:string;rank:number|null}>=order.flatMap((x,i)=>x.rank===i+1?[]:[{path:x.path,rank:i+1}]);
    for(const x of removed)if(x.rank!==null)patches.push({path:x.path,rank:null});
    return patches;
}
/** `list` with the item at `from` moved to `to` (clamped). */
export function moved<T>(list:readonly T[],from:number,to:number):T[] {
    const next=[...list];if(from<0||from>=next.length)return next;const [item]=next.splice(from,1);next.splice(Math.max(0,Math.min(next.length,to)),0,item);return next;
}
/** Where Rank puts an unranked title: just after the last ranked title graded as well or better (no grade: the end). */
export function gradeSlot(ranked:readonly RankItem[],grade:string):number {
    const score=gradeScore(grade);if(score===null)return ranked.length;
    let slot=0;ranked.forEach((x,i)=>{const s=gradeScore(x.grade);if(s===null||s>=score)slot=i+1;});return slot;
}

/** A calendar day as the note records it (YYYY-MM-DD, any time part dropped), or null. */
export function dayOf(value:unknown):string|null {
    const text=typeof value==='string'?value.trim():'';const day=text.slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/u.test(day))return null;
    const date=new Date(day+'T00:00:00Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===day?day:null;
}
const MONTH_NAMES=['January','February','March','April','May','June','July','August','September','October','November','December'];
export interface DatedItem {path:string;date:string;}
export interface CalendarMonth<T extends DatedItem> {key:string;label:string;year:number;month:number;days:number;lead:number;items:T[];}
export interface Calendar<T extends DatedItem> {months:CalendarMonth<T>[];next:T[];daysToNext:number|null;}
const dayNumber=(day:string)=>Date.parse(day+'T00:00:00Z')/86400000;
/** Titles not out yet (dated today or later), by month: each month knows its length and how many blank days lead into it
 *  for a week starting on `weekStart` (0 Sunday). `next` holds every title on the soonest date. */
export function upcomingCalendar<T extends DatedItem>(items:readonly T[],today:string,weekStart=0):Calendar<T> {
    const coming=items.filter(x=>x.date>=today).sort((a,b)=>a.date.localeCompare(b.date)||a.path.localeCompare(b.path));
    const months:CalendarMonth<T>[]=[];
    for(const item of coming){const key=item.date.slice(0,7);let month=months.at(-1);
        if(month?.key!==key){const year=Number(key.slice(0,4)),m=Number(key.slice(5,7)),first=new Date(Date.UTC(year,m-1,1)).getUTCDay();
            month={key,label:MONTH_NAMES[m-1],year,month:m,days:new Date(Date.UTC(year,m,0)).getUTCDate(),lead:(first-weekStart+7)%7,items:[]};months.push(month);}
        month.items.push(item);}
    const first=coming[0];
    return {months,next:first?coming.filter(x=>x.date===first.date):[],daysToNext:first?dayNumber(first.date)-dayNumber(today):null};
}
