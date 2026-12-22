import {pickDistributor} from './distributor-parse';
import {wikipediaRequest} from './wikipedia-request';
type Request=(url:string)=>Promise<unknown>;
export async function lookupDistributor(wikidataId: string, request: Request=wikipediaRequest): Promise<string|undefined> {
 if(!/^Q[1-9]\d*$/u.test(wikidataId))return;
 const read=(host:string,params:Record<string,string>)=>request('https://'+host+'/w/api.php?'+new URLSearchParams({format:'json',origin:'*',...params}).toString());
 const entity=await read('www.wikidata.org',{action:'wbgetentities',ids:wikidataId,props:'sitelinks'}) as {entities?:Record<string,{sitelinks?:{enwiki?:{title?:string}}}>};
 const title=entity.entities?.[wikidataId]?.sitelinks?.enwiki?.title;if(!title)return;
 const data=await read('en.wikipedia.org',{action:'query',titles:title,prop:'revisions',rvprop:'content',rvslots:'main',formatversion:'2',maxlag:'5',redirects:'1'}) as {query?:{pages?:Array<{revisions?:Array<{slots?:{main?:{content?:string}}}>}>}};
 const text=data.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content;
 return text?pickDistributor(text).value??undefined:undefined;
}
