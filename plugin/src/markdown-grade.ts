import type {App} from 'obsidian';
import {DocumentIssue, markdownGradeSetting, writesPlainTitles} from './document-defaults';
import {listScope} from './markdown-list';
import {inspectMarkdown,visibleInlineRuns} from './markdown-regions';
import {splitMediaFrontmatter} from './media-frontmatter';
import {quickNoteCalloutOf, summaryCalloutsOf} from './note-callouts';
import {reviewHeadings} from './review-order';
import {titleGrade} from './title-grade';

const regions = {standaloneDollar:true, standaloneDetailsClose:true};
const stamp = '<!-- library-grade:v1 -->';
const conflict = () => new DocumentIssue('The Grade section has changed. Check its heading and Markdown before changing the grade.');
function note(source: string) {
    // An ungraded title can have no properties. Never treat a broken header as body text.
    if (!/^\uFEFF?---\r?\n/u.test(source)) return {grade:'',body:source,front:''};
    const empty = /^\uFEFF?---\r?\n---(?:\r?\n|$)/u.exec(source);
    if (empty) return {grade:'',body:source.slice(empty[0].length),front:empty[0]};
    const {fm,body} = splitMediaFrontmatter(source);
    return {grade:titleGrade(fm),body,front:source.slice(0,source.length - body.length)};
}

function section(grade: string,nl: string) {
    return '## Grade' + nl + nl + '**' + grade + '** ' + stamp;
}

// A blank line terminates a CommonMark HTML block, not the surrounding authored
// HTML element. Keep its examples out of ownership even after such a blank.
function htmlContainers(body: string) {
    const protectedAt = new Set<number>();
    const tokens: Array<{at:number; name:string; close:boolean; single:boolean}> = [];
    // Consume complete quoted attributes (including multiline values). Text in an
    // attribute that looks like an end tag must never close its container.
    const tag = /<(\/?)([a-z][a-z0-9-]*)(?=[ \t\r\n/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/giu;
    const voidTag = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/u;
    const masked = body.replace(tag,(raw:string,slash:string,name:string,at:number) => {
        let slashStart = at;
        while (slashStart > 0 && body[slashStart-1] === '\\') slashStart--;
        if ((at-slashStart) % 2) return raw;
        tokens.push({at,name:name.toLowerCase(),close:!!slash,single:raw.endsWith('/>') || voidTag.test(name.toLowerCase())});
        return raw.replace(/[^\r\n]/gu,char => 'x'.repeat(char.length));
    });
    const stack: Array<{name:string; at:number}> = [];
    let cursor = 0;
    if (tokens.length) inspectMarkdown(masked,(line,at,hidden) => {
        if (stack.length) protectedAt.add(at);
        while (cursor < tokens.length && tokens[cursor].at < at + line.length + 1) {
            const token = tokens[cursor++], pos = token.at - at;
            if (hidden || pos < 0 || token.single) continue;
            const safe = line.replaceAll('\u0000','x');
            const probe = safe.slice(0,pos) + '\u0000' + safe.slice(pos + 1);
            if (!visibleInlineRuns(probe).some(part => part.includes('\u0000'))) continue;
            if (token.close) {
                if (stack.at(-1)?.name === token.name) stack.pop();
            } else stack.push(token);
        }
    },regions);
    return {protectedAt,openFrom:stack[0]?.at};
}

function inventory(body: string) {
    const rows: number[] = [];
    let interactive = false, authoredLabel = false;
    const html = htmlContainers(body);
    const nesting = listScope();
    const literal = inspectMarkdown(body,(line,at,hidden) => {
        const nested = line.trim() && nesting(line) === 'nested';
        if (html.protectedAt.has(at)) return;
        // Four-space continuation text can open a real fence inside an existing list.
        if (nested && /^[ \t]+(?:`{3,}|~{3,})[ \t]*(?:library|base)\b/iu.test(line)) interactive = true;
        if (hidden) return;
        if (/^ {0,3}(?:grade[ \t]*:|(?:\*{1,2}|_{1,2})grade(?::(?:\*{1,2}|_{1,2})|(?:\*{1,2}|_{1,2}):))(?:[ \t]|$)/iu.test(line)) authoredLabel = true;
        if (/^ {0,3}(?:(?:>[ \t]?|(?:[-+*]|\d{1,9}[.)])[ \t]{1,4}) {0,3})*(?:`{3,}|~{3,})[ \t]*(?:library|base)\b/iu.test(line)) interactive = true;
        // Do not mistake a quoted, indented, inline-code or prose example for our property.
        if (/^(?:\*\*|<!--[ \t]*library-grade:)/u.test(line) && /<!--[ \t]*library-grade:/iu.test(line)) rows.push(at);
    }, regions);
    const heads = reviewHeadings(body,false,2,false,regions).filter(h => !html.protectedAt.has(h.at));
    // With no closing tag, a later stamped row might be a moved real Grade,
    // not an HTML example. Never add a duplicate or silently leave it stale.
    const uncertain = html.openFrom !== undefined && /^\*\*[^\r\n]*<!--[ \t]*library-grade:/imu.test(body.slice(html.openFrom));
    return {rows,interactive,authoredLabel,heads,uncertain,open:!!(literal.fence || literal.closing || html.openFrom !== undefined),grades:heads.filter(h => h.level === 2 && h.title.toLowerCase() === 'grade')};
}

function opening(body: string, inv: ReturnType<typeof inventory>) {
    const quick = quickNoteCalloutOf(body), summaries = summaryCalloutsOf(body);
    const first = inv.heads[0];
    const titleEnd = first?.level === 1 && !body.slice(0,first.at).trim()
        ? first.at + body.slice(first.at,first.after).replace(/\r?\n$/u,'').length : 0;
    const at = quick?.end ?? titleEnd, summary = summaries[0];
    if (summaries.length > 1 || (quick && (quick.start < titleEnd || body.slice(titleEnd,quick.start).trim()))
        || (summary && (summary.start < at || body.slice(at,summary.start).trim()))) throw conflict();
    let end = summary?.end ?? at;
    // Legacy notes can use an ordinary heading for a pinned summary instead of a callout.
    for (const h of inv.heads) {
        if (h.at < end || h.level === 0) continue;
        if (h.level !== 2 || body.slice(end,h.at).trim() || !/^(?:quick note|summary|overview|synopsis|season overview)$/iu.test(h.title)) break;
        end = h.at + body.slice(h.at,h.end).replace(/(?:\r?\n[ \t]*)+$/u,'').length;
    }
    // A grade H2 would make an unheaded introduction (or a leading H3)
    // its child. Leave the introduction intact, up to the next real H1/H2.
    const boundary = inv.heads.find(h => h.at >= end && h.level > 0);
    const gap = body.slice(end,boundary?.at ?? body.length);
    if (gap.trim()) {
        if (!boundary && inv.open) throw new DocumentIssue('Close the Markdown example before adding a Grade section.');
        end += gap.replace(/(?:\r?\n[ \t]*)+$/u,'').length;
    }
    return end;
}

function owned(body: string, inv: ReturnType<typeof inventory>, grade: string) {
    if (!inv.rows.length) return;
    if (!grade || inv.rows.length !== 1 || inv.grades.length !== 1) throw conflict();
    const h = inv.grades[0], start = h.at, nl = body.startsWith('## Grade\r\n',start) ? '\r\n' : '\n';
    const raw = section(grade,nl), end = start + raw.length;
    if (!body.startsWith(raw,start)
        || inv.rows[0] !== start + '## Grade'.length + 2 * nl.length
        || (end < body.length && !/^\r?\n/u.test(body.slice(end)))) throw conflict();
    const nextHeading = inv.heads.find(h => h.level > 0 && h.at > start);
    const hasWriting = !!body.slice(end,nextHeading?.at ?? body.length).trim();
    return {start,end,nl,hasWriting};
}

/** A pure postimage transform for a caller that already verified a single title write.
 * Rating remains authoritative; neither the folder nor an app render is permission to write.
 * Throw before the surrounding atomic write if the two preimages disagree about ownership. */
export function reconcileMarkdownGrade(app: App,before: string,after: string,explicit = false): string {
    const enabled = markdownGradeSetting(app);
    if (enabled === undefined) return after;
    if (!enabled && !before.includes('library-grade:') && !after.includes('library-grade:')) return after;
    if (!writesPlainTitles(app) && !before.includes('library-grade:') && !after.includes('library-grade:')) return after;
    const old = note(before), next = before === after ? old : note(after);
    if (!explicit && old.grade === next.grade) return after;
    if (!old.grade && !next.grade && !before.includes('library-grade:') && !after.includes('library-grade:')) return after;
    const oldInv = inventory(old.body), inv = old.body === next.body ? oldInv : inventory(next.body);
    if (oldInv.uncertain || inv.uncertain) throw conflict();
    const was = owned(old.body,oldInv,old.grade), now = old.body === next.body ? was : owned(next.body,inv,old.grade);
    if (!!was !== !!now) throw conflict();
    if (now) {
        if (enabled && next.grade === old.grade) return after;
        if (enabled && next.grade) return next.front + next.body.slice(0,now.start) + section(next.grade,now.nl) + next.body.slice(now.end);
        // If the owner wrote under this heading, removing it would reparent
        // their text into (for instance) Review, where a later edit can erase it.
        if (now.hasWriting) return next.front + next.body.slice(0,now.start + '## Grade'.length) + next.body.slice(now.end);
        // Reverse just the separator we inserted. A hand-written paragraph after the value survives.
        let start = now.start, end = now.end;
        // The whole section can be moved by the user. Away from its original
        // insertion point, preserve every surrounding byte, including blank lines.
        if (!start && next.body.startsWith(now.nl + now.nl,end)) end += 2 * now.nl.length;
        else if (start) {
            let pinnedEnd: number | undefined;
            try {pinnedEnd = opening(next.body,inv);} catch { /* Relocated or customized openings are not ours. */ }
            if (pinnedEnd && start === pinnedEnd + 2 * now.nl.length) start = pinnedEnd;
        }
        return next.front + next.body.slice(0,start) + next.body.slice(end);
    }
    // An authored Grade section (including Setext) is never enrolled or rewritten.
    if (!enabled || !next.grade || !writesPlainTitles(app) || inv.interactive || oldInv.interactive || inv.grades.length || oldInv.grades.length || inv.authoredLabel || oldInv.authoredLabel) return after;
    const at = opening(next.body,inv), nl = after.includes('\r\n') ? '\r\n' : '\n';
    const front = next.front && !next.front.endsWith('\n') ? next.front + nl : next.front;
    return front + next.body.slice(0,at) + (at ? nl + nl : '') + section(next.grade,nl) + (at ? '' : nl + nl) + next.body.slice(at);
}
