import {permitsTvInference} from './tv-schema';
import {clean, names} from './dashboard-media-core';
import {TFile, type App} from 'obsidian';
import {createTvModel} from './tv-model';
import {isScopedTvPath} from './tv-import-scope';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';
import {createImages} from './images';
import {createProps} from './props';
import type {ModuleLoader} from './module-loader';
import {parseDossier,dossierMarkdown,dossierRange,sourceMarkdown} from './dossier';
const PREVIEW_ROOT='Projects/Library System/Media Pages';
export function createPageCore(app: App,_modules: ModuleLoader,_isLibrary:()=>boolean,libraryRoot?:()=>string|null|undefined) {
 const props=createProps(app),fmOf=props.frontmatter;
 const linkPath=(value:unknown,from=''):TFile|null=>{
  const target=clean(Array.isArray(value)?value[0]:value).replace(/^!?\[\[/u,'').replace(/\]\]$/u,'').split('|')[0].split('#')[0].trim();
  if(!target)return null;
  const file=app.vault.getAbstractFileByPath(target)??app.vault.getAbstractFileByPath(target+'.md')??app.metadataCache.getFirstLinkpathDest(target,from);
  return file instanceof TFile?file:null;
 };
 const isPreview=(file:TFile)=>Boolean(file.path.startsWith(PREVIEW_ROOT+'/')&&props.get(file,'jack_preview_of'));
 const sourceOf=(file:TFile)=>{
  if(!file.path.startsWith(PREVIEW_ROOT+'/'))return file;
  const marker=props.get(file,'jack_preview_of');
  return marker?linkPath(marker,file.path)??file:file;
 };
 const kindOf=(file:TFile):string=>{
  // Classification needs only these fields; full snapshots remain available to readers.
  const fm=Object.fromEntries(['tags','Code','Show','Season','Series','Type'].map(key=>[key,props.get(file,key)])),tags=[fm.tags??[]].flat().map(String),sourcePath=sourceOf(file).path;

  const declared=clean(fm.Type).toLowerCase();
  if(['book','podcast-show','youtube-channel','podcast-episode','youtube-video'].includes(declared))return declared;
  // Untyped legacy TV markers have meaning only inside the active TV collection or an isolated preview.
  const selected=libraryRoot?.(),root=selected===undefined?LEGACY_MEDIA_FOLDERS.tv:selected;
  if(permitsTvInference(fm)&&(declared||isPreview(file)||root&&isScopedTvPath(root,file.path,app.vault.configDir))){
   if(/ - S\d{2}E\d{2}/u.test(file.basename)||/^S\d+E\d+$/iu.test(clean(fm.Code)))return 'tv-episode';
   if(tags.includes('TV/Season')||/\(Season \d+\)( \(Folio\))?$/u.test(file.basename)||(fm.Show&&fm.Season!==undefined))return 'tv-season';
   if(fm.Series===true||String(fm.Series).toLowerCase()==='true'||tags.includes('TV/Series'))return 'tv-show';
  }
  const type=declared;
  if(type==='playlist'||type==='folio playlist')return 'playlist';
  if(['movie','book','game'].includes(type))return type;
  if((type==='article'||sourcePath.startsWith('Library/Articles/'))&&sourcePath!=='Library/Articles/Articles.md')return 'article';
  // The Podcast hub is the folder's index, not a podcast (it would draw a "Not listened yet" header above its Shows).
  if(sourcePath.startsWith('Library/Podcast/')&&sourcePath!=='Library/Podcast/Podcast.md')return 'podcast';
  return type==='tv'?'tv-show':'';
 };
 const tv=createTvModel(app,{frontmatter:fmOf,libraryRoot}),images=createImages(app);
 return {...tv,clean,fmOf,names,linkPath,isPreview,sourceOf,kindOf,parseDossier,dossierMarkdown,dossierRange,sourceMarkdown,resource:(raw:unknown,from='')=>images.display(raw,'cover',from)};
}
