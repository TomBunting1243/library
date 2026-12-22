import {statusToneOf} from './status-tone';
import type {LibraryBaseEntry} from './bases-model';
import {calendarDate} from './bases-timeline';
import {monthDate} from './display-format';
import {groupHeading} from './bases-adapter';

export interface ChartOptions {chartType:'bars'|'horizontal-bars'|'line'; groupBy:string; measure:'count'|'sum'|'average'; numberProperty?:string; splitBy?:string; dateBucket?:'month'|'year'; locale?:string;}
export interface ChartSeries {key:string; label:string; values:Array<number|null>; counts:number[];}
export interface ChartModel {options:ChartOptions; keys:string[]; labels:string[]; series:ChartSeries[]; total:number; population:number; empty:boolean; error?:string; table?:{splits:string[];maximum:number;value:(group:string,split:string)=>number|null};}
interface Accumulator {sum:number; count:number;}
export function chartNumber(value:unknown):number|null {
    if(typeof value!=='number'&&typeof value!=='string')return null;
    if(typeof value==='string'&&!value.trim())return null;
    const number=Number(value);return Number.isFinite(number)?number:null;
}
function groupLabels(value:unknown,bucket?:'month'|'year'):string[] {
    const values=Array.isArray(value)?value:[value];
    const labels=values.map(value=>{
        if(bucket){const date=calendarDate(value)??monthDate(value);return date?date.slice(0,bucket==='year'?4:7):'Unspecified';}
        if(typeof value==='string'||typeof value==='number'||typeof value==='boolean')return groupHeading(String(value)).trim()||'Unspecified';
        return 'Unspecified';
    });
    return [...new Set(labels.length?labels:['Unspecified'])];
}
export function aggregateChart(entries:LibraryBaseEntry[],options:ChartOptions,output:'chart'|'table'='chart'):ChartModel {
    const selected = options;
    const read = (entry: LibraryBaseEntry, id: string, alias: string) =>
        Object.hasOwn(entry.properties, id) ? entry.properties[id] : entry.properties[alias];
    options={...options,groupBy:options.groupBy.replace(/^(?:note|formula|file)\./u,''),numberProperty:options.numberProperty?.replace(/^(?:note|formula|file)\./u,''),splitBy:options.splitBy?.replace(/^(?:note|formula|file)\./u,'')};
    const model:ChartModel={options,keys:[],labels:[],series:[],total:0,population:0,empty:true};
    if(!options.groupBy.trim()){model.error='Choose a property under Group by in view options.';return model;}
    if(options.measure!=='count'&&!options.numberProperty?.trim()){model.error='Choose a number property in view options.';return model;}
    const groups=new Set<string>(),seriesKeys=new Set<string>(),cells=new Map<string,Map<string,Accumulator>>();
    let sum=0;
    for(const entry of entries){
        const number=options.measure==='count'?1:chartNumber(read(entry,selected.numberProperty!,options.numberProperty!));
        if(number===null)continue;
        model.population++;sum+=number;
        const labels=groupLabels(read(entry,selected.groupBy,options.groupBy),options.dateBucket);
        const splits=options.splitBy?groupLabels(read(entry,selected.splitBy!,options.splitBy)):[''];
        for(const label of labels){
            groups.add(label);
            let group=cells.get(label);if(!group){group=new Map();cells.set(label,group);}
            for(const split of splits){seriesKeys.add(split);const cell=group.get(split)??{sum:0,count:0};cell.sum+=number;cell.count++;group.set(split,cell);}
        }
    }
    model.keys=[...groups];
    if(options.dateBucket)model.keys.sort((a,b)=>a==='Unspecified'?1:b==='Unspecified'?-1:a.localeCompare(b));
    model.labels=model.keys.map(key=>options.dateBucket==='month'&&key!=='Unspecified'?new Intl.DateTimeFormat(options.locale,{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${key}-01T00:00:00Z`)):key);
    model.total=options.measure==='average'?(model.population?sum/model.population:0):sum;
    model.empty=model.population===0;
    const amount=(cell:Accumulator)=>options.measure==='average'?cell.sum/cell.count:cell.sum;
    const value=(group:string,split:string)=>{
        const cell=cells.get(group)?.get(split);
        return cell?amount(cell):options.measure==='average'?null:0;
    };
    // A table only needs visible cells. Avoid allocating a dense group × split matrix.
    if(output==='table'){
        let maximum=0;
        for(const group of cells.values())for(const cell of group.values())maximum=Math.max(maximum,amount(cell));
        model.table={splits:[...seriesKeys],maximum,value};
        return model;
    }
    model.series=[...seriesKeys].map(key=>({key,label:key||({count:'Count',sum:'Sum',average:'Average'}[options.measure]),counts:model.keys.map(group=>cells.get(group)?.get(key)?.count??0),values:model.keys.map(group=>value(group,key))}));
    return model;
}
export interface ChartPalette {accent:string; muted:string; font:string; colors:string[]; status:Record<string,string>;}
export function chartColor(label:string,index:number,palette:ChartPalette,status=false):string {
    const tone=status?statusToneOf(label):'muted';
    return tone!=='muted'?palette.status[tone]??palette.muted:palette.colors[index%palette.colors.length]??palette.muted;
}
export function truncateChartLabel(label:string):string {return [...label].length>14?[...label].slice(0,13).join('')+'…':label;}
export function createChartConfig(model:ChartModel,palette:ChartPalette,onReadout?:(group:number,series:number)=>void,width=640):Record<string,unknown> {
    const horizontal=model.options.chartType==='horizontal-bars'||model.options.chartType==='bars'&&width<480&&model.labels.length>5,line=model.options.chartType==='line',split=Boolean(model.options.splitBy);
    const readout=(_event:unknown,elements:Array<{index:number;datasetIndex:number}>)=>{const hit=elements[0];if(hit)onReadout?.(hit.index,hit.datasetIndex);};
    const ticks={maxTicksLimit:horizontal?model.labels.length:width<480?Math.max(3,model.labels.length):10,autoSkip:line,autoSkipPadding:16,callback:(value:unknown)=>typeof value==='number'?truncateChartLabel(model.labels[value]??String(value)):truncateChartLabel(String(value))};
    return {type:line?'line':'bar',data:{labels:model.labels,datasets:model.series.map((series,index)=>{
        const seriesColor=chartColor(series.key,index,palette,model.options.splitBy==='Status');
        const colors=split?seriesColor:model.labels.map((label,i)=>chartColor(label,i,palette,model.options.groupBy==='Status'));
        return {label:series.label,data:series.values,backgroundColor:line?seriesColor:colors,borderColor:seriesColor,pointBackgroundColor:colors,fill:false,spanGaps:false,tension:0,borderWidth:line?2:0};
    })},options:{indexAxis:horizontal?'y':'x',animation:false,devicePixelRatio:2,maintainAspectRatio:false,responsive:true,onHover:readout,onClick:readout,interaction:{mode:'nearest',intersect:true},plugins:{legend:{display:false},tooltip:{enabled:false}},scales:{x:horizontal?{beginAtZero:true}:{ticks},y:horizontal?{ticks}:{beginAtZero:true}}}};
}
export interface ChartCard {element:HTMLElement;host:HTMLElement;legend:HTMLElement;readout:HTMLElement;readoutDay:HTMLElement;readoutValue:HTMLElement;readoutDetail:HTMLElement;}
export type ChartRenderer=(config:Record<string,unknown>,host:HTMLElement)=>unknown;
export interface ChartUi {
    card:(parent:HTMLElement,options:{title:string;description:string;metric:string;metricLabel:string})=>ChartCard;
    theme:(element:HTMLElement)=>{accent:string;muted:string;font:string};
    render:(config:Record<string,unknown>,host:HTMLElement,renderer:ChartRenderer)=>unknown;
}
export interface ChartServices {title:string;baseName?:string;chartUi:ChartUi;renderer:ChartRenderer;}
export function meaningfulChartTitle(viewName:string,baseName:string,groupBy:string):string {
    const name=viewName.trim();if(name&&name.toLowerCase()!=='library chart')return name;
    const base=baseName.trim().replace(/\.base$/iu,'')||'Collection',property=groupBy.replace(/^(?:note|formula|file)\./u,'').trim()||'Status';return `${base} by ${property}`;
}
export interface ChartRenderHandle {destroy:()=>void;}
function resolvePalette(element:HTMLElement,ui:ChartUi):ChartPalette {
    const base=ui.theme(element),doc=element.ownerDocument;


    const series=['blue','green','orange','purple','cyan','yellow'],tokens=[...series,'red'];
    const probes=tokens.map(token=>{const probe=element.createSpan();probe.style.color=`var(--color-${token}, var(--text-muted))`;probe.hidden=true;return probe;});
    const colors=probes.map(probe=>doc.defaultView?.getComputedStyle(probe).color||base.muted);probes.forEach(probe=>probe.remove());
    return {...base,colors:colors.slice(0,series.length),status:Object.fromEntries(tokens.map((token,i)=>[token,colors[i]]))};
}
function renderChartTable(container:HTMLElement,model:ChartModel,measure:string,format:(n:number)=>string):ChartRenderHandle {
    const {splits,maximum,value}=model.table!;
    const table=container.createEl('table',{cls:'library-bases-chart-table'});
    const head=table.createEl('thead').createEl('tr');
    head.createEl('th',{text:model.options.groupBy,attr:{scope:'col'}});
    head.createEl('th',{text:model.options.measure==='count'?'Notes':measure,attr:{scope:'col',colspan:2}});
    const body=table.createEl('tbody'),size=100,total=model.keys.length*splits.length;
    let offset=0;
    const draw=()=>{
        body.replaceChildren();
        for(let index=offset;index<Math.min(offset+size,total);index++){
            const group=Math.floor(index/splits.length),split=splits[index%splits.length];
            const number=value(model.keys[group],split),row=body.createEl('tr');
            const label=row.createEl('th',{text:model.labels[group],attr:{scope:'row'}});
            if(split)label.createSpan({text:split});
            const plot=row.createEl('td',{attr:{'aria-hidden':'true'}});
            if(number!==null&&number>0)plot.createSpan({attr:{'aria-hidden':'true'}}).style.width=String(number/maximum*100)+'%';
            row.createEl('td',{text:number===null?'—':format(number)});
        }
    };
    draw();
    if(total<=size)return {destroy:()=>{}};
    const pager=container.createDiv({cls:'library-bases-chart-pages'});
    table.before(pager);
    const previous=pager.createEl('button',{text:'Previous'}),range=pager.createSpan({attr:{'aria-live':'polite'}}),next=pager.createEl('button',{text:'Next'});
    const update=()=>{
        previous.disabled=offset===0;next.disabled=offset+size>=total;
        range.textContent=format(offset+1)+'–'+format(Math.min(offset+size,total))+' of '+format(total);
    };
    previous.onclick=()=>{offset-=size;draw();update();};
    next.onclick=()=>{offset+=size;draw();update();};
    update();
    return {destroy:()=>{previous.onclick=next.onclick=null;}};
}
export function renderChart(container:HTMLElement,model:ChartModel,services?:ChartServices):ChartRenderHandle {
    container.replaceChildren();container.classList.add('library-chart');
    if(model.error||model.empty){container.createEl('p',{cls:'library-bases-state',text:model.error??'No data to chart. Check the filters and measure.'});return {destroy:()=>{}};}
    const format=(value:number)=>new Intl.NumberFormat(model.options.locale,{maximumFractionDigits:2}).format(value);
    const measure={count:'Count of notes',sum:`Sum of ${model.options.numberProperty}`,average:`Average of ${model.options.numberProperty}`}[model.options.measure];
    if(model.table)return renderChartTable(container,model,measure,format);
    if(!services)throw new Error('Missing chart services');
    const card=services.chartUi.card(container,{title:meaningfulChartTitle(services.title,services.baseName??'',model.options.groupBy),description:measure,metric:format(model.total),metricLabel:model.options.measure==='count'?'notes':model.options.numberProperty??''});
    // Shared card adds a redundant label; visible legend text supplies its name.
    card.legend.removeAttribute('aria-label');
    const palette=resolvePalette(card.element,services.chartUi),split=Boolean(model.options.splitBy);
    const items=split?model.series.map((series,index)=>({label:series.label,color:chartColor(series.key,index,palette,model.options.splitBy==='Status')})):model.labels.map((label,index)=>({label:`${label} ${format(model.series[0].values[index]??0)}`,color:chartColor(label,index,palette,model.options.groupBy==='Status')}));
    for(const item of items){const legend=card.legend.createSpan({cls:'jc-legend-item'});const swatch=legend.createSpan({cls:'jc-swatch'});swatch.style.backgroundColor=item.color;legend.createSpan({text:item.label});}
    card.readout.hidden=true;
    const config=createChartConfig(model,palette,(group,series)=>{
        const data=model.series[series],value=data?.values[group];if(!data||value==null)return;
        card.readout.hidden=false;card.readoutDay.textContent=model.labels[group];card.readoutValue.textContent=format(value);card.readoutDetail.textContent=split?data.label:measure;
    },container.getBoundingClientRect().width||container.clientWidth||640);
    const result=services.chartUi.render(config,card.host,services.renderer);
    return {destroy:()=>{const chart=result as {destroy?:()=>void}|null;if(chart&&typeof chart.destroy==='function')chart.destroy();}};
}
