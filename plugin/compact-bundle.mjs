import ts from 'typescript';
import esbuild from 'esbuild';

// Only these frequent direct calls use computed access. The receiver, getter, arguments and
// method stay in place. Never lift a function from an Obsidian or DOM instance.
const directCalls=new Set([
    'querySelector','querySelectorAll','addEventListener','removeEventListener','createDiv','createEl','createSpan',
    'getFileByPath','getFileCache','getAbstractFileByPath','getBoundingClientRect','setAttribute','removeAttribute',
    'register','registerEvent','getFirstLinkpathDest','contains','preventDefault','requestAnimationFrame',
    'startsWith','includes','toLowerCase','replace','localeCompare','addClass','removeClass',
]);

/** Pool repeated primitive string expressions after bundling. Declared keys, directives,
 * module specifiers and tagged-template raw text retain their original syntax. */
export function compactBundle(source, {poolProperties = false} = {}) {
    const file=ts.createSourceFile('bundle.js',source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.JS);
    if(file.parseDiagnostics.length)throw new Error('Cannot compact an invalid JavaScript bundle');
    const values=new Map();
    function visit(node) {
        // Change only the dot and an ordinary identifier. Keep the receiver in
        // place, including for setters, chained calls and references to super.
        if(ts.isPropertyAccessExpression(node)&&ts.isIdentifier(node.name)&&!node.questionDotToken) {
            const key=node.name.text,start=node.expression.end;
            const direct=ts.isCallExpression(node.parent)&&node.parent.expression===node&&!node.parent.questionDotToken;
            if((poolProperties||(direct&&directCalls.has(key)))&&source.slice(start,node.end)==='.'+key) {
                const uses=values.get(key)??[];
                uses.push({start,end:node.end,property:true});values.set(key,uses);
            }
        }
        if((ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node))&&node.text.length>=1) {
            const parent=node.parent;
            if(parent.name!==node&&parent.propertyName!==node&&!ts.isExpressionStatement(parent)&&!ts.isTaggedTemplateExpression(parent)&&parent.moduleSpecifier!==node) {
                const uses=values.get(node.text)??[];
                uses.push({start:node.getStart(file),end:node.end});values.set(node.text,uses);
            }
        }
        ts.forEachChild(node,visit);
    }
    visit(file);
    // Estimate a two-byte minified name. Its declaration also needs an equals sign and a separator.
    const nameBytes=2;
    const entries=[...values].filter(([text,uses])=>{
        if(uses.length<2)return false;
        const replacedBytes=uses.reduce((bytes,{start,end})=>bytes+Buffer.byteLength(source.slice(start,end)),0);
        const pooledBytes=Buffer.byteLength(JSON.stringify(text))+nameBytes*(uses.length+1)+2+2*uses.filter(use=>use.property).length;
        return replacedBytes>pooledBytes;
    });
    if(!entries.length)return {code:source,beforeBytes:Buffer.byteLength(source),afterBytes:Buffer.byteLength(source),strings:0,uses:0};
    let prefix='__folioPool';while(source.includes(prefix))prefix+='_';
    const edits=[];
    for(const [index,[,uses]]of entries.entries())for(const pos of uses)edits.push({...pos,text:pos.property?`[${prefix}${index}]`:` ${prefix}${index} `});
    const parts=[];
    let at=0;
    for(const edit of edits.sort((a,b)=>a.start-b.start)) {
        parts.push(source.slice(at,edit.start),edit.text);
        at=edit.end;
    }
    let code=parts.join('')+source.slice(at);
    let prologueEnd=0;
    for(const statement of file.statements) {
        if(!ts.isExpressionStatement(statement)||!ts.isStringLiteral(statement.expression))break;
        prologueEnd=statement.end;
    }
    const declarations='var '+entries.map(([text],index)=>prefix+index+'='+JSON.stringify(text)).join(',')+';';
    code=code.slice(0,prologueEnd)+'\n'+declarations+code.slice(prologueEnd);
    code=esbuild.transformSync(code,{format:'cjs',target:'es2022',minify:true,charset:'utf8',legalComments:'none'}).code;
    const beforeBytes=Buffer.byteLength(source),afterBytes=Buffer.byteLength(code);
    if(afterBytes>=beforeBytes)return {code:source,beforeBytes,afterBytes:beforeBytes,strings:0,uses:0};
    return {code,beforeBytes,afterBytes,strings:entries.length,uses:edits.length};
}
