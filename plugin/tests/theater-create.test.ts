import {describe,it,expect,vi} from 'vitest';
import type {App,TFile} from 'obsidian';
import {TFolder,createMockApp} from './obsidian-mock';
import {TheaterCreator,safeTheaterName,type TheaterSeed,type TheaterServiceFactory} from '../src/theater-create';
const root='Cinema/Features/Theaters/';
const seed:TheaterSeed={noteName:'Sample Cinema',officialName:'Sample Cinema Theater',addressLine:'12 Example Avenue, Exampleton',latitude:'21.101',longitude:'-38.102'};
const body=(value=seed)=>`---\nType: Movie Theater\nOfficial Name: ${JSON.stringify(value.officialName)}\nAddress: ${JSON.stringify(value.addressLine)}\ncoordinates: [${JSON.stringify(value.latitude)}, ${JSON.stringify(value.longitude)}]\n---\n\n## Movies Seen Here\n`;
function setup(custom?:(app:App,value:TheaterSeed)=>Promise<{file:TFile;created:boolean}>){
 const h=createMockApp(),trashFile=vi.fn();Object.assign(h.raw.fileManager,{trashFile});
 const create=vi.fn(async(app:App,value:TheaterSeed)=>custom?custom(app,value):{file:await app.vault.create(root+value.noteName+'.md',body(value)),created:true});
 const search=vi.fn(async()=>[seed]);const factory:TheaterServiceFactory=app=>({searchTheaters:search,createOrUpdateTheaterNote:(value,options)=>{expect(options).toEqual({openNote:false,movieFolder:'Cinema/Features'});return create(app,value);}});
 h.files.set('Cinema/Features',new TFolder('Cinema/Features'));
 Object.assign(h.raw.metadataCache,{getFileCache:(file:TFile)=>({frontmatter:{Type:h.texts.get(file.path)?.includes('Type: Movie Theater')?'Movie Theater':'Movie'}})});
 return {...h,create,search,factory,trashFile,creator:new TheaterCreator(h.app,factory,undefined,()=>'Cinema/Features')};
}
describe('ordinary theater creation transaction adapter',()=>{
 it('normalizes forbidden filename characters and rejects traversal before any writer',()=>{expect(safeTheaterName('A/B: Cinema?')).toBe('A B Cinema');expect(()=>safeTheaterName('../Elsewhere')).toThrow('traversal');expect(()=>safeTheaterName('..\\Elsewhere')).toThrow('traversal');expect(()=>safeTheaterName('...')).toThrow('valid');});
 it('search and inspection never write; exact location resolves fresh note bytes with stale metadata',async()=>{
  const h=setup(),file=h.addFile(root+'Sample Cinema.md',body());expect(await h.creator.search('Exampleton')).toEqual([seed]);const result=await h.creator.inspect(seed);expect(result.kind).toBe('existing');if(result.kind!=='existing')throw Error('Expected existing');expect(result.exact).toBe(true);expect(result.matches[0].file).toBe(file);expect(h.create).not.toHaveBeenCalled();expect(h.writes).toHaveLength(0);
  const receipt=await h.creator.use(result.matches[0]);expect(receipt.created).toBe(false);expect(receipt.link).toBe('[[Cinema/Features/Theaters/Sample Cinema|Sample Cinema]]');expect(h.create).not.toHaveBeenCalled();
 });
 it('rejects a rename while Use theater is waiting for its inspected note bytes',async()=>{
  const h=setup(),path=root+'Sample Cinema.md',file=h.addFile(path,body()),resolution=await h.creator.inspect(seed);
  if(resolution.kind!=='existing')throw Error('Expected existing');
  let started!:()=>void,release!:(text:string)=>void;
  const reading=new Promise<void>(resolve=>{started=resolve;});
  vi.spyOn(h.raw.vault,'read').mockImplementationOnce(()=>{started();return new Promise(resolve=>{release=resolve;});});
  const using=h.creator.use(resolution.matches[0]);await reading;
  h.files.delete(path);file.path=root+'Sample Cinema Renamed.md';h.files.set(file.path,file);
  release(body());await expect(using).rejects.toThrow('changed');expect(h.writes).toHaveLength(0);
 });
 it('requires explicit existing choice for ambiguous same-name locations, never a silent suffix or reuse',async()=>{
  const h=setup();h.addFile(root+'Sample Cinema.md',body({...seed,latitude:'20',longitude:'21'}));h.addFile(root+'Sample Cinema South.md',body({...seed,latitude:'22',longitude:'23'}));const result=await h.creator.inspect(seed);expect(result.kind).toBe('existing');if(result.kind!=='existing')throw Error('Expected ambiguity');expect(result.exact).toBe(false);expect(result.matches).toHaveLength(2);await expect(h.creator.create(seed)).rejects.toThrow('explicitly');expect(h.create).not.toHaveBeenCalled();
 });
 it('creates only its absent canonical target and returns its verified link without an Undo action',async()=>{
  const h=setup(),receipt=await h.creator.create(seed);
  expect(h.create).toHaveBeenCalledTimes(1);
  expect(receipt).toEqual({file:receipt.file,created:true,link:'[[Cinema/Features/Theaters/Sample Cinema|Sample Cinema]]'});
  expect(h.texts.get(receipt.file.path)).toBe(body());
  expect(h.trashFile).not.toHaveBeenCalled();
 });
 it('has a per-create busy guard and serializes concurrent adapters on the same absent path',async()=>{
  let release!:()=>void;const gate=new Promise<void>(done=>{release=done;});const h=setup(async(app,value)=>{await gate;return {file:await app.vault.create(root+value.noteName+'.md',body(value)),created:true};});
  const first=h.creator.create(seed);await expect(h.creator.create(seed)).rejects.toThrow('already running');const other=new TheaterCreator(h.app,h.factory,undefined,()=>'Cinema/Features'),second=other.create(seed);release();await first;await expect(second).rejects.toThrow('explicitly');expect(h.create).toHaveBeenCalledTimes(1);
 });
 it('retains concurrent edits rather than selecting the modified note',async()=>{
  const h=setup(async(app,value)=>{const file=await app.vault.create(root+value.noteName+'.md',body(value));await h.app.vault.modify(file,body(value)+'Human edit\n');return {file,created:true};});await expect(h.creator.create(seed)).rejects.toThrow('Couldn’t confirm the theater note. Check the Theaters folder before creating another.');expect(h.texts.get(root+'Sample Cinema.md')).toContain('Human edit');
 });
 it('an invalid direct create name does not latch busy and a subsequent valid create remains retryable',async()=>{
  const h=setup();await expect(h.creator.create({...seed,noteName:'../Bad'})).rejects.toThrow('traversal');expect((await h.creator.create(seed)).created).toBe(true);expect(h.create).toHaveBeenCalledTimes(1);
 });
 it('rejects occupied targets and writer failure without overwriting or losing the retryable candidate',async()=>{
  const h=setup();h.files.set(root+'Sample Cinema.md',{} as never);await expect(h.creator.create(seed)).rejects.toThrow('Another note already uses this path.');expect(h.create).not.toHaveBeenCalled();h.files.delete(root+'Sample Cinema.md');h.create.mockRejectedValueOnce(new Error('Disk full'));await expect(h.creator.create(seed)).rejects.toThrow('Couldn’t add the theater.');expect(h.files.has(root+'Sample Cinema.md')).toBe(false);const receipt=await h.creator.create(seed);expect(receipt.created).toBe(true);
 });
 it('preserves an external path collision that appears after preflight instead of overwriting it',async()=>{
  const h=setup(async(app,value)=>{h.addFile(root+value.noteName+'.md','External note');return {file:await app.vault.create(root+value.noteName+'.md',body(value)),created:true};});await expect(h.creator.create(seed)).rejects.toThrow('no longer absent');expect(h.texts.get(root+'Sample Cinema.md')).toBe('External note');expect(h.writes).toHaveLength(0);
 });
 it('does not permit the reused service to write during search, overwrite, or navigate',async()=>{
  const h=setup();const unsafe=new TheaterCreator(h.app,app=>({searchTheaters:async()=>{await app.vault.create('Elsewhere.md','x');return [];},createOrUpdateTheaterNote:async()=>{throw Error('unused');}}),undefined,()=>'Cinema/Features');await expect(unsafe.search('Exampleton')).rejects.toThrow('target');expect(h.files.has('Elsewhere.md')).toBe(false);
 });
 it('rejects stale Use preimages and invalid search locations before any creator call',async()=>{
  const h=setup(),file=h.addFile(root+'Sample Cinema.md',body()),resolution=await h.creator.inspect(seed);if(resolution.kind!=='existing')throw Error('Expected existing');h.texts.set(file.path,body()+'Edited');await expect(h.creator.use(resolution.matches[0])).rejects.toThrow('changed');await expect(h.creator.create({...seed,latitude:''})).rejects.toThrow('valid location');expect(h.create).not.toHaveBeenCalled();
 });
});

it('refuses an unset, replaced or changed collection even after a successful preview',async()=>{
 const h=setup();
 await expect(new TheaterCreator(h.app,h.factory).create(seed)).rejects.toThrow('reconnect');
 let selected='Cinema/Features';
 const creator=new TheaterCreator(h.app,h.factory,undefined,()=>selected);
 expect(await creator.inspect(seed)).toMatchObject({path:root+'Sample Cinema.md'});
 selected='Elsewhere';
 await expect(creator.create(seed)).rejects.toThrow('reconnect');
 selected='Cinema/Features';
 h.files.set(selected,new TFolder(selected));
 await expect(creator.create(seed)).rejects.toThrow('reconnect');
 expect(h.writes).toEqual([]);
});
it('uses a typed legacy venue without reading unrelated neighbors or writing either file',async()=>{
 const h=setup(),legacy='Areas/Places/Movie Theaters/';
 const file=h.addFile(legacy+'Sample Cinema.md',body());
 h.addFile(legacy+'Plans.md','Private notes');
 const read=vi.spyOn(h.raw.vault,'read');
 const resolution=await h.creator.inspect(seed);
 expect(read.mock.calls).toEqual([[file]]);
 if(resolution.kind!=='existing')throw Error('Expected existing venue');
 expect((await h.creator.use(resolution.matches[0])).link).toBe('[[Areas/Places/Movie Theaters/Sample Cinema|Sample Cinema]]');
 expect(h.writes).toEqual([]);
});

it.each(['rejected acknowledgement','read failed','wrong type','wrong location','replaced file'])('retains the note without a receipt after %s',async failure=>{
 const path=root+'Sample Cinema.md';
 const h=setup(async(app,value)=>{
  const payload=failure==='wrong type'?body().replace('Movie Theater','Movie'):failure==='wrong location'?body({...value,latitude:'10'}):body();
  const file=await app.vault.create(path,payload);
  if(failure==='replaced file')h.addFile(path,'Replacement note');
  return {file,created:true};
 });
 if(failure==='rejected acknowledgement'){
  const write=h.raw.vault.create;
  vi.spyOn(h.raw.vault,'create').mockImplementationOnce(async(p,content)=>{await write(p,content);throw Error('Another note already uses this path. Private details');});
 }
 if(failure==='read failed')vi.spyOn(h.raw.vault.adapter,'read').mockRejectedValueOnce(Error('That theater changed. Private details'));
 await expect(h.creator.create(seed)).rejects.toThrow('Couldn’t confirm the theater note. Check the Theaters folder before creating another.');
 expect(h.writes).toHaveLength(1);
 expect(h.texts.get(path)).toBe(failure==='replaced file'?'Replacement note':h.writes[0].content);
 expect(h.trashFile).not.toHaveBeenCalled();
});
