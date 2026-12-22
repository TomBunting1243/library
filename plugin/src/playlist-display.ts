import {isLegacyAwardsPath} from './playlist-target';
import type {App, TFile, TFolder} from 'obsidian';
import {stringValue} from './lens';
import {LEGACY_MEDIA_FOLDERS, protectedMediaFolderPath, resolveMediaFolder, validComponent, type MediaFolderRevision} from './media-folders';
import type {Medium} from './media-lens-schemas';
import {isResearchRunPath} from './tracking-fence';

export type PlaylistGameFolder = {readonly path: string; readonly folder: TFolder; readonly medium?: 'game'};
/** Undefined is legacy discovery. An explicit but unavailable selection must stay empty. */
export type PlaylistMemberFolder = ((PlaylistGameFolder | {readonly medium: 'book' | 'movie' | 'tv'; readonly path: string; readonly folder: TFolder})
    & {readonly revision?: number}) | null;

export const playlistText = (v: unknown) => stringValue(v ?? '').trim();
// These are the vault roots used by the reading and plays tracking bridges.
export const isPlaylistTrackingPath = (path: string): boolean => /^Library\/(?:Articles|Podcasts?|YouTube)\//iu.test(path);
export const playlistFrontmatter = (app: App, file: TFile): Record<string, unknown> => isPlaylistTrackingPath(file.path) ? {} : app.metadataCache.getFileCache(file)?.frontmatter ?? {};
export const playlistTitle = (fm: Record<string, unknown>, file: TFile): string => playlistText(fm.Title) || file.basename;
/** A canonical spelling cannot confer write access when another declares a different role. */
export function playlistDeclaredType(fm: Record<string, unknown>): string {
    const values = ['Type', 'type'].filter(key => Object.hasOwn(fm, key)).map(key => fm[key]);
    const type = typeof values[0] === 'string' ? values[0].trim().toLowerCase() : '';
    return values.every(value => typeof value === 'string' && value.trim().toLowerCase() === type) ? type : '';
}
/** The two membership links use extensionless wikilinks with a basename alias. */
export function canLinkMoviePlaylistFile(file: TFile): boolean {
    return !/[#^|[\]]|%[\da-f]{2}/iu.test(file.path) && !/\.md$/iu.test(file.basename)
        && file.path.split('/').every(part => validComponent(part) && part.toLowerCase() !== 'resume_session.md');
}
export function isWorkPlaylist(fm: Record<string, unknown>, path: string): boolean {
    return !isPlaylistTrackingPath(path) && ['playlist', 'folio playlist'].includes(playlistDeclaredType(fm))
        && !['annual', 'editorial source'].includes(playlistText(fm['Playlist Kind']).toLowerCase()) && !isLegacyAwardsPath(path);
}

const playlistMedia = ['book', 'game', 'movie', 'tv'] as const;
function declaredMedium(fm?: Record<string, unknown>): Medium | undefined {
    const raw = fm?.['Media Type'];
    return typeof raw === 'string' ? playlistMedia.find(medium => medium === raw.trim().toLowerCase()) : undefined;
}

/** Route only known locations. An old directory name is weaker evidence than the declared medium. */
export function playlistFolderMedium(path: string, read?: () => MediaFolderRevision, fm?: Record<string, unknown>): Medium | undefined {
    const matches = (medium: Medium, root?: string) => !!root && (medium === 'tv' ? path.slice(0, path.lastIndexOf('/')) === root + '/Playlists' : path.startsWith(root + '/Playlists/'));
    const fixed = playlistMedia.find(medium => matches(medium, LEGACY_MEDIA_FOLDERS[medium]));
    const declared = declaredMedium(fm);
    if (fm?.['Media Type'] != null && !declared) return;
    if (fixed && fixed === declared) return fixed;
    if (read) {
        try {
            const {selection} = read();
            if (selection?.version === 1) {
                const selected = playlistMedia.find(medium => matches(medium, selection.paths[medium]));
                if (selected) return declared && selected !== declared ? undefined : selected;
            }
        } catch { /* The member resolver refuses unavailable choices. */ }
    }
    return declared ? undefined : fixed;
}

// Display only. A custom Work page is neither a title nor a general-purpose edit target.
export function isSelectedWorkPage(app: App, file: TFile, read: () => MediaFolderRevision): boolean {
    if (!/\/Playlists\/[^/]+\.md$/u.test(file.path) || !canLinkMoviePlaylistFile(file) || isResearchRunPath(file.path)) return false;
    try {
        const fm = playlistFrontmatter(app, file);
        if (fm.jack_preview_of || !isWorkPlaylist(fm, file.path)) return false;
        const directory = file.parent, root = directory?.parent;
        if (!directory || !root || file.path !== directory.path + '/' + file.name
            || app.vault.getFolderByPath(directory.path) !== directory || app.vault.getFileByPath(file.path) !== file
            || protectedMediaFolderPath(root.path, app.vault.configDir) || app.vault.getFolderByPath(root.path) !== root) return false;
        // An explicit source can identify a disconnected page for its read-only hint.
        // It cannot supply a selected folder to any membership or editing operation.
        const declared = declaredMedium(fm);
        const kind = fm['Playlist Kind'];
        const pinned = declared && fm['Playlist Source Folder'] === root.path
            && typeof kind === 'string' && ['curated', 'explicit'].includes(kind.trim().toLowerCase());
        const medium = pinned ? declared : playlistFolderMedium(file.path, read, fm);
        if (!medium || root.path === LEGACY_MEDIA_FOLDERS[medium]
            || directory.path !== root.path + '/Playlists') return false;
        return !!pinned || playlistFolder(app, medium, read)?.folder === root;
    } catch {return false;}
}

export function playlistFolder(app: App, medium: Medium, read?: () => MediaFolderRevision): PlaylistMemberFolder | undefined {
    if (!read) return null;
    try {
        const {selection, revision} = read();
        if (selection === undefined) return undefined;
        const root = resolveMediaFolder(app.vault, medium, selection);
        if ('folder' in root && !isResearchRunPath(root.path)) return {...root, medium, revision};
    } catch { /* An unconfirmed selection cannot use the legacy root. */ }
    return null;
}

type Line = {text: string; from: number; to: number; end: number};
export function linesOf(text: string): Line[] {
    let at = 0; return text.split(/\r?\n/u).map(line => {const from = at, to = from + line.length; at = to + (text.slice(to, to + 2) === '\r\n' ? 2 : text[to] === '\n' ? 1 : 0); return {text: line, from, to, end: at};});
}
/** Fence openers remain visible to block readers; their content and closing lines never are. */
export function markdownLines(lines: Line[]): boolean[] {
    let fence: {char: string; size: number} | null = null, frontmatter = /^\uFEFF?---$/u.test(lines[0]?.text ?? '');
    return lines.map(({text}, i) => {
        if (frontmatter) {if (i > 0 && /^(?:---|\.\.\.)$/u.test(text)) frontmatter = false; return false;}
        const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(text);
        if (fence) {if (mark && mark[1][0] === fence.char && mark[1].length >= fence.size && !mark[2].trim()) fence = null; return false;}
        if (mark && (mark[1][0] !== '`' || !mark[2].includes('`'))) fence = {char: mark[1][0], size: mark[1].length};
        return true;
    });
}
export function itemsRun(lines: Line[]): {heading: number; start: number; end: number} | null {
    const visible = markdownLines(lines), heading = lines.findIndex((line, i) => visible[i] && /^## Items\s*$/u.test(line.text));
    if (heading < 0) return null;
    let i = heading + 1;
    for (; i < lines.length; i++) {if (!visible[i]) continue; if (/^#{1,2} /u.test(lines[i].text) || /^(?:\d+[.)]|[-+*]) /u.test(lines[i].text)) break;}
    const start = i;
    while (i < lines.length && visible[i] && /^(?:\d+[.)]|[-+*]) /u.test(lines[i].text)) i++;
    return {heading, start, end: i};
}
/** Link candidates outside inline code. Any incomplete candidate invalidates the whole item. */
export function itemLinks(line: string): Array<{target: string; link: string}> | null {
    const out: Array<{target: string; link: string}> = [], tokens = /(`+)|!?\[\[|!?\[(?:\\.|[^\]\\])*\]\(|\]\(/gu, punctuation = /[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/u;
    for (let match = tokens.exec(line); match; match = tokens.exec(line)) {
        if (match.index > 0 && /(?:^|[^\\])(?:\\\\)*\\$/u.test(line.slice(0, match.index))) continue;
        if (match[1]) {const end = line.indexOf(match[1], tokens.lastIndex); if (end >= 0) tokens.lastIndex = end + match[1].length; continue;}
        if (match[0].endsWith('[[')) {
            const start = tokens.lastIndex; let at = start;
            for (; at < line.length; at++) {
                if (line[at] === '\\') {at++; continue;}
                if (line.slice(at, at + 2) === ']]') break;
                if (line.slice(at, at + 2) === '[[') return null;
            }
            if (at >= line.length) return null;
            tokens.lastIndex = at + 2;
            out.push({target: line.slice(start, at).split(/\||#/u)[0], link: line.slice(match.index, tokens.lastIndex)}); continue;
        }
        if (match[0] === '](') return null;
        let at = tokens.lastIndex, link = '', depth = 0;
        while (/\s/u.test(line[at] ?? '') && at < line.length) at++;
        if (line[at] === '<') {
            for (at++; at < line.length && line[at] !== '>'; at++) {
                if (line[at] === '<') return null;
                if (line[at] === '\\' && punctuation.test(line[at + 1] ?? '')) at++;
                link += line[at];
            }
            if (line[at] !== '>') return null;
            at++;
        } else for (; at < line.length; at++) {
            const char = line[at];
            if (char === '\\' && punctuation.test(line[at + 1] ?? '')) {link += line[++at]; continue;}
            if (char === ')' && depth === 0 || /\s/u.test(char)) break;
            if (char === '<') return null;
            if (char === '(') depth++; else if (char === ')') depth--;
            link += char;
        }
        if (!link || depth) return null;
        const separated = /\s/u.test(line[at] ?? '');
        while (/\s/u.test(line[at] ?? '') && at < line.length) at++;
        if (line[at] !== ')') {
            const opener = line[at], closer = opener === '(' ? ')' : opener;
            if (!separated || !['"', "'", '('].includes(opener)) return null;
            let closed = false;
            for (at++; at < line.length; at++) {
                if (line[at] === '\\' && punctuation.test(line[at + 1] ?? '')) {at++; continue;}
                if (line[at] === closer) {closed = true; at++; break;}
                if (opener === '(' && line[at] === '(') return null;
            }
            if (!closed) return null;
            while (/\s/u.test(line[at] ?? '') && at < line.length) at++;
        }
        if (line[at] !== ')') return null;
        tokens.lastIndex = at + 1;
        try {link = decodeURIComponent(link);} catch { /* The resolver will refuse an invalid destination. */ }
        out.push({target: link.split('#')[0], link: line.slice(match.index, tokens.lastIndex)});
    }
    return out;
}
/** Byte ranges of generated Markdown replaced only after the playlist list has mounted. */
export function playlistHiddenRanges(text: string): Array<{from: number; to: number}> {
    const lines = linesOf(text), visible = markdownLines(lines), out: Array<{from: number; to: number}> = [], run = itemsRun(lines);
    const add = (a: number, b: number) => {if (a < b) out.push({from: lines[a].from, to: lines[b - 1].to});};
    if (run) {
        const plain = lines.slice(run.start, run.end).every(({text}) => {
            const links = itemLinks(text);
            return links?.length === 1 && !links[0].link.startsWith('!')
                && text.replace(/^(?:\d+\.|[-+*]) /u, '').trimEnd() === links[0].link;
        });
        if (plain) {add(run.heading, run.heading + 1); add(run.start, run.end);}
    }
    let section = '', base = -1;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].text;
        if (base >= 0) {if (/^```\s*$/u.test(line)) {add(base, i + 1); base = -1;} continue;}
        if (!visible[i]) continue;
        if (/^>\s*\[!note-toolbar(?:\|[^\]]*)?\]/iu.test(line)) {let end = i + 1; while (end < lines.length && /^>/u.test(lines[end].text)) end++; add(i, end); i = end - 1; continue;}
        const head = /^## (.*?)\s*$/u.exec(line); if (head) {section = head[1]; if (['Unfinished', 'Finished'].includes(section)) add(i, i + 1);}
        if (['Unfinished', 'Finished'].includes(section) && /^```base\s*$/u.test(line)) base = i;
    }
    return out.sort((a, b) => a.from - b.from);
}
