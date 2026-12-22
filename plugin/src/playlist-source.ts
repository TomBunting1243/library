import {parseYaml, Platform, type App, type TFile} from 'obsidian';
import {LEGACY_MEDIA_FOLDERS, overlappingMediaFolder, protectedMediaFolderPath, validComponent, type MediaFolderRevision} from './media-folders';
import type {Medium} from './media-lens-schemas';
import {isScopedBookPath} from './book-folder-scope';
import {isScopedGameNote} from './game-note-eligibility';
import {isScopedMovieNote} from './movie-note-eligibility';
import {isScopedTvPath} from './tv-import-scope';
import {tvNoteKind} from './tv-schema';
import {resolveFrontmatter} from './props';
import {scopedBaseFilters} from './media-base-filters';
import {splitMediaFrontmatter} from './media-frontmatter';
import {itemLinks, itemsRun, linesOf, markdownLines, playlistDeclaredType} from './playlist-display';
import {isLegacyAwardsPath, playlistTarget, playlistDestinationRole} from './playlist-target';


export function playlistDirectory(_medium: Medium, root: string) {
    return root + '/Playlists';
}

export function playlistSourceRoot(medium: Medium, read?: () => MediaFolderRevision): string | null {
    try {
        const selection = read?.().selection;
        if (selection === undefined) return LEGACY_MEDIA_FOLDERS[medium];
        const root = selection.paths[medium];
        return selection.version === 1 && root && root.split('/').every(validComponent)
            && !protectedMediaFolderPath(root, '') && !overlappingMediaFolder(selection.paths, medium, root) ? root : null;
    } catch {return null;}
}

interface PlaylistSource {
    medium: Medium;
    root: string | null;
    path: string;
    fm: Record<string, unknown>;
    text?: string;
    app?: App;
    file?: TFile;
    /** All indexed backlinks already gathered for a render. */
    backlinkPaths?: Iterable<string>;
}

const unclear = 'Library can’t verify this playlist’s source. Check its Media Type and Base filters.';
const changed = 'The collection changed. Reopen the playlist and try again.';
export {changed as playlistSourceChanged, unclear as playlistSourceUnclear, mismatch as playlistSourceMismatch};
const field = 'Playlist Source Folder';
const labels = {book: 'Books', game: 'Games', movie: 'Movies', tv: 'TV'};
const safe = (path: string) => path.split('/').every(validComponent) && !protectedMediaFolderPath(path, '');

function mismatch(medium: Medium, source: string, root: string | null) {
    const label = labels[medium];
    const origin = `This playlist uses ${medium === 'tv' ? 'shows' : label.toLowerCase()} from ${source}.`;
    if (!root || Platform.isPhone) return `${origin} Select ${source} again in Media folders to edit it.`;
    return `${origin} ${label} now uses ${root}. Select ${source} in Settings to edit it, or create a playlist for ${root}.`;
}

/** Only a top-level, positive generated filter can establish ownership. */
function baseRoot(lines: ReturnType<typeof linesOf>, medium: Medium): string | undefined {
    const visible = markdownLines(lines);
    let source: string | undefined;
    for (const [i, line] of lines.entries()) {
        if (!visible[i] || !/^ {0,3}(?:`{3,}|~{3,})\s*base\s*$/iu.test(line.text)) continue;
        if (!/^```base\s*$/u.test(line.text)) throw Error(unclear);
        let end = i + 1;
        while (end < lines.length && !/^ {0,3}`{3,}\s*$/u.test(lines[end].text)) end++;
        if (end === lines.length) throw Error(unclear);
        const base = parseYaml(lines.slice(i + 1, end).map(row => row.text).join('\n')) as {filters?: {and?: unknown[]}};
        // A display-only authored Base does not confer source ownership.
        if (!/file\.(?:folder|path|inFolder)|note\.Playlists/u.test(JSON.stringify(base))) continue;
        if (source) throw Error(unclear);
        const rules = base?.filters?.and;
        if (!Array.isArray(rules) || !rules.includes('if(note.Playlists, list(note.Playlists).contains(this), false)')) throw Error(unclear);
        const scopes = rules.filter(rule => /file\.(?:folder|path\.startsWith|inFolder)/u.test(JSON.stringify(rule)));
        const recursive = medium === 'book' || medium === 'tv';
        const pattern = recursive ? /^file\.path\.startsWith\((".*")\)$/u : /^file\.folder == (".*")$/u;
        const match = scopes.length === 1 && typeof scopes[0] === 'string' && pattern.exec(scopes[0]);
        if (!match) throw Error(unclear);
        const value: unknown = JSON.parse(match[1]);
        if (typeof value !== 'string' || (recursive && !value.endsWith('/'))) throw Error(unclear);
        source = recursive ? value.slice(0, -1) : value;
        if (!safe(source)) throw Error(unclear);
        const matches = scopedBaseFilters(medium, source, 'playlist').every((rule, index) =>
            JSON.stringify(rules[index]) === JSON.stringify(rule));
        if (!matches) throw Error(unclear);
    }
    return source;
}

function matchesMember(medium: Medium, root: string, path: string, fm: Record<string, unknown>) {
    const type = playlistDeclaredType(fm), tv = tvNoteKind(fm, path);
    if (fm.jack_preview_of || Object.hasOwn(fm, 'Playlist Kind') || fm.Season !== undefined
        || (!type && (Object.hasOwn(fm, 'Type') || Object.hasOwn(fm, 'type')))) return false;
    if (medium === 'tv') return isScopedTvPath(root, path) && (!tv || tv === 'tv-show')
        && (type === 'tv' || type === 'tv-show' || (!type && tv === 'tv-show'));
    if (tv) return false;
    if (medium === 'book') return type === 'book' && isScopedBookPath(path, {path: root});
    if (path.slice(0, path.lastIndexOf('/')) !== root) return false;
    return medium === 'movie' ? isScopedMovieNote(fm, path) : isScopedGameNote(resolveFrontmatter(fm), root);
}

/** Only inspect indexed backlinks and current Items. Removed slots are not membership. */
function memberIssue(app: App, file: TFile, lines: ReturnType<typeof linesOf>, medium: Medium, root: string, backlinkPaths?: Iterable<string>) {
    const cache = app.metadataCache, candidates = new Set<string>(backlinkPaths), run = itemsRun(lines);
    if (!backlinkPaths) {
        const links = cache.resolvedLinks ?? {};
        for (const path in links) if (links[path][file.path] > 0) candidates.add(path);
    }
    if (run) for (const line of lines.slice(run.start, run.end)) {
        for (const {target} of itemLinks(line.text) ?? []) {
            if (!target || protectedMediaFolderPath(target.replace(/^\//u, ''), app.vault.configDir)) continue;
            const title = target.startsWith('/') ? app.vault.getFileByPath(target.slice(1).replace(/\.md$/iu, '') + '.md')
                : cache.getFirstLinkpathDest(target, file.path);
            if (title) candidates.add(title.path);
        }
    }
    const outside: string[] = [];
    for (const path of candidates) {
        if (!safe(path) || !path.endsWith('.md') || path === file.path || protectedMediaFolderPath(path, app.vault.configDir)) continue;
        const title = app.vault.getFileByPath(path);
        if (!title || title.path !== path) continue;
        const fields = cache.getFileCache(title)?.frontmatter;
        if (!fields || ![fields.Playlists].flat().some(link => typeof link === 'string' && playlistTarget(app, link, path) === file)) continue;
        if (medium === 'tv' && ['tv-season', 'tv-episode'].includes(tvNoteKind(fields, path) ?? '')) continue;
        if (!matchesMember(medium, root, path, fields)) outside.push(path);
    }
    if (outside.length === 1) return `1 title is outside ${root}, ${outside[0]}. Check its Playlists link before editing this playlist.`;
    if (outside.length) return `${outside.length} titles are outside ${root}, including ${outside[0]}. Check their Playlists links before editing this playlist.`;
}

export function playlistSourceIssue({medium, root, path, fm, text, app, file, backlinkPaths}: PlaylistSource): string | undefined {
    try {
        if (root && !safe(root)) return changed;
        if (!safe(path) || !path.endsWith('.md') || isLegacyAwardsPath(path)) return unclear;
        if (file && (file.path !== path || (app && app.vault.getFileByPath(path) !== file))) return changed;
        const directory = path.slice(0, path.lastIndexOf('/'));
        const fixed = playlistDirectory(medium, LEGACY_MEDIA_FOLDERS[medium]);
        const legacy = (medium === 'book' || medium === 'game') && directory === fixed;
        const current = root && directory === playlistDirectory(medium, root)
            || medium !== 'tv' && root === LEGACY_MEDIA_FOLDERS[medium] && directory.startsWith(fixed + '/');
        const parsed = text === undefined ? undefined : splitMediaFrontmatter(text);
        const fields = parsed?.fm ?? fm;
        if (!playlistDestinationRole(fields, medium)) return unclear;
        const explicit = fields[field];
        if (Object.hasOwn(fields, field) && (typeof explicit !== 'string' || !safe(explicit))) return unclear;
        const lines = parsed && linesOf(parsed.body);
        const inferred = lines && baseRoot(lines, medium);
        if (inferred && explicit && explicit !== inferred) return unclear;
        const source = typeof explicit === 'string' ? explicit : inferred;
        if (source && source !== root) return mismatch(medium, source, root);
        if (!root || (!current && !legacy)) return unclear;
        const manualMovie = medium === 'movie' && !Object.values(LEGACY_MEDIA_FOLDERS).includes(root);
        if (source || (!manualMovie && root !== LEGACY_MEDIA_FOLDERS[medium])) {
            if (!fields['Media Type']) return unclear;
            const kind = typeof fields['Playlist Kind'] === 'string' ? fields['Playlist Kind'].trim().toLowerCase() : '';
            if ((source || medium === 'book' || medium === 'game') && !['curated', 'explicit'].includes(kind)) return unclear;
            if (lines && !source && (medium === 'book' || medium === 'game')) return unclear;
        }
        if (app && file && lines) return memberIssue(app, file, lines, medium, root, backlinkPaths);
    } catch {return unclear;}
}

export function assertPlaylistSource(input: Parameters<typeof playlistSourceIssue>[0]): void {
    const issue = playlistSourceIssue(input);
    if (issue) throw new Error(issue);
}
