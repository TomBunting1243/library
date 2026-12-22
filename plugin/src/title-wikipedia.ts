import {articleURL, articleIdentity, linkedArticle} from './title-article-link';
export {articleURL, articleIdentity} from './title-article-link';
import {wikiHeadings} from './title-wikipedia-headings';

interface WikiSection {heading: string; group?: 'production' | 'reception'; text: string; level?: number;}
export interface WikiArticle {title: string; url: string; lead: string; sections: WikiSection[]; fetched: string; revid?: number;}

export function articleFromLinks(fm: Record<string, unknown>, body: string): string | null {
    const saved = linkedArticle(fm);
    if (saved) return saved;
    const text = body.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '');
    for (const match of text.matchAll(/https:\/\/en\.wikipedia\.org\/wiki\/[^\s<>\]]+/gu)) {
        // A Markdown link's final parenthesis isn't part of the URL; balanced title parentheses are.
        let url = match[0];
        while (url.endsWith(')') && (url.match(/\)/gu)?.length ?? 0) > (url.match(/\(/gu)?.length ?? 0)) url = url.slice(0, -1);
        const title = articleIdentity(url); if (title) return title;
    }
    return null;
}
const SPOILER = /plot|synops|summar(?:y|ies)|episode|spoiler|\bending|\bstory(?:line)?\b|narrative|premise|twist|finale|denouement|characters?|season\s*\d/iu;
const groupOf = (heading: string) => /^(?:Development|Production|Filming)\b/iu.test(heading) ? 'production'
    : /^(?:Reception|Critical reception|Critical response|Release and reception|Legacy|Impact)\b/iu.test(heading) ? 'reception' : undefined;
export function parseArticle(title: string, url: string, extract: string, fetched: string): WikiArticle {
    extract = extract.replace(/\r\n?/gu, '\n');
    const headings = [...extract.matchAll(/^(={2,6})[ \t]*(.*?)[ \t]*\1[ \t]*$/gmu)];
    const article: WikiArticle = {title, url, lead: extract.slice(0, headings[0]?.index ?? extract.length).trim(), sections: [], fetched};
    let section: WikiArticle['sections'][number] | undefined, excluded = 0;
    headings.forEach((head, i) => {
        const level = head[1].length, heading = head[2].trim(), text = extract.slice(head.index + head[0].length, headings[i + 1]?.index ?? extract.length).trim();
        if (level === 2) {section = undefined; excluded = 0;}
        if (excluded && level > excluded) return;
        excluded = 0;
        if (SPOILER.test(heading)) {excluded = level; return;}
        if (level === 2) {
            const group = groupOf(heading);
            if (group) {section = {heading, group, text}; article.sections.push(section);}
        } else if (section) section.text += `${section.text ? '\n\n' : ''}**${heading}**${text ? '\n\n' + text : ''}`;
    });
    return article;
}

/** Keep all markup in inert template contents, even closing tags supplied by the page.
 * Only text leaves this detached document. No link, image or script is ever adopted. */
export function parseFullArticle(title: string, html: string, fetched: string, revid?: number): WikiArticle {
    const inert = '<template>' + html.replace(/<\/template/giu, '</span') + '</template>';
    const tree = new DOMParser().parseFromString(inert, 'text/html').querySelector('template')!.content;
    for (const el of tree.querySelectorAll('script,style,noscript,template,iframe,object,embed,svg,form,nav,#toc,.mw-editsection,.mw-cite-backlink,.navbox,.shortdescription,[hidden]')) el.remove();
    const sections: WikiSection[] = [];
    let current: WikiSection = {heading: 'Lead', level: 1, text: ''};
    const intro = current, groups: WikiSection['group'][] = [];
    const visit = (node: Node) => {
        if (node.nodeType === 3) {
            const text = node.textContent?.replace(/\s+/gu, ' ') ?? '';
            if (text !== ' ' || !current.text.endsWith('\n')) current.text += text;
            return;
        }
        const name = node.nodeName;
        if (/^H[1-6]$/u.test(name)) {
            const heading = node.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
            const level = Number(name[1]);
            groups.length = level;
            const group = SPOILER.test(heading) ? undefined : level <= 2 ? groupOf(heading) : groups.at(-1);
            groups[level] = group;
            sections.push(current = {heading, level, text: '', group});
            return;
        }
        const block = /^(P|DIV|LI|DL|DT|DD|TR|BR|CAPTION|BLOCKQUOTE|FIGURE|PRE|HR)$/u.test(name);
        if (block && !current.text.endsWith('\n')) current.text += '\n';
        if (name === 'LI') current.text += '• ';
        if ((name === 'TD' || name === 'TH') && (node as Element).previousElementSibling) current.text += ' · ';
        for (const child of node.childNodes) visit(child);
        if (block) current.text += name === 'P' ? '\n\n' : '\n';
    };
    visit(tree);
    for (const part of [intro, ...sections]) part.text = part.text.replace(/ +/gu, ' ').replace(/^ | $/gmu, '').replace(/\n{3,}/gu, '\n\n').trim();
    if (!intro.text && !sections.some(s => s.text)) throw new Error('No article text found');
    return {title, url: articleURL(title), lead: intro.text, sections, fetched, revid};
}

const escape = (text: string) => text.replace(/([\\\x60*_[\]<>|~=#%$^{}])/gu, '\\$1')
    .replace(/^([-+])(?=\s|-)/gmu, '\\$1').replace(/^(\d+)([.)])(?=\s)/gmu, '$1\\$2')
    .replace(/(\S)\n(?=\S)/gu, '$1  \n').replace(/:(?=\/\/)/gu, '&#58;');
export function keptSection(note: string, article: WikiArticle, anchor: 'details' | 'credits'): string {
    const {heads, kept} = wikiHeadings(note);
    if (kept) throw new Error('That note already has a Wikipedia section');
    const anchors = heads.filter(h => h.name === anchor);
    if (anchors.length !== 1 || anchors[0].title !== (anchor === 'details' ? 'Details' : 'Credits')) throw new Error('That note has no clear Wikipedia anchor');
    const head = anchors[0], at = anchor === 'credits' ? head.at : heads.find(h => h.at > head.at)?.at ?? note.length;
    const eol = note.includes('\r\n') ? '\r\n' : '\n';
    const blocks = ['## Wikipedia', escape(article.lead)];
    for (const {heading, text, group, level} of article.sections) {
        const label = escape(heading.replace(/\s+/gu, ' ')), content = escape(text);
        if (group && (!level || level === 2 && heading.toLowerCase() === group)) {
            const name = level ? label : group === 'production' ? 'Production' : 'Reception';
            blocks.push('> [!' + group + '] ' + name + (content ? '\n' + content.split('\n').map(line => line ? '> ' + line : '>').join('\n') : ''));
        } else blocks.push('**' + label + '**', content);
    }
    if (!blocks.slice(1).some(Boolean)) throw new Error('Choose sections to keep');
    const date = new Date(article.fetched).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'});
    const revision = Number.isSafeInteger(article.revid) && article.revid! > 0 ? '?oldid=' + article.revid : '';
    blocks.push('Source: [Wikipedia](<' + articleURL(article.title ?? '') + revision + '>), ' + date +
        ' · Wikipedia contributors · [CC BY-SA 4.0](<https://creativecommons.org/licenses/by-sa/4.0/>) · Selected text, reformatted');
    const prefix = note.slice(0, at), suffix = note.slice(at);
    const gap = prefix.endsWith(eol + eol) ? '' : prefix.endsWith(eol) ? eol : eol + eol;
    return prefix + gap + blocks.filter(Boolean).join('\n\n').replace(/\n/gu, eol) + eol + eol + suffix;
}
