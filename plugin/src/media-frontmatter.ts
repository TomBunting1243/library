import {parseYaml,stringifyYaml} from 'obsidian';
import {keepBom, withoutBom} from './note-bom';
export interface MediaYamlApi {parseYaml:(text:string)=>unknown;stringifyYaml:(value:unknown)=>string;}
/** Concrete tokens distinguish real comments from quoted and block-scalar text. */
import {Parser,type CST} from 'yaml';
function mediaSyntax(source:string):{comments:Map<number,string>;scalars:Array<[number,number]>}{
 const comments=new Map<number,string>(),scalars:Array<[number,number]>=[];
 const visit=(token:CST.Token):void=>{
  if(token.type==='error'||token.type==='flow-error-end')throw Error('Media frontmatter ranges need review');
  if(token.type==='comment')comments.set(token.offset,token.source);
  if(token.type==='scalar'||token.type==='single-quoted-scalar'||token.type==='double-quoted-scalar')scalars.push([token.offset,token.offset+token.source.length]);
  if(token.type==='block-scalar'){
   const end=token.props.at(-1);if(!end||!('source' in end))throw Error('Media frontmatter ranges need review');
   const start=end.offset+end.source.length;scalars.push([start,start+token.source.length]);
  }
  if('start' in token){if(Array.isArray(token.start))token.start.forEach(visit);else visit(token.start);}
  if('value' in token&&token.value)visit(token.value);
  if('items' in token)for(const item of token.items){item.start.forEach(visit);if(item.key)visit(item.key);item.sep?.forEach(visit);if(item.value)visit(item.value);}
  if('props' in token)token.props.forEach(visit);
  if('end' in token)token.end?.forEach(visit);
 };
 for(const token of new Parser().parse(source))visit(token);
 return {comments,scalars};
}
function mediaMappingKey(line:string,api:MediaYamlApi):string|null{if(!line||/^\s|^#/u.test(line))return null;let quote='';for(let i=0;i<line.length;i++){const c=line[i];if(quote==='"'&&c==='\\'){i++;continue;}if(quote==="'"&&c==="'"&&line[i+1]==="'"){i++;continue;}if(quote){if(c===quote)quote='';continue;}if(c==='"'||c==="'"){quote=c;continue;}if(c===':'&&(i===line.length-1||/\s/u.test(line[i+1]))){const key=line.slice(0,i);if(!key||/^[?{[&*!]/u.test(key))return null;const parsed=api.parseYaml(key+': null');if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).length!==1)return null;return Object.keys(parsed)[0];}}return null;}
function mediaValueEqual(a:unknown,b:unknown):boolean{try{return JSON.stringify(a)===JSON.stringify(b);}catch{throw Error('Media frontmatter aliases need review.');}}
function mediaMapEqual(a:Record<string,unknown>,b:Record<string,unknown>):boolean{const keys=Object.keys(a).sort(),other=Object.keys(b).sort();return JSON.stringify(keys)===JSON.stringify(other)&&keys.every(key=>mediaValueEqual(a[key],b[key]));}
export function splitMediaFrontmatter(content:string,api:MediaYamlApi={parseYaml,stringifyYaml}):{fm:Record<string,unknown>;body:string}{const front=/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);if(!front)throw Error('Media frontmatter unavailable');const fm=front[1].replace(/^[ \t]*#.*$/gmu,'').trim()?api.parseYaml(front[1]):{};if(!fm||typeof fm!=='object'||Array.isArray(fm))throw Error('Media frontmatter needs review');return {fm:fm as Record<string,unknown>,body:content.slice(front[0].length)};}
/**
 * Preserve unchanged top-level YAML pairs byte-for-byte, including custom values,
 * quoting, flow/block syntax and comments. Rewrite only changed/removed pairs and
 * append new pairs. Comments from changed pairs survive as comments. Ambiguous
 * root maps, duplicate keys, cycles or changed anchor dependencies refuse writes.
 */
export function preserveMediaFrontmatter(content:string,next:Record<string,unknown>,body:string,api:MediaYamlApi={parseYaml,stringifyYaml}):string{
 next=Object.fromEntries(Object.entries(next).filter(([,value])=>value!==undefined));const front=/^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/u.exec(content);if(!front)throw Error('Media frontmatter unavailable');const previous=front[2].replace(/^[ \t]*#.*$/gmu,'').trim()?api.parseYaml(front[2]):{};if(!previous||typeof previous!=='object'||Array.isArray(previous))throw Error('Media frontmatter needs review');const before=previous as Record<string,unknown>,nl=front[1].includes('\r\n')?'\r\n':'\n',separator=front[3].startsWith('\r\n')?'\r\n':'\n',source=front[2]+separator,lines=source.match(/[^\n]*\n|[^\n]+$/gu)??[],entries:Array<{key:string;index:number}>=[];let offset=0;
 for(const line of lines){const key=mediaMappingKey(line.replace(/\r?\n$/u,''),api);if(key!==null)entries.push({key,index:offset});offset+=line.length;}
 if(new Set(entries.map(e=>e.key)).size!==entries.length||!mediaMapEqual(Object.fromEntries(entries.map(e=>[e.key,before[e.key]])),before))throw Error('Media frontmatter mapping needs review');
 const syntax=mediaSyntax(source);
 let yaml=source.slice(0,entries[0]?.index??source.length);const seen=new Set<string>();
 for(const [i,entry]of entries.entries()){const raw=source.slice(entry.index,entries[i+1]?.index??source.length);seen.add(entry.key);if(Object.hasOwn(next,entry.key)&&mediaValueEqual(before[entry.key],next[entry.key])){yaml+=raw;continue;}
  const blockLines=raw.match(/[^\n]*\n|[^\n]+$/gu)??[],comments:string[]=[];let inline='',lineOffset=entry.index;
  for(const [lineIndex,line]of blockLines.entries()){
   const comment=[...syntax.comments].find(([at])=>at>=lineOffset&&at<lineOffset+line.length);
   if(comment){const [at,text]=comment,prefix=source.slice(lineOffset,at);
    if(lineIndex===0)inline=text;
    else comments.push(prefix.trim()?text+nl:line);
   }else if(/^\s*$/u.test(line)&&!syntax.scalars.some(([start,end])=>lineOffset>=start&&lineOffset<end))comments.push(line);
   lineOffset+=line.length;
  }
  if(Object.hasOwn(next,entry.key)){let replacement=api.stringifyYaml({[entry.key]:next[entry.key]}).replace(/\r?\n/gu,nl);if(!replacement.endsWith(nl))replacement+=nl;if(inline){const at=replacement.indexOf(nl);replacement=replacement.slice(0,at)+' '+inline+replacement.slice(at);}yaml+=replacement;}else if(inline)yaml+=inline+nl;
  yaml+=comments.join('');
 }
 for(const [key,value]of Object.entries(next))if(!seen.has(key)){let addition=api.stringifyYaml({[key]:value}).replace(/\r?\n/gu,nl);if(!addition.endsWith(nl))addition+=nl;yaml+=addition;}
 let actual:unknown;try{actual=yaml.replace(/^[ \t]*#.*$/gmu,'').trim()?api.parseYaml(yaml):{};}catch{throw Error('Media frontmatter references need review');}if(!actual||typeof actual!=='object'||Array.isArray(actual)||!mediaMapEqual(actual as Record<string,unknown>,next))throw Error('Media frontmatter references need review');return front[1]+(yaml||nl)+front[3].slice(separator.length)+body;
}
/**
 * Obsidian's processFrontMatter contract (edit the parsed properties in place) with preserveMediaFrontmatter's bytes:
 * only the keys the edit changes are rewritten; every other byte, a byte-order mark and line endings included, stays.
 * A note with no properties, or an empty `---`/`---` block, gains a new block in the note's own line ending.
 * An edit that changes nothing returns the content unchanged. Anything the careful writer cannot place refuses.
 */
export function editMediaFrontmatter(content:string,edit:(fm:Record<string,unknown>)=>void,api:MediaYamlApi={parseYaml,stringifyYaml}):string{
 const empty=/^(\uFEFF?)---(\r?\n)---(\r?\n|$)/u.exec(content);
 if(!empty&&/^\uFEFF?---/u.test(content)){const {fm,body}=splitMediaFrontmatter(content,api);edit(fm);return preserveMediaFrontmatter(content,fm,body,api);}
 const fm:Record<string,unknown>={};edit(fm);const added=Object.entries(fm).filter(([,value])=>value!==undefined);if(!added.length)return content;
 const bom=content.startsWith('\uFEFF')?'\uFEFF':'',nl=empty?empty[2]:content.includes('\r\n')?'\r\n':'\n';
 let yaml=api.stringifyYaml(Object.fromEntries(added)).replace(/\r?\n/gu,nl);if(!yaml.endsWith(nl))yaml+=nl;
 return empty?bom+'---'+nl+yaml+'---'+empty[3]+content.slice(empty[0].length):bom+'---'+nl+yaml+'---'+nl+content.slice(bom.length);
}

export function playlistMembershipText(before: string, playlists: unknown): string {
    const content = withoutBom(before), {fm, body} = splitMediaFrontmatter(content);
    return keepBom(before, preserveMediaFrontmatter(content, {...fm, Playlists: playlists}, body));
}
