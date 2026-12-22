import {DocumentIssue, type DocumentKind} from './document-defaults';
import {HUB_SECTIONS} from './hub-sections';
import {inspectMarkdown} from './markdown-regions';
import {hubControls, type HubShelf} from './document-hub';
import {reviewHeadings} from './review-order';
import {summaryCalloutOf} from './note-callouts';

const titleBlocks: Record<Exclude<DocumentKind, `${string}-index`>, string[]> = {
    movie: ['review','notes','history','details','connections','box-office','awards','credits','stills'],
    book: ['review','notes','reading-log','details','highlights','connections','credits'],
    game: ['review','notes','playthroughs','progress','details','screenshots','commercial-performance','credits','connections'],
    'tv-show': ['review','notes','seasons','history','details','air-dates','credits','connections'],
    'tv-season': ['review','notes','episodes','history','details','air-dates','credits','connections'],
    'tv-episode': ['review','notes','in-season','history','details','air-dates','credits','connections'],
};
const names: Record<string, string> = {
    'quick-note':'Quick note', 'reading-log':'Reading log', 'box-office':'Box office', 'air-dates':'Air dates',
    'in-season':'In this season', 'commercial-performance':'Commercial performance', 'supporting-material':'Supporting material',
};

export function indexKind(kind: DocumentKind): kind is Extract<DocumentKind, `${string}-index`> {
    return kind.endsWith('-index');
}
export function blockLabels(kind: DocumentKind): Record<string, string> {
    if (indexKind(kind)) {
        const sections = HUB_SECTIONS.filter(s => s.hub === kind.split('-')[0]);
        return {...hubControls(kind.split('-')[0]), ...Object.fromEntries(sections.map(s => [s.key,s.label]))};
    }
    const ids = ['quick-note','summary',...titleBlocks[kind],...(!kind.startsWith('tv-') ? ['readwise'] : []),'supporting-material'];
    const labels: Record<string, string> = Object.fromEntries(ids.map(id => [id, names[id] ?? id[0].toUpperCase() + id.slice(1)]));
    if (kind === 'tv-season') {labels.summary = 'Season overview'; labels.review = 'Season review';}
    if (kind === 'tv-show') labels.review = 'Series review';
    return labels;
}
export const stockTemplate = (kind: DocumentKind, includeWishlist = false) => Object.keys(blockLabels(kind))
    .filter(id => id !== 'find' && (id !== 'wishlist' || includeWishlist) && !(kind === 'movie-index' && id === 'now'))
    .map(id => {
        const mode = kind === 'movie-index' && id === 'overview' ? ' off' : id === 'now' ? ' active' : '';
        return `{{ block:${id}${mode} }}`;
    }).join('\n\n');
export interface TemplatePart {
    id?: string;
    key?: string;
    writing?: string;
    hidden?: boolean;
    shelf?: HubShelf;
    text: string;
    start: number;
    end: number;
}

// This beta persists only ordered rows. Writing is literal Markdown in a distinct row.
// A stable identity lets us move an older note's edited content without copying the template over it.
const directive = /^\{\{ block:([a-z][a-z0-9-]*)(?: (hidden|active|off))? \}\}$/u;
const writingRecord = /^(writing-[0-9a-f-]{36}) (.+)$/u;
const unsafe = /<%|<\s*\/?[a-z][^>]*>|obsidian(?:%3a|:)|(?:javascript|\bdata|vbscript)\s*:\/{0,2}|\[!note-toolbar|`[ \t]*(?:\$?=|(?:input|view|button)\[)|(?:^|[>\s])(?:`{3,}|~{3,})[ \t]*(?!text\b|plaintext\b|md\b|markdown\b)[a-z0-9_-]|<!--\s*\/?(?:folio-|jack-)/imu;
const malformed = () => new DocumentIssue('Library couldn’t read this layout. Choose Restore default to start over.');

export function wrapWriting(text: string, key = 'writing-' + crypto.randomUUID()): string {
    return key + ' ' + JSON.stringify(text);
}

function validateWriting(kind: DocumentKind, text: string, hasWishlist: boolean) {
    if (!text.trim()) throw new DocumentIssue('Enter some text or choose Cancel.');
    if (unsafe.test(text) || /\r(?!\n)|\0/u.test(text)) throw new DocumentIssue('Use plain Markdown without scripts, HTML or plugin commands.');
    const {fence, closing} = inspectMarkdown(text, () => {});
    if (fence || closing) throw new DocumentIssue('Close the unfinished Markdown block.');
    const titles = new Set(['quick note','summary','review','series review','season review','rewatches','reading history',
        ...(indexKind(kind) ? HUB_SECTIONS.filter(s => kind === s.hub + '-index').map(s => s.heading.toLowerCase())
            : Object.values(blockLabels(kind)).map(t => t.toLowerCase()))]);
    // A saved Books template could use this heading as ordinary writing before
    // there was a matching built-in section. Keep it unless both would appear.
    if (kind === 'book-index' && !hasWishlist) titles.delete('wishlist');
    if (reviewHeadings(text,false).some(h => h.level === 0 || titles.has(h.title.toLowerCase())) || summaryCalloutOf(text)) {
        throw new DocumentIssue('Choose a different heading. Library already uses this one.');
    }
}

export function parseTemplate(kind: DocumentKind, body: string): TemplatePart[] {
    if (new TextEncoder().encode(body).length > 65536) throw new DocumentIssue('Keep the template at 64 KB or less.');
    if (/\r(?!\n)|\0/u.test(body)) throw malformed();
    const labels = blockLabels(kind), seen = new Set<string>(), parts: TemplatePart[] = [];
    const hasWishlist = /^\{\{ block:wishlist \}\}$/mu.test(body);
    for (const line of body.matchAll(/[^\r\n]+/gu)) {
        const [text] = line, start = line.index, end = start + text.length;
        if (!text.trim()) continue;
        if (parts.length >= 256) throw new DocumentIssue('Use at most 256 sections.');
        const block = directive.exec(text);
        if (block) {
            const id = block[1], hidden = block[2] === 'hidden';
            const shelf = block[2] === 'active' || block[2] === 'off' ? block[2] : undefined;
            if (shelf === 'off' && (id !== 'overview' || kind !== 'movie-index')) throw malformed();
            if (shelf === 'active' && (id !== 'now' || !indexKind(kind) || kind === 'movie-index')) throw malformed();
            if (!Object.hasOwn(labels,id) || seen.has(id) || hidden && id !== 'quick-note' && id !== 'summary') throw malformed();
            seen.add(id);
            parts.push({id,text,start,end,hidden,shelf});
        } else {
            const record = writingRecord.exec(text);
            if (!record || seen.has(record[1])) throw malformed();
            let writing: unknown;
            try {writing = JSON.parse(record[2]);} catch {throw malformed();}
            if (typeof writing !== 'string') throw malformed();
            validateWriting(kind,writing,hasWishlist);
            seen.add(record[1]);
            parts.push({key:record[1],writing,text,start,end});
        }
    }
    if (!indexKind(kind) && (parts[0]?.id !== 'quick-note' || parts[1]?.id !== 'summary')) {
        throw new DocumentIssue('Put Quick note first and Summary second.');
    }
    if (indexKind(kind)) {
        const off = parts.some(p => p.shelf === 'off');
        for (const id of Object.keys(hubControls(kind.split('-')[0]))) {
            const required = !(off && id === 'now');
            if (seen.has(id) !== required) throw malformed();
        }
    }
    if (kind === 'game' && !seen.has('playthroughs')) throw new DocumentIssue('Keep Playthroughs to preserve game history.');
    return parts;
}
