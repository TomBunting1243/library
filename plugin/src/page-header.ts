import {bindPlaylistHeader,unchangedPlaylistHeader} from './playlist-header-lifetime';
import {gradeSnapshot, titleGrade, type GradeSnapshot} from './title-grade';
import {bookPagePercent} from './book-progress-model';
import {scrollLibraryElement} from './motion-runtime';
import {showFailure} from './failure-notice';
import {movieViewCount} from './watch-dates';
import {movieVersion,recordMovieTable} from './movie-log-label';
import {hasMovieWatchTable} from './movie-folder-log-plan';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';
import {bindMovieDisplay} from './movie-display-integrity';
import {linkMovieGenres, type MovieGenreOpener} from './movie-genre';
import {renderFieldSummary, notASummary} from './page-rhythm';
import {holdHeight, type BlockHeights} from './view-shim';
import {fullDocumentLink} from './article-book-document';
import {enableMenuSwipe} from './mobile-sheet';
import type {ArticleBookMount} from './article-book-ui';
import {chooseMediaStatus,isActiveGameMove,actionMenus,headerLooks,externalLinks,headerStatusChoices,MEDIUM,type HeaderMount} from './page-header-entry';
export {externalLinks,headerFailed,headerStatusChoices,hasPageActions,openPageActions,mountPageHeader} from './page-header-entry';
import {EditorView} from '@codemirror/view';
import {editorViewOf} from './host-seams';
import {bindFinishDate} from './finish-date-state';
import {episodeLead,episodeName,episodeSequence,guideDuration,guideStill,isUpNext,mainStoryHours,recordFacts,type MediaGuide} from './media-record';
import {linkEnabled, type LinkMedium} from './header-links';
import type {LibrarySettings} from './settings';
import {openEpisodeDetail} from './episode-detail';
import {tvToday} from './tv-writer-core';
import {tvSeasonIsComplete, type Episode, type ShowProgress} from './tv-model';
import {tvIdentity} from './tv-schema';
import {pageGroups} from './note-page-actions';
import {longPress} from './tv-page-widgets';
import type {ArtRole} from './art-model';
import {sameNoteText} from './note-bom';
import {playlistDirectory,playlistSourceRoot} from './playlist-source';
import {capturePlaylistWrite,isCustomPlaylist,type PlaylistWriteScope} from './playlist-write-scope';
import {type ProductionEdits} from './production-edits';
import {statusToneOf} from './status-tone';
import {platformName} from './game-links';
import {Menu,Notice,Platform,setIcon,MarkdownView,type App,type Component,type TFile} from 'obsidian';
import {GRADES,names as mediaNames,percent} from './media-lens-schemas';
import {headerSearch,type SearchField} from './header-search';
import {displayDate,displayGrade,displayStatus,episodeAct,gradeOffered} from './display-format';
import {stringValue} from './lens';
import {playlistRows,reviewTitlePlaylist,toggledPlaylists} from './production-playlists';
import {noteDates,chipWhen,type NoteDates} from './header-dates';
import {crumbChain,type Crumb} from './header-crumbs';
import {parseGameRuns,type GameRun} from './game-edits';
import {quickNoteCalloutOf} from './note-callouts';
import {captureQuickNoteOwner,openQuickNote} from './quick-note-modal';
import {QuickNoteCalloutLocationError} from './quick-note-range';
import {linkName,referenceTargets} from './reference-tally';
import type {NameSource} from './reference-page';
import type {NameState,ReferenceNames} from './reference-names';
import {appendCopyMenu, copySource, countWords} from './copy-list';
import {currentPlaylistOrder, isWorkPlaylist, playlistCopyFiles, playlistMemberMedium, playlistOrderLabel, playlistSorts, playlistState} from './playlist-model';
import {addPlaylistTitle, playlistMenuOwner, canCompletePlaylist, playlistPageIssue, playlistAddMedium, mountPlaylistList, orderPlaylist, setPlaylistCompleted, canAddPlaylistTitles, configuredGamePlaylistFolder, playlistTarget, watchPlaylist} from './playlist-page';
import {bindPlaylistPage, playlistChanged, editablePlaylist, openPlaylistAction, playlistSaveFailure, requireMovieOpening} from './playlist-movie-actions';
import type {HiddenStore} from './hidden-store';
import {undoToast} from './undo-toast';
import {Component as PlaylistScope} from 'obsidian';
import {readTranscript,transcriptTool,type TranscriptWrite} from './plays-transcript';
import {keyOf, type SlotboxIndex} from './slotbox-note';
import {openHighlightPicker} from './slotbox-control';
import {applyTvState,tvProgress,type TvEpisode,type TvProgress} from './tv-state';




export type Kind='movie'|'tv-show'|'tv-season'|'tv-episode'|'book'|'game'|'article'|'podcast'|'podcast-show'|'youtube-channel'|'podcast-episode'|'youtube-video'|'playlist';

const PLAYS:ReadonlySet<string>=new Set(['podcast-show','youtube-channel','podcast-episode','youtube-video']);

const MARKS_ONLY:ReadonlySet<string>=new Set(['podcast-episode','youtube-video']);
type Linked={text:string;link?:string;url?:string;find?:(host:HTMLElement,icon:boolean)=>void};
type FM=Record<string,unknown>;
interface PagesRuntime {
 sourceOf(f:TFile):TFile;kindOf(f:TFile):string;fmOf(f:TFile):FM;names(v:unknown):string[];year(v:unknown):string;runtimeText(v:unknown):string;
 coverCandidates(f:TFile):string[];showOf(f:TFile):TFile|null;seasonsOf(f:TFile):TFile[];seasonNumber(f:TFile):number;seasonOfEpisode(f:TFile):TFile|null;
 episodeNumberOf(f:TFile):number;episodesOf(f:TFile):Promise<Episode[]>;
 showProgress(f:TFile):Promise<unknown>;isAired(e:unknown):boolean;isPreview(f:TFile):boolean;previewIndex():Map<string,TFile>;clean(v:unknown):string;open(target:TFile,from:TFile):void;formatDate(v:unknown):string;
}
interface TvState {progress(p:unknown,M:PagesRuntime,f:TFile):ShowProgress;apply<T>(eps:T[],M:PagesRuntime,f:TFile):T[];}

const TV:TvState={progress:(p,M,f)=>tvProgress(p as TvProgress,M,f) as unknown as ReturnType<TvState['progress']>,apply:(eps,M,f)=>applyTvState(eps as TvEpisode[],M,f) as typeof eps};
export interface HeaderActions {
 bindWatchEpisode?(file:TFile,season:TFile|undefined,episode:Partial<import('./tv-model').Episode>,
  current:()=>boolean,show?:TFile):(()=>Promise<unknown>)|undefined;
 /** Bind a named TV action to the exact episode represented at draw time. */
 bindTvEpisode?(action:'continue'|'review-next',file:TFile,season:TFile|undefined,
  episode:Partial<import('./tv-model').Episode>,current:()=>boolean):()=>Promise<unknown>;
 moveActiveGame?:(file:TFile,destination:string)=>Promise<unknown>;
 setStatus(file:TFile,value:string):Promise<unknown>;rate(file:TFile,grade:string|undefined,shownGrade?:string,expected?:GradeSnapshot):Promise<unknown>;log(file:TFile):Promise<unknown>;
 tv(action:string,file:TFile,current?:()=>boolean):Promise<unknown>;change(file:TFile,edit:(fm:FM)=>void,label:string):Promise<unknown>;addToPlaylist(file:TFile):Promise<unknown>;deleteNote(file:TFile):void;
 noteControls(file:TFile,mode:'note'|'progress'|'finish'|'reread',invoking?:HTMLElement):Promise<unknown>;game(file:TFile,mode:'session'|'start'):Promise<unknown>;

 quickNote?:(file:TFile,value:string,before?:string,runtimeActive?:()=>boolean)=>Promise<unknown>;
 /** A scoped episode can toggle its own Favourite without granting a general patch. */
 favorite?:(file:TFile,on:boolean)=>Promise<unknown>;
 /** An opted-in Book bridge owns its own action snapshots and must survive Quick Note decoration. */
 scopedBook?:true;
 /** Personal edits only. No general change, deletion, logging or membership privileges. */
 folderPersonal?:import('./folder-personal').FolderPersonal;
 finishDate?:(file:TFile)=>import('./change-finish-date').FinishDateAccess;
 tvPlaylistRoot?:string;
 playlistMembership?:(file:TFile,playlist:TFile,on:boolean)=>Promise<unknown>;
 /** Production movie routes (G8 rule C/B): existing local commands. */
 stills?:(file:TFile)=>Promise<unknown>;updateInfo?:(file:TFile)=>Promise<unknown>;

 platform?:(file:TFile,name?:string)=>Promise<unknown>;platformChoices?:(file:TFile)=>string[];

 playthrough?:(file:TFile,action:'finish'|'dates'|'abandon'|'discard')=>Promise<unknown>;
 /** Feature scout 5: the title leaves "in progress" for this status with no sheet (a game's playthrough ends in its history). `edits` lets the caller paint the one toast. */
 shelve?:(file:TFile,status:string,edits?:ProductionEdits)=>Promise<unknown>;
 /** G8 bridge: false hides a capability on this kind (no silent no-ops). Absent means everything is supported (previews). */
 supports?(name:string,kind:string,namedEpisode?:boolean):boolean;

 reviewed?(file:TFile,value:boolean):Promise<unknown>;

 transcript?:TranscriptWrite;
}
/** The native mode toggle already owns book-open and pencil. */
export function viewHeaderIcon(primary:{icon:string;text:string}):string{return primary.text==='Open in Reader'?'external-link':primary.icon==='book-open'?'book-marked':primary.icon;}
export interface HeaderDeps {
 openLens?:(query:string,from:TFile)=>void;
 /** External selected Movie/Game display. No editor or legacy actions. */
 displayCurrent?:()=>boolean;
 bindDisplayOwner?(current:()=>boolean):void;
 movieGenre?:MovieGenreOpener;
 bindAppearance?(root:HTMLElement):(()=>void)|undefined;
 bindTitle?(root:HTMLElement, update:(settings:LibrarySettings)=>void):(()=>void)|undefined;
 allowDelete?:boolean;heights?:BlockHeights;articleBook?:ArticleBookMount;app:App;slotbox?:SlotboxIndex;chooseArt?(file:TFile,kind:string,role:ArtRole):Promise<boolean>;playlist?:Pick<import('./playlist-page').PlaylistPageDeps,'active'|'register'|'providers'|'openAdd'|'readMovieFolders'|'readBookFolders'|'readGameFolders'>&{sorted:HiddenStore;edits:ProductionEdits;quickSheet(file:TFile):void;ready():void};nextAiring?(file:TFile):string;pages():Promise<PagesRuntime>;images:{display(v:unknown,kind:'banner'|'cover',path:string):string|null};actions:HeaderActions;studio?(file:TFile):{name:string;label:string}|null;awardFact?(file:TFile):{text:string;link:string}|null;/**/references?:ReferenceNames;}



export function podcastsLink(...links:readonly unknown[]):string{for(const link of links){const path=/^https:\/\/podcasts\.apple\.com\/(\S+)$/u.exec(stringValue(link??'').trim())?.[1];if(path)return 'podcasts://podcasts.apple.com/'+path;}return 'podcasts://';}
export function readerUrl(fm:Record<string,unknown>):string{const id=stringValue(fm['Readwise Document ID']??'').trim();return /^[a-z0-9]{20,40}$/iu.test(id)?'https://read.readwise.io/read/'+id:'';}
const ICON:Record<Kind,string>={playlist:'list-ordered',movie:'film','tv-show':'tv','tv-season':'tv','tv-episode':'tv',book:'book-open',game:'gamepad-2',article:'file-text',podcast:'mic','podcast-show':'podcast','youtube-channel':'youtube','podcast-episode':'podcast','youtube-video':'youtube'};
const tone=statusToneOf;
const cleanTitle=(v:unknown,f:TFile)=>stringValue(v??f.basename).replace(/\s*\(Folio\)\s*$/u,'').replace(/\s*\(\d{4}\)\s*$/u,'');

/** A frontmatter value as linked names: wikilinks keep their target; plain names link when a note exists. */
export function linkedNames(app:App,value:unknown,limit=3,literal=false):Linked[] {
 const raw=(Array.isArray(value)?value:value==null||value===''?[]:[value]).map(v=>stringValue(v)).flatMap(v=>literal?[v]:v.split(/,\s*(?![^[]*\]\])/u)).filter(Boolean);
 return raw.slice(0,limit).map(entry=>{const m=/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/u.exec(entry.trim());if(m)return {text:(m[2]??m[1].split('/').pop()??m[1]).trim(),link:m[1]};
  const name=literal?entry.trim():entry.replace(/^"|"$/gu,'').trim(),file=app.metadataCache.getFirstLinkpathDest(name,'');return file?{text:name,link:file.path.replace(/\.md$/u,'')}:{text:name};});
}


export function showYears(aired:string,ended:string,lastAired:string,airing:string,today=new Date()):string {
 const last=/^\d{4}-\d{2}-\d{2}/u.test(lastAired)?new Date(lastAired.slice(0,10)+'T00:00:00'):null;
 const finished=/^(?:ended|cancelled|canceled)$/iu.test(airing.trim());
 const live=!finished&&(/returning|in production|continuing/iu.test(airing)||Boolean(last&&last<=today&&today.getTime()-last.getTime()<120*864e5));
 if(live)return `${aired}–present`;
 return ended&&ended!==aired&&!(last&&last>today)?`${aired}–${ended}`:aired;
}
export function latestAired(progress:{seasons:ReadonlyArray<{episodes:ReadonlyArray<{aired:string}>}>},today=new Date()):string {
 const now=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;let best='';
 for(const season of progress.seasons)for(const ep of season.episodes)if(/^\d{4}-\d{2}-\d{2}$/u.test(ep.aired)&&ep.aired<=now&&ep.aired>best)best=ep.aired;
 return best;
}
/** Use the same first ungraded watch for the label and the click. */
type TvHistory={seasons:ReadonlyArray<{season?:TFile;episodes:ReadonlyArray<Partial<import('./tv-model').Episode>&{code:string}>}>};
function firstUngraded(progress:TvHistory) {
 for(const {season,episodes} of progress.seasons)for(const episode of episodes)if(episode.watched&&!episode.grade)return {season,episode};
 return null;
}
const spacedCode=(code:string)=>code.replace(/^S0?(\d+)E0?(\d+)$/u,'S$1 E$2');
export function unreviewedCode(progress:TvHistory):string {return spacedCode(firstUngraded(progress)?.episode.code??'');}
/** Scores the note already carries, in a fixed order: Rotten Tomatoes for films, Metacritic and IGDB for games. */
export function headerScores(kind:Kind,fm:FM):Array<{label:string;value:string}> {
 const value=(v:unknown)=>{const t=stringValue(Array.isArray(v)?v[0]:v??'').trim();return /^\d+(?:\.\d+)?%?$/u.test(t)?t:'';};
 const out:Array<{label:string;value:string}>=[];
 if(kind==='movie'){const rt=percent(fm['Rotten Tomatoes']);if(rt!==null)out.push({label:'Rotten Tomatoes',value:rt+'%'});}
 if(kind==='game'){const mc=value(fm['Metacritic Rating']??fm.Metacritic),ig=value(fm['IGDB Rating']);if(mc)out.push({label:'Metacritic',value:String(Math.round(Number(mc.replace('%',''))))});if(ig)out.push({label:'IGDB',value:String(Math.round(Number(ig.replace('%',''))))});}
 return out;
}
/** Folio motion: a cover that still has to load fades in (200ms); one already in the cache simply appears. */
function fadeIn(img:HTMLImageElement,active:()=>boolean=()=>true):void {if(!active()||img.complete&&img.naturalWidth)return;img.addClass('is-loading');const done=()=>{if(active())img.removeClass('is-loading');};img.addEventListener('load',done,{once:true});img.addEventListener('error',done,{once:true});}
function renderLinked(el:HTMLElement,app:App,items:Linked[],from:string):void {
 items.forEach((item,i)=>{if(i)el.appendText(', ');
  if(item.link){const a=el.createEl('a',{cls:'internal-link',text:item.text,attr:{href:item.link,'data-href':item.link}});a.addEventListener('click',e=>{e.preventDefault();if(item.find&&!app.metadataCache.getFirstLinkpathDest(item.link!,from))return;void app.workspace.openLinkText(item.link!,from,e.metaKey||e.ctrlKey);});a.addEventListener('mouseover',e=>app.workspace.trigger('hover-link',{event:e,source:'preview',hoverParent:el,targetEl:a,linktext:item.link,sourcePath:from}));}
  else if(item.url)el.createEl('a',{cls:'external-link',text:item.text,attr:{href:item.url,target:'_blank',rel:'noopener'}});
  else if(!item.find)el.appendText(item.text);
  item.find?.(el,Boolean(item.link));});
}
function renderByline(host:HTMLElement,app:App,items:Linked[],from:string,book:boolean):void {
 const credits=items.filter(item=>item.text.trim());
 if(!credits.length)return;
 const line=host.createDiv({cls:'lh-record-byline'});
 if(book&&credits.length>1)line.addClass('is-multi-author');
 if(credits.length>1||credits.some(item=>item.link&&item.find||item.text.length>16))line.addClass('is-wide-credit');
 credits.forEach((item,index)=>{
  const person=line.createSpan({cls:'lh-credit'});
  if(item.link||item.url||item.find)renderLinked(person,app,[item],from);
  else person.createSpan({text:item.text});
  if(index<credits.length-1)person.createSpan({cls:'lh-credit-separator',text:', '});
 });
}
function nameHeaderAction(button: HTMLElement, name: string): void {
 button.setAttribute('aria-label', name);
 button.setAttribute('title', name);
}


function renderChain(root:HTMLElement,app:App,chain:Crumb[],from:string):void {
 const nav=root.createEl('nav',{cls:'library-header-crumbs',attr:{'aria-label':'Library navigation'}});
 // Obsidian turns aria-label into pointer tooltips, even on a navigation landmark.
 nav.style.setProperty('--no-tooltip','true');
 chain.forEach((crumb,i)=>{if(i)nav.createSpan({cls:'lh-sep',text:'›'});const item=nav.createSpan({cls:'lh-crumb'+(crumb.shrinks?' is-name':'')}),link=crumb.link;
  if(!link){item.createSpan({cls:'lh-crumb-label',text:crumb.text});return;}
  const a=item.createEl('a',{cls:'internal-link',attr:{href:link,'data-href':link}});a.createSpan({cls:'lh-crumb-label',text:crumb.text});a.addEventListener('click',e=>{e.preventDefault();void app.workspace.openLinkText(link,from,false);});});
}

export function platformIcon(name:string):string {return /\b(?:pc|mac|macos|linux|windows|steam ?os)\b/iu.test(name)?'monitor':/\b(?:ios|iphone|ipad|android)\b/iu.test(name)?'smartphone':'gamepad-2';}
type CachePos={position:{start:{line:number}}};
/** The embeds under one heading (until the next heading of its level or higher), as link targets in note order. */
export function sectionEmbeds(headings:ReadonlyArray<CachePos&{heading:string;level:number}>,embeds:ReadonlyArray<CachePos&{link:string}>,name:string):string[] {
 const matches=headings.filter(h=>h.level===2&&h.heading===name);if(matches.length!==1)return [];
 const at=headings.indexOf(matches[0]);
 const start=headings[at].position.start.line,next=headings.slice(at+1).find(h=>h.level<=headings[at].level),end=next?next.position.start.line:Infinity;
 return embeds.filter(e=>e.position.start.line>start&&e.position.start.line<end).sort((a,b)=>a.position.start.line-b.position.start.line).map(e=>e.link);
}
type CacheSection={type:string;position:{start:{line:number}}};
/** Marks each line's first fact as the header takes its width, so a wrapped line doesn't start with a dot. Resize callbacks run
 *  before paint. */
function markFactLines(factEl:HTMLElement,scope:Component):void{
 const mark=()=>{let top=NaN;for(const fact of Array.from(factEl.children)){const y=(fact as HTMLElement).offsetTop;fact.classList.toggle('is-line-start',y!==top);top=y;}};
 if(typeof ResizeObserver==='undefined'){mark();return;}
 const observer=new ResizeObserver(mark);observer.observe(factEl);scope.register(()=>observer.disconnect());
}


export function hasQuickNote(headings:ReadonlyArray<CachePos&{heading:string;level:number}>,sections:ReadonlyArray<CacheSection>,text='',legacyValue:unknown=''):boolean {
 if(typeof legacyValue==='string'&&legacyValue.trim())return true;
 try{const callout=quickNoteCalloutOf(text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u,''));if(callout)return Boolean(callout.value.trim());}catch{return true;}
 const at=headings.find(h=>h.level===2&&h.heading.trim()==='Quick note');if(!at)return false;const start=at.position.start.line;
 const after=sections.filter(x=>x.position.start.line>start).sort((a,b)=>a.position.start.line-b.position.start.line);
 return after.length>0&&!['heading','thematicBreak'].includes(after[0].type);
}


export function pageActionsPosition(anchor:Pick<DOMRect,'left'|'top'|'bottom'>,contentTop?:number):{x:number;y:number} {return {x:anchor.left,y:contentTop!==undefined&&anchor.top<contentTop?contentTop+8:anchor.bottom+4};}
const showMenu=(menu:Menu,_event:MouseEvent|undefined,anchor:HTMLElement,contentTop?:number)=>{menu.showAtPosition(pageActionsPosition(anchor.getBoundingClientRect(),contentTop),anchor.ownerDocument);};

// Automatic replacement prepares a second header before retiring the first.
// Only remove a frame role after the last owner has gone.
const frameRoles = {book: new WeakMap<HTMLElement, number>(), article: new WeakMap<HTMLElement, number>()};
function frameRole(root: HTMLElement, scope: Component, kind: 'book' | 'article') {
    const frame = root.closest<HTMLElement>('.markdown-reading-view,.markdown-source-view');
    const cls = 'library-kind-' + kind, owners = frameRoles[kind];
    if (!frame || (!owners.has(frame) && frame.classList.contains(cls))) return;
    owners.set(frame, (owners.get(frame) ?? 0) + 1);
    frame.addClass(cls);
    scope.register(() => {
        const remaining = (owners.get(frame) ?? 1) - 1;
        if (remaining) owners.set(frame, remaining);
        else {owners.delete(frame); frame.removeClass(cls);}
    });
}

const sourceMarks: Record<string, string> = {
    'Rotten Tomatoes': 'RT', Metacritic: 'MC', Wikipedia: 'W', 'Open Library': 'OL',
    Goodreads: 'g', Letterboxd: 'Lb', IGDB: 'IG', TMDB: 'TM', IMDb: 'IMDb',
};

/** Keep external anchors and their focus stable across preference changes. */
function linkRow(row: HTMLElement, medium: LinkMedium) {
    const links = Array.from(row.children, node => ({node: node as HTMLElement, name: node.textContent}));
    const glyph = row.createSpan({attr: {'aria-hidden': 'true'}});
    setIcon(glyph, 'link-2');
    let icons: boolean | undefined;
    return (settings: Partial<LibrarySettings>) => {
        const compact = !!settings.linkIcons;
        row.toggleClass('is-icon-links', compact);
        let next: HTMLElement | null = null;
        for (let i = links.length - 1; i >= 0; i--) {
            const {node, name} = links[i];
            if (compact !== icons) {
                if (compact) {
                    node.empty();
                    node.setAttribute('aria-label', name);
                    const icon = node.createSpan({cls: 'lh-link-icon', attr: {'aria-hidden':'true'}});
                    icon.createSpan({text: sourceMarks[name] ?? name});
                } else if (icons) {
                    node.removeAttribute('aria-label');
                    node.setText(name);
                }
            }
            if (!linkEnabled(settings, medium, name)) {node.remove(); continue;}
            if (node.parentElement !== row) row.insertBefore(node, next);
            next = node;
        }
        if (compact || !next) glyph.remove();
        else if (row.firstElementChild !== glyph) row.prepend(glyph);
        row.hidden = !next;
        icons = compact;
    };
}

function bindHeaderLook(root: HTMLElement, scope: Component, kind: Kind, deps: HeaderDeps, update?: (settings:LibrarySettings)=>void): void {
    if (!MEDIUM[kind] && kind !== 'tv-season' && kind !== 'tv-episode' && kind !== 'playlist') return;
    const unbind = deps.bindAppearance?.(root);
    if (!unbind) return;
    const releaseTitle = update ? deps.bindTitle?.(root, update) : undefined;
    const panel = kind !== 'movie' && !root.classList.contains('library-title-panel');
    const marker = 'data-library-header-kind';
    const original = root.getAttribute(marker);
    const release = () => {
        if (headerLooks.get(root) !== release) return;
        headerLooks.delete(root);
        releaseTitle?.();
        if (panel) root.removeClass('library-title-panel');
        if (root.getAttribute(marker) === kind) {
            if (original === null) root.removeAttribute(marker);
            else root.setAttribute(marker, original);
        }
        unbind();
    };
    headerLooks.set(root, release);
    scope.register(release);
    if (panel) root.addClass('library-title-panel');
    root.setAttribute(marker, kind);
}
/** Invoked only after the original host and page model have survived both waits. */
export async function renderPageHeader(root:HTMLElement,file:TFile,scope:Component,deps:HeaderDeps,M:PagesRuntime,
 {revision,current,dateCurrent}:HeaderMount):Promise<void> {
 const {app,actions,displayCurrent}=deps;
 if(displayCurrent){
  const mounted=current;
  current=()=>mounted()&&displayCurrent();
  if(!current())return;
 }
 const kind=M.kindOf(file) as Kind,fm=M.fmOf(file),source=M.sourceOf(file);
 const bookCanReread=kind==='book'&&!M.isPreview?.(file)&&(!actions.supports||actions.supports('note:reread','book'));
 if(kind==='article'||kind==='book')frameRole(root,scope,kind);
 if(kind==='playlist'){
  if(!isWorkPlaylist(fm,file.path)||!deps.playlist){root.empty();root.removeClass('library-header','library-ui');return;}
  await mountWorkPlaylistHeader(root,file,scope,deps,M,current);return;
 }
 const references=kind==='article'?deps.references?.forHeader(file.path):undefined;
 if(!ICON[kind]){root.empty();root.removeClass('library-header','library-ui');return;}
 const title=kind==='tv-season'?`Season ${M.seasonNumber(source)}`:kind==='tv-episode'?stringValue(fm.Title??file.basename).replace(/^.* - S\d+E\d+ - /u,'').replace(/\s*\(Folio\)$/u,''):cleanTitle(fm.Title,file);
 const year=kind==='movie'?M.year(fm.Year??fm['Release Date']):kind==='tv-show'?M.year(fm['First Aired']??fm['First Air Date']):kind==='book'?M.year(fm['Publish Year']??fm['Release Date']):kind==='game'?M.year(fm['Release Year']??fm['Release Date']):'';
 const readStatus=(fields:FM)=>stringValue(fields.Status??'').replace(/[*"]/gu,'').split('·')[0].trim();
 const status=readStatus(fm),grade=titleGrade(fm),gradeFields=gradeSnapshot(app,file,kind); // legacy notes carry Rating: 0 or a number; only a letter grade shows
 const medium=MEDIUM[kind];
 const searchable=(key:SearchField,text:string,value:unknown=text):Linked=>{
  const item:Linked={text};
  const search=medium&&deps.openLens&&text&&headerSearch(medium,key,value);
  if(search)item.find=(host,icon)=>{
   const button=host.createEl('button',{cls:'lh-find'+(icon?' is-icon':''),attr:{type:'button','aria-label':search.label,title:search.label}});
   if(icon)setIcon(button,'search');else button.setText(text);
   button.addEventListener('click',()=>{
    if(!current())return;
    button.focus({preventScroll:true});
    deps.openLens?.(search.query(),file);
   });
  };
  return item;
 };
 const credit=(key:SearchField,value:unknown,limit:number)=>linkedNames(app,value,limit,key==='developer'||Array.isArray(value)).map(item=>{
  const result=searchable(key,item.text);
  if(item.link&&(!result.find||app.metadataCache.getFirstLinkpathDest(item.link,file.path)))result.link=item.link;
  return result;
 });
 const renderFact=(host:HTMLElement,item:Linked)=>{if(item.find)item.find(host,false);else host.setText(item.text);};

 const guide:MediaGuide={};let series:FM|undefined,seriesFile:TFile|undefined;
 const tv=kind.startsWith('tv-');
 let position='',seasonYear='',toReview:ReturnType<typeof firstUngraded>=null,legacyLength='';
 let seasonDone=false;const facts:Array<Linked[]|string|{genres:string}|{studio:{name:string;label:string}}|{names:NameFact[]}>=[];let primary:{icon:string;text:string;run:()=>unknown}|null=null;let linkOut:{label:string;url:string}|null=null;let progress:{value:number;total:number;label:string;compact?:string}|null=null;let dates:NoteDates={start:'',end:''};let nav:{prev?:TFile|null;next?:TFile|null;prevLabel?:string;nextLabel?:string}|null=null;const crumbs:Linked[]=[];
 if(kind==='movie'||kind==='book')dates=noteDates(kind,fm);
 if(kind==='movie'){const runtime=M.runtimeText(fm.Runtime),studio=deps.studio?.(file)??null,award=deps.awardFact?.(source)??null,genres=M.names(fm.Genres).slice(0,2).join(', ');facts.push(credit('director',fm.Director,2),studio?{studio}:'',runtime?[searchable('runtime',runtime,fm.Runtime)]:[],genres?{genres}:'',award?[award]:'');primary={icon:'check-circle',text:status==='Completed'||movieViewCount(fm)>0?'Log rewatch…':'Log watch…',run:()=>actions.log(file)};}
 else if(kind==='tv-show'){const aired=M.year(fm['First Aired']??fm['First Air Date']),seasons=M.seasonsOf(source).length||Number(fm['Total Seasons'])||0;
  const raw=await M.showProgress(source),state=TV.progress(raw,M,file);
  toReview=firstUngraded(raw as TvHistory);
  guide.next=state.next;
  guide.season=state.next?.season;
  if(guide.season)guide.siblings=state.seasons.find(entry=>entry.season===guide.season)?.episodes;

  dates=noteDates(kind,fm,{episodes:((raw as {seasons?:Array<{episodes:Array<{watchedDate?:string}>}>}).seasons??[]).flatMap(s=>s.episodes)});
  // The last aired date: the note's, or else the latest aired episode the seasons list.
  const lastAired=stringValue(fm['Last Aired']??'')||latestAired(raw as Parameters<typeof latestAired>[0]),ended=lastAired.slice(0,4);
  const years=aired?showYears(aired,ended,lastAired,stringValue(fm['Airing Status']??'')):'';
  facts.push(credit('creator',fm['Created By'],2),credit('network',fm.Network,1),years&&years===aired?[searchable('year',aired)]:years,seasons?`${seasons} season${seasons===1?'':'s'}`:'',deps.nextAiring?.(file)??'');if(state.total)progress={value:state.watched,total:state.total,label:`${state.watched} of ${state.total} watched`};
  if(state.next){
   const next=state.next,parts=/^S(\d+)E(\d+)$/u.exec(next.code);
   const label=parts?episodeAct(Boolean(state.watched),Number(parts[1]),Number(parts[2])):`${state.watched?'Continue':'Start'} ${next.code}`;
   primary={icon:'play',text:label,run:actions.bindTvEpisode?.('continue',file,next.season,next,current)??(()=>actions.tv('continue',file))};
  }else if(/^(?:Watching|Rewatching)$/u.test(status)&&state.total>0&&state.watched>=state.total){
   primary={icon:'check-circle',text:'Mark finished',run:()=>actions.setStatus(file,'Completed')};
  }else if(toReview){
   const {season,episode}=toReview;guide.review=episode;
   primary={icon:'notebook-pen',text:`Review ${spacedCode(episode.code)}…`,run:actions.bindTvEpisode?.('review-next',file,season,episode,current)??(()=>actions.tv('review-next',file))};
  }
 }
 else if(kind==='tv-season'){const show=M.showOf(file);if(show){seriesFile=show;series=M.fmOf(show);crumbs.push({text:cleanTitle(series.Title,show),link:show.path.replace(/\.md$/u,'')});}
  const eps=TV.apply(await M.episodesOf(source),M,file),watched=eps.filter(e=>e.watched).length;dates=noteDates(kind,fm,{episodes:eps});
  seasonYear=M.year(fm.Aired??fm['Date Aired'])||'';
  facts.push(seasonYear,eps.length?`${eps.length} episode${eps.length===1?'':'s'}`:'');
  if(eps.length)progress={value:watched,total:eps.length,label:`${watched} of ${eps.length} watched`};

  seasonDone=tvSeasonIsComplete(fm);
  // A Completed or Abandoned season keeps today's primary: its episodes are often untracked, so "next" would be wrong.
  const next=typeof actions.supports==='function'&&!seasonDone&&status!=='Abandoned'?eps.find(e=>!e.watched&&M.isAired(e)):undefined;
  guide.episodes=eps;guide.next=next;guide.season=file;guide.siblings=eps;
  if(next)primary={icon:'notebook-pen',text:`Review ${spacedCode(next.code)}…`,run:actions.bindTvEpisode?.('review-next',file,file,next,current)??(()=>actions.tv('review-next',file))};


  else if(seasonDone&&!grade&&actions.supports?.('tv:season-finish',kind))primary={icon:'check-check',text:'Finish season…',run:()=>actions.tv('season-finish',file)};
  else if(!seasonDone)primary={icon:'check-check',text:'Mark season watched…',run:()=>actions.tv('season-watched',file)};}
 else if(kind==='tv-episode'){const show=M.showOf(file),season=M.seasonOfEpisode(source);if(show){seriesFile=show;series=M.fmOf(show);crumbs.push({text:cleanTitle(series.Title,show),link:show.path.replace(/\.md$/u,'')});}if(season)crumbs.push({text:`Season ${M.seasonNumber(season)}`,link:season.path.replace(/\.md$/u,'')});

  const n=M.episodeNumberOf(source),eps=season?TV.apply(await M.episodesOf(season),M,file):[],me=eps.find(e=>e.n===n);facts.push(me?.aired?M.formatDate(me.aired):'',(typeof M.runtimeText==='function'?M.runtimeText(fm.Runtime):'')||stringValue(me?.runtime??''));
  guide.season=season??undefined;
  if(me?.note===file&&n>0){
   guide.current=me;guide.siblings=eps;
   if(n<=eps.length)guide.position={number:n,total:eps.length,code:me.code};
  }
  const pe=eps.find(e=>e.n===n-1),ne=eps.find(e=>e.n===n+1);nav={prev:pe?.note??null,next:ne?.note??null,
  prevLabel:pe?`${pe.code.replace(/^S0?(\d+)E0?(\d+)$/u,'S$1 E$2')} · ${pe.title}`:'',nextLabel:ne?`${ne.code.replace(/^S0?(\d+)E0?(\d+)$/u,'S$1 E$2')} · ${ne.title}`:''};
  const watched=Boolean(fm['Date Watched'])||fm.Completed===true;primary=watched?{icon:'notebook-pen',text:'Review…',run:()=>actions.tv('review',file,current)}:{icon:'check',text:'Mark watched',run:()=>actions.tv('watched',file)};}
 else if(kind==='book'){const pages=Number(fm.Pages)||0,current=Number(fm['Current Page'])||0;facts.push(credit('author',fm.Author,2),pages?`${pages} pages`:'');
  if(pages&&current&&status!=='Completed')progress={value:current,total:pages,label:`p. ${current} of ${pages}`};
  primary=status==='Completed'?(bookCanReread?{icon:'rotate-ccw',text:'Read again…',run:()=>actions.noteControls(file,'reread')}:{icon:'check-circle',text:M.isPreview?.(file)?'Log finished…':'Edit finish…',run:()=>actions.noteControls(file,'finish')}):{icon:'book-open',text:'Update progress…',run:()=>actions.noteControls(file,'progress')};}
 else if(kind==='game'){const hours=Number(fm['Time Played'])||0;
  facts.push(credit('developer',fm.Developer,1));

  const main=mainStoryHours(fm['HLTB Main']),played=`${Math.round(hours*10)/10} h`;

  let runs:GameRun[]=[];try{runs=parseGameRuns(await app.vault.cachedRead(source),fm);}catch{runs=[];}dates=noteDates(kind,fm,{runs});
  if(hours&&status==='In Progress')progress=main?{value:Math.min(hours,main),total:main,compact:`${played} played`,label:hours<main?`${played} · ~${Math.max(1,Math.round(main-hours))} h left`:`${played} of ~${Math.round(main)} h`}:{value:0,total:0,label:`${played} played`};
  else if(hours)facts.push(`${played} played`);
  if(main&&status!=='Completed'&&(status!=='In Progress'||!hours))legacyLength=`~${Math.round(main)} h`;
  primary=status==='In Progress'?{icon:'gamepad-2',text:'Log session…',run:()=>actions.game(file,'session')}:status==='Completed'?{icon:'rotate-ccw',text:'Play again…',run:()=>actions.game(file,'start')}:{icon:'play',text:'Start playing…',run:()=>actions.game(file,'start')};}
 else if(kind==='article'||kind==='podcast'){let host='';try{host=fm.URL?new URL(stringValue(fm.URL)).hostname.replace(/^www\./u,''):'';}catch{host='';}

  const read=fm['Date Last Read']?M.formatDate(fm['Date Last Read']):'';

  const heard=kind==='podcast';
  const refs=references,outlet=M.names(fm.Outlet)[0];
  facts.push(refs?{names:referenceTargets(app,file.path,fm.Author).slice(0,2).map(tap=>({text:linkName(tap),tap,source:'Author' as const}))}:linkedNames(app,fm.Author,2),refs&&outlet?{names:[{text:outlet,tap:referenceTargets(app,file.path,fm.Outlet)[0],source:'Outlet' as const}]}:outlet||host,fm['Date Published']?M.formatDate(fm['Date Published']):'',read?(heard?'Listened ':'Read ')+read:heard?'Not listened yet':'Not read yet',kind!=='article'&&fm.Favorite===true?'Favourite':'',fm.Reviewed===true?'Reviewed':'');
  const reader=readerUrl(fm);

  if(reader&&kind==='article'&&/^https?:\/\//u.test(stringValue(fm.URL??'').trim()))linkOut={label:'Original',url:stringValue(fm.URL).trim()};
  if(reader)primary={icon:'book-open',text:'Open in Reader',run:()=>window.open(reader,'_blank','noopener')};
  else if(fm.URL)primary={icon:'external-link',text:kind==='podcast'?'Listen':'Open original',run:()=>window.open(stringValue(fm.URL),'_blank','noopener')};}
 else if(kind==='podcast-episode'||kind==='youtube-video'){const heard=kind==='podcast-episode',show=linkedNames(app,fm.Show,1)[0],played=fm['Date Played']?M.formatDate(fm['Date Played']):'',position=stringValue(fm.Position??''),plays=Number(fm.Plays)||0;

  if(show)crumbs.push(show);
  facts.push(fm.Published?M.formatDate(fm.Published):'',stringValue(fm.Length??''),position?`${position} in`:played?`${heard?'Listened':'Watched'} ${played}${plays>1?` · ${plays} times`:''}`:'');


  if(heard){const showFile=show?.link?app.metadataCache.getFirstLinkpathDest(show.link,file.path):null,target=podcastsLink(fm['Apple Podcasts'],showFile?M.fmOf(showFile)['Apple Podcasts']:'');
   primary={icon:'podcast',text:'Open in Podcasts',run:()=>window.open(target)};
   const page=stringValue(fm.URL??'').trim();if(/^https?:\/\//u.test(page)&&!/^https:\/\/podcasts\.apple\.com\//u.test(page))linkOut={label:'Episode page',url:page};}
  else{const open_url=stringValue(fm.URL??'');if(open_url)primary={icon:'external-link',text:'Open on YouTube',run:()=>window.open(open_url,'_blank','noopener')};}}
 else if(PLAYS.has(kind)){const plays=Number(fm.Plays)||0,hours=Number(fm.Hours)||0,open=Number(fm['In Progress'])||0,last=fm['Last Played']?M.formatDate(fm['Last Played']):'',heard=kind==='podcast-show';

  facts.push(heard?linkedNames(app,fm.Author,1):[],plays?`${plays} ${heard?'episode':'video'}${plays===1?'':'s'}`:'',hours>=1?`${Math.round(hours)} h`:'',last?`${heard?'Listened':'Watched'} ${last}`:`Nothing ${heard?'listened to':'watched'} yet`,open?`${open} in progress`:'');
  const open_url=stringValue(fm['Apple Podcasts']??'')||stringValue(fm.URL??'');
  if(open_url)primary={icon:'external-link',text:heard?'Open in Podcasts':'Open channel',run:()=>window.open(open_url,'_blank','noopener')};}

 // Capabilities: on real notes the bridge may omit actions; omitted ones hide instead of doing nothing.
 const can=(name:string)=>!actions.supports||actions.supports(name,kind);
 const NEED:Record<string,string>={'Mark finished':'setStatus','Log watch…':'log','Log rewatch…':'log','Review next episode…':'tv:review-next','Mark season watched…':'tv:season-watched','Finish season…':'tv:season-finish','Review…':'tv:review','Mark watched':'tv:watched','Log finished…':'note:finish','Edit finish…':'note:finish','Read again…':'note:reread','Update progress…':'note:progress','Log session…':'game','Play again…':'game','Start playing…':'game'};
 const need=primary?(/^(?:Continue|Start) S\d/u.test(primary.text)?'tv:continue':/^Review S\d+ E\d+…$/u.test(primary.text)?'tv:review-next':NEED[primary.text]):undefined;
 if(primary&&need&&actions.supports&&!actions.supports(need,kind,need==='tv:review-next'&&!!actions.bindTvEpisode))primary=null;
 if(!current())return;
 // Resolve the production Movie label before painting either action. Quick note uses the same snapshot.
 let movieText:string|undefined;
 if(kind==='movie'&&primary?.text==='Log watch…'&&actions.supports
    &&(displayCurrent?actions.folderPersonal?.kind==='movie':!actions.folderPersonal&&file.path.startsWith(LEGACY_MEDIA_FOLDERS.movie+'/'))
    &&source===file&&!fm.jack_preview_of&&!M.isPreview?.(file)){
  const headings=app.metadataCache.getFileCache(file)?.headings;
  if(!headings||headings.some(h=>(h.level===2||h.level===3)&&/^(?:Rewatches|Completion History)$/u.test(h.heading.trim()))){
   const skeleton=root.querySelector('.library-header-skeleton');
   const version=movieVersion(file);
   movieText=await app.vault.cachedRead(file).catch(()=>undefined);
   if(!current()||skeleton&&skeleton.parentElement!==root)return;
   if(movieText===undefined||movieVersion(file)!==version){movieText='';primary.text='Log viewing…';}
   else{
    const watched=hasMovieWatchTable(movieText,tvToday());
    recordMovieTable(file,version,watched);
    if(watched)primary.text='Log rewatch…';
   }
  }
 }
 let preferences:Partial<LibrarySettings>={},refreshLinks:ReturnType<typeof linkRow>|undefined;
 if(!fm.jack_preview_of&&!M.isPreview?.(file))bindHeaderLook(root,scope,kind,deps,s=>{preferences=s;refreshLinks?.(s);});
 const marked=headerLooks.has(root);
 if(!marked&&legacyLength)facts.push(legacyLength);
 const rich=marked&&!root.closest('[data-library-plain],.markdown-source-view:not(.is-live-preview)');
 const next=guide.next&&!guide.next.watched&&status!=='Abandoned'&&status!=='Completed'?guide.next:null;
 const target=next??guide.current;
 // Keep the original bound action. Show opens the named episode and Season can still review it.
 // On an Episode page only a resolved, dated target may authorize a direct watch.
 if(rich&&kind==='tv-episode'&&actions.bindWatchEpisode){
  primary=target?.watched&&can('tv:review')?{icon:'notebook-pen',text:'Review…',run:()=>actions.tv('review',file,current)}:null;
 }
 const original=primary;
 if(rich&&target&&!target.watched&&!(kind==='tv-episode'&&(fm.Completed===true||fm['Date Watched']))&&actions.bindWatchEpisode){
  if(!M.isAired(target))primary=null;
  else {
   const watch=actions.bindWatchEpisode(file,guide.season,target,current,kind==='tv-show'?file:seriesFile);
   if(watch)primary={icon:'check-circle',text:'Mark '+spacedCode(target.code)+' watched',run:()=>current()&&watch()};
  }
 }
 root.empty();

 const chain=Platform.isMobile&&!displayCurrent?crumbChain(kind,rich?[]:crumbs,path=>Boolean(app.vault.getFileByPath(path))):null;


 const pageTitle=kind==='podcast-episode'?root.createEl('h1',{cls:'library-header-title is-page-title',text:title}):null;
 if(chain?.length)renderChain(root,app,chain,file.path);
 // 1 · Banner (optional; no space reserved without one).
 const ownBanner=deps.images.display(kind==='game'?(fm.Banner??fm.banner??fm.banner2??fm.display_banner):(fm.display_banner??fm.Banner??fm.banner),'banner',file.path);
 const seriesBanner=rich&&series&&seriesFile&&!ownBanner&&deps.images.display(series.display_banner??series.Banner??series.banner,'banner',seriesFile.path);
 const still=rich&&tv?guideStill(guide.current):'';
 const banner=ownBanner||still||seriesBanner;
 if(banner){const b=root.createDiv({cls:'library-header-banner'});const img=b.createEl('img',{attr:{src:banner,alt:'',decoding:'async'}});img.onerror=()=>{if(current())b.remove();};fadeIn(img,current);}


 const id=root.createDiv({cls:'library-header-id'+((kind==='tv-episode'&&!rich)||kind==='youtube-video'?' is-episode':['podcast-show','podcast-episode','youtube-channel'].includes(kind)?' is-square':'')});
 const cover=id.createDiv({cls:'library-header-cover'});
 const artFm=kind==='tv-season'?(series??fm):fm;
 const sourceId=stringValue((kind==='game'?fm['IGDB ID']:artFm.tmdb_id)??'');
 const artPoster=!actions.scopedBook&&typeof deps.chooseArt==='function'&&['movie','tv-show','tv-season','book','game'].includes(kind)&&(kind==='book'||/^[1-9]\d*$/u.test(sourceId));
 const artBanner=artPoster&&(kind==='movie'||kind==='tv-show');
 const choose=(role:ArtRole)=>{if(current())void deps.chooseArt!(file,kind,role).catch(()=>new Notice('Couldn’t open that · try again'));};
 const addArt=(menu:Menu,role:ArtRole)=>menu.addItem(item=>item.setTitle(role==='poster'?'Change poster…':'Change banner…').setIcon('image').onClick(()=>choose(role)));
 const attachArt=(element:HTMLElement,role:ArtRole)=>{
  const open=(at:{x:number;y:number})=>{const menu=new Menu();addArt(menu,role);if(role==='poster'&&artBanner&&!banner)addArt(menu,'banner');menu.showAtPosition(at);};
  element.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();open({x:event.clientX,y:event.clientY});});longPress(element,open);
 };
 if(artPoster)attachArt(cover,'poster');
 const bannerEl=root.querySelector<HTMLElement>('.library-header-banner');if(artBanner&&bannerEl)attachArt(bannerEl,'banner');

 const poster=rich&&kind==='tv-episode'?guide.season:file;
 let candidates=poster?M.coverCandidates(poster):[];
 if(seriesFile&&(rich||kind==='tv-season'&&!candidates.length))candidates=[...candidates,...M.coverCandidates(seriesFile)];
 // A chosen cover wins over provider art. An episode's cover is its still, not a season poster.
 const chosenPath=stringValue(fm.display_cover??'').replace(/^!?\[\[|\]\]$/gu,'').split('|')[0],chosen=!displayCurrent&&poster===file&&app.vault.getFileByPath(chosenPath);
 if(chosen)candidates=[app.vault.getResourcePath(chosen),...candidates];

 const typo=()=>{if(kind==='article'||kind==='podcast'){cover.remove();root.addClass('is-coverless');return;}cover.empty();cover.addClass('is-typographic');if(kind==='podcast-episode')cover.addClass('is-icon-led');cover.createDiv({cls:'lh-typo-title',text:title});if(year)cover.createDiv({cls:'lh-typo-year',text:year});setIcon(cover.createDiv({cls:'lh-typo-icon'}),ICON[kind]);};
 if(candidates.length){let i=0;const img=cover.createEl('img',{attr:{alt:'',decoding:'async'}});img.onerror=()=>{if(!current())return;if(++i<candidates.length)img.src=candidates[i];else typo();};img.src=candidates[0];fadeIn(img,current);}else typo();
 const text=id.createDiv({cls:'library-header-text'});
 if((!chain||rich)&&crumbs.length){const c=text.createDiv({cls:'library-header-crumbs'});crumbs.forEach((crumb,i)=>{if(i)c.createSpan({cls:'lh-sep',text:'›'});renderLinked(c.createSpan(),app,[crumb],file.path);});}
 if(!pageTitle){const h=text.createEl('h1',{cls:'library-header-title'+(title.length>32?' is-long':''),text:title});const displayYear=rich&&seasonYear||year;
  if(displayYear){const y=h.createSpan({cls:'library-header-year'});y.appendText(' ');renderLinked(y,app,[searchable('year',displayYear)],file.path);}if(rich)text.prepend(h);}


 const episode=episodeName(primary?guide.review:null);
 const hasFact=(f:typeof facts[number])=>Array.isArray(f)?f.length:typeof f==='object'&&'names' in f?f.names.length:Boolean(f);
 const scores=headerScores(kind,fm);
 const controls=rich?root.createDiv({cls:'lh-record-controls'}):null;
 let footer:HTMLElement|undefined;
 if(controls){
  if(kind==='movie'){
   const genres=M.names(fm.Genres).join(', ');
   facts.splice(3,1,...recordFacts(kind,fm,status),genres?{genres}:'');
  }else if(kind==='tv-show'){
   if(episode)facts.push(episode);
   if(progress)facts.push(progress.total+(progress.total===1?' episode':' episodes'));
   if(fm.Genres)facts.push(M.names(fm.Genres).join(', '));
  }else if(kind==='tv-season'){
   const date=displayDate(fm.Aired??fm['Date Aired']);
   if(date){facts.shift();facts.push(date);}
  }else if(kind==='book'){
   if(progress){facts.length=1;progress.label='Page '+progress.value+' of '+progress.total;}
   if(typeof fm.Format==='string')facts.splice(1,0,fm.Format);
  }
 }
 if(marked){
  if(kind==='tv-season'||kind==='tv-episode'){
   if(guide.episodes)facts.push(guideDuration(guide.episodes));
   if(series?.Network){
    const network=M.names(series.Network)[0]??'';
    if(controls&&kind==='tv-season')facts.unshift(network);else facts.push(network);
   }
  }else if(kind==='movie'&&!controls||kind==='book'||kind==='game'){
   if(kind==='book'&&fm.Publisher){
    // Publisher is a label, so a comma inside a scalar belongs to the name.
    const publishers=Array.isArray(fm.Publisher)?fm.Publisher:[fm.Publisher];
    facts.push([...new Set(mediaNames(publishers))].join(', '));
   }
   if(kind==='game'&&fm.Genres)facts.push(M.names(fm.Genres).slice(0,2).join(', '));
   facts.push(...recordFacts(kind,fm,status));
  }
 }
 // A missing wiki target opened with openLinkText can create a note.
 if(displayCurrent)for(const fact of facts)if(Array.isArray(fact))for(const item of fact)delete item.link;
 const byline=controls&&Array.isArray(facts[0])?facts[0]:null;
 if(byline?.length)renderByline(text,app,byline,file.path,kind==='book');
 const factEl=text.createDiv({cls:'library-header-facts'});
 const identity=marked&&tv&&kind!=='tv-show'?tvIdentity(fm,file.path):null;
 if(kind==='tv-episode'&&identity){
  // Only the current note can identify itself. The guide may have gaps or no air date.
  const {seasonNumber:s,episodeNumber:e}=identity;
  if(s!==null&&e!==null){
   if(guide.position?.number===e&&new RegExp(`^S0*${s}E0*${e}$`,'iu').test(guide.position.code)){
    position='Episode '+e+' of '+guide.position.total;
    if(!controls)facts.push(position);
   }
   const code=new RegExp(`\\bS0*${s}\\s*E0*${e}\\b`,'iu');
   if(!code.test(title)){
    facts.unshift(`S${s} E${e}`);
    if(code.test(file.basename))factEl.addClass('lh-code-in-filename');
   }
  }
 }
 let movieRelease:HTMLElement|undefined,movieGenres:HTMLElement|undefined;
 for(const f of facts){
  if(!hasFact(f)||f===byline)continue;
  if(factEl.childElementCount)factEl.appendText(' ');
  const maker=!rich&&!factEl.childElementCount;
  const span=factEl.createSpan({cls:'lh-fact'+(maker?' is-maker':'')});
  if(controls&&kind==='tv-show'&&f===facts[2]&&Array.isArray(f))span.addClass('lh-single-year');
  if(Array.isArray(f))renderLinked(span,app,f,file.path);
  else if(typeof f==='string'){
   span.setText(f);
   if(kind==='movie'&&typeof fm['Release Date']==='string'&&f===displayDate(fm['Release Date']))movieRelease=span;
  }
  else if('genres' in f){
   movieGenres=span;
   span.setText(f.genres);
   const release=linkMovieGenres(span,file,deps.movieGenre,current);
   if(release)scope.register(release);
  }
  else if('names' in f)renderNames(span,f.names,references!);
  else studioFact(span,app,root,file,f.studio);
 }
 if(rich&&kind==='movie'&&!displayCurrent)bindMovieDisplay(root,scope,movieRelease,movieGenres);
 if(controls&&next){
  const count=guide.episodes?.length??0,season=guide.season,note=next.note;
  const go=kind==='tv-show'&&original?()=>void run(original.run)
   :note?()=>{if(app.vault.getFileByPath(note.path)===note)M.open(note,file);}
   :season?(row:HTMLElement)=>openEpisodeDetail(app,season,next,row,tvToday()):undefined;
  episodeLead(id,next,guideStill(next),progress?.label??'',count>0&&count<=4&&Boolean(seasonYear&&next.aired?.slice(0,4)===seasonYear),
   go?row=>{if(current())go(row);}:undefined);
 }
 const slotbox=(kind==='article'||kind==='book')?deps.slotbox:undefined;
 const slotboxCache=app.metadataCache.getFileCache(file);
 let slotboxRemaining=slotboxCache?.sections?.filter(s=>s.type==='blockquote'&&(slotboxCache.headings??[]).filter(h=>h.position.start.line<s.position.start.line&&h.level<=2).at(-1)?.heading==='Highlights').length??0;
 const highlightsActive=()=>dateCurrent()&&current();
 const pickHighlight=()=>{if(slotbox&&highlightsActive())void openHighlightPicker(app,file,slotbox,highlightsActive);};
 if(slotbox){
  let generation=0,alive=true;
  const refresh=()=>{
   const mine=++generation;
   void slotbox.forSource(file).then(matches=>{
    if(!alive||mine!==generation||!current())return;
    const highlights=slotbox.highlights(file),done=highlights.filter(h=>matches.has(keyOf(h))).length;
    slotboxRemaining=slotbox.hasSource(file)?highlights.length-done:slotboxRemaining;
    factEl.querySelector('.is-slotbox')?.remove();
    if(!done)return;
    // Keep the folder choice reachable even after every highlight has an authored note.
    const button=factEl.createEl('button',{cls:'lh-fact is-slotbox',text:`${done} of ${highlights.length} saved`,attr:{type:'button'}});
    button.addEventListener('click',pickHighlight);
   });
  };
  scope.register(slotbox.subscribe(refresh,file));scope.register(()=>{alive=false;});refresh();
 }
 if(nav&&(nav.prev||nav.next)){const n=(controls??text).createDiv({cls:'library-header-nav'});const add=(target:TFile|null|undefined,label:string,dir:'prev'|'next')=>{if(!target)return;const b=n.createEl('button',{cls:'library-header-navbtn is-'+dir,attr:{type:'button'}});nameHeaderAction(b,(dir==='prev'?'Previous episode':'Next episode')+' · '+label);if(dir==='prev')setIcon(b.createSpan({cls:'lh-btn-icon'}),'chevron-left');b.createSpan({cls:'lh-nav-label',text:label});if(dir==='next')setIcon(b.createSpan({cls:'lh-btn-icon'}),'chevron-right');b.addEventListener('click',()=>M.open(target,file));};add(nav.prev,nav.prevLabel??'',`prev`);add(nav.next,nav.nextLabel??'','next');}
 const context=series&&identity&&identity.seasonNumber!==null&&(kind==='tv-season'||identity.episodeNumber!==null)?
  {series,season:identity.seasonNumber,episode:identity.episodeNumber??undefined}:undefined;
 const links=externalLinks(kind,fm,title,year,context,rich);if(links.length||scores.length){
  const ratings=marked&&scores.length?text.createDiv({cls:'lh-record-scores'}):null;
  const l=links.length||!ratings?(controls??text).createDiv({cls:'library-header-links'}):ratings;
  links.forEach(link=>l.createEl('a',{cls:'external-link',text:link.text,attr:{href:link.url!,target:'_blank',rel:'noopener'}}));

  scores.forEach(score=>{const s=(ratings??l).createSpan({cls:'library-header-score'});s.createSpan({text:score.label});renderFact(s.createSpan({cls:'lh-score-value'}),kind==='movie'?searchable('rt',score.value,fm['Rotten Tomatoes']):{text:score.value});});}
 
 // Keep one count by the cover and the individual marks in the season guide.
 const sequence=marked&&guide.episodes?.length&&guide.episodes.length<=40;
 if(sequence&&guide.episodes&&progress){
  const line=(controls??root).createDiv({cls:'library-header-progress lh-record-progress'});
  if(!controls||!next)(controls?text:line).createDiv({cls:'lh-record-counts'}).createSpan({cls:'lh-progress-label',text:progress.label});
  episodeSequence(line,guide.episodes,guide.next);
 }


 let chipRow:HTMLElement|null=null;const chipsEl=()=>chipRow??=root.createDiv({cls:'library-header-chips'});
 const chip=(cls:string,label:string,iconName?:string)=>{const b=chipsEl().createEl('button',{cls:'library-header-chip '+cls,attr:{type:'button'}});if(iconName)setIcon(b.createSpan({cls:'lh-chip-icon'}),iconName);b.createSpan({cls:'lh-chip-label',text:label});return b;};


 const optimistic=(el:HTMLElement,show:()=>void,restore:()=>void,work:()=>Promise<unknown>)=>{if(el.dataset.busy)return;if(!current()){if(displayCurrent)showFailure(new Error('The title changed. Reopen the note.'));return;}el.dataset.busy='1';el.dataset.shown='1';show();void Promise.resolve().then(work).catch((error:unknown)=>{if(current())restore();showFailure(error);}).finally(()=>{if(current())delete el.dataset.busy;});};
 const setLabel=(el:HTMLElement,text:string)=>{const l=el.querySelector('.lh-chip-label');if(l)l.textContent=text;};
 const retone=(el:HTMLElement,value:string)=>{for(const c of Array.from(el.classList))if(/^is-(?:green|blue|orange|purple|red|muted)$/u.test(c))el.removeClass(c);el.addClass('is-'+tone(value||'muted'));};

 let offeredStatus=status;let gradeChip:HTMLButtonElement|undefined;
 const showRating=(value:string,g:string)=>can('rate')&&gradeOffered(kind,value,g,fm);
 const offerGrade=(value:string)=>{offeredStatus=value;if(gradeChip)gradeChip.hidden=!showRating(value,grade);};
 const watchedOn=kind==='tv-episode'?stringValue(fm['Date Watched']??''):'';
 const addFavorite=()=>{const fav=(fm.Favorite??(displayCurrent&&kind==='game'?fm.favorite:undefined))===true,f=chip('is-favorite'+(fav?' is-on':''),'Favourite','heart');
  // The tap toggles from what the chip shows now, so a second tap is never lost to the render-time value.
  const pressed=(on:boolean)=>{
   f.toggleClass('is-on',on);
   f.setAttr('aria-pressed',String(on));
   nameHeaderAction(f,on?'Remove from favourites':'Add to favourites');
  };
  pressed(fav);
  if(!can('favorite'))f.disabled=true;else f.addEventListener('click',()=>{const on=f.getAttribute('aria-pressed')!=='true';optimistic(f,()=>pressed(on),()=>pressed(!on),()=>actions.favorite ? actions.favorite(file,on) : actions.change(file,front=>{front.Favorite=on;},on?'Added to favourites':'Removed from favourites'));});};
 if(displayCurrent){
  const fact=(role:string,label:string,icon?:string)=>{
   if(!label)return;
   const item=chipsEl().createSpan({cls:'library-header-chip is-static '+role});
   if(icon)setIcon(item.createSpan({cls:'lh-chip-icon'}),icon);
   item.createSpan({cls:'lh-chip-label',text:label});
  };
  const when=chipWhen(kind,status,dates);
  if(status)fact('is-status is-'+tone(status),[displayStatus(status,kind),when?.text].filter(Boolean).join(' · '));
  if(grade)fact('is-grade',displayGrade(grade));
  if(kind==='game')fact('is-platform',platformName(fm['Primary Platform']));
  if((kind==='movie'||kind==='game')&&actions.folderPersonal?.kind===kind&&actions.favorite&&can('favorite'))addFavorite();
  else if(fm.Favorite===true)fact('is-favorite is-on','Favourite','heart');
 }else{
 if(kind==='tv-episode'&&(watchedOn||fm.Completed===true)){const w=chip('is-status is-green is-watched',watchedOn?'Watched '+M.formatDate(watchedOn):'Watched');w.createSpan({cls:'lh-chip-caret'}).appendChild(caret());
  w.setAttr('aria-haspopup','menu');
  w.addEventListener('click',e=>{const menu=new Menu();
   if(actions.supports?.('tv:watched-date',kind))menu.addItem(i=>i.setTitle('Change date…').setIcon('calendar').onClick(()=>void run(()=>actions.tv('watched-date',file,current))));
   if(can('tv:unwatched'))menu.addItem(i=>i.setTitle('Mark unwatched').setIcon('circle').onClick(()=>void run(()=>actions.tv('unwatched',file))));
   showMenu(menu,e,w);});
  scope.register(bindFinishDate(file,date=>{if(!dateCurrent())return false;setLabel(w,'Watched '+M.formatDate(date));return true;}));}
 if(PLAYS.has(kind)&&status){const s=chipsEl().createSpan({cls:'library-header-chip is-status is-static is-'+tone(status)});s.createSpan({cls:'lh-chip-label',text:displayStatus(status,kind)});}
 if(medium||kind==='tv-season'){const s=chip('is-status is-'+tone(status||'muted'),displayStatus(status,kind)||'Set status');

  let when=chipWhen(kind,status,dates);const whenEl=when?s.createSpan({cls:'lh-chip-when'}):null;if(when&&whenEl){s.addClass('has-when');whenEl.createSpan({cls:'lh-chip-dot',text:'·'});whenEl.createSpan({cls:'lh-chip-date',text:when.text});}
  const nameStatus=()=>{const label=offeredStatus?'Status '+displayStatus(offeredStatus,kind):'Set status';
   s.setAttr('aria-label',whenEl&&when?.text&&offeredStatus===status?label+' · '+when.text:label);};
  nameStatus();
  s.style.setProperty('--no-tooltip','true');
  scope.register(bindFinishDate(file,date=>{const value=whenEl?.querySelector('.lh-chip-date');if(!dateCurrent()||!value)return false;dates={...dates,end:date};when=chipWhen(kind,status,dates);value.textContent=when?.text??'';nameStatus();return true;}));
  s.createSpan({cls:'lh-chip-caret'}).appendChild(caret());
  if(!can('setStatus'))s.disabled=true;else s.addEventListener('click',e=>{const menu=new Menu();const playing=kind==='game'&&status==='In Progress';
   if(when?.menu){const line=when.menu;menu.addItem(i=>i.setTitle(line).setDisabled(true));menu.addSeparator();}
   const showStatus=(v:string)=>{setLabel(s,displayStatus(v,kind)||'Set status');retone(s,v);offerGrade(v);whenEl?.toggle(v===status);nameStatus();};
   for(const v of headerStatusChoices(kind,status,playing,actions,app))menu.addItem(i=>i.setTitle(displayStatus(v,kind)).setChecked(v===status).onClick(()=>{
    if((kind==='game'||v==='Wishlist')&&v===status)return;
    const move=isActiveGameMove(kind,status,v);
    optimistic(s,()=>{if(!move)showStatus(v);},()=>showStatus(status),async()=>{
     if((kind==='game'||v==='Wishlist')&&(!current()||readStatus(M.fmOf(file))!==status))throw Error('The title changed. Reopen the menu.');
     const result=await chooseMediaStatus(actions,file,kind,status,v,app);
     if(!current())return;
     if(move){if(result)showStatus(v);}
     else if(result===false)showStatus(status);
    });
   }));
   showMenu(menu,e,s);});
  if(!s.disabled)s.setAttr('aria-haspopup','menu');}
 if(medium||kind==='tv-episode'||(PLAYS.has(kind)&&!MARKS_ONLY.has(kind))||(kind==='tv-season'&&typeof actions.supports==='function')){const g=chip('is-grade'+(grade?'':' is-empty'),grade?displayGrade(grade):'Grade');gradeChip=g;offerGrade(status);g.createSpan({cls:'lh-chip-caret'}).appendChild(caret());
  const nameGrade=(v:string)=>g.setAttr('aria-label',v?'Grade '+displayGrade(v):'Grade');
  nameGrade(grade);
  g.style.setProperty('--no-tooltip','true');
  const showGrade=(v:string)=>{setLabel(g,v?displayGrade(v):'Grade');nameGrade(v);g.toggleClass('is-empty',!v);g.hidden=!showRating(offeredStatus,v);};
  if(!can('rate'))g.disabled=true;else g.addEventListener('click',e=>{const menu=new Menu();for(const v of GRADES)menu.addItem(i=>i.setTitle(displayGrade(v)).setChecked(v===grade).onClick(()=>optimistic(g,()=>showGrade(v),()=>showGrade(grade),()=>actions.rate(file,v,grade,gradeFields))));if(grade){menu.addSeparator();menu.addItem(i=>i.setTitle('Clear grade').onClick(()=>optimistic(g,()=>showGrade(''),()=>showGrade(grade),()=>actions.rate(file,undefined,grade,gradeFields))));}showMenu(menu,e,g);});
  if(!g.disabled)g.setAttr('aria-haspopup','menu');}
 if(medium||PLAYS.has(kind)||(['tv-season','tv-episode'].includes(kind)&&typeof actions.supports==='function'))addFavorite();
 // An episode's or video's Note shares the marks row and leaves the tools row.
 if(MARKS_ONLY.has(kind)&&can('note:note')){const n=chip('is-note','Note','sticky-note');n.addEventListener('click',()=>void run(()=>actions.noteControls(file,'note',n)));const c=app.metadataCache.getFileCache(file);if(hasQuickNote(c?.headings??[],c?.sections??[],await app.vault.cachedRead(file).catch(()=>''),fm['Quick Note']))n.addClass('is-on');}

 if(kind==='game'){const current=platformName(fm['Primary Platform']),p=chip('is-platform'+(current?'':' is-empty'),current||'Platform',platformIcon(current));p.createSpan({cls:'lh-chip-caret'}).appendChild(caret());
  const setPlatform=actions.platform;
  if(!setPlatform||!can('platform'))p.disabled=true;else p.addEventListener('click',e=>{const menu=new Menu(),choices=actions.platformChoices?.(file)??[];
   for(const v of choices)menu.addItem(i=>i.setTitle(v).setChecked(v===current).onClick(()=>void run(()=>setPlatform(file,v))));
   if(choices.length)menu.addSeparator();
   menu.addItem(i=>i.setTitle('Other platform…').onClick(()=>void run(()=>setPlatform(file))));
   showMenu(menu,e,p);});}
 if(MARKS_ONLY.has(kind))(chipRow as HTMLElement|null)?.addClass('is-marks');
 }
 const chips=chipRow;
 // 4 · Progress.
 if(progress&&!sequence&&!(controls&&next)){
  const inline=controls||marked&&(kind==='book'||kind==='game');
  const pr=(inline?text:root).createDiv({cls:'library-header-progress'});
  if(inline)text.querySelector('.library-header-links')?.before(pr);
  if(progress.total>0&&(!controls||kind==='tv-season'||kind==='book')){const bar=pr.createDiv({cls:'lh-bar'});bar.style.setProperty('--lh-progress',String(Math.min(1,progress.value/progress.total)));bar.createDiv();}pr.createDiv({cls:'lh-progress-label',text:controls&&progress.compact||progress.label});
  if(controls&&kind==='book'&&progress.total>0&&progress.value>=0&&progress.value<=progress.total)pr.createSpan({cls:'lh-progress-percent',text:bookPagePercent(progress.value,progress.total)+'%'});}



 const act=primary||controls?root.createDiv({cls:'library-header-actions'}):chips??(text.lastElementChild as HTMLElement|null)??text;
 if(primary){const b=act.createEl('button',{cls:'mod-cta library-header-primary',attr:{type:'button'}});setIcon(b.createSpan({cls:'lh-btn-icon'}),primary.icon);b.createSpan({text:primary.text});const p=primary;b.addEventListener('click',()=>void run(async()=>p.run()));}
 const more=act.createEl('button',{cls:'library-header-more',attr:{type:'button'}});nameHeaderAction(more,'More actions for '+title);setIcon(more,'more-horizontal');more.createSpan({cls:'library-visually-hidden',text:'More'});



 const cache=app.metadataCache.getFileCache(file),hasStills=(app.metadataCache.getFileCache(file)?.headings??[]).some(h=>/^(Stills|Screenshots)$/u.test(h.heading));
 const tools:Array<{label:string;icon:string;go:(pill:HTMLElement)=>void;on?:boolean}>=[];


 const titleRows=()=>{
  if(medium!=='book'||!deps.playlist?.readBookFolders)return playlistRows(app,file,medium,actions.tvPlaylistRoot);
  const selected=playlistSourceRoot('book',deps.playlist.readBookFolders);
  return selected?playlistRows(app,file,medium,playlistDirectory('book',selected)):[];
 };
 const playlistMenu=(pill:HTMLElement)=>{const rows=titleRows();if(!rows.length){void run(()=>actions.addToPlaylist(file));return;}
  const menu=new Menu();
  for(const row of rows){const captured=app.vault.getFileByPath(row.path),modified=captured?.stat?.mtime;menu.addItem(i=>i.setTitle(row.title).setChecked(true).onClick(()=>{const playlist=app.vault.getFileByPath(row.path);if(!playlist||playlist!==captured||playlist.stat?.mtime!==modified){new Notice('That playlist moved');return;}
   if(rows.length===1)pill.removeClass('is-on');
   void run(async()=>{
    try{
     if(actions.playlistMembership)return await actions.playlistMembership(file,playlist,false);
     if(!medium||medium==='tv')throw Error('Library: this playlist is unavailable.');
     const check=await reviewTitlePlaylist(app,playlist,medium,row.path);
     if(!current())return;
     return await actions.change(file,front=>{check();front.Playlists=toggledPlaylists(app,file,playlist,false,front);},`${title} · out of ${row.title}`);
    }catch(error){if(rows.length===1&&current())pill.addClass('is-on');throw error;}
   });}));}
  menu.addSeparator();menu.addItem(i=>i.setTitle('Add to playlist…').setIcon('list-plus').onClick(()=>void run(()=>actions.addToPlaylist(file))));
  const r=pill.getBoundingClientRect();menu.showAtPosition({x:r.left,y:r.bottom+4},pill.ownerDocument);};
 // A Markdown path may itself contain '#'. Let the owning view resolve a
 // verified subpath without asking the workspace to resolve (or create) a file.
 const owningView=()=>app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view)
  .find((view):view is MarkdownView=>view instanceof MarkdownView&&view.file===file&&view.containerEl.contains(root)
   &&(!displayCurrent||(view.getMode()==='preview'?!!root.closest('.markdown-reading-view')
     :!view.getState().source&&!!root.closest('.markdown-source-view.is-live-preview'))));
 deps.bindDisplayOwner?.(()=>current()&&root.isConnected&&!!owningView());
 const goToHeading=(heading:string,level?:number)=>{
  if(!current())return;
  const view=owningView(),matches=app.metadataCache.getFileCache(file)?.headings?.filter(h=>h.heading===heading);
  if(!view||matches?.length!==1||level!==undefined&&matches[0].level!==level)return;
  const line=matches[0].position?.start?.line;
  if(!Number.isSafeInteger(line)||line<0)return;
  const lines=view.getViewData().split(/\r?\n/u),text=lines[line]?.trim();
  if(text!==heading&&text?.replace(/^#{1,6}\s+/u,'').replace(/\s+#+$/u,'')!==heading)return;
  if(text===heading&&!/^(?:-+|=+)$/u.test(lines[line+1]?.trim()??''))return;
  view.setEphemeralState({subpath:'#'+heading,scroll:line});
 };
 if(controls){
  // Only offer destinations in this note. Review and Notes stay native Markdown.
  const jump=(heading:string,icon:string,label=heading)=>{
   const matches=cache?.headings?.filter(h=>h.heading===heading);
   if(matches?.length!==1||matches[0].level!==2)return false;
   tools.push({label,icon,go:()=>goToHeading(heading,2)});
   return true;
  };
  const pen='notebook-pen',calendar='calendar-days';
  if(tv){
   if(kind==='tv-season'&&next&&original&&original!==primary)
    tools.push({label:'Review',icon:pen,go:()=>void run(original.run)});
   else if(kind==='tv-episode'&&primary?.text!=='Review…'&&can('tv:review'))
    tools.push({label:'Review',icon:pen,go:()=>void run(()=>actions.tv('review',file,current))});
   else if(kind!=='tv-episode'&&!jump(kind==='tv-season'?'Season Review':'Series Review',pen,'Review')&&!jump('Review',pen)
    &&toReview?.season&&!guide.review&&actions.bindTvEpisode&&actions.supports?.('tv:review-next',kind,true)){
    const review=actions.bindTvEpisode('review-next',file,toReview.season,toReview.episode,current);
    tools.push({label:'Review '+spacedCode(toReview.episode.code),icon:pen,go:()=>void run(review)});
   }
   if(!jump('Calendar',calendar)&&kind!=='tv-episode'&&actions.supports?.('tv:dates',kind))
    tools.push({label:'Dates…',icon:calendar,go:()=>void run(()=>actions.tv('dates',file))});
  }else if(kind==='book'){
   jump('Reading log','history');jump('Highlights','bookmark');jump('Notes',pen);
  }else if(kind==='game'){
   jump('Playthroughs','history');jump('Journal',pen);jump('Screenshots','images');
  }
 }
 if(!MARKS_ONLY.has(kind)&&can('note:note'))tools.push({label:'Note',icon:'sticky-note',go:anchor=>void run(()=>actions.noteControls(file,'note',anchor)),on:hasQuickNote(cache?.headings??[],cache?.sections??[],movieText??await app.vault.cachedRead(file).catch(()=>''),fm['Quick Note'])});
 if(revision&&!revision.valid())return;
 if(kind!=='tv-season'&&kind!=='tv-episode'&&can('playlist'))tools.push({label:'Playlist',icon:'list-plus',go:playlistMenu,on:titleRows().length>0});
 // A mounted Stills menu still requires an explicit banner choice if Browse disappears.
 if(kind==='movie'){
  const legacy=()=>actions.stills&&can('stills');
  if(legacy())tools.push({label:'Stills',icon:hasStills?'images':'image-plus',go:anchor=>{
   if(!current())return;
   const browse=()=>{if(current())void run(()=>actions.stills!(file));};
   if(!artBanner)return browse();
   const menu=new Menu();
   addArt(menu,'banner');
   if(legacy())menu.addItem(item=>item.setTitle('Browse stills…').setIcon('images').onClick(browse));
   showMenu(menu,undefined,anchor);
  },on:hasStills});
  else if(artBanner)tools.push({label:'Banner',icon:banner?'image':'image-plus',go:()=>choose('banner'),on:!!banner});
 }
 if(MARKS_ONLY.has(kind)&&actions.transcript&&can('transcript'))tools.push(transcriptTool({app,file,kind,title,speakers:stringValue(fm.Speakers??''),write:actions.transcript,run},readTranscript(fm,cache?.headings??[])));
 if(linkOut){const target=linkOut.url;tools.push({label:linkOut.label,icon:'external-link',go:()=>{window.open(target,'_blank','noopener');}});}
 if(tools.length){
  // With no primary, the tools and More get an action row of their own (More leaves the chip row or the title line).
  const row=act.hasClass('library-header-actions')?act:root.createDiv({cls:'library-header-actions is-tools-only'});
  const bar=createDiv({cls:'library-header-tools'});row.insertBefore(bar,more.parentElement===row?more:null);if(more.parentElement!==row)row.appendChild(more);
  bar.dataset.count=String(tools.length);
  for(const t of tools){const b=bar.createEl('button',{cls:'library-header-tool'+(t.on?' is-on':''),attr:{type:'button','data-tool':t.label}});setIcon(b.createSpan({cls:'lh-btn-icon'}),t.icon);b.createSpan({cls:'lh-tool-label',text:controls&&t.label==='Note'?'Quick note':t.label});const go=t.go;b.addEventListener('click',()=>go(b));}
 }
 if(!current())return;
 if(controls){
  // Move the original controls once. Keep reading and keyboard order independent of width.
  const heart=root.querySelector('.library-header-chip.is-favorite');
  const options=text.createDiv({cls:'lh-record-options'});
  factEl.before(options);
  if(heart)options.append(heart);
  options.append(more);
  const lead=id.querySelector('.lh-record-lead');
  const marks=root.querySelector<HTMLElement>('.library-header-chips');
  const bar=act.querySelector<HTMLElement>('.library-header-tools')??controls.createDiv({cls:'library-header-tools'});
  const quick=bar.querySelector<HTMLElement>('[data-tool="Note"]');
  const links=controls.querySelector<HTMLElement>('.library-header-links');
  if(links||quick){
   const group=tv?'tv':medium!;
   const sources=links&&linkRow(links,group);
   // Keep the original button, icon and handler in the tools. Its visibility
   // still follows the saved per-medium choice, independently of link style.
   refreshLinks=settings=>{
    if(quick)quick.hidden=!linkEnabled(settings,group,'Quick note');
    sources?.(settings);
   };
   refreshLinks(preferences);
   footer=links??undefined;
  }
  // Keep Grade with status and dates. Only the available width changes how
  // the tools and primary share the next row, never their focus order.
  controls.append(bar,act);
  if(marks){
   if(kind==='movie')controls.prepend(marks);
   else {
    const progress=text.querySelector('.library-header-progress');
    if(progress)progress.prepend(marks);
    else if(lead)lead.before(marks);
    else if(position&&guide.season){
     const row=id.createDiv({cls:'lh-episode-position'});
     if(!marks.querySelector('.is-status'))marks.prepend(createSpan({text:isUpNext(guide)?'Up next':'Unwatched'}));
     row.append(marks);
     renderLinked(row,app,[{text:position,link:guide.season.path.replace(/\.md$/u,'')}],file.path);
    }else id.append(marks);
   }
  }
 }
 markFactLines(factEl,scope);
 if((kind==='article'||kind==='book')&&deps.articleBook){
  await deps.articleBook(root.createDiv(),file,scope,'stats');
  if(!current())return;
  const owner=owningView();
  const target=fullDocumentLink(owner?.getViewData()??'');
  if(target){const link=root.createEl('a',{cls:'library-ab-document',text:'Full document',attr:{href:target}});link.addEventListener('click',event=>{event.preventDefault();if(/^https?:\/\//u.test(target))window.open(target);else void app.workspace.openLinkText(target,file.path);});}
 }
 if(footer)root.append(footer);
 if(kind==='article'){const summary=typeof fm.Summary==='string'?fm.Summary.trim():'';if(summary&&!notASummary(summary)){const host=root.createDiv({cls:'library-field-summary markdown-rendered'}),drawn=holdHeight(host,`${file.path}::article-summary`,deps.heights,scope,true);host.append(renderFieldSummary(summary));drawn();}}
 if(revision&&!revision.valid())return;

 const moreMenu=(e?:MouseEvent,anchor:HTMLElement=more,content?:HTMLElement)=>{const menu=new Menu(),headings=(app.metadataCache.getFileCache(file)?.headings??[]).map(h=>h.heading);
  const jump=(heading:string)=>goToHeading(heading);
  const group=(items:Array<false|(()=>void)>)=>{const live=items.filter((item):item is ()=>void=>Boolean(item));if(!live.length)return;if((menu as unknown as {items:unknown[]}).items.length)menu.addSeparator();live.forEach(add=>add());};
  for(const rows of pageGroups({file,kind,status,fm,actions,current,gameScreenshots:!displayCurrent,reread:bookCanReread,primary:primary?.text,seasonDone,
   art:artPoster?choose:undefined,stills:headings.find(h=>/^(Stills|Screenshots)$/u.test(h)),jump})){
   group(rows.map(row=>()=>menu.addItem(item=>{
    item.setTitle(row.label).setIcon(row.icon).onClick(()=>{if(current())void run(row.run);});
    if(row.warning)item.setWarning(true);
   })));
  }

  const url=stringValue(fm.URL??''),highlights=headings.find(h=>h==='Highlights');
  group([
   Boolean(slotbox)&&slotboxRemaining>0&&(()=>menu.addItem(i=>i.setTitle('Make a note from a highlight…').setIcon('file-plus').onClick(pickHighlight))),
   (kind==='article'||kind==='podcast')&&Boolean(url)&&primary?.text==='Open in Reader'&&!linkOut&&(()=>menu.addItem(i=>i.setTitle('Open original').setIcon('external-link').onClick(()=>{window.open(url,'_blank','noopener');}))),
   (kind==='article'||kind==='podcast'||PLAYS.has(kind))&&Boolean(url)&&(()=>menu.addItem(i=>i.setTitle('Copy link').setIcon('link').onClick(()=>{void navigator.clipboard.writeText(url);}))),
   (kind==='article'||kind==='podcast')&&Boolean(highlights)&&(()=>menu.addItem(i=>i.setTitle('Jump to highlights').setIcon('highlighter').onClick(()=>jump(highlights!)))),
   (kind==='article'||kind==='podcast')&&typeof actions.reviewed==='function'&&can('reading:reviewed')&&(()=>menu.addItem(i=>i.setTitle(fm.Reviewed===true?'Mark not reviewed':'Mark as reviewed').setIcon(fm.Reviewed===true?'circle':'check-circle').onClick(()=>void run(()=>actions.reviewed!(file,fm.Reviewed!==true))))),
  ]);
  group([
   ()=>menu.addItem(i=>i.setTitle(root.closest('.library-show-properties')?'Hide properties':'Edit properties').setIcon('list').onClick(()=>toggleProperties())),
  ]);

  group([deps.allowDelete!==false&&(()=>menu.addItem(i=>i.setTitle('Delete note…').setIcon('trash-2').setWarning(true).onClick(()=>actions.deleteNote(file))))]);
  showMenu(menu,e,anchor,content?.getBoundingClientRect().top);enableMenuSwipe(menu,anchor.ownerDocument);return menu;};
 more.setAttr('aria-haspopup','menu');
 more.addEventListener('click',e=>{if(!displayCurrent||current()&&owningView())moreMenu(e);});
 if(!displayCurrent){const actionEntry={file,open:(content?:HTMLElement)=>moreMenu(undefined,more,content)};actionMenus.set(root,actionEntry);scope.register(()=>{if(actionMenus.get(root)===actionEntry)actionMenus.delete(root);});}

 const view=root.closest('.markdown-reading-view,.markdown-source-view')?.closest('.view-content')?.parentElement??null;
 const toggleProperties=()=>{if(displayCurrent&&(!current()||!owningView()))return;const host=root.closest('.workspace-leaf-content')??view;host?.toggleClass('library-show-properties',!host.hasClass('library-show-properties'));};
 if(displayCurrent)return;
 // View-header actions keep the primary and More reachable while scrolled.
 const leaf=app.workspace.getLeavesOfType('markdown').find(l=>(l.view as MarkdownView).file===file);const mv=leaf?.view as MarkdownView|undefined;
 for(const stale of Array.from(mv?.containerEl.querySelectorAll('.library-header-action')??[]))stale.remove();
 if(mv&&typeof mv.addAction==='function'&&!activeDocument.body.hasClass('is-mobile')){const els:HTMLElement[]=[];
  
  if(primary){const p=primary,pe=mv.addAction(viewHeaderIcon(p),p.text.replace(/…$/u,''),()=>void run(async()=>p.run()));pe.addClass('library-header-action');els.push(pe);}
  scope.register(()=>{for(const el of els)el.remove();});}
}
type NameFact={text:string;source:NameSource;tap?:string};

function nameButton(parent:HTMLElement,name:NameFact,refs:ReferenceNames,state:NameState):void {
 const b=parent.createEl('button',{cls:'lh-studio lh-name'+(state==='missing'?' is-missing':''),text:name.text,attr:{type:'button'}});
 b.addEventListener('click',e=>{refs.tap(name.tap??name.text,name.source,b,e);});
}
function renderNames(span:HTMLElement,names:readonly NameFact[],refs:ReferenceNames):void {
 const state=refs.stater();names.forEach((name,i)=>{if(i)span.appendText(', ');const s=state(name.tap??name.text);if(s==='junk')span.appendText(name.text);else nameButton(span,name,refs,s);});
}
async function mountWorkPlaylistHeader(root:HTMLElement,file:TFile,scope:Component,deps:HeaderDeps,M:PagesRuntime,current:()=>boolean):Promise<void>{
 const {app}=deps,p=deps.playlist!;let child:PlaylistScope|null=null,disposed=false;
 const pane=root.closest<HTMLElement>('.library-auto-header')??root,originalPath=file.path;
 const staleSelection=()=>{
  if(p.active()&&pane.isConnected&&app.workspace.getActiveFile()===file&&file.path===originalPath)showFailure(Error(playlistChanged),playlistChanged);
 };
 const shared={app,staleSelection,active:p.active,register:p.register,providers:p.providers,openAdd:p.openAdd,readMovieFolders:p.readMovieFolders,readBookFolders:p.readBookFolders,readGameFolders:p.readGameFolders,edits:p.edits,cover:(f:TFile)=>M.coverCandidates(f)[0]??'',runtime:(v:unknown)=>M.runtimeText(v)};
 scope.register(()=>{disposed=true;child?.unload();});
 // Read this note once per change. Member-only redraws reuse the Base evidence.
 const scoped=!!(p.readMovieFolders||p.readBookFolders||p.readGameFolders);
 let source:string|undefined,reading=0,redraw:(()=>void)|undefined;
 const readSource=async()=>{
  const token=++reading,path=file.path;
  source=undefined;
  let value:string|undefined;
  try{value=await app.vault.cachedRead(file);}catch{ /* Keep unavailable lists read-only. */ }
  if(disposed||token!==reading||file.path!==path||!current())return;
  source=value;
  redraw?.();
 };
 if(scoped){
  scope.registerEvent(app.metadataCache.on('changed',(changed,data)=>{
   if(changed!==file||disposed||unchangedPlaylistHeader(root,file,data))return;
   child?.unload();child=null;root.empty();
   if(typeof data==='string'){reading++;source=data;}else void readSource();
  }));
  await readSource();
  if(disposed||!current())return;
 }
 // Render evidence is local to this pane. It is never used to authorize a write.
 const model=()=>{
  const page=bindPlaylistPage(file,shared);
  const state=playlistState(app,file,configuredGamePlaylistFolder(file,page));
  const issue=scoped&&source===undefined?'Couldn’t read this playlist. Reopen the note to try again.':playlistPageIssue(file,page,source,state.backlinkPaths);
  return {page,state,issue};
 };
 const snapshot=({page,state,issue}:ReturnType<typeof model>)=>{
  if(!scoped||source===undefined||issue||!page.active()||!current())return;
  try{
   const folder=state.memberFolder;
   const files=[file,...state.entries.map(e=>e.file)];
   if(files.some(f=>app.vault.getFileByPath(f.path)!==f))return;
   const identities=files.flatMap(f=>[f,f.parent]);
   const fields=files.map(f=>[f.path,f.stat.ctime,f.stat.mtime,f.stat.size,app.metadataCache.getFileCache(f)?.frontmatter,
    f===file?undefined:page.cover(f)]);
   const key=JSON.stringify([folder?.path,folder?.medium,folder?.revision,folder===null,state.backlinkPaths,fields,state.next?.path,
    state.title,state.minutesLeft,state.verb,state.entries.map(e=>e.done),p.sorted.keys(file.path).has('following'),
    editablePlaylist(page),canCompletePlaylist(state,page),canAddPlaylistTitles(file,page),isCustomPlaylist(file,page),
    deps.actions.supports?.('note:note','playlist'),M.isPreview?.(file)]);
   return {key,identities,folder:folder?.folder,source};
  }catch{return;}
 };
 let shown:ReturnType<typeof snapshot>;
 const same=(value:typeof shown)=>!!value&&!!shown&&shown.key===value.key&&shown.source===value.source&&shown.folder===value.folder
  &&shown.identities.length===value.identities.length&&shown.identities.every((item,i)=>item===value.identities[i]);
 const draw=()=>{
  if(disposed)return;
  const fresh=model(),{page,state,issue}=fresh,evidence=snapshot(fresh);
  if(child&&same(evidence))return state;
  const path=file.path,next=new PlaylistScope();next.load();let orderAlive=true;next.register(()=>{orderAlive=false;});const orderCurrent=()=>!disposed&&orderAlive&&file.path===path&&app.vault.getFileByPath(path)===file;const body=createDiv({cls:'library-header library-ui library-playlist-header',attr:{'data-playlist-path':file.path}});
  try{
   const fm=app.metadataCache.getFileCache(file)?.frontmatter??{},id=body.createDiv({cls:'library-header-id'}),cover=id.createDiv({cls:'library-header-cover'});
   const menus=playlistMenuOwner(next);
   const selected=()=>{if(orderCurrent())return true;staleSelection();return false;};
   const src=!issue&&state.entries.map(e=>page.cover(e.file)).find(Boolean),fallback=()=>{cover.empty();cover.addClass('is-typographic');setIcon(cover,ICON.playlist);};
   if(src)cover.createEl('img',{attr:{src,alt:'',decoding:'async'}}).addEventListener('error',fallback,{once:true});else fallback();
   const text=id.createDiv({cls:'library-header-text'});text.createEl('h1',{cls:'library-header-title'+(state.title.length>32?' is-long':''),text:state.title});
   if(issue){
    body.createEl('p',{cls:'setting-item-description',attr:{role:'status'},text:issue});
   }else{
   const left=state.minutesLeft===null?'':state.minutesLeft<60?`${Math.round(state.minutesLeft)} min left`:`${Math.round(state.minutesLeft/60)}h left`;
   text.createDiv({cls:'library-header-facts'}).createSpan({cls:'lh-fact is-maker is-long',text:state.total?`${state.done} of ${state.total} ${state.verb}${left?' · '+left:''}`:'No titles yet'});
   const chips=body.createDiv({cls:'library-header-chips'}),following=p.sorted.keys(file.path).has('following');
   const chip=(label:string,icon:string,cls='')=>{const b=chips.createEl('button',{cls:'library-header-chip '+cls,attr:{type:'button'}});setIcon(b.createSpan({cls:'lh-chip-icon'}),icon);b.createSpan({cls:'lh-chip-label',text:label});return b;};
   const follow=chip(following?'Following':'Follow','bookmark','is-following'+(following?' is-on':''));follow.setAttr('aria-pressed',String(following));
   follow.addEventListener('click',()=>{if(follow.disabled)return;follow.disabled=true;void p.sorted.set(file.path,'following',!following).then(undo=>undoToast(`${state.title} · ${following?'Not following':'Following'}`,undo)).catch(()=>{follow.disabled=false;new Notice("Couldn't change that · try again");});});
   const add=()=>{if(orderCurrent()&&editablePlaylist(page,'add'))addPlaylistTitle(state,page,()=>!disposed&&orderAlive&&body.isConnected);},canAdd=canAddPlaylistTitles(file,page);
   const shows=playlistAddMedium(file,page.readMovieFolders,fm)==='tv',addLabel=shows?'Add shows…':'Add titles…';
   if(!state.total&&canAdd&&shows)text.createDiv({cls:'library-header-facts'}).createSpan({cls:'lh-fact is-long',text:'Add shows from your TV library.'});
   if(state.total&&canAdd)chip(addLabel,'list-plus','is-add-titles').addEventListener('click',add);
   const target=state.next&&playlistTarget(state,state.next,page,()=>orderCurrent()&&body.isConnected);
   const primary=state.next&&target?{text:`Next: ${cleanTitle(M.fmOf(state.next).Title,state.next)}`,icon:'play',run:()=>{const member=target();if(member)p.quickSheet(member);}}:!state.total&&canAdd?{text:addLabel,icon:'list-plus',run:add}:null;
   const actions=primary?body.createDiv({cls:'library-header-actions'}):chips;
   if(primary){const button=actions.createEl('button',{cls:'library-header-primary mod-cta',attr:{type:'button'}});setIcon(button.createSpan({cls:'lh-btn-icon'}),primary.icon);button.createSpan({text:primary.text});button.addEventListener('click',primary.run);}
   const more=actions.createEl('button',{cls:'library-header-more',attr:{type:'button'}});nameHeaderAction(more,'More actions for '+state.title);setIcon(more,'more-horizontal');more.createSpan({cls:'library-visually-hidden',text:'More'});
   // Bind custom Note to the rendered folder revision. A later selection cannot grant this header a new target.
   const custom=isCustomPlaylist(file,page),renderedSource=source;
   let noteScope:PlaylistWriteScope|undefined;
   if(custom){
    try{noteScope=capturePlaylistWrite(file,page);}catch{ /* Keep an unverified page read-only. */ }
   }
   const canComplete=()=>canCompletePlaylist(state,page);
   if(!canComplete()&&!playlistCopyFiles(app,state).length)more.remove();
   else more.setAttr('aria-haspopup','menu');
   more.addEventListener('click',()=>{
    if(!orderCurrent())return;
    const menu=menus.create(),done=fm['Playlist Completed']===true;
    const gameFolder=configuredGamePlaylistFolder(file,page),orderState=playlistState(app,file,gameFolder);
    if(orderCurrent()&&editablePlaylist(page)){
     const opened=openPlaylistAction(state,page);
     if(orderState.total>1){const sorts=playlistSorts(app,orderState),current=currentPlaylistOrder(orderState,sorts);for(const which of ['release','verb','az'] as const)menu.addItem(i=>i.setTitle(playlistOrderLabel(orderState,which)).setChecked(current===which).onClick(()=>{if(selected())void orderPlaylist(state,which,opened,orderCurrent);}));menu.addSeparator();}
     if(canComplete()&&(custom?noteScope:deps.actions.supports?.('note:note','playlist')))menu.addItem(i=>i.setTitle('Note').setIcon('sticky-note').onClick(()=>{
      if(!selected())return;
      const owner=captureQuickNoteOwner(more);
      if(owner?.canOpen()===false)return;
      const changed='The playlist changed. Reopen it and try again.';
      const openNote=async()=>{
       if(opened.movieOpening){
        const work=await requireMovieOpening(file,opened);
        if(owner?.canOpen()===false)return;
        const check=await work.verify();
        if(owner?.canOpen()===false)return;
        check();
        if(!orderCurrent())return;
       }
       if(noteScope){
        const scope=noteScope;
        const verify=(text:string)=>{
         if(renderedSource===undefined||!sameNoteText(renderedSource,text))throw Error(changed);
         scope.validate(text);
        };
        return openQuickNote(app,file,file.basename,page.edits,()=>page.active(),verify,owner,scope);
       }
       return deps.actions.noteControls(file,'note',more);
      };
      void openNote().catch(error=>{
       const misplaced=error instanceof QuickNoteCalloutLocationError;
       if(!orderCurrent()||!more.isConnected||owner?.canOpen()===false)return;
       showFailure(error,misplaced
        ?'Quick note needs its own space. Put the callout above the first heading, separated from other quotes.'
        :error instanceof Error&&error.message===changed?changed:"Couldn't open that · try again");
      });
     }));
     if(canComplete())menu.addItem(i=>i.setTitle(done?'Mark playlist not complete':'Mark playlist complete').setIcon(done?'circle':'check-circle').onClick(()=>{
      if(selected())void setPlaylistCompleted(state,!done,opened,orderCurrent).catch(error=>{
       if(!orderCurrent()&&!(error instanceof Error&&('hasPartialWrites' in error||'uncertainPaths' in error)))staleSelection();
       else showFailure(error,playlistSaveFailure(error,"Couldn't change that · try again"));
      });
     }));
    }
    const copyRows=(list:typeof orderState)=>playlistCopyFiles(app,list).map(member=>{
     const properties=M.fmOf(member),medium=playlistMemberMedium(properties,member,list.memberFolder),source=copySource(properties,member.basename);
     if(!medium)source.year='';
     return {member,path:member.path,medium,source};
    });
    const offered=copyRows(orderState);
    if(offered.length){
     appendCopyMenu(menu,offered.map(row=>row.source),countWords(offered.map(row=>row.medium)),more.ownerDocument,()=>{
      if(!orderCurrent()||!more.isConnected||!page.active())return;
      const fields=app.metadataCache.getFileCache(file)?.frontmatter??{};
      if(fields.jack_preview_of||!isWorkPlaylist(fields,path))return;
      const folder=configuredGamePlaylistFolder(file,page);
      if(folder?.folder!==gameFolder?.folder||folder?.path!==gameFolder?.path||folder?.medium!==gameFolder?.medium||folder?.revision!==gameFolder?.revision)return;
      const current=copyRows(playlistState(app,file,folder));
      if(current.length!==offered.length||current.some((row,index)=>{
       const old=offered[index];
       return row.member!==old.member||row.path!==old.path||row.medium!==old.medium||row.source.title!==old.source.title||
        row.source.year!==old.source.year||row.source.grade!==old.source.grade;
      }))return;
      return current.map(row=>row.source);
     });
    }
    const r=more.getBoundingClientRect();menu.showAtPosition({x:r.left,y:r.bottom},more.ownerDocument);
   });
   }
   if(!fm.jack_preview_of&&!M.isPreview?.(file)&&isWorkPlaylist(fm,path))bindHeaderLook(body,next,'playlist',deps);
   if(!issue)mountPlaylistList(body,state,next,page,root);
   child?.unload();child=next;shown=evidence;root.empty();root.removeClass('library-header');root.appendChild(body);
   bindPlaylistHeader(body,next,(target,data)=>orderCurrent()&&target===file&&data===source&&same(snapshot(model())));
   root.closest('.workspace-leaf-content')?.dispatchEvent(new CustomEvent('library-playlist-ready'));
   p.ready();
   if(orderCurrent())return state;
  }catch(error){next.unload();throw error;}
 };
 const initial=draw();
 if(disposed)return;
 const refresh=()=>{try{return draw();}catch{child?.unload();child=null;root.querySelector('.library-playlist-header')?.remove();for(const el of root.closest('.workspace-leaf-content')?.querySelectorAll('.library-playlist-source')??[])el.removeClass('library-section-hidden');p.ready();}};
 const update=watchPlaylist(app,file,scope,refresh,p.readGameFolders,p.readBookFolders,initial,p.readMovieFolders);redraw=update;
 // An explicit settings refresh also retires ongoing picker preparation.
 scope.register(p.sorted.subscribe(()=>{shown=undefined;update();}));
}
function caret():SVGSVGElement{const s=createSvg('svg',{attr:{viewBox:'0 0 24 24','aria-hidden':'true'}});s.createSvg('path',{attr:{d:'m6 9 6 6 6-6'}});return s;}



function studioFact(span:HTMLElement,app:App,root:HTMLElement,file:TFile,studio:{name:string;label:string}):void {
 if(!app.metadataCache.getFileCache(file)?.headings?.some(h=>h.heading==='Crew')){span.setText(studio.label);return;}
 const b=span.createEl('button',{cls:'lh-studio',text:studio.label,attr:{type:'button'}});
 b.addEventListener('click',()=>{void showCompany(app,root,file,studio.name);});
}
/** Materialize a virtualized shelf through its owning editor without moving the selection into its source. */
export async function showCompany(app:App,root:HTMLElement,file:TFile,name:string):Promise<void> {
 const page=root.closest('.markdown-preview-view,.cm-scroller')??root.closest('.view-content')??root.ownerDocument.body,win=root.ownerDocument.defaultView;
 const find=()=>Array.from(page.querySelectorAll<HTMLElement>('.library-company')).find(el=>el.querySelector('.library-company-name')?.textContent===name)??null;
 let shelf=find();
 if(!shelf){
  const view=app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view as MarkdownView).find(view=>view.file===file&&view.containerEl.contains(root));
  const cm=view?.getMode()==='source'?editorViewOf(view):null,crew=app.metadataCache.getFileCache(file)?.headings?.find(h=>h.heading==='Crew');
  if(cm&&crew){
   const line=Math.max(1,Math.min(cm.state.doc.lines,crew.position.start.line+1));
   cm.dispatch({effects:EditorView.scrollIntoView(cm.state.doc.line(line).from,{y:'center'})});
   await new Promise<void>(resolve=>cm.requestMeasure({read:()=>undefined,write:()=>resolve()}));
   if(!page.isConnected||view?.file!==file||view.getMode()!=='source')return;
  }else await app.workspace.openLinkText('#Crew',file.path,false);
  for(let i=0;i<20&&!shelf;i++){shelf=find();if(!shelf)await new Promise(r=>win?.setTimeout(r,75));}
 }
 if(!shelf)return;
 scrollLibraryElement(shelf, {block:'center'});
 // Reading view draws the sections it scrolls past, which can push the shelf on; settle on it once they have.
 for(let i=0;i<3;i++){await new Promise(r=>win?.setTimeout(r,450));const box=shelf.getBoundingClientRect(),h=win?.innerHeight??0;if(box.top>=0&&box.bottom<=h)break;shelf.scrollIntoView({block:'center'});}
 shelf.addClass('is-found');win?.setTimeout(()=>shelf?.removeClass('is-found'),1200);
}
async function run(fn:()=>unknown):Promise<void>{try{await fn();}catch(error){showFailure(error);}}
