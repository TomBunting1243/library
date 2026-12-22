import {hubSectionForKey, type HubKey} from './hub-sections';
import {canonicalNotePath} from './command-context';
import {parseMediaLink, type Medium, type MediaLink} from './media-lens-schemas';
export type LibraryProtocolIntent = {action:'hub'; hub:HubKey; section:string; prepareOnly:true} | {action:'add'; url:string; medium:Medium | null; status:'Index'|'Queue'|'Backlog'|'Completed'|null; link:MediaLink; prepareOnly:true} | {action:'open'|'quick'|'log'|'actions'|'rate'|'status'; path:string; prepareOnly:true} | {action:'now'; prepareOnly:true} | {action:'log-any'; prepareOnly:true} | {action:'search'; query:string; prepareOnly:true};
const providers = new Set(['themoviedb.org','www.themoviedb.org','imdb.com','www.imdb.com','letterboxd.com','www.letterboxd.com','igdb.com','www.igdb.com','store.steampowered.com','goodreads.com','www.goodreads.com','openlibrary.org','www.openlibrary.org']);
const invalid = (): never => {throw new Error('Library: invalid deep link');};
/** Pure parser. No registrations, navigation, writes, provider calls or dispatch. */
export function parseLibraryProtocol(input:string | Record<string,string>, vaultName?: string): LibraryProtocolIntent {
 let entries:Array<[string,string]>;
 if(typeof input==='string') {
  let url:URL;try{url=new URL(input);}catch{return invalid();}
  if(url.protocol!=='obsidian:'||url.hostname!=='jack-library'||url.username||url.password||url.port||url.hash||url.pathname&&url.pathname!=='/')return invalid();
  entries=[...url.searchParams.entries()];
 } else {if(!input||typeof input!=='object'||Array.isArray(input))return invalid();entries=Object.entries(input);}
 const params=new Map<string,string>();
 for(const [key,value] of entries){if(params.has(key)||typeof value!=='string'||!value||value!==value.trim()||[...value].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))return invalid();params.set(key,value);}
 const action=params.get('do');if(!['add','open','quick','log','actions','rate','status','now','search','hub'].includes(action??''))return invalid();
 // Native routing reserves path for an absolute filesystem path. External
 // links pair their vault name with a vault-relative file; internal callers retain path.
 const vault=params.get('vault');if(vault!==undefined&&vault!==vaultName)return invalid();

 const allowed=action==='hub'?['do','hub','section','vault']:action==='add'?['do','url','medium','status','vault']:action==='now'?['do','vault']:action==='search'?['do','q','vault']:['do','path','file','vault'];if([...params.keys()].some(k=>!allowed.includes(k)))return invalid();
 if(action==='log'&&!params.has('file')&&!params.has('path'))return {action:'log-any',prepareOnly:true};
 if(action==='hub'){const section=hubSectionForKey(params.get('hub')??'',params.get('section')??'');if(!section)return invalid();return {action:'hub',hub:section.hub,section:section.key,prepareOnly:true};}
 if(action==='now')return {action:'now',prepareOnly:true};
 if(action==='search'){const q=params.get('q');if(!q||q.length>200)return invalid();return {action:'search',query:q,prepareOnly:true};}
 if(action!=='add') {if(params.has('path')&&params.has('file'))return invalid();const path=params.get('path')??params.get('file');if(!canonicalNotePath(path)||!path.endsWith('.md'))return invalid();return {action:action as 'open'|'quick'|'log'|'actions'|'rate'|'status',path,prepareOnly:true};}
 const raw=params.get('url');if(!raw)return invalid();let url:URL;try{url=new URL(raw);}catch{return invalid();}
 if(!['https:','http:'].includes(url.protocol)||!providers.has(url.hostname)||url.username||url.password||url.port||url.hash||/%(?:2f|5c|00)/iu.test(url.pathname))return invalid();
 // Ignore URL query for identity; it cannot spoof a supported path through a redirect parameter.
 const link=parseMediaLink(url.origin+url.pathname);if(!link)return invalid();
 // A pasted episode can identify a local series. The protocol only accepts title pages.
 if(link.source==='tmdb' && /\/season\//iu.test(url.pathname))return invalid();
 const medium=params.get('medium')??null,status=params.get('status')??null;
 if(medium&&!['movie','tv','book','game'].includes(medium)||status&&!['Index','Queue','Backlog','Completed'].includes(status))return invalid();
 if(medium&&link.medium&&medium!==link.medium)return invalid();
 // A preset must be a destination offered by the corresponding Add form.
 const destinationMedium=medium??link.medium;
 if(status==='Completed'&&(destinationMedium==='book'||destinationMedium==='game'))return invalid();
 return {action:'add',url:url.origin+url.pathname,medium:medium as Medium|null,status:status as 'Index'|'Queue'|'Backlog'|'Completed'|null,link,prepareOnly:true};
}
