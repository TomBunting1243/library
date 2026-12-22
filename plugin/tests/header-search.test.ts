import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {Component,type TFile} from 'obsidian';
import {createMockApp,installObsidianDom} from './obsidian-mock';
import {headerSearch,type SearchField} from '../src/header-search';
import {mountPageHeader,type HeaderDeps} from '../src/page-header';
import {lensOfQuery} from '../src/lens-sheet';
import {percent,schema,type Medium} from '../src/media-lens-schemas';
import {parse,run} from '../src/lens';

const owners:Component[]=[];
const append = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'appendText');
beforeEach(() => {
    installObsidianDom();
    Object.defineProperty(HTMLElement.prototype, 'appendText', {
        configurable: true, value(this: HTMLElement, text: string) { this.append(text); },
    });
    vi.stubGlobal('createSvg', () => Object.assign(document.createElement('svg'), {
        createSvg: () => document.createElement('path'),
    }));
});
afterEach(() => {
    for (const owner of owners.splice(0)) owner.unload();
    if (append) Object.defineProperty(HTMLElement.prototype, 'appendText', append);
    else Reflect.deleteProperty(HTMLElement.prototype, 'appendText');
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

function matches(key:SearchField, value:unknown, rows:Record<string,unknown>[], medium:Medium='movie') {
    const query=headerSearch(medium,key,value)!.query();
    const lens=lensOfQuery(query)!;
    expect(lens.medium).toBe(medium);
    const fields=schema(medium);
    return run(rows.map(frontmatter=>({frontmatter,title:'Same title'})),parse(lens.lens,fields),fields).items.map(row=>row.frontmatter);
}

it('includes the current movie, distinguishes remakes and applies inclusive minute limits',()=>{
    const current={Year:1999,Runtime:97}, remake={Year:2020,Runtime:113}, dated={'Release Date':'1999-06-20',Runtime:'1h 22m'};
    const rows=[current,remake,dated,{Runtime:112},{Runtime:81}];
    expect(matches('year','1999',rows)).toEqual([current,dated]);
    expect(matches('runtime','1h 37m',rows)).toEqual([current,dated,{Runtime:112}]);
    expect(headerSearch('movie','runtime',10)?.label).toBe('Find movies 1–25 minutes long');
    expect(headerSearch('movie','runtime',10)?.query()).toBe('kind:movie runtime:1..25');
    for(const invalid of [null,'bad','-1m',0,-5,NaN,1.5])expect(headerSearch('movie','runtime',invalid)).toBeUndefined();
});

it('keeps valid decimal percentages and rejects missing and malformed data',()=>{
    const scores=[0,'9.9%',10,'70 %',72,'79.99',80,90,'99.9%',100,null,101,'-1%'];
    const actual=(n:number)=>matches('rt',n,scores.map(score=>({'Rotten Tomatoes':score}))).map(row=>row['Rotten Tomatoes']);
    expect(actual(0)).toEqual([0,'9.9%']);
    expect(actual(72)).toEqual(['70 %',72,'79.99']);
    expect(actual(100)).toEqual([90,'99.9%',100]);
    for(const bad of ['',Infinity,'bad 72%','72%%',-1,100.01,true,[],[1,2]]){
        expect(percent(bad)).toBeNull();
        expect(headerSearch('movie','rt',bad)).toBeUndefined();
    }
});
it.each([['movie','director','Director'],['game','developer','Developer'],['tv','creator','Created By'],['tv','network','Network'],['book','author','Author']] as const)('keeps %s %s aliases and punctuation literal',(medium,key,prop)=>{
    const alias='A “B” "C", Jr.: É \\ D', row={[prop]:['[[People/X|'+alias+']]']};
    expect(matches(key,alias,[row,{[prop]:['A']}],medium)).toEqual([row]);
});

it('preserves a single developer containing a comma',()=>{
    const row={Developer:'A, Inc.'};
    expect(matches('developer',row.Developer,[row],'game')).toEqual([row]);
});

it.each([false,true])('mounts real header triggers and preserves linked navigation, scoped = %s',async scoped=>{
    const mock=createMockApp(),owner=new Component(),root=document.body.createDiv();
    owners.push(owner);
    root.style.width='390px';
    const file=mock.addFile((scoped?'Films':'Library/Movies')+'/Example.md','') as unknown as TFile;
    mock.addFile('People/Person.md','');
    const openLens=vi.fn(),openLinkText=vi.fn(),favorite=vi.fn(async()=>{});
    Object.assign(mock.app.workspace,{openLinkText});
    const fm={Title:'Example',Year:1999,Director:['Sample Director','[[People/Person|A, Jr.]]'],Runtime:97,'Rotten Tomatoes':72,Rating:'B',imdb_id:'tt1234567'};
    const pages={kindOf:()=>'movie',sourceOf:()=>file,fmOf:()=>fm,isPreview:()=>false,year:()=>'1999',coverCandidates:()=>[],
        names:()=>[],runtimeText:()=>'1h 37m',previewIndex:()=>new Map()};
    const deps={app:mock.app,openLens,pages:async()=>pages,images:{display:()=>null},displayCurrent:scoped?()=>true:undefined,
        actions:{supports:()=>true,favorite},bindAppearance:()=>()=>{}} as unknown as HeaderDeps;
    await mountPageHeader(root,file,owner,deps);
    if(!scoped){
        const more=root.querySelector<HTMLButtonElement>('button.library-header-more')!;
        expect(more.title).toBe('More actions for Example');
        expect(more.getAttribute('aria-label')).toBe(more.title);
        const heart=root.querySelector<HTMLButtonElement>('button.is-favorite')!;
        expect(heart.title).toBe('Add to favourites');
        expect(heart.getAttribute('aria-label')).toBe(heart.title);
        heart.click();
        await vi.waitFor(()=>expect(favorite).toHaveBeenCalledWith(file,true));
        expect(heart.title).toBe('Remove from favourites');
        expect(heart.getAttribute('aria-label')).toBe(heart.title);
        expect(heart.getAttribute('aria-pressed')).toBe('true');
    }
    const link=root.querySelector<HTMLAnchorElement>('a[data-href="People/Person"]');
    if(!scoped){
        link!.dispatchEvent(new MouseEvent('mouseover'));
        expect(mock.events.some(e=>e.name==='hover-link')).toBe(true);
        link!.dispatchEvent(new MouseEvent('click',{metaKey:true,cancelable:true}));
        expect(openLinkText).toHaveBeenCalledWith('People/Person',file.path,true);
        expect(link!.nextElementSibling?.matches('button.lh-find.is-icon')).toBe(true);
    }
    expect(openLens).not.toHaveBeenCalled();
    const triggers=Array.from(root.querySelectorAll<HTMLButtonElement>('button.lh-find'));
    expect(triggers.some(el=>el.getAttribute('aria-label')==='Find movies directed by Sample Director')).toBe(true);
    expect(triggers.map(el=>el.title)).toEqual(expect.arrayContaining([
        'Find movies released in 1999', 'Find movies 82–112 minutes long',
        'Find movies with Rotten Tomatoes scores from 70% to under 80%',
    ]));
    for(const button of triggers){
        expect(button.getAttribute('aria-label')).toBe(button.title);
        expect(button.type).toBe('button');
        button.click();
        expect(document.activeElement).toBe(button);
    }
    expect(openLens.mock.calls.map(([q])=>q).sort()).toEqual(['kind:movie year:1999','kind:movie runtime:82..112','kind:movie rt:>=70 rt:<80','kind:movie director:"Sample Director"','kind:movie director:"A, Jr."'].sort());
    expect(mock.writes).toHaveLength(0);
});

it.each([
    ['2020-05-01','Ended','2016–2020'],
    ['2020-05-01','Returning Series','2016–present'],
    ['2016-08-01','Ended','2016'],
])('keeps TV span %s (%s) distinct from the first-year search',async (last,status,span)=>{
    const mock=createMockApp(),owner=new Component(),root=document.body.createDiv();
    owners.push(owner);
    const file=mock.addFile('Library/TV/Example.md','') as unknown as TFile;
    const openLens=vi.fn(),fm={Title:'Example','First Aired':'2016-01-01','Last Aired':last,'Airing Status':status,Network:'HBO'};
    const pages={kindOf:()=>'tv-show',sourceOf:()=>file,fmOf:()=>fm,isPreview:()=>false,year:()=>'2016',coverCandidates:()=>[],
        names:()=>[],seasonsOf:()=>[],showProgress:async()=>({seasons:[],total:0,watched:0}),previewIndex:()=>new Map()};
    const deps={app:mock.app,openLens,pages:async()=>pages,images:{display:()=>null},
        actions:{supports:()=>true},bindAppearance:()=>()=>{}} as unknown as HeaderDeps;
    await mountPageHeader(root,file,owner,deps);
    const heading=root.querySelector<HTMLButtonElement>('.library-header-year .lh-find')!;
    expect(heading.textContent).toBe('2016');
    expect(heading.title).toBe('Find shows that premiered in 2016');
    expect(heading.getAttribute('aria-label')).toBe(heading.title);
    heading.click();
    expect(openLens).toHaveBeenCalledWith('kind:tv year:2016',file);
    const fact=Array.from(root.querySelectorAll('.lh-fact')).find(el=>el.textContent===span);
    expect(fact).toBeDefined();
    if(span==='2016'){
        const fallback=fact!.querySelector<HTMLButtonElement>('.lh-find')!;
        fallback.click();
        expect(openLens).toHaveBeenCalledTimes(2);
    }else expect(fact!.querySelector('button')).toBeNull();
    expect(mock.writes).toHaveLength(0);
});
