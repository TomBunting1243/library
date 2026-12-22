import type {App, TFile} from 'obsidian';
import {PEOPLE, PERSON_ROOTS} from './person-paths';

const roots = new Map<string, string>([
    ...PERSON_ROOTS.map(folder => [folder, 'person'] as const),
    ['Areas/People', 'person'], ['Areas/Media/People', 'person'], ['Areas/Books/People', 'person'],
    ['Areas/Media', 'outlet'], ['Areas/Topics', 'topic'], ['Areas/Companies', 'company'],
    ['Areas/Video Games/Companies', 'company'], ['Areas/Film/Companies', 'company'],
    ['Areas/Film/Production Companies', 'company']
]);

function folderOf(path: string): string {
    const slash = path.lastIndexOf('/'), folder = path.slice(0, slash), title = path.slice(slash + 1, -3).trim().toLowerCase();
    return path.endsWith('.md') && title && title !== folder.slice(folder.lastIndexOf('/') + 1).toLowerCase()
        && title !== 'index' && title !== '_index' ? folder : '';
}

/** Path alone is only a cheap prefilter. Discovery and presentation both require a matching declaration. */
export const isReferencePath = (path: string): boolean => roots.has(folderOf(path));

export function isReferencePage(path: string, fm?: Record<string, unknown> | null): boolean {
    const folder = folderOf(path), expected = roots.get(folder);
    if (!expected || !fm || Object.hasOwn(fm, 'jack_preview_of')) return false;
    const declared = Object.keys(fm).filter(key => /^type$/iu.test(key)).map(key => fm[key]);
    const tags = Array.isArray(fm.tags) ? fm.tags : [fm.tags];
    for (const tag of tags) {
        if (typeof tag !== 'string') continue;
        const match = /^#?type\/(.+)$/iu.exec(tag.trim());
        if (match) declared.push(match[1]);
    }
    if (declared.length) return declared.every(value => typeof value === 'string' && value.trim().toLowerCase() === expected);
    // Older film profiles predate Type and carry the person identifier used by Refresh.
    return PERSON_ROOTS.some(root => root === folder) && (typeof fm.tmdb_id === 'number' || typeof fm.tmdb_id === 'string')
        && /^[1-9]\d*$/u.test(String(fm.tmdb_id));
}

export function isReferenceFile(app: App, file: TFile): boolean {
    return isReferencePath(file.path) && isReferencePage(file.path, app.metadataCache.getFileCache(file)?.frontmatter);
}

/** Older typed references remain link destinations, without automatic page chrome. */
export function isPublicReferenceFile(app: App, file: TFile): boolean {
    if (folderOf(file.path) !== PEOPLE) return false;
    const fm = app.metadataCache.getFileCache(file)?.frontmatter;
    return !!fm && (fm.Type != null || fm.type != null || [fm.tags].flat().some(tag => typeof tag === 'string' && /^#?type\/person$/iu.test(tag.trim())))
        && isReferencePage(file.path, fm);
}
