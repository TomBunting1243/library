import {resolveProperty} from './props';
import {statusMirrors} from './status-change-core';
import {canonicalGoogleBooksUrl,canonicalOpenLibraryKey} from './book-provider-identities';
import {oneIsbn} from '../vendor/add-media/bookIdentifiers.js';
import {bookPagePercent} from './book-progress-model';
import {historyPlacement} from './history-placement';
import {parseYaml,stringifyYaml} from 'obsidian';
import {platformName} from './game-links';
import {preserveMediaFrontmatter,splitMediaFrontmatter} from './media-frontmatter';
import {stringValue} from './lens';
import {GRADES} from './media-lens-schemas';
import {validateTvDate} from './tv-writer-core';
import type {IgdbGame} from './providers/types';
import {appendReview,reviewHeadings,reviewSection} from './review-order';
import {inspectMarkdown} from './markdown-regions';
import {canLogFirstBookFinish} from './book-signals-core';
import {calendarDate} from './watch-dates';
import {monthDate} from './display-format';
import {notASummary,quickNoteCallout,summaryCallout} from './note-callouts';
import {splitUnescapedPipes} from './table-cells';
export const MEDIA_ADD_ROOT='Projects/Library System/Media Pages';
export interface MediaPageData {highlights?:string;connections?:string;readwise?:string;supporting?:string;screenshots?:string;commercialPerformance?:string;quickNote?:string;banner?:string;manual?:boolean;steamAppId?:number;steamOwned?:boolean;nintendoOwned?:boolean;hltbMain?:number;series?:string;readwiseId?:string;ownedPlatforms?:string[];}
export interface BookSeed extends MediaPageData {id:string;source?:'googleBooks'|'openLibrary';googleBooksId?:string|null;firstPublished?:boolean;title:string;subtitle?:string;authors:string[];published?:string;publisher?:string;pages?:number;isbn10?:string;isbn13?:string;cover?:string;description?:string;url?:string;categories?:string[];openLibrary?:string;}
export interface FinishDraft {grade:string;date:string;platform?:string;note?:string;favorite?:boolean;}
export interface MediaDocument {path:string;content:string;before?:string;}
export const splitMedia=(text:string)=>{const match=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text);if(!match)throw Error('Preview properties unavailable');const fm:unknown=parseYaml(match[1]);if(!fm||typeof fm!=='object'||Array.isArray(fm))throw Error('Invalid preview properties');return {fm:fm as Record<string,unknown>,body:text.slice(match[0].length)};};
const text=(value:unknown)=>stringValue(value??'');
const stem=(value:string)=>value.replace(/[\\/:*?"<>|[\]#^\n\r]/gu,' ').replace(/\s+/gu,' ').trim().slice(0,170);
function compact(fm:Record<string,unknown>):Record<string,unknown>{return Object.fromEntries(Object.entries(fm).filter(([,v])=>v!==''&&v!==undefined&&v!==null&&(!Array.isArray(v)||v.length)));}
function note(path:string,fm:Record<string,unknown>,body:string):MediaDocument{return {path,content:'---\n'+stringifyYaml(compact({...fm,cssclasses:['folio-page'],jack_preview_of:'[['+path.slice(0,-3)+']]'}))+'---\n'+body.trim()+'\n'};}
const cell=(value:unknown)=>text(value).replace(/&/gu,'&amp;').replace(/</gu,'&lt;').replace(/>/gu,'&gt;').replace(/\r?\n/gu,'<br>').replace(/\|/gu,'&#124;');
const detailsTable=(rows:Array<[string,unknown]>)=>{const present=rows.filter(([,v])=>v!==undefined&&v!==null&&text(v).trim()!=='');return present.length?'| Property | Value |\n| --- | --- |\n'+present.map(([k,v])=>'| '+k+' | '+cell(v)+' |').join('\n'):'';};

export function mediaBlocks(kind:'book'|'game',_blocks:Array<{id:string;on:boolean}>,description='',history='',data:MediaPageData={},details='',credits=''):string{
 const section=(title:string,value:string)=>value.trim()?'## '+title+'\n\n'+value:'';
 // Leave space for personal sections in the order defined by review-order.ts. Only create them with writing.
 const opening=[quickNoteCallout(data.quickNote??''),notASummary(description)?'':summaryCallout(description)];
 const parts=kind==='book'?[...opening,section('Details',details),section('Highlights',data.highlights??''),section('Connections',data.connections??''),section('Readwise',data.readwise??''),section('Supporting material',data.supporting??'')]:[...opening,'## Playthroughs\n\n'+(history||START+'\n| # | Outcome | Started | Finished | Days | Hours | Grade |\n| --- | --- | --- | --- | --- | --- | --- |\n'+END),section('Details',details),section('Screenshots',data.screenshots??''),section('Commercial performance',data.commercialPerformance??''),section('Credits',credits),section('Connections',data.connections??''),section('Readwise',data.readwise??''),section('Supporting material',data.supporting??'')];
 return parts.filter(Boolean).join('\n\n');
}
const newline=(content:string)=>content.includes('\r\n')?'\r\n':'\n';
// Read alternate spellings without migrating unrelated YAML during a log.
function serialize(content:string,next:Record<string,unknown>,body:string):string {
 const {fm}=splitMedia(content);
 if(typeof next.Status==='string')Object.assign(next,statusMirrors(fm,next.Status));
 // Finish validation already established agreement. Keep populated legacy dates
 // in sync so reopening the saved reread cannot see conflicting finish dates.
 if(text(fm.Type).toLowerCase()==='book'&&next['Date Completed']!==fm['Date Completed']){
  for(const alias of ['Date-Completed','Finished','Date Finished','In Progress Ended']){
   const old=fm[alias];
   if(old!=null&&old!==''&&(!Array.isArray(old)||old.length))next[alias]=Array.isArray(old)?[next['Date Completed']]:next['Date Completed'];
  }
 }
 for(const [key,alias] of [['Rating','rating'],['Favorite','favorite']]){
  if(!Object.hasOwn(fm,alias)||!Object.hasOwn(next,key)||next[key]===fm[key])continue;
  if(Object.hasOwn(fm,key)&&fm[key]!==fm[alias])throw Error('Conflicting '+key+' properties need review.');
  next[alias]=next[key];
  if(!Object.hasOwn(fm,key))delete next[key];
 }
 return preserveMediaFrontmatter(content,next,body);
}
export interface BookProgressDraft {page:number;date:string;note?:string;started?:string;}
const bookStartKeys=['Date Started','Started','In Progress Started','StartedWatching'] as const;
function bookTotal(fm:Record<string,unknown>):number{const value=resolveProperty(fm,'Pages').value;const known=value!==undefined&&value!==null&&value!=='';const pages=known?Number(value):0;if(known&&(!Number.isSafeInteger(pages)||pages<=0))throw Error('Book page total needs review');return pages;}
/** Pure transform. Caller supplies an expected-content WriteQueue operation for stale protection and exact Undo. */
export function updateBookProgress(content:string,draft:BookProgressDraft,today:string):string{
 validateTvDate(today);validateTvDate(draft.date);if(draft.date>today)throw Error('Choose a date no later than today');
 const {fm,body}=splitMedia(content),type=text(fm.Type).toLowerCase();
 if(type.trim()!=='book')throw Error('Choose a book preview');
 assertBookWriterStatus(fm);
 const status=fm.Status??fm.status,held=heldBook(fm);
 if(held)assertHeldBookStart(content,today);
 if(type!=='book')throw Error('Choose a book preview');
 if(draft.started!==undefined&&draft.started!==''){try{if(typeof draft.started!=='string')throw Error('Invalid start');validateTvDate(draft.started);if(draft.started>today)throw Error('Future start');}catch{throw Error('Choose a date no later than today.');}}
 const pages=bookTotal(fm);if(!Number.isSafeInteger(draft.page)||draft.page<0||Number.isFinite(pages)&&pages>0&&draft.page>pages)throw Error('Choose a valid current page');
 const lastPage=pages>0&&draft.page===pages;
 const savedStart=fm['Date Started'];
 const exactStart=typeof savedStart==='string'&&calendarDate(savedStart)===savedStart?savedStart:'';
 // Untouched legacy pairs do not supply an active start when the canonical day is unusable.
 const opaqueLegacyStart=status==='Reading'&&draft.started===undefined&&(!exactStart||exactStart>today)
  &&bookStartKeys.some(key=>key!=='Date Started'&&Object.hasOwn(fm,key));
 if(lastPage&&!opaqueLegacyStart&&exactStart>today)throw rereadsError();
 if((fm.Status==='Completed'||fm.status==='Completed')&&Object.keys(fm).some(key=>isStartKey(key)&&filled(fm[key])))throw rereadsError();
 const prior=lastPage?checkedBookFinish(fm,today):'';
 if(held&&prior&&draft.started&&(calendarDate(prior)!==prior||draft.started<=prior))throw rereadsError();
 const placement=historyPlacement(body,'reading-log'),nl=newline(content),heads=reviewHeadings(body,false).filter(h=>h.title==='Reading log');if(heads.length>1)throw Error('Reading log needs review');
 const row='| '+draft.date+' | '+draft.page+' | '+cell(draft.note??'')+' |',header='| Date | Page | Note |'+nl+'| --- | --- | --- |';let nextBody=body;
 if(heads.length){const {after:at,end}=heads[0],stop=placement.end(heads[0].at,end),table=body.slice(at,stop).trim(),lines=table.split(/\r?\n/u);
 if(lines[0]!=='| Date | Page | Note |'||lines[1]!=='| --- | --- | --- |'||lines.slice(2).some(l=>!/^\| \d{4}-\d{2}-\d{2} \| \d+ \| [^|]* \|$/u.test(l)))throw Error('Reading log needs review');
 if(lines.at(-1)!==row){const lastLine=lines.at(-1)!,insert=at+body.slice(at,stop).lastIndexOf(lastLine)+lastLine.length;nextBody=body.slice(0,insert)+nl+row+body.slice(insert);}
 }else{const at=placement.fallback(reviewHeadings(body,false).find(h=>h.title==='Review')?.end??body.length);const before=body.slice(0,at),gap=!before||before.endsWith(nl+nl)?'':before.endsWith(nl)?nl:nl+nl;const log='## Reading log'+nl+nl+header+nl+row;nextBody=placement.replace(log)??before+gap+log+nl+nl+body.slice(at);}
 const next:Record<string,unknown>={...fm,'Current Page':draft.page,'Date Modified':today,Status:'Reading'};
 delete next['Queue Position'];delete next['Backlog Position'];
 if(pages>0){next.Progress=bookPagePercent(draft.page,pages);if(lastPage){next.Status='Completed';next['Date Completed']=prior||draft.date;}}else delete next.Progress;
 // An explicit change owns the start fields. Omitted starts retain their original spellings.
 if(draft.started!==undefined)next['Date Started']=draft.started===''?undefined:draft.started;
 if(draft.started!==undefined)for(const key of bookStartKeys.slice(1))delete next[key];
 let finalFm=next;
 // Submitting the last page explicitly finishes the read, even if no start was recorded.
 const finishingReading=lastPage&&(status==='Reading'||held);
 const activeStart=opaqueLegacyStart?undefined:next['Date Started'];
 if(finishingReading)checkActiveFinish({...next,'Date Started':activeStart},draft.date,today);
 if(finishingReading&&(prior||bookReadTable(body))){
  // Use the authored active value for the reread.
  const inputFm=Object.fromEntries(Object.entries({...finalFm,Status:'Reading',...(Object.hasOwn(finalFm,'status')?{status:'Reading'}:{}),'Date Started':activeStart,'Date Completed':prior||undefined}).filter(([,value])=>value!==undefined));
  const reread=rereadBook('---'+nl+stringifyYaml(inputFm).replace(/\r?\n/gu,nl)+'---'+nl+nextBody,{date:draft.date,grade:''},today),parsed=splitMedia(reread);
  finalFm=parsed.fm;nextBody=parsed.body;
 }else if(finishingReading){
  // A missing table and finish date do not rule out an earlier read.
  if(!canLogFirstBookFinish('Reading',fm))throw rereadsError();
  if(Object.hasOwn(fm,'TimesCompleted'))finalFm.TimesCompleted=1;
  if(fm.Rereads==='')finalFm.Rereads=[];
 }
 // A reread can change the active start. Restore the originals on omission.
 if(draft.started===undefined)for(const key of bookStartKeys){if(Object.hasOwn(fm,key))finalFm[key]=fm[key];else delete finalFm[key];}
 return serialize(content,finalFm,nextBody);
}
function finish(draft:FinishDraft,allowNoGrade=false){if(draft.note!==undefined&&typeof draft.note!=='string'||draft.favorite!==undefined&&typeof draft.favorite!=='boolean')throw Error('Book finish details need review');if(!(allowNoGrade&&draft.grade==='')&&!GRADES.includes(draft.grade))throw Error('Choose a grade');validateTvDate(draft.date);}
export function completeBook(content:string,draft:FinishDraft,today:string,options:{clearPreviewGrade?:boolean}={}):string{
 finish(draft,true);validateTvDate(today);if(draft.date>today)throw Error('Choose a date no later than today');
 const {fm,body}=splitMedia(content);if(text(fm.Type).toLowerCase()!=='book')throw Error('Choose a book preview');
 checkedBookFinish(fm,today);
 checkActiveFinish(fm,draft.date,today);
 const keepGrade=!draft.grade&&!options.clearPreviewGrade;
 const next:Record<string,unknown>={...fm,Status:'Completed',...(keepGrade?{}:{Rating:draft.grade||undefined}),'Date Completed':draft.date,'Date Modified':today,Progress:100,...(draft.favorite===undefined?{}:{Favorite:draft.favorite})};
 // A declared zero must advance with the first finish. Leave books without a counter alone.
 if(canLogFirstBookFinish(text(fm.Status??fm.status),fm)){
  if(Object.hasOwn(fm,'TimesCompleted'))next.TimesCompleted=1;
  if(fm.Rereads==='')next.Rereads=[];
 }
 delete next['Queue Position'];const pages=bookTotal(fm);if(pages>0)next['Current Page']=pages;
 return serialize(content,next,appendReview(body,draft.note??''));
}
export interface BookReadRow {date:string;raw:string;}
export interface BookReadTable {rows:BookReadRow[];body:string;header:string;}
const rereadsError=()=>Error('Rereads table needs review');
/** Parse only the managed table; retain every existing row's bytes, including escaped cells. */
function parseBookReads(body:string) {
 const sections=reviewHeadings(body,false,3);
 // Review boundaries recognize legacy names without regard to case. Only the
 // canonical form below is writable. Never treat another spelling as absence.
 const heads=sections.filter(h=>/^rereads$/iu.test(h.title)||h.level===3&&/^ {0,3}###[ \t]+rereads(?:[ \t]+#+)?[ \t]*\r?$/imu.test(body.slice(h.at,h.after)));
 // A renamed parent can leave an otherwise intact table behind. Do not seed
 // a second history or select one of two plausible tables. Ignore literals.
 let headers=0;
 inspectMarkdown(body,(line,_at,hidden)=>{
  if(!hidden&&/^ {0,3}\|[ \t]*Date[ \t]*\|[ \t]*(?:Grade|Rating)[ \t]*\|[ \t]*Notes[ \t]*\|[ \t]*$/iu.test(line))headers++;
 });
 if(headers>1||headers===1&&!heads.length)throw rereadsError();
 if(!heads.length)return null;
 if(heads.length!==1)throw rereadsError();
 const {at:index,level}=heads[0];
 if(level===3){
  const parents=sections.filter(h=>h.level<=2&&h.at<index),owner=reviewSection(body);
  if(!owner||parents.at(-1)?.at!==owner.at)throw rereadsError();
 }
 const block=/^#{2,3} Rereads[ \t]*\r?\n(?:[ \t]*\r?\n)?((?:\|[^\n]*\|[ \t]*(?:\r?\n|$))+)/u.exec(body.slice(index));
 if(!block||/^[^\S\r\n]*[^\s]/u.test(body.slice(index+block[0].length)))throw rereadsError();
 const lines=block[1].replace(/\r?\n$/u,'').split(/\r?\n/u);
 if(!['| Date | Rating | Notes |','| Date | Grade | Notes |'].includes(lines[0])||!/^\|[ \t]*-{3,}[ \t]*\|[ \t]*-{3,}[ \t]*\|[ \t]*-{3,}[ \t]*\|$/u.test(lines[1]??'')||lines.length<3)throw rereadsError();
 const rows=lines.slice(2).map(raw=>{
  const cells=splitUnescapedPipes(raw.trim().slice(1,-1)).map(v=>v.trim());
  if(cells.length!==3||cells[0]!=='—'&&!(calendarDate(cells[0])??monthDate(cells[0]))||cells[1]!=='-'&&!GRADES.includes(cells[1]))throw rereadsError();
  return {date:cells[0],raw};
 });
 const rowStart=index+block[0].indexOf(lines[2]),rowEnd=index+block[0].replace(/\r?\n$/u,'').length;
 return {rows,header:lines[0],body:body.slice(0,index)+body.slice(index+block[0].length),rowStart,rowEnd};
}
// Check all source pairs before canonicalization can discard an alias or a second value.
function checkedBookFinish(fm:Record<string,unknown>,today:string):string {
 let prior='';
 for(const key of ['Date Completed','Date-Completed','Finished','Date Finished','In Progress Ended']){
  const raw=fm[key];
  if(raw==null||raw===''||Array.isArray(raw)&&!raw.length)continue;
  if(Array.isArray(raw)&&raw.length!==1)throw rereadsError();
  const value:unknown=Array.isArray(raw)?raw[0]:raw;
  const date=calendarDate(value)??monthDate(value);
  // The shared registry consumes In Progress Ended, but it cannot establish a Book finish.
  if(!date||date>today||prior&&prior!==date)throw rereadsError();
  if(key==='In Progress Ended'&&!prior)throw rereadsError();
  prior=date;
 }
 return prior;
}
// Rebuilding the mirrors is safe only when no prior reads would disappear.
// Count undated rows too, and retain repeated dates as distinct events.
function checkedBookReads(body:string,fm:Record<string,unknown>,today:string){
 const table=parseBookReads(body),recorded=fm.Rereads,rawCount=fm.TimesCompleted,primary=checkedBookFinish(fm,today);
 const dates=table?.rows.map(row=>row.date).filter(date=>date!=='—').sort()??[];
 if(dates.some(date=>date>today))throw rereadsError();
 if(recorded!=null&&recorded!==''){
  if(!Array.isArray(recorded)||recorded.some(date=>typeof date!=='string'))throw rereadsError();
  if(recorded.length&&JSON.stringify(Array.from<unknown>(recorded).sort())!==JSON.stringify(dates))throw rereadsError();
 }
 if(rawCount!=null&&rawCount!==''&&!(Array.isArray(rawCount)&&!rawCount.length)){
  const count=typeof rawCount==='string'&&/^\d+$/u.test(rawCount)?Number(rawCount):rawCount;
  if(typeof count!=='number'||!Number.isSafeInteger(count)||count<0)throw rereadsError();
  if(table?count!==table.rows.length:count>1||count===0&&!!primary)throw rereadsError();
 }
 if(table&&primary&&primary!==dates.at(-1))throw rereadsError();
 return {table,primary};
}
// Catch up owns missing title facts. It cannot rewrite a read or its table.
export function assertBookCatchupDate(before:string,after:string,today:string):void {
 const previous=splitMediaFrontmatter(before),next=splitMediaFrontmatter(after);
 const prior=checkedBookReads(previous.body,previous.fm,today);
 const {primary}=checkedBookReads(next.body,next.fm,today);
 if(prior.table&&!primary)throw rereadsError();
 if(!Object.hasOwn(next.fm,'Date Completed')&&primary)throw rereadsError();
 const start=checkedBookStart(next.fm);
 if(start&&primary&&primary<start.slice(0,primary.length))throw rereadsError();
}
export function bookReadTable(body:string):BookReadTable|null {
 const parsed=parseBookReads(body);
 return parsed&&{rows:parsed.rows,header:parsed.header,body:parsed.body};
}
/** New rows precede existing rows on a tied date; existing rows keep their own order. */
function sortBookReads(rows:BookReadRow[]):BookReadRow[]{return rows.sort((a,b)=>(b.date==='—'?'':b.date).localeCompare(a.date==='—'?'':a.date));}
function withBookReads(body:string,rows:BookReadRow[],nl:string,table:ReturnType<typeof parseBookReads>,review:string):string {
 const text=rows.map(r=>r.raw).join(nl);
 // Change only the rows, then use the same protected Review boundary as a first finish.
 if(table)return appendReview(body.slice(0,table.rowStart)+text+body.slice(table.rowEnd),review);
 const reviewed=appendReview(body,review),owner=reviewSection(reviewed),end=owner?.end??reviewed.length;
 const before=reviewed.slice(0,end),gap=!before||before.endsWith(nl+nl)?'':before.endsWith(nl)?nl:nl+nl;
 return before+gap+(owner?'###':'##')+' Rereads'+nl+'| Date | Grade | Notes |'+nl+'| --- | --- | --- |'+nl+text+nl+nl+reviewed.slice(end);
}
function bookReadFields(fm:Record<string,unknown>,rows:BookReadRow[],draft:FinishDraft,today:string):Record<string,unknown>{
 const dates=rows.map(r=>r.date).filter(d=>d!=='—');
 const next:Record<string,unknown>={...fm,Status:'Completed','Date Completed':dates[0],Rereads:dates,TimesCompleted:rows.length,'Date Modified':today,Progress:100,...(draft.grade?{Rating:draft.grade}:{}),...(draft.favorite===undefined?{}:{Favorite:draft.favorite})};
 delete next['Queue Position'];
 const pages=bookTotal(fm);if(pages)next['Current Page']=pages;
 return next;
}
function priorBookRows(table:ReturnType<typeof parseBookReads>,primary:string,fm:Record<string,unknown>):BookReadRow[]{
 if(table)return table.rows;
 const first=primary||'—',stored=Object.hasOwn(fm,'Rating')?fm.Rating:fm.rating;
 const rating=typeof stored==='string'&&GRADES.includes(stored)?stored:'-';
 return [{date:first,raw:'| '+cell(first)+' | '+cell(rating)+' | First read |'}];
}

function verifyBookRows(body:string,rows:BookReadRow[]){
 const result=parseBookReads(body);
 if(!result||result.rows.length!==rows.length||result.rows.some((row,i)=>row.raw!==rows[i].raw))throw rereadsError();
}

const filled=(value:unknown)=>value!=null&&value!=='';
const isStartKey=(key:string)=>/^(?:datestarted|started|inprogressstarted|startedwatching)$/iu.test(key.replace(/[\s_-]/gu,''));
function checkedBookStart(fm:Record<string,unknown>):string {
 // Only the exact canonical property drives Book duration. Never promote an
 // ambiguous legacy spelling to the active start on the following read.
 for(const key of Object.keys(fm)){
  if(key!=='Date Started'&&filled(fm[key])&&isStartKey(key))throw rereadsError();
 }
 const start=fm['Date Started'];
 if(!filled(start))return '';
 if(typeof start!=='string'||calendarDate(start)!==start||start.startsWith('0000-'))throw rereadsError();
 return start;
}
function checkFinishSpellings(fm:Record<string,unknown>,primary:string){
 // checkedBookFinish agrees on the date. Do not infer a precise day from
 // a timestamp or from a shadowed alias when attaching an authored start.
 const finishKeys=['Date Completed','Date-Completed','Finished','Date Finished','In Progress Ended'];
 for(const key of Object.keys(fm)){
  if(!finishKeys.includes(key)){
   if(filled(fm[key])&&/^(?:datecompleted|finished|datefinished|inprogressended)$/iu.test(key.replace(/[\s_-]/gu,'')))throw rereadsError();
   continue;
  }
  const raw=fm[key],day:unknown=Array.isArray(raw)?raw[0]:raw;
  if((primary&&key==='Date Completed'||filled(day))&&day!==primary)throw rereadsError();
 }
}

const heldBookStatuses=['Queue','Backlog','Wishlist','Index'];
export const isHeldBookStatus=(status:string):boolean=>heldBookStatuses.includes(status);
const bookWriterStatuses=['Reading','Completed',...heldBookStatuses];
/** The header can display a canonical status from decorated data. Refuse the write
 * when the raw properties cannot safely select the same read. */
export function assertBookWriterStatus(fm:Record<string,unknown>):void {
 const {Status,status}=fm;
 const known=[Status,status].filter(raw=>bookWriterStatuses.includes(text(raw).replace(/[*"]/gu,'').split('·')[0].trim()));
 if(!known.length)return;
 // The held checks already interpret outer whitespace, and validate the start
 // against the existing finish. Reading and Completed require an exact value.
 if(known.some(raw=>typeof raw!=='string'||!bookWriterStatuses.includes(raw)&&!heldBookStatuses.includes(raw.trim()))
    ||Status!=null&&status!=null&&Status!==status)throw rereadsError();
}

// Add and Home can resume a held read. Starting another read from Completed
// needs the note action that archives its start before resetting the counters.
export function assertBookMove(before:string,destination:string,today:string):void {
 const {fm}=splitMediaFrontmatter(before);
 assertBookWriterStatus(fm);
 if(destination!=='Reading')return;
 if((fm.Status??fm.status)==='Completed')throw Error('Open this Book and choose Reading on the note to start another read.');
 assertHeldBookStart(before,today);
}

// A held Book can be a paused read. Its start must be clearly later
// than any previous completion before we can carry it to another status.
function heldBook(fm:Record<string,unknown>){
 return [fm.Status,fm.status].some(status=>heldBookStatuses.includes(text(status).trim()));
}
function checkedHeldBook(fm:Record<string,unknown>):boolean {
 const types=['Type','type'].filter(key=>Object.hasOwn(fm,key)).map(key=>fm[key]);
 const isBook=(type:unknown)=>text(type).trim().toLowerCase()==='book';
 if(!types.some(isBook))return false;
 assertBookWriterStatus(fm);
 if(!heldBook(fm))return false;
 if(types.some(type=>typeof type!=='string'||!isBook(type)))throw rereadsError();
 return true;
}
export function assertHeldBookStart(content:string,today:string):void {
 const {fm,body}=splitMediaFrontmatter(content);
 if(!checkedHeldBook(fm))return;
 validateTvDate(today);
 const start=checkedBookStart(fm);
 if(!start)return;
 if(start>today)throw rereadsError();
 const {table,primary}=checkedBookReads(body,fm,today);
 checkFinishSpellings(fm,primary);
 if(!primary&&!table&&canLogFirstBookFinish('Queue',fm))return;
 if(calendarDate(primary)!==primary||start<=primary||table?.rows.some(row=>row.date==='—'))throw rereadsError();
}

/** Restoring Completed must preserve the finish that belongs to the held start. */
export function assertHeldBookRestoration(content:string,today:string):void {
 const {fm,body}=splitMediaFrontmatter(content);
 if(!checkedHeldBook(fm))return;
 validateTvDate(today);
 const start=checkedBookStart(fm);
 if(!start)return;
 if(start>today)throw rereadsError();

 const {primary}=checkedBookReads(body,fm,today);
 checkFinishSpellings(fm,primary);
 if(calendarDate(primary)!==primary)throw rereadsError();
 if(start>primary)throw Error('Library: resume Reading before logging this reread');
}

// The active start stays on the title. It can only describe the new
// latest row, which wins ties under sortBookReads.
function checkActiveFinish(fm:Record<string,unknown>,date:string,today:string,other:BookReadRow[]=[]){
 const start=fm['Date Started'];
 if(typeof start!=='string'||calendarDate(start)!==start)return;
 if(start>today||date<start||other.some(row=>row.date!=='—'&&row.date>date))throw rereadsError();
}

const bookStartClaim=/\bdate[\s_-]+started\b|\bstarted\b\s*[:=]|\bstarted\s+(?:on\s+)?(?:\d|yyyy\b|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d|\S*[-/.]\d|(?:not-a|bad|invalid)-date\b)|(?:^|[·;])\s*started\s*(?:$|[·;])/iu;

/** Archive the start before a direct reread or a change back to Reading.
 * The caller owns the new active start and commits both edits atomically. */
export function archiveCompletedBookStart(content:string,today:string):string {
 validateTvDate(today);
 const {fm,body}=splitMediaFrontmatter(content);
 const types=['Type','type'].filter(k=>Object.hasOwn(fm,k)),statuses=['Status','status'].filter(k=>Object.hasOwn(fm,k));
 if(!types.length||types.some(k=>typeof fm[k]!=='string'||fm[k].toLowerCase()!=='book')||
    !statuses.length||statuses.some(k=>fm[k]!=='Completed'))throw rereadsError();
 const start=checkedBookStart(fm);
 if(!start)return content;
 const {table,primary}=checkedBookReads(body,fm,today);
 if(calendarDate(primary)!==primary||start>primary)throw rereadsError();
 checkFinishSpellings(fm,primary);
 const prior=priorBookRows(table,primary,fm),nl=newline(content);
 // Refuse rather than normalizing existing row separators.
 if(table&&body.slice(table.rowStart,table.rowEnd)!==prior.map(row=>row.raw).join(nl))throw rereadsError();
 const matches=prior.filter(row=>row.date===primary);
 if(matches.length!==1)throw rereadsError();
 const row=matches[0],parts=splitUnescapedPipes(row.raw);
 if(parts.length!==5||parts[0]!==''||parts[4].trim())throw rereadsError();
 const notes=parts[3],marker='Started '+start;
 const end=notes.trimEnd(),value=end.trimStart();
 const archived=value===marker||value.endsWith(' · '+marker);
 const prose=archived?value.slice(0,-marker.length):value;
 // “Started slowly” is prose. A second explicit label or a date-like
 // value, even an invalid date, cannot safely be reconciled here.
 if(bookStartClaim.test(prose))throw rereadsError();
 if(!archived){
  // Keep the original cell padding and every escaped pipe. For an empty
  // padded cell put the value between its left and right padding.
  const at=end.length||Math.ceil(notes.length/2);
  parts[3]=notes.slice(0,at)+(value?' · ':'')+marker+notes.slice(at);
  row.raw=parts.join('|');
 }
 const changed=withBookReads(body,prior,nl,table,'');
 verifyBookRows(changed,prior);
 const result=preserveMediaFrontmatter(content,fm,changed);
 const prefix=content.slice(0,content.length-body.length);
 if(result!==prefix+changed||splitMediaFrontmatter(result).body!==changed)throw rereadsError();
 return result;
}
/** Each reread preserves the first read, even when its date was never recorded. */
export function rereadBook(content:string,draft:FinishDraft,today:string):string {
 finish(draft,true);validateTvDate(today);if(draft.date>today)throw Error('Choose a date no later than today');
 const {fm,body}=splitMedia(content);if(text(fm.Type).toLowerCase()!=='book')throw Error('Choose a book preview');
 assertBookWriterStatus(fm);
 const completed=fm.Status==='Completed'||fm.status==='Completed';
 if(heldBook(fm))assertHeldBookStart(content,today);
 const archived=completed?archiveCompletedBookStart(content,today):content;
 const previous=archived===content?body:splitMedia(archived).body;
 const {table,primary}=checkedBookReads(previous,fm,today);
 const prior=priorBookRows(table,primary,fm);
 if(!completed)checkActiveFinish(fm,draft.date,today,prior);
 const rows=sortBookReads([{date:draft.date,raw:'| '+cell(draft.date)+' | '+cell(draft.grade||'-')+' |  |'},...prior]);
 const nl=newline(content),date=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(draft.date+'T12:00:00Z'));
 const review=draft.note?.trim()?'Reread '+date+': '+draft.note.trim():'';
 const next=bookReadFields(fm,rows,draft,today);
 // Only a new read logged directly from Completed has no current start.
 if(completed)next['Date Started']=undefined;
 const changed=withBookReads(previous,rows,nl,table,review);
 if(completed&&fm['Date Started'])verifyBookRows(changed,rows);
 return serialize(content,next,changed);
}
/** Edit the latest read only, retaining all other raw table rows. Without history this is the original finish writer. */
export function editBookFinish(content:string,draft:FinishDraft,today:string):string {
 finish(draft,true);validateTvDate(today);if(draft.date>today)throw Error('Choose a date no later than today');
 const {fm,body}=splitMedia(content);if(text(fm.Type).toLowerCase()!=='book')throw Error('Choose a book preview');
 const {table}=checkedBookReads(body,fm,today);
 const ordered=sortBookReads([...(table?.rows??[])]);
 checkActiveFinish(fm,draft.date,today,ordered.slice(1));
 if(!table)return completeBook(content,draft,today);
 const latest=ordered[0],parts=splitUnescapedPipes(latest.raw);
 // A backdated direct reread can leave the latest read's start only in its Notes.
 let archived='';
 for(const segment of parts[3].split('·')){
  const notes=segment.trim(),marker=/^Started (\d{4}-\d{2}-\d{2})$/u.exec(notes);
  if(marker){
   if(archived||calendarDate(marker[1])!==marker[1])throw rereadsError();
   archived=marker[1];
  }else if(bookStartClaim.test(notes))throw rereadsError();
 }
 const active=fm['Date Started'];
 if(archived&&(draft.date<archived||typeof active==='string'&&calendarDate(active)===active&&active!==archived))throw rereadsError();
 parts[1]=parts[1].replace(latest.date,draft.date);
 if(draft.grade)parts[2]=parts[2].replace(parts[2].trim(),draft.grade);
 const rows=sortBookReads([{date:draft.date,raw:parts.join('|')},...ordered.slice(1)]),nl=newline(content);
 const next=bookReadFields(fm,rows,draft,today);
 return serialize(content,next,withBookReads(body,rows,nl,table,draft.note??''));
}
/** `qualify`: add the author to the file name (only when the plain name is taken by a different book, as the library always has). */
export function renderBook(seed:BookSeed,status:string,draft:FinishDraft,today:string,blocks:Array<{id:string;on:boolean}>,qualify=false):MediaDocument{
 const idKey=canonicalOpenLibraryKey(seed.id);
 const openLibrary=seed.openLibrary===undefined?idKey:canonicalOpenLibraryKey(seed.openLibrary);
 if((seed.openLibrary!==undefined&&!openLibrary)||(idKey&&idKey!==openLibrary)
    ||(!openLibrary&&/^\/(?:books|works)\//iu.test(seed.id)))throw Error('Book identity unavailable');
 const google=seed.source==='googleBooks';
 if(google&&(!canonicalGoogleBooksUrl(seed.googleBooksId)||seed.id!==seed.googleBooksId||openLibrary||seed.firstPublished
    ||seed.url!==canonicalGoogleBooksUrl(seed.googleBooksId)))throw Error('Book source needs review');
 if(openLibrary||google){
  if(openLibrary&&seed.url&&canonicalOpenLibraryKey(seed.url)!==openLibrary)throw Error('Book source needs review');
  const identifiers=[{type:'ISBN_10',identifier:seed.isbn10},{type:'ISBN_13',identifier:seed.isbn13}].filter(id=>id.identifier);
  if(identifiers.length&&!oneIsbn(identifiers))throw Error('Book ISBN needs review');
 }
 if(google)seed={...seed,cover:undefined,description:undefined,banner:undefined};
 const url=openLibrary?'https://openlibrary.org'+openLibrary:seed.url;
 const firstPublished=openLibrary?openLibrary.startsWith('/works/'):seed.firstPublished;
 validateTvDate(today);if(!bookWriterStatuses.includes(status))throw Error('Unknown book status');if(!seed.title.trim()||!stem(seed.title)||!seed.id&&!seed.manual)throw Error('Book identity unavailable');const path=MEDIA_ADD_ROOT+'/Books/'+stem(seed.title+(seed.subtitle?.trim()?' — '+seed.subtitle.trim():''))+(qualify&&seed.authors[0]?' — '+stem(seed.authors[0]):'')+'.md',published=seed.published??'',fm={Type:'book',Title:seed.title,'Book Schema Version':1,Subtitle:seed.subtitle,Author:seed.authors,Status:status,Publisher:seed.publisher,Pages:seed.pages,'Google Books ID':seed.googleBooksId,'Google Books URL':google?url:undefined,'Open Library Key':openLibrary,'ISBN 10':seed.isbn10,'ISBN 13':seed.isbn13,'Publish Year':published.slice(0,4),'Release Date':published,release_date_precision:/^\d{4}-\d{2}-\d{2}$/u.test(published)?'day':/^\d{4}-\d{2}$/u.test(published)?'month':/^\d{4}$/u.test(published)?'year':undefined,release_date_type:firstPublished?(published?'First published':undefined):'Publication date (edition)',release_date_source:url,display_cover:seed.cover,display_banner:seed.banner,Series:seed.series,'Readwise Book ID':seed.readwiseId,URL:url,Genres:seed.categories,'Date Added':today,'Date Modified':today};
 const doc=note(path,fm,mediaBlocks('book',blocks,seed.description??'','',seed,detailsTable([['Author',seed.authors.join(', ')],['Publisher',seed.publisher],[firstPublished?'First published':'Publication date',seed.published],['Pages',seed.pages],['ISBN 13',seed.isbn13],['ISBN 10',seed.isbn10]])));return status==='Completed'?{...doc,content:completeBook(doc.content,draft,today)}:doc;
}
const START='<!-- folio-game-history: begin -->',END='<!-- folio-game-history: end -->';
export function startOrFinishGame(content:string,status:string,draft:FinishDraft,today:string):string{
 validateTvDate(today);if(!['In Progress','Completed'].includes(status)){if(!['Index','Queue','Backlog','Wishlist'].includes(status))throw Error('Unknown game status');const {fm,body}=splitMedia(content);if((fm.Status??fm.status)==='In Progress')throw Error('Finish or abandon the active playthrough first');if(text(fm.Type).toLowerCase()!=='game')throw Error('Choose a game preview');const next:Record<string,unknown>={...fm,Status:status,'Date Modified':today};delete next['Queue Position'];return serialize(content,next,body);}validateTvDate(draft.date);if(status==='Completed')finish(draft);const parsed=splitMedia(content),fm=parsed.fm,oldBody=parsed.body;if(text(fm.Type).toLowerCase()!=='game')throw Error('Choose a game preview');
 const first=oldBody.indexOf(START),last=oldBody.indexOf(END);if((first<0)!==(last<0)||last<first||oldBody.indexOf(START,first+START.length)>=0&&first>=0||last>=0&&oldBody.indexOf(END,last+END.length)>=0)throw Error('Playthrough history needs review');let body=oldBody;
 const managed=first>=0?oldBody.slice(first+START.length,last).trim().split(/\r?\n/u):[],header=managed[0]??'',dp11=header==='| # | Outcome | Started | Finished | Days | Hours | Grade |';
 if(first>=0&&managed.length<2)throw Error('Playthrough history needs review');
 if(managed.length&&(header!=='| Playthrough | Outcome | Started | Finished / abandoned | Grade | Hours | Elapsed days | Source |'&&!dp11||managed[1]!==('|'+ ' --- |'.repeat(dp11?7:8))||managed.slice(2).some(l=>!l.startsWith('|')||!l.endsWith('|'))))throw Error('Playthrough history needs review');
 const rows=managed.slice(2).map(line=>splitUnescapedPipes(line.replace(/^\||\|$/gu,'')).map(s=>s.trim())).map(r=>{if(r.length!==(dp11?7:8))throw Error('Playthrough history needs review');return dp11?[r[0],r[1],r[2],r[3],r[6],r[5],r[4],'']:r;});if(rows.some(r=>!/^\d+$/u.test(r[0])||!['In Progress','Completed','Abandoned'].includes(r[1])))throw Error('Playthrough history needs review');
 if(new Set(rows.map(r=>r[0])).size!==rows.length)throw Error('Playthrough history needs review');for(const r of rows){for(const date of [r[2],r[3]])if(!['Unknown','—'].includes(date)){try{validateTvDate(date);}catch{throw Error('Playthrough history needs review');}}if(!['Unknown','—'].includes(r[4])&&!GRADES.includes(r[4])||[r[5],r[6]].some(v=>!['Unknown','—'].includes(v)&&(!/^\d+(?:\.\d+)?$/u.test(v))))throw Error('Playthrough history needs review');}
 const active=rows.filter(r=>r[1]==='In Progress');if(active.length>1)throw Error('More than one active playthrough');if(status==='In Progress'&&(active.length||(fm.Status??fm.status)==='In Progress'))throw Error('A playthrough is already active');
 const legacy=[...body.matchAll(/^> \[![^\]]+\] Playthrough (\d+)/gmu)].map(m=>Number(m[1])),number=Math.max(Number(fm['In Progress Count'])||0,...rows.map(r=>Number(r[0])),...legacy,0)+1;
 if(status==='Completed'&&active.length){const row=active[0];if(!['Unknown','—'].includes(row[2])&&draft.date<row[2])throw Error('Finished date precedes start');row[1]='Completed';row[3]=draft.date;row[4]=draft.grade;row[6]=['Unknown','—'].includes(row[2])?'Unknown':String(Math.round((Date.parse(draft.date)-Date.parse(row[2]))/86400000));}
 else if(status==='Completed'&&(fm.Status??fm.status)==='In Progress'){const started=text(resolveProperty(fm,'Date Started').value).slice(0,10)||'Unknown';if(started!=='Unknown'&&draft.date<started)throw Error('Finished date precedes start');rows.push([String(Math.max(Number(fm['In Progress Count'])||0,...legacy,1)),'Completed',started,draft.date,draft.grade,'Unknown',started==='Unknown'?'Unknown':String(Math.round((Date.parse(draft.date)-Date.parse(started))/86400000)),'Active properties']);}
 else rows.push([String(number),status,status==='In Progress'?draft.date:'Unknown',status==='Completed'?draft.date:'Unknown',status==='Completed'?draft.grade:'Unknown','Unknown','Unknown','Preview']);
 const provenance=fm['Playthrough Provenance'];if(provenance!==undefined&&(!provenance||typeof provenance!=='object'||Array.isArray(provenance)))throw Error('Playthrough provenance needs review');fm['Playthrough Provenance']={...(provenance??{}),...Object.fromEntries(rows.filter(r=>r[7]).map(r=>[r[0],r[7]]))};
 const nl=newline(content),table=START+nl+'| # | Outcome | Started | Finished | Days | Hours | Grade |'+nl+'| --- | --- | --- | --- | --- | --- | --- |'+nl+rows.map(r=>'| '+[r[0],r[1],r[2],r[3],r[6],r[5],r[4]].map(v=>v==='Unknown'?'—':v).join(' | ')+' |').join(nl)+nl+END;
 if(first>=0)body=body.slice(0,first)+table+body.slice(last+END.length);else {const heading=/^## Playthroughs[^\n]*\n/mu.exec(body);if(heading){const at=heading.index+heading[0].length;body=body.slice(0,at)+nl+table+nl+body.slice(at);}else body+=nl+nl+'## Playthroughs'+nl+nl+table+nl;}
 const next:Record<string,unknown>={...fm,Status:status,'Date Modified':today,'In Progress Count':Math.max(...rows.map(r=>Number(r[0])),...legacy,Number(fm['In Progress Count'])||0)};delete next['Queue Position'];if(draft.platform&&platformName(draft.platform)!==platformName(fm['Primary Platform']))next['Primary Platform']=draft.platform;
 if(status==='In Progress'){next['Date Started']=draft.date;delete next['In Progress Ended'];next['Completion Percentage']=0;}else{next['Date Completed']=draft.date;next.Rating=draft.grade;next['Completion Percentage']=100;}
 return serialize(content,next,body);
}
export function renderGame(game:IgdbGame & MediaPageData,status:string,draft:FinishDraft,today:string,blocks:Array<{id:string;on:boolean}>):MediaDocument{
 validateTvDate(today);if((!Number.isSafeInteger(game.id)||game.id<=0)&&!game.manual||!game.name||!stem(game.name))throw Error('Game identity unavailable');const platforms=(game.platforms??[]).map(p=>p.name);if(draft.platform&&!platforms.includes(draft.platform)||['In Progress','Completed'].includes(status)&&!draft.platform)throw Error('Choose a listed platform');const companies=(f:'developer'|'publisher')=>[...new Set((game.involved_companies??[]).filter(c=>c[f]&&c.company?.name).map(c=>c.company.name.replace(/\s+/gu,' ').trim()))].filter(Boolean),developers=companies('developer'),publishers=companies('publisher');const year=game.first_release_date?new Date(game.first_release_date*1000).getUTCFullYear():null,path=MEDIA_ADD_ROOT+'/Games/'+stem(game.name)+(year?' ('+year+')':'')+'.md';
 const fm={Type:'game',Title:game.name,'Game Schema Version':1,Status:status==='In Progress'||status==='Completed'?'Index':status,'IGDB ID':game.manual?undefined:game.id,'Release Date':game.first_release_date?new Date(game.first_release_date*1000).toISOString().slice(0,10):undefined,'Release Year':year?String(year):undefined,Developer:developers,Publisher:publishers,Platforms:[...new Set(platforms)],'Primary Platform':draft.platform||undefined,Genres:(game.genres??[]).map(g=>g.name),display_cover:game.cover?.image_id?'https://images.igdb.com/igdb/image/upload/t_cover_big/'+game.cover.image_id+'.jpg':undefined,display_banner:game.banner,'Steam App IDs':game.steamAppId?[String(game.steamAppId)]:undefined,'Owned Platforms':game.ownedPlatforms,'HLTB Main':game.hltbMain,'Date Added':today,'Date Modified':today};const doc=note(path,fm,mediaBlocks('game',blocks,game.summary??'', '',game,detailsTable([['Release date',fm['Release Date']],['Platforms',platforms.join(', ')],['Genres',(game.genres??[]).map(g=>g.name).join(', ')]]),detailsTable([['Developer',developers.join(', ')],['Publisher',publishers.join(', ')]])));return {...doc,content:startOrFinishGame(doc.content,status,draft,today)};
}
