'use strict';
























const TOP = ['Quick note', 'Review', 'Notes'];
const REVIEW = {'tv-show': 'Series Review', 'tv-season': 'Season Review'};

const READWISE_H1 = new Set(['Metadata', 'Summary', 'Connected Notes', 'Highlights']);

const CALLOUT_KINDS = ['movie', 'book', 'game', 'tv-show', 'tv-season', 'tv-episode', 'podcast-episode', 'podcast-show', 'youtube-video', 'youtube-channel'];
const QUICK = '> [!quick-note] Quick note', SUMMARY = '> [!summary]';
const QUICK_OPEN = /^> ?\[!quick-note\][-+]?(?:[ \t].*)?$/u, SUMMARY_OPEN = /^> ?\[!summary\][-+]?(?:[ \t].*)?$/u;
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u;
const FIELD = /^\*{0,2}(?:Summary|Document Note)\*{0,2}::[ \t]*/u;
const quote = text => text.split('\n').map(l => (l.trim() ? '> ' + l : '>'));
const notASummary = text => {const s = text.replace(/[*_]/gu, '').trim(); return !s || /^(?:No overview available\.?|No summary (?:yet|available)\.?|None)$/iu.test(s);};

/** Body lines with a flag for "inside a fenced code block" (the fence lines themselves count as inside). */
function scan(lines) {
    const inside = []; let fence = null;
    for (const line of lines) {
        const m = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
        if (fence) {inside.push(true); if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null; continue;}
        if (m) {fence = m[1]; inside.push(true); continue;}
        inside.push(false);
    }
    return inside;
}
const heading = line => {const m = /^(#{1,6})[ \t]+(.+?)[ \t]*$/u.exec(line); return m ? {level: m[1].length, title: m[2]} : null;};

/** Splits a body into its preamble (before the first H1/H2) and H1/H2 sections, fences respected. */
function sections(body) {
    const lines = body.split('\n'), inside = scan(lines), out = [{head: null, lines: []}];
    lines.forEach((line, i) => {
        const h = inside[i] ? null : heading(line);
        if (h && h.level <= 2) out.push({head: h, raw: line, lines: []}); else out.at(-1).lines.push(line);
    });
    return out;
}
const join = parts => parts.map(s => (s.head ? [s.raw, ...s.lines] : s.lines).join('\n')).join('\n');
const blank = lines => lines.every(l => !l.trim());

function removeBlocks(body) {
    const lines = body.split('\n'), inside = scan(lines), keep = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // A fenced Meta Bind button, or a Dataview JS block that drew the old Remote Status table.
        if (inside[i] && /^ {0,3}(`{3,}|~{3,})(meta-bind-button|dataviewjs)\b/u.test(line) && (i === 0 || !inside[i - 1] || /^ {0,3}(`{3,}|~{3,})\s*$/u.test(lines[i - 1]))) {
            const lang = /^ {0,3}(?:`{3,}|~{3,})(\S+)/u.exec(line)[1], body = [];
            let j = i + 1; while (j < lines.length && inside[j] && !/^ {0,3}(`{3,}|~{3,})\s*$/u.test(lines[j])) body.push(lines[j++]);
            if (lang === 'meta-bind-button' || /dv\.table\(\["Field", "Value"\]/u.test(body.join('\n'))) {i = j; continue;}
        }
        if (inside[i]) {keep.push(line); continue;}
        // note-toolbar callouts: the opening line and every quoted line after it.
        if (/^> \[!note-toolbar/u.test(line)) {while (i + 1 < lines.length && /^>/u.test(lines[i + 1])) i++; continue;}
        // The Dataview Quick Note callout (the section replaces it).
        if (/^> \[!note\][-+]? `\$= dv\.current\(\)\["Quick Note"\][^`]*`\s*$/u.test(line)) continue;
        // A line that is only a Meta Bind input or view, with or without a label.
        if (/^(?:[-*] )?(?:\*\*[^*]+:?\*\*:? ?|[A-Z][\w ]{0,20}: )?`(?:INPUT|VIEW)\[[^`]*\]`(?: ?\*\*[^*]+\*\* ?`(?:INPUT|VIEW)\[[^`]*\]`)*\s*$/u.test(line)) continue;
        keep.push(line);
    }
    return keep.join('\n');
}

/** The preamble: drop the TV infobox table, turn an attention summary into its paragraph, drop empty Readwise labels. */
function preamble(lines) {
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\| *!\[\]\([^)]*\) *\|.*\*\*(?:Show|Status|Season|Creator):\*\*/u.test(line) && /^\| *:?-{3,}/u.test(lines[i + 1] ?? '')) {i++; continue;}
        const att = /^> \[!attention\][-+]? \*.*\*\s*$/u.exec(line);
        if (att) {
            const text = []; while (i + 1 < lines.length && /^>/u.test(lines[i + 1])) text.push(lines[++i].replace(/^> ?/u, ''));
            const words = text.join('\n').trim();
            if (words && !/^No summary available\.?$/u.test(words)) out.push(words);
            continue;
        }
        if (/^(?:Document Note|Summary)::[ \t]*$/u.test(line)) continue;
        out.push(line);
    }
    return out;
}

/** What a line above the first heading is: summary text (p), a plain quote (q), a Readwise summary field (f), a list
 *  item (L), blank (_), or anything else (x: a callout, image, table, field, marker, rule, fence, link back). */
function lineKind(line) {
    if (!line.trim()) return '_';
    if (/^>\s*\[!/u.test(line)) return 'x';
    if (/^>/u.test(line)) return 'q';
    if (FIELD.test(line) && line.replace(FIELD, '').trim()) return 'f';
    if (RULE.test(line) || /^\s*\||^\s*!\[|^\s*<|^\s*(?:←|<-)|`(?:VIEW|INPUT)\[|^==(?:CODEX|CLAUDE)==\s*$|^\*{0,2}[^:*\n]{1,40}\*{0,2}::|^ {0,3}(?:`{3,}|~{3,})|^ {0,3}(?:[-*+]|\d+[.)])[ \t]*$/u.test(line)) return 'x';
    if (/^ {0,3}(?:[-*+]|\d+[.)])[ \t]+\S/u.test(line)) return 'L';
    return 'p';
}
/** The lines above the first heading with the summary as its callout (unchanged when there's none, or one already). */
function summaryCallout(lines) {
    const inside = scan(lines), kinds = lines.map((l, i) => (inside[i] ? 'x' : lineKind(l)));
    if (lines.some((l, i) => !inside[i] && SUMMARY_OPEN.test(l))) return lines;
    // The summary comes before the Quick note: whatever sits below its callout (an old book block after the break) isn't it.
    const stop = lines.findIndex((l, i) => !inside[i] && QUICK_OPEN.test(l));
    const s = kinds.findIndex((k, i) => (stop < 0 || i < stop) && (k === 'p' || k === 'q' || k === 'f'));
    if (s < 0) return lines;
    let e = s;
    for (let i = s; i < lines.length && 'pqfL_'.includes(kinds[i]); i++) if (kinds[i] !== '_') e = i;
    let text = lines.slice(s, e + 1).map((l, i) => (kinds[s + i] === 'q' ? l.replace(/^> ?/u, '') : kinds[s + i] === 'f' ? l.replace(FIELD, '') : l)).join('\n').trim();
    const italic = /^([*_])([^\n]+)\1$/u.exec(text);
    if (italic && !italic[2].includes(italic[1]) && italic[2].trim() === italic[2]) text = italic[2];
    if (notASummary(text)) return lines;
    const before = s > 0 && lines[s - 1].trim() ? [''] : [], after = e + 1 < lines.length && lines[e + 1].trim() ? [''] : [];
    return [...lines.slice(0, s), ...before, SUMMARY, ...quote(text), ...after, ...lines.slice(e + 1)];
}

function callouts(content, kind) {
    if (!CALLOUT_KINDS.includes(kind)) return content;
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    const text = content.replace(/\r\n/gu, '\n');
    const fm = /^---\n[\s\S]*?\n---(?:\n|$)/u.exec(text)?.[0] ?? '';
    let lines = text.slice(fm.length).split('\n'), inside = scan(lines);
    const first = lines.findIndex((l, i) => !inside[i] && heading(l)?.level <= 2);
    const top = first < 0 ? lines.length : first;
    lines = [...summaryCallout(lines.slice(0, top)), ...lines.slice(top)];
    inside = scan(lines);
    const heads = lines.map((l, i) => (inside[i] ? null : heading(l)));
    const at = heads.findIndex(h => h?.level === 2 && h.title === 'Quick note');
    if (at >= 0) {
        if (heads.filter(h => h?.level === 2 && h.title === 'Quick note').length > 1 || lines.some((l, i) => !inside[i] && QUICK_OPEN.test(l))) throw new Error('Two "Quick note" sections need a hand check');
        let end = at + 1;
        while (end < lines.length && !(heads[end] && heads[end].level <= 2)) end++;
        let r = at + 1;
        while (r < end && (inside[r] || !RULE.test(lines[r]))) r++;
        // The words run from the heading to the old thematic break (or the next section); one blank line follows the callout.
        const words = lines.slice(at + 1, r).join('\n').trim() ? lines.slice(at + 1, r).join('\n').replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/gu, '') : '';
        const before = at > 0 && lines[at - 1].trim() ? [''] : [], after = r < lines.length ? [''] : [];
        lines = [...lines.slice(0, at), ...before, QUICK, ...(words ? quote(words) : []), ...after, ...lines.slice(r)];
    }
    lines = quickFirst(lines);
    const next = fm + lines.join('\n');
    return nl === '\n' ? next : next.replace(/\n/gu, '\r\n');
}
/** The Quick note callout above the summary callout (both above the first heading); unchanged when it already is. */
function quickFirst(lines) {
    const inside = scan(lines), first = lines.findIndex((l, i) => !inside[i] && heading(l)?.level <= 2);
    const top = first < 0 ? lines.length : first, at = re => lines.findIndex((l, i) => i < top && !inside[i] && re.test(l));
    const s = at(SUMMARY_OPEN), q = at(QUICK_OPEN);
    if (s < 0 || q < 0 || q < s) return lines;
    let e = q + 1;
    while (e < lines.length && /^>/u.test(lines[e])) e++;
    const block = lines.slice(q, e), rest = [...lines.slice(0, q), ...lines.slice(e)];
    // The blank line that followed the Quick note goes with it (one blank line stays between what was around it).
    if (q > 0 && !rest[q - 1].trim() && (q >= rest.length || !rest[q].trim())) rest.splice(q, 1);
    return [...rest.slice(0, s), ...block, '', ...rest.slice(s)];
}

function shape(content, kind) {

    if (kind === 'tv-episode') return callouts(content, kind);
    if (!['movie', 'book', 'game', 'tv-show', 'tv-season'].includes(kind)) return content;
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    const text = content.replace(/\r\n/gu, '\n');
    const fm = /^---\n[\s\S]*?\n---(?:\n|$)/u.exec(text)?.[0] ?? '';
    let body = removeBlocks(text.slice(fm.length));
    let parts = sections(body);
    parts[0].lines = preamble(parts[0].lines);
    const review = REVIEW[kind] ?? 'Review', want = [TOP[0], review, TOP[2]], isTop = t => want.includes(t);
    const rest = [], top = new Map(), readwise = [];
    for (const s of parts.slice(1)) {
        const t = s.head.title;
        if (s.head.level === 2 && isTop(t)) {
            if (top.has(t)) throw new Error('Two "' + t + '" sections need a hand check');
            top.set(t, s); continue;
        }
        // The old Readwise H1 block sitting inside the top block moves below it.
        if (s.head.level === 1 && READWISE_H1.has(t) && kind === 'book') {readwise.push(s); continue;}
        if (s.head.level === 1 && t === 'Supporting Material') {s.head = {level: 2, title: t}; s.raw = '## Supporting Material';}
        if (s.head.level === 2 && /^New highlights added /u.test(t)) {s.head = {level: 3, title: t}; s.raw = '### ' + t; const prev = rest.at(-1); if (prev) {prev.lines.push(s.raw, ...s.lines); continue;}}
        rest.push(s);
    }
    // Readwise H1 sections become H2 sections after the top block (an empty one is dropped; one whose title is already a
    // section of the note joins it).
    const moved = [];
    for (const s of readwise) {
        if (blank(s.lines)) continue;
        const same = rest.find(r => r.head.level === 2 && r.head.title === s.head.title);
        if (same) {same.lines = [...s.lines.filter((l, i, a) => i < a.length - 1 || l.trim()), '', ...same.lines]; continue;}
        moved.push({head: {level: 2, title: s.head.title}, raw: '## ' + s.head.title, lines: s.lines});
    }
    // Details: a Publisher row that says only Unknown carries no fact.
    for (const s of rest) if (s.head.title === 'Details') s.lines = s.lines.filter(l => !/^\| \*\*Publisher\*\* \| Unknown \|\s*$/u.test(l));

    const quickCallout = parts[0].lines.some(l => QUICK_OPEN.test(l));
    if (quickCallout && top.has(TOP[0])) throw new Error('Two "Quick note" sections need a hand check');
    const head = want.filter(t => t === TOP[0] ? !quickCallout : top.has(t) && !blank(top.get(t).lines)).map(t => top.get(t) ?? {head: {level: 2, title: t}, raw: '## ' + t, lines: ['']});
    body = join([parts[0], ...head, ...moved, ...rest]);
    // Tidy: blank-line runs outside code blocks shrink to one blank line; one blank line before each heading.
    const lines = body.split('\n'), inside = scan(lines), out = [];
    lines.forEach((line, i) => {
        if (!inside[i] && !line.trim()) {if (out.length && !out.at(-1).trim() && !inside[i - 1]) return; out.push(''); return;}
        if (!inside[i] && heading(line)?.level <= 2 && out.length && out.at(-1).trim() && !(inside[i - 1])) out.push('');
        out.push(line);
    });
    while (out.length && !out[0].trim()) out.shift();
    while (out.length && !out.at(-1).trim()) out.pop();
    const next = fm + (fm ? '\n' : '') + out.join('\n') + '\n';
    return callouts(nl === '\n' ? next : next.replace(/\n/gu, '\r\n'), kind);
}

/** The note kind from its path and properties, as Library reads it (TV by folder, the rest by Type). */
function kindOf(path, fm = {}) {
    const name = path.split('/').pop().replace(/\.md$/u, ''), tags = (Array.isArray(fm.tags) ? fm.tags : []).map(String);
    if (path.startsWith('Library/TV/')) {
        if (/^S\d+ E\d+ · /u.test(name) || fm['Episode Number'] !== undefined || tags.includes('TV/Episode')) return 'tv-episode';
        if (tags.includes('TV/Season') || /\(Season \d+\)$/iu.test(name) || (fm.Show !== undefined && fm.Season !== undefined)) return 'tv-season';
        if (fm.Type === 'tv' || fm.Series === true || tags.includes('TV/Series')) return 'tv-show';
        return null;
    }
    return {movie: 'movie', book: 'book', game: 'game'}[String(fm.Type)] ?? null;
}

const api = {shape, callouts, quickFirst, kindOf, CALLOUT_KINDS};
module.exports = function libraryNoteShape() {return api;};
Object.assign(module.exports, api);
