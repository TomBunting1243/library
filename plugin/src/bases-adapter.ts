import {BooleanValue,DateValue,ListValue,NullValue,NumberValue,TFile} from 'obsidian';
import type {App,BasesEntry,BasesPropertyId,Value} from 'obsidian';
import type {LibraryBaseEntry} from './bases-model';
import {GRADES} from './media-lens-schemas';
export function plainBaseValue(value:Value|null):unknown {
    if(!value||value instanceof NullValue)return null;
    if(value instanceof ListValue)return Array.from({length:value.length()},(_,i)=>plainBaseValue(value.get(i)));
    if(value instanceof BooleanValue)return value.isTruthy();
    if(value instanceof NumberValue){const n=Number(value.toString());return Number.isFinite(n)?n:null;}
    if(value instanceof DateValue)return value.toString();
    return value.toString();
}
const LETTER_GRADES=new Set(GRADES);
export function validBaseGrade(value:unknown):string {
    if(typeof value!=='string'||!value)return '';
    if(LETTER_GRADES.has(value))return value;
    const grade=value.trim().replace(/−/gu,'-');return LETTER_GRADES.has(grade)?grade:'';
}
/** A letter grade's band, for its colour: a, b, c, or d (D and F). Empty when there is no grade. */
export function gradeBand(grade:string):string {
    const letter=grade.trim().charAt(0).toUpperCase();
    return letter==='A'?'a':letter==='B'?'b':letter==='C'?'c':letter==='D'||letter==='F'?'d':'';
}
const FACT_LINK=/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/u;
const FACT_SEPARATOR=/,(?![^[]*\]\])/u;
function factName(value:unknown):string {
    if(typeof value!=='string'&&typeof value!=='number'&&typeof value!=='boolean')return '';
    let name=String(value).trim();
    if(name.startsWith('[[')){
        const link=FACT_LINK.exec(name);if(link)name=(link[2]||link[1].slice(link[1].lastIndexOf('/')+1)).trim();
    }
    return name&&name.toUpperCase()!=='N/A'?name:'';
}
/** Human-facing fact names; plain scalar facts avoid list/regex allocation. */
export function plainBaseFact(value:unknown):string {
    if(!Array.isArray(value)&&!(typeof value==='string'&&value.includes(',')))return factName(value);
    const list=Array.isArray(value)?value:value.split(FACT_SEPARATOR),result:string[]=[];
    for(const item of list){const name=factName(item);if(name)result.push(name);}
    return result.join(', ');
}

export function groupHeading(key:{toString():string}|null|undefined):string {const raw=key?.toString()??'';return raw.includes('[[')?plainBaseFact(raw)||raw:raw;}
function firstPlatform(value:unknown):string {
    if(typeof value==='string'&&!value.includes(','))return factName(value);
    const list=Array.isArray(value)?value:typeof value==='string'?value.split(FACT_SEPARATOR):[];
    for(const item of list)if(typeof item==='string'){const name=factName(item);if(name)return name;}
    return '';
}
function titleIdentity(raw:string):{title:string;year:string} {
    let title=raw.trim(),year='';
    if(!title.endsWith(')'))return {title,year};
    for(let suffix=title.match(/\s+\((Folio|\d{4})\)$/iu);suffix;suffix=title.match(/\s+\((Folio|\d{4})\)$/iu)){
        if(/^\d{4}$/u.test(suffix[1])&&!year)year=suffix[1];title=title.slice(0,suffix.index).trimEnd();
    }
    return {title,year};
}
function finiteScalar(value:unknown):number|null {
    if(typeof value==='number')return Number.isFinite(value)?value:null;
    if(typeof value!=='string'||!value.trim()||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/iu.test(value.trim()))return null;
    const number=Number(value);return Number.isFinite(number)?number:null;
}
function mediaProgress(medium:LibraryBaseEntry['medium'],values:Record<string,unknown>):number|null {
    const clamp=(ratio:number)=>Math.max(0,Math.min(1,ratio));
    if(medium==='book'){
        const total=finiteScalar(values.Pages),current=finiteScalar(values['Current Page']);
        // A page ratio already has ratio units, including values beyond the final page.
        if(total!==null&&total>0)return current===null?null:clamp(current/total);
        const recordedPercent=finiteScalar(values.Progress);
        return recordedPercent===null?null:clamp(recordedPercent/100);
    }
    if(medium==='movie'){
        // MediaSyncUtils records Plex progress in percent, even at 0 or 1 percent.
        const plexPercent=finiteScalar(values.plex_watch_progress);
        if(plexPercent!==null)return clamp(plexPercent/100);
    }
    const progress=finiteScalar(values.Progress);
    return progress===null?null:clamp(progress>1?progress/100:progress);
}
export type BasePropertyProjection=(property:BasesPropertyId,values:Record<string,unknown>,entry:BasesEntry)=>boolean;
export function createBaseEntryAdapter(app:App,properties:BasesPropertyId[],shouldEvaluate?:BasePropertyProjection):(entry:BasesEntry)=>LibraryBaseEntry {
    // Compile native property aliases once per query refresh, not once per row.
    const fields=properties.map(property=>({property,alias:property.replace(/^(?:note|formula|file)\./u,'')}));
    // Evaluated Type, including formula overrides, determines a caller's medium projection.
    const plan=[...fields.filter(field=>field.alias==='Type'),...fields.filter(field=>field.alias!=='Type')];
    return entry=>readBaseEntry(app,entry,plan,shouldEvaluate);
}
export function adaptBaseEntry(app:App,entry:BasesEntry,properties:BasesPropertyId[]):LibraryBaseEntry {
    return createBaseEntryAdapter(app,properties)(entry);
}
function readBaseEntry(app:App,entry:BasesEntry,fields:{property:BasesPropertyId;alias:string}[],shouldEvaluate?:BasePropertyProjection):LibraryBaseEntry {
    const fm=app.metadataCache.getFileCache(entry.file)?.frontmatter??{},values:Record<string,unknown>={...fm};
    for(const {property,alias} of fields){if(alias!=='Type'&&shouldEvaluate&&!shouldEvaluate(property,values,entry))continue;const plain=plainBaseValue(entry.getValue(property));values[property]=plain;values[alias]=plain;}
    const scalar=(v:unknown):string=>typeof v==='string'||typeof v==='number'||typeof v==='boolean'?String(v):'';const text=(key:string)=>{const v=values[key];return Array.isArray(v)?v.map(scalar).filter(Boolean).join(', '):scalar(v);};
    const type=(text('Type')||text('type')).trim().toLowerCase(),path=entry.file.path;
    const medium:LibraryBaseEntry['medium']=type==='movie'?'movie':type==='tv'||type.startsWith('tv-')?'tv'
        :type==='book'?'book':type==='game'||type==='video game'?'game':type?'other'
        :path.startsWith('Library/Movies/')?'movie':path.startsWith('Library/TV/')||values.Series===true||values.Show?'tv'
        :path.startsWith('Library/Books/')?'book':path.startsWith('Library/Video Games/')?'game':'other';
    const queue=values['Queue Position'],position=queue==null||queue===''?null:Number(queue),progress=mediaProgress(medium,values);
    let identity=titleIdentity(text('Title'));if(!identity.title)identity=titleIdentity(entry.file.basename);

    const playlist=type==='playlist',items=Array.isArray(values['Playlist Items'])?values['Playlist Items'].length:0;
    const fact=playlist?[text('Playlist Kind'),items?`${items} item${items===1?'':'s'}`:''].filter(Boolean).join(' · '):medium==='game'?(values.Status==='Backlog'&&Number(values['HLTB Main'])>0?`~${Math.round(Number(values['HLTB Main']))} h`:(firstPlatform(values['Primary Platform'])||firstPlatform(values.Platforms))):plainBaseFact(values[medium==='movie'?'Director':medium==='tv'?'Network':medium==='book'?'Author':'']);
    return {file:entry.file,properties:values,title:identity.title,medium,year:playlist?'':text('Year')||text('Publish Year')||text('Release Year')||text('First Aired').slice(0,4)||identity.year,status:text('Status'),cover:text('display_cover')||text('Cover'),grade:validBaseGrade(values.Rating),favorite:values.Favorite===true,progress,fact,queuePosition:Number.isFinite(position)&&position!==null?position:null,dateAdded:text('Date Added')};
}
export function isLiveBaseEntry(app:App,entry:LibraryBaseEntry):boolean {return entry.file instanceof TFile&&app.vault.getFileByPath(entry.file.path)===entry.file;}
