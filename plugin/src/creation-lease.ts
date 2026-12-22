
import type {App} from 'obsidian';
import {pluginById} from './host-seams';
interface Templater {files_with_pending_templates:Set<string>;constructor:{on_file_creation?:unknown};}
/** The pending set alone does not establish when Templater checks it. Keep the
 * reservation through the installed hook's delay. Refuse unknown implementations
 * rather than guessing a timeout and risking a second writer on the new note. */
export function creationHookDelay(source:string):number {
 const match=/await\s+[\w$]+\((\d+)\),[\s\S]{0,120}?files_with_pending_templates\.has/u.exec(source),ms=match?Number(match[1]):NaN;
 if(!Number.isSafeInteger(ms)||ms<1||ms>2000)throw Error('Library: Templater creation hook needs compatibility review');return ms;
}
interface TemplaterSettings {data_version?:number;only_trigger_for_matching_files?:boolean;trigger_on_file_creation?:boolean;trigger_on_file_creation_mode?:string;folder_templates?:Array<{folder?:string;template?:string}>;file_templates?:Array<{regex?:string;template?:string}>;ignore_folders_on_creation?:Array<string|{folder?:string}>;}
const under=(path:string,folder:string)=>{const f=folder.replace(/^\/+|\/+$/gu,'');return f===''||path===f||path.startsWith(f+'/');};

export function templaterActsOn(settings:TemplaterSettings|undefined,path:string):boolean {
 if(!settings||typeof settings!=='object')return true;
 const mode=String(settings.trigger_on_file_creation_mode??(settings.trigger_on_file_creation===false?'off':'folder')).toLowerCase();
 if(settings.trigger_on_file_creation===false||mode==='off'||mode==='false'||mode==='disabled')return false;
 // Templater stores these as {folder} objects; accept plain strings too.
 if((settings.ignore_folders_on_creation??[]).some(f=>{const folder=typeof f==='string'?f:f?.folder;return typeof folder==='string'&&folder.trim()!==''&&under(path,folder);}))return false;
 // In Templater 2, "none" skips rule selection but still processes new notes.
 if(mode==='none'||settings.only_trigger_for_matching_files===false||(settings.data_version===2&&settings.only_trigger_for_matching_files!==true))return true;
 if(mode==='file'||mode==='regex')return (settings.file_templates??[]).some(t=>{if(typeof t?.regex!=='string'||!t.template)return false;try{return new RegExp(t.regex).test(path);}catch{return true;}});
 return (settings.folder_templates??[]).some(t=>Boolean(t?.template)&&typeof t?.folder==='string'&&under(path,t.folder));
}
export async function reserveCreationPaths(app:App,paths:readonly string[]):Promise<()=>Promise<void>> {
 const plugin=pluginById(app,'templater-obsidian');if(!plugin)return async()=>{};
 // Only the paths a creation template would actually act on need a lease; elsewhere (books, previews) nothing to coordinate.
 let settings=(plugin as {settings?:TemplaterSettings}).settings;
 // Version 2 registers the creation hook per device. A synced switch can be stale.
 if(settings?.data_version===2){
  let enabled=true;
  if(typeof app.loadLocalStorage==='function'){
   try{
    const local:unknown=app.loadLocalStorage('templater-local-settings');
    if(local===null||(typeof local==='object'&&'trigger_on_file_creation' in local&&local.trigger_on_file_creation===false))enabled=false;
   }catch{/* If the device setting can't be read, protect paths the rule can affect. */}
  }
  settings={...settings,trigger_on_file_creation:enabled};
 }
 const notes=[...new Set(paths.filter(p=>p.endsWith('.md')&&templaterActsOn(settings,p)))];if(!notes.length)return async()=>{};
 const t=(plugin as {templater?:Templater}).templater,hook=t?.constructor?.on_file_creation;
 if(!(t?.files_with_pending_templates instanceof Set)||typeof hook!=='function')throw Error('Library: Templater creation coordination unavailable');
 const delay=creationHookDelay(Function.prototype.toString.call(hook)),pending=t.files_with_pending_templates;
 if(notes.some(p=>pending.has(p)))throw Error('Library: a template is already working on this path');
 notes.forEach(p=>pending.add(p));let released=false;
 return async()=>{if(released)return;released=true;try{await new Promise<void>(resolve=>window.setTimeout(resolve,delay+50));}finally{notes.forEach(p=>pending.delete(p));}};
}
