import esbuild from 'esbuild';
import {shareBundleStrings} from './bundle-strings.mjs';
import {compactBundle} from './compact-bundle.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';
import buildIdentity from '../tools/source-build-id.cjs';
import notices from '../tools/beta-notices/index.cjs';
import {packLazyBundle} from './lazy-bundle.mjs';
import {kitStyles} from './kit-css.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, {recursive: true});
const chunkFiles = fs.readdirSync(path.join(root, 'src/chunks')).filter(name => name.endsWith('.ts')).map(name => name.slice(0, -3)).sort();
const loaderSource = fs.readFileSync(path.join(root, 'src/module-loader.ts'), 'utf8');
const embeddedChunks = [...loaderSource.matchAll(/'([a-z0-9-]+)': \(\) => import\('\.\/chunks\/\1'\)/gu)].map(match => match[1]).sort();
if (JSON.stringify(chunkFiles) !== JSON.stringify(embeddedChunks)) throw new Error('Bundled feature registry differs from src/chunks; standard release would omit a feature');
const sheet = name => fs.readFileSync(path.join(root, 'src/compat', name + '.css'), 'utf8');
const css = sheet('pages'), sheetCss = sheet('picker'), uiCss = sheet('ui'), lensCss = sheet('lens');
fs.writeFileSync(path.join(dist, 'styles.css'), `/* Library for Obsidian */\n${css}\n${sheetCss}\n${fs.readFileSync(path.join(root, 'src/settings.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/media-folder-dialog.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/library-setup.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/setup-metadata.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/title-history.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/bases.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/editor-surfaces.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/now-view.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/tv-sheets.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/page-header.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/quick-sheet.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/hub-selection.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/widgets.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/connections.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/more-like-this.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/page.css'), 'utf8')}\n${uiCss}\n${lensCss}\n${fs.readFileSync(path.join(root, 'src/dashboard.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/home.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/playlist.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/interaction.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/year.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/theater.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/watch-services.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/article-book-margins.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/media-hub.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/kit-preview.css'), 'utf8')}\n/* Appearance overrides: start */\n${fs.readFileSync(path.join(root, 'src/fable-pass.css'), 'utf8')}\n/* Appearance overrides: end */\n${kitStyles(root)}\n${fs.readFileSync(path.join(root, 'src/personal-appearance.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/setup-appearance.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/owned-appearance.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/media-notes.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/media-sections.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/tv-note-body.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/game-note-body.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/title-note-body.css'), 'utf8')}\n${fs.readFileSync(path.join(root, 'src/provider-credits.css'), 'utf8')}`);


const buildId = buildIdentity.sourceBuildId(path.resolve(root, '..'));
const define = {LIBRARY_FREEZE_CACHES: process.argv[2] === 'production' ? 'false' : 'true', LIBRARY_BUILD: JSON.stringify(buildId)};
const production = process.argv[2] === 'production';
// Cold note display needs the concrete syntax parser. Resolving the yaml
// barrel here would also keep the full document writer in the startup graph.
// Only narrow this one import, and prove it is the public browser Parser.
const yamlParserPlugin = {name: 'yaml-parser', setup(build) {
  if (!production) return;
  build.onResolve({filter: /^yaml$/}, async args => {
    if (args.importer !== path.join(root, 'src/media-frontmatter.ts')) return;
    const options = {resolveDir: args.resolveDir, kind: args.kind};
    const entry = await build.resolve('yaml', options);
    const manifest = await build.resolve('yaml/package.json', options);
    if (!entry.path || !manifest.path) throw Error('Cannot resolve the installed yaml browser package');
    const parser = path.join(path.dirname(manifest.path), 'browser/dist/parse/parser.js');
    const [api, implementation] = await Promise.all([entry.path, parser].map(file => import(pathToFileURL(file).href)));
    if (typeof api.Parser !== 'function' || api.Parser !== implementation.Parser) throw Error('Unexpected yaml browser Parser');
    return {path: parser};
  });
}};
const ctx = await esbuild.context({
  define,
  // Worktrees link node_modules to the primary checkout. Keep split chunk identities
  // relative to this build, as they are after a clean npm install.
  preserveSymlinks: production,
  absWorkingDir: root, entryPoints: ['src/main.ts'], bundle: true,
  external: ['obsidian','@codemirror/view','@codemirror/state','@codemirror/language'], platform: 'browser', format: production ? 'esm' : 'cjs', target: 'es2022',
  minify: production, charset: 'utf8', sourcemap: false,
  ...(production ? {outdir: dist, splitting: true, write: false} : {outfile: path.join(dist, 'main.js')}), metafile: true,
  plugins: [yamlParserPlugin, {name: 'mobile-runtime', setup(build) {
    build.onResolve({filter: /^(node:|electron$|fs$|path$|crypto$|child_process$)/}, args => ({errors: [{text: `Desktop import forbidden: ${args.path}`}]}));
  }}],
});
// Package the lazy split graph inside main.js: BRAT still installs only the trio.
if (production) {
  const result = await ctx.rebuild();
  const packed = await packLazyBundle(result);
  const compact = await esbuild.transform(shareBundleStrings(packed.code), {minify: true, charset: 'utf8', target: 'es2022', format: 'cjs'});
  const {code, ...compaction}=compactBundle(compact.code, {poolProperties: true});
  const main = `// Library build ${JSON.stringify(buildId)}\n${code}`;
  packed.metafile.outputs['dist/main.js'].bytes = Buffer.byteLength(main);
  fs.writeFileSync(path.join(dist, 'main.js'), main);
  fs.writeFileSync(path.join(dist, 'metafile.json'), JSON.stringify(packed.metafile, null, 2)+'\n');
  // External page CSS has finished writing. Bind the license text into
  // the stylesheet before hashing that exact file for the runtime.
  const styles = path.join(dist, 'styles.css');
  fs.appendFileSync(styles, notices.buildNotices().cssComment);
  notices.verifyNotices({stylesCss: fs.readFileSync(styles)});
  const digest = name => createHash('sha256').update(fs.readFileSync(path.join(dist, name))).digest('hex');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  manifest.plugin_runtime = {files:{'main.js':digest('main.js'),'styles.css':digest('styles.css')}};
  fs.writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify(manifest, null, 2)+'\n');
  fs.writeFileSync(path.join(dist, 'standard-trio-proof.json'), JSON.stringify({buildId, assets:Object.fromEntries(['manifest.json','main.js','styles.css'].map(name => [name,digest(name)])), chunkInputs:chunkFiles, splitFiles:packed.sizes.map(row=>({...row,inputs:Object.keys(result.metafile.outputs[row.file].inputs)})), compaction}, null, 2)+'\n');
  await ctx.dispose();
} else {await ctx.rebuild(); await ctx.watch();}
