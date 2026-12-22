const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {verify} = require('./standard-trio-compat.cjs');
const {sourceBuildId} = require('./source-build-id.cjs');

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function put(root, name, content) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, content);
}

function writePackedFixture(root, version, size) {
  const manifest = {id: 'jack-library', version};
  const assets = ['manifest.json', 'main.js', 'styles.css'];
  const styles = 'body{}';
  const body = 'var eager={"./0":function(){}},lazy={"./1":"data!"},graph={"./0":[],"./1":["./0"]};\n';
  put(root, 'plugin/manifest.json', JSON.stringify(manifest));
  put(root, 'plugin/src/main.ts', '// fixture entry');
  put(root, 'plugin/src/chunks/benchmark.ts', '// fixture chunk');
  put(root, 'plugin/src/chunks/benchmark-view.ts', '// fixture chunk with a shared prefix');
  const buildId = sourceBuildId(root);
  const header = `// Library build "${buildId}"\n`;
  const main = size ? (header + body).padEnd(size, ' ') : header + body;
  put(root, 'plugin/dist/main.js', main);
  put(root, 'plugin/dist/styles.css', styles);
  put(root, 'plugin/dist/manifest.json', JSON.stringify({...manifest, plugin_runtime: {files: {'main.js': sha(main), 'styles.css': sha(styles)}}}));
  const splitFiles = [
    {file: 'dist/main.js', runtimeId: './0', startup: true, splitBytes: 1, factoryBytes: 1, storedBytes: 1, inputs: ['src/main.ts']},
    {file: 'dist/benchmark-TEST.js', runtimeId: './1', startup: false, splitBytes: 1, factoryBytes: 1, storedBytes: 5,
      inputs: ['src/chunks/benchmark.ts', 'src/chunks/benchmark-view.ts']},
  ];
  const afterBytes = Buffer.byteLength(main) - header.length;
  const proof = {buildId, assets: Object.fromEntries(assets.map(name => [name, sha(fs.readFileSync(path.join(root, 'plugin/dist', name)))])),
    chunkInputs: ['benchmark', 'benchmark-view'], splitFiles, compaction: {beforeBytes: afterBytes, afterBytes, strings: 0, uses: 0}};
  put(root, 'plugin/dist/standard-trio-proof.json', JSON.stringify(proof));
  const inputs = Object.fromEntries(splitFiles.flatMap(row => row.inputs).map(name => [name, {bytesInOutput: 1}]));
  put(root, 'plugin/dist/metafile.json', JSON.stringify({outputs: {'dist/main.js': {inputs, imports: [], bytes: Buffer.byteLength(main)}}}));
  return {proof, main};
}


const VERSION = '1.0.0';
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'library-trio-'));
  const pkg = {name: 'jack-library', version: VERSION, dependencies: {example: '1.0.0'}};
  put(root, 'plugin/package.json', JSON.stringify(pkg));
  put(root, 'plugin/package-lock.json', JSON.stringify({...pkg, packages: {'': pkg}}));
  put(root, 'manifest.json', JSON.stringify({version: VERSION, id: pkg.name}));
  return {root, ...writePackedFixture(root, VERSION)};
}

test('release identity and exact numeric tag match', t => {
  const {root, proof, main} = fixture();
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  assert.deepEqual(verify(root, VERSION), {ok: true, version: VERSION, mainBytes: Buffer.byteLength(main), buildId: proof.buildId});
  for (const tag of ['v1.0.0', '1.0.1', '', '1.0.0-beta']) assert.throws(() => verify(root, tag), /Release tag/);
});

for (const [file, mutate, reason] of [
  ['manifest.json', m => m.name = 'Other', /manifests differ/],
  ['plugin/manifest.json', m => m.description = 'Other', /manifests differ/],
  ['plugin/package.json', m => m.version = '1.0.1', /identity or version/],
  ['plugin/package-lock.json', m => m.version = '1.0.1', /identity or version/],
  ['plugin/package-lock.json', m => m.packages[''].version = '1.0.1', /identity or version/],
  ['plugin/package-lock.json', m => m.packages[''].dependencies.example = '1.0.1', /differ in dependencies/],
  ['plugin/dist/manifest.json', m => m.plugin_runtime.files['main.js'] = 'bad', /runtime hashes/],
  ['plugin/dist/manifest.json', m => m.name = 'Other', /source metadata/],
  ['plugin/dist/metafile.json', m => m.outputs['dist/main.js'].imports.push({path:'fs',external:true}), /Unexpected dependency/],
  ['plugin/dist/standard-trio-proof.json', m => m.assets['styles.css'] = 'bad', /asset differs/],
]) {
  test('rejects drift in ' + file + ' (' + mutate.toString() + ')', t => {
    const {root} = fixture();
    t.after(() => fs.rmSync(root, {recursive: true, force: true}));
    const data = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
    mutate(data);
    put(root, file, JSON.stringify(data));
    assert.throws(() => verify(root), reason);
  });
}

test('rejects changed asset bytes or stale build identity', t => {
  const {root} = fixture();
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  put(root, 'plugin/src/main.ts', '// changed');
  assert.throws(() => verify(root), /source build ID/);
  put(root, 'plugin/dist/styles.css', 'changed');
  assert.throws(() => verify(root), /runtime hashes/);
});
test('the 2 MiB main.js gate applies to the actual bundled asset',t=>{
  const {root}=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const setMainSize=size=>writePackedFixture(root,VERSION,size);
  setMainSize(1024*1024+1);assert.equal(verify(root).mainBytes,1024*1024+1);
  setMainSize(2097152);assert.equal(verify(root).mainBytes,2097152);
  setMainSize(2097153);assert.throws(()=>verify(root),/main\.js exceeds 2 MiB: 2097153/);
});

test('swapped or incomplete split proof cannot describe the ordered packed graph', t => {
  const {root}=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const {proof:base}=writePackedFixture(root,VERSION);
  const rows=base.splitFiles;
  for (const [label,splitFiles] of [
    ['swapped IDs', [{...rows[0],runtimeId:'./1'},{...rows[1],runtimeId:'./0'}]],
    ['duplicate file', [{...rows[0],file:rows[1].file},rows[1]]],
    ['missing split', [rows[0]]],
    ['duplicate runtime ID', [rows[0],{...rows[1],runtimeId:'./0'}]],
    ['wrong startup partition', [rows[0],{...rows[1],startup:true,storedBytes:1}]],
    ['wrong lazy stored bytes', [rows[0],{...rows[1],storedBytes:6}]],
    ['duplicate input', [rows[0],{...rows[1],inputs:[...rows[1].inputs,...rows[1].inputs]}]],
  ]) {
    put(root,'plugin/dist/standard-trio-proof.json',JSON.stringify({...base,splitFiles}));
    assert.throws(()=>verify(root),/split proof|packed graph/,label);
  }
});
