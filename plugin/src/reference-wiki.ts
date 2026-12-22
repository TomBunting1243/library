



import type {App, TFile} from 'obsidian';
import {changeReference, type ReferenceSnapshot} from './reference-undo';
import {editMediaFrontmatter} from './media-frontmatter';
import {withoutBom} from './note-bom';
import type {ReferenceKind} from './reference-page';

export interface WikiSummary {title: string; description: string; extract: string; thumbnail: string; url: string; ambiguous: boolean;}
export interface WikiChoice {title: string; description: string;}
export type WikiRequest = (url: string) => Promise<unknown>;
const REST = 'https://en.wikipedia.org/api/rest_v1/page/summary/', API = 'https://en.wikipedia.org/w/api.php', SEARCH = 'https://en.wikipedia.org/w/rest.php/v1/search/page';
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const PARAGRAPHS = 3;

/** The article's summary, or null when there's no such article. */
export async function fetchSummary(request: WikiRequest, title: string): Promise<WikiSummary | null> {
    let data: Record<string, unknown>;
    try {data = await request(REST + encodeURIComponent(title.replace(/ /gu, '_'))) as Record<string, unknown>;} catch {return null;}
    if (!text(data?.title)) return null;
    const urls = data.content_urls as {desktop?: {page?: unknown}} | undefined, thumb = data.thumbnail as {source?: unknown} | undefined;
    return {title: text(data.title), description: text(data.description), extract: text(data.extract), thumbnail: text(thumb?.source), url: text(urls?.desktop?.page), ambiguous: data.type === 'disambiguation'};
}
/** The article's whole introduction, cut to its first paragraphs; '' when it can't be read. */
export async function fetchIntro(request: WikiRequest, title: string): Promise<string> {
    try {
        const data = await request(`${API}?action=query&format=json&formatversion=2&prop=extracts&exintro=1&explaintext=1&redirects=1&origin=*&titles=${encodeURIComponent(title)}`) as {query?: {pages?: Array<{extract?: unknown}>}};
        return text(data.query?.pages?.[0]?.extract).split(/\n+/u).map(p => p.trim()).filter(Boolean).slice(0, PARAGRAPHS).join('\n\n');
    } catch {return '';}
}
export async function searchArticles(request: WikiRequest, name: string): Promise<WikiChoice[]> {
    try {
        const data = await request(`${SEARCH}?limit=8&q=${encodeURIComponent(name)}`) as {pages?: Array<{title?: unknown; description?: unknown}>};
        return (data.pages ?? []).map(p => ({title: text(p.title), description: text(p.description)})).filter(p => p.title && !/\(disambiguation\)$/iu.test(p.title));
    } catch {return [];}
}

const WRITER = /journalist|writer|author|critic|editor|columnist|reporter|essayist|novelist|commentator|correspondent|podcaster|historian|academic|professor|economist/iu;
const bare = (title: string) => title.replace(/\s*\([^)]*\)\s*$/u, '').replace(/^the\s+/iu, '').trim().toLowerCase();
/** Whether this article is plainly the page's subject. Writers need more: a byline is often a less famous namesake. */
export function plainMatch(name: string, kind: ReferenceKind, s: WikiSummary): boolean {
    if (s.ambiguous || bare(s.title) !== bare(name)) return false;
    return kind !== 'writer' || WRITER.test(s.description);
}


const FRONT = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u;
/** The body's lines, each with its offset, whether a line ending follows it, and whether it is code: inside a ``` or ~~~
 *  fence, as CommonMark reads one. A fence may sit in a callout or a list (after `>` marks or indentation). It closes with
 *  at least as many of the same character, or when the callout it opened in ends (fewer `>` marks); an unclosed one runs
 *  to the end of the note (`open`). Four or more columns of indentation is an indented code block, never a fence, and
 *  backticks with a backtick after them are inline code. */
function noteLines(text: string): {lines: Array<{at: number; line: string; ended: boolean; code: boolean}>; open: boolean} {
    const out: Array<{at: number; line: string; ended: boolean; code: boolean}> = [];
    let fence: {char: string; size: number; depth: number} | null = null, at = 0;
    for (const raw of text.split('\n')) {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw, ended = at + raw.length < text.length;
        const quote = /^(?:[ \t]{0,3}> ?)*/u.exec(line)![0], depth = (quote.match(/>/gu) ?? []).length;
        if (fence && depth < fence.depth) fence = null;
        const indent = /^[ \t]*/u.exec(line.slice(quote.length))![0].replace(/\t/gu, '    ').length;
        const mark = indent < 4 ? /^[ \t]*(`{3,}|~{3,})(.*)$/u.exec(line.slice(quote.length)) : null;
        if (fence) {
            out.push({at, line, ended, code: true});
            if (mark && mark[1][0] === fence.char && mark[1].length >= fence.size && !mark[2].trim()) fence = null;
        } else if (mark && !(mark[1][0] === '`' && mark[2].includes('`'))) {
            fence = {char: mark[1][0], size: mark[1].length, depth};
            out.push({at, line, ended, code: true});
        } else out.push({at, line, ended, code: false});
        at += raw.length + 1;
    }
    return {lines: out, open: fence !== null};
}
const ATX = /^ {0,3}#{1,2}(?:[ \t]|$)/u, SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/u;
/** The row where the section after `profile` begins: the next level 1 or 2 heading, ATX or setext (from the first line of
 *  its paragraph), code or not; -1 when the Profile runs to the end. */
function sectionEnd(rows: Array<{line: string}>, profile: number): number {
    for (let i = profile + 1; i < rows.length; i++) {
        if (ATX.test(rows[i].line)) return i;
        if (SETEXT.test(rows[i].line) && i > profile + 1 && rows[i - 1].line.trim()) {
            let first = i - 1;
            while (first > profile + 1 && rows[first - 1].line.trim()) first--;
            return first;
        }
    }
    return -1;
}
/** The note with a `## Profile` from this article. An existing Profile is replaced; a note that already carries its
 *  biography (Person Generator's film people) keeps it. */
export function withProfile(note: string, s: WikiSummary, intro: string): string {
    const body = intro || s.extract;
    if (!body || /Description above from the Wikipedia article/u.test(note)) return note;

    const eol = note.includes('\r\n') ? '\r\n' : '\n', lines = (t: string) => t.replace(/\r?\n/gu, eol);
    const block = lines(`## Profile\n\n${body}\n\nBio: [Wikipedia](<${s.url}>)\n`);



    const start = FRONT.exec(note)?.[0].length ?? note.length - withoutBom(note).length;
    const rest = note.slice(start), {lines: rows, open} = noteLines(rest);
    const profile = rows.findIndex(l => !l.code && l.ended && /^## Profile[ \t]*$/u.test(l.line));
    if (profile >= 0) {


        const next = sectionEnd(rows, profile);
        if (next < 0) return note.slice(0, start) + rest.slice(0, rows[profile].at) + block;
        // A heading inside code: replacing up to it would leave the rest of its fence behind, so nothing is written.
        if (rows[next].code) return note;
        return note.slice(0, start) + rest.slice(0, rows[profile].at) + block + eol + rest.slice(rows[next].at);
    }
    const at = rows.find(l => !l.code && l.line.startsWith('## '))?.at ?? -1;
    // A new Profile after an unclosed fence would be code: the next refresh couldn't see it and would add another.
    if (at < 0 && open) return note;
    const head = at < 0 ? rest : rest.slice(0, at), tail = at < 0 ? '' : rest.slice(at);
    return note.slice(0, start) + (head.trim() ? head.replace(/\s*$/u, eol + eol) : eol) + block + (tail ? eol + tail : '');
}

export interface WikiDeps {app: App; request: WikiRequest; notice(text: string, undo?: () => unknown, action?: string): void;}
/** Saves the article into the page. `undo` is byte-exact and refuses once the note has changed again. */
export async function saveWikipedia(deps: WikiDeps, page: TFile, s: WikiSummary, expected?: ReferenceSnapshot): Promise<(() => Promise<void>) | null> {
    const {app} = deps;
    const path = expected?.path ?? page.path;
    const present = () => page.path === path && app.vault.getFileByPath(path) === page;
    if (!present()) return null;
    const intro = await fetchIntro(deps.request, s.title);
    if (!present()) return null;
    return changeReference(app, page, text => {
        const updated = editMediaFrontmatter(text, front => {
            if (s.description) front.Description = s.description;
            if (s.url) front.Wikipedia = s.url;
            if (s.thumbnail && !front.Cover && !front.Photo) front.Cover = s.thumbnail;
        });
        return withProfile(updated, s, intro);
    }, `Didn’t update ${page.basename} from Wikipedia · its properties can’t be changed safely`, expected);
}
