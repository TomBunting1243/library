import {moment as obsidianMoment} from 'obsidian';
import type momentFactory from 'moment';
import {stringValue} from './lens';
import type {GameRun} from './game-edits';



const moment=obsidianMoment as unknown as typeof momentFactory;
type FM=Record<string,unknown>;
export interface NoteDates {start:string;end:string}
export interface ChipWhen {text:string;menu?:string}
const iso=(v:unknown):string=>{const t=stringValue(v??'').trim().slice(0,10);return /^\d{4}-\d{2}-\d{2}$/u.test(t)?t:'';};
const all=(...values:unknown[]):string[]=>values.flatMap((v):unknown[]=>Array.isArray(v)?(v as unknown[]):[v]).map(iso).filter(Boolean);
const latest=(dates:string[])=>dates.reduce((a,b)=>b>a?b:a,'');
const earliest=(dates:string[])=>dates.reduce((a,b)=>!a||b<a?b:a,'');
const started=(fm:FM)=>latest(all(fm['Date Started'],fm.Started,fm.StartedWatching,fm['In Progress Started']));
const dayOrMonth=(v:unknown):string=>{const t=stringValue(v??'').trim();return /^\d{4}-(?:0[1-9]|1[0-2])$/u.test(t)?t:iso(v);};
/** A finish may be remembered only to the month ("2022-03"). */
const finished=(fm:FM)=>latest([fm['Date Completed'],fm['Date-Completed'],fm.Finished,fm['Date Finished']].flatMap((v):unknown[]=>Array.isArray(v)?(v as unknown[]):[v]).map(dayOrMonth).filter(Boolean));
/** The latest start and the latest finish. `episodes` (TV) and `runs` (games) fill in what the properties leave out. */
export function noteDates(kind:string,fm:FM,extra:{episodes?:ReadonlyArray<{watchedDate?:string}>;runs?:ReadonlyArray<GameRun>}={}):NoteDates {
 if(kind==='movie')return {start:'',end:latest(all(fm['Date Completed'],fm['Date-Completed'],fm.Rewatches))};
 if(kind==='tv-show'||kind==='tv-season'){const watched=all(...(extra.episodes??[]).map(e=>e.watchedDate));
  const status=stringValue(fm.Status??'').replace(/[*"]/gu,'').trim();
  return {start:started(fm)||earliest(watched),end:finished(fm)||(status==='Completed'?latest(watched):'')};}
 if(kind==='book')return {start:started(fm),end:finished(fm)};
 if(kind==='game'){const runs=[...(extra.runs??[])].sort((a,b)=>a.id-b.id),last=runs[runs.length-1];
  const ends=runs.filter(r=>r.status==='Completed').map(r=>iso(r.ended)).filter(Boolean);
  return {start:iso(last?.started)||started(fm),end:latest([...ends,finished(fm)].filter(Boolean))};}
 return {start:'',end:''};
}
const DONE=/^(?:Completed|Complete|Finished|Watched|Done)$/iu,ACTIVE=/^(?:Watching|Rewatching|Reading|Rereading|Playing|Replaying|In Progress)$/iu;
const day=(d:string)=>moment(d,'YYYY-MM-DD');
/** "7 Jul 2026"; with `short`, the current year is dropped ("since 28 Sep"). */
export function chipDate(d:string,short=false,today=new Date()):string {if(d.length===7)return moment(d,'YYYY-MM').format('MMM YYYY');const m=day(d);return m.format(short&&m.year()===today.getFullYear()?'D MMM':'D MMM YYYY');}
/** One range, the shared year (and month) written once; a range always carries its year. */
export function chipRange(start:string,end:string):string {
 if(end.length===7)return `${chipDate(start)} – ${chipDate(end)}`;
 const a=day(start),b=day(end);if(start===end)return b.format('D MMM YYYY');
 if(a.year()!==b.year())return `${a.format('D MMM YYYY')} – ${b.format('D MMM YYYY')}`;
 return a.month()===b.month()?`${a.format('D')} – ${b.format('D MMM YYYY')}`:`${a.format('D MMM')} – ${b.format('D MMM YYYY')}`;
}
/** What follows the status in its chip, or null to leave the chip as it is. Started again after a finish: the chip says
 *  since when, and the earlier finish becomes the first line of the chip's menu. */
export function chipWhen(kind:string,status:string,dates:NoteDates,today=new Date()):ChipWhen|null {
 const {start,end}=dates;
 if(DONE.test(status)){if(!end)return null;return {text:kind!=='movie'&&start&&start<end?chipRange(start,end):chipDate(end)};}
 if(ACTIVE.test(status)&&start){const again=end&&end<start;return {text:`since ${chipDate(start,true,today)}`,...(again?{menu:`Last finished ${chipDate(end)}`}:{})};}
 return null;
}
