/** Narrow transaction adapter around the existing ordinary theater-note creator. No template/schema changes. */
import {TFolder,type App,type TFile} from 'obsidian';
import {splitTvNote} from './tv-writer';
import {isTheaterFile,safeTheaterPath,theaterMarker,rememberVerifiedTheater} from './theater-model';
import {withTheaterNoteLocks} from './theater-transaction';
export interface TheaterSeed {noteName:string;officialName?:string;addressLine?:string;city?:string;region?:string;country?:string;latitude?:string;longitude?:string;website?:string;displayLabel?:string;[key:string]:unknown}
export interface TheaterServices {
 searchTheaters(query:string):Promise<TheaterSeed[]>;
 createOrUpdateTheaterNote(seed:TheaterSeed,options:{openNote:false;movieFolder:string}):Promise<{file:TFile;created:boolean}>;
}
export type TheaterServiceFactory=(app:App)=>TheaterServices;
export interface ExistingTheater {file:TFile;path:string;before:string;address:string}
export type TheaterResolution={kind:'create';path:string;seed:TheaterSeed}|{kind:'existing';matches:ExistingTheater[];exact:boolean};
export interface TheaterReceipt {file:TFile;created:boolean;link:string}
// Only this module constructs messages for the picker. Provider and filesystem errors
// must not be accepted as Library guidance just because their text looks familiar.
class TheaterIssue extends Error {
 constructor(readonly userText:string,readonly outcome:'refused'|'uncertain'|'created'='refused'){super(userText);}
}
export function theaterIssue(error:unknown){
 return error instanceof TheaterIssue?error:new TheaterIssue('Couldn’t add the theater.');
}
const uncertain=()=>new TheaterIssue('Couldn’t confirm the theater note. Check the Theaters folder before creating another.','uncertain');
const created=()=>new TheaterIssue('The theater note was created. Choose it from the list to use it.','created');
const text=(value:unknown)=>typeof value==='string'?value.trim():'';
const normalized=(value:unknown)=>text(value).normalize('NFKC').replace(/\s+/gu,' ').toLocaleLowerCase();
export function safeTheaterName(raw:string):string {
 if(raw.split(/[\\/]/u).some(part=>part==='.'||part==='..'))throw new TheaterIssue('Choose a theater name without path traversal.');
 const name=raw.normalize('NFKC').replace(/[\\/:*?"<>|[\]#^]/gu,' ').replace(/\s+/gu,' ').replace(/^\.+|[. ]+$/gu,'').trim();
 if(!name||/\.md$/iu.test(name)||!safeTheaterPath(name+'.md'))throw new TheaterIssue('Choose a valid theater name.');return name;
}
const readPort=(target:object,key:PropertyKey):unknown=>{const value:unknown=Reflect.get(target,key);return typeof value==='function'?(...args:unknown[]):unknown=>Reflect.apply(value,target,args) as unknown:value;};
const seedLocation=(seed:TheaterSeed)=>[Number(seed.latitude),Number(seed.longitude)];
function sameLocation(seed:TheaterSeed,fm:Record<string,unknown>):boolean {
 const coords=Array.isArray(fm.coordinates)?fm.coordinates:typeof fm.location==='string'?fm.location.split(','):[];
 const [lat,lon]=seedLocation(seed),a=Number(coords[0]),b=Number(coords[1]);
 if(text(seed.latitude)&&text(seed.longitude)&&coords.length===2&&[lat,lon,a,b].every(Number.isFinite))return Math.abs(lat-a)<0.00001&&Math.abs(lon-b)<0.00001;
 return Boolean(normalized(seed.addressLine)&&normalized(seed.addressLine)===normalized(fm.Address));
}
export function canonicalTheaterLink(file:TFile):string {if(!safeTheaterPath(file.path))throw new Error('The theater note is unavailable.');return `[[${file.path.replace(/\.md$/u,'')}|${file.basename}]]`;}
export class TheaterCreator {
 private busy=false;
 private services:TheaterServices;
 private expectedCreate:string|null=null;
 private createAttempted=false;
 private captured?:{path:string;content:string;file:TFile};
 private readonly movieFolder:string|undefined;
 private readonly parent:TFolder|undefined;
 constructor(private app:App,factory:TheaterServiceFactory,private active=()=>true,private readFolder:()=>string|undefined=()=>undefined){
  this.movieFolder=readFolder();
  const parent=this.movieFolder&&app.vault.getAbstractFileByPath(this.movieFolder);
  this.parent=parent instanceof TFolder?parent:undefined;
  // Inject a scoped port into the ordinary legacy service. Capture its exact write payload before I/O;
  // a postimage read alone must never adopt a concurrent human edit as the verified creation result.
  const vault=new Proxy(app.vault,{get:(target,key)=>{
   if(key==='create')return async(path:string,content:string)=>{
    this.assertActive();
    if(path!==this.expectedCreate||this.createAttempted||app.vault.getAbstractFileByPath(path))throw new TheaterIssue('The theater target is no longer absent. Search again.');
    this.createAttempted=true;
    const file=await app.vault.create(path,content);this.captured={path,content,file};return file;
   };
   if(key==='createFolder')return async(path:string)=>{
    this.assertActive();
    if(!this.expectedCreate||path!==this.destination())throw new Error('The theater service requested an unexpected folder.');
    return app.vault.createFolder(path);
   };
   if(['modify','process','append','delete','trash','rename','copy'].includes(String(key)))return ()=>{throw new Error('The theater service may only create its absent target.');};
   return readPort(target,key);
  }});
  const workspace=new Proxy(app.workspace,{get:(target,key)=>{if(key==='getLeaf')return ()=>{throw new Error('The theater flow cannot navigate away from the watch.');};return readPort(target,key);}});
  this.services=factory(new Proxy(app,{get:(target,key)=>key==='vault'?vault:key==='workspace'?workspace:readPort(target,key)}));
 }
 private destination():string {
  if(!this.movieFolder||!this.parent||this.readFolder()!==this.movieFolder||this.parent.path!==this.movieFolder
    ||this.app.vault.getAbstractFileByPath(this.movieFolder)!==this.parent||!safeTheaterPath(this.movieFolder+'/Theaters/venue.md'))
    throw new TheaterIssue('Choose or reconnect your Movies folder, then run Add again.');
  return this.movieFolder+'/Theaters';
 }
 private assertActive():void {this.destination();if(!this.active())throw new Error('This watch sheet is no longer active.');}
 private capturedCreate(){return this.captured;}
 search(query:string):Promise<TheaterSeed[]>{return this.services.searchTheaters(query);}
 async inspect(input:TheaterSeed):Promise<TheaterResolution>{
  const coords=seedLocation(input);if(!text(input.latitude)||!text(input.longitude)||!coords.every(Number.isFinite)||Math.abs(coords[0])>90||Math.abs(coords[1])>180)throw new TheaterIssue('This search result has no valid location. Search again.');
  const seed={...input,noteName:safeTheaterName(input.noteName)},path=this.destination()+'/'+seed.noteName+'.md',names=new Set([normalized(seed.noteName),normalized(seed.officialName)].filter(Boolean));
  const matches:ExistingTheater[]=[],exact:ExistingTheater[]=[];
  for(const file of this.app.vault.getMarkdownFiles().filter(file=>isTheaterFile(this.app,file))){
   const inspectedPath=file.path;
   const before=await this.app.vault.read(file),fm=splitTvNote(before).fm;
   if(!theaterMarker(fm))continue;
   if(inspectedPath!==path&&!names.has(normalized(file.basename))&&!names.has(normalized(fm['Official Name'])))continue;
   const existing={file,path:inspectedPath,before,address:text(fm.Address)};matches.push(existing);if(sameLocation(seed,fm))exact.push(existing);
  }
  if(exact.length===1)return {kind:'existing',matches:exact,exact:true};
  if(matches.length)return {kind:'existing',matches,exact:false};
  const folder=this.app.vault.getAbstractFileByPath(this.destination());
  if(folder&&!(folder instanceof TFolder))throw new TheaterIssue('Another note already uses this path. '+this.destination());
  if(this.app.vault.getAbstractFileByPath(path))throw new TheaterIssue('Another note already uses this path. '+path);
  return {kind:'create',path,seed};
 }
 async use(existing:ExistingTheater):Promise<TheaterReceipt>{
  if(this.busy)throw new Error('The theater action is already running.');this.busy=true;
  const {file,path,before}=existing;
  const current=()=>file.path===path&&this.app.vault.getFileByPath(path)===file;
  try{return await withTheaterNoteLocks(this.app,[path],async()=>{
   this.assertActive();
   if(!theaterMarker(splitTvNote(before).fm)||!current()||await this.app.vault.read(file)!==before||!current())throw new TheaterIssue('That theater changed. Search again before using it.');
   this.assertActive();
   return {file,created:false,link:canonicalTheaterLink(file)};
  });}finally{this.busy=false;}
 }
 async create(input:TheaterSeed):Promise<TheaterReceipt>{
  if(this.busy)throw new Error('The theater action is already running.');
  const path=this.destination()+'/'+safeTheaterName(input.noteName)+'.md';this.busy=true;
  try{return await withTheaterNoteLocks(this.app,[path],async()=>{
   this.assertActive();
   const resolution=await this.inspect(input);
   this.assertActive();
   // Creation never silently changes to a different existing identity or makes a suffixed path.
   if(resolution.kind!=='create')throw new TheaterIssue('A theater now matches this name. Choose it explicitly before using it.');
   if(this.app.vault.getAbstractFileByPath(path))throw new TheaterIssue('That theater path was created elsewhere. Search again.');
   this.expectedCreate=path;this.captured=undefined;this.createAttempted=false;
   let result:{file:TFile;created:boolean}|undefined;
   try{
    result=await this.services.createOrUpdateTheaterNote(resolution.seed,{openNote:false,movieFolder:this.movieFolder!});
   }catch(error){
    // The service may have failed after the vault acknowledged our create.
    if(!this.createAttempted)throw theaterIssue(error);
   }finally{this.expectedCreate=null;}
   if(!this.createAttempted&&result?.created===false)throw new TheaterIssue('A theater was created elsewhere. Choose it explicitly before using it.');
   const captured=this.capturedCreate();
   if(!captured||captured.path!==path)throw uncertain();
   const {file}=captured;
   const current=()=>file.path===path&&this.app.vault.getFileByPath(path)===file;
   try{
    if(!current())throw uncertain();
    const after=await this.app.vault.adapter.read(path);
    if(!current()||!after||captured.content!==after)throw uncertain();
    const fm=splitTvNote(after).fm;
    if(!theaterMarker(fm)||!sameLocation(resolution.seed,fm))throw uncertain();
    rememberVerifiedTheater(file);
   }catch{throw uncertain();}
   try{
    if(result?.created&&result.file===file)return {file,created:true,link:canonicalTheaterLink(file)};
   }catch{ /* The note was verified, but the handoff did not complete. */ }
   let available=false;
   try{available=current()&&isTheaterFile(this.app,file);}catch{throw uncertain();}
   if(available)throw created();
   throw uncertain();
  });}finally{this.busy=false;}
 }
}
