const CANON: Array<[RegExp,string]>=[[/^(?:20th|twentieth) century[- ]fox/i,'20th Century Fox'],[/^warner bros\.?(?: pictures)?$/i,'Warner Bros. Pictures'],[/^buena vista(?: pictures)?(?: distribution)?$/i,'Buena Vista Pictures Distribution'],[/^rko(?: radio)?(?: pictures)?$/i,'RKO Radio Pictures'],[/^miramax(?: films)?$/i,'Miramax'],[/^lions ?gate(?: films)?$/i,'Lionsgate'],[/^universal(?: pictures)?$/i,'Universal Pictures'],[/^paramount(?: pictures)?$/i,'Paramount Pictures'],[/^columbia(?: pictures)?$/i,'Columbia Pictures'],[/^(?:mgm|metro-goldwyn-mayer)$/i,'Metro-Goldwyn-Mayer'],[/^dreamworks(?: pictures| distribution(?:,? llc)?)?$/i,'DreamWorks Pictures'],[/^walt disney studios(?: motion pictures)?$/i,'Walt Disney Studios Motion Pictures'],[/^united artists$/i,'United Artists']];
const US=/United States|U\.S\.|\bUS\b|North America/i;
function entries(raw: string){let s=raw.replace(/<!--[\s\S]*?-->/g,'').replace(/<\/?small>/gi,'').replace(/<ref[^>]*\/>/gi,'').replace(/<ref[\s\S]*?<\/ref>/gi,'');
 for(let i=0;i<4;i++)s=s.replace(/\{\{\s*(?:efn|refn|sfn|r|cite[^|]*|citation needed|cn)\b[^{}]*\}\}/gi,'');
 s=s.replace(/\{\{\s*(?:ill|interlanguage link)\s*\|([^{}]*)\}\}/gi,(_m: string,a: string)=>{const p=a.split('|');const n=p.find(x=>/^3=/.test(x.trim()));return n?n.trim().slice(2):p[0];}).replace(/\{\{\s*nowrap\s*\|([^{}]*)\}\}/gi,'$1');
 s=s.replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g,'$1').replace(/'{2,}/g,'').replace(/&nbsp;/g,' ');
 s=s.replace(/\{\{\s*(?:plainlist|plain list|ubl|unbulleted list|flatlist|flat list|hlist)\s*\|?/gi,'').replace(/\}\}/g,'').replace(/<br\s*\/?>/gi,'\n').replace(/^\s*\*\s*/gm,'');
 const out: Array<{name:string;tag:string}>=[];for(const part of s.split(/\n|\|/)){const t=part.trim();if(!t)continue;const m=/^(.*?)\s*(\(.*)?$/.exec(t);if(!m)continue;out.push({name:(m[1]||'').replace(/[,;]$/,'').trim(),tag:m[2]||''});}return out;}
function pick(raw: string){const e=entries(raw).filter(x=>x.name);if(!e.length)return {v:null,why:'empty'};const c=e.find(x=>US.test(x.tag))||e[0];let n=c.name;const k=CANON.find(([r])=>r.test(n));if(k)n=k[1];if(n.length>60||/[{}[\]|=<>]/.test(n))return {v:null,why:'review',n};return {v:n};}

/** First infobox only; nested templates cannot terminate a field. */
export function distributorField(wikitext: string): string | null {
 const text=wikitext.replace(/<!--[\s\S]*?-->/g,'');
 const start=/{{\s*Infobox\b/i.exec(text);if(!start)return null;
 const field=/^{{\s*Infobox television\b/i.test(text.slice(start.index))?'network':'distributor';
 let depth=0,from=-1;
 for(let i=start.index;i<text.length;i++){
  const pair=text.slice(i,i+2);
  if(pair==='{{'){depth++;i++;continue;}
  if(pair==='}}'){if(--depth===0)return from<0?null:text.slice(from,i).trim();i++;continue;}
  if(depth===1&&text[i]==='|'){
   const m=/^\|\s*([a-z_ ]+)\s*=/i.exec(text.slice(i));if(!m)continue;
   if(from>=0)return text.slice(from,i).trim();if(m[1].trim().toLowerCase()===field){from=i+m[0].length;i=from-1;}
  }
 }
 return from<0?null:text.slice(from).trim();
}
export function pickDistributor(wikitext: string): {value:string}|{value:null;why:'none'|'review';text?:string} {
 const raw=distributorField(wikitext);if(!raw)return {value:null,why:'none'};
 const result=pick(raw);return result.v?{value:result.v}:result.why==='review'?{value:null,why:'review',text:result.n}:{value:null,why:'none'};
}
