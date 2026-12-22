import type {App} from 'obsidian';
import {safeTheaterPath} from './theater-model';
const queues=new WeakMap<App,Map<string,Promise<void>>>();
export function theaterLinkPath(value:string):string|null {
 const match=/^\[\[([^|\]]+)(?:\|[^\]]*)?\]\]$/u.exec(value.trim());if(!match)return null;
 const path=match[1].endsWith('.md')?match[1]:match[1]+'.md';
 return safeTheaterPath(path)?path:null;
}
/** Serializes creation Undo against Library watch saves for the exact canonical note. */
export async function withTheaterNoteLocks<T>(app:App,paths:readonly string[],work:()=>Promise<T>):Promise<T>{
 const keys=[...new Set(paths)].sort();if(!keys.length)return work();
 let queue=queues.get(app);if(!queue){queue=new Map();queues.set(app,queue);}const owned=queue;
 const acquire=async(index:number):Promise<T>=>{
  if(index===keys.length)return work();const key=keys[index],before=owned.get(key)??Promise.resolve();let release!:()=>void;
  const gate=new Promise<void>(done=>{release=done;}),tail=before.catch(()=>undefined).then(()=>gate);owned.set(key,tail);
  await before.catch(()=>undefined);try{return await acquire(index+1);}finally{release();if(owned.get(key)===tail)owned.delete(key);}
 };return acquire(0);
}
