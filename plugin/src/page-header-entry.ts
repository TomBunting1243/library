import {assertWishlistDestination,wishlistChoices} from './wishlist';
import {isbnKey} from '../vendor/add-media/bookIdentifiers.js';
import {canonicalOpenLibraryKey} from './book-provider-identities';
import {articleURL, linkedArticle} from './title-article-link';
import {Component, Platform, type App, type Menu, type TFile} from 'obsidian';
import {beginArticleBookHeader} from './article-book-lifetime';
import {stringValue} from './lens';
import {mediaStatuses, type Medium} from './media-lens-schemas';
import type {HeaderActions, HeaderDeps, Kind} from './page-header';
import {isGameCreateDestination} from './game-note-eligibility';

export type {Kind, HeaderActions, HeaderDeps} from './page-header';
type Linked={text:string;link?:string;url?:string};
type FM=Record<string,unknown>;
export const MEDIUM:Record<string,Medium|undefined>={movie:'movie','tv-show':'tv',book:'book',game:'game'};
// Season notes use these values (632 Completed, 215 Planning, 23 Watching; Abandoned from its command); keep a legacy value ticked.
const seasonStatuses=(current:string)=>{const values=['Planning','Watching','Completed','Abandoned'];if(current&&!values.includes(current))values.push(current);return values;};

function openLibraryPath(fm:FM,query:string):string {
 const search='/search?q='+query;
 let work='',edition='';
 for(const field of ['Open Library Key','open_library_key','Open Library URL','URL','release_date_source']){
  const key=canonicalOpenLibraryKey(fm[field]);
  if(!key)continue;
  if(key.startsWith('/books/')){
   if(edition&&edition!==key)return search;
   edition=key;
  }else{
   if(work&&work!==key)return search;
   work=key;
  }
 }
 if(edition||work)return edition||work;
 let isbn='',identity='';
 for(const field of ['ISBN 13','ISBN13','ISBN 10','ISBN10','ISBN']){
  const value=fm[field];
  if(value==null||value==='')continue;
  const code=typeof value==='string'||typeof value==='number'?String(value).replace(/[- ]/gu,'').toUpperCase():'';
  const key=isbnKey(code,field==='ISBN'?undefined:Number(field.slice(-2)));
  if(!key||identity&&identity!==key)return search;
  identity=key;
  isbn ||= code;
 }
 return isbn?'/isbn/'+isbn:search;
}

/** Only use a child's own IDs, or an identified show's season/episode path. No requests during render. */
export function externalLinks(kind:Kind,fm:FM,title:string,year:string,tv?:{series:FM;season:number;episode?:number},optional=false):Linked[] {
 const movie=kind==='movie', show=kind==='tv-show', child=kind==='tv-season'||kind==='tv-episode';
 if(!movie&&!show&&!child&&kind!=='book'&&kind!=='game')return [];
 const series=child?tv?.series:fm;
 if(!series)return [];
 const name=child?stringValue(series.Title??'').trim():title;
 const links:Linked[]=[], add=(text:string,url:string)=>links.push({text,url});
 const encode=encodeURIComponent, q=encode(title+(year?' '+year:''));
 const metacritic=()=>{
  if(!name||/^\.{1,2}$/u.test(name))return;
  const url=stringValue(series['Metacritic URL']??series.metacritic_url??'');
  const match=/^https:\/\/www\.metacritic\.com\/(game|movie|tv)\/[\w-]+\/?$/u.exec(url);
  add('Metacritic',match?.[1]===(child||show?'tv':kind)?url:'https://www.metacritic.com/search/'+encode(name)+'/');
 };
 let topic='';
 if(movie||show||child){
  const tmdb=stringValue(series.tmdb_id??series.TMDBId??series['TMDB ID']??''),imdb=stringValue(fm.imdb_id??fm['IMDB ID']??'');
  const sub=child&&tv&&Number.isInteger(tv.season)&&tv.season>0?
   '/season/'+tv.season+(kind==='tv-episode'&&tv.episode&&Number.isInteger(tv.episode)&&tv.episode>0?'/episode/'+tv.episode:''):'';
  if(/^[1-9]\d*$/u.test(tmdb)&&(!child||sub&&(kind!=='tv-episode'||sub.includes('/episode/')))){
   add('TMDB','https://www.themoviedb.org/'+(movie?'movie/':'tv/')+tmdb+sub);
   if(movie)add('Letterboxd','https://letterboxd.com/tmdb/'+tmdb+'/');
  }
  if(/^tt\d+$/u.test(imdb))add('IMDb','https://www.imdb.com/title/'+imdb+'/');
  if(name)topic=movie?[name,year,'film'].filter(Boolean).join(' '):name+' TV series'+(sub?' season '+tv?.season:'')+(kind==='tv-episode'?' '+title:'');
 }else if(kind==='book'){
  const raw=stringValue(fm['ISBN 13']??fm['ISBN 10']??'').replace(/[- ]/gu,'');
  const isbn=/^(?:\d{9}[\dX]|\d{13})$/iu.test(raw)?raw:'';
  add('Open Library','https://openlibrary.org'+openLibraryPath(fm,q));
  add('Goodreads','https://www.goodreads.com/search?q='+(isbn||q));
  topic=title+' book';
 }else{
  const slug=stringValue(fm['IGDB Slug']??'');
  metacritic();
  add('IGDB','https://www.igdb.com/'+(/^[a-z0-9][\w-]*$/iu.test(slug)?'games/'+slug:'search?type=1&q='+encode(title)));
  topic=title+' video game';
 }
 const article=linkedArticle(fm);
 if(article||topic)add('Wikipedia',article?articleURL(article):'https://en.wikipedia.org/w/index.php?search='+encode(topic));
 if((movie||show||child)&&name){
  const rt=stringValue(series['Rotten Tomatoes URL']??series.rt_url??'');
  const fromNote=/^https:\/\/www\.rottentomatoes\.com\/(m|tv)\/[\w-]+\/?$/u.exec(rt);
  add('Rotten Tomatoes',fromNote?.[1]===(movie?'m':'tv')?rt:'https://www.rottentomatoes.com/search?search='+encode(name));
  if(optional)metacritic();
 }
 return links;
}

// Backend seam for do=actions: reuse the mounted header's exact Menu builder.
export const actionMenus=new WeakMap<HTMLElement,{file:TFile;open:(content?:HTMLElement)=>Menu}>();
export const headerLooks = new WeakMap<HTMLElement, () => void>();
const retireHeader = new WeakMap<HTMLElement, () => void>();
export function openPageActions(container:HTMLElement,file:TFile,content?:HTMLElement):Menu|null {
 return pageActionsEntry(container,file)?.open(content)??null;
}
/** Whether this container shows `file`'s header (a note in Source mode has none), so its Page actions can open. */
export function hasPageActions(container:HTMLElement,file:TFile):boolean {return pageActionsEntry(container,file)!==null;}
function pageActionsEntry(container:HTMLElement,file:TFile):{file:TFile;open:(content?:HTMLElement)=>Menu}|null {
 const roots=container.matches('.library-header')?[container]:Array.from(container.querySelectorAll<HTMLElement>('.library-header'));
 for(const root of roots){const entry=actionMenus.get(root);if(root.isConnected&&entry?.file===file&&root.getBoundingClientRect().width>0)return entry;}
 return null;
}
/** Only single-title actions with a confirmation sheet can move an active game. */
function canMoveActiveGame(actions?:HeaderActions):boolean {
 return typeof actions?.moveActiveGame==='function'&&(!actions.supports||actions.supports('playthrough','game')&&actions.supports('setStatus','game'));
}
export function headerStatusChoices(kind:string,status:string,playing:boolean,actions?:HeaderActions,app?:App):string[] {
 if(playing&&!canMoveActiveGame(actions))return ['In Progress','Completed'];
 const medium=MEDIUM[kind];
 if(medium==='book'||medium==='game')return wishlistChoices(app,medium,mediaStatuses(medium,status),status);
 return medium?mediaStatuses(medium,status):kind==='tv-season'?seasonStatuses(status):[];
}
export function isActiveGameMove(kind:string,current:string,value:string):boolean {
 return kind==='game'&&current==='In Progress'&&isGameCreateDestination(value);
}
/** Never send an active playthrough to a plain property writer, even after a stale click. */
export async function chooseMediaStatus(actions:HeaderActions,file:TFile,kind:string,current:string,value:string,app:App):Promise<unknown> {
 if((kind==='game'||value==='Wishlist')&&current===value)return false;
 assertWishlistDestination(app,kind,value,current);
 if(isActiveGameMove(kind,current,value)){
  if(!canMoveActiveGame(actions)||!actions.moveActiveGame)throw Error('Reopen the game to move this playthrough.');
  return actions.moveActiveGame(file,value);
 }
 return actions.setStatus(file,value);
}

/** The header's failed state: one line with the next step. Keep exceptions and note data out of diagnostics. */
export function headerFailed(root:HTMLElement,_error:unknown):void {
    console.error('Library: page header render failed');
    root.empty();
    root.createDiv({cls:'library-header-error',text:'Library couldn’t draw this header · reopen the note to try again'});
}

export type HeaderMount = {
    revision?: Exclude<ReturnType<typeof beginArticleBookHeader>, null>;
    current: () => boolean;
    dateCurrent: () => boolean;
};

/** Keep the synchronous skeleton, menu registry and owner registration here. Start loading
 * the renderer alongside page data. A retired request can neither paint nor report a failure. */
export async function mountPageHeader(root:HTMLElement,file:TFile,scope:Component,deps:HeaderDeps):Promise<void> {
 const revision=deps.articleBook&&/^Library\/(?:Articles|Books)\//u.test(file.path)?beginArticleBookHeader(scope,file):undefined;
 if(revision===null)return;
 if(revision)scope=revision.scope;
 const {app}=deps;
 retireHeader.get(root)?.();
 headerLooks.get(root)?.();
 let dateAlive=true, owner:Component|undefined;
 const retire=()=>{
  dateAlive=false;
  if(retireHeader.get(root)===retire)retireHeader.delete(root);
  owner?.unload();owner=undefined;
 };
 retireHeader.set(root,retire);
 scope.register(retire);
 const datePath=file.path;
 const dateCurrent=()=>dateAlive&&root.isConnected&&file.path===datePath&&app.vault.getFileByPath(datePath)===file;

 root.empty();root.addClass('library-header','library-ui');



 const declared=stringValue(app.metadataCache.getFileCache(file)?.frontmatter?.Type??'').trim().toLowerCase();

 if(declared==='podcast-episode')root.createDiv({cls:'lh-sk-title'}).createDiv({cls:'lh-sk-line'});
 if(Platform.isMobile&&!/playlist/iu.test(declared))root.createDiv({cls:'lh-sk-crumbs'}).createDiv({cls:'lh-sk-line'});
 const skeleton=root.createDiv({cls:'library-header-skeleton'});skeleton.createDiv({cls:'lh-sk-cover'});const skl=skeleton.createDiv({cls:'lh-sk-lines'});for(const w of [60,40,30])skl.createDiv({cls:'lh-sk-line'}).style.setProperty('width',`${w}%`);skeleton.createDiv({cls:'lh-sk-chips'});skeleton.createDiv({cls:'lh-sk-actions'});
 const connected=root.isConnected, doc=root.ownerDocument;
 const current=()=>dateAlive&&(!revision||revision.valid())&&root.ownerDocument===doc&&(!connected||root.isConnected)
    &&file.path===datePath&&app.vault.getFileByPath(datePath)===file;
 const waiting=()=>skeleton.parentElement===root&&current();
 let ready: [Awaited<ReturnType<HeaderDeps['pages']>>, typeof import('./page-header')];
 try {ready=await Promise.all([deps.pages(),import('./page-header')]);}
 catch(error){if(waiting())throw error;return;}
 if(!waiting())return;
 const [model,renderer]=ready;
 // A root can be repurposed before its surrounding pane closes. Retire its
 // entire render, including Work playlist subscriptions and replacement rows.
 owner=new Component();owner.load();
 try{await renderer.renderPageHeader(root,file,owner,deps,model,{revision,current,dateCurrent});}
 catch(error){retire();throw error;}
}
