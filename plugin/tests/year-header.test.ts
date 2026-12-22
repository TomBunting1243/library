import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import type {MediaRow} from '../src/lens-index';
import {annualNotes, renderYearHeader} from '../src/year-header';
import {createMockApp, installObsidianDom} from './obsidian-mock';
beforeEach(() => {installObsidianDom();HTMLElement.prototype.appendText = function(text: string) {this.append(text);};document.body.replaceChildren();});
function selectMovies(h: ReturnType<typeof createMockApp>, movie: string) {
 const paths = {movie};
 Object.assign(h.raw, {plugins:{plugins:{'jack-library':{readMediaFolderRevision:()=>({selection:{version:1,paths},revision:1})}}}});
 Object.assign(h.raw.vault, {getFolderByPath:(path:string)=>path===paths.movie ? {path} : null});
 return paths;
}
describe('genre annual headers', () => {
 it('keeps plain years separate and filters counts with lens name parsing', () => {
  const h = createMockApp(), fms = new Map();
  selectMovies(h, 'Library/Movies');
  const add = (path: string, genre?: string) => {
   const f = h.addFile(path, '');
   fms.set(path, {Type:'Playlist','Playlist Kind':'Annual','Media Type':'Movie',Year:path.includes('2025') ? 2025 : 2026,...(genre ? {'Require Genre':genre} : {})});
   return f as unknown as TFile;
  };
  const movie = add('Library/Movies/Playlists/2026 Movies.md');
  const prior = add('Library/Movies/2025 Documentaries.md','Documentary');
  const doc = add('Library/Movies/2026 Documentaries.md','Documentary');
  Object.assign(h.raw.metadataCache,{getFileCache:(f:{path:string})=>({frontmatter:fms.get(f.path)})});
  expect(annualNotes(h.app).get('movie:2026')).toBe(movie);
  expect(annualNotes(h.app,'documentary').get('movie:2025')).toBe(prior);
  const root = document.body.createDiv();
  const rows = [{frontmatter:{Genres:['[[Genres/Documentary|DOCUMENTARY]]'],Year:2026,Status:'Completed','Year Rank':1}}, {frontmatter:{Genres:['Drama'],Year:2026,Status:'Completed','Year Rank':2}}] as unknown as MediaRow[];
  renderYearHeader(root,doc,{}, {app:h.app, rows:()=>rows,runCommand:vi.fn()});
  expect(root.querySelector('.fp-hub-title')?.textContent).toBe('2026 in Documentary');
  expect(root.querySelector('.fp-identity')?.textContent).toContain('1 seen');
  expect(root.querySelector('.library-year-segmented')).toBeNull();
  root.querySelector<HTMLButtonElement>('.library-year-years button')!.click();
  expect(h.opened.at(-1)?.file).toBe(prior);
  root.empty();
  renderYearHeader(root,movie,{}, {app:h.app, rows:()=>rows,runCommand:vi.fn()});
  expect(root.querySelector('.fp-identity')?.textContent).toContain('2 seen');
  expect(root.querySelector('.library-year-segmented')).not.toBeNull();
  expect(root.querySelector<HTMLButtonElement>('.library-year-years button')!.disabled).toBe(true);
 });
});

it('links only a unique matching annual playlist inside a selected custom source', () => {
 const h = createMockApp(), paths = selectMovies(h, 'Film room');
 const data = new Map();
 const add = (path:string, fields = {}) => {
  data.set(path, {Type:'Playlist','Playlist Kind':'Annual','Media Type':'Movie',Year:2026,...fields});
  return h.addFile(path,'');
 };
 Object.assign(h.raw.metadataCache,{getFileCache:(f:{path:string})=>({frontmatter:data.get(f.path)})});
 add('Library/Movies/2026.md');
 add('Film room/Wrong source.md', {'Playlist Source Folder':'Library/Movies'});
 add('Film room/Project.md', {type:'project'});
 add('Film room/Wrong medium.md', {'Media Type':'TV'});
 add('Film room/Preview.md', {jack_preview_of:'X'});
 add('Film room/Edited.md', {'Exclude Genre':'Horror'});
 const good = add('Film room/Annual/Movies.md', {'Playlist Source Folder':'Film room'});
 expect(annualNotes(h.app).get('movie:2026')).toBe(good);
 add('Film room/Another.md');
 expect(annualNotes(h.app).size).toBe(0);
 paths.movie = 'Empty';
 expect(annualNotes(h.app).size).toBe(0);
});

it('resolves confirmed legacy annual notes and rechecks selection on navigation', () => {
 const h = createMockApp();
 const movie = h.addFile('Library/Movies/2026.md', '');
 const prior = h.addFile('Library/Movies/2025.md', '');
 const paths = selectMovies(h, 'Library/Movies');
 let mode = 'legacy';
 Object.assign(h.raw, {plugins:{plugins:{'jack-library':{readMediaFolderRevision:()=>{
  if (mode === 'pending') throw Error('pending');
  return {selection:mode === 'legacy' ? undefined : mode === 'unsupported' ? {version:null,paths} : {version:1,paths:{}},revision:1};
 }}}}});
 Object.assign(h.raw.metadataCache,{getFileCache:(file:TFile)=>({frontmatter:{Type:'Playlist','Playlist Kind':'Annual','Media Type':'Movie',Year:Number(file.basename)}})});
 expect(annualNotes(h.app).get('movie:2025')).toBe(prior);
 const root = document.body.createDiv();
 renderYearHeader(root,movie as unknown as TFile,{}, {app:h.app,rows:()=>[],runCommand:vi.fn()});
 for (mode of ['pending','unsupported','fresh']) {
  expect(annualNotes(h.app).size).toBe(0);
  root.querySelector<HTMLButtonElement>('.library-year-years button')!.click();
  expect(h.opened).toHaveLength(0);
 }
});
