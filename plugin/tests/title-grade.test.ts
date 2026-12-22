import {describe,expect,it,vi} from 'vitest';
import {bindDocumentDefaults} from '../src/document-defaults';
import type {TFile} from 'obsidian';
import {createMockApp} from './obsidian-mock';
import {MovieProductionBridge} from '../src/production-bridge-movie';
import {GameProductionBridge} from '../src/production-bridge-game';
import {TvProductionBridge} from '../src/production-bridge-tv';
import {ProductionEdits} from '../src/production-edits';
import {splitMediaFrontmatter} from '../src/media-frontmatter';

describe.each([['movie','Movies'],['game','Video Games'],['tv-show','TV']] as const)('%s grade', (kind,folder)=>{
 function setup(fields:string){
  const h=createMockApp(),{app}=h;
  const text=(keys:string)=>['\uFEFF---','Type: '+kind,'Status: Completed',...keys.split('\n').filter(Boolean),'source:','  rating: 7 # mine','---','## Review','rating: prose  ',''].join('\r\n');
  const before=text(fields),file=h.addFile('Library/'+folder+'/Title.md',before) as unknown as TFile;
  const raw=()=>splitMediaFrontmatter(h.texts.get(file.path)!).fm;
  h.raw.metadataCache.getFileCache=()=>({frontmatter:raw()});
  const notice=vi.fn(),edits=new ProductionEdits(app,notice),deps={app,edits,kindOf:()=>kind,alive:()=>true};
  const bridge=kind==='movie'?new MovieProductionBridge(deps as never):kind==='game'?new GameProductionBridge(deps as never):new TvProductionBridge(deps as never);
  const actions=bridge.actions({} as never,file);
  return {...h,file,before,text,actions,notice,fields:raw};
 }
 it('publishes and clears the body grade with the same exact Undo as the lower-case property',async()=>{
  const f=setup('rating: B');
  bindDocumentDefaults(f.app,()=>undefined,()=>true);
  await f.actions.rate(f.file,'A-');
  const graded=f.texts.get(f.file.path)!;
  expect(graded).toBe(f.text('rating: A-').replace('## Review','## Grade\r\n\r\n**A-** <!-- library-grade:v1 -->\r\n\r\n## Review'));
  await f.actions.rate(f.file,undefined);
  expect(f.texts.get(f.file.path)).toBe(f.text(''));
  await f.notice.mock.calls[1][1]();
  expect(f.texts.get(f.file.path)).toBe(graded);
 });
 it('backfills a same-grade explicit choice and restores the original bytes',async()=>{
  const f=setup('rating: B');
  bindDocumentDefaults(f.app,()=>undefined,()=>true);
  await f.actions.rate(f.file,'B');
  expect(splitMediaFrontmatter(f.texts.get(f.file.path)!).body).toContain('**B** <!-- library-grade:v1 -->');
  await f.notice.mock.calls[0][1]();
  expect(f.texts.get(f.file.path)).toBe(f.before);
 });
 it.each(['rating: B','Rating: B\nrating: C'])('clears all grade spellings, preserving nested data and exact Undo · %s',async fields=>{
  const f=setup(fields);
  await f.actions.rate(f.file,undefined);
  expect(f.texts.get(f.file.path)).toBe(f.text(''));
  expect(f.notice).toHaveBeenCalledOnce();
  await f.notice.mock.calls[0][1]();
  expect(f.texts.get(f.file.path)).toBe(f.before);
 });
 it('preserves a newer value even when the canonical grade still agrees',async()=>{
  const f=setup('Rating: B\nrating: C'),stale=f.fields();
  f.raw.metadataCache.getFileCache=()=>({frontmatter:stale});
  f.texts.set(f.file.path,f.text('Rating: B\nrating: A'));
  await expect(f.actions.rate(f.file,undefined)).rejects.toThrow(/changed/iu);
  expect(f.writes).toEqual([]);expect(f.notice).not.toHaveBeenCalled();
 });
 it('keeps a lower-case slot when setting a grade and refuses stale Undo',async()=>{
  const f=setup('rating: B');
  await f.actions.rate(f.file,'A');
  expect(f.texts.get(f.file.path)).toBe(f.text('rating: A'));
  const newer=f.text('rating: C');
  f.texts.set(f.file.path,newer);
  await expect(f.notice.mock.calls[0][1]()).rejects.toThrow();
  expect(f.texts.get(f.file.path)).toBe(newer);
 });
 it('refuses a choice retained across a cache and disk refresh',async()=>{
  const f=setup('rating: B'),expected={Rating:undefined,rating:'B'};
  f.texts.set(f.file.path,f.text('rating: A'));
  await expect(f.actions.rate(f.file,'C','B',expected)).rejects.toThrow(/changed/iu);
  expect(f.writes).toEqual([]);
 });
 it('refuses a first grade when the title is no longer finished',async()=>{
  const f=setup('');
  f.texts.set(f.file.path,f.before.replace('Completed','Queue'));
  await expect(f.actions.rate(f.file,'A','',{Rating:undefined,rating:undefined,kind})).rejects.toThrow(/no longer ready/iu);
  expect(f.writes).toEqual([]);
 });
 it('refuses to erase a numeric alias',async()=>{
  const f=setup('Rating: B\nrating: 8');
  await expect(f.actions.rate(f.file,undefined)).rejects.toThrow();
  expect(f.writes).toEqual([]);
 });
});
