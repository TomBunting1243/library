import {requiresScopedTitle} from './media-edit-scope';
import {baseTitleMedium, captureOrderScope, orderMedium, orderValue} from './base-order';
import {animateDecoration} from './motion-runtime';
import {libraryMotionReduced} from './motion-preference';
import {stateLine} from './kit/state';
import {showFailure} from './failure-notice';
import {statusToneOf} from './status-tone';
import {LEGACY_MEDIA_FOLDERS, resolveMediaFolder} from './media-folders';
import {playlistSourceIssue, playlistSourceRoot} from './playlist-source';
import {isWorkPlaylist, playlistFolderMedium, playlistFolder, playlistState} from './playlist-model';
import {GRADES, type Medium} from './media-lens-schemas';
import {cardMoreButton,cardQueueChip} from './quick-sheet';
import {Menu,Platform,setIcon,parseYaml} from 'obsidian';
import {showToast,undoToast} from './undo-toast';
import {coverImage} from './cover-pool';
import {isTrackingFrontmatter,isTrackingKind,isTrackingNote} from './tracking-write-retired';
import type {App,BasesEntry,BasesView,BasesViewConfig,QueryController,TFile} from 'obsidian';
import {createBaseEntryAdapter,groupHeading,isLiveBaseEntry,plainBaseFact,plainBaseValue} from './bases-adapter';
import {posterColumns,queueOrder,queueNeedsTidy,movedQueuePosition,type LibraryBaseEntry} from './bases-model';
import {QueueDragMotion,captureQueueFrame,flipQueue,type QueueSlot} from './queue-motion';
import {VirtualRows} from './bases-virtual';
import {leavingBase, returnToBase} from './bases-navigation';
import {QueuePartialError} from './queue-journal';
import {checkCurrentBookFolder, isScopedBookPath} from './book-folder-scope';
import type {BookBatchScope} from './book-batch-scope';
import type {CompletionMonth,CompletionMedium} from './completion-month';
import {buildTimelineModel,renderTimeline} from './bases-timeline';
import {setLiveJump} from './timeline-month-jump';
import {aggregateChart,renderChart} from './bases-chart';
import {loadChunk} from './module-loader';
import type {attachHubKeys} from './hub-keys-view';
import {thumbSource} from './thumbnails';
import {pluginById} from './host-seams';
import {downloadedFirst,isDownloaded,paintPosterSignals,paintRowGlyphs,posterSignals,quickNoteLine} from './poster-signals';
import {canSelect,mountSelectButton,paintSelected,selectGesture,selectionFor,type HubSelection} from './hub-selection';
import type {BasesServices} from './bases-views';
import type {LibraryIndex} from './lens-index';
import {basesHeightKey, rememberBasesHeight, releaseBasesHeight, paintBasesSkeleton, type BasesKind} from './bases-view-frame';

interface RowSpec {key:string;entries:LibraryBaseEntry[];nativeEntries?:BasesEntry[];heading?:string;count?:number;ordinal?:number;}
const options=(config:BasesViewConfig,key:string,fallback:unknown)=>config.get(key)??fallback;
const REMOVABLE:Record<string,string>={Queue:'Queue',Backlog:'Backlog',Completed:'Watched',Upcoming:'Upcoming'};

export const approvedReason=(error:unknown):string=>{const message=error instanceof Error?error.message:'';return /^(?:order needs tidying|file changed|preview only)$/u.test(message)?message:'try again';};
const text=(value:unknown):string=>Array.isArray(value)?value.map(text).filter(Boolean).join(', '):typeof value==='string'||typeof value==='number'||typeof value==='boolean'?String(value):'';
export function statusColor(status:string):string {return statusToneOf(status);}
function localRasterTarget(raw:unknown):string {
    const first:unknown=Array.isArray(raw)?raw[0]:raw;
    if(typeof first!=='string')return '';
    const value=first.trim(),target=(/^!?\[\[([^[\]|]+)(?:\|[^[\]|]+)?\]\]$/u.exec(value)?.[1]??value).trim();
    if(!/\.(?:png|jpe?g|gif|webp|avif|bmp)$/iu.test(target)||/[:\\?#[\]|\p{Cc}]/u.test(target)
        ||target.split('/').some(part=>!part.trim()||/^\.{1,2}$/u.test(part.trim())))return '';
    return target;
}
/** Cover-bearing playlist members in their playlist order, or annual grade order. */
export function playlistFaces(app:App,index:LibraryIndex,file:TFile,read?:BasesServices['readPlaylistFolders']):TFile[] {
    const fm=app.metadataCache.getFileCache(file)?.frontmatter??{};
    const front=(f:TFile)=>app.metadataCache.getFileCache(f)?.frontmatter??{};
    const localOnly=isTrackingNote(app,file);
    const covers=(f:TFile)=>{
        const fields=front(f),raw:unknown=fields.display_cover||fields.Cover;
        return Boolean(raw&&(!(localOnly||isTrackingNote(app,f))||localRasterTarget(raw)));
    };
    if(text(fm['Playlist Kind']).toLowerCase()==='annual'){
        const medium=({movie:'movie',tv:'tv',book:'book',game:'game','video game':'game'} as Record<string,Medium>)[text(fm['Media Type']).toLowerCase()];
        if(!medium)return [];
        const genres=(value:unknown)=>[value??[]].flat().map(v=>text(v).replace(/^\[\[|\]\]$/gu,'').toLowerCase());
        const excluded=genres(fm['Exclude Genre']),required=genres(fm['Require Genre']);
        const rank=(value:unknown)=>{const i=GRADES.indexOf(text(value));return i<0?GRADES.length:i;};
        return index.rows(medium).filter(row=>{const g=genres(row.frontmatter.Genre);return Number(row.year)===Number(fm.Year)&&!excluded.some(x=>g.includes(x))&&(!required.length||required.some(x=>g.includes(x)))&&covers(row.file);}).sort((a,b)=>rank(a.frontmatter.Rating)-rank(b.frontmatter.Rating)||a.title.localeCompare(b.title)).slice(0,4).map(row=>row.file);
    }
    const work=isWorkPlaylist(fm,file.path),medium=work?playlistFolderMedium(file.path,read,fm):undefined;
    if(work&&Object.hasOwn(fm,'Playlist Source Folder')&&(!medium||playlistSourceIssue({medium,root:playlistSourceRoot(medium,read),path:file.path,fm})))return [];
    // Match the page's legacy mixed-list navigation for stock Movie playlists.
    const stockMovie=medium==='movie'&&file.path.startsWith(LEGACY_MEDIA_FOLDERS.movie+'/Playlists/');
    const folder=medium&&!stockMovie&&read?playlistFolder(app,medium,read):undefined;
    let files=playlistState(app,file,folder).entries.map(entry=>entry.file);
    if(!work&&!files.length){const seen=new Set<string>();files=(app.metadataCache.getFileCache(file)?.links??[]).flatMap(link=>{const dest=app.metadataCache.getFirstLinkpathDest(link.link,file.path);if(!dest||seen.has(dest.path))return [];seen.add(dest.path);return [dest];});}
    return files.filter(covers).slice(0,4);
}


const STATE_LINES:Record<'empty'|'filtered'|'property'|'chart'|'limited'|'unavailable',string>={
    empty:'No titles in this view yet.',
    filtered:'No matches. Try clearing a filter.',
    property:'Choose a date property in view options.',
    limited:'Remove the result limit to include every month.',
    unavailable:'Couldn’t display the chart. Reopen the note.',
    chart:'No data to chart. Check the filters.',
};

const POSTER_ROWS=new Map<string,number>();
export class LibraryBasesRenderer {
    private virtual:VirtualRows|null=null;private observer:ResizeObserver|null=null;private entries:LibraryBaseEntry[]=[];private rowSpecs:RowSpec[]=[];private peers=new Map<string,LibraryBaseEntry[]>();private pressTimers=new Map<HTMLElement,number>();private nodes=new Map<string,HTMLElement>();private enriched=new Set<string>();private playlistFacesCache=new Map<string,TFile[]>();private enrichQueue=new Map<string,LibraryBaseEntry>();/**/private cardWidth=170;private shows=new Map<string,{progress:number|null;step:string|undefined}>();private enrichTimer:number|undefined;private cards=new WeakMap<HTMLElement,{entry:LibraryBaseEntry}>();private disposed=false;private generation=0;private chartPass=0;private pending=new Set<Promise<void>>();private chartWork:Promise<void>=Promise.resolve();private cleanupTimeline:(()=>void)|undefined;private cleanupChart:(()=>void)|undefined;private dragPath:string|null=null;private dragTimer:number|undefined;private pointerId:number|null=null;private dragOriginY=0;private dragCurrentY=0;private dragNode:HTMLElement|null=null;
    private hubKeys:ReturnType<typeof attachHubKeys>|null=null;private hubKeysLoading=false;
    private readonly workPlaylistCovers = new Map<string, {file: TFile; sources: Set<string>}>();
    private readonly pendingWorkCovers = new Set<string>();
    private width=-1;
    private rowPaintDeferred=false;
    private mixedMedia=false;
    private reflowFile?:TFile;

    private selection:HubSelection|null=null;private releaseSelect?:()=>void;
    private posterAdapter:((entry:BasesEntry)=>LibraryBaseEntry)|undefined;

    private uniformBadge=false;private posterEntries=new Map<BasesEntry,LibraryBaseEntry>();
    private queueWritable = false;
    private queuePreview=new Map<string,{position:number|null;stale:Set<number|null>}>();
    private dragOriginX=0;private dragExpected:Promise<string|null>|null=null;private dragBooks?:BookBatchScope;private dragIsMouse=false;private dragEntry:LibraryBaseEntry|null=null;private motion:QueueDragMotion|null=null;private moveBusy=false;private refreshAfterMotion=false;private dragListeners:Array<[string,EventListener]>=[];
    constructor(
        private view:BasesView, private nativeController:QueryController, private root:HTMLElement,
        private scroll:HTMLElement, private kind:BasesKind, private services:BasesServices
    ) {

        this.view.registerDomEvent(this.root,'keydown',event=>{if(event.key!==' '||event.metaKey||event.ctrlKey||event.altKey||!this.selection?.active)return;const node=(event.target as HTMLElement).closest<HTMLElement>('a'),entry=node&&this.cards.get(node)?.entry;if(!entry||!this.choosable(entry))return;event.preventDefault();this.selection.toggle(entry.file.path);});
        if(!Platform.isMobile&&(kind==='posters'||kind==='up-next'))this.view.registerDomEvent(this.root,'focusin',event=>{const card=event.target as HTMLElement;if(!card.matches('.library-poster,.library-queue-row')||this.hubKeys||this.hubKeysLoading)return;this.hubKeysLoading=true;void loadChunk<typeof import('./chunks/hub-keys')>('hub-keys').then(chunk=>{if(this.disposed)return;this.hubKeys=chunk.attachHubKeys(this.root,{layout:()=>this.rowSpecs.filter(row=>!row.heading).map(row=>(row.nativeEntries??row.entries).map(entry=>entry.file.path)),order:()=>this.selectionOrder(),node:path=>this.nodes.get((this.kind==='posters'?'poster:':'queue:')+path)??null,reveal:path=>{const row=this.rowSpecs.find(row=>(row.nativeEntries??row.entries).some(entry=>entry.file.path===path));if(row)this.virtual?.revealInFlow(row.key);},open:(path,tab)=>{const file=this.app.vault.getFileByPath(path);if(file)this.openCard(file,tab);},canSelect:path=>{const file=this.app.vault.getFileByPath(path);return !!file&&canSelect(this.app,file);},sheet:(path,focus,closed)=>{const file=this.app.vault.getFileByPath(path);if(file&&this.bookInView(file))this.services.quickSheet?.(file,{focus,closed});},selection:()=>this.selection,stopKey:()=>this.heightKey()});}).catch(()=>{this.hubKeysLoading=false;});});
        if(typeof root.ownerDocument.defaultView?.ResizeObserver==='function'){
            this.observer=new root.ownerDocument.defaultView.ResizeObserver(records=>{
                if(this.disposed)return;
                const rect=records.at(-1)?.contentRect,width=Math.round(rect?.width??0);
                // A detached grid or queue has no usable width. Keep its last rows for reattachment.
                if((kind==='posters'||kind==='up-next')&&width<=0)return;
                const key=this.heightKey();
                if(key&&rect&&rect.height>0&&!this.root.hasClass('is-reserved')&&!this.root.hasClass('is-section-empty')&&!this.scroll.querySelector(':scope > .library-bases-skeleton'))rememberBasesHeight(key,Math.round(rect.height));
                // Height-only notifications leave measured rows alone.
                const widthChanged=width!==this.width;
                if(widthChanged){this.width=width;this.virtual?.resetMeasured();}
                if(this.rowPaintDeferred)this.redraw();
                else if(widthChanged)this.paint(true);
            });
            this.observer.observe(this.root);
        }
        this.view.register(()=>{this.disposed=true;this.generation++;this.states.abort();this.releaseSelect?.();this.hubKeys?.dispose();this.observer?.disconnect();this.virtual?.dispose();this.cleanupChart?.();this.cleanupTimeline?.();this.cancelDrag();for(const timer of this.pressTimers.values())this.root.ownerDocument.defaultView!.clearTimeout(timer);this.pressTimers.clear();this.nodes.clear();this.queuePreview.clear();this.posterEntries.clear();});



        let wasReady=services.index.isReady;
        this.view.register(services.index.on('changed', paths => {
            if (this.disposed) return;
            const ready = services.index.isReady;
            const becameReady = ready && !wasReady;
            wasReady = ready;
            if (becameReady || this.kind === 'up-next' && this.services.bookFolders && paths.some(path => this.peers.has(path)) || this.tvFolders().some(folder => paths.some(path => path === folder || path.startsWith(folder + '/')))) {
                this.redraw();
            } else {
                this.invalidateWorkCovers(paths);
            }
        }));
        // Link resolution can arrive after metadata has already been indexed.
        if (kind === 'posters') this.view.registerEvent(services.app.metadataCache.on('resolve', file => this.invalidateWorkCovers([file.path])));

        if(kind==='chart'||kind==='timeline')this.view.registerEvent(services.app.workspace.on('css-change',()=>this.redraw()));
        if (kind === 'timeline' && services.watchPlaylistFolders)
            this.view.register(services.watchPlaylistFolders(() => this.onDataUpdated()));
        if((kind==='posters'||kind==='up-next')&&services.watchPlaylistFolders) this.view.register(services.watchPlaylistFolders(()=>{
            if(this.disposed)return;
            this.mountSelect();
            this.paintChosen();
            // A displaced Work list can become scoped again without a Base data change.
            if(this.workPlaylistCovers.size) this.redraw();
        }));
        this.redraw();
    }
    private get app(){return this.view.app;}
    private get config(){return this.view.config;}
    private get data(){return this.view.data;}
    private get allProperties(){return this.view.allProperties;}
    private heightKey():string {return basesHeightKey(this.nativeController,this.config,this.kind);}
    /** The folders whose notes feed this view's TV progress: each TV show it shows (seasons and episodes live under it). */
    private tvFolders():string[] {const folders=new Set<string>();for(const entry of this.data?.data??[]){const path=entry.file.path;if(path.startsWith('Library/TV/'))folders.add(path.slice(0,path.lastIndexOf('/')));}return [...folders];}
    private movieYearsSnapshot:{token:string;movieEventYears?:true;completionMedium?:CompletionMedium;calendarMonth?:string;dateProperties:Partial<Record<LibraryBaseEntry['medium'],string>>;episodeDateProperty:string;optionTokens:Record<string,string>}={token:'unknown',dateProperties:{},episodeDateProperty:'Date Watched',optionTokens:{}};
    private movieYearsReuse:{generation:number;signature:string}|undefined;
    /** Internal controller compatibility seam: unsupported representations preserve the existing Timeline. */
    private movieYearEligibility():typeof this.movieYearsSnapshot {
        const snapshot:typeof this.movieYearsSnapshot={token:'unknown',dateProperties:{},episodeDateProperty:'Date Watched',optionTokens:Object.fromEntries(['date-movie','date-tv','date-book','date-game','date-other','date-episode','group-by'].map(key=>[key,'unknown']))};
        const parts:unknown[]=[];
        const record=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null);
        const own=(value:Record<string,unknown>,key:string)=>Object.hasOwn(value,key);
        const canonical=(value:unknown,depth=0):string=>{
            if(depth>8)throw new Error('Unsupported query depth');
            if(Array.isArray(value))return '['+value.map(item=>canonical(item,depth+1)).join(',')+']';
            if(record(value))return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key],depth+1)).join(',')+'}';
            if(value===null||['string','number','boolean'].includes(typeof value))return JSON.stringify(value);
            throw new Error('Unsupported query value');
        };
        const finish=(eligible=false,medium?:CompletionMedium)=>{snapshot.movieEventYears=eligible&&medium==='movie'?true:undefined;snapshot.completionMedium=eligible&&(medium==='movie'||medium==='book')&&this.services.openCompletionMonth?medium:undefined;if(snapshot.completionMedium){const now=new Date();snapshot.calendarMonth=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;}snapshot.token=JSON.stringify([...parts,eligible,snapshot.completionMedium??null,!!this.services.openCompletionMonth]);return snapshot;};
        try {
            const rawDates:Partial<Record<CompletionMedium,unknown>>={};let movieDate:unknown;
            for(const medium of ['movie','tv','book','game','other','episode'] as const){
                const raw=this.config.get('date-'+medium);if(medium==='movie'||medium==='book'||medium==='game')rawDates[medium]=raw;if(medium==='movie')movieDate=raw;snapshot.optionTokens['date-'+medium]=raw==null?'null':canonical(raw);
                const date=text(raw??(medium==='episode'?'Date Watched':'Date Completed')).replace(/^note\./u,'');
                if(medium==='episode')snapshot.episodeDateProperty=date;else snapshot.dateProperties[medium]=date;
                parts.push(['date',medium,raw===undefined?'absent':canonical(raw),date]);
            }
            const group=this.config.get('group-by'),nativeGroup=this.config.get('groupBy'),limit=this.config.get('limit'),directLimit=(this.config as BasesViewConfig&{limit?:unknown}).limit;
            snapshot.optionTokens['group-by']=group==null?'null':canonical(group);parts.push(['get-group',group==null?'absent':canonical(group),nativeGroup==null?'absent':canonical(nativeGroup),limit==null?'absent':canonical(limit),directLimit==null?'absent':canonical(directLimit)]);
            const properties=this.allProperties.filter(id=>id.replace(/^(?:note|formula)\./u,'')==='Type');
            const media=this.data.data.map(createBaseEntryAdapter(this.app,properties)).map(entry=>entry.medium);
            const keyed=this.data.groupedData.some(group=>group.hasKey());parts.push(['media',media],['runtime-keyed',keyed]);
            const controller=this.nativeController as unknown as {currentFile?:{path?:unknown};viewName?:unknown;getQueryViewNames?:unknown;query?:unknown};
            const path=controller.currentFile?.path,name=this.config.name,selected=controller.viewName;
            parts.push(['identity',path??null,name??null,selected??null]);
            const bindings:Record<string,{medium:CompletionMedium;name:string;filters:string[]}>= {
                'Library/Movies/Movies.md':{medium:'movie',name:'By date watched',filters:['file.folder == "Library/Movies"','Status == "Completed"']},
                'Library/Books/Books.md':{medium:'book',name:'By date finished',filters:['file.inFolder("Library/Books")','note.Type == "book"','Status == "Completed"']},
                'Library/Video Games/Video Games.md':{medium:'game',name:'By date finished',filters:['file.folder == "Library/Video Games"','Status == "Completed"']}
            };
            const binding=typeof path==='string'?bindings[path]:undefined;
            if(this.kind!=='timeline'||!binding||name!==binding.name||selected!==name)return finish();
            // The hub stays at its authored location. The Book month picker and writer both support
            // a selected collection. Movie month logging still uses the standard Movie bridge.
            if (this.services.bookFolders && (binding.medium === 'book' || binding.medium === 'movie')) {
                const {selection, revision} = this.services.bookFolders();
                const medium = binding.medium;
                const resolved = resolveMediaFolder(this.app.vault, medium, selection);
                const root = 'folder' in resolved ? resolved.path : undefined;
                parts.push(['completion-root', root ?? null, revision]);
                if (!root || this.services.index.scopedFolderPath(medium) !== root
                    || medium === 'movie' && root !== 'Library/Movies'
                    || this.data.data.some(({file}) => !this.services.index.isScopedMember(medium, file)
                        || baseTitleMedium(file.path, this.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) !== medium)) return finish();
                if (medium === 'book') binding.filters[0] = 'file.inFolder(' + JSON.stringify(root) + ')';
            }
            if(typeof controller.getQueryViewNames!=='function'||!controller.query||typeof controller.query!=='object')return finish();
            const query=controller.query as {views?:unknown;toString?:unknown},views=query.views,serialize=query.toString;
            const queryGrouped=['groupBy','group-by'].some(key=>Object.hasOwn(query,key));parts.push(['live-query-grouping',queryGrouped]);if(queryGrouped)return finish();
            const names:unknown=controller.getQueryViewNames.call(controller);
            if(!Array.isArray(names)||!names.every(value=>typeof value==='string')||!Array.isArray(views)||views.length>64||!views.every(view=>view!==null&&typeof view==='object')||typeof serialize!=='function'||serialize===Object.prototype.toString)return finish();
            const source:unknown=serialize.call(query);
            if(typeof source!=='string'||!source.trim()||source==='[object Object]'||source.length>1048576)return finish();
            const parsed:unknown=parseYaml(source);
            if(!record(parsed)||!Array.isArray(parsed.views)||parsed.views.length>64||!parsed.views.every(record))return finish();
            const configured=parsed.views.filter(view=>view.name===name),live=views.filter(view=>(view as Record<string,unknown>).name===name);
            parts.push(['names',names,views.map(view=>(view as Record<string,unknown>).name),parsed.views.map(view=>view.name)],['base',canonical(parsed.filters??null),Object.keys(parsed).sort()]);
            if(configured.length!==1||live.length!==1||names.filter(value=>value===name).length!==1)return finish();
            const descriptor=configured[0],live0=live[0] as Record<string,unknown>;
            // Obsidian's live view configs are runtime objects (query back-reference, data, groupOrder), not plain YAML records:
            // compare only the audited fields, and refuse any live grouping, filter or limit outright.
            const set=(value:unknown)=>value!=null&&value!==''&&!(Array.isArray(value)&&!value.length)&&!(record(value)&&!Object.keys(value).length);
            if(['groupBy','group-by','filters','filter','limit'].some(key=>set(live0[key])))return finish();
            const audited=(view:Record<string,unknown>)=>({type:view.type,name:view.name,...(own(view,'date-movie')||view['date-movie']!==undefined?{'date-movie':view['date-movie']??null}:{})});
            const actual=audited(live0);parts.push(['selected',canonical(audited(descriptor)),canonical(actual)]);
            if(descriptor.type!=='library-timeline'||actual.type!=='library-timeline'||canonical(audited(descriptor))!==canonical(actual)||canonical(names)!==canonical(views.map(view=>(view as Record<string,unknown>).name))||canonical(names)!==canonical(parsed.views.map(view=>view.name)))return finish();
            const filters=parsed.filters;
            if(Object.keys(parsed).some(key=>!['filters','formulas','properties','views'].includes(key))||['formulas','properties'].some(key=>own(parsed,key)&&!record(parsed[key]))||!record(filters)||Object.keys(filters).length!==1||!Array.isArray(filters.and)||filters.and.length!==binding.filters.length||!filters.and.every(value=>typeof value==='string')||new Set(filters.and).size!==binding.filters.length||!binding.filters.every(filter=>(filters.and as unknown[]).includes(filter)))return finish();
            if(['groupBy','group-by','filters','filter','limit'].some(key=>own(descriptor,key))||group!=null||nativeGroup!=null||keyed||media.some(medium=>medium!==binding.medium)||Number(limit??0)!==0||Number(directLimit??0)!==0)return finish();
            const dateKey='date-'+binding.medium,raw=binding.medium==='movie'?movieDate:rawDates[binding.medium];
            if(own(descriptor,dateKey)&&(typeof descriptor[dateKey]!=='string'||raw==null||typeof raw!=='string'||descriptor[dateKey].replace(/^note\./u,'')!==raw.replace(/^note\./u,'')))return finish();
            if(raw!=null&&typeof raw!=='string'||snapshot.dateProperties[binding.medium]!=='Date Completed')return finish();
            return finish(true,binding.medium);
        } catch {
            // expected: unsupported/throwing native controller, getter or query serialization makes this capability unknown.
            parts.push('unknown');return finish();
        }
    }
    /** The view has painted: it takes its own height again. */
    private release():void {if(releaseBasesHeight(this.root))this.virtual?.refreshPageViewport();}
    private state(kind:'empty'|'filtered'|'index'|'property'|'chart'|'limited'|'unavailable'):void {
        this.root.toggleClass('is-section-empty',kind==='empty'&&Boolean(this.root.closest('.folio-hub')));
        this.root.setAttribute('aria-busy',kind==='index'?'true':'false');
        this.chartPass++;this.cleanupChart?.();this.cleanupChart=undefined;this.cleanupTimeline?.();this.cleanupTimeline=undefined;this.virtual?.dispose();this.virtual=null;this.rowSpecs=[];this.scroll.replaceChildren();this.hubKeys?.paint();
        if(this.kind==='timeline'&&(kind==='empty'||kind==='filtered'||kind==='property')){
            setLiveJump(this.scroll,()=>false);this.cleanupTimeline=()=>setLiveJump(this.scroll,null);
        }
        this.release();
        if(kind==='index'){paintBasesSkeleton(this.root,this.scroll,this.kind);return;}
        // Every other state is one line with its next step (the kit's state line).
        this.states.abort();this.states=new AbortController();
        const guide=(kind==='empty'||kind==='filtered'||kind==='chart')&&this.hasVisibleFilter();
        stateLine(this.scroll,{kind:kind==='unavailable'?'failed':'empty',text:guide?'No matches. Check Filter in the toolbar.':STATE_LINES[kind],signal:this.states.signal});
    }
    private hasVisibleFilter():boolean {
        const header=(this.nativeController as QueryController&{viewHeaderEl?:HTMLElement}).viewHeaderEl;
        const filter=header?.querySelector<HTMLElement>('.bases-toolbar .bases-toolbar-filter-menu');
        if(!filter||filter.closest('[hidden], [aria-hidden="true"], .folio-hub')||filter.matches(':disabled, [aria-disabled="true"]'))return false;
        return filter.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})??filter.getClientRects().length>0;
    }
    /** The state line's lifetime: ended on every state change and on unload. */
    private states=new AbortController();

    private signature='';
    onDataUpdated():void {
        if(this.disposed)return;const data=this.data;
        // Charts redraw every time (their values are aggregates of other notes' fields).
        if(data&&this.services.index.isReady&&this.kind!=='chart'){const next=this.dataSignature();if(next===this.signature)return;this.signature=next;}
        this.redraw();
    }
    /** The view's results in order (each note's path and modified time), their groups, and the options it draws with. */
    private dataSignature():string {
        // onDataUpdated and its immediate redraw share one capture; a later update always captures afresh.
        const reuse=this.kind==='timeline'&&this.movieYearsReuse?.generation===this.generation&&this.movieYearsReuse.signature===this.signature;
        const timeline=this.kind==='timeline'?(reuse?this.movieYearsSnapshot:(this.movieYearsSnapshot=this.movieYearEligibility())):undefined;
        const options=['limit','badge-property','meta-fact-property','show-progress','show-favorite','downloaded-first','group-order','playlist-order','chart-type','measure','group-by','number-property','split-by','date-bucket','date-movie','date-tv','date-book','date-game','date-other','date-episode'].map(key=>timeline&&Object.hasOwn(timeline.optionTokens,key)?timeline.optionTokens[key]:JSON.stringify(this.config.get(key)??null));
        // Equal counts do not imply equal membership. A native group change can leave the
        // flat result and every file's mtime untouched.
        const groups=this.data.groupedData.map(group=>JSON.stringify([group.key?.toString(),group.hasKey()
            ?group.entries.map(entry=>entry.file.path):group.entries.length]));
        // Each note's path and modified time, in result order: a note's own values change only with its modified time, and a
        // formula reading other notes (a playlist's order) changes the order. No value is read, so a long list stays lazy.
        const signature=[this.data.data.map(entry=>entry.file.path+'@'+entry.file.stat.mtime).join('|'),String(this.hasNativeRefinement()),this.kind==='up-next'?String(this.limited()):'',timeline?.token??'',timeline?.calendarMonth??'',groups.join('|'),options.join('|'),this.allProperties.join(',')].join('#');
        this.movieYearsReuse=timeline&&!reuse&&signature!==this.signature?{generation:this.generation,signature}:undefined;
        return signature;
    }
    private redraw():void {
        if(this.disposed)return;
        this.signature=this.data&&this.services.index.isReady?this.dataSignature():'';
        if(this.motion||this.moveBusy){this.refreshAfterMotion=true;return;}if(!this.services.index.isReady){this.state('index');return;}
        if(!this.data)return;const generation=++this.generation;



        queueMicrotask(()=>{if(this.disposed||generation!==this.generation||this.deferRowPaint())return;this.rowPaintDeferred=false;this.enriched.clear();this.refreshPlaylistCovers();const properties=this.renderProperties();

        this.posterEntries.clear();{const paths=new Set(this.data.data.map(entry=>entry.file.path));for(const key of this.nodes.keys())if(!paths.has(key.slice(key.indexOf(':')+1)))this.nodes.delete(key);for(const path of this.shows.keys())if(!paths.has(path))this.shows.delete(path);}if(this.kind==='posters'){this.posterAdapter=createBaseEntryAdapter(this.app,properties,this.posterProjection(properties));{const badgeProp=text(options(this.config,'badge-property','Status')).replace(/^note\./u,''),seen=new Set(this.data.data.map(entry=>text(badgeProp.startsWith('formula.')?plainBaseValue(entry.getValue(badgeProp as `formula.${string}`)):this.app.metadataCache.getFileCache(entry.file)?.frontmatter?.[badgeProp])));/**/this.uniformBadge=this.data.data.length>1&&seen.size===1;}this.entries=[];}else this.entries=this.data.data.map(createBaseEntryAdapter(this.app,properties));for(const entry of this.entries){const pending=this.queuePreview.get(entry.file.path);if(!pending)continue;if(entry.queuePosition===pending.position||!pending.stale.has(entry.queuePosition)){this.queuePreview.delete(entry.file.path);continue;}entry.queuePosition=pending.position;entry.properties['Queue Position']=pending.position;}this.paint();this.release();});
    }
    private refreshPlaylistCovers(): void {
        this.playlistFacesCache.clear();
        this.workPlaylistCovers.clear();
        this.pendingWorkCovers.clear();
        if(this.kind!=='posters')return;
        for(const {file} of this.data.data){
            const fm=this.app.metadataCache.getFileCache(file)?.frontmatter??{};
            const work=isWorkPlaylist(fm,file.path);
            if(!work&&text(fm.Type).toLowerCase()!=='playlist')continue;
            const faces = playlistFaces(this.app, this.services.index, file, this.services.readPlaylistFolders);
            this.playlistFacesCache.set(file.path, faces);
            if (work) {
                this.workPlaylistCovers.set(file.path, {file, sources: new Set(faces.map(face => face.path))});
            }
        }
    }
    private invalidateWorkCovers(paths: string[]): void {
        if (this.disposed || !this.services.index.isReady || !this.workPlaylistCovers.size) return;
        const scheduled = this.pendingWorkCovers.size > 0;
        const links = this.app.metadataCache.resolvedLinks;
        for (const [playlist, {sources}] of this.workPlaylistCovers) {
            // Keep the previous cover sources so a disappearing backlink still reaches its playlist.
            if (paths.some(path => path === playlist || sources.has(path) || links?.[path]?.[playlist] > 0)) {
                this.pendingWorkCovers.add(playlist);
            }
        }
        if (scheduled || !this.pendingWorkCovers.size) return;
        queueMicrotask(() => {
            const pending = [...this.pendingWorkCovers];
            this.pendingWorkCovers.clear();
            if (this.disposed || !this.services.index.isReady) return;
            for (const path of pending) {
                const playlist = this.workPlaylistCovers.get(path);
                if (!playlist) continue;
                const faces = playlistFaces(this.app, this.services.index, playlist.file, this.services.readPlaylistFolders);
                playlist.sources = new Set(faces.map(face => face.path));
                this.playlistFacesCache.set(path, faces);
                const card = this.nodes.get('poster:' + path);
                const entry = card?.isConnected && this.root.contains(card) ? this.cards.get(card)?.entry : undefined;
                if (entry && !entry.cover) this.poster(entry);
            }
        });
    }
    private posterProjection(properties:string[]) {
        const aliases=new Map(properties.map(property=>[property,property.replace(/^(?:note|formula|file)\./u,'')]));
        const forced=new Set([text(options(this.config,'badge-property','Status')),text(options(this.config,'meta-fact-property',''))].map(id=>id.replace(/^(?:note|formula|file)\./u,'')));
        const mediums:Record<string,string>={Director:'movie',Network:'tv',Author:'book','Primary Platform':'game',Platforms:'game',Pages:'book','Current Page':'book',plex_watch_progress:'movie','Publish Year':'book','Release Year':'game','First Aired':'tv',Series:'tv',Show:'tv',Code:'tv'};
        let previous:unknown,medium='';
        return (property:string,values:Record<string,unknown>,entry:{file:{path:string}})=>{
            if(previous!==entry){previous=entry;const type=text(values.Type??values.type).toLowerCase(),path=entry.file.path;medium=type==='movie'||!type&&path.startsWith('Library/Movies/')?'movie':type==='tv'||type.startsWith('tv-')||!type&&path.startsWith('Library/TV/')?'tv':type==='book'||!type&&path.startsWith('Library/Books/')?'book':type==='game'||type==='video game'||!type&&path.startsWith('Library/Video Games/')?'game':'';}
            const alias=aliases.get(property)??property;return !medium||forced.has(alias)||!mediums[alias]||mediums[alias]===medium;
        };
    }
    private renderProperties() {
        // Native allProperties also contains expensive file links/backlinks and
        // every available field. Only evaluate what this selected view renders.
        const keys=new Set(['Title','Type','Year','Publish Year','Release Year','First Aired','display_cover','Cover']);
        const needed:Record<BasesKind,string[]>={posters:['Status','Favorite','Progress','plex_watch_progress','Pages','Current Page','Director','Network','Author','Primary Platform','Platforms','Series','Show','Code'],'up-next':['Series','Show','Code','Queue Position','Date Added','Next Step','Pages','Current Page'],timeline:['Rating','Code','Rewatches','Rereads','Director','Network','Author','Primary Platform','Platforms'],chart:[]};
        for(const key of needed[this.kind])keys.add(key);
        const ids:string[]=[];
        if(this.kind==='posters')ids.push(text(options(this.config,'badge-property','Status')),text(options(this.config,'meta-fact-property','')));
        if(this.kind==='timeline'){keys.add('Rewatches');keys.add('Rereads');for(const medium of ['movie','tv','book','game','other','episode'])ids.push(text(options(this.config,'date-'+medium,medium==='episode'?'Date Watched':'Date Completed')));}
        if(this.kind==='chart')for(const key of ['group-by','number-property','split-by'])ids.push(text(options(this.config,key,key==='group-by'?'Status':'')));
        return this.allProperties.filter(id=>ids.includes(id)||keys.has(id.replace(/^(?:note|formula)\./u,'')));
    }

    private nodeLimit():number {return Math.max(128,(this.data?.data.length??0)+16);}
    // A Base can project a different Type, and a Podcast's Show can look like TV.
    // Keep the original note's restriction in the card signature as well as at render.
    private localArtOnly(entry:LibraryBaseEntry):boolean {
        const props=entry.properties;
        return isTrackingFrontmatter(props)||isTrackingKind(props['note.Type'])||isTrackingKind(props['note.type'])
            ||isTrackingNote(this.app,entry.file);
    }
    private cover(file:TFile,raw:unknown,localOnly:boolean):{url:string;local?:TFile} {
        if(!localOnly)return {url:this.services.images.display(raw,'cover',file.path)};
        const target=localRasterTarget(raw);
        const local=target&&this.services.images.local(target,file.path);
        if(!local||(local.path!==target&&!local.path.endsWith('/'+target)))return {url:''};
        return {url:this.app.vault.getResourcePath(local),local};
    }
    private navigationKey():string {
        return this.heightKey() || JSON.stringify([this.kind,this.config?.name]);
    }
    private openCard(file:TFile,newTab:boolean,node?:HTMLElement):void {
        const leaf=this.app.workspace.getLeaf(newTab?'tab':false);
        const card=node??this.nodes.get((this.kind==='posters'?'poster:':'queue:')+file.path);
        const remember=!newTab&&card&&this.virtual&&this.cards.get(card)?.entry.file===file
            ? leavingBase(this.app,leaf,this.root,this.navigationKey(),file,this.virtual.rowInset(card)) : undefined;
        const opening=leaf.openFile(file);
        if(remember)void opening.then(remember,()=>{ /* No navigation to restore. */ });
    }
    private link(node:HTMLElement,entry:LibraryBaseEntry):void {
        const previous=this.pressTimers.get(node);if(previous!==undefined){node.ownerDocument.defaultView!.clearTimeout(previous);this.pressTimers.delete(node);}
        this.cards.set(node,{entry});
        node.onclick=event=>{
            if(node.dataset.suppressClick){delete node.dataset.suppressClick;event.preventDefault();return;}
            if((event.target as HTMLElement).closest('.library-queue-handle,.library-card-more'))return;
            event.preventDefault();
            const current=this.cards.get(node)?.entry;
            if(!current)return;
            const newTab=event.metaKey||event.ctrlKey;
            if(!newTab&&selectGesture(event,this.chosen(),current.file.path,this.choosable(current),()=>this.selectionOrder()))return;
            if(isLiveBaseEntry(this.app,current))this.openCard(current.file,newTab,node);
        };
        // Shift-click must not drag a text selection across the grid.
        node.onauxclick=event=>{if(event.button!==1)return;event.preventDefault();const current=this.cards.get(node)?.entry;if(current&&isLiveBaseEntry(this.app,current))void this.app.workspace.getLeaf('tab').openFile(current.file);};node.onmousedown=event=>{if(event.shiftKey)event.preventDefault();};
        node.oncontextmenu=event=>{event.preventDefault();this.menu(event.clientX,event.clientY,this.cards.get(node)!.entry);};
        let timer:number|undefined,startX=0,startY=0;node.onpointerdown=event=>{if(event.pointerType==='mouse'||this.selection?.active||(event.target as HTMLElement).closest('.library-queue-handle'))return;startX=event.clientX;startY=event.clientY;timer=node.ownerDocument.defaultView!.setTimeout(()=>{timer=undefined;this.pressTimers.delete(node);if(this.disposed||!node.isConnected)return;node.dataset.suppressClick='1';this.sheet(startX,startY,this.cards.get(node)!.entry);},500);this.pressTimers.set(node,timer);};
        const clear=()=>{if(timer!==undefined)node.ownerDocument.defaultView!.clearTimeout(timer);timer=undefined;this.pressTimers.delete(node);};node.onpointerup=clear;node.onpointercancel=clear;node.onpointermove=event=>{if(Math.hypot(event.clientX-startX,event.clientY-startY)>8)clear();};
    }

    private choosable(entry:LibraryBaseEntry):boolean {return this.kind!=='timeline'&&canSelect(this.app,entry.file);}
    private chosen():HubSelection|null {if(!this.selection&&this.kind!=='chart'){const selection=selectionFor(this.root,this.app);if(selection){this.selection=selection;this.view.register(selection.subscribe(()=>this.paintChosen()));}}return this.selection;}
    private selectionOrder():string[] {return this.rowSpecs.flatMap(spec=>spec.nativeEntries?.map(entry=>entry.file.path)??spec.entries.map(entry=>entry.file.path));}
    private marked(node:HTMLElement):HTMLElement {const selection=this.chosen();if(!selection?.active&&!node.classList.contains('is-selectable'))return node;const entry=this.cards.get(node)?.entry;if(entry)paintSelected(node,selection?.has(entry.file.path)===true,selection?.active===true&&this.choosable(entry));return node;}
    private paintChosen():void {for(const node of this.root.querySelectorAll<HTMLElement>('.library-poster,.library-queue-row'))this.marked(node);}
    /** Select, on a section that has titles to choose. */
    private mountSelect():void {
        if (this.kind !== 'posters' && this.kind !== 'up-next') return;
        const header = (this.nativeController as QueryController & {viewHeaderEl?: HTMLElement}).viewHeaderEl;
        const first = this.data?.data[0];
        if (!header || !first || !canSelect(this.app, first.file)) {
            this.releaseSelect?.();
            this.releaseSelect = undefined;
            return;
        }
        if (!this.releaseSelect) mountSelectButton(header, () => this.chosen(), dispose => {this.releaseSelect = dispose;}, this.app);
    }
    private bookInView(file: TFile, books?: BookBatchScope): boolean {
        if (!this.services.bookFolders) return file.path.startsWith('Library/');
        const fields = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        if (isTrackingNote(this.app, file) || Object.hasOwn(fields, 'jack_preview_of') || books && !books.active()) return false;
        const medium = baseTitleMedium(file.path, fields);
        if (medium !== 'book') {
            return !!medium && file.path.startsWith('Library/') && !requiresScopedTitle(file.path, this.services.bookFolders)
                && this.services.index.isScopedMember(medium, file);
        }
        if (!this.services.index.isScopedMember('book', file)) return false;
        if (!books) return true;
        try {
            if (!books.folder || !books.active() || !isScopedBookPath(file.path, books.folder)) return false;
            checkCurrentBookFolder(this.app.vault, books.folder);
            return true;
        } catch {return false;} // expected: an old chip or menu cannot acquire a later Books revision
    }

    private sheet(x:number,y:number,entry:LibraryBaseEntry):void {const open=this.services.quickSheet;if(open&&this.bookInView(entry.file)&&isLiveBaseEntry(this.app,entry))open(entry.file);else this.menu(x,y,entry);}
    private more(node:HTMLElement,entry:LibraryBaseEntry):void {const open=this.services.quickSheet;if(!open||!this.bookInView(entry.file))return;cardMoreButton(node,entry.title,()=>{const current=this.cards.get(node)?.entry??entry;if(this.bookInView(current.file)&&isLiveBaseEntry(this.app,current))open(current.file);},entry.file.path);}
    // Leaving a stored Wishlist status stays available even when new assignments are off.
    private onWishlist(entry: LibraryBaseEntry): boolean {
        if (entry.status !== 'Wishlist' || (entry.medium !== 'book' && entry.medium !== 'game')) return false;
        const fields = this.app.metadataCache.getFileCache(entry.file)?.frontmatter ?? {};
        return (fields.Status ?? fields.status) === 'Wishlist' && baseTitleMedium(entry.file.path, fields) === entry.medium;
    }
    private queueChip(node:HTMLElement,entry:LibraryBaseEntry,playlist:boolean):void {
        if ((!['Backlog', 'Index'].includes(entry.status) && !this.onWishlist(entry)) || !this.bookInView(entry.file)
            || playlist || !this.services.setStatus) return;
        const renderedPath = entry.file.path, books = this.bookBatch();
        cardQueueChip(node, entry.title, async () => {
            const current = this.cards.get(node)?.entry ?? entry;
            if (current.file !== entry.file || current.file.path !== renderedPath
                || entry.status === 'Wishlist' && !this.onWishlist(current)
                || !this.bookInView(current.file, books) || !isLiveBaseEntry(this.app, current)) return;
            return this.services.setStatus!(current.file, 'Queue').catch(error => showFailure(error, 'Couldn’t change ' + current.title + ' · try again'));
        }, entry.file.path);
    }
    private menu(x:number,y:number,entry:LibraryBaseEntry):void {
        if(!isLiveBaseEntry(this.app,entry))return;const peers=this.peers.get(entry.file.path)??this.entries,toGlobal=(local:number)=>this.entries.indexOf(peers[local]);const menu=new Menu();this.app.workspace.trigger('file-menu',menu,entry.file,'library');
        const books=this.bookBatch(),path=entry.file.path;
        if (this.kind === 'up-next' && this.movable(entry)) {
            const i = peers.indexOf(entry), last = peers.filter(peer => peer !== entry && peer.queuePosition !== null).length;
            const moves: Array<[string, number]> = [['Move to top', 0], ['Move up', i - 1], ['Move down', i + 1], ['Move to bottom', last]];
            for (const [name, local] of moves) {
                if (local < 0 || local > last || local === i) continue;
                menu.addItem(item => item.setTitle(name).onClick(() => {
                    if (this.peers.get(path) === peers) this.track(this.move(path, toGlobal(local), undefined, undefined, books, entry.file));
                }));
            }
        }


        const setStatus = this.services.setStatus;
        const label = this.onWishlist(entry) ? 'Wishlist' : entry.status === 'Completed' && entry.medium !== 'movie' ? 'Finished' : REMOVABLE[entry.status];
        if (setStatus && label && this.bookInView(entry.file, books)) {
            menu.addItem(item => item.setTitle(`Remove from ${label}`).setIcon('minus-circle').onClick(() => {
                if (entry.file.path !== path || label === 'Wishlist' && !this.onWishlist(entry)
                    || !this.bookInView(entry.file, books) || !isLiveBaseEntry(this.app, entry)) return;
                void setStatus(entry.file, 'Index').catch(error => showFailure(error, 'Couldn’t change ' + entry.title + ' · try again'));
            }));
        }

        menu.showAtPosition({x,y},this.root.ownerDocument);
    }
    private artwork(parent:HTMLElement,entry:LibraryBaseEntry,cls:string,localOnly:boolean):void {parent.replaceChildren();parent.className=cls;if(cls==='library-poster-cover'&&!entry.cover&&this.playlistFacesCache.has(entry.file.path)){this.playlistArt(parent,entry,localOnly);return;}const {url,local}=this.cover(entry.file,entry.cover,localOnly);const icon=entry.medium==='book'?'book-open':entry.medium==='game'?'gamepad-2':entry.medium==='tv'?'tv':'film';

        setIcon(parent,icon);parent.addClass('is-'+entry.medium);if(cls==='library-poster-cover'){parent.addClass('is-typographic');parent.createSpan({cls:'library-poster-typo',text:entry.title});}
        if(!url){parent.addClass('is-art-missing');return;}parent.addClass('has-art');

        const show=(src:string)=>{const img=coverImage(parent,src,()=>{img.remove();parent.removeClass('has-art','is-art-loaded');parent.addClass('is-art-missing');},Boolean(this.virtual));const loaded=()=>{img.removeClass('is-loading');parent.addClass('is-art-loaded');};img.onload=loaded;if(img.complete&&img.naturalWidth)loaded();else img.addClass('is-loading');};

        const thumbs=this.services.thumbnails,width=thumbs?.width(cls==='library-poster-cover'?this.cardWidth:44)??360,source=thumbs?.supported?(local??thumbSource(this.services.images.local(entry.cover,entry.file.path),url,width)):null;
        if(!thumbs||!source){show(url);return;}const known=thumbs.known(source,width);if(known){show(known);return;}
        // A remote cover draws now and its thumbnail is made for next time (a fetch would leave the tile blank meanwhile).
        if(typeof source==='string'){show(url);void thumbs.get(source,width);return;}
        const id=typeof source==='string'?source:source.path;parent.dataset.coverFor=id;void thumbs.get(source,width).then(thumb=>{if(!this.disposed&&parent.dataset.coverFor===id&&!parent.querySelector('img'))show(thumb??url);});}
    private playlistArt(parent:HTMLElement,entry:LibraryBaseEntry,localOnly:boolean):void {
        const members=this.playlistFacesCache.get(entry.file.path)??[];
        const faces=members.flatMap(file=>{
            const fm=this.app.metadataCache.getFileCache(file)?.frontmatter??{},raw:unknown=fm.display_cover||fm.Cover;
            const restricted=localOnly||isTrackingNote(this.app,file);
            const art=restricted?this.cover(file,raw,true):undefined;
            return restricted&&!art?.local?[]:[{file,raw,art}];
        });
        if(!faces.length){setIcon(parent,'list-video');parent.addClass('is-art-missing');return;}
        const grid=faces.length>=4,mosaic=grid?parent.createDiv({cls:'library-poster-mosaic'}):parent;
        for(const {file,raw,art} of grid?faces:faces.slice(0,1)){
            const cell=grid?mosaic.createSpan():mosaic;
            const url=art?.url??this.services.images.display(raw,'cover',file.path);
            if(!url)continue;
            const show=(src:string)=>{const img=coverImage(cell,src,()=>img.remove(),Boolean(this.virtual));const loaded=()=>{img.removeClass('is-loading');parent.addClass('is-art-loaded');};img.onload=loaded;if(img.complete&&img.naturalWidth)loaded();else img.addClass('is-loading');};
            const thumbs=this.services.thumbnails,width=thumbs?.width(grid?this.cardWidth/2:this.cardWidth)??360,source=thumbs?.supported?(art?.local??thumbSource(this.services.images.local(raw,file.path),url,width)):null;
            if(!thumbs||!source){show(url);continue;}const known=thumbs.known(source,width);if(known){show(known);continue;}if(typeof source==='string'){show(url);void thumbs.get(source,width);continue;}
            void thumbs.get(source,width).then(thumb=>{if(!this.disposed&&(cell===parent||parent.contains(cell))&&!cell.querySelector('img'))show(thumb??url);});
        }
        parent.addClass('has-art');
    }
    private deferRowPaint():boolean {
        if((this.kind!=='posters'&&this.kind!=='up-next')||!this.observer||this.root.clientWidth>0)return false;
        this.rowPaintDeferred=true;
        return true;
    }
    private paint(reflow=false):void {
        if(this.disposed||this.motion||this.moveBusy||!this.services.index.isReady||!this.data||this.deferRowPaint())return;
        this.mountSelect();
        this.root.removeClass('is-section-empty');
        this.root.setAttribute('aria-busy','false');
        if(!(this.kind==='posters'?this.data.data.length:this.entries.length)){this.state(this.kind==='chart'?'chart':this.hasNativeRefinement()?'filtered':'empty');return;}

        if(this.kind==='timeline'&&this.limited()){this.state('limited');return;}
        if(this.kind==='timeline'){this.virtual?.dispose();this.virtual=null;const eligibility=this.movieYearsSnapshot;const model=buildTimelineModel(this.entries,{dateProperties:eligibility.dateProperties,movieEventYears:eligibility.movieEventYears,rewatchProperty:'Rewatches',groups:this.data.groupedData.some(g=>g.hasKey())?this.data.groupedData.map((g,i)=>({key:String(i),label:groupHeading(g.key),entries:g.entries.map(e=>this.entries.find(x=>x.file===e.file)!).filter(Boolean)})):undefined,episodeDateProperty:eligibility.episodeDateProperty});if(model.missingProperty){this.state('property');return;}this.cleanupTimeline?.();const generation=this.generation,token=eligibility.token;const monthCompletion=eligibility.completionMedium&&this.services.openCompletionMonth?{medium:eligibility.completionMedium,open:(context:CompletionMonth)=>{if(!this.disposed&&generation===this.generation&&this.movieYearEligibility().token===token)this.services.openCompletionMonth?.(context);}}:undefined;const timeline=renderTimeline(this.scroll,model,{app:this.services.app,monthCompletion,displayCover:e=>this.cover(e.file,e.cover,this.localArtOnly(e)).url,bindEntry:(node,e)=>this.link(node,e)});this.cleanupTimeline=()=>timeline.destroy();return;}
        if(this.kind==='chart'){this.chartWork=this.paintChart();return;}
        // Repack the row that spans the viewport by file, even if it is no longer first in its
        // new row. Only a live width change carries an anchor. A different query owns its position.
        const anchor=reflow?this.virtual?.anchor():undefined;
        const previous=anchor&&this.rowSpecs[anchor.index];
        const leading=previous?.nativeEntries??previous?.entries;
        // On a round trip the original file may now be in the middle of the leading row.
        const anchorFile=leading?.find(entry=>entry.file===this.reflowFile)?.file??leading?.[0]?.file;
        this.reflowFile=anchorFile;
        const specs:RowSpec[]=[];const byFile=new Map(this.entries.map(entry=>[entry.file,entry]));
        if(this.kind==='posters'){const ownWidth=this.root.clientWidth||760,columns=posterColumns(ownWidth<480?ownWidth:this.scroll.clientWidth||ownWidth);this.root.style.setProperty('--library-columns',String(columns));this.cardWidth=((ownWidth<480?ownWidth:this.scroll.clientWidth||ownWidth)-(columns-1)*12)/columns;const members=new Set(this.data.data.map(entry=>entry.file));

            const named=options(this.config,'group-order',null),order=Array.isArray(named)?named.map(text):[],rank=(key:string)=>{const i=order.indexOf(key);return i<0?order.length:i;};
            const grouped=order.length?[...this.data.groupedData].sort((a,b)=>rank(a.key?.toString()??'')-rank(b.key?.toString()??'')):this.data.groupedData;

            const gamesFirst=options(this.config,'downloaded-first',true)!==false,downloadedGame=(entry:BasesEntry)=>{const fm=this.app.metadataCache.getFileCache(entry.file)?.frontmatter??{};return (text(fm.Type).toLowerCase()==='game'||entry.file.path.startsWith('Library/Video Games/'))&&isDownloaded(fm,'game');};
            for(const group of grouped){const shown=group.entries.filter(entry=>members.has(entry.file)),groupEntries=gamesFirst?downloadedFirst(shown,downloadedGame):shown;const key=group.key?.toString()??'';if(group.hasKey())specs.push({key:'heading:'+key,entries:[],heading:groupHeading(group.key),count:groupEntries.length});for(let i=0;i<groupEntries.length;i+=columns)specs.push({key:'row:'+groupEntries[i].file.path,entries:[],nativeEntries:groupEntries.slice(i,i+columns)});}}
        else {
            this.peers.clear();const groups=this.data.groupedData.some(g=>g.hasKey())?this.data.groupedData:[{hasKey:()=>false,key:null,entries:this.data.data}];const ordered:LibraryBaseEntry[]=[];
            this.queueWritable = this.canOrderQueue() && new Set(groups.flatMap(group => group.entries.map(entry => entry.file))).size === this.entries.length
                && groups.reduce((total, group) => total + group.entries.length, 0) === this.entries.length;
            if(this.playlistMode())specs.push({key:'playlist-help',entries:[],heading:'Order is set in the playlist'});else if(this.queueWritable && queueNeedsTidy(this.entries))specs.push({key:'tidy',entries:[],heading:'Order needs tidying'});
            groups.forEach((group,i)=>{const items=group.entries.map(e=>byFile.get(e.file)!).filter(Boolean),peers=this.playlistMode()?items:queueOrder(items);peers.forEach(e=>this.peers.set(e.file.path,peers));ordered.push(...peers);
                if(group.hasKey())specs.push({key:'group:'+i,entries:[],heading:groupHeading(group.key),count:items.length});
                const ranked=peers.filter(e=>e.queuePosition!==null),unranked=peers.filter(e=>e.queuePosition===null);(this.playlistMode()?peers:ranked).forEach((e,index)=>specs.push({key:e.file.path,entries:[e],ordinal:index+1}));if(!this.playlistMode()&&unranked.length){specs.push({key:'unranked:'+i,entries:[],heading:'Not ranked',count:unranked.length});unranked.forEach(e=>specs.push({key:e.file.path,entries:[e]}));}
            });this.entries=ordered;
            this.mixedMedia=ordered.some(entry=>entry.medium!==ordered[0].medium);
        }
        const columns=Number(this.root.style.getPropertyValue('--library-columns'))||posterColumns(this.root.clientWidth||760),cardHeight=(Math.max(1,this.scroll.clientWidth||Math.max(1,(this.root.clientWidth||760)-32))-(columns-1)*12)/columns*1.5+73;
        this.hubKeys?.beforePaint();
        this.rowSpecs=specs;if(!this.virtual)this.virtual=new VirtualRows(this.scroll,(row,index)=>{const spec=this.rowSpecs[index];if(spec.heading){row.replaceChildren();row.className=spec.key==='tidy'||spec.key==='playlist-help'?'library-bases-note':'library-bases-group-heading';row.append(this.root.ownerDocument.createTextNode(spec.heading));if(spec.count!==undefined){const count=this.root.ownerDocument.defaultView!.createSpan();count.textContent=String(spec.count);row.append(count);}if(spec.key==='tidy'){const button=this.root.ownerDocument.defaultView!.createEl('button');button.textContent='Tidy';button.onclick=()=>{this.track(this.tidy());};row.append(button);}return;}if(this.kind==='posters'){row.className='library-poster-row';const cards=(spec.nativeEntries??[]).map(native=>{let entry=this.posterEntries.get(native);if(!entry){entry=this.posterAdapter!(native);this.posterEntries.set(native,entry);}return this.marked(this.poster(entry));});

            const now=row.children;if(now.length!==cards.length||cards.some((card,i)=>now[i]!==card))row.replaceChildren(...cards);}else{row.className='library-queue-wrap';row.classList.toggle('is-list-first',index===0||Boolean(this.rowSpecs[index-1]?.heading));row.classList.toggle('is-list-last',index===this.rowSpecs.length-1||Boolean(this.rowSpecs[index+1]?.heading));const item=this.marked(this.queueRow(spec.entries[0],spec.ordinal));if(row.firstElementChild!==item)row.replaceChildren(item);this.motion?.apply(item);}},this.kind==='posters'||this.kind==='up-next',this.kind==='posters'?key=>key.startsWith('row:'):undefined,this.kind==='posters'||this.kind==='up-next',this.kind==='up-next');

        let posterRow=cardHeight;if(this.kind==='posters'){const width=Math.round(this.scroll.clientWidth||this.root.clientWidth||760),key=width+':'+columns,known=POSTER_ROWS.get(key);if(known)posterRow=known;else{const virtual=this.virtual,first=specs.findIndex(x=>!x.heading&&!virtual.isActive(x.key)),measured=first<0?0:this.virtual.measureRow(first);if(measured>0){posterRow=measured;POSTER_ROWS.set(key,measured);if(POSTER_ROWS.size>16)POSTER_ROWS.delete(POSTER_ROWS.keys().next().value!);}}}
        const index=previous?specs.findIndex(spec=>anchorFile
            ?(spec.nativeEntries??spec.entries).some(entry=>entry.file===anchorFile)
            :spec.key===previous.key):-1;
        const estimate=this.kind==='posters'?posterRow:this.root.clientWidth<480?68:64;
        this.virtual.setRows(specs.map(x=>x.key),specs.map(x=>x.heading?36:estimate),
            anchor&&index>=0?{index,inset:anchor.inset}:undefined);
        this.hubKeys?.paint();
        const cancel=returnToBase(this.app,this.root,this.navigationKey(),(file,inset)=>{
            const target=this.rowSpecs.find(spec=>(spec.nativeEntries??spec.entries).some(entry=>entry.file===file));
            if(!this.disposed&&target)this.virtual?.alignTop(target.key,inset);
        });
        if(cancel)this.view.register(cancel);
    }
    private poster(entry:LibraryBaseEntry):HTMLElement {
        const doc=this.root.ownerDocument,key='poster:'+entry.file.path,old=this.nodes.get(key),link=old??doc.defaultView!.createEl('a');this.carry(entry);const downloaded=isDownloaded(entry.properties,entry.medium),note=quickNoteLine(entry.properties),localOnly=this.localArtOnly(entry),signature=JSON.stringify([entry.title,entry.year,entry.status,entry.cover,localOnly,entry.progress,entry.favorite,entry.grade,entry.fact,downloaded,note,this.uniformBadge,this.config.get('badge-property'),this.config.get('meta-fact-property'),this.config.get('show-progress'),this.config.get('show-favorite'),...['badge-property','meta-fact-property'].map(key=>entry.properties[text(this.config.get(key)).replace(/^note\./u,'')]),this.playlistFacesCache.get(entry.file.path)?.map(file=>[file.path,isTrackingNote(this.app,file),text(this.app.metadataCache.getFileCache(file)?.frontmatter?.display_cover),text(this.app.metadataCache.getFileCache(file)?.frontmatter?.Cover)])]);this.link(link,entry);this.enrich(entry);if(old&&link.dataset.signature===signature)return link;link.dataset.signature=signature;link.replaceChildren();this.nodes.delete(key);this.nodes.set(key,link);if(this.nodes.size>this.nodeLimit())this.nodes.delete(this.nodes.keys().next().value!);link.className='library-poster';link.setAttribute('href','#');link.draggable=!Platform.isMobile;link.dataset.path=entry.file.path;this.link(link,entry);const cover=doc.defaultView!.createDiv();this.artwork(cover,entry,'library-poster-cover',localOnly);link.append(cover);const playlist=this.playlistFacesCache.has(entry.file.path);this.more(link,entry);this.queueChip(link,entry,playlist);

        const badgeProp=text(options(this.config,'badge-property','Status')).replace(/^note\./u,''),badge=text(entry.properties[badgeProp]),signals=posterSignals(entry.properties,entry.medium,{status:badgeProp==='Status'&&!this.uniformBadge});signals.favorite=entry.favorite&&options(this.config,'show-favorite',true)!==false;
        if(badgeProp==='Rating'){signals.word='';signals.done=false;signals.tone=statusColor(entry.grade);signals.grade=entry.grade;}else if(badgeProp!=='Status'){signals.word=this.uniformBadge?'':badge;signals.tone=statusColor(badge);signals.done=false;signals.grade='';}
        if(!playlist)paintPosterSignals(cover,signals);
        if(!playlist&&options(this.config,'show-progress',true)&&entry.progress!==null&&/^(Watching|Reading|Playing|In Progress|Rewatch)$/iu.test(entry.status)){const bar=doc.defaultView!.createDiv();bar.className='library-poster-progress';const fill=doc.defaultView!.createEl('i');fill.style.width=entry.progress*100+'%';bar.append(fill);cover.append(bar);}
        const block=doc.defaultView!.createDiv();block.className='library-poster-text';link.append(block);
        const title=doc.defaultView!.createDiv();title.className='library-poster-title';title.textContent=entry.title;block.append(title);const meta=doc.defaultView!.createDiv();meta.className='library-poster-meta';
        const factProp=text(options(this.config,'meta-fact-property','')).replace(/^note\./u,''),fact=[entry.year,note||(factProp?plainBaseFact(entry.properties[factProp]):entry.fact)].filter(Boolean).join(' · ');if(fact)meta.createSpan({cls:'library-poster-fact',text:fact});block.append(meta);return link;
    }
    private queueRow(entry:LibraryBaseEntry,position?:number):HTMLElement {
        this.carry(entry);this.enrich(entry);const doc=this.root.ownerDocument,key='queue:'+entry.file.path,row=this.nodes.get(key)??doc.defaultView!.createEl('a');const ordinal=entry.queuePosition===null?'':String(position),localOnly=this.localArtOnly(entry),signature=JSON.stringify([entry.title,entry.year,entry.medium,this.mixedMedia,entry.cover,localOnly,entry.queuePosition,ordinal,entry.properties['Next Step'],entry.properties['Current Page'],entry.properties.Pages,entry.fact,entry.favorite,isDownloaded(entry.properties,entry.medium),this.playlistMode()]);
        if(row.dataset.signature===signature){this.link(row,entry);this.attachQueueControls(row,entry);if(!this.motion)row.querySelector('.library-queue-position')!.textContent=ordinal;return row;}row.dataset.signature=signature;row.replaceChildren();this.nodes.delete(key);this.nodes.set(key,row);if(this.nodes.size>this.nodeLimit())this.nodes.delete(this.nodes.keys().next().value!);row.setAttribute('href','#');row.draggable=false;row.ondragstart=event=>event.preventDefault();row.className='library-queue-row';row.dataset.path=entry.file.path;this.link(row,entry);const pos=doc.defaultView!.createSpan();pos.className='library-queue-position';pos.textContent=ordinal;row.append(pos);const cover=doc.defaultView!.createDiv();this.artwork(cover,entry,'library-queue-cover',localOnly);row.append(cover);const copy=doc.defaultView!.createDiv();copy.className='library-queue-copy';const title=doc.defaultView!.createDiv();title.className='library-queue-title';title.textContent=entry.title;if(entry.year)title.createSpan({cls:'library-queue-year',text:' '+entry.year});const meta=doc.defaultView!.createDiv();meta.className='library-queue-meta';
        const step=plainBaseFact(entry.properties['Next Step'])||(entry.medium==='book'&&Number(entry.properties['Current Page'])>0&&Number(entry.properties.Pages)>0?'p. '+text(entry.properties['Current Page'])+' of '+text(entry.properties.Pages):entry.fact||plainBaseFact(entry.properties.Director)||plainBaseFact(entry.properties['Created By'])||plainBaseFact(entry.properties.Author)||plainBaseFact(entry.properties.Developer)||plainBaseFact(entry.properties['Primary Platform'])||'Not started');
        paintRowGlyphs(meta,{favorite:entry.favorite,downloaded:isDownloaded(entry.properties,entry.medium)});meta.append([this.mixedMedia?({movie:'Movie',tv:'TV',book:'Book',game:'Game',other:'Media'}[entry.medium]):'',step].filter(Boolean).join(' · '));copy.append(title,meta);row.append(copy);this.more(row,entry);
        this.attachQueueControls(row,entry);return row;
    }
    private attachQueueControls(row:HTMLElement,entry:LibraryBaseEntry):void {

        if(!this.movable(entry))row.querySelector('.library-queue-handle')?.remove();
        else {let handle=row.querySelector<HTMLButtonElement>('.library-queue-handle');if(!handle){const arriving=row.isConnected;handle=row.ownerDocument.defaultView!.createEl('button');if(arriving&&!libraryMotionReduced(row))void animateDecoration(handle, [{opacity:0},{opacity:1}],{duration:160,easing:'ease-out'});handle.className='library-queue-handle';setIcon(handle,'grip-vertical');handle.createSpan({cls:'library-visually-hidden',text:'Move '+entry.title});handle.draggable=false;row.append(handle);}handle.onpointerdown=event=>this.startDrag(event,entry,row);handle.onpointermove=event=>this.pointerMove(event);handle.onpointerup=event=>this.pointerEnd(event);handle.onpointercancel=()=>this.cancelDrag();handle.onclick=event=>event.preventDefault();}
        row.onkeydown=event=>{if(!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key)||!this.movable(entry))return;event.preventDefault();const peers=this.peers.get(entry.file.path)??this.entries,i=peers.indexOf(entry),target=event.shiftKey?(event.key==='ArrowUp'?0:peers.filter(peer=>peer!==entry&&peer.queuePosition!==null).length):Math.max(0,Math.min(peers.length-1,i+(event.key==='ArrowUp'?-1:1)));this.track(this.move(entry.file.path,this.entries.indexOf(peers[target])));};
    }


    private carry(entry:LibraryBaseEntry):void {const known=entry.medium==='tv'?this.shows.get(entry.file.path):undefined;if(!known)return;entry.progress=known.progress;if(known.step)entry.properties['Next Step']=known.step;}
    private enrich(entry:LibraryBaseEntry):void {
        if(entry.medium!=='tv'||/^S\d+E\d+$/iu.test(text(entry.properties.Code))||this.enriched.has(entry.file.path)||!(entry.properties.Series===true||['tv','tv-show','tv-series'].includes(text(entry.properties.Type))))return;
        this.enriched.add(entry.file.path);this.enrichQueue.set(entry.file.path,entry);if(this.enrichTimer!==undefined)return;

        const win=this.root.ownerDocument.defaultView!,generation=this.generation;let done=false;
        const flush=()=>{if(done)return;done=true;win.clearTimeout(this.enrichTimer);this.enrichTimer=undefined;const batch=[...this.enrichQueue.values()];this.enrichQueue.clear();if(this.disposed||generation!==this.generation||!batch.length)return;
            const work=Promise.all(batch.map(item=>this.services.index.showProgress(item.file).then(progress=>({item,progress}),()=>null))).then(results=>{if(this.disposed||generation!==this.generation)return;let changed=false;
                for(const result of results){if(!result)continue;const {item,progress}=result,next=progress.next,season:unknown=next?this.app.metadataCache.getFileCache(next.season)?.frontmatter?.Season:undefined;
                    const known={progress:progress.total>0?progress.watched/progress.total:null,step:next?typeof season==='number'||typeof season==='string'?'S'+String(season)+' E'+next.n+' next':'E'+next.n+' next':undefined},prior=this.shows.get(item.file.path);
                    this.shows.set(item.file.path,known);const before=JSON.stringify([item.progress,item.properties['Next Step']]);this.carry(item);if(!prior||prior.progress!==known.progress||prior.step!==known.step||before!==JSON.stringify([item.progress,item.properties['Next Step']]))changed=true;}
                if(changed)this.paint();});
            this.pending.add(work);void work.finally(()=>this.pending.delete(work));};
        // A hidden window paints no frames, so a timeout backs the frame up.
        this.enrichTimer=win.setTimeout(flush,100);win.requestAnimationFrame?.(()=>{win.setTimeout(flush,0);});
    }
    async settled():Promise<void> {await this.chartWork;await Promise.all([...this.pending]);await this.chartWork;}
    private canOrderQueue(): boolean {
        if (this.limited() || this.playlistMode()) return false;
        if (!this.services.bookFolders) return true;
        return this.entries.every(entry => {
            const fm = this.app.metadataCache.getFileCache(entry.file)?.frontmatter ?? {};
            const medium = orderMedium(entry.file.path, fm, 'Queue Position');
            return medium && entry.medium === medium && isLiveBaseEntry(this.app, entry)
                && orderValue('Queue Position', fm['Queue Position']) === entry.queuePosition
                && this.services.index.isScopedMember(medium, entry.file);
        });
    }
    private movable(entry:LibraryBaseEntry):boolean {return this.queueWritable && !this.playlistMode()&&(this.peers.get(entry.file.path)??this.entries).length>=2;}
    private limited():boolean {const config=this.config as BasesViewConfig&{limit?:unknown};const limit=Number(config.limit??config.get('limit')??0);return Number.isFinite(limit)&&limit>0;}
    private hasNativeRefinement():boolean {
        const controller=this.nativeController as QueryController&{getSearchQuery?:()=>unknown};
        const config=this.config as BasesViewConfig&{filters?:unknown};
        return Boolean(config.filters||config.get('filters')||controller.getSearchQuery?.());
    }
    private playlistMode():boolean {
        if(options(this.config,'playlist-order',false)===true)return true;
        // The existing member Base derives Priority from Playlist Items. Detect
        // that native contract even when its custom view option was omitted.
        const controller=this.nativeController as QueryController&{query?:{formulas?:Record<string,unknown>}};
        try {return /Playlist Items/u.test(JSON.stringify(controller.query?.formulas?.Priority??''));}catch{return false;}
    }
    private track(work:Promise<void>):void {this.pending.add(work);void work.finally(()=>this.pending.delete(work));}
    private startDrag(event:PointerEvent,entry:LibraryBaseEntry,row:HTMLElement):void {
        if(event.pointerType==='mouse'&&event.button!==0||this.disposed||this.playlistMode()||this.moveBusy||this.motion)return;
        event.stopPropagation();if(event.pointerType==='mouse')event.preventDefault();this.cancelDrag();this.pointerId=event.pointerId;this.dragIsMouse=event.pointerType==='mouse';this.dragEntry=entry;this.dragBooks=this.bookBatch();this.dragOriginX=event.clientX;this.dragOriginY=this.dragCurrentY=event.clientY;this.dragNode=row;
        this.dragListeners=[['pointermove',event=>this.pointerMove(event as PointerEvent)],['pointerup',event=>this.pointerEnd(event as PointerEvent)],['pointercancel',event=>{if((event as PointerEvent).pointerId===this.pointerId)this.cancelDrag();}],['lostpointercapture',event=>{if((event as PointerEvent).pointerId===this.pointerId)this.cancelDrag();}],['keydown',event=>{if((event as KeyboardEvent).key==='Escape'){event.preventDefault();this.cancelDrag();}}]];
        for(const [type,listener] of this.dragListeners)this.root.addEventListener(type,listener,true);
        try {this.root.setPointerCapture(event.pointerId);}catch{this.cancelDrag();return;}
        if(!this.dragIsMouse)this.dragTimer=this.root.ownerDocument.defaultView!.setTimeout(()=>this.pickup(),250);
    }
    private pickup():void {
        this.dragTimer=undefined;if(this.disposed||this.pointerId===null||!this.dragEntry||!this.dragNode)return;
        const peers=this.peers.get(this.dragEntry.file.path)??this.entries,paths=new Set(peers.filter(e=>e.queuePosition!==null||e.file.path===this.dragEntry!.file.path).map(e=>e.file.path)),slots:QueueSlot[]=[];let top=0;

        for(const [index,spec] of this.rowSpecs.entries()){const height=this.virtual?.heightAt(index)||(spec.heading?36:this.root.clientWidth<480?68:64);if(spec.entries[0]&&paths.has(spec.entries[0].file.path))slots.push({path:spec.entries[0].file.path,top,height,ranked:spec.entries[0].queuePosition!==null});top+=height;}
        this.dragPath=this.dragEntry.file.path;this.dragExpected=this.app.vault.read(this.dragEntry.file).catch(()=>null);this.motion=new QueueDragMotion(this.root,this.scroll,this.dragNode,this.dragPath,slots,this.dragCurrentY,(height)=>this.virtual?.refresh(true,height));this.motion.begin(this.dragOriginY);this.motion.update(this.dragCurrentY);
    }
    private pointerMove(event:PointerEvent):void {
        if(event.pointerId!==this.pointerId)return;event.stopPropagation();this.dragCurrentY=event.clientY;
        if(!this.motion){const distance=Math.hypot(event.clientX-this.dragOriginX,event.clientY-this.dragOriginY);if(this.dragIsMouse&&distance>=4)this.pickup();else if(!this.dragIsMouse&&distance>8){this.cancelDrag();return;}}
        if(this.motion){event.preventDefault();this.motion.update(event.clientY);}
    }
    private releasePointer():void {
        const win=this.root.ownerDocument.defaultView!;if(this.dragTimer!==undefined)win.clearTimeout(this.dragTimer);this.dragTimer=undefined;
        for(const [type,listener] of this.dragListeners)this.root.removeEventListener(type,listener,true);this.dragListeners=[];
        const pointerId=this.pointerId;this.pointerId=null;if(pointerId!==null){try{this.root.releasePointerCapture(pointerId);}catch{/* Already released by the browser. */}}
        this.dragPath=null;this.dragNode=null;this.dragEntry=null;this.dragExpected=null;this.dragBooks=undefined;
    }
    private pointerEnd(event:PointerEvent):void {
        if(event.pointerId!==this.pointerId)return;event.stopPropagation();const path=this.dragPath,motion=this.motion;
        if(path&&motion){event.preventDefault();motion.update(event.clientY);motion.release();const expected=this.dragExpected,books=this.dragBooks,file=this.dragEntry?.file;const target=this.entries.findIndex(entry=>entry.file.path===motion.destinationPath);this.releasePointer();this.track(this.move(path,target,motion,expected??undefined,books,file));}else this.cancelDrag();
    }
    private cancelDrag():void {
        this.releasePointer();const motion=this.motion;if(!motion)return;
        if(this.disposed){motion.dispose();this.motion=null;return;}
        this.track(motion.cancel().finally(()=>{motion.dispose();if(this.motion===motion)this.motion=null;if(this.refreshAfterMotion){this.refreshAfterMotion=false;this.redraw();}}));
    }
    private previewPosition(path:string,position:number|null):void {const entry=this.entries.find(e=>e.file.path===path);if(!entry)return;const pending=this.queuePreview.get(path),stale=pending?.stale??new Set<number|null>();stale.add(entry.queuePosition);if(pending)stale.add(pending.position);this.queuePreview.set(path,{position,stale});entry.queuePosition=position;entry.properties['Queue Position']=position;}
    private toast(label:string,id:string,path='',prior?:Map<string,number|null>):void {if(this.disposed)return;undoToast(label,()=>{/* Mid-move: the write is still in the journal, so Undo stays offered. */if(this.motion||this.moveBusy){this.toast(label,id,path,prior);return undefined;}const work=(async()=>{const before=captureQueueFrame(this.root);this.moveBusy=true;try{await this.services.journal.undo(id);if(prior)for(const [file,position] of prior)this.previewPosition(file,position);this.moveBusy=false;this.paint();if(path&&before.get(path)?.focused)this.virtual?.reveal(path);await flipQueue(this.root,before,path,180);}catch{throw new Error('Couldn’t undo · file changed');}finally{this.moveBusy=false;if(this.refreshAfterMotion){this.refreshAfterMotion=false;this.redraw();}}})();
        // Wait for settlement during teardown. The toast owns failure feedback.
        this.track(work.catch(()=>undefined)); // expected: the original work promise below rejects to the Undo control
        return work;},'Undo',{duration:7000,doc:this.root.ownerDocument});}
    private failure(label:string,action:()=>void,error:unknown):void {if(error instanceof QueuePartialError){this.toast('Order partly changed · newer edits preserved',error.undoId);return;}showToast(label+' · '+approvedReason(error),[{text:'Retry',run:action}],{duration:7000,doc:this.root.ownerDocument});}
    private bookBatch():BookBatchScope|undefined{return captureOrderScope(this.app,this.services.bookFolders,()=>!this.disposed,(medium,file)=>this.services.index.isScopedMember(medium,file));}
    private async move(path:string,target:number,motion?:QueueDragMotion,expected?:Promise<string|null>,books=this.bookBatch(),file?:TFile):Promise<void> {
        if (!this.queueWritable || !this.canOrderQueue()) {if (motion) this.cancelDrag(); return;}
        if(this.disposed||this.moveBusy||this.motion&&this.motion!==motion)return;const entry=this.entries.find(e=>e.file.path===path);if(!entry||file&&entry.file!==file){if(motion)this.cancelDrag();return;}
        if(target===this.entries.indexOf(entry)){if(motion){await motion.cancel();motion.dispose();this.motion=null;}return;}
        this.moveBusy=true;const before=captureQueueFrame(this.root),prior=new Map([[path,entry.queuePosition]]);let failure:unknown;
        try {
            if(queueNeedsTidy(this.entries))throw new Error('order needs tidying');const peers=this.peers.get(path)??this.entries,localTarget=peers.indexOf(this.entries[target]);if(localTarget<0)throw new Error('order stays within its Base group');
            // One stored position can never place a row behind an unranked neighbour.
            if (localTarget > peers.filter(peer => peer !== entry && peer.queuePosition !== null).length) {
                if (motion) {await motion.cancel(); motion.dispose(); this.motion = null;}
                return;
            }
            const witnesses=books?peers.map(peer=>({file:peer.file,expectedPath:peer.file.path,expectedQueuePosition:peer.queuePosition})):undefined;
            const position=movedQueuePosition(peers,path,localTarget),expectedContent=await (expected??this.app.vault.read(entry.file));if(expectedContent===null)throw new Error('file changed');let id='';
            const write = async () => {
                if (this.disposed || this.limited() || this.playlistMode() || this.refreshAfterMotion) throw new Error('Queue changed. Reopen the Base.');
                const change = {file: entry.file, position, expectedContent};
                const {id: saved} = books
                    ? await this.services.journal.setPositions([{...change, expectedPath: path, expectedQueuePosition: prior.get(path)}], books, witnesses)
                    : await this.services.journal.setPositions([change]);
                id = saved;
            };
            if(motion)await motion.drop(write);else await write();
            motion?.dispose();if(motion)this.motion=null;this.previewPosition(path,position);this.moveBusy=false;this.paint();if(before.get(path)?.focused)this.virtual?.reveal(path);
            if(!motion)await flipQueue(this.root,before,path,160);
            this.toast(entry.title+' → '+ordinal(queueOrder(peers.map(e=>e===entry?{...e,queuePosition:position}:e)).findIndex(e=>e.file.path===path)+1),id,path,prior);
        }catch(error){failure=error;if(motion){await motion.cancel();motion.dispose();this.motion=null;}}
        finally{this.moveBusy=false;if(this.refreshAfterMotion){this.refreshAfterMotion=false;this.redraw();}}
        if(failure&&!this.disposed)this.failure('Couldn’t move '+entry.title,()=>this.track(this.move(path,target,undefined,undefined,books,entry.file)),failure);
    }
    private async tidy(): Promise<void> {
        if (this.disposed || !this.queueWritable || !this.canOrderQueue() || this.motion || this.moveBusy || !queueNeedsTidy(this.entries)) return;
        this.moveBusy = true;
        const books = this.bookBatch(), prior = new Map(this.entries.map(entry => [entry.file.path, entry.queuePosition]));
        try {
            const edits = await Promise.all(this.entries.map(async (entry, i) => {
                const scoped = books ? {expectedPath: entry.file.path, expectedQueuePosition: entry.queuePosition} : {};
                return {file: entry.file, position: i + 1, ...scoped, expectedContent: await this.app.vault.read(entry.file)};
            }));
            if (this.disposed || this.limited() || this.playlistMode() || this.refreshAfterMotion) throw new Error('Queue changed. Reopen the Base.');
            const result = books
                ? await this.services.journal.setPositions(edits, books)
                : await this.services.journal.setPositions(edits);
            for (const edit of edits) this.previewPosition(edit.file.path, edit.position);
            this.moveBusy = false;
            this.paint();
            this.toast('Order tidied', result.id, '', prior);
        } catch (error) {
            this.failure('Couldn’t tidy order', () => this.track(this.tidy()), error);
        } finally {
            this.moveBusy = false;
            if (this.refreshAfterMotion) {this.refreshAfterMotion = false; this.redraw();}
        }
    }
    private async paintChart():Promise<void> {
        const generation=this.generation,pass=++this.chartPass;this.cleanupChart?.();this.cleanupChart=undefined;this.virtual?.dispose();this.virtual=null;
        let cleanup:(()=>void)|undefined;
        try {
            const renderer=pluginById<{renderer?:{renderRaw?:(config:Record<string,unknown>,host:HTMLElement)=>unknown}}>(this.app,'obsidian-charts')?.renderer;
            const renderRaw=typeof renderer?.renderRaw==='function'?renderer.renderRaw.bind(renderer):undefined;
            const ui=renderRaw?await this.services.modules.chunk<typeof import('./chunks/bases-chart-ui')>('bases-chart-ui'):undefined;
            if (this.disposed || generation !== this.generation || pass !== this.chartPass) return;
            const kind=text(options(this.config,'chart-type','bars')),measure=text(options(this.config,'measure','count'));
            const chartOptions:import('./bases-chart').ChartOptions={chartType:kind==='line'||kind==='horizontal-bars'?kind:'bars',groupBy:text(options(this.config,'group-by','Status')),measure:measure==='sum'||measure==='average'?measure:'count',numberProperty:text(options(this.config,'number-property','')),splitBy:text(options(this.config,'split-by','')),dateBucket:this.config.get('date-bucket')==='year'?'year':this.config.get('date-bucket')==='month'?'month':undefined};
            const model=aggregateChart(this.entries,chartOptions,renderRaw?'chart':'table');
            const controller=this.nativeController as QueryController&{currentFile?:{basename?:string};file?:{basename?:string};fileView?:{file?:{basename?:string}}};const baseName=controller.currentFile?.basename??controller.file?.basename??controller.fileView?.file?.basename??this.root.closest<HTMLElement>('[data-path]')?.dataset.path?.split('/').at(-1)?.replace(/\.base$/u,'')??'Collection';
            const services=ui&&renderRaw?{title:this.config.name,baseName,chartUi:ui.chartUi,renderer:renderRaw}:undefined,groups=this.data.groupedData.some(g=>g.hasKey())?this.data.groupedData:null;
            this.scroll.replaceChildren();
            if(!groups){cleanup=renderChart(this.scroll,model,services).destroy;this.cleanupChart=cleanup;return;}
            const byFile=new Map(this.entries.map(entry=>[entry.file,entry])),keys=groups.map((_group,i)=>'chart-group:'+i),heights=groups.map(()=>320);
            const mounted=new Map<string,{row:HTMLElement;index:number;destroy:()=>void}>();let virtual:VirtualRows|undefined,failed=false;
            const destroy=(key:string)=>{const instance=mounted.get(key);if(instance){mounted.delete(key);instance.destroy();}};
            const prune=()=>{for(const [key,instance] of mounted)if(!this.root.contains(instance.row))destroy(key);};
            const sync=()=>{
                if(failed||this.disposed)return;prune();let changed=false;
                for(const instance of mounted.values()){const index=instance.index,height=Math.ceil(instance.row.getBoundingClientRect().height);if(height>0&&height!==heights[index]){heights[index]=height;changed=true;}}
                if(changed){virtual!.setRows(keys,heights);prune();}
            };
            cleanup=()=>{this.scroll.removeEventListener('scroll',sync);for(const key of [...mounted.keys()])destroy(key);virtual?.dispose();};
            this.cleanupChart=cleanup;
            const fail=(error:unknown)=>{failed=true;cleanup?.();if(this.cleanupChart===cleanup)this.cleanupChart=undefined;if(!this.disposed&&generation===this.generation&&pass===this.chartPass){this.state('unavailable');}};
            virtual=new VirtualRows(this.scroll,(row,index)=>{
                if(failed)return;try{
                const key=keys[index],existing=mounted.get(key);if(existing?.row===row)return;
                // A pooled row may still own the chart from an evicted group.
                for(const [oldKey,instance] of mounted)if(instance.row===row)destroy(oldKey);
                row.replaceChildren();const group=groups[index],heading=row.createDiv({cls:'library-bases-group-heading',text:groupHeading(group.key)});heading.createSpan({text:String(group.entries.length)});
                const host=row.createDiv(),groupedModel=aggregateChart(group.entries.map(entry=>byFile.get(entry.file)!).filter(Boolean),chartOptions,renderRaw?'chart':'table');
                mounted.set(key,{row,index,destroy:renderChart(host,groupedModel,services).destroy});
                }catch(error){fail(error);}
            });
            // Grouped charts keep at most 8 ChartJS instances live: no read-ahead rows for them.
            virtual.readAhead=false;this.virtual=virtual;virtual.setRows(keys,heights);if(failed)return;sync();if(failed)return;this.scroll.addEventListener('scroll',sync,{passive:true});
        }catch{
            cleanup?.();if(this.cleanupChart===cleanup)this.cleanupChart=undefined;
            if(!this.disposed&&generation===this.generation&&pass===this.chartPass){this.state('unavailable');}
        }
    }

}
function ordinal(n:number):string {const mod=n%100;return n+(mod>=11&&mod<=13?'th':n%10===1?'st':n%10===2?'nd':n%10===3?'rd':'th');}
