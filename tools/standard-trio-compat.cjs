#!/usr/bin/env node
'use strict';
const {isDeepStrictEqual} = require('node:util');
const ASSETS = ['main.js', 'manifest.json', 'styles.css'];
const HOST_MODULES = new Set(['obsidian', '@codemirror/state', '@codemirror/view', '@codemirror/language']);
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {hasBuildHeader, sourceBuildId} = require('./source-build-id.cjs');
const BUNDLE_CAP = 2 * 1024 * 1024;
const ENTRY = 'dist/main.js';

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const readJson = file => JSON.parse(regular(file).toString('utf8'));
const regular = file => {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error(`Not a regular file: ${file}`);
  return fs.readFileSync(file);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const positive = value => Number.isSafeInteger(value) && value > 0;
const count = value => Number.isSafeInteger(value) && value >= 0;

// The packer emits three top-level tables. Identify them by their property
// shapes so minifier names can change. Parse the bundle without running it.
function packedTables(root, main) {
  const ts = require(require.resolve('typescript', {paths: [path.join(root, 'plugin'), path.join(__dirname, '../plugin')]}));
  const source = ts.createSourceFile('main.js', main, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  if (source.parseDiagnostics.length) throw Error('Invalid JavaScript in packed graph');
  const tables = new Map();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const {initializer} of statement.declarationList.declarations) {
      if (!initializer || !ts.isObjectLiteralExpression(initializer)) continue;
      const key = prop => prop.name && ts.isStringLiteral(prop.name) && /^\.\/(?:0|[1-9]\d*)$/u.test(prop.name.text);
      const props = initializer.properties;
      const first = props.find(key);
      if (!first) continue;
      if (!props.every(prop => key(prop) && ts.isPropertyAssignment(prop))) throw Error('Invalid packed graph table keys');
      const value = first.initializer;
      const kind = [ts.isArrayLiteralExpression, ts.isFunctionExpression, ts.isStringLiteral]
        .find(check => check(value));
      if (!kind || tables.has(kind) || !props.every(prop => kind(prop.initializer))) throw Error('Invalid packed graph table shape');
      const rows = new Map(props.map(prop => [prop.name.text, prop.initializer]));
      if (rows.size !== props.length) throw Error('Duplicate packed graph ID');
      tables.set(kind, rows);
    }
  }
  const graph = tables.get(ts.isArrayLiteralExpression), eager = tables.get(ts.isFunctionExpression), lazy = tables.get(ts.isStringLiteral);
  if (!graph || !eager || !lazy) throw Error('Missing packed graph tables');
  return {graph, eager, lazy};
}

function verifySplitProof(root, proof, output, main) {
  const chunks = fs.readdirSync(path.join(root, 'plugin/src/chunks')).filter(name => name.endsWith('.ts')).map(name => name.slice(0, -3)).sort();
  const inputNames = Object.keys(output.inputs ?? {});
  const packedChunks = inputNames.flatMap(name => {
    const match = /^src\/chunks\/([^/]+)\.ts$/u.exec(name);
    return match ? [match[1]] : [];
  }).sort();
  if (!chunks.length || !same(proof.chunkInputs, chunks) || !same(packedChunks, chunks)) {
    throw Error('Built main.js omits an expected lazy feature or has an inconsistent chunk inventory');
  }
  const {graph, eager, lazy} = packedTables(root, main);
  const rows = proof.splitFiles;
  if (!Array.isArray(rows) || rows.length !== graph.size) throw Error('Incomplete split proof for packed graph');
  const files = new Set(), splitInputs = new Set(), startupIds = [], lazyIds = [];
  for (const [index, row] of rows.entries()) {
    const id = './' + index;
    if (!row || row.runtimeId !== id || typeof row.file !== 'string' ||
        !/^dist\/[\w-]+\.js$/u.test(row.file) || files.has(row.file) ||
        typeof row.startup !== 'boolean' || ![row.splitBytes, row.factoryBytes, row.storedBytes].every(positive) ||
        !Array.isArray(row.inputs) || !row.inputs.every(name => typeof name === 'string') ||
        new Set(row.inputs).size !== row.inputs.length) {
      throw Error('Invalid split proof row for packed graph ID ' + id);
    }
    if (row.startup ? row.storedBytes !== row.factoryBytes : lazy.get(id)?.text.length !== row.storedBytes) {
      throw Error('Inconsistent split proof byte counts for packed graph ID ' + id);
    }
    files.add(row.file);
    row.inputs.forEach(name => splitInputs.add(name));
    (row.startup ? startupIds : lazyIds).push(id);
  }
  const entry = rows.find(row => row.file === ENTRY);
  if (!entry?.startup || !entry.inputs.includes('src/main.ts') || !same([...splitInputs], inputNames) ||
      !same([...graph.keys()], rows.map(row => row.runtimeId)) ||
      !same([...eager.keys()], startupIds) || !same([...lazy.keys()], lazyIds)) {
    throw Error('Inconsistent split proof inventory for packed graph');
  }
  const c = proof.compaction;
  if (!c || ![c.beforeBytes, c.afterBytes].every(positive) || c.beforeBytes < c.afterBytes ||
      c.afterBytes !== Buffer.byteLength(main) - main.indexOf('\n') - 1 ||
      ![c.strings, c.uses].every(count) || c.strings > c.uses) {
    throw Error('Inconsistent split proof compaction data');
  }
}

function verify(root, tag) {
  const manifest = readJson(path.join(root, 'manifest.json'));
  const pkg = readJson(path.join(root, 'plugin/package.json'));
  const lock = readJson(path.join(root, 'plugin/package-lock.json'));
  const locked = lock.packages?.[''];
  if (manifest.id !== 'jack-library' || typeof manifest.version !== 'string' ||
      !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/u.test(manifest.version) ||
      Object.hasOwn(manifest, 'plugin_runtime')) throw Error('Invalid source manifest identity, version or runtime metadata');
  if (tag !== undefined && tag !== manifest.version) throw Error('Release tag must equal the manifest version');
  if (![pkg, lock, locked].every(item => item?.name === manifest.id && item.version === manifest.version)) {
    throw Error('Package or lockfile identity or version differs from manifest');
  }
  for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    if (!isDeepStrictEqual(pkg[key], locked[key])) throw Error('Package and lockfile differ in ' + key);
  }
  const dist = path.join(root, 'plugin/dist'), proof = readJson(path.join(dist, 'standard-trio-proof.json'));
  const sourceManifest = readJson(path.join(root, 'plugin/manifest.json'));
  if (!isDeepStrictEqual(manifest, sourceManifest)) throw Error('Root and plugin manifests differ');
  const builtManifest = readJson(path.join(dist, 'manifest.json'));
  if (sourceManifest.plugin_runtime || builtManifest.id !== sourceManifest.id || builtManifest.version !== sourceManifest.version) throw Error('Built plugin manifest identity or version differs');
  const runtimeHashes = builtManifest.plugin_runtime?.files;
  if (!isDeepStrictEqual(Object.keys(runtimeHashes ?? {}).sort(), ['main.js', 'styles.css']) ||
      runtimeHashes?.['main.js'] !== hash(regular(path.join(dist,'main.js'))) || runtimeHashes?.['styles.css'] !== hash(regular(path.join(dist,'styles.css')))) throw Error('Built plugin manifest runtime hashes differ from assets');
  delete builtManifest.plugin_runtime;
  if (!isDeepStrictEqual(builtManifest, sourceManifest)) throw Error('Built plugin manifest differs from plugin source metadata');
  if (!same(Object.keys(proof.assets ?? {}).sort(), ASSETS)) throw Error('Invalid standard trio asset proof');
  for (const name of ASSETS) if (hash(regular(path.join(dist, name))) !== proof.assets?.[name]) throw Error(`Standard trio asset differs from build proof: ${name}`);
  const main = regular(path.join(dist, 'main.js')), text = main.toString('utf8');
  if (main.length > BUNDLE_CAP) throw Error(`main.js exceeds 2 MiB: ${main.length}`);
  if (!hasBuildHeader(text, proof.buildId) || proof.buildId !== sourceBuildId(root)) throw Error('Built main.js does not carry its current source build ID');
  const outputs = readJson(path.join(dist, 'metafile.json')).outputs;
  if (!same(Object.keys(outputs ?? {}), [ENTRY])) throw Error('Standard trio build must have exactly one JavaScript output');
  if (outputs[ENTRY].bytes !== main.length) throw Error('Metafile byte count differs from main.js');
  verifySplitProof(root, proof, outputs[ENTRY], text);
  if (!Array.isArray(outputs[ENTRY].imports) ||
      outputs[ENTRY].imports.some(item => item.external !== true || !HOST_MODULES.has(item.path))) {
    throw Error('Unexpected dependency in bundled output');
  }
  return {ok: true, version: manifest.version, mainBytes: main.length, buildId: proof.buildId};
}

if (require.main === module) {
  try {
    const {values} = require('node:util').parseArgs({options: {
      root: {type: 'string'}, tag: {type: 'string'},
    }});
    console.log(JSON.stringify(verify(path.resolve(values.root ?? path.join(__dirname, '..')), values.tag)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = {verify, BUNDLE_CAP};
