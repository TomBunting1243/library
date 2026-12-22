import {statusMirrors} from './status-change-core';
import {stringValue} from './lens';
import {parseYaml} from 'obsidian';
import {GRADES} from './media-lens-schemas';
import {editInlineReview} from './tv-inline-review';
import {replaceTvReviewBody, reviewText} from './review-order';
import {preserveMediaFrontmatter} from './media-frontmatter';
import {mergeGuideEpisodes} from './tv-guide-episodes';
export const TV_PREVIEW_ROOT='Projects/Library System/Media Pages/TV';
export interface TvDocument {path:string;content:string;before?:string;}
export interface TvChange {group:'New'|'Changed'|'Removed on TMDB';label:string;before?:string;after?:string;}
export interface TvWritePlan {documents:TvDocument[];changes:TvChange[];label:string;}
export function splitTvNote(content:string):{fm:Record<string,unknown>;body:string} {
 const m=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);if(!m)throw new Error('TV note has no frontmatter');const raw:unknown=parseYaml(m[1]);if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Invalid TV frontmatter');return {fm:raw as Record<string,unknown>,body:content.slice(m[0].length)};
}
export function patchTvNote(content:string,patch:Record<string,unknown>,body?:(text:string)=>string):string {
 const parsed=splitTvNote(content);for(const [key,value]of Object.entries(patch)){if(['__proto__','prototype','constructor'].includes(key))throw new Error('Invalid TV property');if(value===undefined)delete parsed.fm[key];else parsed.fm[key]=value;}
 return preserveMediaFrontmatter(content,parsed.fm,body?body(parsed.body):parsed.body);
}
export function tvToday(now=new Date()):string {return `${now.getFullYear()}-${stringValue(now.getMonth()+1).padStart(2,'0')}-${stringValue(now.getDate()).padStart(2,'0')}`;}
export function validateTvDate(date:string):void {const m=/^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);if(!m)throw new Error('Choose a valid date');const d=new Date(Number(m[1]),Number(m[2])-1,Number(m[3]));if(d.getFullYear()!==Number(m[1])||d.getMonth()!==Number(m[2])-1||d.getDate()!==Number(m[3]))throw new Error('Choose a valid date');}

export function reviewProse(text:string):string {
 return reviewText(text.replace(/```meta-bind[\s\S]*?```/gu,'').replace(/<!--[\s\S]*?-->/gu,'').split('\n').filter(line=>!/`(?:INPUT|VIEW)\[[^`]*`/u.test(line)).join('\n').replace(/\n{3,}/gu,'\n\n'));
}
export function tvReviewBody(body:string,review:string,content=body):string {
 return replaceTvReviewBody(body,review,content);
}
/** Add can supply a grade alone. Only an explicit edit of the review can clear its prose. */
export function tvReviewPatch(content:string,grade:string,date:string,review:string|undefined,favorite?:boolean,preserveGrade=false):string {
 validateTvDate(date);if(grade&&!GRADES.includes(grade))throw new Error('Unknown grade');
 return patchTvNote(content,{...(preserveGrade?{}:{Rating:grade}),'Date Watched':date,Completed:true,Status:'Completed',
  ...(review===undefined?{}:{Review:undefined}),...(favorite===undefined?{}:{Favorite:favorite})},
  review===undefined?undefined:body=>tvReviewBody(body,review,content));
}
/** Retire only the selected legacy inline review after its text is saved to the episode note. */
export function retireTvInlineReview(content:string,number:number):string {
 const parsed=splitTvNote(content),body=editInlineReview(parsed.body,number);
 const patch:Record<string,unknown>={};for(const suffix of ['rating','watched'])if(Object.hasOwn(parsed.fm,`ep-${number}-${suffix}`))patch[`ep-${number}-${suffix}`]=undefined;
 return body!==parsed.body||Object.keys(patch).length?patchTvNote(content,patch,()=>body):content;
}
export const TV_CYCLE=['Watching','Queue','Backlog','Index'] as const;
// Keep the keys used by the show. Never reinterpret a non-date Finished field.
export function tvFinishPatch(fm: Record<string, unknown>, date: string): Record<string, string> {
    validateTvDate(date);
    const aliases = ['SeriesFinished', 'Date Completed', 'Finished', 'Date Finished'].filter(key => Object.hasOwn(fm, key));
    const populated = aliases.filter(key => fm[key] != null && fm[key] !== '');
    const dates = new Set(populated.map(key => {
        const value = fm[key];
        if (typeof value !== 'string') throw Error('Check the TV finish date in ' + key);
        validateTvDate(value);
        return value;
    }));
    if (dates.size > 1) throw Error('Library: conflicting TV dates · ' + populated.join(', '));
    return Object.fromEntries((populated.length ? populated : [aliases[0] ?? 'Date Completed']).map(key => [key, date]));
}
export function tvStatusPatch(content:string,status:string,today:string,nextQueue:number,completed?:{grade:string;date:string}):string {
 if(![...TV_CYCLE,'Completed','Abandoned'].includes(status))throw new Error('Unknown TV status');validateTvDate(today);const {fm}=splitTvNote(content);
 if(status==='Completed'){if(!completed||!GRADES.includes(completed.grade))throw new Error('Choose a grade');validateTvDate(completed.date);}
 const patch:Record<string,unknown>={Status:status,Series:true,'Date Modified':today,'Date Added':fm['Date Added']||today,Favorite:fm.Favorite??false,...statusMirrors(fm,status,'tv'), 'Queue Position':status==='Queue'?(Number(fm['Queue Position'])>0?Number(fm['Queue Position']):nextQueue):undefined};
 if(status==='Completed')Object.assign(patch,{Progress:100,Rating:completed!.grade,...tvFinishPatch(fm,completed!.date)});
 return patchTvNote(content,patch);
}

export function seasonsToComplete<T>(seasons:readonly T[],fmOf:(season:T)=>Record<string,unknown>,today:string):T[] {
 return seasons.filter(season=>seasonStatusOf(fmOf(season))!=='Completed'&&seasonOpen(fmOf(season),today));
}
/** The seasons the flow then asks about: every one that counts and has no grade yet, Completed long ago or just now. */
export function seasonsToRate<T>(seasons:readonly T[],fmOf:(season:T)=>Record<string,unknown>,today:string):T[] {
 return seasons.filter(season=>!GRADES.includes(stringValue(fmOf(season).Rating??'').trim())&&seasonOpen(fmOf(season),today));
}
const seasonStatusOf=(fm:Record<string,unknown>)=>stringValue(fm.Status??fm.status??'').trim();
const seasonOpen=(fm:Record<string,unknown>,today:string)=>seasonStatusOf(fm)!=='Abandoned'&&!(stringValue(fm['Date Aired']??'').slice(0,10)>today);
export const GUIDE_FIELDS=['Title','First Aired','Last Aired','release_date_precision','release_date_type','release_date_source','Network','Created By','Genres','Total Seasons','Total Episodes','Airing Status','Cover','Banner','tmdb_id','Episodes','Date Aired','Season','Show','Code','Episode Number','Runtime','Summary'];
export function tvGuideDiff(before: TvDocument[], fresh: TvDocument[]): TvWritePlan {
    const old = new Map(before.map(doc => [doc.path, doc])), changes: TvChange[] = [], documents: TvDocument[] = [];
    for (const doc of fresh) {
        const prior = old.get(doc.path);
        const name = doc.path.split('/').pop()!.replace(/\.md$/u, '');
        if (!prior) {
            documents.push(doc);
            changes.push({group: 'New', label: name});
            continue;
        }
        old.delete(doc.path);
        const current = splitTvNote(prior.content), next = splitTvNote(doc.content), patch: Record<string, unknown> = {};
        for (const key of GUIDE_FIELDS) {
            if (!Object.hasOwn(next.fm, key) || JSON.stringify(current.fm[key]) === JSON.stringify(next.fm[key])) continue;
            patch[key] = next.fm[key];
            changes.push({group: 'Changed', label: name + ' · ' + key,
                before: stringValue(current.fm[key] ?? ''), after: stringValue(next.fm[key] ?? '')});
        }
        const body = mergeGuideEpisodes(current.body, next.body, changes, doc.path);
        const fieldsChanged = Object.keys(patch).length > 0;
        if (!fieldsChanged && body === current.body) continue;
        const content = fieldsChanged ? preserveMediaFrontmatter(prior.content, {...current.fm, ...patch}, body)
            : prior.content.slice(0, prior.content.length - current.body.length) + body;
        documents.push({path: doc.path, before: prior.content, content});
    }
    for (const doc of old.values()) changes.push({group: 'Removed on TMDB', label: doc.path.split('/').pop()!.replace(/\.md$/u, '')});
    return {documents, changes, label: 'TV guide updated'};
}
