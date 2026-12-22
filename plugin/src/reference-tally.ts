
import type {App, TFile} from 'obsidian';
import {stringValue} from './lens';

const entries = (value: unknown): string[] => (Array.isArray(value) ? value : value == null ? [] : [value]).map(v => stringValue(v));
/** A frontmatter link or name as its name: `[[Folder/Ana Ley|Ana]]` is Ana Ley. */
export const linkName = (raw: string): string => {const m = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/u.exec(raw.trim()); return (m ? m[1].split('/').pop() ?? '' : raw).replace(/^"|"$/gu, '').trim();};
const values = (value: unknown) => entries(value).flatMap(v => v.split(/,\s*(?![^[]*\]\])/u));
export const fieldNames = (value: unknown): string[] => values(value).map(linkName).filter(Boolean);

/** Keep an authored destination on the tap. A bare, unresolved [[Subject]] can still become a page. */
export function referenceTargets(app: App, sourcePath: string, value: unknown): string[] {
    return values(value).map(raw => {
        const target = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/u.exec(raw.trim())?.[1];
        return target && (target.includes('/') || target.includes('#') || app.metadataCache.getFirstLinkpathDest(target, sourcePath))
            ? raw.trim() : linkName(raw);
    }).filter(Boolean);
}

export interface ReferenceTally {articles: number; about: TFile[]; outlet: string; first: string; last: string; newest: TFile | null; books: number;}
const FIELDS = ['Subjects', 'Author', 'Outlet', 'Topic'];
/** The share an outlet needs before "mostly" is true. */
const MOSTLY = 0.3;
/** The names a page answers to: its title (without a kind added to keep it unique) and its aliases. */
export function pageNames(app: App, file: TFile): Set<string> {
    const raw = app.metadataCache.getFileCache(file)?.frontmatter?.aliases as unknown;
    return new Set([file.basename.replace(/\s\((?:person|company|outlet|topic)\)$/u, ''), ...entries(raw)].map(n => n.trim().toLowerCase()).filter(Boolean));
}
const dateOf = (value: unknown) => {const m = /^\d{4}-\d{2}(?:-\d{2})?/u.exec(stringValue(value ?? '').trim()); return m ? m[0] : '';};
export function referenceTally(app: App, file: TFile): ReferenceTally {
    const names = pageNames(app, file), outlets = new Map<string, number>(), about: Array<{file: TFile; date: string}> = [];
    let books = 0;
    for (const note of app.vault.getMarkdownFiles()) {
        const fm = app.metadataCache.getFileCache(note)?.frontmatter;
        if (!fm) continue;
        const type = stringValue(fm.Type ?? '').toLowerCase();
        if (type === 'book') {if (fieldNames(fm.Author).some(n => names.has(n.toLowerCase()))) books += 1; continue;}
        if (type !== 'article') continue;
        if (!FIELDS.some(field => fieldNames(fm[field]).some(n => names.has(n.toLowerCase())))) continue;
        about.push({file: note, date: dateOf(fm['Date Published'])});
        const outlet = fieldNames(fm.Outlet)[0];
        if (outlet && !names.has(outlet.toLowerCase())) outlets.set(outlet, (outlets.get(outlet) ?? 0) + 1);
    }
    about.sort((a, b) => b.date.localeCompare(a.date));
    const dated = about.filter(a => a.date), top = [...outlets].sort((a, b) => b[1] - a[1])[0];
    return {articles: about.length, about: about.map(a => a.file), outlet: top && about.length > 1 && top[1] / about.length >= MOSTLY ? top[0] : '', first: dated.at(-1)?.date ?? '', last: dated[0]?.date ?? '', newest: about[0]?.file ?? null, books};
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2022 to Oct 2026"; one month reads once. */
export function tallyRange(first: string, last: string): string {
    if (!first || !last) return '';
    const end = last.length >= 7 ? `${MONTHS[Number(last.slice(5, 7)) - 1] ?? ''} ${last.slice(0, 4)}`.trim() : last.slice(0, 4);
    if (first.slice(0, 7) === last.slice(0, 7)) return end;
    return `${first.slice(0, 4)} to ${end}`;
}
