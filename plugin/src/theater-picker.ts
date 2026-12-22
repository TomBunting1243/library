import {ButtonComponent,Setting,Notice,setIcon,type App} from 'obsidian';
import {MobileModal} from './mobile-sheet';
import {TheaterCreator,theaterIssue,type TheaterSeed,type TheaterServiceFactory,type TheaterReceipt,type TheaterResolution,type ExistingTheater} from './theater-create';
/** One retained native child. Searching/selecting never invokes the ordinary-note creator. */
export function openTheaterPicker(app:App,factory:TheaterServiceFactory,signal?:AbortSignal,active=()=>true,readFolder?:()=>string|undefined):Promise<TheaterReceipt|null>{
 if(signal?.aborted||!active())return Promise.resolve(null);
 return new Promise(resolve=>{
  class AddTheater extends MobileModal {
   protected sheetSize='task' as const;
   private creator=new TheaterCreator(app,factory,()=>!this.closed&&!signal?.aborted&&active(),readFolder);private generation=0;private closed=false;private busy=false;private query='';private selected?:TheaterSeed;private resolution?:TheaterResolution;private existing?:ExistingTheater;private result:TheaterReceipt|null=null;
   private results!:HTMLElement;private status!:HTMLElement;private primary!:ButtonComponent;private search!:ButtonComponent;
   onOpen():void{
    this.setTitle('Add theater');this.modalEl.addClass('library-ui','library-theater-add');
    this.contentEl.createDiv({cls:'setting-item-description',text:'Search sends the place you enter to OpenStreetMap’s Nominatim service. Overpass may look up nearby theaters.'});
    const row=new Setting(this.contentEl).setName('Search');row.settingEl.addClass('library-theater-search-row');row.addSearch(input=>{input.setPlaceholder('Theater name or city').onChange(value=>{this.query=value;});input.inputEl.enterKeyHint='search';input.inputEl.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();void this.find();}});});
    this.search=new ButtonComponent(row.controlEl).setButtonText('Search').onClick(()=>{void this.find();});
    this.contentEl.createEl('a',{cls:'library-theater-attribution',text:'© OpenStreetMap contributors',attr:{href:'https://www.openstreetmap.org/copyright',target:'_blank',rel:'noopener noreferrer'}});
    this.status=this.contentEl.createDiv({cls:'library-theater-create-status',attr:{role:'status'}});this.results=this.contentEl.createDiv({cls:'library-theater-create-results'});
    const actions=this.contentEl.createDiv({cls:'modal-button-container library-finish-actions'});
    new ButtonComponent(actions).setButtonText('Cancel').onClick(()=>this.close());
    this.primary=new ButtonComponent(actions).setButtonText('Create theater').setCta().setDisabled(true).onClick(()=>{void this.commit();});
   }
   /** A whole row answers the tap: a Setting would add a second control (Select) to every line. */
   private row(name:string,detail:string,choose:(row:HTMLButtonElement)=>void):void{
    const row=this.results.createEl('button',{cls:'library-theater-row',attr:{type:'button','aria-pressed':'false'}});
    const text=row.createSpan({cls:'library-theater-row-text'});text.createSpan({cls:'library-theater-row-name',text:name});if(detail)text.createSpan({cls:'library-theater-row-detail',text:detail});
    setIcon(row.createSpan({cls:'library-theater-row-check',attr:{'aria-hidden':'true'}}),'check');
    row.addEventListener('click',()=>{if(this.busy)return;for(const other of Array.from(this.results.querySelectorAll('.library-theater-row'))){other.classList.toggle('is-on',other===row);other.setAttribute('aria-pressed',String(other===row));}choose(row);});
   }
   private say(text:string,searching=false):void{
    const path=this.resolution?.kind==='create'?this.resolution.path:'';
    const destination=path&&!searching?'New note · '+path+'\nThe theater note is saved separately from this viewing.':'';
    this.status.setText([text,destination].filter(Boolean).join('\n'));this.status.toggleClass('is-searching',searching);
   }
   private async find():Promise<void>{
    if(this.busy)return;const query=this.query.trim();if(!query){this.say('Enter a theater name or city.');return;}
    const generation=++this.generation;this.busy=true;this.search.setDisabled(true);this.primary.setDisabled(true);this.say('Searching…',true);
    try{const rows=await this.creator.search(query);if(this.closed||generation!==this.generation)return;this.results.empty();this.selected=undefined;this.resolution=undefined;this.existing=undefined;
     this.say(rows.length?'':'No theaters found. Try another name or city.');
     for(const seed of rows)this.row(seed.officialName||seed.noteName,seed.addressLine??'',()=>{void this.select(seed);});
    }catch(error){if(!this.closed&&generation===this.generation)this.say(error instanceof Error&&error.message==='Offline'?'Offline':'Couldn’t search. Check your connection and try again.');}
    finally{this.busy=false;this.search.setDisabled(false);this.refresh();}
   }
   private async select(seed:TheaterSeed):Promise<void>{
    if(this.busy)return;const generation=++this.generation;this.selected=seed;this.resolution=undefined;this.existing=undefined;this.primary.setDisabled(true);
    try{const resolution=await this.creator.inspect(seed);if(this.closed||generation!==this.generation)return;this.resolution=resolution;
     if(resolution.kind==='existing'){
      if(resolution.exact&&resolution.matches.length===1){this.existing=resolution.matches[0];this.say('This theater already has a note. '+this.existing.path);}
      else{this.say('You already have theaters with this name. Choose one.');this.results.empty();for(const match of resolution.matches)this.row(match.file.basename,[match.address,match.path].filter(Boolean).join(' · '),()=>{this.existing=match;this.refresh();});}
     }else this.say('');
    }catch(error){if(this.closed||generation!==this.generation)return;this.resolution=undefined;this.say(theaterIssue(error).userText);}finally{this.refresh();}
   }
   private refresh():void{this.primary?.setButtonText(this.resolution?.kind==='existing'?'Use theater':'Create theater').setDisabled(this.busy||!this.selected||!this.resolution||this.resolution.kind==='existing'&&!this.existing);}
   private async commit():Promise<void>{
    if(this.busy||!this.selected||!this.resolution||this.resolution.kind==='existing'&&!this.existing)return;
    if(!active()){this.say('The movie changed. Reopen it and select the theater again.');return;}
    this.busy=true;this.search.setDisabled(true);this.refresh();this.say('');
    try{const receipt=this.existing?await this.creator.use(this.existing):await this.creator.create(this.selected);
     if(this.closed){if(receipt.created)new Notice('Theater note created. The viewing wasn’t saved.');return;}
     if(receipt.created)new Notice('Theater note created.');
     this.result=receipt;this.close();
    }catch(error){
     const {userText,outcome}=theaterIssue(error);
     if(outcome!=='refused')this.resolution=undefined;
     if(!this.closed)this.say(userText);
     else if(outcome!=='refused')new Notice(userText);
    }
    finally{this.busy=false;this.search.setDisabled(false);this.refresh();}
   }
   close():void{this.closed=true;super.close();}
   onClose():void{signal?.removeEventListener('abort',abort);this.closed=true;this.generation++;this.contentEl.empty();resolve(this.result);}
  }
  const sheet=new AddTheater(app),abort=()=>{sheet.dispose();resolve(null);};signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();else sheet.open();
 });
}
