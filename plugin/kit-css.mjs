














import fs from 'node:fs';
import path from 'node:path';

export const KIT_ROOT = 'library-kit';
export const KIT_MARKER = '/* Folio Design kit, scoped to .library-kit */';
/** The at-rules the kit uses. Anything else stops the build, so a new shape is looked at before it ships. */
const GROUPING = /^@(?:media|container|supports|layer)\b/u;
const BODY_LEVEL = /^(body(?:\.[\w-]+)*|\.theme-(?:dark|light)|\.is-(?:phone|mobile|tablet))(?=$|[\s>+~])/u;

const scopeOf = root => `:is(.${root}, .${root} *)`;

/** Splits on commas outside brackets and strings. */
export function splitTop(text) {
  const parts = []; let depth = 0, start = 0, quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === quote && text[i - 1] !== '\\') quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

/** Where the first compound selector of `text` ends, and where its pseudo-element (if any) starts. */
function firstCompound(text) {
  let depth = 0, pseudo = -1, i = 0;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (depth === 0 && /[\s>+~]/u.test(ch)) break;
    else if (depth === 0 && ch === ':' && text[i + 1] === ':' && pseudo < 0) pseudo = i;
  }
  return {end: i, insert: pseudo >= 0 ? pseudo : i};
}

export function scopeSelector(selector, root = KIT_ROOT) {
  const head = selector.match(BODY_LEVEL)?.[1] ?? '';
  const rest = selector.slice(head.length).trimStart();
  // A body-level selector alone holds tokens: they go on the root element.
  if (!rest) return `${head} .${root}`;
  const lead = rest.match(/^[>+~]\s*/u)?.[0] ?? '', compound = rest.slice(lead.length);
  const {insert} = firstCompound(compound);
  return `${head ? `${head} ` : ''}${lead}${compound.slice(0, insert)}${scopeOf(root)}${compound.slice(insert)}`;
}

/** Index of the brace that closes the one opened at `open`. */
function closing(css, open) {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return i;
  }
  throw Error('Unbalanced braces in kit CSS');
}

/** Every rule as [prelude, body], in order, at any depth. A grouping at-rule appears with an empty body before its rules. */
export function listRules(css) {
  const out = [];
  const walk = text => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) { if (text.slice(i).trim()) throw Error(`Unexpected kit CSS: ${text.slice(i).trim().slice(0, 60)}`); return; }
      const prelude = text.slice(i, open).trim(), end = closing(text, open), body = text.slice(open + 1, end);
      if (GROUPING.test(prelude)) { out.push([prelude, '']); walk(body); }
      else out.push([prelude, body.trim()]);
      i = end + 1;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//gu, ''));
  return out;
}

function scopeBlock(css, root, rename) {
  let out = '', i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) { if (css.slice(i).trim()) throw Error(`Unexpected kit CSS: ${css.slice(i).trim().slice(0, 60)}`); break; }
    const prelude = css.slice(i, open).trim(), end = closing(css, open), body = css.slice(open + 1, end);
    if (prelude.startsWith('@keyframes')) out += `@keyframes ${rename(prelude.slice(10).trim())}{${body}}`;
    else if (GROUPING.test(prelude)) out += `${prelude}{${scopeBlock(body, root, rename)}}`;
    else if (prelude.startsWith('@')) throw Error(`Unhandled at-rule in kit CSS: ${prelude}`);
    else out += `${splitTop(prelude).map(sel => scopeSelector(sel, root)).join(',')}{${body.trim()}}`;
    out += '\n';
    i = end + 1;
  }
  return out;
}

const keyframeNames = css => [...css.replace(/\/\*[\s\S]*?\*\//gu, '').matchAll(/@keyframes\s+([\w-]+)/gu)].map(match => match[1]);
const renamer = (names, root) => name => names.includes(name) ? `${name}--${root}` : name;
/** Points animations at the renamed keyframes. */
function renameAnimations(text, names, root) {
  for (const name of names) text = text.replace(new RegExp(`(animation(?:-name)?\\s*:[^;}]*?)\\b${name}\\b(?!--)`, 'gu'), `$1${name}--${root}`);
  return text;
}

/** The kit's CSS, scoped under `.${root}`. Comments are dropped; declarations are kept byte for byte. */
export function scopeKitCss(css, root = KIT_ROOT) {
  const names = keyframeNames(css);
  return renameAnimations(scopeBlock(css.replace(/\/\*[\s\S]*?\*\//gu, ''), root, renamer(names, root)), names, root);
}

/**
 * Problems with a scoped copy, compared with the kit's own CSS: a selector without the scope, a rule added, lost or
 * reordered, or a declaration that differs other than by the keyframe rename. Empty means the copy is faithful.
 */
export function checkScoped(css, scoped = scopeKitCss(css), root = KIT_ROOT) {
  const problems = [], names = keyframeNames(css);
  const before = listRules(css), after = listRules(scoped);
  if (before.length !== after.length) return [`rule count ${after.length} differs from the kit's ${before.length}`];
  before.forEach(([prelude, body], index) => {
    const [scopedPrelude, scopedBody] = after[index];
    if (prelude.startsWith('@keyframes')) {
      if (scopedPrelude !== `${prelude}--${root}` || scopedBody !== body) problems.push(`keyframes changed: ${prelude}`);
    } else if (prelude.startsWith('@')) {
      if (scopedPrelude !== prelude) problems.push(`at-rule changed: ${prelude}`);
    } else {
      for (const part of splitTop(scopedPrelude)) if (!part.includes(`.${root}`)) problems.push(`unscoped: ${part}`);
      if (splitTop(scopedPrelude).length !== splitTop(prelude).length) problems.push(`selector list changed: ${prelude}`);
      if (scopedBody !== renameAnimations(body, names, root)) problems.push(`declarations changed: ${prelude}`);
    }
  });
  return problems;
}

/** The kit's two style sheets, as the build reads them. */
export function readKitCss(pluginDir) {
  const read = name => fs.readFileSync(path.join(pluginDir, 'src/kit', name), 'utf8');
  return `${read('tokens.css')}\n${read('kit.css')}`;
}

/** The block esbuild.config.mjs appends to styles.css. Fails the build if the copy would not be faithful. */
export function kitStyles(pluginDir, root = KIT_ROOT) {
  const css = readKitCss(pluginDir), scoped = scopeKitCss(css, root), problems = checkScoped(css, scoped, root);
  if (problems.length) throw Error(`Kit CSS cannot be scoped faithfully:\n${problems.join('\n')}`);
  return `${KIT_MARKER}\n${scoped}`;
}
