// Load the game sheet and optional distributor lookup on demand.
declare const LIBRARY_BUILD: string;
import {lookupDistributor} from '../distributor-lookup';
/** Public lookup stays inside this lazy chunk, with its own upper bound. */
export async function boundedDistributor(id:string):Promise<string|undefined>{
 let timer:number|undefined;
 try{return await Promise.race([lookupDistributor(id).catch(()=>{/* expected: optional distributor may be unavailable. */return undefined;}),new Promise<undefined>(resolve=>{timer=window.setTimeout(()=>resolve(undefined),1500);})]);}finally{window.clearTimeout(timer);}
}
// The game playthrough sheet is opened only by a user action; its implementation stays unchanged.
export {openGameSheet} from '../game-sheets';
export const __build = LIBRARY_BUILD;
