import {permitsTvInference} from './tv-schema';
import {platformName} from './game-links';
import {displayDate} from './display-format';
import {stringValue} from './lens';
import {TFile,type App} from 'obsidian';
import {resolveFrontmatter} from './props';
import {names,type Medium} from './media-lens-schemas';
import {isTrackingKind} from './tracking-write-retired';
export interface EditorMedia {file:TFile;medium:Medium;kind:string;fm:Record<string,unknown>;title:string;year:string;status:string;}
export function editorMedia(app:App,file:TFile):EditorMedia|null {
 return editorMediaFromFrontmatter(file,app.metadataCache.getFileCache(file)?.frontmatter??{});
}
/** The same classification for a writer's exact, freshly read source rather than a lagging metadata cache. */
export function editorMediaFromFrontmatter(file:TFile,frontmatter:Record<string,unknown>):EditorMedia|null {
 const fm=resolveFrontmatter(frontmatter),type=stringValue(fm.Type??fm.type??'').trim().toLowerCase();
 // Tracking notes can share TV metadata and filenames. Their declared type takes precedence.
 if(isTrackingKind(type))return null;
 const tags=[fm.tags??[]].flat().map(stringValue),episode=/ - S\d{2}E\d{2}/u.test(file.basename)||/^S\d+E\d+$/iu.test(stringValue(fm.Code))||tags.includes('TV/Episode'),season=tags.includes('TV/Season')||/\(Season \d+\)( \(Folio\))?$/u.test(file.basename)||Boolean(fm.Show&&fm.Season!==undefined),series=stringValue(fm.Series).toLowerCase()==='true'||tags.includes('TV/Series');
 const medium:Medium|null=type==='book'?'book':permitsTvInference(fm)&&(episode||season||series||type.startsWith('tv'))?'tv':type==='movie'?'movie':type==='game'||type==='video game'?'game':null;
 if(!medium)return null;
 const kind=medium==='tv'?(episode||type==='tv-episode'?'tv-episode':season||type==='tv-season'?'tv-season':'tv-show'):medium;
 const raw=stringValue(fm.Title??file.basename),year=stringValue(fm.Year??fm['Publish Year']??fm['Release Year']??fm['First Aired']??fm['Date Aired']??fm.Aired??'').slice(0,4);
 return {file,medium,kind,fm,title:raw.replace(/\s*\(Folio\)\s*$/u,'').replace(/\s*\(\d{4}\)\s*$/u,''),year:/^\d{4}$/u.test(year)?year:'',status:stringValue(fm.Status??'').replace(/["*]/gu,'').split('·')[0].trim()};
}
export type QuickSheetMedia = Omit<EditorMedia,'medium'> & {medium:Medium|null};
/** Canonical Library identity for the Quick sheet, without granting unrelated editor operations. */
export function quickSheetMedia(app:App,file:TFile,kind?:string):QuickSheetMedia|null {
 if(kind===undefined)return editorMedia(app,file);
 if(!kind)return null;
 const native=editorMedia(app,file),fm=resolveFrontmatter(app.metadataCache.getFileCache(file)?.frontmatter??{});
 if(native&&native.kind===kind)return native;
 const medium=kind==='movie'?'movie':kind.startsWith('tv-')?'tv':kind==='book'?'book':kind==='game'?'game':null;
 return {file,kind,medium,fm,title:stringValue(fm.Title??file.basename),year:medium?native?.year??'':'',status:stringValue(fm.Status??'')};
}
export function mediaFacts(media:QuickSheetMedia):string {const fm=media.fm;if(media.kind==='article')return ['Article',names(fm.Outlet??fm.Site)[0],names(fm.Author)[0]].filter(Boolean).join(' · ');if(!media.medium)return '';const facts=media.medium==='book'?[fm.Pages?`${stringValue(fm.Pages)} pages`:'',names(fm.Author)[0]]:media.medium==='game'?[platformName(fm['Primary Platform']),platformName(fm.Developer)]:[fm.Runtime?(typeof fm.Runtime==='number'?`${fm.Runtime} min`:stringValue(fm.Runtime)):'',names(media.medium==='movie'?fm.Director:fm.Network)[0]];return [({movie:'Movie',tv:'TV',book:'Book',game:'Game'})[media.medium],...facts].filter(Boolean).join(' · ');}
export function statusTone(status:string):string {return /^(?:Watching|Reading|Playing|In Progress|Completed|Complete|Watched|Done|Active)$/iu.test(status)?'green':status==='Queue'?'blue':/^(?:Backlog|Wishlist|Planning|Waiting|Someday)$/iu.test(status)?'orange':status==='Index'?'purple':'muted';}
export function resumeLine(media:EditorMedia,now=Date.now()):string {
 if(!['movie','tv'].includes(media.medium))return '';
 const offset=Number(media.fm.plex_view_offset??media.fm.plex_resume_ms),stamp=media.fm.plex_last_viewed_at??media.fm.plex_last_watched;
 const at=typeof stamp==='number'?stamp*1000:Date.parse(stringValue(stamp??''));if(!Number.isFinite(offset)||offset<=0||!Number.isFinite(at)||at>now)return '';
 const secs=Math.floor(offset/1000),days=Math.floor((now-at)/86400000),time=[Math.floor(secs/3600),Math.floor(secs/60)%60,secs%60].map((n,i)=>i?n.toString().padStart(2,'0'):String(n)).join(':');
 return `Resume at ${time} · ${days===0?'today':days===1?'1 day ago':`${days} days ago`}`;
}

/** Last recorded completion, never inferred from status. */
export function completionContext(media:EditorMedia):string {
 if(media.kind==='article'){const date=displayDate(media.fm['Date Last Read']??media.fm['Date Completed']),minutes=Number(media.fm['Reading Time']??media.fm.reading_minutes);return date?`Read ${date}${Number.isFinite(minutes)&&minutes>0?' · '+minutes+' min':''}`:'';}
 const verb=media.medium==='book'?'Read':media.medium==='game'?'Played':'Watched';
 const date=displayDate(media.fm['Date Completed']??media.fm['Date Watched']);
 const count=Number(media.fm.TimesCompleted??media.fm.plex_play_count);
 const repeat=Number.isInteger(count)&&count>1?`${count}×`:'';
 return date?`${verb} ${date}${repeat?' · '+repeat:''}`:repeat?`${verb} ${repeat}`:'';
}

/** Articles opt into processing only; generic media editors keep their existing kinds. */
export interface EditorArticle {file:TFile; kind:'article'; fm:Record<string,unknown>; title:string;}
export function articleMedia(app:App,file:TFile):EditorArticle|null {
 const fm=app.metadataCache.getFileCache(file)?.frontmatter??{};
 return file.path.startsWith('Library/Articles/')&&String(fm.Type??fm.type).toLowerCase()==='article'?{file,kind:'article',fm,title:stringValue(fm.Title??file.basename)}:null;
}
