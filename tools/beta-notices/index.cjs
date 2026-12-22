'use strict';

const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const path = require('node:path');

const components = [
    {
        name: 'yaml', version: '2.9.1', license: 'ISC',
        integrity: 'sha512-3NxN8+78OdzbT7C/WjGsyfPAtJaN3FNDsWxv7Y7mcDsT/oOmgW8BpyQQFFBnvZE3j9Y2Sdz1ULFLezL7Eb2yFw==',
        licenseHash: '5bba27375d93e9119f76c1015f7672cf9ad5f70952296e0842fb2243d6376869',
        detail: 'YAML parsing and serialization.',
    },
    {
        name: 'lucide-static', version: '1.60.0', license: 'ISC',
        integrity: 'sha512-Y8/IYjBYST40TuqzknGt1XJOcZp83UH5fLndgXlQCQ4lM97eZO3EQo6cIyDcBrprredIGDVxge8yslRyM4wD0Q==',
        licenseHash: 'b495047bd93a9b06913511076f504daba17d5bbeb3e0650f3bb53a4220329c57',
        detail: [
            'Fallback artwork in styles.css has matching Lucide geometry.',
            'tv-minimal-play (YouTube tile) by karsa-mistmere, jguddas and ericfennis.',
            'mic-signal (also named podcast) by karsa-mistmere and jguddas.',
            'The stylesheet embeds the drawings with a fixed stroke color.',
            'The complete package LICENSE follows, including the separate Feather-derived icon notice.',
        ].join('\n'),
    },
];

const heading = 'Library third-party notices';
const marker = '/*! Library first-party code\n\n';
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function checkedBytes(file, expected, label) {
    const bytes = readFileSync(file);
    if (sha256(bytes) !== expected) throw Error(label + ' SHA-256 differs from the reviewed source');
    return bytes;
}

function drawing(svg) {
    const body = /<svg\b[^>]*>([\s\S]*?)<\/svg>/u.exec(svg)?.[1] ?? '';
    return body.trim().replaceAll("'", '"').replace(/\s*\/>/gu, '/>').replace(/>\s+</gu, '><');
}

function verifyArtwork(root, nodeModules) {
    const css = readFileSync(path.join(root, 'plugin/src/bases.css'), 'utf8');
    const glyphs = [...css.matchAll(/\[data-reading-hub="(youtube|podcast)"\][^{]*\{--library-card-glyph:url\("data:image\/svg\+xml,(<svg\b[^"]+<\/svg>)"\)/gu)];
    if (glyphs.length !== 2 || new Set(glyphs.map(match => match[1])).size !== 2)
        throw Error('Expected one YouTube and one podcast fallback drawing in bases.css');
    for (const [hub, icon, elements, hash] of [
        ['youtube', 'tv-minimal-play', 3, 'c49922118d28e0dfb4f669904d8e863b43d443655f9c7d31f107667fef418c81'],
        ['podcast', 'podcast', 7, '3689056e4f4e7a0944360a4a5bdabadddad70de935937b09b8cf90485763fbf8'],
        ['podcast', 'mic-signal', 7, '82bbb6fc563fc392c2d3a1dda915ef68c7ceb41ffcaa234300dd11c9d79d4a97'],
    ]) {
        const file = path.join(nodeModules, 'lucide-static/icons', icon + '.svg');
        const installed = checkedBytes(file, hash, 'Lucide ' + icon);
        const svg = glyphs.find(match => match[1] === hub)[2];
        const source = drawing(installed.toString('utf8'));
        if ((source.match(/<\w/gu) ?? []).length !== elements || drawing(svg) !== source)
            throw Error('Packed CSS source geometry differs from Lucide ' + icon);
    }
}

function licenseText(nodeModules, locked, component) {
    const {name, version, license, integrity, licenseHash} = component;
    const dir = path.join(nodeModules, name);
    const lock = locked?.['node_modules/' + name];
    if (lock?.version !== version || lock.license !== license || lock.integrity !== integrity)
        throw Error(name + ' project lock differs from the reviewed version, license or integrity');
    const installed = readJSON(path.join(dir, 'package.json'));
    if (installed.name !== name || installed.version !== version || installed.license !== license)
        throw Error(name + ' installed metadata differs from the reviewed version or license');
    const bytes = checkedBytes(path.join(dir, 'LICENSE'), licenseHash, name + ' LICENSE');
    const text = bytes.toString('utf8');
    if (!Buffer.from(text).equals(bytes)) throw Error(name + ' LICENSE is not valid UTF-8');
    return text;
}

/** Return the plain text and the complete comment to append to packed styles.css. */
function buildNotices({root = path.resolve(__dirname, '../..'), nodeModules = path.join(root, 'plugin/node_modules')} = {}) {
    const locked = readJSON(path.join(root, 'plugin/package-lock.json')).packages;
    const sections = components.map(component => {
        const license = licenseText(nodeModules, locked, component);
        return `${component.name} ${component.version}\n${component.detail}\n\n${license}`;
    });
    verifyArtwork(root, nodeModules);
    const library = checkedBytes(path.join(root, 'plugin/LICENSE'),
        '3f5954af052ee812ef7edcd86a5bf0870daa554d969b680b36944c867b82006b', 'Library LICENSE');
    const text = heading + '\n\n' + sections.join('\n\n');
    // The three installation files travel without a separate license file.
    const body = marker + library + '\n' + text;
    if (body.includes('*/')) throw Error('Notice contains a CSS comment terminator');
    return {text, cssComment: '\n' + body + '*/\n'};
}

/** Regenerate from reviewed local inputs and compare the complete bytes. */
function verifyNotices({stylesCss, text}, options) {
    const expected = buildNotices(options);
    if (text !== undefined && !Buffer.from(text).equals(Buffer.from(expected.text)))
        throw Error('Plain text differs from regenerated Library notices');
    const css = Buffer.from(stylesCss);
    const comment = Buffer.from(expected.cssComment);
    if (!css.subarray(-comment.length).equals(comment) || css.indexOf(heading) !== css.lastIndexOf(heading) ||
        css.indexOf(marker) !== css.lastIndexOf(marker))
        throw Error('styles.css must end with one byte-exact Library notice comment');
}

if (require.main === module) {
    const [command, ...args] = process.argv.slice(2);
    const options = {nodeModules: process.env.LIBRARY_NODE_MODULES};
    try {
        if (command === 'verify' && (args.length === 1 || args.length === 2)) {
            verifyNotices({stylesCss: readFileSync(args[0]), text: args[1] && readFileSync(args[1])}, options);
            console.log('Verified Library third-party notices');
        } else if ((command === 'text' || command === 'css') && !args.length) {
            const notices = buildNotices(options);
            process.stdout.write(command === 'text' ? notices.text : notices.cssComment);
        } else {
            throw Error('Usage: node tools/beta-notices/index.cjs text|css|verify <styles.css> [notice.txt]');
        }
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}

module.exports = {buildNotices, verifyNotices};
