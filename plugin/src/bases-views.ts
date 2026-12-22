import {BasesView, type App, type BasesAllOptions, type BasesViewRegistration, type QueryController, type TFile} from 'obsidian';
import {isModuleLoadCancellation, type ModuleLoader} from './module-loader';
import {LIBRARY_RUN} from './library-run';
import {adoptController} from './section-layout';
import {bindOwnedRoot} from './mobile-sheet';
import {renderLibraryUnavailable} from './unavailable-state';
import {basesHeightKey, reserveBasesHeight, releaseBasesHeight, paintBasesSkeleton, type BasesKind} from './bases-view-frame';
import type {CompletionMonth} from './completion-month';
import type {createImages} from './images';
import type {LibraryIndex} from './lens-index';
import type {MediaFolderRevision} from './media-folders';
import type {QueueJournal} from './queue-journal';
import type {Thumbnails} from './thumbnails';

type RendererChunk = typeof import('./chunks/bases-renderer');
type Renderer = InstanceType<RendererChunk['LibraryBasesRenderer']>;
const rendererChunk = 'bases-renderer';

export interface BasesServices {openCompletionMonth?:(context:CompletionMonth)=>void;app:App;index:LibraryIndex;modules:ModuleLoader;images:ReturnType<typeof createImages>;thumbnails?:Thumbnails;journal:QueueJournal;ready:()=>Promise<boolean>;bookFolders?:()=>MediaFolderRevision;
    readPlaylistFolders?: () => MediaFolderRevision;
    watchPlaylistFolders?: (listener: () => void) => () => void;

    setStatus?:(file:TFile,status:string)=>Promise<unknown>;

    quickSheet?:(file:TFile,options?:{focus?:'plain'|'grade'|'status';closed?:()=>void})=>void;}

/** Obsidian owns one native view. Its renderer reads the latest data from this view after readiness. */
export class LibraryBasesView extends BasesView {
    readonly type: string;
    readonly root: HTMLElement;
    private readonly scroll: HTMLElement;
    private readonly mountWork: Promise<void>;
    private renderer?: Renderer;
    private disposed = false;
    private unavailable = false;

    constructor(
        private readonly nativeController: QueryController, container: HTMLElement,
        kind: BasesKind, services: BasesServices
    ) {
        super(nativeController);
        this.type = 'library-' + kind;
        const win = container.ownerDocument.defaultView!;
        this.root = win.createDiv();
        this.root.className = 'library-bases-view library-ui library-kit library-' + kind;
        this.root.dataset.libraryRun = LIBRARY_RUN;
        container.append(this.root);
        const releaseAppearance = bindOwnedRoot(services.app, this.root);
        this.scroll = win.createDiv();
        this.scroll.className = 'library-bases-scroll';
        this.root.append(this.scroll);
        reserveBasesHeight(this.root, basesHeightKey(nativeController, this.config, kind));
        this.root.setAttribute('aria-busy', 'true');
        paintBasesSkeleton(this.root, this.scroll, kind);
        this.register(() => {
            this.disposed = true;
            this.renderer = undefined;
            releaseAppearance?.();
            this.root.remove();
        });

        const mount = (available: boolean, chunk: RendererChunk) => {
            if (!available || this.disposed || this.unavailable) return;
            // Readiness can resolve after the loader has cleared an already fulfilled request.
            if (services.modules.loaded<RendererChunk>(rendererChunk) !== chunk) return;
            this.renderer = new chunk.LibraryBasesRenderer(this, nativeController, this.root, this.scroll, kind, services);
        };
        const readiness = services.ready();
        const warm = services.modules.loaded<RendererChunk>(rendererChunk);
        if (warm) {
            this.mountWork = readiness.then(available => {
                if (available) mount(true, warm);
                else this.terminalUnavailable();
            }, () => this.terminalUnavailable());
        } else {
            // A restored Bases pane may request its renderer before runtime verification finishes.
            // Fetch in parallel, then attach listeners and paint only after verification succeeds.
            const request = services.modules.chunk<RendererChunk>(rendererChunk);
            const admitted = readiness.then(available => {
                if (!available) this.terminalUnavailable();
                return available;
            }, () => {
                this.terminalUnavailable();
                return false;
            });
            this.mountWork = Promise.all([admitted, request]).then(
                ([available, chunk]) => mount(available, chunk),
                error => {
                    if (!isModuleLoadCancellation(error, services.modules, request)) this.terminalUnavailable();
                }
            );
        }
        // A section starts in its remembered Cards / Table layout and gets its switch.
        adoptController(services.app, nativeController);
    }

    onDataUpdated(): void {
        this.renderer?.onDataUpdated();
    }

    async settled(): Promise<void> {
        await this.mountWork;
        await this.renderer?.settled();
    }

    private terminalUnavailable(): void {
        if (this.disposed || this.unavailable) return;
        this.unavailable = true;
        const header = (this.nativeController as QueryController & {viewHeaderEl?: HTMLElement}).viewHeaderEl;
        const failedToolbar = header?.querySelector<HTMLElement>('.bases-toolbar') ??
            header?.querySelector<HTMLElement>('.library-section-layout');
        const doc = this.root.ownerDocument;
        const focusedToolbar = Boolean(failedToolbar?.contains(doc.activeElement));
        const focused = this.root.contains(doc.activeElement);
        this.root.setAttribute('aria-busy', 'false');
        this.scroll.replaceChildren();
        releaseBasesHeight(this.root);
        renderLibraryUnavailable(this.scroll, focused);
        // The failed Base's own toolbar is inert. Obsidian's surrounding navigation remains available.
        if (!header) return;
        const affected = new Map<HTMLElement, boolean>();
        const hide = () => {
            const toolbar = header.querySelector<HTMLElement>('.bases-toolbar') ??
                header.querySelector<HTMLElement>('.library-section-layout');
            if (!toolbar) return;
            if (!affected.has(toolbar)) affected.set(toolbar, toolbar.hidden);
            toolbar.hidden = true;
        };
        hide();
        if (focusedToolbar && (doc.activeElement === doc.body || failedToolbar?.contains(doc.activeElement))) {
            this.scroll.querySelector<HTMLElement>('.library-unavailable')?.focus({preventScroll: true});
        }
        const Observer = header.ownerDocument.defaultView?.MutationObserver;
        const observer = Observer ? new Observer(hide) : undefined;
        observer?.observe(header, {childList: true, subtree: true});
        this.register(() => {
            observer?.disconnect();
            for (const [toolbar, wasHidden] of affected) toolbar.hidden = wasHidden;
        });
    }
}

export function libraryBasesRegistrations(services:BasesServices):Array<[string,BasesViewRegistration]> {
    const property=(key:string,name:string,placeholder:string)=>({type:'property' as const,key,displayName:name,default:placeholder?'note.'+placeholder:undefined});
    return (['posters','up-next','timeline','chart'] as BasesKind[]).map(kind=>['library-'+kind,{name:kind==='posters'?'Library posters':kind==='up-next'?'Library up next':kind==='timeline'?'Library watch timeline':'Library chart',icon:kind==='posters'?'gallery-vertical':kind==='up-next'?'list-ordered':kind==='timeline'?'calendar-days':'chart-column',factory:(controller,container)=>new LibraryBasesView(controller,container,kind,services),options:():BasesAllOptions[]=>kind==='posters'?[property('badge-property','Badge property','Status'),property('meta-fact-property','Detail property',''),{type:'toggle',key:'show-progress',displayName:'Show progress',default:true},{type:'toggle',key:'show-favorite',displayName:'Show favourite',default:true},{type:'toggle',key:'downloaded-first',displayName:'Downloaded games first',default:true}]:kind==='up-next'?[{type:'toggle',key:'playlist-order',displayName:'Playlist order (read-only)',default:false}]:kind==='timeline'?[...Object.entries({movie:'Movies',tv:'TV',book:'Books',game:'Games',other:'Other'}).map(([medium,label])=>property('date-'+medium,'Date property · '+label,'Date Completed')),property('date-episode','Date property · Episodes','Date Watched')]:[{type:'dropdown',key:'chart-type',displayName:'Chart',default:'bars',options:{bars:'Bars','horizontal-bars':'Horizontal bars',line:'Line'}},property('group-by','Group by','Status'),{type:'dropdown',key:'measure',displayName:'Measure',default:'count',options:{count:'Count',sum:'Sum of',average:'Average of'}},property('number-property','Number property',''),property('split-by','Split by',''),{type:'dropdown',key:'date-bucket',displayName:'Group dates by',default:'none',options:{none:'None',month:'Month',year:'Year'}}]}]);
}
