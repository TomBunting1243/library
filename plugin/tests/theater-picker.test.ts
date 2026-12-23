import {discardDraft} from './discard-draft';
import {beforeEach,describe,it,expect,vi} from 'vitest';
import {TFolder,createMockApp,installObsidianDom,Notice} from './obsidian-mock';
import type {App,TFile} from 'obsidian';
vi.mock('obsidian',async original=>{
 const base=await original<object>();
 class Button {buttonEl:HTMLButtonElement;constructor(parent:HTMLElement){this.buttonEl=parent.createEl('button');}setButtonText(value:string){this.buttonEl.textContent=value;return this;}setDisabled(value:boolean){this.buttonEl.disabled=value;return this;}setCta(){this.buttonEl.classList.add('mod-cta');return this;}onClick(fn:()=>void){this.buttonEl.onclick=fn;return this;}}
 class Modal {containerEl=document.createElement('div');modalEl=this.containerEl.createDiv({cls:'modal'});contentEl=this.modalEl.createDiv({cls:'modal-content'});titleEl=this.modalEl.createEl('h2');scope={register:vi.fn()};constructor(public app:unknown){this.modalEl.createEl('button',{cls:'modal-close-button',text:'Close'}).onclick=()=>this.close();}setTitle(title:string){this.titleEl.textContent=title;}open(){document.body.append(this.containerEl);this.onOpen();}close(){this.onClose();this.containerEl.remove();}onOpen(){}onClose(){}}
 class Setting {settingEl:HTMLElement;controlEl:HTMLElement;constructor(parent:HTMLElement){this.settingEl=parent.createDiv({cls:'setting-item'});this.controlEl=this.settingEl.createDiv();}setName(value:string){this.settingEl.createDiv({cls:'setting-item-name',text:value});return this;}setDesc(value:string){this.settingEl.createDiv({cls:'setting-item-description',text:value});return this;}addButton(fn:(button:Button)=>unknown){fn(new Button(this.controlEl));return this;}addSearch(fn:(search:unknown)=>unknown){const inputEl=this.controlEl.createEl('input',{attr:{type:'search'}});const component={inputEl,setPlaceholder:(value:string)=>{inputEl.placeholder=value;return component;},onChange:(changed:(value:string)=>void)=>{inputEl.oninput=()=>changed(inputEl.value);return component;}};fn(component);return this;}}
 return {...base,Modal,ButtonComponent:Button,Setting};
});
vi.mock('../src/undo-toast',()=>({undoToast:vi.fn()}));
import {undoToast} from '../src/undo-toast';
import {openTheaterPicker as openPicker} from '../src/theater-picker';
import {MobileModal} from '../src/mobile-sheet';
import {openMovieLogSheet,type FinishSheet} from '../src/movie-log-sheet';
import type {TheaterSeed,TheaterServiceFactory,TheaterReceipt} from '../src/theater-create';
import type {MovieLogDraft} from '../src/production-bridge-movie';
const openTheaterPicker=(app:App,factory:TheaterServiceFactory,signal?:AbortSignal)=>openPicker(app,factory,signal,undefined,()=>'Cinema/Features');
const root='Cinema/Features/Theaters/';
const seed:TheaterSeed={noteName:'Sample Cinema',officialName:'Sample Cinema Theater',addressLine:'12 Example Avenue',latitude:'21.101',longitude:'-38.102'};
const body=`---\nType: Movie Theater\nOfficial Name: Sample Cinema Theater\nAddress: 12 Example Avenue\ncoordinates: ["21.101", "-38.102"]\n---\n`;
const settle=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};
const button=(text:string)=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(node=>node.textContent===text)!;
const row=()=>document.querySelector<HTMLButtonElement>('.library-theater-row')!;
const change=(node:HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement,value:string)=>{node.value=value;node.dispatchEvent(new Event(node.tagName==='SELECT'?'change':'input',{bubbles:true}));};
beforeEach(()=>{vi.clearAllMocks();Notice.shown.length=0;installObsidianDom();document.body.empty();});
function services(){const h=createMockApp(),create=vi.fn(async(app:App,value:TheaterSeed)=>({file:await app.vault.create(root+value.noteName+'.md',body),created:true})),search=vi.fn(async()=>[seed]);const factory:TheaterServiceFactory=app=>({searchTheaters:search,createOrUpdateTheaterNote:value=>create(app,value)});h.files.set('Cinema/Features',new TFolder('Cinema/Features'));
 Object.assign(h.raw.metadataCache,{getFileCache:(file:TFile)=>({frontmatter:{Type:h.texts.get(file.path)?.includes('Type: Movie Theater')?'Movie Theater':'Movie'}})});
 return {...h,create,search,factory};}
describe('native Add theater child actual control handlers with injected fixture services',()=>{
 it('searches and selects without writes, then explicitly creates once and returns the exact canonical note',async()=>{
  const h=services(),result=openTheaterPicker(h.app,h.factory);const input=document.querySelector<HTMLInputElement>('input[type=search]')!;expect(document.body.textContent).toContain('OpenStreetMap’s Nominatim service. Overpass');change(input,'Exampleton');expect(h.search).not.toHaveBeenCalled();button('Search').click();await settle();expect(h.create).not.toHaveBeenCalled();expect(document.body.textContent).toContain('12 Example Avenue');row().click();await settle();expect(h.create).not.toHaveBeenCalled();expect(document.body.textContent).toContain('New note · '+root+'Sample Cinema.md');expect(document.body.textContent).toContain('The theater note is saved separately from this viewing.');button('Create theater').click();button('Create theater')?.click();const receipt=await result;expect(receipt?.link).toBe('[[Cinema/Features/Theaters/Sample Cinema|Sample Cinema]]');expect(h.create).toHaveBeenCalledTimes(1);expect(h.writes).toHaveLength(1);
 });
 it('Cancel before explicit Create writes nothing and search failure retains query for retry',async()=>{
  const h=services();h.search.mockRejectedValueOnce(new Error('Offline'));const result=openTheaterPicker(h.app,h.factory);const input=document.querySelector<HTMLInputElement>('input[type=search]')!;change(input,'Exampleton');button('Search').click();await settle();expect(document.body.textContent).toContain('Offline');expect(input.value).toBe('Exampleton');button('Search').click();await settle();row().click();await settle();button('Cancel').click();expect(await result).toBeNull();expect(h.create).not.toHaveBeenCalled();expect(h.writes).toHaveLength(0);
 });
 it('says a network failure in plain words, and marks the chosen row',async()=>{
  const h=services();h.search.mockRejectedValueOnce(new Error('net::ERR_FAILED'));const result=openTheaterPicker(h.app,h.factory);const input=document.querySelector<HTMLInputElement>('input[type=search]')!;expect(input.enterKeyHint).toBe('search');change(input,'Exampleton');button('Search').click();await settle();expect(document.body.textContent).not.toContain('net::');expect(document.querySelector('.library-theater-create-status')?.textContent).toContain('Check your connection');button('Search').click();await settle();row().click();await settle();expect(row().classList.contains('is-on')).toBe(true);expect(row().getAttribute('aria-pressed')).toBe('true');button('Cancel').click();expect(await result).toBeNull();
 });
 it('keeps A selected when B is clicked during a second search that fails, then creates A',async()=>{
  const h=services(),second:TheaterSeed={...seed,noteName:'Second Cinema',officialName:'Second Cinema Theater',latitude:'22.201',longitude:'-39.202'};let rejectSearch!:(error:Error)=>void;
  h.search.mockResolvedValueOnce([seed,second]).mockImplementationOnce(()=>new Promise<TheaterSeed[]>((_resolve,reject)=>{rejectSearch=reject;}));
  const result=openTheaterPicker(h.app,h.factory),input=document.querySelector<HTMLInputElement>('input[type=search]')!;change(input,'Exampleton');button('Search').click();await settle();
  const choices=[...document.querySelectorAll<HTMLButtonElement>('.library-theater-row')];choices[0].click();await settle();expect(button('Create theater').disabled).toBe(false);
  change(input,'Another search');button('Search').click();await settle();expect(button('Create theater').disabled).toBe(true);choices[1].click();
  expect(choices.map(choice=>choice.classList.contains('is-on'))).toEqual([true,false]);expect(choices.map(choice=>choice.getAttribute('aria-pressed'))).toEqual(['true','false']);expect(h.create).not.toHaveBeenCalled();
  rejectSearch(new Error('net::ERR_FAILED'));await settle();expect(document.body.textContent).toContain('Check your connection');expect(button('Create theater').disabled).toBe(false);expect(choices.map(choice=>choice.classList.contains('is-on'))).toEqual([true,false]);
  button('Create theater').click();expect((await result)?.file.path).toBe(root+seed.noteName+'.md');expect(h.create).toHaveBeenCalledTimes(1);expect(h.create.mock.calls[0][1]).toEqual(seed);expect(h.files.has(root+second.noteName+'.md')).toBe(false);
 });
 it('offers explicit Use for the existing exact identity without invoking the creator',async()=>{
  const h=services();h.addFile(root+'Sample Cinema.md',body);const result=openTheaterPicker(h.app,h.factory);change(document.querySelector<HTMLInputElement>('input')!,'Exampleton');button('Search').click();await settle();row().click();await settle();expect(button('Use theater').disabled).toBe(false);button('Use theater').click();expect((await result)?.created).toBe(false);expect(h.create).not.toHaveBeenCalled();
 });
 it('requires explicit note selection when same-name locations are ambiguous',async()=>{
  const h=services();h.addFile(root+'Sample Cinema.md',body.replace('21.101','10'));h.addFile(root+'Sample Cinema South.md',body.replace('21.101','11'));const result=openTheaterPicker(h.app,h.factory);change(document.querySelector<HTMLInputElement>('input')!,'Exampleton');button('Search').click();await settle();row().click();await settle();expect(button('Use theater').disabled).toBe(true);const choices=[...document.querySelectorAll<HTMLButtonElement>('.library-theater-row')];expect(choices).toHaveLength(2);choices[1].click();expect(button('Use theater').disabled).toBe(false);button('Use theater').click();expect((await result)?.file.path).toBe(root+'Sample Cinema South.md');expect(h.create).not.toHaveBeenCalled();
 });
 it('retains selection/query after create failure and allows the same explicit action to retry',async()=>{
  const h=services();h.create.mockRejectedValueOnce(new Error('Disk full'));const result=openTheaterPicker(h.app,h.factory);const input=document.querySelector<HTMLInputElement>('input')!;change(input,'Exampleton');button('Search').click();await settle();row().click();await settle();button('Create theater').click();await settle();expect(document.querySelector('.library-theater-create-status')?.textContent).toBe('Couldn’t add the theater.\nNew note · '+root+'Sample Cinema.md\nThe theater note is saved separately from this viewing.');expect(input.value).toBe('Exampleton');expect(button('Create theater').disabled).toBe(false);button('Create theater').click();expect((await result)?.created).toBe(true);expect(h.create).toHaveBeenCalledTimes(2);
 });
 it('refuses the scoped create when its owner closes while the service is waiting',async()=>{
  const h=services(),abort=new AbortController();let release!:()=>void;
  h.create.mockImplementationOnce(async(app,value)=>{await new Promise<void>(resolve=>{release=resolve;});return {file:await app.vault.create(root+value.noteName+'.md',body),created:true};});
  const result=openTheaterPicker(h.app,h.factory,abort.signal);const input=document.querySelector<HTMLInputElement>('input[type=search]')!;
  change(input,'Exampleton');button('Search').click();await settle();row().click();await settle();button('Create theater').click();await settle();
  expect(h.create).toHaveBeenCalledOnce();abort.abort();expect(await result).toBeNull();release();await settle();expect(h.writes).toHaveLength(0);
 });
 it('Cancel rejects in-flight creation before the mobile close animation reaches onClose',async()=>{
  const h=services();let release!:()=>void,finish!:()=>void;
  h.create.mockImplementationOnce(async(app,value)=>{await new Promise<void>(resolve=>{release=resolve;});return {file:await app.vault.create(root+value.noteName+'.md',body),created:true};});
  const close=MobileModal.prototype.close,delayClose=vi.spyOn(MobileModal.prototype,'close').mockImplementationOnce(function(this:MobileModal){finish=()=>close.call(this);});
  try {
   const result=openTheaterPicker(h.app,h.factory);const input=document.querySelector<HTMLInputElement>('input[type=search]')!;
   change(input,'Exampleton');button('Search').click();await settle();row().click();await settle();button('Create theater').click();await settle();
   expect(h.create).toHaveBeenCalledOnce();button('Cancel').click();expect(document.querySelector('.modal')).not.toBeNull();
   release();await settle();expect(h.writes).toHaveLength(0);finish();expect(await result).toBeNull();
  } finally {delayClose.mockRestore();}
 });
 it('aborted pending creation UI never opens a late sheet or writes',async()=>{const h=services(),abort=new AbortController();abort.abort();expect(await openTheaterPicker(h.app,h.factory,abort.signal)).toBeNull();expect(document.querySelector('.modal')).toBeNull();expect(h.create).not.toHaveBeenCalled();});
});
/** Native-control contract fixture for the existing legacy finish builder; invokes its real supplied row handlers. */
const finish:FinishSheet={finishModal(owner,_api,spec){
 const openTheaterPicker=(app:App,factory:TheaterServiceFactory,signal?:AbortSignal)=>openPicker(app,factory,signal,undefined,()=>'Cinema/Features');
const root=owner.contentEl,settings:Record<string,{setName(value:string):void;components:Array<{setValue(value:string):void;selectEl?:HTMLSelectElement}>;row:HTMLElement}>={};
 const rows:Array<Record<string,unknown>>=[...(spec.groups as Array<Array<Record<string,unknown>>>).flat(),...((spec.review??[]) as Array<Record<string,unknown>>).map(row=>({...row,type:'area'}))];
 for(const row of rows){const host=root.createDiv();host.hidden=Boolean(row.hidden);const key=row.key as string,type=row.type as string;let field:HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement;
  if(type==='dropdown'){const select=host.createEl('select');for(const [value,label] of row.options as string[][])select.createEl('option',{text:label,attr:{value}});field=select;}else field=type==='area'?host.createEl('textarea'):host.createEl('input',{attr:{type:type==='toggle'?'checkbox':type}});
  if(type==='area')field.setAttribute('aria-label',String(row.name));
  field.dataset.key=key;field.value=String(row.value??'');if(type==='toggle')(field as HTMLInputElement).checked=Boolean(row.value);
  field.addEventListener(type==='dropdown'||type==='toggle'?'change':'input',()=>{(row.onChange as (value:unknown)=>void)(type==='toggle'?(field as HTMLInputElement).checked:field.value);});
  settings[key]={setName(){},components:[{setValue(value){field.value=value;},...(type==='dropdown'?{selectEl:field as HTMLSelectElement}:{})}],row:host};
 }
 const error=root.createDiv({cls:'error'}),actions=root.createDiv({cls:'modal-button-container'}),primary=actions.createEl('button',{text:'Save',cls:'mod-cta'});primary.onclick=()=>{(spec.onPrimary as ()=>void)();};
 return {settings,setError(value){error.textContent=value;},setPrimary(value,enabled=true){if(value)primary.textContent=value;primary.disabled=!enabled;},show(key,visible){settings[key].row.hidden=!visible;},destroy(){root.empty();}};
}};
function openLog(h:ReturnType<typeof services>,add:(signal:AbortSignal)=>Promise<TheaterReceipt|null>,initial?:MovieLogDraft){const file=h.addFile('Library/Movies/Film.md','---\nType: movie\n---\n') as unknown as TFile;return openMovieLogSheet(h.app,finish,{},file,false,'2026-10-26',undefined,undefined,undefined,initial,add);}
const field=(key:string)=>document.querySelector<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>(`[data-key="${key}"]`)!;
describe('retained watch → native Add theater button',()=>{
 it('keeps Viewing notes and Review editable without a persistent hint and reports actual errors',async()=>{
  const result=openLog(services(),async()=>null),notes=field('notes');
  expect(notes.getAttribute('aria-label')).toBe('Viewing notes');
  expect(field('review').getAttribute('aria-label')).toBe('Review');
  expect(document.body.textContent).not.toContain('One line of plain text');
  expect(document.body.textContent).not.toContain('Use Review for longer text.');
  change(notes,'[[Link]]');
  expect(notes.getAttribute('aria-invalid')).toBe('true');
  expect(document.querySelector('.error')?.textContent).toBe('Remove the link.');
  expect(button('Save').disabled).toBe(true);
  change(notes,'First watch');
  expect(notes.getAttribute('aria-invalid')).toBe('false');
  expect(document.querySelector('.error')?.textContent).toBe('');
  change(field('review'),'Longer thoughts.');
  button('Save').click();
  expect(await result).toMatchObject({viewingNotes:'First watch',reviewText:'Longer thoughts.'});
 });
 it('opens and saves a first watch without treating an imported numeric rating as a grade',async()=>{
  for(const rating of [7.8,'7.8']){
   const h=services();h.raw.metadataCache.getFileCache=()=>({frontmatter:{Rating:rating}} as never);
   const result=openLog(h,async()=>null);expect(field('grade').value).toBe('');expect(button('Save').disabled).toBe(false);button('Save').click();expect((await result)?.rating).toBe('');
  }
 });
 it('offers a button instead of an empty dropdown, and Cancel retains all draft fields',async()=>{
  const h=services(),add=vi.fn(async()=>null),initial:MovieLogDraft={date:'2026-10-25',rating:'A-',viewingMode:'Theater',theater:[],reviewText:'Keep review',viewingNotes:'Keep notes',favorite:true};const result=openLog(h,add,initial);const select=field('theater') as HTMLSelectElement;expect([...select.options].map(option=>option.text)).toEqual(['Choose a theater']);expect(select.hidden).toBe(true);expect(document.body.textContent).toContain('No saved theaters yet.');expect(field('place').parentElement!.hidden).toBe(true);button('Add theater…').click();expect(select.value).toBe('');await settle();expect(add).toHaveBeenCalledTimes(1);expect(field('review').value).toBe('Keep review');expect(field('notes').value).toBe('Keep notes');expect(button('Save').disabled).toBe(true);button('Close').click();expect(await result).toBeNull();expect(h.writes).toHaveLength(0);
 });
 it('returned note is selected immediately without cache latency, and every watch field survives until explicit Save',async()=>{
  const h=services();const file=h.addFile(root+'Sample Cinema.md',body) as unknown as TFile,link='[[Cinema/Features/Theaters/Sample Cinema|Sample Cinema]]';const add=vi.fn(async()=>({file,created:true,link}));
  const initial:MovieLogDraft={date:'2026-10-25',rating:'A-',viewingMode:'Theater',theater:[],reviewText:'Keep review',viewingNotes:'Keep notes',favorite:true},result=openLog(h,add,initial);button('Add theater…').click();await settle();expect(field('theater').value).toBe(link);expect(document.querySelectorAll('.modal')).toHaveLength(1);expect(h.writes).toHaveLength(0);expect(button('Save').disabled).toBe(false);button('Save').click();expect(await result).toEqual({...initial,theater:[link]});
 });
 it('a theater removed before the child promise resolves never selects its deleted receipt and disables Save',async()=>{
  const h=services();let deliver!:(value:TheaterReceipt)=>void;
  const result=openLog(h,()=>new Promise<TheaterReceipt>(done=>{deliver=done;}));change(field('mode'),'Theater');button('Add theater…').click();
  const file=h.addFile(root+'Sample Cinema.md',body) as unknown as TFile;h.files.delete(file.path);h.texts.delete(file.path);deliver({file,created:true,link:'[[Cinema/Features/Theaters/Sample Cinema|Sample Cinema]]'});await settle();
  expect(field('theater').value).toBe('');expect(button('Save').disabled).toBe(true);expect(document.body.textContent).toContain('This theater is no longer available');button('Close').click();discardDraft();expect(await result).toBeNull();
 });
 it('refuses to save an open watch draft if its selected theater was manually removed',async()=>{
  const h=services(),file=h.addFile(root+'Sample Cinema.md',body) as unknown as TFile;
  const result=openLog(h,async()=>({file,created:true,link:'[[Cinema/Features/Theaters/Sample Cinema|Sample Cinema]]'}));
  change(field('mode'),'Theater');button('Add theater…').click();await settle();
  expect(button('Save').disabled).toBe(false);
  h.files.delete(file.path);button('Save').click();
  expect(document.body.textContent).toContain('Choose an existing theater note.');
  button('Close').click();discardDraft();expect(await result).toBeNull();
 });
 it('full native child creation returns to the retained watch with a plain creation notice',async()=>{
  const h=services(),trashFile=vi.fn();Object.assign(h.raw.fileManager,{trashFile});
  const result=openLog(h,signal=>openTheaterPicker(h.app,h.factory,signal));change(field('mode'),'Theater');button('Add theater…').click();await settle();change(document.querySelector<HTMLInputElement>('input[type=search]')!,'Exampleton');button('Search').click();await settle();row().click();await settle();button('Create theater').click();await settle();
  expect(h.files.has(root+'Sample Cinema.md')).toBe(true);expect(field('theater').value).toBe('[[Cinema/Features/Theaters/Sample Cinema|Sample Cinema]]');expect(h.writes).toHaveLength(1);
  expect(Notice.shown.map(notice=>notice.message)).toEqual(['Theater note created.']);
  expect(undoToast).not.toHaveBeenCalled();
  expect(trashFile).not.toHaveBeenCalled();
  expect(button('Save').disabled).toBe(false);
  button('Close').click();discardDraft();expect(await result).toBeNull();
  expect(h.files.has(root+'Sample Cinema.md')).toBe(true);
 });
 it('closing the parent aborts an unresolved lazy child request',async()=>{const h=services();let signal!:AbortSignal;const add=vi.fn((passed:AbortSignal)=>{signal=passed;return new Promise<TheaterReceipt|null>(()=>undefined);});const result=openLog(h,add);change(field('mode'),'Theater');button('Add theater…').click();button('Close').click();discardDraft();expect(await result).toBeNull();expect(signal.aborted).toBe(true);});
});

it('keeps the OpenStreetMap credit between Search and status through loading, failure and selection', async () => {
 const h=services();
 let reject!: (error:Error)=>void;
 h.search.mockImplementationOnce(()=>new Promise<TheaterSeed[]>((_,fail)=>{reject=fail;}));
 const result=openTheaterPicker(h.app,h.factory),input=document.querySelector<HTMLInputElement>('input[type=search]')!;
 const credit=document.querySelector<HTMLAnchorElement>('.library-theater-attribution')!;
 expect(credit.textContent).toBe('© OpenStreetMap contributors');
 expect(credit.href).toBe('https://www.openstreetmap.org/copyright');
 expect(credit.target).toBe('_blank');
 expect(credit.rel).toContain('noopener');
 expect(credit.previousElementSibling?.classList.contains('library-theater-search-row')).toBe(true);
 expect(credit.nextElementSibling?.getAttribute('role')).toBe('status');
 change(input,'Cinema');await settle();expect(h.search).not.toHaveBeenCalled();
 input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
 expect(h.search).toHaveBeenCalledTimes(1);expect(credit.isConnected).toBe(true);
 reject(Error('Offline'));await settle();expect(credit.isConnected).toBe(true);
 button('Search').click();await settle();row().click();await settle();expect(credit.isConnected).toBe(true);
 button('Cancel').click();expect(await result).toBeNull();
});

it('hides a provider error even when it starts with a trusted conflict message',async()=>{
 const h=services(),pending=openTheaterPicker(h.app,h.factory);
 h.create.mockRejectedValueOnce(Error('Another note already uses this path. Private details'));
 change(document.querySelector<HTMLInputElement>('input[type=search]')!,'Exampleton');
 button('Search').click();await settle();row().click();await settle();button('Create theater').click();await settle();
 expect(document.body.textContent).toContain('Couldn’t add the theater.');
 expect(document.body.textContent).not.toContain('Private details');
 expect(h.writes).toHaveLength(0);
 button('Cancel').click();expect(await pending).toBeNull();
});
it.each(['uncertain','created'])('keeps the watch draft and offers explicit reuse following a %s theater save',async outcome=>{
 const h=services();
 if(outcome==='uncertain')vi.spyOn(h.raw.vault.adapter,'read').mockRejectedValueOnce(Error('That theater changed. Private details'));
 else h.create.mockImplementationOnce(async(app,value)=>{await app.vault.create(root+value.noteName+'.md',body);throw Error('Private details');});
 const initial:MovieLogDraft={date:'2026-10-25',rating:'A-',viewingMode:'Theater',theater:[],reviewText:'Keep review',viewingNotes:'Keep notes',favorite:true};
 const pending=openLog(h,signal=>openTheaterPicker(h.app,h.factory,signal),initial);
 button('Add theater…').click();await settle();
 change(document.querySelector<HTMLInputElement>('input[type=search]')!,'Exampleton');
 button('Search').click();await settle();row().click();await settle();button('Create theater').click();await settle();
 expect(document.querySelector('.library-theater-create-status')?.textContent).toBe(outcome==='uncertain'
  ?'Couldn’t confirm the theater note. Check the Theaters folder before creating another.'
  :'The theater note was created. Choose it from the list to use it.');
 expect(button('Create theater').disabled).toBe(true);
 expect(h.texts.get(root+'Sample Cinema.md')).toBe(body);
 expect(field('theater').value).toBe('');
 expect(field('notes').value).toBe('Keep notes');
 row().click();await settle();button('Use theater').click();await settle();
 expect(h.writes).toHaveLength(1);
 button('Save').click();
 expect(await pending).toEqual({...initial,theater:['[[Cinema/Features/Theaters/Sample Cinema|Sample Cinema]]']});
});

it('reports uncertain creation after closing during readback and never selects or deletes the file',async()=>{
 const h=services(),pending=openTheaterPicker(h.app,h.factory);
 let fail!:(error:Error)=>void;
 const read=vi.spyOn(h.raw.vault.adapter,'read').mockImplementationOnce(()=>new Promise<string>((_,reject)=>{fail=reject;}));
 change(document.querySelector<HTMLInputElement>('input[type=search]')!,'Exampleton');
 button('Search').click();await settle();row().click();await settle();button('Create theater').click();await settle();
 expect(read).toHaveBeenCalledWith(root+'Sample Cinema.md');
 button('Cancel').click();expect(await pending).toBeNull();
 fail(Error('Private details'));await settle();
 expect(Notice.shown.map(n=>n.message)).toEqual(['Couldn’t confirm the theater note. Check the Theaters folder before creating another.']);
 expect(h.writes).toHaveLength(1);
 expect(h.texts.get(root+'Sample Cinema.md')).toBe(body);
});
