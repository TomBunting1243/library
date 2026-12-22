import {bookProviderIdentities,comparableBookId} from './book-provider-identities';
import type {Vault} from 'obsidian';
import {parseYaml,stringifyYaml} from 'obsidian';
import {renderMovie,type MovieMetadata,type MovieLogResult,type MovieAddDetails} from './movie-writer';
import {renderBook,renderGame,type BookSeed,type FinishDraft,type MediaPageData} from './media-add-writer-core';
import type {IgdbGame} from './providers/types';
export type CreationMedium='movie'|'book'|'game';
export type CreationTarget='preview'|'production';
export type CreationRequest=({medium:'movie';metadata:MovieMetadata;finish?:MovieLogResult;details?:MovieAddDetails;queuePosition?:number;reviewLater?:boolean}|{medium:'book';metadata:BookSeed;finish:FinishDraft;queuePosition?:number}|{medium:'game';metadata:IgdbGame&MediaPageData;finish:FinishDraft})&{status:string;today:string};
export interface CreationDocument {readonly medium:CreationMedium;readonly target:CreationTarget;readonly path:string;readonly productionPath:string;readonly content:string;readonly before?:string;}
export const CREATION_ROOTS={movie:'Library/Movies',book:'Library/Books',game:'Library/Video Games'} as const;
export const CREATION_PREVIEWS={movie:'Projects/Library System/Media Pages/Movies',book:'Projects/Library System/Media Pages/Books',game:'Projects/Library System/Media Pages/Games'} as const;
/** Reject executable legacy constructs rather than dropping supplied text. */
export function assertM10Shape(content:string,target:CreationTarget='production'):void {
 const front=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);if(!front)throw Error('Library: note properties required');
 const fm=parseYaml(front[1]) as Record<string,unknown>,body=content.slice(front[0].length);if(content.includes('<%'))throw Error('Library: template commands do not belong in generated notes');
 if(!fm||typeof fm!=='object'||!['movie','book','game'].includes(String(fm.Type)))throw Error('Library: typed media note required');
 if(['Cover','cover','Banner','banner'].some(k=>Object.hasOwn(fm,k)))throw Error('Library: use display image properties');
 if(target==='production'&&(Object.hasOwn(fm,'jack_preview_of')||(Array.isArray(fm.cssclasses)&&fm.cssclasses.includes('folio-page'))||/^==(?:CODEX|CLAUDE)==\s*$/mu.test(body)))throw Error('Library: preview provenance does not belong in real notes');
 if((Array.isArray(fm.tags)?fm.tags:[]).some(t=>String(t).startsWith('Status/')))throw Error('Library: status tags are retired');
 if(/(?:`(?:INPUT|VIEW|BUTTON)\[|\$=|\[!note-toolbar|<details|<button|deep_research_auto_queue)/iu.test(body))throw Error('Library: legacy code needs review before adding');
 for(const m of body.matchAll(/^[ \t>]*(`{3,}|~{3,})([^\r\n]*)/gmu)){const lang=m[2].trim();if(lang&&!/^(?:library|base)$/u.test(lang))throw Error('Library: only declarative Library and Bases blocks belong in new notes');}

 if((body.match(/^> ?\[!quick-note(?:\|folio-hidden)?\]/gmu)??[]).length!==1||/^## Quick note[ \t]*$/mu.test(body))throw Error('Library: required personal sections need review');
 for(const title of ['Notes','Review'])if((body.match(new RegExp('^## '+title+'[ \\t]*$','gmu'))??[]).length>1)throw Error('Library: duplicate personal sections need review');
 if(fm.Type==='game'&&!body.includes('| # | Outcome | Started | Finished | Days | Hours | Grade |'))throw Error('Library: DP11 playthrough table required');
}
/** Pure production blueprint; preview differs only in path and provenance. */
export function prepareCreationSync(request:CreationRequest,target:CreationTarget='preview',qualify=false,peopleVault?:Vault):CreationDocument{
 const r=structuredClone(request);if(!['preview','production'].includes(target)||!Object.hasOwn(CREATION_ROOTS,r.medium))throw Error('Library: unknown writer target');
 let doc:{path:string;content:string};
 if(r.medium==='movie'){doc=renderMovie(r.metadata,r.status,r.finish,r.today,r.details,peopleVault);}
 else{doc=r.medium==='book'?renderBook(r.metadata,r.status,r.finish,r.today,[],qualify):renderGame(r.metadata,r.status,r.finish,r.today,[]);}
 const name=doc.path.split('/').pop()!,productionPath=CREATION_ROOTS[r.medium]+'/'+name;if(productionPath==='Library/Movies/RESUME_SESSION.md')throw Error('Library: reserved note name');
 const front=/^---\n([\s\S]*?)\n---\n/u.exec(doc.content);if(!front)throw Error('Library: writer output unavailable');const fm=parseYaml(front[1]) as Record<string,unknown>;
 if((r.medium==='book'||r.medium==='movie')&&r.queuePosition!==undefined){
  if(r.status!=='Queue'||!Number.isSafeInteger(r.queuePosition)||r.queuePosition<1)throw Error('Library: invalid '+(r.medium==='movie'?'Movie':'Book')+' queue position');
  fm['Queue Position']=r.queuePosition;
 }
 let body=doc.content.slice(front[0].length);
 if(target==='production'){
  // Real notes carry no preview provenance: no link back to a preview, no Folio preview-page class, no authorship marker.
  delete fm.jack_preview_of;
  if(Array.isArray(fm.cssclasses)){const kept=(fm.cssclasses as unknown[]).filter(c=>c!=='folio-page');if(kept.length)fm.cssclasses=kept;else delete fm.cssclasses;}
  body=body.replace(/^==(?:CODEX|CLAUDE)==\r?\n(?:\r?\n)?/u,'');
 }else fm.jack_preview_of='[['+productionPath.slice(0,-3)+']]';
 const content='---\n'+stringifyYaml(fm)+'---\n'+body;assertM10Shape(content,target);
 return Object.freeze({medium:r.medium,target,path:target==='production'?productionPath:CREATION_PREVIEWS[r.medium]+'/'+name,productionPath,content});
}
export function providerIdentities(medium:CreationMedium,fm:Record<string,unknown>):string[]{
 if(medium==='book')return [...new Set(bookProviderIdentities(fm).map(comparableBookId))];
 const scalar=(v:unknown)=>typeof v==='number'||typeof v==='string'?String(v).trim():'';
 const values=medium==='movie'?{tmdb:fm.tmdb_id??fm.TMDBId??fm['TMDB ID'],imdb:fm.imdb_id??fm['IMDB ID']}:{igdb:fm['IGDB ID']};
 return Object.entries(values).filter(([,v])=>scalar(v)&&scalar(v)!=='0').map(([k,v])=>k+':'+scalar(v));
}
