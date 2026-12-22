import {afterEach,describe,expect,it,vi} from 'vitest';
import {ProductionEdits} from '../src/production-edits';
import {Component, MarkdownView, type TFile} from 'obsidian';
import {mountPageHeader, type HeaderDeps} from '../src/page-header';
import {createMockApp, installObsidianDom, Notice, TFolder} from './obsidian-mock';
import {quickNoteActions} from '../src/quick-note-actions';
import {QuickNoteModal} from '../src/quick-note-modal';
import {showToast,undoToast} from '../src/undo-toast';
vi.mock('../src/undo-toast', () => ({undoToast: vi.fn(),showToast: vi.fn()}));
const menus = vi.hoisted(() => [] as Array<{items: Array<{title: string; checked: boolean; disabled: boolean; click?: () => void}>; separators: number}>);
vi.mock('obsidian', async importOriginal => {
 const actual = await importOriginal<Record<string, unknown>>();
 class Item {title = ''; checked = false; disabled = false; click?: () => void; setTitle(value: string) {this.title = value; return this;} setIcon() {return this;} setChecked(value: boolean) {this.checked = value; return this;} setDisabled(value: boolean) {this.disabled = value; return this;} onClick(value: () => void) {this.click = value; return this;}}
 class Menu {items: Item[] = []; separators = 0; constructor() {menus.push(this);} addItem(fn: (item: Item) => void) {const item = new Item(); fn(item); this.items.push(item); return this;} addSeparator() {this.separators++; return this;} showAtPosition() {}}
 return {...actual, Menu};
});
afterEach(() => {document.body.replaceChildren(); menus.length = 0; vi.mocked(undoToast).mockClear(); vi.mocked(showToast).mockClear(); vi.restoreAllMocks();});
describe('playlist header Order items', () => {
 async function paint(type: string, count = 3, custom = false, beforeMount?: (fixture: ReturnType<typeof createMockApp> & {playlist: TFile}) => void) {
  installObsidianDom(); Object.defineProperty(HTMLElement.prototype, 'appendText', {configurable: true, value: function(this: HTMLElement, text: string) {this.append(text);}});
  const folder = type === 'book' ? 'Books' : type === 'game' ? 'Video Games' : type === 'TV' ? 'TV' : 'Movies';
  const mock = createMockApp(), playlist = mock.addFile('Library/Movies/Playlists/Work.md', `---\nType: Playlist\n---\n## Items\n\n1. [[Library/${folder}/Alpha|Alpha]]\n`) as unknown as TFile;
  const files = ['Alpha', 'Beta', 'Gamma'].slice(0, count).map(name => mock.addFile(`Library/${folder}/${name}.md`, `---\nType: ${type}\nPlaylists: "[[Work]]"\n---\n`) as unknown as TFile);
  const fm = new Map<string,Record<string,unknown>>(files.map((file, i) => [file.path, {Type: type, Playlists: '[[Work]]', Year: 2000 + i, 'Date Completed': `202${2 - i}-01-01`}]));
  Object.assign(mock.raw.metadataCache, {on: mock.raw.vault.on, resolvedLinks: Object.fromEntries(files.map(file => [file.path, {[playlist.path]: 1}])), getFileCache: (file: TFile) => file === playlist ? {frontmatter: {Type: 'Playlist'}, ...(custom ? {headings: [{heading: 'Items', level: 2, position: {start: {line: 3}}}], sections: [{type: 'list', position: {start: {line: 5}, end: {line: 7}}}], links: [files[1], files[0], files[2]].map((f, i) => ({link: f.path, position: {start: {line: 5 + i, offset: 43 + i * 100}}}))} : {})} : {frontmatter: fm.get(file.path)}});
  const pages = {kindOf: () => 'playlist', fmOf: (file: TFile) => file === playlist ? {Type: 'Playlist', plex_sync_enabled: true} : fm.get(file.path) ?? {}, sourceOf: () => playlist, coverCandidates: () => [], runtimeText: () => ''};
  const quickSheet = vi.fn();
  const deps = {app: mock.app, pages: async () => pages, actions: {}, playlist: {active: () => true, sorted: {keys: () => new Set(), subscribe: () => () => {}}, ready: () => {}, edits: {}, quickSheet, command: () => {}}} as unknown as HeaderDeps;
  beforeMount?.({...mock, playlist});
  const root = document.body.createDiv(), scope = new Component(); scope.load(); await mountPageHeader(root, playlist, scope, deps); root.querySelector<HTMLButtonElement>('.library-header-more')!.click();
  return {...mock, scope, root, playlist, files, fm, quickSheet};
 }
 it.each([['movie', 'Watch order'], ['TV', 'Watch order'], ['book', 'Read order'], ['game', 'Play order']])('shows checked choices for %s and preserves existing entries', async (type, verb) => {
  const s = await paint(type), menu = menus.at(-1)!;
  expect(menu.items.map(item => item.title)).toEqual(['Release order', verb, 'A to Z', 'Mark playlist complete', 'Copy as list', 'Copy with grades']); expect(menu.items.map(item => item.checked)).toEqual([true, false, false, false, false, false]); expect(menu.items.at(-1)?.disabled).toBe(true); expect(menu.separators).toBe(2);
  const process = vi.spyOn(s.app.vault, 'process'); menu.items[1].click?.(); await vi.waitFor(() => expect(process).toHaveBeenCalledOnce()); s.scope.unload();
 });
 it.each(['movie','book','game','TV'])('rechecks a %s title and playlist before navigation while redraw is queued', async type => {
  const h = await paint(type);
  try {
   const row = h.root.querySelector<HTMLElement>('.library-playlist-row')!;
   const link = row.querySelector<HTMLAnchorElement>('.library-playlist-link')!;
   const file = h.files.find(item => item.path === row.dataset.path)!;
   expect(file).toBeDefined();
   const getLeaf = vi.spyOn(h.app.workspace, 'getLeaf');
   const next = h.root.querySelector<HTMLButtonElement>('.library-header-primary')!;
   next.click();
   expect(h.quickSheet).toHaveBeenCalledWith(file);
   h.quickSheet.mockClear();
   link.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));
   expect(getLeaf).toHaveBeenCalledWith(true);
   row.click();
   expect(h.opened.map(o => o.file)).toEqual([file,file]);
   h.opened.length = 0;
   getLeaf.mockClear();
   const stale = () => {
    next.click();
    expect(h.quickSheet).not.toHaveBeenCalled();
    link.click();
    row.click();
    expect(getLeaf).not.toHaveBeenCalled();
    expect(h.opened).toHaveLength(0);
   };
   const current = h.raw.vault.getFileByPath;
   const replacement = Object.assign(Object.create(Object.getPrototypeOf(file)), file);
   const resolve = vi.spyOn(h.app.vault,'getFileByPath').mockImplementation(path => path===file.path ? replacement : current(path) as unknown as TFile);
   h.emit('changed',replacement,'');
   expect(link.isConnected).toBe(true);
   stale();
   resolve.mockRestore();
   const fields = h.fm.get(file.path)!;
   fields.Playlists='[[Other]]';
   stale();
   fields.Playlists='[[Work]]';
   const links = h.app.metadataCache.resolvedLinks[file.path];
   delete links[h.playlist.path];
   stale();
   links[h.playlist.path]=1;
   const moved=vi.spyOn(h.app.vault,'getFileByPath').mockImplementation(path => path===h.playlist.path ? null : current(path) as unknown as TFile);
   stale();
   moved.mockRestore();
   link.click();
   expect(h.opened.map(o => o.file)).toEqual([file]);
   h.opened.length=0;
   getLeaf.mockClear();
   h.scope.unload();
   stale();
  } finally { h.scope.unload(); }
 });

 it('an Order process held across header unload cannot commit or toast', async () => {
  const s = await paint('movie'), file = s.app.vault.getFileByPath('Library/Movies/Playlists/Work.md')!, before = s.texts.get(file.path)!, process = s.app.vault.process.bind(s.app.vault); let release!: () => Promise<string>;
  const pending = vi.spyOn(s.app.vault, 'process').mockImplementationOnce((...args) => new Promise<string>(resolve => {release = async () => {const result = await process(...args); resolve(result); return result;};}));
  menus.at(-1)!.items[1].click!(); await vi.waitFor(() => expect(pending).toHaveBeenCalledOnce()); s.scope.unload(); await release(); await new Promise(resolve => setTimeout(resolve, 0));
  expect(s.texts.get(file.path)).toBe(before); expect(undoToast).not.toHaveBeenCalled();
 });
 it('retained Order callbacks after header unload cannot read, write or toast', async () => {
  const s = await paint('movie'), pick = menus.at(-1)!.items[1].click!, read = vi.spyOn(s.app.vault, 'read'), process = vi.spyOn(s.app.vault, 'process');
  s.scope.unload(); pick(); await Promise.resolve(); await Promise.resolve(); expect(read).not.toHaveBeenCalled(); expect(process).not.toHaveBeenCalled(); expect(undoToast).not.toHaveBeenCalled();
 });
 it('shows no checked sort for Custom', async () => {const s = await paint('movie', 3, true); expect(menus.at(-1)!.items.every(item => !item.checked)).toBe(true); expect(s.root.querySelector('.lhm-count')?.textContent).toBe('3 titles · Manual order'); s.scope.unload();});
 it('hides Order choices for a single title', async () => {const s = await paint('movie', 1); expect(menus.at(-1)!.items.map(item => item.title)).toEqual(['Mark playlist complete', 'Copy as list', 'Copy with grades']); expect(menus.at(-1)!.separators).toBe(1); expect(s.root.querySelector('.lhm-count')?.textContent).toBe('1 title'); s.scope.unload();});
 it('hides Copy for an empty playlist', async () => {const s = await paint('movie', 0); expect(menus.at(-1)!.items.map(item => item.title)).toEqual(['Mark playlist complete']); expect(menus.at(-1)!.separators).toBe(0); s.scope.unload();});
 it('mounts, copies and navigates public Items without reading tracking files or consulting Podcast Series', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined), prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
  try {
   const s = await paint('movie', 3, true, ({app, playlist, addFile, texts}) => {
    const series = addFile('Outside Library/Series.md', '## Episodes') as unknown as TFile;
    const tracking = ['Podcast', 'Podcasts', 'Articles', 'YouTube'].map(root => addFile(`Library/${root}/Private ${root}.md`, '') as unknown as TFile);
    const blocked = new Set([series, ...tracking]), cache = app.metadataCache.getFileCache.bind(app.metadataCache);
    const explicit = tracking[0].path.slice(0, -3), shortened = tracking[1].basename;
    texts.set(playlist.path, `## Items

1. [[${explicit}|Citation]]
2. [[${shortened}]]

## Notes
[[${tracking[2].path}|Keep citation]]
`);
    for (const file of tracking) Object.defineProperty(app.metadataCache.resolvedLinks, file.path, {enumerable: true, get: () => {throw new Error('tracking backlink read');}});
    const resolve = app.metadataCache.getFirstLinkpathDest.bind(app.metadataCache);
    vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((link, from) => {
     if (link === explicit || link === series.basename) throw new Error('forbidden link resolution');
     return resolve(link, from);
    });
    vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation(file => {
     if (blocked.has(file)) throw new Error('tracking cache read');
     const entry = cache(file);
     if (file !== playlist || !entry?.links) return entry;
     const [first, second] = entry.links;
     return {...entry, frontmatter: {...entry.frontmatter, 'Podcast Series': '[[Series]]'}, links: [
      {...first, link: explicit}, {...second, link: shortened},
      ...entry.links.map(({position, ...link}) => ({...link, position: {...position, start: {...position.start, offset: position.start.offset + 1}}})),
     ]} as typeof entry;
    });
    for (const method of ['read', 'cachedRead'] as const) {
     const read = app.vault[method].bind(app.vault);
     vi.spyOn(app.vault, method).mockImplementation(file => {
      if (blocked.has(file)) throw new Error('tracking body read');
      return read(file);
     });
    }
   });
   try {
    expect([...s.root.querySelectorAll('.library-playlist-row')].map(row => row.getAttribute('data-path'))).toEqual([s.files[1].path, s.files[0].path, s.files[2].path]);
    menus.at(-1)!.items.find(item => item.title === 'Copy as list')!.click!();
    expect(writeText).toHaveBeenCalledExactlyOnceWith('Beta (2001)\nAlpha (2000)\nGamma (2002)');
    s.root.querySelector<HTMLAnchorElement>('.library-playlist-link')!.click();
    expect(s.opened[0]?.file).toBe(s.files[1]);
    expect(s.texts.get(s.playlist.path)).toContain('## Notes\n[[Library/Articles/Private Articles.md|Keep citation]]');
    expect(s.writes).toHaveLength(0);
   } finally {s.scope.unload();}
  } finally {if (prior) Object.defineProperty(navigator, 'clipboard', prior); else Reflect.deleteProperty(navigator, 'clipboard');}
 });
 it('copies only current members in display order, excluding removed titles and unrelated graded links', async () => {
  const s = await paint('movie', 3, true);
  const episode = s.addFile('Library/Podcast Episodes/The Interview.md', '') as unknown as TFile;
  s.fm.set(episode.path, {Type: 'podcast-episode', Title: 'The Interview', Year: 2024, Rating: 'A'});
  const previousCache = s.app.metadataCache.getFileCache.bind(s.app.metadataCache);
  s.fm.set(s.files[1].path, {...s.fm.get(s.files[1].path), Playlists: [], Rating: 'B'});
  const order = [s.files[2], episode, s.files[1]];
  const updated = previousCache(s.playlist)!;
  const positions = updated.links!.map(link => link.position);
  vi.spyOn(s.app.metadataCache, 'getFileCache').mockImplementation(file => file === s.playlist ? {...updated, links: order.map((item, index) => ({link: item.path, original: item.path, position: positions[index]}))} : previousCache(file));
  const writeText = vi.fn().mockResolvedValue(undefined), prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
  try {
   s.root.querySelector<HTMLButtonElement>('.library-header-more')!.click();
   menus.at(-1)!.items.find(item => item.title === 'Copy as list')!.click!();
   expect(writeText).toHaveBeenCalledExactlyOnceWith('Gamma (2002)\nAlpha (2000)');
   expect(menus.at(-1)!.items.find(item => item.title === 'Copy with grades')!.disabled).toBe(true);
   expect(s.writes).toHaveLength(0);
   await vi.waitFor(() => expect(showToast).toHaveBeenLastCalledWith('Copied 2 movies', [], {doc: document}));
  } finally {s.scope.unload(); if(prior)Object.defineProperty(navigator, 'clipboard', prior); else Reflect.deleteProperty(navigator, 'clipboard');}
 });
 it.each(['membership','grade','replacement','unload','retry'])('refuses a stale Copy action after %s', async change => {
  const s=await paint('movie',3,true), prior=Object.getOwnPropertyDescriptor(navigator,'clipboard');
  const writeText=vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
  try {
   const member=s.files[1], fields=s.fm.get(member.path)!;
   fields.Rating='A';
   s.root.querySelector<HTMLButtonElement>('.library-header-more')!.click();
   const copy=menus.at(-1)!.items.find(item=>item.title==='Copy with grades')!.click!;
   if(change==='retry'){
    writeText.mockRejectedValueOnce(Error('denied'));
    copy();await Promise.resolve();
    expect(writeText).toHaveBeenCalledExactlyOnceWith('Beta (2001) · A\nAlpha (2000)\nGamma (2002)');
    writeText.mockClear();
   }
   if(change==='membership')fields.Playlists=[];
   else if(change==='unload')s.scope.unload();
   else if(change==='replacement'){
    const original=s.app.vault.getFileByPath.bind(s.app.vault);
    const replacement=Object.assign(Object.create(Object.getPrototypeOf(member)),member);
    vi.spyOn(s.app.vault,'getFileByPath').mockImplementation(path=>path===member.path?replacement:original(path));
   }else fields.Rating='B';
   if(change==='retry')await vi.mocked(showToast).mock.calls.at(-1)![1]![0].run();
   else copy();
   expect(writeText).not.toHaveBeenCalled();
   expect(showToast).toHaveBeenLastCalledWith('Playlist changed · reopen the menu to copy',[],{doc:document});
   expect(s.writes).toEqual([]);
  } finally {s.scope.unload();if(prior)Object.defineProperty(navigator,'clipboard',prior);else Reflect.deleteProperty(navigator,'clipboard');}
 });
 it.each([[false,'Library/TV'],[true,'Library/TV'],[false,'Shows'],[true,'Shows']] as const)('offers whole shows on a TV collection header (populated: %s, folder: %s)',async (populated,path)=>{
  installObsidianDom();
  Object.defineProperty(HTMLElement.prototype,'appendText',{configurable:true,value:function(this:HTMLElement,text:string){this.append(text);}});
  const mock=createMockApp(),tv=new TFolder(path),collections=Object.assign(new TFolder(path+'/Playlists'),{parent:tv});
  mock.files.set(tv.path,tv);mock.files.set(collections.path,collections);
  Object.assign(mock.raw.vault,{getFolderByPath:(path:string)=>mock.files.get(path)??null});
  const playlist=mock.addFile(collections.path+'/Work.md','---\nType: Playlist\nMedia Type: TV\nShows Count: 99\n---\n') as unknown as TFile;
  const show=mock.addFile(tv.path+'/Alpha.md','') as unknown as TFile;
  const season=mock.addFile(tv.path+'/Alpha (Season 1).md','') as unknown as TFile;
  const fmOf=(file:TFile)=>file===playlist?{Type:'Playlist','Media Type':'TV','Shows Count':99}:
   {Type:'tv',Playlists:['[[Work]]'],...(file===season?{Season:1}:{Series:true})};
  Object.assign(mock.raw.metadataCache,{on:mock.raw.vault.on,offref:mock.raw.vault.offref,
   resolvedLinks:{[season.path]:{[playlist.path]:1},...(populated?{[show.path]:{[playlist.path]:1}}:{})},
   getFileCache:(file:TFile)=>({frontmatter:fmOf(file)})});
  const pages={kindOf:()=>'playlist',fmOf,sourceOf:()=>playlist,coverCandidates:()=>[],runtimeText:()=>''};
  const deps={app:mock.app,pages:async()=>pages,actions:{supports:()=>true},playlist:{active:()=>true,
   readMovieFolders:()=>({selection:{version:1,paths:{tv:tv.path}},revision:1}),
   sorted:{keys:()=>new Set(),subscribe:()=>()=>{}},ready:()=>{},edits:{},quickSheet:vi.fn()}} as unknown as HeaderDeps;
  const root=document.body.createDiv(),scope=new Component();scope.load();
  try{
   await mountPageHeader(root,playlist,scope,deps);
   expect(root.textContent).toContain(populated?'0 of 1 watched':'No titles yet');
   expect(mock.texts.get(playlist.path)).toContain('Shows Count: 99');
   expect(root.querySelector(populated?'.is-add-titles':'.library-header-primary')?.textContent).toBe('Add shows…');
   expect(root.querySelectorAll('.library-playlist-row')).toHaveLength(populated?1:0);
   expect(root.textContent?.includes('Add shows from your TV library.')).toBe(!populated);
   const more=root.querySelector<HTMLButtonElement>('.library-header-more');
   expect(more).toBeTruthy();
   more?.click();
   const titles=menus.at(-1)?.items.map(item=>item.title)??[];
   expect(titles.includes('Mark playlist complete')).toBe(true);
   expect(titles.includes('Note')).toBe(true);
   expect(mock.writes).toEqual([]);
  }finally{scope.unload();}
 });
 it('the real header handler copies all members in order with optional grades and no note write', async () => {
  const s = await paint('movie', 3, true), writeText = vi.fn().mockResolvedValue(undefined), prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
  const process = vi.spyOn(s.app.vault, 'process');
  try {
   s.fm.set(s.files[0].path, {...s.fm.get(s.files[0].path), Rating: 'A−'});
   s.root.querySelector<HTMLButtonElement>('.library-header-more')!.click();
   const items = menus.at(-1)!.items;
   expect(items.at(-1)?.disabled).toBe(false);
   items.find(item => item.title === 'Copy as list')!.click!();
   expect(writeText).toHaveBeenLastCalledWith('Beta (2001)\nAlpha (2000)\nGamma (2002)');
   await vi.waitFor(() => expect(showToast).toHaveBeenLastCalledWith('Copied 3 movies', [], {doc: document}));
   items.find(item => item.title === 'Copy with grades')!.click!();
   expect(writeText).toHaveBeenLastCalledWith('Beta (2001)\nAlpha (2000) · A-\nGamma (2002)');
   await vi.waitFor(() => expect(showToast).toHaveBeenLastCalledWith('Copied 3 movies · 1 graded', [], {doc: document}));
   expect(process).not.toHaveBeenCalled(); expect(undoToast).not.toHaveBeenCalled();
  } finally {s.scope.unload(); if(prior)Object.defineProperty(navigator, 'clipboard', prior); else Reflect.deleteProperty(navigator, 'clipboard');}
 });
});

describe('playlist More → Note placement and window ownership', () => {
 const guidance = 'Quick note needs its own space. Put the callout above the first heading, separated from other quotes.';
 const sourceText = [
  '---', 'Type: Playlist', 'Media Type: movie', 'Title: Work', '---', '',
  '## Items', '', '## Notes', '', 'Keep the surrounding **prose**.  ', '',
  '> [!quick-note] Quick note', '> First thought.', '',
 ].join('\r\n');
 const movedHeading = [
  '---', 'Type: Playlist', 'Media Type: movie', 'Title: Work', '---', '',
  '## Items', '', '## Notes', '', 'Keep the surrounding **prose**.  ', '',
  '## Quick note', '', 'First thought.', '',
 ].join('\r\n');

 async function paintNote(before: string, movieScope: boolean, custom = '', count = 0) {
  installObsidianDom();
  Notice.shown.length = 0;
  vi.stubGlobal('activeWindow', window);
  vi.stubGlobal('activeDocument', document);
  const mock = createMockApp();
  const movies = new TFolder(custom||'Library/Movies'), lists = new TFolder(movies.path + '/Playlists');
  mock.files.set(movies.path, movies);
  mock.files.set(lists.path, lists);
  Object.assign(lists, {parent: movies});
  movies.children.push(lists);
  const rawFile = mock.addFile(lists.path + '/Work.md', before);
  lists.children.push(rawFile);
  mock.addFile('Unrelated.md', 'Keep this separate note.\n');
  const playlist = rawFile as unknown as TFile;
  mock.setActive(rawFile);
  const selection = {revision:1,root:custom};
  const members = ['One','Two'].slice(0,count).map(name=>mock.addFile(movies.path+'/'+name+'.md','---\nType: Movie\n---\n'));
  if(custom)mock.addFile('Library/Movies/Playlists/Work.md','A different playlist.\n');
  const original = new Map(mock.texts);
  const fm = {Type:'Playlist', Title:'Work', 'Media Type':'movie'};
  Object.assign(mock.raw.metadataCache, {
   on:mock.raw.vault.on, offref:mock.raw.vault.offref, resolvedLinks:Object.fromEntries(members.map(member=>[member.path,{[playlist.path]:1}])),
   getFileCache: (file: TFile) => file === playlist ? {frontmatter:fm} : {frontmatter:{Type:'Movie',Playlists:['[['+playlist.path.slice(0,-3)+']]']} },
  });
  Object.assign(mock.raw.vault, {
   getFolderByPath: (path: string) => mock.files.get(path) instanceof TFolder ? mock.files.get(path) : null,
  });
  const action = quickNoteActions(mock.app, {} as HeaderDeps['actions'], () => 'playlist', playlist);
  const noteControls = vi.spyOn(action,'noteControls');
  const pages = {kindOf: () => 'playlist', fmOf: () => fm, sourceOf: () => playlist, coverCandidates: () => [], runtimeText: () => ''};
  const deps = {app:mock.app, pages:async () => pages, actions:custom?{}:action, playlist:{
   active:() => true, sorted:{keys:() => new Set(), subscribe:() => () => {}}, ready:() => {}, edits:new ProductionEdits(mock.app), quickSheet:vi.fn(),
   ...(movieScope ? {readMovieFolders:() => ({revision:selection.revision, selection:custom?{version:1,paths:{movie:selection.root}}:undefined})} : {}),
  }} as unknown as HeaderDeps;
  const scope = new Component(), root = document.body.createDiv();
  scope.load();
  await mountPageHeader(root,playlist,scope,deps);
  const more = root.querySelector<HTMLButtonElement>('.library-playlist-header .library-header-more')!;
  expect(more).toBeInstanceOf(HTMLButtonElement);
  const open = vi.spyOn(QuickNoteModal.prototype,'open').mockImplementation(() => {});
  const process = vi.spyOn(mock.app.vault,'process');
  return {...mock, selection, playlist, scope, more, open, process, noteControls, original, pickNote() {
   const count = menus.length;
   more.click();
   expect(menus).toHaveLength(count + 1);
   const note = menus.at(-1)!.items.filter(item => item.title === 'Note');
   expect(note).toHaveLength(1);
   expect(note[0].disabled).toBe(false);
   note[0].click!();
  }};
 }

 function unchanged(h: Awaited<ReturnType<typeof paintNote>>) {
  expect(h.process).not.toHaveBeenCalled();
  expect(h.writes).toEqual([]);
  expect(h.texts).toEqual(h.original);
 }

 afterEach(() => {
  Notice.shown.length = 0;
  vi.unstubAllGlobals();
 });

 it.each([false,true])('refuses the callout under Notes with relocation guidance (Movie scope %s)', async movieScope => {
  const h = await paintNote(sourceText,movieScope);
  try {
   h.pickNote();
   await vi.waitFor(() => expect(Notice.shown.map(entry => entry.message)).toEqual([guidance]));
   expect(h.noteControls).toHaveBeenCalledExactlyOnceWith(h.playlist,'note',h.more);
   expect(h.open).not.toHaveBeenCalled();
   expect(undoToast).not.toHaveBeenCalled();
   unchanged(h);
  } finally {h.scope.unload();}
 });

 it('keeps ordinary read errors on the generic playlist Note fallback', async () => {
  const h = await paintNote(movedHeading,false);
  vi.spyOn(h.app.vault,'read').mockRejectedValueOnce(new Error('Temporary read error'));
  try {
   h.pickNote();
   await vi.waitFor(() => expect(Notice.shown.map(entry => entry.message)).toEqual(["Couldn't open that · try again"]));
   expect(h.open).not.toHaveBeenCalled();
   unchanged(h);
  } finally {h.scope.unload();}
 });

 function renderModal(h: Awaited<ReturnType<typeof paintNote>>) {
  h.open.mockImplementation(function(this: QuickNoteModal) {
   const containerEl = document.body.createDiv(), modalEl = containerEl.createDiv();
   Object.assign(this, {
    containerEl, modalEl, titleEl:modalEl.createDiv(), contentEl:modalEl.createDiv(), setTitle:vi.fn(),
    scope:{register:vi.fn()}, close:vi.fn(),
   });
   this.onOpen();
  });
 }

 async function draft(count=0,custom='Cinema/Films'){
  const h=await paintNote('\uFEFF'+movedHeading,true,custom,count);
  renderModal(h);
  h.pickNote();
  await vi.waitFor(()=>expect(document.querySelector('.library-quick-note-input')).toBeTruthy());
  const area=document.querySelector<HTMLTextAreaElement>('.library-quick-note-input')!;
  expect(area.value).toBe('First thought.');
  area.value='New thought.';
  area.dispatchEvent(new Event('input'));
  const save=[...document.querySelectorAll<HTMLButtonElement>('.modal-button-container button')].find(button=>button.textContent==='Save')!;
  return {...h,area,save};
 }

 it.each([0,1,2])('saves Note in a selected Movie playlist with %i members and restores exact bytes after reassignment',async count=>{
  const h=await draft(count);
  try{
   const titles=menus.at(-1)!.items.map(item=>item.title);
   expect(titles).toContain('Mark playlist complete');
   expect(titles.includes('Copy as list')).toBe(count>0);
   expect(titles.includes('A to Z')).toBe(count>1);
   h.save.click();
   await vi.waitFor(()=>expect(undoToast).toHaveBeenCalledOnce());
   expect(h.texts.get(h.playlist.path)).toBe('\uFEFF'+movedHeading.replace('First thought.','New thought.'));
   expect(h.noteControls).not.toHaveBeenCalled();
   h.selection.revision++;
   h.selection.root='Library/Movies';
   await vi.mocked(undoToast).mock.calls[0][1]!();
   expect(h.texts).toEqual(h.original);
  }finally{h.scope.unload();}
 });

 it('refuses a changed custom playlist before opening a stale header’s Note',async()=>{
  const h=await paintNote(movedHeading,true,'Cinema/Films');
  try{
   h.texts.set(h.playlist.path,movedHeading+'New prose.');
   h.pickNote();
   await vi.waitFor(()=>expect(Notice.shown.map(entry=>entry.message)).toEqual(['The playlist changed. Reopen it and try again.']));
   expect(h.open).not.toHaveBeenCalled();
   expect(h.writes).toEqual([]);
  }finally{h.scope.unload();}
 });

 it.each(['reassigned','changed','tracking','editor','collision'] as const)('retains the draft and refuses a %s target',async fault=>{
  const h=await draft(0,'Library/Cinema');
  try{
   if(fault==='reassigned'){h.selection.revision++;h.selection.root='Library/Movies';}
   if(fault==='changed')h.texts.set(h.playlist.path,movedHeading+'New prose.');
   if(fault==='tracking')h.texts.set(h.playlist.path,movedHeading.replace('Type: Playlist','Type: Podcast'));
   if(fault==='collision')h.addFile(h.playlist.path,'Replacement');
   if(fault==='editor')Object.assign(h.raw.workspace,{getLeavesOfType:()=>[{view:Object.assign(Object.create(MarkdownView.prototype),{file:h.playlist,getMode:()=>'source',editor:{getValue:()=>'Newer edit'}})}]});
   const expected=new Map(h.texts);
   h.save.click();
   await vi.waitFor(()=>expect(h.save.textContent).toBe('Copy draft'));
   expect(h.area.value).toBe('New thought.');
   expect(h.writes).toEqual([]);
   expect(h.texts).toEqual(expected);
   expect(undoToast).not.toHaveBeenCalled();
  }finally{h.scope.unload();}
 });

 it('opens an existing moved Quick note heading and loads its authored prose', async () => {
  const h = await paintNote(movedHeading,true);
  renderModal(h);
  try {
   h.pickNote();
   await vi.waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('.library-quick-note-input')?.value).toBe('First thought.'));
   expect(h.open).toHaveBeenCalledOnce();
   expect(Notice.shown).toEqual([]);
   unchanged(h);
  } finally {h.scope.unload();}
 });

 it.each(['window switched','header unloaded'] as const)('suppresses location guidance after %s during the read', async fault => {
  const h = await paintNote(sourceText,true);
  const frame = document.body.createEl('iframe');
  const otherWindow = frame.contentWindow!;
  const otherDocument = otherWindow.document;
  const otherButton = otherDocument.body.appendChild(otherDocument.createElement('button'));
  let finishRead!: (text: string) => void;
  const read = vi.spyOn(h.app.vault,'read').mockImplementationOnce(() => new Promise(resolve => {finishRead = resolve;}));
  try {
   h.more.focus();
   h.pickNote();
   await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(h.playlist));
   if (fault === 'window switched') {
    vi.stubGlobal('activeWindow',otherWindow);
    vi.stubGlobal('activeDocument',otherDocument);
    otherButton.focus();
   } else h.scope.unload();
   finishRead(sourceText);
   await Promise.resolve(h.noteControls.mock.results[0].value).catch(() => {});
   await new Promise(resolve => setTimeout(resolve,0));
   expect(Notice.shown).toEqual([]);
   expect(h.open).not.toHaveBeenCalled();
   expect(otherDocument.querySelector('[role="status"],textarea')).toBeNull();
   if (fault === 'window switched') {
    expect(otherDocument.activeElement).toBe(otherButton);
    expect(h.more.nextElementSibling?.matches('[data-library-quick-note-refusal][role="status"]')).toBe(true);
   }
   unchanged(h);
  } finally {h.scope.unload(); frame.remove();}
 });
});
