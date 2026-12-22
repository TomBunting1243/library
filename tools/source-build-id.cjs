'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
// Production configuration and build inputs outside the source and vendor directories.
const packingInputs = [
    'plugin/esbuild.config.mjs', 'plugin/lazy-bundle.mjs', 'plugin/compact-bundle.mjs',
    'plugin/bundle-strings.mjs',
    'plugin/kit-css.mjs',
    'tools/beta-notices/index.cjs', 'plugin/LICENSE',
    'plugin/package.json', 'plugin/package-lock.json', 'plugin/tsconfig.json', 'tools/source-build-id.cjs',
    'plugin/manifest.json',
];
function sourceBuildId(root) {
    const plugin = path.join(root, 'plugin');
    const files = (dir, accepted) => fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const file = path.join(dir, entry.name);
        return entry.isDirectory() ? files(file, accepted) : accepted(entry.name) ? [file] : [];
    });
    const inputs = files(path.join(plugin, 'src'), name =>
        name.endsWith('.css') || name.endsWith('.ts') && !name.endsWith('.generated.ts'));
    // Small synthetic source trees may omit the production builder and its inputs.
    inputs.push(...packingInputs.map(name => path.join(root, name)).filter(file => fs.existsSync(file)));
    // The provenance ledger also references historical snapshots that are not build dependencies.
    const vendor = path.join(plugin, 'vendor');
    if (fs.existsSync(vendor)) inputs.push(...files(vendor, name => name.endsWith('.js')));
    const hash = crypto.createHash('sha256');
    const names = new Set(inputs.map(file => path.relative(plugin, file).split(path.sep).join('/')));
    for (const name of [...names].sort()) hash.update(name + '\0' + fs.readFileSync(path.join(plugin, name)) + '\0');
    return hash.digest('hex').slice(0, 16);
}
function hasBuildHeader(main, id) {
    return typeof id === 'string' && id.length === 16 && /^[0-9a-f]{16}$/u.test(id) &&
        main.startsWith(`// Library build "${id}"\n`);
}
function assertBuild(root) {
    const id = sourceBuildId(root), main = fs.readFileSync(path.join(root, 'plugin/dist/main.js'), 'utf8');
    if (!hasBuildHeader(main, id)) throw Error('build first: dist build ID differs from current plugin source');
    return id;
}
module.exports = {sourceBuildId, assertBuild, hasBuildHeader};
