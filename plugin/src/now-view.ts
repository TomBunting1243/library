import {recentChanges} from './undo-toast';
import {renderRecentRows,updateRecentAges} from './recent-changes';
import {paintRowGlyphs,posterSignals,type PosterSignals} from './poster-signals';
import {Component,ItemView,setIcon,type App,type Menu,type WorkspaceLeaf} from 'obsidian';
import {bindOwnedRoot} from './mobile-sheet';
import type {LibraryIndex,MediaRow} from './lens-index';
import type {createImages} from './images';
import {attachFileMenu} from './file-menu';
export const NOW_VIEW='jack-library-now';
export const num=(v:unknown):number=>Number.isFinite(Number(v))?Number(v):0;
export const str=(v:unknown):string=>typeof v==='string'?v:typeof v==='number'?String(v):'';
export interface NowDependencies {
 app: App;
 index: LibraryIndex;
 images: ReturnType<typeof createImages>;
 onUndoChange?: (fn: () => void) => () => void;
 openRecent: () => void;
 openQueue?: () => void;
 openSetup?: () => void;
}
export function queueRows(index:LibraryIndex):Array<MediaRow&{medium:string}> {return (['movie','tv','book','game'] as const).flatMap(medium=>index.rows(medium).filter(r=>str(r.status??r.frontmatter.Status)==='Queue').map(r=>({...r,medium}))).sort((a,b)=>(num(a.frontmatter['Queue Position'])||999999)-(num(b.frontmatter['Queue Position'])||999999)||a.title.localeCompare(b.title)).slice(0,5);}
export function nextStep(row:MediaRow):string {const fm=row.frontmatter;if(str(fm['Next Step']))return str(fm['Next Step']);if(num(fm['Current Page'])>0)return `p. ${num(fm['Current Page'])}${num(fm.Pages)?' of '+num(fm.Pages):''}`;

 const maker=[fm.Director,fm['Created By'],fm.Author,fm.Network,fm['Primary Platform'],fm.Developer].map(v=>str(Array.isArray(v)?v[0]:v).replace(/^\[\[(?:[^\]|]*\/)?([^\]|]+)(?:\|([^\]]+))?\]\]$/u,(_m,a:string,b?:string)=>b??a).trim()).find(Boolean);return maker??'';}
type RowSignals = Pick<PosterSignals, 'favorite' | 'downloaded'>;
export interface NowRow {
 key: string; title: string; year: unknown; meta: string; path: string; cover: string; glyph: string;
 /** The row's media kind (movie, show, book, game), for its colour family; rows that are not a title have none. */
 kind?: string;
 signals?: RowSignals;
}
export interface NowGroup<Row extends NowRow> {key: string; title?: string; rows: Row[]; more?: string; queue?: boolean; className?: string;}
export interface RowNode<Row extends NowRow> {el: HTMLElement; button: HTMLElement; tile: HTMLElement; copy: HTMLElement; heading: HTMLElement; meta: HTMLElement; text: Text; data: Row; signature?: string;}
interface GroupNode<Row extends NowRow> {el: HTMLElement; list: HTMLElement; rows: Map<string, RowNode<Row>>; more?: HTMLElement; see?: HTMLElement; empty?: HTMLElement;}
interface NowRenderState<Row extends NowRow> {head: HTMLElement; groups: Map<string, GroupNode<Row>>; signature?: string; openQueue?: () => void; openSetup?: () => void;}
const mediaFolders = ['Library/Movies', 'Library/TV', 'Library/Books', 'Library/Video Games'];
/** Include folder deletions/renames as well as their descendant file paths. */
export function affectsNow(paths: string[], index?: LibraryIndex): boolean {
 const roots = (['movie', 'tv', 'book', 'game'] as const).map((medium, i) => {
  const folder = index?.scopedFolderPath?.(medium);
  return folder === undefined ? mediaFolders[i] : folder;
 });
 return paths.some(path => roots.some(folder => !!folder && (path === folder || path.startsWith(folder + '/') || folder.startsWith(path + '/'))));
}

export function nowArtwork(images: NowDependencies['images']) {
 return (note: MediaRow | undefined, glyph: string) => ({path: note?.file.path ?? '', cover: images.display(note?.frontmatter.display_cover ?? note?.frontmatter.Cover ?? note?.frontmatter.poster_url, 'cover', note?.file.path ?? ''), glyph});
}
export function localNowQueue(deps: NowDependencies): NowGroup<NowRow> {
 const artwork = nowArtwork(deps.images);
 return {key: 'queue', title: 'Up next', queue: true, rows: queueRows(deps.index).map(r => ({key: r.file.path, title: r.title, year: r.year, meta: [{movie: 'Movie', tv: 'TV', book: 'Book', game: 'Game'}[r.medium], nextStep(r)].filter(Boolean).join(' · '), ...artwork(r, ({movie: 'film', tv: 'tv', book: 'book-open', game: 'gamepad-2'} as Record<string, string>)[r.medium]), kind: r.medium === 'tv' ? 'show' : r.medium, signals: {favorite: r.frontmatter.Favorite === true, downloaded: posterSignals(r.frontmatter, r.medium).downloaded}}))};
}
/** Keep order without reattaching nodes already in their place. Restore focus on older hosts when a row moves. */
function orderNodes(parent: HTMLElement, nodes: HTMLElement[]): void {
 const wanted = new Set(nodes);
 for (const child of Array.from(parent.children)) if (!wanted.has(child as HTMLElement)) child.remove();
 for (let i = 0; i < nodes.length; i++) if (parent.children[i] !== nodes[i]) {
  const active = parent.ownerDocument.activeElement as HTMLElement | null;
  const focused = active && nodes[i].contains(active);
  parent.insertBefore(nodes[i], parent.children[i] ?? null);
  if (focused && parent.ownerDocument.activeElement !== active) active.focus({preventScroll: true});
 }
}

interface RowPresentation<Row extends NowRow, Deps extends NowDependencies> {
 wrapRow?: (data: Row) => boolean;
 rowContext?: (menu: Menu, node: RowNode<Row>, deps: Deps) => void;
 hasRowContext?: (data: Row) => boolean;
 openRow?: (node: RowNode<Row>, deps: Deps) => boolean;
 decorateRow?: (node: RowNode<Row>, deps: Deps) => void;
 patchRow?: (node: RowNode<Row>, previous: Row | undefined) => void;
}

function createRow<Row extends NowRow, Deps extends NowDependencies>(parent: HTMLElement, data: Row, deps: Deps, presentation: RowPresentation<Row, Deps>): RowNode<Row> {
 const wrapper = presentation.wrapRow?.(data) ? parent : null;
 const button = parent.createEl('button', {cls: 'library-now-row', attr: {type: 'button'}});
 if (data.kind) button.addClass(`fv-kind-${data.kind}`);
 const tile = button.createDiv({cls: 'library-now-cover'}), copy = button.createDiv({cls: 'library-now-copy'}), heading = copy.createDiv({cls: 'library-now-title'}), meta = copy.createDiv({cls: 'library-now-meta'}), text = meta.appendChild(parent.ownerDocument.createTextNode(''));
 const node: RowNode<Row> = {el: wrapper ?? button, button, tile, copy, heading, meta, text, data};

 attachFileMenu(deps.app, button, () => deps.app.vault.getFileByPath(node.data.path),
  presentation.rowContext && (menu => presentation.rowContext?.(menu, node, deps)),
  () => presentation.hasRowContext?.(node.data) ?? false);
 button.onclick = () => {
  if (presentation.openRow?.(node, deps)) return;
  const file = deps.app.vault.getFileByPath(node.data.path);
  if (file) void deps.app.workspace.getLeaf(false).openFile(file);
 };
 presentation.decorateRow?.(node, deps);
 return node;
}
function patchRow<Row extends NowRow>(node: RowNode<Row>, data: Row, present?: (node: RowNode<Row>, previous: Row | undefined) => void): void {
 const signature = JSON.stringify(data), previous = node.signature ? node.data : undefined;
 node.data = data;
 if (signature === node.signature) return;
 node.signature = signature;
 if (!previous || previous.cover !== data.cover || !data.cover && previous.glyph !== data.glyph) {
  node.tile.empty();
  if (data.cover) {const image = node.tile.createEl('img', {attr: {src: data.cover, alt: '', loading: 'lazy'}});image.onerror = () => {if (image.parentElement !== node.tile) return;node.tile.empty();setIcon(node.tile, node.data.glyph);};}
  else setIcon(node.tile, data.glyph);
 }
 if (!previous || previous.title !== data.title || previous.year !== data.year) {node.heading.setText(data.title);if (data.year) node.heading.createSpan({cls: 'library-now-year', text: ' ' + str(data.year)});}
 if (!previous || previous.signals?.favorite !== data.signals?.favorite || previous.signals?.downloaded !== data.signals?.downloaded) {
  for (const glyph of Array.from(node.meta.querySelectorAll('.library-row-glyph'))) glyph.remove();
  if (data.signals) paintRowGlyphs(node.meta, data.signals);
  node.meta.append(node.text);
 }
 if (node.text.data !== data.meta) node.text.data = data.meta;
 present?.(node, previous);
}
const recentSignatures=new WeakMap<HTMLElement,string>();
function renderNowRecent(root:HTMLElement,deps:NowDependencies):HTMLElement|null {
 const entries=recentChanges(),prior=root.querySelector<HTMLElement>('.library-now-recent');
 if(!entries.length&&!prior?.querySelector('.library-recent-row'))return null;
 const section=prior??root.createDiv({cls:'library-now-section library-now-recent'});
 if(!section.children.length){section.createDiv({cls:'library-now-section-title',text:'Recent changes'});section.createDiv({cls:'library-recent-list'});}
 const signature=JSON.stringify(entries.map(({id,label,action,at,stale,busy})=>[id,label,action,at,stale,busy]));
 if(recentSignatures.get(section)===signature)return section;
 recentSignatures.set(section,signature);
 const list=section.querySelector<HTMLElement>('.library-recent-list')!;
 renderRecentRows(list,entries.slice(0,3),()=>{if(!recentChanges().length)section.remove();});
 const see=section.querySelector<HTMLElement>('.library-now-see');
 if(entries.length>3){const button=see??section.createEl('button',{cls:'library-now-see',attr:{type:'button'}});const text=`See all ${entries.length}`;if(button.textContent!==text)button.setText(text);button.onclick=deps.openRecent;}else see?.remove();
 return section;
}

export function createNowRenderer<Row extends NowRow = NowRow, Deps extends NowDependencies = NowDependencies>(presentation: RowPresentation<Row, Deps> = {}) {
 const renderedNow = new WeakMap<HTMLElement, NowRenderState<Row>>();
 return (root: HTMLElement, deps: Deps, groups: readonly NowGroup<Row>[], footer?: HTMLElement | null): HTMLElement => {
  let state = renderedNow.get(root);
  if (!state) {
   root.addClass('library-now', 'library-ui');const head = root.createDiv({cls: 'library-now-head'});head.createSpan({text: 'Now'});
   state = {head, groups: new Map()};renderedNow.set(root, state);
  }
  const recent = renderNowRecent(root,deps);
  const signature = JSON.stringify([groups, Boolean(recent), Boolean(footer)]);
  if (signature === state.signature && state.openQueue === deps.openQueue && state.openSetup === deps.openSetup) return state.head;
  state.signature = signature;
  state.openQueue = deps.openQueue;
  state.openSetup = deps.openSetup;
  const focused = root.ownerDocument.activeElement as HTMLElement | null;
  const pool = new Map([...state.groups.values()].flatMap(group => [...group.rows]));
  const ordered: HTMLElement[] = [state.head], wanted = new Set(groups.map(group => group.key));
  for (const [key, node] of state.groups) if (!wanted.has(key)) {node.el.remove();state.groups.delete(key);}
  for (const group of groups) {
   const counts = new Map<string, number>();
   const visible = group.rows.map(data => {const count = counts.get(data.key) ?? 0;counts.set(data.key, count + 1);return count ? {...data, key: JSON.stringify([data.key, count])} : data;});
   let node = state.groups.get(group.key);
   if (!node) {
    const el = root.createDiv({cls: group.className ?? 'library-now-section'});
    if (group.title) el.createDiv({cls: 'library-now-section-title', text: group.title});
    node = {el, list: group.title ? el.createDiv({cls: 'library-now-list'}) : el, rows: new Map()};state.groups.set(group.key, node);
   }
   const rowKeys = new Set(visible.map(data => data.key)), children: HTMLElement[] = [];
   for (const [key, row] of node.rows) if (!rowKeys.has(key)) {if (row.el.parentElement === node.list) row.el.remove();node.rows.delete(key);}
   for (const data of visible) {
    let row = node.rows.get(data.key) ?? pool.get(data.key);
    if (!row) row = createRow(node.list, data, deps, presentation);
    node.rows.set(data.key, row);
    patchRow(row, data, presentation.patchRow);children.push(row.el);
   }
   if (group.queue && visible.length === 0) {
    node.empty ??= node.list.createDiv({cls: 'library-now-empty'});
    const hint = deps.openSetup ? 'Nothing queued yet' : 'Nothing queued yet · queue a title from its hub';
    if (node.empty.textContent !== hint) node.empty.setText(hint);
    children.push(node.empty);
   }
   else {node.empty?.remove();node.empty = undefined;}
   const action = visible.length ? deps.openQueue : deps.openSetup;
   if (group.queue && action) {
    const label = visible.length ? 'See all' : 'Set up Library';
    if (node.see && node.see.textContent !== label) {node.see.onclick = null;node.see.remove();node.see = undefined;}
    node.see ??= node.list.createEl('button', {cls: 'library-now-see', text: label, attr: {type: 'button'}});
    node.see.onclick = action;
    children.push(node.see);
   } else if (node.see) {node.see.onclick = null;node.see.remove();node.see = undefined;}
   if (group.title) orderNodes(node.list, children);
   if (group.more) {node.more ??= node.el.createDiv({cls: 'library-now-group-note'});if (node.more.textContent !== group.more) node.more.setText(group.more);}
   else {node.more?.remove();node.more = undefined;}
   ordered.push(node.el);
  }
  if(recent)ordered.push(recent);
  if(footer)ordered.push(footer);
  orderNodes(root, ordered);
  if (focused && root.contains(focused) && root.ownerDocument.activeElement !== focused) focused.focus({preventScroll: true});
  return state.head;
 };
}

const renderLocalNow = createNowRenderer();
export function renderNow(root: HTMLElement, deps: NowDependencies): void {
 renderLocalNow(root, deps, [localNowQueue(deps)]);
}
/** Visibility belongs to the mounted consumer. */
export function watchVisible(root:HTMLElement,scope:Component,callback:(visible:boolean)=>void):void {let intersecting=false;const document=root.ownerDocument;const update=()=>callback(intersecting&&document.visibilityState!=='hidden'&&root.isConnected);const Observer=document.defaultView?.IntersectionObserver;if(Observer){const observer=new Observer(entries=>{intersecting=entries.some(e=>e.isIntersecting);update();});observer.observe(root);scope.register(()=>observer.disconnect());}document.addEventListener('visibilitychange',update);scope.register(()=>{document.removeEventListener('visibilitychange',update);callback(false);});}
export class NowView extends ItemView {
 private pane?:Component;
 constructor(leaf:WorkspaceLeaf,private resolve:()=>Promise<NowDependencies>){super(leaf);}
 getViewType(){return NOW_VIEW;}getDisplayText(){return 'Now';}getIcon(){return 'library';}
 async onOpen(){
  // A reopened pane can outlive an earlier idle callback on this same view.
  this.pane?.unload();
  const pane = this.pane = this.addChild(new Component());
  pane.register(() => {if (this.pane === pane) this.pane = undefined;});
  try {await this.openPane(pane);} catch (error) {pane.unload();throw error;}
 }
 private async openPane(pane:Component) {
  const current = () => this.pane === pane;
  const local=await this.resolve();if(!current())return;
  // Startup: the first paint waits for an idle moment (at most a second), so an open Now pane never competes with readiness.
  await new Promise<void>(done=>{const w=this.contentEl.ownerDocument.defaultView as (Window&{requestIdleCallback?:(cb:()=>void,o?:{timeout:number})=>number})|null;if(w?.requestIdleCallback)w.requestIdleCallback(()=>done(),{timeout:1000});else window.setTimeout(done,50);});if(!current())return;
  const root=this.contentEl.createDiv({cls:'library-now library-ui'}),win=root.ownerDocument.defaultView;
  const {app, index, images, openQueue, openRecent, openSetup, onUndoChange} = local;
  pane.register(() => root.remove());
  const release = bindOwnedRoot(app, root);
  if (release) pane.register(release);
  const deps: NowDependencies = {app, index, images, openQueue, openRecent, openSetup, onUndoChange};
  let frame:number|undefined;
  const draw=()=>{try {renderNow(root,deps);} catch (error) {pane.unload();throw error;}};
  const paint=()=>{frame=undefined;if(current())draw();};
  const schedule=()=>{if(!current()||frame!==undefined)return;if(win)frame=win.requestAnimationFrame(paint);};
  pane.register(()=>{if(frame!==undefined)win?.cancelAnimationFrame(frame);frame=undefined;});
  renderNow(root,deps);
  let revision = deps.index.mediaScopeRevision;
  pane.register(deps.index.on('changed', paths => {
   if (deps.index.mediaScopeRevision !== revision || affectsNow(paths, deps.index)) schedule();
   revision = deps.index.mediaScopeRevision;
  }));
  if(deps.onUndoChange)pane.register(deps.onUndoChange(()=>schedule()));
  if(win){const timer=win.setInterval(()=>{
   if(!current())return;
   updateRecentAges(root);
  },1000);pane.register(()=>win.clearInterval(timer));}}

 async onClose(){this.pane?.unload();}
}
