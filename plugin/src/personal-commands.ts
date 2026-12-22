import {Notice,type App,type Plugin,type TFile} from 'obsidian';
import {canLogFirstBookFinish} from './book-signals-core';
import {editorMedia} from './editor-media';
import type {EditorSurfaces} from './editor-surfaces';
import type {FolderCommand} from './folder-command';
import type {HeaderActions} from './page-header';
export const PERSONAL_COMMANDS=[{id:'log-watch',name:'Log viewing…',medium:'movie'},{id:'update-progress',name:'Update progress…',medium:'book'},{id:'log-session',name:'Log session…',medium:'game'},{id:'log-finished',name:'Log or edit finish…',medium:'book'}] as const;
/** Native palette entry points reuse the header/file-menu flows. */
export function registerPersonalCommands(plugin:Plugin,app:App,ready:()=>Promise<boolean>,surfaces:Pick<EditorSurfaces,'log'|'openLog'>,live:()=>boolean,production:(file:TFile)=>HeaderActions|null=()=>null,folder?:(file:TFile)=>FolderCommand|null|undefined):void {
 plugin.addCommand({id:'log-anything',name:'Log…',icon:'check-circle',checkCallback:checking=>{if(!live()||!surfaces.openLog)return false;if(!checking)surfaces.openLog();return true;}});

 const run=(file:TFile,id:string):Promise<unknown>=>{const actions=production(file);if(!actions)return Promise.resolve();return id==='log-watch'?actions.log(file):id==='log-session'?actions.game(file,'session'):actions.noteControls(file,id==='log-finished'?'finish':'progress');};
 const eligible=(file:TFile|null,medium:string,id:string)=>{
  if(!file||!live())return false;
  if(!production(file))return false;
  const media=editorMedia(app,file);
  if(media?.medium!==medium||Object.hasOwn(media.fm,'jack_preview_of'))return false;
  if(id==='log-finished')return media.status==='Completed'||app.workspace.getActiveFile()===file&&canLogFirstBookFinish(media.status,media.fm);
  return (medium!=='game'||media.status==='In Progress')&&(medium!=='book'||media.status!=='Completed');
 };
 for(const command of PERSONAL_COMMANDS)plugin.addCommand({id:command.id,name:command.name,checkCallback:checking=>{
  const file=app.workspace.getActiveFile();
  if(!file||!live())return false;
  const route=command.id==='log-finished'?undefined:folder?.(file);
  if(route===undefined?!eligible(file,command.medium,command.id):route?.id!==command.id)return false;
  if(!checking){
   const path=file.path;
   void ready().then(async ok=>{
    if(!ok||!live()||app.workspace.getActiveFile()!==file||file.path!==path||app.vault.getFileByPath(path)!==file)return;
    if(route)await route.run();
    else if(eligible(file,command.medium,command.id))await run(file,command.id);
   }).catch(()=>{if(live())new Notice('Couldn’t open that · reopen the note and try again');});
  }
  return true;
 }});
}
