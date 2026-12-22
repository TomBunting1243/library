import {type App} from 'obsidian';
import {DocumentIssue, defaultFor, writesPlainTitles, type DocumentKind} from './document-defaults';
import {blockLabels, indexKind, parseTemplate, type TemplatePart} from './document-template';
import {DERIVED_BLOCKS} from './document-derived';
import {inspectMarkdown} from './markdown-regions';
import {documentSlots, embeddedSection, reviewHeadings, reviewSource} from './review-order';
import {quickNoteCalloutOf, QUICK_NOTE_CALLOUT, setOpeningVisibility, summaryCalloutOf, summaryCalloutsOf} from './note-callouts';
import {readQuickNote} from './quick-note-text';
import {splitMediaFrontmatter} from './media-frontmatter';
import {tvNoteKind} from './tv-schema';
import {parseHubInput} from './hub-input';
import {hubStatusSection} from './hub-markdown';
import {HUB_SECTIONS} from './hub-sections';

import {reconcileMarkdownGrade} from './markdown-grade';
import {plainNewTitle} from './document-plain';
import {hubControls,hubBlock,defaultShelf,type HubShelf} from './document-hub';

interface Span {start: number; end: number; id: string; combined?: boolean; shelf?: HubShelf}
const marker = /^```library\r?\nview document-block \{"block":"([a-z-]+)"\}\r?\n```(?=\r?\n|$)/u;
const legacyBlock = /^```library\r?\nview (media-stacks|(?:Resources\/Views\/)?media-chart)\r?\n```(?=\r?\n|$)/u;
const imageSlot = (kind: DocumentKind, id: string) => kind === 'movie' && id === 'stills' || kind === 'game' && id === 'screenshots';
const hubMarker = /^```library\r?\nview (?:Resources\/Views\/)?media-hub(?:\/view\.js)?[ \t]+(\{[^\n]+\})[ \t]*\r?\n```(?=\r?\n|$)/u;
const placement = (id: string) => '```library\nview document-block ' + JSON.stringify({block:id}) + '\n```';
const slot = (id: string, text: string) => `<!-- folio-slot:${id} -->\n\n${text ? text + '\n\n' : ''}<!-- /folio-slot:${id} -->`;
const ambiguous = () => new DocumentIssue('Library can’t separate these sections safely. Check the headings and Markdown blocks.');
const trimBreaks = (text: string) => text.replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/gu,'');
const derived = (kind: DocumentKind): readonly string[] => indexKind(kind) ? [] : DERIVED_BLOCKS[kind];
/** Index notes also accept spaces after either delimiter. Never inventory YAML comments as headings. */
function header(source: string): string {
    const opening = /^\uFEFF?---[ \t]*\r?\n/u.exec(source);
    if (!opening) return source.startsWith('\uFEFF') ? '\uFEFF' : '';
    const start = opening[0].length;
    const close = /(?:^|\n)---[ \t]*(?:\r?\n|$)/u.exec(source.slice(start));
    if (!close) throw ambiguous();
    return source.slice(0,start + close.index + close[0].length);
}

/** Only the first new body needs a line ending after a properties-only file. */
function assemble(front: string, body: string, nl: string) {
    const prefix = front.length > 1 && body && !front.endsWith('\n') ? front + nl : front;
    const content = prefix + body;
    if (header(content) !== prefix) throw ambiguous();
    return content;
}

function headingIDs(kind: DocumentKind) {
    // An index label can differ from its Markdown anchor. Never claim an author’s
    // own “Search” heading when the generated section lives at “Lenses”.
    const ids = new Map<string,string>();
    if (indexKind(kind)) {
        for (const item of HUB_SECTIONS) if (kind === item.hub + '-index') ids.set(item.heading.toLowerCase(),item.key);
    } else {
        for (const [id,title] of Object.entries(blockLabels(kind))) ids.set(title.toLowerCase(),id);
        ids.set('review','review');
        ids.set('summary','summary');
        if (kind === 'movie') ids.set('rewatches','history');
        if (kind === 'book') ids.set('reading history','reading-log');
    }
    return ids;
}

/** Delimit whole, explicitly previewed Markdown sections. Never splice the contents of a table or paragraph. */
function inventory(body: string, kind: DocumentKind): Span[] {
    const ids = headingIDs(kind);
    const slots = documentSlots(body);
    const protectedAt = (offset: number) => slots.some(s => offset >= s.start && offset < s.end);
    const placed: Span[] = slots.map(s => ({start:s.start,end:s.end,id:s.name}));
    const anchors: Array<{start: number; id?: string}> = [];
    const heads = reviewHeadings(body,false,2,true,{standaloneDollar:true,standaloneDetailsClose:true});
    for (const heading of heads) {
        if (heading.level === 0 || protectedAt(heading.at)) continue;
        const id = heading.level === 2 ? ids.get(heading.title.toLowerCase()) : undefined;
        anchors.push({start:heading.at,id});
    }
    const {fence,closing} = inspectMarkdown(body,(line,start,hidden) => {
        if (hidden || protectedAt(start)) return;
        if (!indexKind(kind) && embeddedSection.test(line)) {
            // A heading can own its original chart or shelf. A bare legacy command
            // alongside editable prose is a separate section, even without a heading.
            const previous = anchors.filter(a => a.start < start).at(-1);
            const legacy = legacyBlock.exec(body.slice(start));
            const id = legacy?.[1] === 'media-stacks' ? (derived(kind).includes('connections') ? 'connections' : undefined)
                : !legacy ? undefined : kind === 'movie' ? 'box-office' : kind === 'game' ? 'commercial-performance' : undefined;
            if (legacy && id) {
                if (previous?.id !== id || placed.some(p => p.start > previous.start && p.start < start)) {
                    placed.push({start,end:start + legacy[0].length,id});
                }
                return;
            }
            if (previous?.id === 'review' || previous?.id === 'notes') anchors.push({start});
        }
        if (line === '```library') {
            const match = (indexKind(kind) ? hubMarker : marker).exec(body.slice(start));
            if (!match) return;
            let id = match[1], combined = false;
            let shelf: HubShelf | undefined;
            if (indexKind(kind)) {
                const input = parseHubInput(match[1]);
                if (!input || typeof input !== 'object' || !('medium' in input) || input.medium !== kind.split('-')[0]
                    || Object.keys(input).some(k => k !== 'medium' && k !== 'section' && k !== 'shelf')) throw ambiguous();
                if ('shelf' in input) {
                    shelf = defaultShelf(input.medium);
                    if (input.shelf !== shelf) throw ambiguous();
                }
                combined = !('section' in input);
                const section = 'section' in input ? input.section : 'overview';
                if (typeof section !== 'string' || !Object.hasOwn(hubControls(input.medium),section)) throw ambiguous();
                id = section;
            } else if (!derived(kind).includes(match[1])) throw ambiguous();
            placed.push({start,end:start + match[0].length,id, combined, shelf});
        }
        if (/^<!-- jack-movie-log: /u.test(line) || /^- \[ \] Add Review of \[\[/u.test(line)) anchors.push({start});
    }, {standaloneDollar:true,standaloneDetailsClose:true});
    if (fence || closing) throw ambiguous();
    for (const s of placed) anchors.push({start:s.start});
    anchors.sort((a,b) => a.start - b.start);
    for (const [i,anchor] of anchors.entries()) {
        if (!anchor.id || anchor.id === 'quick-note' || anchor.id === 'summary') continue;
        placed.push({id:anchor.id,start:anchor.start,end:anchors[i+1]?.start ?? body.length});
    }
    const seen = new Set<string>();
    let previous = 0;
    for (const span of placed.sort((a,b) => a.start - b.start)) {
        if (seen.has(span.id) || span.start < previous) throw ambiguous();
        seen.add(span.id);
        span.end = span.start + body.slice(span.start,span.end).replace(/(?:\r?\n[ \t]*)+$/u,'').length;
        previous = span.end;
    }
    return placed;
}

function leading(body: string, kind: DocumentKind) {
    if (indexKind(kind)) return {end:0, quick:'', summary:''};
    const quick = quickNoteCalloutOf(body), summary = summaryCalloutOf(body);
    if (quick?.hasEmptyCopies || summaryCalloutsOf(body).length > 1) throw ambiguous();
    const at = quick?.end ?? 0;
    if ((quick && body.slice(0,quick.start).trim()) || (summary && (summary.start < at || body.slice(at,summary.start).trim()))) throw ambiguous();
    return {end:summary?.end ?? at,quick:quick ? body.slice(quick.start,quick.end) : '',summary:summary ? body.slice(summary.start,summary.end) : ''};
}

function hubPlacements(kind: DocumentKind, spans: Span[], parts: TemplatePart[], body: string, creating = false) {
    const output = new Map<string,string>();
    if (!indexKind(kind)) return output;
    const medium = kind.split('-')[0], controls = Object.keys(hubControls(medium));
    // Only an explicit layout row can add a section. Keep an existing heading,
    // including one inside an older writing block, and never duplicate a lens.
    if ((medium === 'book' || medium === 'game') && parts.some(part => part.id === 'wishlist')
        && !spans.some(span => span.id === 'wishlist')
        && !reviewHeadings(body,false).some(h => h.level === 2 && h.title.toLowerCase() === 'wishlist')
        && !/"hubStatus"\s*:\s*"Wishlist"/u.test(body)) {
        output.set('wishlist',hubStatusSection(medium,'Wishlist','Wishlist'));
    }
    const blocks = spans.filter(s => controls.includes(s.id));
    const combined = blocks.find(s => s.combined);
    // A new file takes the saved template's shelf. Reordering a file keeps its original policy.
    const shelf = creating ? parts.find(p => p.shelf)?.shelf : blocks[0]?.shelf;
    const required = controls.filter(id => id !== 'now' || shelf !== 'off');
    if (combined) {
        if (blocks.length !== 1) throw ambiguous();
        const indices = required.map(key => parts.findIndex(part => part.id === key));
        // The stock Movies layout lacks a shelf row. Keep an older combined card together
        // unless a different control moved, in which case the legacy shelf follows attention.
        const present = indices.filter(i => i >= 0);
        if (present.every((index,i) => index === present[0] + i)) {
            if (shelf !== combined.shelf) output.set('overview',hubBlock(medium,shelf));
        } else {
            for (const section of required) output.set(section,hubBlock(medium,shelf,section));
        }
    } else if (blocks.length && (blocks.some(s => s.shelf !== shelf || !required.includes(s.id))
        || required.some(id => !blocks.some(s => s.id === id)))) throw ambiguous();
    return output;
}

const summaryHeading = (kind: DocumentKind, title: string) => kind.startsWith('tv-')
    ? /^(?:summary|synopsis|overview|season overview)$/iu.test(title) : /^summary$/iu.test(title);

function visibility(kind: DocumentKind, parts: TemplatePart[], body: string, nl: string) {
    if (indexKind(kind)) return body;
    const quick = !!parts[0].hidden, summary = !!parts[1].hidden;
    if (quick || summary) {
        for (const section of reviewHeadings(body,false)) {
            if (section.level === 2 && (quick && /^quick note$/iu.test(section.title) || summary && summaryHeading(kind,section.title))) {
                throw new DocumentIssue('Quick note or Summary uses a heading. Keep the section visible or change it to a callout.');
            }
        }
    }
    return setOpeningVisibility(body,quick,summary,kind.startsWith('tv-'),nl);
}

// A TV overview may come from properties or the episode guide. It needs the same
// pinned place as a written callout, even when the first overview arrives later.
function placeTvSummary(kind: DocumentKind, body: string, nl: string) {
    if (indexKind(kind) || !kind.startsWith('tv-')) return body;
    const {end,summary} = leading(body,kind);
    if (summary && !summary.startsWith('> [!summary|folio-hidden-auto]')) return body;
    if (reviewHeadings(body,false).some(h => h.level === 2 && summaryHeading(kind,h.title))) return body;
    const current = inventory(body,kind).find(s => s.id === 'summary');
    if (current && !body.slice(end,current.start).trim()) return body;
    const entry = current ? body.slice(current.start,current.end) : placement('summary').replace(/\n/gu,nl);
    if (current) body = body.slice(0,current.start) + body.slice(current.end).replace(/^(?:\r?\n){2}/u,'');
    const tail = body.slice(end);
    return body.slice(0,end) + (end ? nl + nl : '') + entry + (tail.startsWith(nl + nl) ? '' : tail.startsWith(nl) || !tail ? nl : nl + nl) + tail;
}

// Plain notes have no slot comments. Give an unheaded row an ordinary heading
// so a later edit to the previous Review or Notes cannot absorb its contents.
function writingRows(parts: TemplatePart[], plain: boolean) {
    const rows = new Map<string,string>(), named = new Set<string>();
    const needsHeading = new Set<string>();
    for (const part of parts) {
        if (!part.key || !part.writing) continue;
        rows.set(part.key, part.writing);
        if (!plain) continue;
        const headings = reviewHeadings(part.writing, false);
        for (const h of headings) named.add(h.title.toLowerCase());
        if (!headings.length || part.writing.slice(0,headings[0].at).trim()) needsHeading.add(part.key);
    }
    let number = 0;
    for (const key of needsHeading) {
        let name;
        do { name = ++number === 1 ? 'Writing' : 'Writing ' + number; } while (named.has(name.toLowerCase()));
        rows.set(key, '## ' + name + '\n\n' + rows.get(key));
    }
    return rows;
}

/** Compile only an unwritten, freshly generated note. Authored Markdown is never evaluated. */
export function compileDocument(kind: DocumentKind, template: string, source: string, _title?: string, plain = false) {
    plain = plain && !indexKind(kind);
    if (plain) source = plainNewTitle(source);
    const parts = parseTemplate(kind,template);
    const front = header(source), body = source.slice(front.length), nl = source.includes('\r\n') ? '\r\n' : '\n';
    const labels = blockLabels(kind), payloads = new Map<string,string>();
    const {quick,summary,end} = leading(body,kind);
    if (!indexKind(kind)) {
        payloads.set('quick-note',quick || QUICK_NOTE_CALLOUT);
        if (summary) payloads.set('summary',summary);
    }
    const spans = inventory(body,kind), hubs = hubPlacements(kind,spans,parts,body,true);
    let cursor = end, tail = '';
    const intro = indexKind(kind) ? /^# [^\r\n]+\r?\n/u.exec(body)?.[0].trimEnd() : undefined;
    if (intro) cursor = intro.length;
    for (const span of spans) {
        if (span.start < cursor || body.slice(cursor,span.start).trim() || !Object.hasOwn(labels,span.id)) throw ambiguous();
        payloads.set(span.id,body.slice(span.start,span.end));
        cursor = span.end;
    }
    if (body.slice(cursor).trim()) {
        tail = trimBreaks(body.slice(cursor));
        if (!tail.split(/\r?\n/u).every(line => !line || /^<!-- jack-movie-log: [\w-]+ [a-f0-9]{16} -->$/u.test(line))) throw ambiguous();
    }
    const writing = writingRows(parts,plain);
    const selected = new Set(parts.map(p => p.id));
    for (const id of payloads.keys()) if (!selected.has(id)) throw new DocumentIssue(`Include ${labels[id]} in the template to keep this note’s content.`);
    const empty: string[] = [], rendered: string[] = intro ? [intro] : [];
    for (const part of parts) {
        const id = part.id;
        if (!id) {
            rendered.push(plain ? writing.get(part.key!)! : slot(part.key!,part.writing!));
            continue;
        }
        const value = hubs.get(id) ?? payloads.get(id) ?? (!plain && derived(kind).includes(id) ? placement(id) : '');
        if (!value && !(indexKind(kind) && Object.hasOwn(hubControls(kind.split('-')[0]),id))) empty.push(labels[id]);
        if (!plain && (id === 'review' || id === 'notes' || !value && imageSlot(kind,id))) rendered.push(slot(id,value));
        else if (value) rendered.push(value);
    }
    if (tail) rendered.push(tail);
    const output = visibility(kind,parts,rendered.join('\n\n').replace(/\r?\n/gu,nl) + nl,nl);
    if (!indexKind(kind) && reviewSource(output).value !== reviewSource(body).value) throw ambiguous();
    return {content:assemble(front,output,nl),empty,writing,hidden:parts.flatMap(p => p.hidden ? [labels[p.id!]] : [])};
}

export function prepareNewNote(app: App, kind: DocumentKind, source: string, title?: string): string {
    const saved = defaultFor(app,kind);
    const plain = !indexKind(kind) && writesPlainTitles(app);
    const result = saved ? compileDocument(kind,saved.body,source,title,plain).content : plain ? plainNewTitle(source) : source;
    if (plain && /^ {0,3}(?:```|~~~)[ \t]*(?:library|base)\b/imu.test(result)) {
        throw new DocumentIssue('This title contains a Library or Bases block. Check the Markdown before adding it in plain Markdown mode.');
    }
    return plain ? reconcileMarkdownGrade(app,result,result,true) : result;
}

export function prepareNewTvNote(app: App, path: string, source: string) {
    if (!writesPlainTitles(app) && !defaultFor(app,'tv-show') && !defaultFor(app,'tv-season') && !defaultFor(app,'tv-episode')) return source;
    const {fm} = splitMediaFrontmatter(source), kind = tvNoteKind(fm,path);
    if (!kind) throw ambiguous();
    return prepareNewNote(app,kind,source);
}

function orderedIds(parts: TemplatePart[]) {
    return parts.flatMap(p => p.id === 'quick-note' || p.id === 'summary' ? [] : [p.id ?? p.key!]);
}

/** Existing sections move as opaque slices. Unselected material occupies the same gap.
 * A writing row that isn't already present never adds the template author's words. */
export function arrangeExisting(kind: DocumentKind, template: string, source: string): string {
    const parts = parseTemplate(kind,template);
    const prefix = header(source), body = source.slice(prefix.length);
    const order = orderedIds(parts), nl = source.includes('\r\n') ? '\r\n' : '\n';
    const spans = inventory(body,kind), hubs = hubPlacements(kind,spans,parts,body);
    if (hubs.has('now') && !order.includes('now')) order.splice(order.indexOf('attention') + 1,0,'now');
    const selected = spans.filter(s => order.includes(s.id));
    const {end} = leading(body,kind);
    if (selected.some(s => s.start < end)) throw ambiguous();
    if (!indexKind(kind) && quickNoteCalloutOf(body)?.autoQuick) readQuickNote(source);
    const available = new Map(selected.map(s => [s.id,body.slice(s.start,s.end)]));
    const arranged: Array<{id:string; value:string}> = [];
    for (const id of order) {
        let value = hubs.get(id)?.replace(/\n/gu,nl) ?? available.get(id);
        if (!value) {
            value = derived(kind).includes(id) ? placement(id) : '';
            // Keep a durable position for the first edit or image, even when the section is empty.
            if (id === 'notes' || id === 'review' || imageSlot(kind,id)) value = slot(id,value);
            if (value) value = value.replace(/\n/gu,nl);
        }
        if (value) arranged.push({id,value});
    }
    let cursor = 0, next = 0, result = '';
    for (const [i,s] of selected.entries()) {
        if (s.start && !body.slice(0,s.start).endsWith('\n')) throw ambiguous();
        result += body.slice(cursor,s.start);
        const start = next;
        if (i === selected.length - 1) next = arranged.length;
        else {
            while (next < arranged.length && !available.has(arranged[next].id)) next++;
            next++;
        }
        result += arranged.slice(start,next).map(b => b.value).join(nl + nl);
        cursor = s.end;
    }
    result += body.slice(cursor);
    if (selected.length === 0 && arranged.length) {
        result += (body && !body.endsWith(nl + nl) ? body.endsWith(nl) ? nl : nl + nl : '') + arranged.map(b => b.value).join(nl + nl) + nl;
    }
    result = placeTvSummary(kind,visibility(kind,parts,result,nl),nl);
    if (body === result) return source;
    const after = inventory(result,kind).filter(s => order.includes(s.id));
    // A matching H2 in another H1 is not the same destination for a nested
    // heading link. Do not move existing sections across their parent boundary.
    const parents = (text: string, sections: Span[]) => {
        const headings = reviewHeadings(text,false,2,true,{standaloneDollar:true,standaloneDetailsClose:true})
            .filter(h => h.level === 1);
        return new Map(sections.map(s => [s.id, headings.filter(h => h.at < s.start).length]));
    };
    const oldParents = parents(body,selected), newParents = parents(result,after);
    for (const [id,parent] of oldParents) if (newParents.get(id) !== parent) throw ambiguous();
    if (after.length !== arranged.length || after.some((s,i) => s.id !== arranged[i].id || result.slice(s.start,s.end) !== arranged[i].value)) throw ambiguous();
    if (!indexKind(kind) && reviewSource(body).value !== reviewSource(result).value) throw ambiguous();
    return assemble(prefix,result,nl);
}

/** Summarize the actual proposal, including headings the arranger left alone. */
export function describeArrangement(kind: DocumentKind, draft: string, before: string, after: string) {
    const a = before.slice(header(before).length), b = after.slice(header(after).length);
    const original = inventory(a,kind), next = inventory(b,kind), labels = blockLabels(kind);
    const order = new Set(orderedIds(parseTemplate(kind,draft)));
    const label = (id: string) => labels[id] ?? 'Writing';
    const changes: string[] = [], preserved = new Set<string>();
    const oldIds = original.filter(s => order.has(s.id)).map(s => s.id);
    const shared = next.filter(s => oldIds.includes(s.id)).map(s => s.id);
    const moved = shared.filter((id,i) => id !== oldIds[i]);
    if (moved.length) changes.push('Reorder ' + [...new Set(moved.map(label))].join(', '));
    const placed = next.filter(s => !original.some(old => old.id === s.id)).map(s => label(s.id));
    if (placed.length) changes.push('Place ' + placed.join(', '));
    if (kind.startsWith('tv-') && original.some(s => s.id === 'summary') && next[0]?.id === 'summary' && original[0]?.id !== 'summary') {
        changes.push('Move ' + labels.summary + ' to the top');
    }
    if (!indexKind(kind)) {
        for (const [id,read] of [['quick-note',quickNoteCalloutOf],['summary',summaryCalloutOf]] as const) {
            if (!!read(a)?.hidden !== !!read(b)?.hidden) changes.push((read(b)?.hidden ? 'Hide ' : 'Show ') + labels[id]);
        }
    }
    const slots = documentSlots(a);
    for (const h of reviewHeadings(a,false)) {
        if (h.level !== 2 || slots.some(s => h.at >= s.start && h.at < s.end)) continue;
        if (!original.some(s => s.start === h.at && order.has(s.id))) preserved.add(h.title);
    }
    for (const s of slots) if (!order.has(s.name)) {
        preserved.add(a.slice(s.from,s.to).trim().split(/\r?\n/u)[0]?.replace(/^#+\s*/u,'').slice(0,90) || label(s.name));
    }
    return {preserved:[...preserved],changes};
}
