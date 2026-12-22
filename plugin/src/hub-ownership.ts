import {inspectMarkdown} from './markdown-regions';
import {parseYaml, type App, type MarkdownView, type TFile} from 'obsidian';
import {parseHubInput} from './hub-input';
import {HUB_SECTIONS} from './hub-sections';

export const HOME_PATH = 'Library/Library.md';
const hubs = new Map(HUB_SECTIONS
    .filter(({hub}) => hub === 'movie' || hub === 'book' || hub === 'game' || hub === 'tv')
    .map(({path,hub}) => [path,hub] as const));
const key = (path: string) => path.normalize('NFKC').toLowerCase();
const reserved = new Set([HOME_PATH, ...hubs.keys()].map(key));

export function isReservedHubPath(path: string): boolean {
    return reserved.has(key(path));
}

export function requireTitlePath(path: string): void {
    if (isReservedHubPath(path)) throw Error(`Library: reserved index path · ${path}. Choose a different title or folder.`);
}

export function hasHubAlias(paths: readonly {path: string}[], path: string): boolean {
    const expected = key(path);
    return paths.some(file => file.path !== path && key(file.path) === expected);
}

// A reserved path identifies a candidate. Only a matching declaration identifies a hub.
function classify(path: string, text: string): 'conflict' | 'handwritten' | 'index' {
    const hub = hubs.get(path);
    if (!hub && path !== HOME_PATH) return 'conflict';
    let body = text.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
    if (/^---[ \t]*\n/u.test(body)) {
        const front = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/mu.exec(body);
        if (!front || front.index !== 0) return 'conflict';
        try {
            const fm: unknown = parseYaml(front[1]) ?? {};
            if (!fm || typeof fm !== 'object' || Array.isArray(fm)) return 'conflict';
            for (const [name, value] of Object.entries(fm)) {
                if (/^type$/iu.test(name) && value != null && (typeof value !== 'string' || !/^(?:library|index|hub|dashboard|library-home|media-hub)$/iu.test(value.trim()))) return 'conflict';
                if (/^(?:status|tmdb[_ ]?id|imdb[_ ]?id|igdb[_ ]?id|isbn[ _]?(?:10|13)?|google books id|open library key|series|season|episode|jack_preview_of)$/iu.test(name)) return 'conflict';
            }
        } catch {return 'conflict'; /* malformed properties cannot establish ownership */}
        body = body.slice(front[0].length);
    }
    let matched = false, conflict = false;
    inspectMarkdown(body, (line, start, hidden) => {
        if (hidden || line !== '```library') return;
        const fence = /^```library\nview (?:Resources\/Views\/)?(media-hub|library-home)(?:\/view\.js)?(?:[ \t]+([^\n]*))?\n```(?=\n|$)/u.exec(body.slice(start));
        if (!fence) return;
        try {
            const input = parseHubInput(fence[2] || '{}');
            if (!input || typeof input !== 'object' || Array.isArray(input)
                || (hub ? fence[1] !== 'media-hub' || !('medium' in input) || input.medium !== hub : fence[1] !== 'library-home')) {
                conflict = true;
            } else matched = true;
        } catch {conflict = true; /* invalid hub declaration */}
    }, {standaloneDollar:true, standaloneDetailsClose:true});
    if (conflict) return 'conflict';
    return matched ? 'index' : 'handwritten';
}

export function canOpenHub(path: string, text: string): boolean {
    return isHubContent(path, text);
}

export function isHubContent(path: string, text: string): boolean {
    return classify(path, text) === 'index';
}

/** The saved page and any newer open buffers must still be Library pages. */
export function verifiedHub(app: App, file: TFile, path: string, text: string): boolean {
    if (file.path !== path || app.vault.getFileByPath(path) !== file || !canOpenHub(path, text)) return false;
    return app.workspace.getLeavesOfType('markdown').every(leaf => {
        const view = leaf.view as MarkdownView;
        return view.file !== file || typeof view.getViewData !== 'function' || isHubContent(path, view.getViewData());
    });
}
