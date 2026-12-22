import type {TmdbDetails,TmdbSeason} from './providers/types';
import {renderTvShow,renderTvSeason,seriesFileBase,type TvRenderMeta,type TvRenderSeason,type TvSeasonSummary} from './tv-render';
import {TV_PREVIEW_ROOT,validateTvDate,type TvWritePlan} from './tv-writer';
export interface TvDetails extends TmdbDetails {last_air_date?:string;status?:string;networks?:Array<{name:string}>;created_by?:Array<{name:string}>;seasons?:Array<TvRenderSeason&{id:number;name:string;episode_count:number}>;}
export interface TvReplay {details:TvDetails;seasons:TmdbSeason[];}
export interface TvImportOptions {status:string;today:string;root?:string;queuePosition?:number;completed?:{grade:string;date:string};includeSpecials?:boolean;}
/** Pure plan: fetch every required season before the first folder or note can be written. */
export function planTvImport(replay:TvReplay,options:TvImportOptions):TvWritePlan {
 const {details}=replay;if(!Number.isSafeInteger(details.id)||details.id<=0||!details.name)throw new Error('TMDB returned an invalid show');validateTvDate(options.today);
 if(options.status==='Completed'&&!options.completed)throw new Error('Choose a grade');
 const allSeasons=(details.seasons??[]).filter(s=>s.season_number>0||options.includeSpecials&&s.season_number===0).sort((a,b)=>a.season_number-b.season_number);
 if(!allSeasons.length)throw new Error('TMDB returned no seasons');
 const byNumber=new Map(replay.seasons.map(s=>[s.season_number,s]));
 for(const season of allSeasons){const captured=byNumber.get(season.season_number);if(!captured||!Array.isArray(captured.episodes))throw new Error(`TMDB returned no Season ${season.season_number}`);}
 const year=String(details.first_air_date??'').slice(0,4),name=seriesFileBase(details.name),base=name+(year?' ('+year+')':''),folder=(options.root??TV_PREVIEW_ROOT)+'/'+base,showPath=folder+'/'+base+'.md',showLink=showPath.slice(0,-3);
 if(!name||/[\r\n]/u.test(details.name))throw new Error('TMDB returned an invalid show title');
 const show={id:details.id,name:details.name,overview:details.overview??'',poster:details.poster_path?'https://image.tmdb.org/t/p/w500'+details.poster_path:'',backdrop:details.backdrop_path?'https://image.tmdb.org/t/p/w780'+details.backdrop_path:''};
 const meta:TvRenderMeta={firstAired:details.first_air_date??'',lastAired:details.last_air_date??'',network:details.networks?.[0]?.name??'Unknown',creators:(details.created_by??[]).map(p=>p.name),genres:details.genres?.length?details.genres.map(g=>g.name):['TV'],totalSeasons:details.number_of_seasons||'',totalEpisodes:details.number_of_episodes||'',airingStatus:details.status??'Unknown'};
 const seasonSummaries:TvSeasonSummary[]=allSeasons.map(s=>({number:s.season_number,linkPath:folder+'/'+details.name+' (Season '+s.season_number+')/'+details.name+' (Season '+s.season_number+')',poster:s.poster_path?'https://image.tmdb.org/t/p/w342'+s.poster_path:show.poster,year:s.air_date?.slice(0,4)||'TBA',episodes:s.episode_count??0,overview:String(s.overview||'No overview available.').replace(/\r?\n/gu,' ').replace(/\|/gu,'\\|').trim()}));
 const documents=allSeasons.map((season,i)=>({path:seasonSummaries[i].linkPath+'.md',content:renderTvSeason({show,showNoteLinkPath:showLink,season,seasonDetails:byNumber.get(season.season_number),totalSeasons:meta.totalSeasons,meta,targetStatus:options.status})}));
 documents.push({path:showPath,content:renderTvShow({show,meta,details,status:options.status,today:options.today,queuePosition:options.queuePosition,completed:options.completed?{rating:options.completed.grade,date:options.completed.date}:undefined,seasonSummaries})});
 return {documents,changes:documents.map(d=>({group:'New',label:d.path.split('/').pop()!.slice(0,-3)})),label:`${details.name} → ${options.status}`};
}
export async function fetchTvReplay(provider:{details(kind:'tv',id:number):Promise<TmdbDetails>;season(id:number,n:number):Promise<TmdbSeason>},id:number,progress?:(n:number,total:number)=>void):Promise<TvReplay>{
 const details=await provider.details('tv',id) as TvDetails,seasons:TmdbSeason[]=[];const summaries=(details.seasons??[]).filter(s=>s.season_number>0);
 // Bounded sequential fetches share the provider cache and do not flood TMDB on a long-running show.
 for(const [i,season]of summaries.entries()){progress?.(i+1,summaries.length);seasons.push(await provider.season(id,season.season_number));}
 return {details,seasons};
}
