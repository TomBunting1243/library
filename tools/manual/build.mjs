// From the repository root: npm ci --prefix tools/manual && node tools/manual/build.mjs
import fs from 'node:fs';
import path, {posix} from 'node:path';
import {fileURLToPath} from 'node:url';
import MarkdownIt from 'markdown-it';

const tools = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(tools, '../..');
const docs = path.join(root, 'docs');
const output = path.join(root, '_site');
const md = new MarkdownIt({html: false, linkify: false});
const escape = md.utils.escapeHtml;
const home = 'README.md';
const repository = process.env.GITHUB_ACTIONS === 'true' ? process.env.GITHUB_REPOSITORY : '';
const repoLink = repository && /^[a-z0-9][a-z0-9-]*\/[a-z0-9_-][a-z0-9_.-]*$/iu.test(repository)
    ? `<a class="repo" href="https://github.com/${repository}">GitHub</a>` : '';
const url = name => name.replace(/(^|\/)README\.md$/u, '$1index.html').replace(/\.md$/u, '.html');
const relative = (from, to) => posix.relative(posix.dirname(from), to).split('/').map(encodeURIComponent).join('/');
const assets = new Map();
const missing = new Set();

function read(name) {
    const file = path.join(docs, name);
    if (!fs.realpathSync(file).startsWith(fs.realpathSync(docs) + path.sep) || !fs.statSync(file).isFile()) {
        throw Error(`Not a document or asset in docs/: ${name}`);
    }
    return fs.readFileSync(file);
}

function resolveLink(name, href) {
    const [raw, fragment = ''] = href.split(/#(.*)/su);
    const target = raw ? posix.normalize(posix.join(posix.dirname(name), decodeURIComponent(raw))) : name;
    if (raw.startsWith('/') || target.startsWith('../') || target.includes('\\') || target.includes(':')
        || target.split('/').some(part => !part || part.startsWith('.'))) {
        throw Error(`${name}: invalid local link ${href}`);
    }
    return {target, id: decodeURIComponent(fragment)};
}

function plain(token) {
    return token.children?.map(plain).join('') ?? (token.type.endsWith('break') ? ' ' : token.content);
}

// Parse each published file once. The Reference table, in author order, is the
// publication list. The example vault and unlisted source files stay outside it.
function parse(name, label, group) {
    if (!name.endsWith('.md') || (name.startsWith('examples/') && name !== 'examples/README.md')) {
        throw Error(`Invalid manual page: ${name}`);
    }
    const tokens = md.parse(read(name).toString('utf8'), {});
    const headings = [], ids = new Set(), body = [];
    let title, section;
    for (const [i, token] of tokens.entries()) {
        if (token.type === 'heading_open') {
            const text = plain(tokens[i + 1]).trim();
            const slug = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replaceAll(' ', '-');
            if (!slug) throw Error(`${name}: empty heading ID for ${text}`);
            let id = slug;
            for (let suffix = 1; ids.has(id); suffix++) id = slug + '-' + suffix;
            ids.add(id);
            token.attrSet('id', id);
            if (token.tag === 'h1') {
                if (title) throw Error(`${name}: multiple page titles`);
                title = text;
            } else {
                section = {text, id, level: Number(token.tag.slice(1)), body: ''};
                headings.push(section);
            }
        } else if (['inline', 'fence', 'code_block'].includes(token.type)) {
            const text = plain(token).replace(/\s+/gu, ' ').trim();
            if (text) body.push(text);
            if (section && tokens[i - 1]?.type !== 'heading_open') section.body += ' ' + text;
        }
    }
    if (!title) throw Error(`${name}: missing page title`);
    return {name, title, label, group, url: url(name), tokens, headings, ids, text: body.join(' ')};
}

const start = parse(home, 'Getting started', '');
const pages = new Map([[home, start]]);
const groups = new Map();
const reference = start.tokens.findIndex(t => t.tag === 'h2' && t.attrGet('id') === 'reference');
if (reference < 0 || start.tokens[reference + 3]?.type !== 'table_open') {
    throw Error('Expected the Reference table in docs/README.md');
}
let group;
for (const token of start.tokens.slice(reference + 3)) {
    if (token.type === 'table_close') break;
    if (token.type === 'tr_open') group = undefined;
    if (token.type !== 'inline') continue;
    if (!group) {group = plain(token); continue;}
    const parts = token.children;
    for (const [i, link] of parts.entries()) {
        if (link.type !== 'link_open') continue;
        const {target, id} = resolveLink(home, link.attrGet('href'));
        const end = parts.findIndex((part, j) => j > i && part.type === 'link_close');
        const label = parts.slice(i + 1, end).map(plain).join('').trim();
        if (!label || id || pages.has(target)) throw Error(`Invalid or duplicate topic: ${target}`);
        const page = parse(target, label, group);
        pages.set(target, page);
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(page);
    }
}
if (pages.size !== 38) throw Error(`Expected 37 Reference topics, found ${pages.size - 1}`);
const chapters = [...pages.values()];
if (new Set(chapters.map(p => p.url)).size !== pages.size) throw Error('Duplicate manual URL');

function rewrite(page, token) {
    const image = token.type === 'image';
    const key = image ? 'src' : 'href';
    const href = token.attrGet(key);
    if (!image && /^(https?:\/\/|mailto:|obsidian:\/\/)/iu.test(href)) return;
    const {target, id} = resolveLink(page.name, href);
    const linked = pages.get(target);
    if (linked && !image && (!id || linked.ids.has(id))) {
        const base = href.startsWith('#') ? '' : relative(page.url, linked.url);
        token.attrSet(key, base + (id ? '#' + encodeURIComponent(id) : ''));
    } else if (!id && (target.endsWith('.png') || (!image && target.endsWith('.zip')))) {
        if (!fs.existsSync(path.join(docs, target))) {
            missing.add(page.name + ' → ' + target);
            return;
        }
        if (!assets.has(target)) assets.set(target, read(target));
        if (image) {
            // Reserve image space so a deep link stays put during lazy loading.
            const bytes = assets.get(target);
            if (bytes.length < 24 || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
                bytes.toString('ascii', 12, 16) !== 'IHDR') throw Error('Invalid PNG: ' + target);
            token.attrSet('width', String(bytes.readUInt32BE(16)));
            token.attrSet('height', String(bytes.readUInt32BE(20)));
        }
        token.attrSet(key, relative(page.url, target));
        if (target.endsWith('.zip')) token.attrSet('download', '');
    } else missing.add(page.name + ' → ' + href);
}

for (const type of ['fence', 'code_block']) {
    const render = md.renderer.rules[type];
    md.renderer.rules[type] = (...args) => render(...args).replace('<pre>', '<pre tabindex="0">');
}
const renderImage = md.renderer.rules.image;
md.renderer.rules.image = (tokens, i, options, env, renderer) => {
    const token = tokens[i];
    token.attrSet('loading', 'lazy');
    const image = renderImage(tokens, i, options, env, renderer);
    return token.meta?.linked ? image : `<a class="screenshot" href="${escape(token.attrGet('src'))}">${image}</a>`;
};
md.renderer.rules.table_open = (_tokens, _i, _options, env) =>
    `<div class="table-scroll" tabindex="0" role="region" aria-label="${escape(env.tables.shift())}"><table>\n`;
md.renderer.rules.table_close = () => '</table></div>\n';
md.renderer.rules.heading_close = (tokens, i, options, env, renderer) => {
    const end = renderer.renderToken(tokens, i, options);
    return tokens[i].tag === 'h1' ? end + env.outline : end;
};
function article(page, outline) {
    const tables = [];
    let heading = page.title;
    for (const [i, token] of page.tokens.entries()) {
        if (token.type === 'heading_open') heading = plain(page.tokens[i + 1]);
        if (token.type === 'table_open') tables.push(heading);
        if (token.type === 'th_open') token.attrSet('scope', 'col');
        let linked = false;
        for (const child of token.children ?? []) {
            if (child.type === 'link_open' || child.type === 'image') rewrite(page, child);
            if (child.type === 'link_open') linked = true;
            if (child.type === 'link_close') linked = false;
            if (child.type === 'image') child.meta = {linked};
        }
    }
    return md.renderer.render(page.tokens, md.options, {tables, outline});
}

function layout(page, i) {
    const base = '../'.repeat(page.url.split('/').length - 1) || './';
    const link = p => `<a href="${relative(page.url, p.url)}"${p === page ? ' aria-current="page"' : ''}>${escape(p.label)}</a>`;
    const topics = [...groups].map(([name, rows]) => `<h2>${escape(name)}</h2>
<ul>${rows.map(row => `<li>${link(row)}</li>`).join('\n')}</ul>`).join('\n');
    const sections = page.headings.filter(h => h.level === 2);
    const toc = sections.map(h => `<li><a href="#${encodeURIComponent(h.id)}">${escape(h.text)}</a></li>`).join('\n');
    const outline = sections.length >= 3
        ? `<details class="toc"><summary>On this page</summary><nav aria-label="On this page"><ul>${toc}</ul></nav></details>\n` : '';
    const adjacent = (p, rel, label) => p ? `<a href="${relative(page.url, p.url)}" rel="${rel}"><span>${label}</span><strong>${escape(p.label)}</strong></a>` : '';
    const title = page === start ? page.title : page.title + ' · ' + start.title;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<link rel="stylesheet" href="${base}manual.css">
<script src="${base}search-index.js" defer></script>
<script src="${base}search.js" defer></script>
</head>
<body data-root="${base}">
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
<a class="brand" href="${base}index.html">${escape(start.title)}</a>
<div class="manual-search" role="search" hidden>
<input type="search" id="manual-search" aria-label="Search the manual" placeholder="Search the manual">
</div>
${repoLink}
</header>
<div class="search-results" hidden></div>
<div class="layout">
<details class="sidebar" open>
<summary>Topics</summary>
<nav aria-label="Manual">${link(start)}
${topics}
</nav>
</details>
<main id="main" class="content" tabindex="-1">
<article>
${article(page, outline)}</article>
<nav class="pager" aria-label="More topics">
${adjacent(chapters[i - 1], 'prev', 'Previous')}
${adjacent(chapters[i + 1], 'next', 'Next')}
</nav>
</main>
</div>
</body>
</html>
`;
}

// Complete link and file checks before replacing the generated site.
const files = new Map(chapters.map((page, i) => [page.url, layout(page, i)]));
if (missing.size) throw Error('Broken or unsupported manual links:\n' + [...missing].join('\n'));
const index = chapters.map(({url, title, label, group, headings, text}) => ({url, title, label, group, headings, text}));
files.set('search-index.js', 'window.libraryManualIndex = ' + JSON.stringify(index).replaceAll('<', '\\u003c') + ';\n');
for (const [asset, bytes] of assets) files.set(asset, bytes);
for (const file of ['manual.css', 'search.js']) files.set(file, fs.readFileSync(path.join(tools, file)));

if (fs.existsSync(output)) {
    if (fs.lstatSync(output).isSymbolicLink() ||
        (fs.readdirSync(output).length && !fs.existsSync(path.join(output, 'search-index.js')))) {
        throw Error('Expected an empty or previously generated _site directory');
    }
    fs.rmSync(output, {recursive: true});
}
for (const [name, data] of files) {
    const dest = path.join(output, name);
    fs.mkdirSync(path.dirname(dest), {recursive: true});
    fs.writeFileSync(dest, data);
}
console.log(`Built ${pages.size} manual pages in ${groups.size} groups with ${assets.size} linked assets.`);

