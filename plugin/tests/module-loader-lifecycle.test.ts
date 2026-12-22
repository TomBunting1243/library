// @vitest-environment node
/** Offline module lifecycle checks.
 * Executes real loader/reporter and verbatim AST-extracted warmer/disposal statements.
 * Only feature bodies and the 1500ms timer are controlled; no app or packed runtime.
 */
import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {runInThisContext,constants} from 'node:vm';
import ts from 'typescript';
import type {ModuleLoader} from '../src/module-loader';
const names=['library-views','quick-sheet','hub-batch'];
const root=resolve(import.meta.dirname,'../src');
const drain=async()=>{for(let i=0;i<12;i++)await new Promise(resolve=>setImmediate(resolve));};
function deferred(){let resolve!:()=>void,reject!:(error:unknown)=>void;const promise=new Promise<void>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function extract(text=readFileSync(resolve(root,'main.ts'),'utf8')){
 let source=ts.createSourceFile('main.ts',text,ts.ScriptTarget.Latest,true);
 const found:{warm:string[];disposed:string[];clear:string[];startup:string[];current:string[]}={warm:[],disposed:[],clear:[],startup:[],current:[]};
 const disposed=new Set<ts.Node>(),clears=new Set<ts.Node>();
 const walk=(node:ts.Node,visit:(node:ts.Node)=>void)=>{visit(node);ts.forEachChild(node,child=>walk(child,visit));};
 const member=(node:ts.Node,object:string,key:string)=>ts.isPropertyAccessExpression(node)&&node.expression.getText(source)===object&&node.name.text===key;
 const clearCall=(node:ts.Node)=>ts.isCallExpression(node)&&member(node.expression,'modules','clear');
 walk(source,node=>{
  if(ts.isVariableStatement(node)){
   const text=node.getText(source);
   if(/^const startup\s*=\s*\+\+this\.startupGeneration;$/u.test(text))found.startup.push(text);
   if(/^const current\s*=\s*\(\)\s*=>\s*!this\.disposed\s*&&\s*this\.startupGeneration\s*===\s*startup;$/u.test(text))found.current.push(text);
  }
  if(!ts.isCallExpression(node)||!member(node.expression,'this','register'))return;
  const callback=node.arguments[0];
  if(!callback||!ts.isArrowFunction(callback)&&!ts.isFunctionExpression(callback))return;
  let loaderOwned=false;walk(callback.body,child=>{if(clearCall(child))loaderOwned=true;});
  if(!loaderOwned)return;
  // Recurse only inside loader-owned callbacks, including nested conditionals/blocks.
  walk(callback.body,child=>{
   if(ts.isBinaryExpression(child)&&child.operatorToken.kind>=ts.SyntaxKind.FirstAssignment&&child.operatorToken.kind<=ts.SyntaxKind.LastAssignment&&member(child.left,'this','disposed')&&!disposed.has(child)){
    disposed.add(child);found.disposed.push(child.getText(source)+';');
   }
   if(clearCall(child)&&!clears.has(child)){clears.add(child);found.clear.push(child.getText(source)+';');}
  });
 });
 source=ts.createSourceFile('plugin-readiness.ts',readFileSync(resolve(root,'plugin-readiness.ts'),'utf8'),ts.ScriptTarget.Latest,true);
 walk(source,node=>{
  if(!ts.isExpressionStatement(node))return;
  const statement=node.getText(source);
  if(statement.startsWith('window.setTimeout(')&&statement.includes("'library-views','quick-sheet','hub-batch'"))found.warm.push(statement);
 });
 for(const values of Object.values(found))expect(values).toHaveLength(1);
 return {warm:found.warm[0],disposed:found.disposed[0],clear:found.clear[0],startup:found.startup[0],current:found.current[0]};
}
it.each([
 ['nested second dispose latch',(text:string)=>text.replace('modules.clear();','if(true){this.disposed = true;}modules.clear();')],
 ['second loader-owned cleanup',(text:string)=>text+'\nthis.register(()=>{this.disposed = true;modules.clear();});'],
 ['second loader-owned cleanup with clear nested in a block',(text:string)=>text+'\nthis.register(()=>{this.disposed = true;{modules.clear();}});']
] as const)('source selector rejects %s',(_label,mutate)=>{
 const original=readFileSync(resolve(root,'main.ts'),'utf8'),mutated=mutate(original);expect(mutated).not.toBe(original);
 expect(()=>extract(mutated)).toThrowError(expect.objectContaining({name:'AssertionError'}));
});
it('source selector permits Add dispose callbacks outside loader cleanup',()=>{
 const source=readFileSync(resolve(root,'main.ts'),'utf8')+'\nthis.register(()=>{this.disposed = true;});\nthis.register(()=>{if(true){this.disposed = true;}});';
 expect(extract(source).disposed).toBe('this.disposed = true;');
});

type API=typeof import('../src/module-loader') & typeof import('../src/error-report') & {
 arm(this:{disposed:boolean;startupGeneration:number},modules:ModuleLoader):void;dispose(this:{disposed:boolean},modules:ModuleLoader):void;
};
type Harness={started:string[];pending:Map<string,ReturnType<typeof deferred>>;session:string};
const host=globalThis as typeof globalThis & {__loaderLifecycle?:Harness};
let serial=0;
async function session(held:string[]=[],sharedWindow=window){
 const h:Harness={started:[],pending:new Map(held.map(n=>[n,deferred()])),session:String(++serial)};
 const snippets=extract();
 const result=await build({stdin:{contents:`import {ModuleLoader,startChunks,chunkNow,loadChunk,isModuleLoadCancellation} from './module-loader';
 import {reportError,reportedErrors} from './error-report';
 export * from './module-loader';export {reportError,reportedErrors};
 export function arm(modules){${snippets.startup}${snippets.current}${snippets.warm}}
 export function dispose(modules){${snippets.disposed}${snippets.clear}}`,resolveDir:root,loader:'ts'},
 bundle:true,write:false,format:'esm',platform:'node',target:'node22',logLevel:'silent',plugins:[{name:'offline-features',setup(builder){
 builder.onResolve({filter:/^obsidian$/},()=>({path:'obsidian',namespace:'offline'}));
 builder.onLoad({filter:/.*/,namespace:'offline'},()=>({contents:'export class App {} export class TFile {} export const normalizePath=s=>s;',loader:'js'}));
 builder.onResolve({filter:/^\.\/chunks\//},args=>({path:args.path.slice('./chunks/'.length),namespace:'feature'}));
 builder.onLoad({filter:/.*/,namespace:'feature'},args=>({contents:`const h=globalThis.__loaderLifecycle;const name=${JSON.stringify(args.path)};h.started.push(name);await h.pending.get(name)?.promise;export const marker={session:h.session,name};`,loader:'js'}));
 }}]});
 host.__loaderLifecycle=h;
 // Native ESM gives each compiled session its own loader/cache; reporter intentionally shares window state.
 const api:API=await (runInThisContext('(url)=>import(url)',{importModuleDynamically:constants.USE_MAIN_CONTEXT_DEFAULT_LOADER}) as (url:string)=>Promise<API>)(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text+'\n// session '+serial).toString('base64')}`);
 const loader=new api.ModuleLoader({vault:{getFileByPath(){throw Error('Unexpected legacy read');}}} as never),owner={disposed:false,startupGeneration:0};
 const timers:Array<()=>void>=[];
 const arm=()=>{host.__loaderLifecycle=h;vi.spyOn(sharedWindow,'setTimeout').mockImplementation(((fn:()=>void,ms:number)=>{expect(ms).toBe(1500);timers.push(fn);return 1;}) as typeof window.setTimeout);api.startChunks(loader);api.arm.call(owner,loader);};
 return {api,loader,owner,h,arm,fire:()=>timers[timers.length-1](),dispose:()=>api.dispose.call(owner,loader)};
}
beforeEach(()=>{vi.stubGlobal('window',{setTimeout});});
afterEach(()=>{delete host.__loaderLifecycle;vi.restoreAllMocks();vi.unstubAllGlobals();});
// Compare reporter deltas; never clear diagnostic state, even across new sessions.
const errors=(s:Awaited<ReturnType<typeof session>>,since:number)=>s.api.reportedErrors().slice(since).map(e=>[e.area,e.kind]);
it('late old successes reject silently, cannot publish after clear, and cannot warm a new session',async()=>{
 const old=await session(names.slice(0,2)),since=old.api.reportedErrors().length;old.arm();old.fire();await drain();
 expect(old.h.started.slice().sort()).toEqual(names.slice().sort());expect(old.loader.loaded('hub-batch')).toBeTruthy();
 old.dispose();const next=await session();next.arm();next.fire();await drain();const values=names.map(n=>next.api.chunkNow(n));
 expect(values.every(v=>(v as {marker:{session:string}}).marker.session===next.h.session)).toBe(true);
 for(const d of old.h.pending.values())d.resolve();await drain();
 expect(names.map(n=>old.loader.loaded(n))).toEqual(names.map(()=>null));expect(names.map(n=>old.api.chunkNow(n))).toEqual(names.map(()=>null));
 expect(names.map(n=>next.api.chunkNow(n))).toEqual(values);expect(errors(old,since)).toEqual([]);
});
it('active deferred success publishes all public features without diagnostics',async()=>{
 const s=await session(names.slice(0,2)),since=s.api.reportedErrors().length;s.arm();s.fire();await drain();
 for(const d of s.h.pending.values())d.resolve();await drain();expect(names.every(n=>s.api.chunkNow(n))).toBe(true);expect(errors(s,since)).toEqual([]);s.dispose();
});
it('disposed before timer prevents all feature starts',async()=>{
 const s=await session(),since=s.api.reportedErrors().length;s.arm();s.dispose();s.fire();await drain();expect(s.h.started).toEqual([]);expect(errors(s,since)).toEqual([]);
});
it.each([false,true])('real TypeError still reports at both boundaries (disposed=%s)',async disposed=>{
 const s=await session([names[0]]),since=s.api.reportedErrors().length;s.arm();s.fire();await drain();if(disposed)s.dispose();
 s.h.pending.get(names[0])!.reject(new TypeError());await drain();expect(errors(s,since)).toEqual([['chunk','TypeError'],['runtime','TypeError']]);expect(s.loader.loaded(names[0])).toBeNull();
 if(!disposed)expect(names.slice(1).every(n=>s.api.chunkNow(n))).toBe(true);s.dispose();
});

it('a genuine cancellation from another session is an arbitrary failure to this owner',async()=>{
 const foreign=await session([names[0]]);foreign.arm();foreign.fire();await drain();
 const pending=foreign.api.loadChunk(names[0]);const rejection=pending.catch(error=>error);foreign.dispose();foreign.h.pending.get(names[0])!.resolve();const error=await rejection;await drain();
 expect(foreign.api.isModuleLoadCancellation(error,foreign.loader,pending)).toBe(true);
 const s=await session([names[0]]),since=s.api.reportedErrors().length;s.arm();s.fire();await drain();s.dispose();
 expect(s.api.isModuleLoadCancellation(error,s.loader,pending)).toBe(false);s.h.pending.get(names[0])!.reject(error);await drain();
 expect(errors(s,since)).toEqual([['chunk','Error'],['runtime','Error']]);expect(s.loader.loaded(names[0])).toBeNull();
});
it('a message-matched arbitrary late Error still reports through both catches',async()=>{
 const s=await session([names[0]]),since=s.api.reportedErrors().length;s.arm();s.fire();await drain();s.dispose();
 s.h.pending.get(names[0])!.reject(new Error('Library: module changed while loading'));await drain();
 expect(errors(s,since)).toEqual([['chunk','Error'],['runtime','Error']]);expect(s.loader.loaded(names[0])).toBeNull();
});

it('replaying an authentic same-owner cancellation as a current import failure still reports',async()=>{
 const s=await session([names[0],names[1]]);s.arm();s.fire();await drain();
 const pending=s.api.loadChunk(names[0]),rejection=pending.catch(error=>error);s.dispose();s.h.pending.get(names[0])!.resolve();const error=await rejection;await drain();
 expect(s.api.isModuleLoadCancellation(error,s.loader,pending)).toBe(true);
 // A new generation on the same loader coalesces on the still-deferred second feature body.
 s.owner.disposed=false;s.arm();s.fire();await drain();const since=s.api.reportedErrors().length;
 const current=s.api.loadChunk(names[1]),currentResult=current.catch(error=>error);
 s.h.pending.get(names[1])!.reject(error);await drain();
 // Both the old and new import requests fail; both must keep their two reporting boundaries.
 expect(errors(s,since)).toEqual([['chunk','Error'],['chunk','Error'],['runtime','Error'],['runtime','Error']]);
 expect(await currentResult).toBe(error);expect(s.api.isModuleLoadCancellation(error,s.loader,current)).toBe(false);expect(s.loader.loaded(names[1])).toBeNull();s.dispose();
});
