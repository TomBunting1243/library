import {isDownloaded,paintRowGlyphs} from './poster-signals';
import {coverImage} from './cover-pool';
import {setIcon,type App} from 'obsidian';
import type {LibraryBaseEntry} from './bases-model';
import {VirtualRows} from './bases-virtual';
import {gradeBand,validBaseGrade} from './bases-adapter';
import {monthDate} from './display-format';
import {documentReview,reviewText,previewText,reviewPreviewProse} from './reviews-model';
import {quickNoteCalloutOf} from './note-callouts';
import {completionMonth,type CompletionMonth,type CompletionMedium} from './completion-month';
import {calendarDate,canGradeRead,canGradeWatch,watchDates} from './watch-dates';
import {MonthJumpPicker,jumpChevron,monthTargets,setLiveJump,settleAtTop} from './timeline-month-jump';
import {CM_SCROLLER} from './host-seams';
export {calendarDate} from './watch-dates';

export interface TimelineOptions {
    movieEventYears?:true;
    dateProperties:Partial<Record<LibraryBaseEntry['medium'],string>>;
    rewatchProperty?:string;
    episodeDateProperty?:string;
    locale?:string;
    groups?:Array<{key:string;label:string;entries:LibraryBaseEntry[]}>;
}
export interface TimelineRow {entry:LibraryBaseEntry; date:string|null; rewatch:boolean; key:string;}
export interface TimelineMonth {key:string; label:string; rows:TimelineRow[];}
export interface TimelineYear {key:string;count:number;months:TimelineMonth[];}
export interface TimelineNativeGroup {key:string;label:string;count:number;months:TimelineMonth[];}
export interface TimelineModel {months:TimelineMonth[]; undated:TimelineRow[]; missingProperty:boolean; locale?:string;nativeGroups?:TimelineNativeGroup[];years?:TimelineYear[];}

export function buildTimelineModel(entries:LibraryBaseEntry[],options:TimelineOptions):TimelineModel {
    const dated:TimelineRow[]=[],undated:TimelineRow[]=[];
    let missingProperty=false;
    for(const entry of entries){
        const code=entry.properties.Code,isEpisode=entry.properties.Type==='tv-episode'||typeof code==='string'&&/^S\d+E\d+$/iu.test(code);
        const property=isEpisode?options.episodeDateProperty:options.dateProperties[entry.medium];
        if(!property?.trim()){missingProperty=true;continue;}
        // A finish remembered to the month is filed under that month, with no day on its row.
        const date=calendarDate(entry.properties[property])??monthDate(entry.properties[property]);
        const primary={entry,date,rewatch:false,key:`${entry.file.path}:primary`};
        if(entry.medium==='movie'||entry.medium==='book'){
            const watches=watchDates(entry.properties,property,entry.medium==='book'?'Rereads':options.rewatchProperty);
            for(const [index,watch] of watches.entries()){
                const key=[entry.file.path,watches.length===1&&date?'primary':'watch:'+index].join(':');
                dated.push({entry,...watch,key});
            }
            if (!date) undated.push(primary);
            continue;
        }
        if(date)dated.push(primary);else undated.push(primary);
        const list=(value:unknown):unknown[]=>Array.isArray(value)?value:value==null?[]:[value];
        const rewatches=[...list(entry.properties[options.rewatchProperty??'Rewatches']),...list(entry.properties.Rereads)];
        for(const [index,value] of (Array.isArray(rewatches)?rewatches:rewatches==null?[]:[rewatches]).entries()){
            const rewatchDate=calendarDate(value)??monthDate(value);
            const key=[entry.file.path,'rewatch',index].join(':');
            if(rewatchDate&&rewatchDate!==date)dated.push({entry,date:rewatchDate,rewatch:true,key});
        }
    }
    const monthsFor=(rows:TimelineRow[]):TimelineMonth[]=>{
        // Stable sorting retains the native order supplied within each group on tied days.
        const sorted=[...rows].sort((a,b)=>b.date!.localeCompare(a.date!)),months:TimelineMonth[]=[];
        for(const row of sorted){
            const key=row.date!.slice(0,7);let month=months[months.length-1];
            if(month?.key!==key){month={key,label:new Intl.DateTimeFormat(options.locale,{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${key}-01T00:00:00Z`)),rows:[]};months.push(month);}
            month.rows.push(row);
        }
        return months;
    };
    let nativeGroups:TimelineNativeGroup[]|undefined;
    if(options.groups?.length){
        const currentPaths=new Set(entries.map(entry=>entry.file.path)),rowsByPath=new Map<string,TimelineRow[]>();
        for(const row of dated){const rows=rowsByPath.get(row.entry.file.path)??[];rows.push(row);rowsByPath.set(row.entry.file.path,rows);}
        nativeGroups=options.groups.map(group=>{
            const paths=[...new Set(group.entries.map(entry=>entry.file.path))].filter(path=>currentPaths.has(path));
            return {key:group.key,label:group.label,count:paths.length,months:monthsFor(paths.flatMap(path=>rowsByPath.get(path)??[]))};
        });
        // Undated remains one final group, in native group order, even for list memberships.
        const order=new Map<string,number>();for(const group of options.groups)for(const entry of group.entries)if(!order.has(entry.file.path))order.set(entry.file.path,order.size);
        undated.sort((a,b)=>(order.get(a.entry.file.path)??Number.MAX_SAFE_INTEGER)-(order.get(b.entry.file.path)??Number.MAX_SAFE_INTEGER));
    }
    const months=monthsFor(dated);
    let years:TimelineYear[]|undefined;
    if(options.movieEventYears===true&&options.groups===undefined&&!missingProperty&&entries.every(entry=>entry.medium==='movie')){
        years=[];
        for(const month of months){
            const key=month.key.slice(0,4);let year=years.at(-1);
            if(year?.key!==key){year={key,count:0,months:[]};years.push(year);}
            year.months.push(month);year.count+=month.rows.length;
        }
    }
    return {months,undated,missingProperty,locale:options.locale,nativeGroups,years};
}
export interface TimelineServices {
    app?:App;
    displayCover:(entry:LibraryBaseEntry)=>string;
    bindEntry?:(element:HTMLElement,entry:LibraryBaseEntry)=>void;
    virtualize?:boolean;
    monthCompletion?:Readonly<{medium:CompletionMedium;open:(context:CompletionMonth)=>void}>;
}
const mediumNames={movie:'Movie',tv:'TV',book:'Book',game:'Game',other:'Media'};
const mediumIcons={movie:'film',tv:'tv',book:'book-open',game:'gamepad-2',other:'library'};
export function renderTimeline(container:HTMLElement,model:TimelineModel,services:TimelineServices):{destroy:()=>void} {
    container.replaceChildren();container.classList.add('library-timeline');
    container.classList.remove('is-month-jump');
    // An open picker must also reach a redraw that now has no rows or usable date property.
    setLiveJump(container,()=>false);

    const allRows=[...model.months.flatMap(month=>month.rows),...model.undated];
    const wide=container.clientWidth>=720&&allRows.length>0&&allRows.every(row=>row.entry.medium==='movie');
    container.classList.toggle('has-review-column',wide);
    const mixed=new Set([...model.months.flatMap(month=>month.rows),...model.undated].map(row=>row.entry.medium)).size>1;
    const make=(tag:string,cls:string,parent:HTMLElement,text?:string)=>{
        return parent.createEl(tag as keyof HTMLElementTagNameMap,{cls,text});
    };

    const undatedLabel=(parent:HTMLElement)=>{parent.addClass('library-bases-group-heading');make('span','library-timeline-undated-label',parent,'Undated');make('span','library-bases-group-count',parent,` · ${model.undated.length}`);const icon=make('span','library-timeline-undated-chevron',parent);icon.setAttribute('aria-hidden','true');setIcon(icon,'chevron-right');};
    if(model.missingProperty){make('p','library-bases-state',container,'Choose a date property in view options');return {destroy:()=>{setLiveJump(container,null);}};}
    if(!model.months.length&&!model.undated.length){make('p','library-bases-state',container,'Nothing here yet · log a finish and it shows here');return {destroy:()=>{setLiveJump(container,null);}};}
    const targets=monthTargets(model),jumpable=!!services.app&&targets.length>0;
    container.classList.toggle('is-month-jump',jumpable);
    let disposed=false,timer:number|undefined,active=0;
    let cancelJump:(()=>void)|undefined;
    const win=container.ownerDocument.defaultView!;
    type Cached={mtime:number;file:LibraryBaseEntry['file'];work:Promise<string>};
    const previews=new Map<string,Cached>();
    type Demand={row:TimelineRow;cell:HTMLElement};
    const demands=new Map<HTMLElement,Demand>();
    const registered=new WeakMap<HTMLElement,Demand>(),inFlight=new WeakSet<HTMLElement>();
    const current=(element:HTMLElement,row:TimelineRow)=>!disposed&&container.contains(element)&&element.dataset.rowKey===row.key;
    const schedule=()=>{if(!disposed&&timer===undefined&&demands.size)timer=win.setTimeout(flush,0);};
    const read=(row:TimelineRow):Promise<string>=>{
        const file=row.entry.file,path=file.path,mtime=file.stat.mtime;
        const hit=previews.get(path);if(hit?.mtime===mtime&&hit.file===file)return hit.work;
        const work=file.vault.cachedRead(file).then(body=>{
            if(disposed||file.path!==path||file.stat.mtime!==mtime||file.vault.getFileByPath(path)!==file)return '';
            const section=documentReview(body);
            const prose=section?.title === 'Review'?reviewPreviewProse(reviewText(section.text),row.entry.grade):'';
            return prose||previewText(reviewText(quickNoteCalloutOf(body)?.value??''));
        }).catch(()=>{
            // expected: an unreadable or deleted note leaves its reserved preview cell empty for this render.
            return '';
        });
        previews.set(path,{mtime,file,work});return work;
    };
    function flush():void {
        timer=undefined;
        for(const [element,{row,cell}] of demands){
            if(active>=10)break;
            demands.delete(element);if(!current(element,row))continue;
            active++;inFlight.add(element);
            const file=row.entry.file,path=file.path,mtime=file.stat.mtime;
            let detached=false;
            void read(row).then(value=>{
                if(!current(element,row)){detached=true;return;}
                if(element.contains(cell)&&file.path===path&&file.stat.mtime===mtime&&file.vault.getFileByPath(path)===file)cell.textContent=value;
            }).finally(()=>{active--;inFlight.delete(element);if(detached)resume(element);schedule();});
        }
    }
    // VirtualRows can reattach a pooled wrapper with its key/revision unchanged, without calling renderRow.
    // Keep its demand weakly registered and resume on insertion; detached rows never start reads or receive text.
    const resume=(element:HTMLElement)=>{
        const demand=registered.get(element);
        if(demand&&current(element,demand.row)&&!inFlight.has(element)){demands.set(element,demand);schedule();}
    };
    const observer=wide?new win.MutationObserver(records=>{
        if(disposed)return;
        for(const record of records)for(const node of record.addedNodes){
            if(node.nodeType!==1)continue;
            const element=node as HTMLElement;
            if(element.matches('.library-timeline-row'))resume(element);
            element.querySelectorAll<HTMLElement>('.library-timeline-row').forEach(resume);
        }
    }):null;
    observer?.observe(container,{childList:true,subtree:true});
    const destroy=()=>{disposed=true;cancelJump?.();setLiveJump(container,null);observer?.disconnect();if(timer!==undefined)win.clearTimeout(timer);demands.clear();previews.clear();};
    // The model also knows about custom watch properties. A repeat rules out the first row's grade too.
    const repeated=new Set(allRows.filter(row=>row.entry.medium==='movie'&&row.rewatch).map(row=>row.entry));
    const renderRow=(row:TimelineRow,list:HTMLElement)=>{
        const element=make('a','library-timeline-row',list) as HTMLAnchorElement;element.href=row.entry.file.path;element.dataset.rowKey=row.key;
        const dateEl=make('span','library-timeline-date',element);
        if(row.date?.length===7)make('strong','library-timeline-date-day',dateEl,'–');
        else if(row.date){const date=new Date(`${row.date}T00:00:00Z`);make('strong','library-timeline-date-day',dateEl,String(date.getUTCDate()));make('small','library-timeline-date-weekday',dateEl,new Intl.DateTimeFormat(model.locale,{weekday:'short',timeZone:'UTC'}).format(date));}
        const cover=make('span','library-timeline-cover',element);
        const fallback=()=>{cover.replaceChildren();setIcon(cover,mediumIcons[row.entry.medium]);cover.classList.add('is-art-missing','is-'+row.entry.medium);};fallback();
        const source=services.displayCover(row.entry);
        if(source){cover.replaceChildren();coverImage(cover,source,fallback);cover.classList.remove('is-art-missing');}
        const copy=make('span','library-timeline-copy',element);
        const title=make('span','library-timeline-title',copy,row.entry.title);
        if(row.entry.year)make('span','library-timeline-year',title,` ${row.entry.year}`);
        const line=make('span','library-timeline-meta',copy);paintRowGlyphs(line,{favorite:row.entry.favorite,downloaded:isDownloaded(row.entry.properties,row.entry.medium)});
        const ambiguous=row.date&&(row.entry.medium==='movie'&&(repeated.has(row.entry)||!canGradeWatch(row.entry.properties,row.date))
            ||row.entry.medium==='book'&&(row.rewatch||!canGradeRead(row.entry.properties,row.date)));
        const grade=ambiguous?'':validBaseGrade(row.entry.grade).replace(/-/gu,'−'),lead=[mixed?mediumNames[row.entry.medium]:'',row.entry.fact].filter(Boolean).join(' · '),tail=row.rewatch?row.entry.medium==='book'?'Reread':'Rewatch':'';
        // The grade is its own element in both layouts, marked with its band (a, b, c, d) so the styles can colour it.
        if(wide||!grade)line.append([lead,tail].filter(Boolean).join(' · '));
        else{line.append(lead?`${lead} · `:'');make('span','library-timeline-meta-grade',line,grade).dataset.gradeBand=gradeBand(grade);if(tail)line.append(` · ${tail}`);}
        if(wide){
            const cell=make('span','library-timeline-review',element);
            make('span','library-timeline-grade',element,grade).dataset.gradeBand=gradeBand(grade);
            const demand={row,cell};registered.set(element,demand);demands.set(element,demand);schedule();
        }
        services.bindEntry?.(element,row.entry);
    };
    const currentMonth=()=>{const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;};
    const completion=services.monthCompletion,canComplete=!!completion&&!model.nativeGroups&&allRows.length>0&&allRows.every(row=>row.entry.medium===completion.medium);
    // A pooled heading must use the same calendar revision as its precomputed height.
    const revisionMonth=currentMonth();
    const contextFor=(month:TimelineMonth)=>canComplete&&completion&&month.key<=revisionMonth?completionMonth(completion.medium,month.key,month.label):null;
    const jumpButton=(heading:HTMLElement,label:string,count:string)=>{
        const button=make('button','library-timeline-jump',heading) as HTMLButtonElement;button.type='button';button.setAttribute('aria-haspopup','dialog');
        button.append(label);make('span','library-bases-group-count',button,count);jumpChevron(button);
        button.addEventListener('click',()=>{if(!disposed&&container.contains(button))new MonthJumpPicker(services.app!,container,monthTargets(model),button).open();});
        return button;
    };
    const monthHeading=(month:TimelineMonth,parent:HTMLElement,grouped:boolean)=>{
        const heading=make(grouped?'h4':'h3','library-bases-group-heading library-timeline-month-heading',parent);
        const context=contextFor(month);
        if(jumpable){const label=jumpButton(heading,month.label,` ${month.rows.length}`);if(context)label.classList.add('library-timeline-month-label');}
        else{const label=context?make('div','library-timeline-month-label',heading,month.label):heading;if(!context)heading.append(month.label);make('span','library-bases-group-count',label,` ${month.rows.length}`);}
        if(context){
            heading.classList.add('has-month-add');const button=make('button','library-timeline-month-add',heading,'Add…') as HTMLButtonElement;button.type='button';
            button.addEventListener('click',()=>{if(!disposed&&container.contains(heading)&&context.month<=currentMonth())services.monthCompletion?.open(context);});
        }
    };
    const yearHeading=(year:TimelineYear,parent:HTMLElement)=>{const heading=make('h3','library-bases-group-heading library-timeline-year-heading',parent),count=` · ${year.count} ${year.count===1?'watch':'watches'}`;if(jumpable)jumpButton(heading,year.key,count);else{heading.append(year.key);make('span','library-bases-group-count',heading,count);}};
    if(services.virtualize!==false){
        type Spec={kind:'year';year:TimelineYear;key:string}|{kind:'heading';month:TimelineMonth;grouped:boolean;key:string}|{kind:'native';group:TimelineNativeGroup;key:string}|{kind:'row';row:TimelineRow;key:string}|{kind:'undated';key:string};
        let specs:Spec[]=[],heights:number[]=[],expanded=false;
        const rowHeight=container.clientWidth>0&&container.clientWidth<480?60:56;


        const virtual=new VirtualRows(container,(node,index)=>{


            node.replaceChildren();node.className='library-timeline-virtual-row';node.style.setProperty('--library-row-height',heights[index]+'px');
            const spec=specs[index];
            if(spec.kind==='row')renderRow(spec.row,node);
            else if(spec.kind==='year')yearHeading(spec.year,node);
            else if(spec.kind==='heading'){
                monthHeading(spec.month,node,spec.grouped);
            }else if(spec.kind==='native'){
                const heading=make('h3','library-bases-group-heading library-timeline-native-heading',node,spec.group.label);make('span','library-bases-group-count',heading,` ${spec.group.count}`);
            }else{
                const summary=make('button','library-timeline-undated library-timeline-undated-heading',node) as HTMLButtonElement;undatedLabel(summary);
                summary.type='button';summary.setAttribute('aria-expanded',String(expanded));
                summary.addEventListener('click',()=>{expanded=!expanded;populate();});
            }
        },true,undefined,true);
        const populate=()=>{
            const monthSpecs=(months:TimelineMonth[],prefix:string,grouped:boolean):Spec[]=>months.flatMap(month=>[{kind:'heading' as const,month,grouped,key:`${prefix}month:${month.key}`},...month.rows.map(row=>({kind:'row' as const,row,key:prefix+row.key}))]);
            specs=model.nativeGroups?model.nativeGroups.flatMap((group,index)=>{const prefix=`native:${index}:${group.key}:`;return [{kind:'native' as const,group,key:prefix+'heading'},...monthSpecs(group.months,prefix,true)];}):model.years?model.years.flatMap(year=>[{kind:'year' as const,year,key:'year:'+year.key},...monthSpecs(year.months,'',true)]):monthSpecs(model.months,'',false);
            if(model.undated.length){specs.push({kind:'undated',key:'undated'});if(expanded)specs.push(...model.undated.map(row=>({kind:'row' as const,row,key:'undated:'+row.key})));}
            heights=specs.map(spec=>spec.kind==='heading'||spec.kind==='native'||spec.kind==='year'?rowHeight===60&&(jumpable||spec.kind==='heading'&&contextFor(spec.month))?44:36:spec.kind==='undated'?44:rowHeight);virtual.setRows(specs.map(spec=>spec.key),heights);
        };
        populate();
        setLiveJump(container,monthKey=>{
            const key=monthKey==='undated'?'undated':`month:${monthKey}`;if(disposed||!specs.some(spec=>spec.key===key))return false;
            cancelJump?.();cancelJump=settleAtTop(container,inset=>virtual.alignTop(key,inset),()=>container.querySelector(`[data-virtual-key="${CSS.escape(key)}"]`),()=>{cancelJump=undefined;});return true;
        });
        return {destroy:()=>{destroy();virtual.dispose();}};
    }
    const renderMonths=(months:TimelineMonth[],parent:HTMLElement,grouped:boolean)=>{
        for(const month of months){
            const section=make('section','library-timeline-month',parent);section.dataset.monthKey=month.key;
            monthHeading(month,section,grouped);
            const list=make('div','library-timeline-list',section);month.rows.forEach(row=>renderRow(row,list));
        }
    };
    if(model.nativeGroups){for(const group of model.nativeGroups){const section=make('section','library-timeline-native-group',container);const heading=make('h3','library-bases-group-heading library-timeline-native-heading',section,group.label);make('span','library-bases-group-count',heading,` ${group.count}`);renderMonths(group.months,section,true);}}
    else if(model.years){for(const year of model.years){const section=make('section','library-timeline-year-group',container);yearHeading(year,section);renderMonths(year.months,section,true);}}
    else renderMonths(model.months,container,false);
    if(model.undated.length){
        const details=make('details','library-timeline-undated',container) as HTMLDetailsElement;details.dataset.monthKey='undated';
        const summary=make('summary','library-timeline-undated-heading',details);undatedLabel(summary);
        const list=make('div','library-timeline-list',details);model.undated.forEach(row=>renderRow(row,list));
    }
    setLiveJump(container,monthKey=>{
        const el=container.querySelector<HTMLElement>(`[data-month-key="${CSS.escape(monthKey)}"]`);if(disposed||!el)return false; // fake-key-fixture: DOM selector, not a secret
        cancelJump?.();el.scrollIntoView({block:'start'});
        cancelJump=settleAtTop(container,inset=>{
            const self=container.scrollHeight>container.clientHeight+1&&/^(auto|scroll)$/u.test(win.getComputedStyle(container).overflowY);
            const page=self?container:container.closest<HTMLElement>('.markdown-preview-view, '+CM_SCROLLER)??container;
            page.scrollTop+=el.getBoundingClientRect().top-page.getBoundingClientRect().top-inset;return true;
        },()=>el,()=>{cancelJump=undefined;});return true;
    });
    return {destroy:()=>{destroy();container.replaceChildren();}};
}
