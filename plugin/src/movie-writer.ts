import {statusMirrors} from './status-change-core';
import type {Vault} from 'obsidian';
import {moviePersonLink} from './person-paths';
import {historyPlacement} from './history-placement';
import {parseYaml,stringifyYaml} from 'obsidian';
import {preserveMediaFrontmatter} from './media-frontmatter';
import {canonicalNotePath} from './command-context';
import {propertyRegistry} from './property-registry';
import {DISPLAY_KEYS} from './display-keys';
import {GRADES, validGrade} from './media-lens-schemas';
import {tvToday} from './tv-writer-core';
import type {TmdbDetails} from './providers/types';
import {appendReview,movieLogReceipt as receiptPattern} from './review-order';
import {notASummary,quickNoteCallout,summaryCallout} from './note-callouts';

export const MOVIE_PREVIEW_ROOT='Projects/Library System/Media Pages/Movies';
export interface MovieLogResult {date:string;rating:string;viewingMode:''|'Service or format'|'Plex'|'Streaming'|'Theater';theater:string[];reviewText:string;viewingNotes:string;favorite:boolean;}
export interface MovieBoxOfficeRow {date:string;domestic?:number;worldwide?:number;}
export interface MovieMetadata extends Partial<TmdbDetails> {
 catalogYear?:string;
 usRelease?:{tmdbId:number;date:string;type:string;region:'US';source:string};
 title:string;notes?:string;review?:string;connections?:boolean|string;readwise?:string;supporting?:string;
 production_companies?:Array<{id?:number;name:string}>;budget?:number;revenue?:number;
 boxOffice?:{rows:MovieBoxOfficeRow[];dataPath?:string;source?:string};
 awards?:Array<{category:string;result:'Won'|'Nominated';year?:number}>;stills?:Array<{url:string;caption?:string}>;
}
export interface MovieAddDetails {distributor?:string;quickNote?:string;playlistLinks?:string[];}
export interface MovieDocument {path:string;content:string;before?:string;}
export interface MovieLogOptions {rewatch:boolean;today:string;operationId?:string;}
const present=(value:unknown)=>value!==undefined&&value!==null&&value!==''&&(!Array.isArray(value)||value.length>0);
const compact=(fm:Record<string,unknown>)=>Object.fromEntries(Object.entries(fm).filter(([,v])=>present(v)));
const scalar=(v:unknown):string=>{if(v===undefined||v===null)return '';if(typeof v==='string')return v;if(typeof v==='number'||typeof v==='boolean')return String(v);throw Error('Movie scalar property needs review');};
const cell=(v:unknown)=>scalar(v).replace(/&/gu,'&amp;').replace(/</gu,'&lt;').replace(/>/gu,'&gt;').replace(/\|/gu,'&#124;').replace(/\r?\n/gu,'<br>');
const stem=(value:string)=>value.replace(/[\\/:*?"<>|[\]#^\r\n]/gu,' ').replace(/\s+/gu,' ').trim().slice(0,170);
const nlOf=(text:string)=>text.includes('\r\n')?'\r\n':'\n';
const link=(value:string)=>{if(!/^https?:\/\/[^\s<>]+$/u.test(value))throw Error('Movie image URL needs review');return value.replace(/\)/gu,'%29').replace(/\(/gu,'%28');};
export function validateMovieDate(date:string,today?:string):void {
 const m=/^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);if(!m)throw Error('Choose a valid watched date');
 const [year,month,day]=m.slice(1).map(Number),d=new Date(Date.UTC(year,month-1,day));d.setUTCFullYear(year);
 if(year<1||d.getUTCFullYear()!==year||d.getUTCMonth()!==month-1||d.getUTCDate()!==day)throw Error('Choose a valid watched date');
 if(today){validateMovieDate(today);if(date>today)throw Error('Choose a date no later than today');}
}
export function validateMovieLog(result:MovieLogResult,today:string):void {
 if(!result||typeof result.date!=='string'||typeof result.rating!=='string'||typeof result.reviewText!=='string'||typeof result.viewingNotes!=='string'||typeof result.favorite!=='boolean')throw Error('Movie log result unavailable');
 validateMovieDate(result.date,today);if(result.rating!==''&&!GRADES.includes(result.rating))throw Error('Choose a valid grade or No grade');
 if(!['','Service or format','Plex','Streaming','Theater'].includes(result.viewingMode)||!Array.isArray(result.theater)||(!result.viewingMode&&result.theater.length>0)||result.theater.some(v=>typeof v!=='string'||!v.trim()))throw Error('Choose a viewing source');
 if(result.viewingMode&&result.viewingMode!=='Plex'&&!result.theater.length)throw Error('Choose a service or theater');
}
export function splitMovie(content:string):{fm:Record<string,unknown>;body:string;yaml:string;prefixLength:number} {
 const match=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);if(!match)throw Error('Movie frontmatter unavailable');
 let raw:unknown;try{raw=parseYaml(match[1]);}catch{throw Error('Movie frontmatter needs review');}if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Movie frontmatter needs review');
 return {fm:raw as Record<string,unknown>,body:content.slice(match[0].length),yaml:match[1],prefixLength:match[0].length};
}
function canonicalName(name:string):string{if(DISPLAY_KEYS.has(name))return name;return propertyRegistry.find(entry=>entry.key===name||(entry.aliases as readonly string[]).includes(name))?.key??name;}
function canonicalFm(fm:Record<string,unknown>):Record<string,unknown>{const out:Record<string,unknown>={};for(const [name,value]of Object.entries(fm)){const key=canonicalName(name);if(Object.hasOwn(out,key)&&JSON.stringify(out[key])!==JSON.stringify(value))throw Error('Conflicting movie properties need review');out[key]=value;}return out;}
/** Mutate only selected YAML pairs; all unknown properties, comments and body bytes survive. */
function patchMovie(content:string,patch:Record<string,unknown>,body:string):string {
 const parsed=splitMovie(content),next={...parsed.fm};
 for(const [key,value]of Object.entries(patch)){const names=Object.keys(next).filter(name=>canonicalName(name)===key);
  for(const name of names.length?names:[key]){if(value===undefined)delete next[name];else next[name]=value;}}
 return preserveMediaFrontmatter(content,next,body);
}
interface Heading {title:string;level:number;start:number;after:number;}
function headings(body:string):Heading[]{const result:Heading[]=[];let offset=0,fence:{character:string;length:number}|undefined;for(const line of body.match(/[^\n]*\n|[^\n]+$/gu)??[]){const bare=line.replace(/\r?\n$/u,''),m=/^ {0,3}(`{3,}|~{3,})/u.exec(bare);if(m){if(!fence)fence={character:m[1][0],length:m[1].length};else if(m[1][0]===fence.character&&m[1].length>=fence.length&&bare.slice(m[0].length).trim()==='')fence=undefined;}else if(!fence){const h=/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/u.exec(bare);if(h)result.push({level:h[1].length,title:(h[2]??'').replace(/(?:^|[ \t]+)#+[ \t]*$/u,'').trim(),start:offset,after:offset+line.length});}offset+=line.length;}return result;}
function section(body:string,title:string):{start:number;after:number;end:number}|undefined {
 const all=headings(body),found=all.filter(h=>h.level===2&&h.title===title);if(found.length>1)throw Error(title+' section needs review');if(!found.length)return;const h=found[0],next=all.find(n=>n.start>h.start&&n.level<=2);return {start:h.start,after:h.after,end:next?.start??body.length};
}
const tableHeader='| Date | Viewing | Grade | Watched on | Theater / service | Review | Viewing notes | Favorite |';
const tableRule='| --- | --- | --- | --- | --- | --- | --- | --- |';
// Stable pure fallback; the host supplies an operation ID per explicit submission.
function hash(text:string):string {let a=0x811c9dc5,b=0x9e3779b9;for(const ch of text){a=Math.imul(a^ch.charCodeAt(0),0x01000193)>>>0;b=Math.imul(b^ch.charCodeAt(0),0x85ebca6b)>>>0;}return a.toString(16).padStart(8,'0')+b.toString(16).padStart(8,'0');}
export function inspectMovieHistory(content:string):string[]{
 const {body}=splitMovie(content),flags:string[]=[];
 for(const h of headings(body).filter(h=>/^(Rewatches|Completion History)$/iu.test(h.title)&&h.level!==2)){
  const next=headings(body).find(n=>n.start>h.start&&n.level<=h.level),text=body.slice(h.after,next?.start??body.length).trim(),lines=text.split(/\r?\n/u);
  let malformed=!lines.length||!/^\|.*\bDate\b.*\|$/iu.test(lines[0])||!/^\|(?:\s*:?-+:?\s*\|)+$/u.test(lines[1]??'')||lines.slice(2).some(line=>line.trim()&&!/^\|.*\|$/u.test(line));
  if(!malformed){const columns=lines[0].split('|').slice(1,-1).map(c=>c.trim()),dateAt=columns.findIndex(c=>/^Date(?: Completed)?$/iu.test(c));if(dateAt<0)malformed=true;else for(const line of lines.slice(2).filter(l=>l.trim())){const values=line.split('|').slice(1,-1).map(c=>c.trim());if(values.length!==columns.length){malformed=true;break;}try{validateMovieDate(values[dateAt]);}catch{malformed=true;break;}}}
  if(malformed)flags.push('Malformed legacy '+h.title+' needs review');
 }
 for(const h of headings(body).filter(h=>h.level===2&&/^Completion History$/iu.test(h.title)))flags.push('Ambiguous '+h.title+' needs review');
 return flags;
}
function appendMovieReview(body:string,review:string,notes:string,nl:string):string {
 let out=body;
 out=appendReview(out,review);
 if(notes.trim())out=appendReview(out,'**Viewing notes**'+nl+nl+notes);
 return out;
}
function historyRow(date:string,kind:string,rating:string,mode:string,theater:unknown,review:string,notes:string,favorite:unknown):string{return '| '+[date,kind,rating,mode,Array.isArray(theater)?theater.join(', '):scalar(theater),review,notes,typeof favorite==='boolean'?(favorite?'Yes':'No'):''].map(cell).join(' | ')+' |';}
export function applyMovieLog(existing:string,result:MovieLogResult,options:MovieLogOptions):string {
 if(typeof options.rewatch!=='boolean')throw Error('Choose a movie log action');
 validateMovieLog(result,options.today);const parsed=splitMovie(existing),fm=canonicalFm(parsed.fm);if(fm.Type!=='movie')throw Error('Choose a movie preview');
 const fingerprint=hash(JSON.stringify({rewatch:options.rewatch,date:result.date,rating:result.rating,viewingMode:result.viewingMode,theater:result.theater,reviewText:result.reviewText,viewingNotes:result.viewingNotes,favorite:result.favorite})),operationId=options.operationId??'auto_'+fingerprint;if(!/^[A-Za-z0-9_-]{1,120}$/u.test(operationId))throw Error('Invalid movie operation identity');
 const receipts=[...parsed.body.matchAll(receiptPattern)];const prior=receipts.find(m=>m[1]===operationId);if(prior){if(prior[2]!==fingerprint)throw Error('Movie operation identity reused with different content');return existing;}
 const issues=inspectMovieHistory(existing);if(issues.length)throw Error(issues.join('; '));
 const nl=nlOf(existing),firstDate=scalar(fm['Date Completed']).slice(0,10);if(firstDate)validateMovieDate(firstDate,options.today);
 if(!options.rewatch&&firstDate)throw Error('A first watch already exists; log a rewatch');
 if(options.rewatch&&firstDate&&result.date<firstDate)throw Error('Rewatch date precedes the first watch');
 const patch:Record<string,unknown>={'Date Modified':options.today};
 let body=parsed.body;
 if(options.rewatch){
  const placement=historyPlacement(body,'history'),target=section(body,'Rewatches'),row=historyRow(result.date,'Rewatch',result.rating,result.viewingMode,result.theater,result.reviewText,result.viewingNotes,result.favorite);
  if(target){
   target.end=placement.end(target.start,target.end);
   const content=body.slice(target.after,target.end).trim(),clean=content.replace(receiptPattern,'').trim(),lines=clean.split(/\r?\n/u);
   if(lines[0]!==tableHeader||lines[1]!==tableRule||lines.slice(2).some(line=>!/^\|(?:[^|]*\|){8}$/u.test(line)))throw Error('Rewatches history needs review');
   for(const line of lines.slice(2)){const cells=line.split('|').slice(1,-1).map(v=>v.trim());validateMovieDate(cells[0],options.today);if(!['First watch','Rewatch'].includes(cells[1])||cells[2]&&!GRADES.includes(cells[2]))throw Error('Rewatches history needs review');}
   const last=lines.at(-1)!,insert=target.after+body.slice(target.after,target.end).lastIndexOf(last)+last.length;
   body=body.slice(0,insert)+nl+row+body.slice(insert);
  }else{

   const all=headings(body),own=all.filter(h=>h.level===2&&['Quick note','Review','Notes'].includes(h.title)).at(-1),at=placement.fallback(own?section(body,own.title)?.end??body.length:all.find(h=>h.level===2&&h.title==='Details')?.start??body.length);
   const first=firstDate?historyRow(firstDate,'First watch',validGrade(fm.Rating),'',fm.Theater,'',scalar(fm['Viewing Notes']),fm.Favorite)+nl:'';
   const table='## Rewatches'+nl+nl+tableHeader+nl+tableRule+nl+first+row;
   body=placement.replace(table)??body.slice(0,at)+(body.slice(0,at).endsWith(nl)?nl:nl+nl)+table+nl+nl+body.slice(at);
  }
 }else{
  Object.assign(patch,statusMirrors(parsed.fm,'Completed','movie'),{Status:'Completed',...(result.rating?{Rating:result.rating}:{}),'Date Completed':result.date,...(result.theater.length?{Theater:[...result.theater]}:{}),Favorite:result.favorite,'Viewing Notes':result.viewingNotes||fm['Viewing Notes'],'Queue Position':undefined});
  body=appendMovieReview(body,result.reviewText,result.viewingNotes,nl);
 }
 // Receipts live outside table cells; exact retry is a no-op and distinct IDs remain distinct watches.
 body+=(body.endsWith(nl)?'':nl)+'<!-- jack-movie-log: '+operationId+' '+fingerprint+' -->'+nl;
 return patchMovie(existing,patch,body);
}
function table(rows:Array<[string,unknown]>):string {const known=rows.filter(([,v])=>present(v));return known.length?'| Property | Value |\n| --- | --- |\n'+known.map(([k,v])=>'| '+k+' | '+cell(v)+' |').join('\n'):'';}
function addProperties(details:MovieAddDetails):Record<string,unknown> {
 if(!details||typeof details!=='object'||Array.isArray(details)||details.quickNote!==undefined&&typeof details.quickNote!=='string')throw Error('Movie add details need review');
 if(details.playlistLinks!==undefined&&(!Array.isArray(details.playlistLinks)||details.playlistLinks.some(value=>{
  if(typeof value!=='string')return true;const match=/^\[\[([^|\]#\r\n]+)(?:\|[^\]\r\n]*)?\]\]$/u.exec(value);if(!match)return true;
  const target=match[1];return !canonicalNotePath(target)||target.split('/').some(p=>p.startsWith('.'))||!target.startsWith('Library/')&&!target.startsWith('Projects/Library System/Playlists/');
 })))throw Error('Choose valid Library playlist links');
 return {'Quick Note':details.quickNote,'Movie Playlist':details.playlistLinks?[...new Set(details.playlistLinks)]:undefined};
}

export function renderMovie(metadata:MovieMetadata,status:string,finishDraft:MovieLogResult|undefined,today:string=tvToday(),addDetails:MovieAddDetails={},peopleVault?:Vault):MovieDocument {
 validateMovieDate(today);if(!metadata?.title?.trim()||!stem(metadata.title))throw Error('Movie title required');if(!['Index','Queue','Backlog','Upcoming','Completed'].includes(status))throw Error('Unknown movie status');
 if(metadata.id!==undefined&&(!Number.isSafeInteger(metadata.id)||metadata.id<=0))throw Error('Movie provider identity needs review');
 const release=metadata.usRelease;
 if(release!==undefined){
  if(!release||metadata.id===undefined||release.tmdbId!==metadata.id||release.region!=='US'
   ||typeof release.date!=='string'||typeof release.type!=='string'||!release.type.trim()
   ||typeof release.source!=='string'||!release.source.trim()||/[\r\n]/u.test(release.type+release.source))throw Error('Movie release information needs review');
  if(release.date)validateMovieDate(release.date);
 }
 // Keep explicit legacy release evidence, including withdrawals. A catalog year alone is never a day.
 const raw=release?.date??metadata.release_date;
 const releaseDate=raw&&/^\d{4}-\d{2}-\d{2}$/u.test(raw)?raw:undefined;
 if(releaseDate)validateMovieDate(releaseDate);
 const releaseType=release?.date?release.type:undefined;
 const year=releaseDate?.slice(0,4)??metadata.catalogYear?.match(/^\d{4}$/u)?.[0]??metadata.release_date?.match(/^\d{4}(?=-|$)/u)?.[0],path=MOVIE_PREVIEW_ROOT+'/'+stem(metadata.title)+(year?' ('+year+')':'')+'.md';
 const person=(name:string)=>moviePersonLink(name,peopleVault);
 const people=(jobs:string[])=>[...new Set((metadata.credits?.crew??[]).filter(c=>jobs.includes(c.job??'')).map(c=>c.name).filter(Boolean))],cast=(metadata.credits?.cast??[]).map(c=>c.name).filter(Boolean),companies=(metadata.production_companies??[]).map(c=>c.name).filter(Boolean);
 const fm=compact({...addProperties(addDetails),Type:'movie',Title:metadata.title,'Movie Schema Version':1,Status:status==='Completed'?'Index':status,Year:year,'Release Date':releaseDate,release_date_type:releaseType,release_date_region:release?.region,release_date_source:release?.source,Runtime:metadata.runtime&&metadata.runtime>0?metadata.runtime:undefined,Genres:metadata.genres?.map(g=>g.name),Director:people(['Director']).map(person),Writer:people(['Writer','Screenplay','Story']).slice(0,5).map(person),Starring:cast.slice(0,10).map(person),'Production Companies':companies,Distributor:addDetails.distributor,tmdb_id:metadata.id,imdb_id:metadata.imdb_id??metadata.external_ids?.imdb_id,tmdb_rating:metadata.vote_count&&metadata.vote_count>0?metadata.vote_average:undefined,display_cover:metadata.poster_path?'https://image.tmdb.org/t/p/w342'+metadata.poster_path:undefined,display_banner:metadata.backdrop_path?'https://image.tmdb.org/t/p/w1280'+metadata.backdrop_path:undefined,production_budget_usd:metadata.budget&&metadata.budget>0?metadata.budget:undefined,worldwide_gross_usd:metadata.revenue&&metadata.revenue>0?metadata.revenue:undefined,'Date Added':today,'Date Modified':today,Favorite:false,cssclasses:['folio-page'],jack_preview_of:'[[Library/Movies/'+stem(metadata.title)+(year?' ('+year+')':'')+']]'});
 const section=(title:string,value:string)=>value.trim()?'## '+title+'\n\n'+value:'';
 const details=table([['Release date',releaseDate],['US release type',releaseType],['Runtime (minutes)',fm.Runtime],['Genres',metadata.genres?.map(g=>g.name).join(', ')],['TMDB rating',typeof fm.tmdb_rating==='number'?fm.tmdb_rating.toFixed(1)+'/10':undefined]]);
 let box='';if(metadata.boxOffice?.rows.length){
  for(const row of metadata.boxOffice.rows){validateMovieDate(row.date,today);if(![row.domestic,row.worldwide].some(v=>v!==undefined)||[row.domestic,row.worldwide].some(v=>v!==undefined&&(!Number.isFinite(v)||v<0)))throw Error('Box office observed data needs review');}
  if(metadata.boxOffice.dataPath){if(!/^(?:Resources|Projects)\/[^\r\n]+\.json$/u.test(metadata.boxOffice.dataPath)||metadata.boxOffice.dataPath.split('/').some(p=>p==='..'||p==='.'||p.startsWith('.')))throw Error('Box office data path needs review');fm.box_office_data=metadata.boxOffice.dataPath;box='```library\nview media-chart\n```\n\n';}
  box+='| Date | Domestic (USD) | Worldwide (USD) |\n| --- | --- | --- |\n'+metadata.boxOffice.rows.map(r=>'| '+[r.date,r.domestic??'',r.worldwide??''].map(cell).join(' | ')+' |').join('\n');if(metadata.boxOffice.source){fm.box_office_source=metadata.boxOffice.source;box+='\n\nSource: '+metadata.boxOffice.source;}
 }
 const usd=(v:unknown)=>typeof v==='number'?'$'+v.toLocaleString('en-US'):undefined;
 const observedTotals=table([['Production budget',usd(fm.production_budget_usd)],['Worldwide gross',usd(fm.worldwide_gross_usd)]]);
 if(observedTotals){if(!box.startsWith('```library'))box='```library\nview media-chart\n```\n\n'+box;box+=(box.endsWith('\n\n')?'':'\n\n')+observedTotals;}
 const awards=(metadata.awards??[]).map(a=>{if(!a.category.trim()||!['Won','Nominated'].includes(a.result)||a.year!==undefined&&(!Number.isInteger(a.year)||a.year<1))throw Error('Movie award needs review');return '- '+a.category+' · '+a.result+(a.year?' ('+a.year+')':'');}).join('\n');
 const crew=[...people(['Director']).map(name=>'**Director**: '+person(name)),...people(['Writer','Screenplay','Story']).slice(0,5).map(name=>'**Writer**: '+person(name)),...people(['Producer']).slice(0,6).map(name=>'**Producer**: '+person(name)),...people(['Executive Producer']).slice(0,6).map(name=>'**Executive Producer**: '+person(name))].join('\n');
 const credits=[section('Cast',(metadata.credits?.cast??[]).map(c=>'- '+c.name+(c.character?' · '+c.character:'')).join('\n')).replace(/^## Cast/u,'### Cast'),section('Crew',crew).replace(/^## Crew/u,'### Crew'),companies.length?'### Companies\n\n'+companies.map(c=>'- '+c).join('\n'):''].filter(Boolean).join('\n\n');
 const stills=(metadata.stills??[]).map(s=>'!['+(s.caption??'').replace(/[\]\\\n\r]/gu,' ')+']('+link(s.url)+')').join('\n\n');

 const body=[quickNoteCallout(addDetails.quickNote??''),notASummary(metadata.overview??'')?'':summaryCallout(metadata.overview??''),section('Review',metadata.review??''),section('Notes',metadata.notes??''),section('Details',details),metadata.connections?'## Connections\n\n```library\nview media-stacks\n```':'',section('Box office',box),section('Awards',awards),section('Credits',credits),section('Stills',stills),section('Readwise',metadata.readwise??''),section('Supporting material',metadata.supporting??'')].filter(Boolean).join('\n\n')+'\n';
 const content='---\n'+stringifyYaml(fm)+'---\n'+body;
 if(status==='Completed'){if(!finishDraft)throw Error('A watched film needs its watch details');return {path,content:applyMovieLog(content,finishDraft,{rewatch:false,today})};}
 return {path,content};
}
