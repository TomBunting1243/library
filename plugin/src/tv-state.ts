import type {TFile} from 'obsidian';







export interface TvStatePages {
 isPreview(file:TFile):boolean;
 previewIndex():Map<string,TFile>;
 sourceOf(file:TFile):TFile;
 fmOf(file:TFile):Record<string,unknown>;
 clean(value:unknown):string;
 isAired(episode:unknown):boolean;
}
export interface TvEpisode {note?:TFile|null;watched?:boolean;grade?:string;favorite?:boolean;watchedDate?:string;[key:string]:unknown}
export interface TvSeason<E extends TvEpisode=TvEpisode> {season?:unknown;episodes:E[];watched:number;total:number;done?:boolean;[key:string]:unknown}
export interface TvProgress<E extends TvEpisode=TvEpisode> {seasons:Array<TvSeason<E>>;watched:number;next?:(E&{season?:unknown})|null;[key:string]:unknown}

const own=(value:object,key:string):boolean=>Object.prototype.hasOwnProperty.call(value,key);

export function applyTvState<E extends TvEpisode>(episodes:E[],M:TvStatePages,context:TFile,index:Map<string,TFile>=M.previewIndex()):E[] {
 if(!M.isPreview(context))return episodes;
 return episodes.map(episode=>{
  const copy=episode.note&&index.get(M.sourceOf(episode.note).path);
  if(!copy)return episode;
  const front=M.fmOf(copy);
  const next:E={...episode};
  if(own(front,'Rating'))next.grade=M.clean(front.Rating);
  if(own(front,'Favorite'))next.favorite=front.Favorite===true;
  if(own(front,'Completed')||own(front,'Date Watched')){
   const date=M.clean(front['Date Watched']).slice(0,10);
   next.watched=front.Completed!==false&&Boolean(date||front.Completed===true);
   next.watchedDate=next.watched?date:'';
  }
  return next;
 });
}

export function tvProgress<E extends TvEpisode,P extends TvProgress<E>>(state:P,M:TvStatePages,context:TFile,index:Map<string,TFile>=M.previewIndex()):P {
 if(!M.isPreview(context))return state;
 const seasons=state.seasons.map(entry=>{
  const episodes=applyTvState(entry.episodes,M,context,index);
  const watched=episodes.length?episodes.filter(episode=>episode.watched).length:entry.watched;
  return {...entry,episodes,watched,done:entry.total>0&&watched>=entry.total};
 });
 const started=[...seasons].reverse().find(entry=>entry.watched>0&&!entry.done);
 const target=started??seasons.find(entry=>!entry.done);
 const candidate=target?.episodes.find(episode=>!episode.watched&&M.isAired(episode));
 return {
  ...state,
  seasons,
  watched:seasons.length?seasons.reduce((sum,entry)=>sum+entry.watched,0):state.watched,
  next:candidate&&target?{...candidate,season:target.season}:null,
 };
}
