import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';

// Use the operating system compressor for byte comparisons across Node distributions.
// Development builds need only Node. The release check also needs Python 3.
function compressPayload(code) {
    if (process.env.LIBRARY_SYSTEM_ZLIB !== '1') return deflateSync(code, {level: 9});
    // Read an exact byte count. Some hosts keep the input pipe open during a synchronous build.
    const input = Buffer.from(code);
    const compress = [
        'import sys, zlib',
        'length = int(sys.argv[1])',
        'data = sys.stdin.buffer.read(length)',
        'if len(data) != length: raise EOFError("Incomplete bundle input")',
        'sys.stdout.buffer.write(zlib.compress(data, 9))',
    ].join('\n');
    return execFileSync('python3', ['-c', compress, String(input.length)],
        {input, maxBuffer: 16 * 1024 * 1024, timeout: 30000});
}
import {transform} from 'esbuild';
import ts from 'typescript';

// Z85 uses only ASCII characters that need no escaping in a JS string literal.
// One padding digit precedes the data and five digits encode its CRC-32.
const PAYLOAD_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#';
let payloadDigits, payloadCrcTable;

function payloadChecksum(bytes) {
    if (!payloadCrcTable) {
        payloadCrcTable = new Uint32Array(256);
        for (let i = 0; i < payloadCrcTable.length; i++) {
            let value = i;
            for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
            payloadCrcTable[i] = value;
        }
    }
    let crc = 0xffffffff;
    for (const byte of bytes) crc = (crc >>> 8) ^ payloadCrcTable[(crc ^ byte) & 255];
    return (crc ^ 0xffffffff) >>> 0;
}

function encodeWord(word) {
    let encoded = '';
    for (let i = 0; i < 5; i++) {
        encoded = PAYLOAD_ALPHABET[word % 85] + encoded;
        word = Math.floor(word / 85);
    }
    return encoded;
}

export function encodeLazyPayload(bytes) {
    let encoded = String((4 - bytes.length % 4) % 4);
    for (let at = 0; at < bytes.length; at += 4) {
        const word = bytes[at] * 16777216 + (bytes[at + 1] ?? 0) * 65536
            + (bytes[at + 2] ?? 0) * 256 + (bytes[at + 3] ?? 0);
        encoded += encodeWord(word);
    }
    return encoded + encodeWord(payloadChecksum(bytes));
}

function decodeWord(packed, at) {
    let word = 0;
    for (let i = 0; i < 5; i++) {
        const digit = payloadDigits[packed.charCodeAt(at + i)];
        if (digit === undefined || digit === 255) throw Error('Library: invalid lazy payload');
        word = word * 85 + digit;
    }
    if (word > 0xffffffff) throw Error('Library: invalid lazy payload');
    return word;
}

export function decodeLazyPayload(packed) {
    if (typeof packed !== 'string') throw Error('Library: invalid lazy payload');
    const end = packed.length - 5;
    const padding = packed.charCodeAt(0) - 48;
    const words = (end - 1) / 5;
    if (end < 1 || !Number.isInteger(words) || !(padding >= 0 && padding <= 3) || padding > words * 4) {
        throw Error('Library: invalid lazy payload');
    }
    if (!payloadDigits) {
        payloadDigits = new Uint8Array(128).fill(255);
        for (let i = 0; i < PAYLOAD_ALPHABET.length; i++) payloadDigits[PAYLOAD_ALPHABET.charCodeAt(i)] = i;
    }
    const bytes = new Uint8Array(words * 4 - padding);
    for (let at = 1, out = 0; at < end; at += 5) {
        const word = decodeWord(packed, at);
        if (at + 5 === end && word % 256 ** padding !== 0) throw Error('Library: invalid lazy payload');
        // Indexed writes beyond the last byte are ignored for the zero-padded word.
        bytes[out++] = word >>> 24;
        bytes[out++] = word >>> 16;
        bytes[out++] = word >>> 8;
        bytes[out++] = word;
    }
    if (payloadChecksum(bytes) !== decodeWord(packed, end)) throw Error('Library: invalid lazy payload checksum');
    return bytes;
}

const copyHelperName = '__folioCopyProperties';
// Match only esbuild's four-argument copy helper. These are its four local
// parameters, the loop variable, then names, hasOwn, define and descriptor.
// Keep the original arrow and all capture reads inside the originating factory.
const copyLoop = /^\(([\w$]+),([\w$]+),([\w$]+),([\w$]+)\)=>\{if\(\2&&typeof \2=="object"\|\|typeof \2=="function"\)for\(let ([\w$]+) of ([\w$]+)\(\2\)\)!([\w$]+)\.call\(\1,\5\)&&\5!==\3&&([\w$]+)\(\1,\5,\{get:\(\)=>\2\[\5\],enumerable:!\(\4=([\w$]+)\(\2,\5\)\)\|\|\4\.enumerable\}\);return \1\}$/u;
const copyBuiltins = ['Object.getOwnPropertyNames','Object.prototype.hasOwnProperty','Object.defineProperty','Object.getOwnPropertyDescriptor'];

function copyBody(declarations, source) {
    const captures = new Map();
    for (const {name, initializer} of declarations) {
        if (!ts.isIdentifier(name) || !initializer) continue;
        const text = initializer.getText(source);
        if (!ts.isArrowFunction(initializer)) {
            captures.set(name.text, text);
            continue;
        }
        const match = copyLoop.exec(text);
        if (!match || new Set(match.slice(1)).size !== 9) continue;
        if (!copyBuiltins.every((builtin, index) => captures.get(match[6 + index]) === builtin)) continue;
        const args = [...match.slice(1, 5), ...match.slice(6)].join(',');
        const body = initializer.body;
        return {
            helper: 'function ' + copyHelperName + '(' + args + ')' + body.getText(source) + '\n',
            edit: {start: body.getStart(source), end: body.end, text: copyHelperName + '(' + args + ')'},
        };
    }
}

const exportHelperName = '__folioDefineExports';
const exportLoop = /^\(([\w$]+),([\w$]+)\)=>\{for\(var ([\w$]+) in \2\)([\w$]+)\(\1,\3,\{get:\2\[\3\],enumerable:!0\}\)\}$/u;

/** Esbuild emits the same export-getter loop in every eager CommonJS factory. */
function shareEagerExportLoops(code) {
    if (code.includes(exportHelperName)) return code;
    const source = ts.createSourceFile('packed.js', code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    const first = source.statements[0];
    if (source.parseDiagnostics.length || !first || !ts.isVariableStatement(first)) return code;
    const {name, initializer: factories} = first.declarationList.declarations[0];
    if (!ts.isIdentifier(name) || name.text !== '__folioFactories' || !factories || !ts.isObjectLiteralExpression(factories)) return code;

    const edits = [], sharedCopies = [];
    for (const factory of factories.properties) {
        if (!ts.isPropertyAssignment(factory) || !ts.isFunctionExpression(factory.initializer)) continue;
        const {body} = factory.initializer;
        const prologue = body.statements[0];
        if (!prologue || !ts.isVariableStatement(prologue)) continue;
        const declarations = prologue.declarationList.declarations;
        const copy = copyBody(declarations, source);
        if (copy && !/\b(?:eval|with)\b/u.test(body.getText(source))) sharedCopies.push(copy);
        for (const [index, declaration] of declarations.entries()) {
            const next = declarations[index + 1];
            if (!next || !ts.isIdentifier(declaration.name) || !declaration.initializer ||
                !ts.isArrowFunction(declaration.initializer)) continue;
            const match = exportLoop.exec(declaration.initializer.getText(source));
            if (!match || new Set(match.slice(1)).size !== 4) continue;
            const define = declarations.slice(0, index).find(item => ts.isIdentifier(item.name) &&
                item.name.text === match[4] && item.initializer?.getText(source) === 'Object.defineProperty');
            if (!define) continue;

            const references = [];
            let safe = true;
            const scan = node => {
                if (ts.isWithStatement(node)) safe = false;
                if (ts.isIdentifier(node)) {
                    if (node.text === 'eval') safe = false;
                    if (node.text === declaration.name.text && node !== declaration.name) references.push(node);
                    if (node.text === match[4] && node !== define.name &&
                        (!ts.isCallExpression(node.parent) || node.parent.expression !== node)) safe = false;
                }
                if (safe) ts.forEachChild(node, scan);
            };
            scan(body);
            if (!safe || references.length !== 1) continue;
            const [use] = references, call = use.parent;
            if (!ts.isCallExpression(call) || call.expression !== use || call.arguments.length !== 2) continue;
            let statement = call.parent;
            while (ts.isBinaryExpression(statement) && statement.operatorToken.kind === ts.SyntaxKind.CommaToken) {
                statement = statement.parent;
            }
            if (!ts.isExpressionStatement(statement) || statement.parent !== body || call.getStart(source) < prologue.end) continue;

            // Keep the original capture of defineProperty in this factory, and only replace its direct export call.
            edits.push({start: declaration.getStart(source), end: next.getStart(source), text: ''});
            edits.push({start: use.getStart(source), end: call.arguments[0].getStart(source),
                text: exportHelperName + '(' + match[4] + ','});
            break;
        }
    }
    const shareExports = edits.length > 0;
    const shareCopies = sharedCopies.length > 1 && !code.includes(copyHelperName);
    if (!shareExports && !shareCopies) return code;
    const parts = [];
    if (shareCopies) {
        parts.push(sharedCopies[0].helper);
        for (const copy of sharedCopies) edits.push(copy.edit);
    }
    if (shareExports) parts.push('function ' + exportHelperName + '(define,target,entries){for(var key in entries)define(target,key,{get:entries[key],enumerable:true})}\n');
    let last = 0;
    for (const edit of edits.sort((a, b) => a.start - b.start)) {
        parts.push(code.slice(last, edit.start), edit.text);
        last = edit.end;
    }
    parts.push(code.slice(last));
    return parts.join('');
}

// These are the only modules resolved by the host, including inside lazy factories.
const hostModules = ['obsidian', '@codemirror/view', '@codemirror/state', '@codemirror/language'];

// Only rewrite actual dependency specifiers. A path in a user's example, a
// property key or a regular expression must remain byte-for-byte the same.
function linkSplit(source, name, imports, ids) {
    const ast = ts.createSourceFile(name, source, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
    if (ast.parseDiagnostics.length) throw Error(`Invalid split module: ${name}`);
    const remaining = imports.filter(row => !row.external);
    const edits = [];
    function link(node, kind, whole = node) {
        if (!ts.isStringLiteral(node)) throw Error(`Unsupported import in ${name}`);
        const local = path.posix.join(path.posix.dirname(name), node.text);
        const index = remaining.findIndex(row => row.kind === kind && row.path === local);
        if (index === -1) {
            if (kind === 'import-statement' && imports.some(row => row.external && row.kind === kind && row.path === node.text)) return;
            throw Error(`Unpacked import in ${name}: ${node.text}`);
        }
        if (!ids.has(local)) throw Error(`Missing split import: ${local}`);
        remaining.splice(index, 1);
        const moduleId = JSON.stringify(ids.get(local));
        edits.push({start: whole.getStart(ast), end: whole.end, text: whole === node ? moduleId : `__folioImport(${moduleId})`});
    }
    function walk(node) {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
            link(node.moduleSpecifier, 'import-statement');
        } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            if (node.arguments.length !== 1) throw Error(`Unsupported dynamic import in ${name}`);
            link(node.arguments[0], 'dynamic-import', node);
        } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
            const [target] = node.arguments;
            if (node.arguments.length !== 1 || !ts.isStringLiteral(target) ||
                !imports.some(row => row.external && row.kind === 'require-call' && row.path === target.text)) {
                throw Error(`Unpacked require in ${name}`);
            }
        } else ts.forEachChild(node, walk);
    }
    walk(ast);
    if (remaining.length) throw Error(`Missing import in ${name}: ${remaining[0].path}`);
    const parts = [];
    let at = 0;
    for (const edit of edits) {
        parts.push(source.slice(at, edit.start), edit.text);
        at = edit.end;
    }
    return parts.join('') + source.slice(at);
}

// esbuild owns the module graph and shared bindings. Only outputs unreachable through
// main's static imports are compressed; startup never needs the decompressor.
export async function packLazyBundle(result, {entry = 'dist/main.js', minify = true} = {}) {
    const outputs = result.metafile.outputs;
    if (!outputs[entry]) throw Error('Missing startup entry');
    // Files never leave the bundle. Retain the original filename in the proof,
    // and use the split output order for compact, unambiguous local imports.
    const ids = new Map(Object.keys(outputs).map((name, index) =>
        [name, './' + (minify ? index : path.posix.basename(name))]));
    const keys = new Set(ids.values());
    if (keys.size !== ids.size) throw Error('Split filename collision');
    const externalImports = new Map();
    for (const [name, output] of Object.entries(outputs)) for (const row of output.imports) {
        if (!row.external) {
            if (!ids.has(row.path)) throw Error(`Missing split dependency in ${name}: ${row.path}`);
            continue;
        }
        if (keys.has(row.path)) throw Error(`External import collision: ${row.path}`);
        if (!hostModules.includes(row.path) || !['import-statement', 'require-call'].includes(row.kind)) {
            throw Error(`Unsupported host import in ${name}: ${row.path} (${row.kind})`);
        }
        externalImports.set(row.kind + ':' + row.path, row);
    }
    const id = name => ids.get(name);
    const dependencies = name => outputs[name].imports.filter(row => !row.external && row.kind === 'import-statement').map(row => row.path);
    const eager = new Set();
    const visit = name => {
        if (eager.has(name)) return;
        if (!outputs[name]) throw Error(`Missing split dependency: ${name}`);
        eager.add(name);
        dependencies(name).forEach(visit);
    };
    visit(entry);
    const files = new Map(result.outputFiles.map(file => [path.basename(file.path), file.text]));
    if (files.size !== result.outputFiles.length) throw Error('Split filename collision');
    const factories = [], payloads = {}, graph = {}, sizes = [];
    for (const [name, output] of Object.entries(outputs)) {
        const source = files.get(path.posix.basename(name));
        if (source === undefined || !name.endsWith('.js')) throw Error(`Unexpected split output: ${name}`);
        const rewritten = linkSplit(source, name, output.imports, ids);
        const {code} = await transform(rewritten, {format: 'cjs', platform: 'browser', target: 'es2022', minify, charset: 'utf8'});
        graph[id(name)] = dependencies(name).map(id);
        const packed = eager.has(name) ? null : encodeLazyPayload(compressPayload(code));
        if (packed === null) factories.push(`${JSON.stringify(id(name))}:function(module,exports,require,__folioImport){${code}\n}`);
        else payloads[id(name)] = packed;
        const hostImports = [...new Set(output.imports.filter(row => row.external).map(row => row.path))].sort();
        sizes.push({file: name, hostImports, runtimeId: id(name), startup: packed === null, splitBytes: Buffer.byteLength(source), factoryBytes: Buffer.byteLength(code), storedBytes: packed === null ? Buffer.byteLength(code) : packed.length});
    }
    const runtime = `
const __folioFactories={${factories.join(',\n')}};
const __folioPacked=${JSON.stringify(payloads)};
const __folioGraph=${JSON.stringify(graph)};
const __folioCache=Object.create(null),__folioCompiling=new Map(),__folioPending=new Map();
const PAYLOAD_ALPHABET=${JSON.stringify(PAYLOAD_ALPHABET)};
let payloadDigits,payloadCrcTable;
${payloadChecksum}
${decodeWord}
${decodeLazyPayload}
function __folioRequire(name){
    if(!Object.hasOwn(__folioGraph,name)){
        if(!${JSON.stringify(hostModules)}.includes(name))throw Error('Library: unknown host module');
        return require(name);
    }
    if(Object.hasOwn(__folioCache,name))return __folioCache[name].exports;
    const factory=__folioFactories[name];
    if(!factory)throw Error('Library: lazy dependency is not ready: '+name);
    const mod={exports:{}};__folioCache[name]=mod;
    try{factory(mod,mod.exports,__folioRequire,__folioImport);return mod.exports;}
    catch(error){delete __folioCache[name];throw error;}
}
async function __folioCompile(name){
    if(Object.hasOwn(__folioFactories,name))return;
    if(__folioCompiling.has(name))return __folioCompiling.get(name);
    const work=(async()=>{
        if(typeof DecompressionStream!=='function'||typeof Blob!=='function'||typeof Blob.prototype.stream!=='function'||typeof Response!=='function')
            throw Error('Library: lazy module decompression unavailable');
        const bytes=decodeLazyPayload(__folioPacked[name]);
        const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
        const code=await new Response(stream).text();
        __folioFactories[name]=new Function('module','exports','require','__folioImport',code);
    })();
    __folioCompiling.set(name,work);
    try{await work;}finally{__folioCompiling.delete(name);}
}
function __folioImport(name){
    if(!Object.hasOwn(__folioGraph,name))return Promise.reject(Error('Library: unknown lazy module'));
    if(__folioPending.has(name))return __folioPending.get(name);
    const needed=new Set();
    const collect=key=>{if(needed.has(key))return;needed.add(key);__folioGraph[key].forEach(collect);};
    collect(name);
    const work=Promise.all([...needed].map(__folioCompile)).then(()=>__folioRequire(name));
    __folioPending.set(name,work);
    work.then(()=>__folioPending.delete(name),()=>__folioPending.delete(name));
    return work;
}
module.exports=__folioRequire(${JSON.stringify(id(entry))});
`;
    const {code} = await transform(runtime, {minify, target: 'es2022', charset: 'utf8', legalComments: 'none'});
    // The final artifact remains one JS file. Retain the complete original input
    // inventory for the standard-trio guard and record every split output separately.
    const inputs = {};
    for (const output of Object.values(outputs)) for (const [name, info] of Object.entries(output.inputs)) {
        inputs[name] ??= {bytesInOutput: 0};
        inputs[name].bytesInOutput += info.bytesInOutput;
    }
    const packedCode = minify ? shareEagerExportLoops(code) : code;
    return {code: packedCode, sizes, metafile: {...result.metafile, outputs: {[entry]: {imports: [...externalImports.values()], exports: outputs[entry].exports, entryPoint: outputs[entry].entryPoint, inputs, bytes: Buffer.byteLength(packedCode)}}}};
}
