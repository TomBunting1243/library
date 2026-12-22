import {describe,expect,it,vi} from 'vitest';
import type {App,MarkdownView} from 'obsidian';
import {beforeMarkdownLoad,editorComposing,editorViewOf,hasCommand,pluginById,quietRenderer,readingContainer,rerenderReading,runCommand,templaterOf} from '../src/host-seams';
import {installObsidianDom} from './obsidian-mock';
installObsidianDom();
const app=(extra:Record<string,unknown>={})=>({workspace:{iterateAllLeaves:vi.fn()},...extra}) as unknown as App;
describe('row 70: every private Obsidian seam falls back when the private API is gone',()=>{
 it('other plugins: the registry, its map, or none',()=>{
  const templater={templater:{parse_template:()=>undefined}};
  expect(pluginById(app({plugins:{getPlugin:(id:string)=>id==='templater-obsidian'?templater:null}}),'templater-obsidian')).toBe(templater);
  expect(pluginById(app({plugins:{plugins:{'templater-obsidian':templater}}}),'templater-obsidian')).toBe(templater);
  expect(pluginById(app(),'templater-obsidian')).toBeNull();expect(templaterOf(app())).toBeNull();
  expect(templaterOf(app({plugins:{getPlugin:()=>templater}}))).toBe(templater.templater);
 });
 it('commands: found and run through the registry; without it nothing runs and nothing throws',()=>{
  const run=vi.fn(()=>true);
  const withFind=app({commands:{findCommand:(id:string)=>id==='a'?{}:undefined,executeCommandById:run}});
  expect(hasCommand(withFind,'a')).toBe(true);expect(runCommand(withFind,'a')).toBe(true);expect(run).toHaveBeenCalledWith('a');
  expect(runCommand(withFind,'missing')).toBe(false);
  const withMap=app({commands:{commands:{b:{}},executeCommandById:run}});expect(hasCommand(withMap,'b')).toBe(true);
  expect(hasCommand(app(),'a')).toBe(false);expect(runCommand(app(),'a')).toBe(false);
  expect(runCommand(app({commands:{commands:{a:{}}}}),'a')).toBe(false);
 });
 it('the editor’s CodeMirror view and composition: null and false when unreadable',()=>{
  const cm={dispatch:vi.fn()};
  expect(editorViewOf({editor:{cm}})).toBe(cm);expect(editorViewOf({editor:{}})).toBeNull();expect(editorViewOf({editor:{cm:{}}})).toBeNull();expect(editorViewOf(null)).toBeNull();
  expect(editorComposing({cm:{composing:true}})).toBe(true);expect(editorComposing({cm:{view:{composing:true}}})).toBe(true);expect(editorComposing({})).toBe(false);
 });
 it('quiet registration: only with every static call; otherwise the public Plugin methods are used',()=>{
  const full={registerPostProcessor:vi.fn(),unregisterPostProcessor:vi.fn(),createCodeBlockPostProcessor:vi.fn(),registerCodeBlockPostProcessor:vi.fn(),unregisterCodeBlockPostProcessor:vi.fn()};
  expect(quietRenderer(full)).toBe(full);
  const {registerCodeBlockPostProcessor:_gone,...partial}=full;expect(quietRenderer(partial)).toBeNull();expect(quietRenderer(undefined)).toBeNull();
 });
 it('Reading view: rerender in place, else rebuild the leaf; its container, else the DOM',()=>{
  const rerender=vi.fn(),rebuild=vi.fn(async()=>undefined),containerEl=document.createElement('div'),reading=containerEl.createDiv({cls:'markdown-reading-view'});
  rerenderReading({previewMode:{rerender},leaf:{rebuildView:rebuild},containerEl} as unknown as MarkdownView);expect(rerender).toHaveBeenCalledWith(true);expect(rebuild).not.toHaveBeenCalled();
  rerenderReading({leaf:{rebuildView:rebuild},containerEl} as unknown as MarkdownView);expect(rebuild).toHaveBeenCalledOnce();
  const own=document.createElement('div');expect(readingContainer({previewMode:{containerEl:own},containerEl} as unknown as MarkdownView)).toBe(own);
  expect(readingContainer({containerEl} as unknown as MarkdownView)).toBe(reading);
 });
 it('row 55: a note about to load runs Library first, then the load; unwrap restores it; no onLoadFile, nothing wrapped',async()=>{
  const order:string[]=[];const proto={onLoadFile:vi.fn(async function(this:unknown,file:{path:string}){order.push('load '+file.path);})};const original=proto.onLoadFile;
  const off=beforeMarkdownLoad((_view,file)=>{order.push('library '+file.path);},proto);
  await (proto.onLoadFile as unknown as (f:{path:string})=>Promise<void>).call({},{path:'Library/Library.md'});
  expect(order).toEqual(['library Library/Library.md','load Library/Library.md']);
  const throws=beforeMarkdownLoad(()=>{throw new Error('x');},proto);await (proto.onLoadFile as unknown as (f:{path:string})=>Promise<void>).call({},{path:'a.md'});expect(order.at(-1)).toBe('load a.md');throws();
  off();expect(proto.onLoadFile).toBe(original);
  const none=beforeMarkdownLoad(()=>undefined,{});expect(typeof none).toBe('function');none();expect(beforeMarkdownLoad(()=>undefined,null)).toBeTypeOf('function');
 });
});
