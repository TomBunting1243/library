import {isScopedBookPath} from './book-folder-scope';
import {normalizePath, type App, type TFile} from 'obsidian';
import {isPlaylistTrackingPath, isWorkPlaylist, playlistDeclaredType, playlistFolder, playlistFolderMedium, playlistTitle,
    playlistText as str, playlistFrontmatter as front, itemLinks, itemsRun, linesOf, markdownLines, type PlaylistMemberFolder} from './playlist-display';
export {isPlaylistTrackingPath, isWorkPlaylist, playlistDeclaredType, playlistFolder, playlistFolderMedium, playlistTitle,
    canLinkMoviePlaylistFile, isSelectedWorkPage, playlistHiddenRanges, type PlaylistGameFolder, type PlaylistMemberFolder} from './playlist-display';
import {isScopedGameCreationCandidate, isScopedGameNote} from './game-note-eligibility';
import {resolveFrontmatter} from './props';
import {splitMediaFrontmatter} from './media-frontmatter';
import {LEGACY_MEDIA_FOLDERS, resolveMediaFolder, validComponent, type MediaFolderRevision} from './media-folders';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {playlistDirectory, playlistSourceIssue, playlistSourceRoot} from './playlist-source';
import {isLegacyAwardsPath, playlistTarget} from './playlist-target';
import {tvNoteKind} from './tv-schema';
import {isScopedTvPath} from './tv-import-scope';
import type {Medium} from './media-lens-schemas';
import {isScopedMovieChild, isScopedMovieNote} from './movie-note-eligibility';

export function capturePlaylistDestination(app: App, medium: Medium, read: () => MediaFolderRevision) {
    const {selection, revision} = read(), selected = resolveMediaFolder(app.vault, medium, selection);
    if (!('folder' in selected) || isLegacyAwardsPath(selected.path) || isResearchRunPath(selected.path) || /[#^|[\]]|%[\da-f]{2}/iu.test(selected.path)) throw Error('Library: unavailable playlist folder');
    const directory = playlistDirectory(medium, selected.path);
    const original = app.vault.getFolderByPath(directory);
    const current = () => {
        try {
            const latest = read(), resolved = resolveMediaFolder(app.vault, medium, latest.selection);
            return latest.revision === revision && 'folder' in resolved && resolved.path === selected.path && resolved.folder === selected.folder
                && (!original || app.vault.getFolderByPath(directory) === original);
        } catch {return false;}
    };
    return {medium, directory, memberRoot: selected.path, parent: selected.folder, current};
}

export interface PlaylistEntry {file: TFile; done: boolean; rank: number;}
export interface ItemsEntry {file: TFile; link: string;}
export interface PlaylistState {file: TFile; title: string; entries: PlaylistEntry[]; done: number; total: number; next: TFile | null; minutesLeft: number | null; verb: 'watched' | 'read' | 'finished'; memberFolder?: PlaylistMemberFolder; backlinkPaths?: string[];}
/** Look at both raw spellings before normalizing fields. A series flag cannot retype another title. */
export function conflictingTitleRole(fm: Record<string, unknown>): boolean {
    const type = playlistDeclaredType(fm);
    if (fm.jack_preview_of || Object.hasOwn(fm, 'Playlist Kind')
        || (!type && (Object.hasOwn(fm, 'Type') || Object.hasOwn(fm, 'type')))) return true;
    const tv = tvNoteKind(fm);
    return fm.Season !== undefined || Boolean(tv && (tv !== 'tv-show' || type && !['tv', 'tv-show'].includes(type)));
}
export function playlistMedium(fm: Record<string, unknown>): string {
    if (conflictingTitleRole(fm)) return '';
    const type = playlistDeclaredType(fm);
    return ['movie', 'book', 'game'].includes(type) ? type : ['tv', 'tv-show'].includes(type) || tvNoteKind(fm) === 'tv-show' ? 'tv' : '';
}
export function playlistMemberMedium(fm: Record<string, unknown>, file: TFile, folder?: PlaylistMemberFolder): string {
    const medium = playlistMedium(fm);
    if (medium || folder === null || folder?.medium === 'book' || conflictingTitleRole(fm)) return medium;
    if (folder?.medium === 'tv') return '';
    // An implicit Games folder uses the same legacy aliases as the explicit default.
    if (!folder && playlistTitleRoot(file.path) === 'game') return isScopedGameNote(resolveFrontmatter(fm), LEGACY_MEDIA_FOLDERS.game) ? 'game' : '';
    if (!folder || folder.medium === 'movie') return playlistTitleRoot(file.path, folder) === 'movie' && isScopedMovieNote(fm, file.path) ? 'movie' : '';
    return isScopedGameCreationCandidate(file, folder) && isScopedGameNote(resolveFrontmatter(fm), folder.path) ? 'game' : '';
}
/** The backlink index narrows the search. Neither a backlink, an old rank nor an Items row is membership. */
export function linksPlaylist(app: App, file: TFile, fm: Record<string, unknown>, playlist: TFile): boolean {
    const links: unknown[] = Array.isArray(fm.Playlists) ? fm.Playlists : [fm.Playlists];
    return links.some(link => typeof link === 'string' && link.trim() && playlistTarget(app, link.trim(), file.path) === playlist);
}

export function playlistTitleRoot(path: string, folder?: PlaylistMemberFolder): Medium | '' {
    if (!path.endsWith('.md') || isTrackingPath(path) || isResearchRunPath(path)
        || path.split('/').some(part => !validComponent(part) || part.toLowerCase() === 'resume_session.md')) return '';
    const parent = path.slice(0, path.lastIndexOf('/'));
    if (folder === null) return '';
    if (folder?.medium === 'book') return isScopedBookPath(path, folder) ? 'book' : '';
    if (folder?.medium === 'movie') return parent === folder.path && !tvNoteKind({}, path) ? 'movie' : '';
    if (folder?.medium === 'tv') return isScopedTvPath(folder.path, path) ? 'tv' : '';
    if (folder) return parent === folder.path ? 'game' : '';
    if (parent === LEGACY_MEDIA_FOLDERS.movie && !tvNoteKind({}, path)) return 'movie';
    if (parent === LEGACY_MEDIA_FOLDERS.game) return 'game';
    if (isScopedBookPath(path, {path: LEGACY_MEDIA_FOLDERS.book})) return 'book';
    return isScopedTvPath(LEGACY_MEDIA_FOLDERS.tv, path) ? 'tv' : '';
}

/** Read the raw role and membership from a single snapshot after path and handle admission. */
export function eligiblePlaylistTitle(app: App, file: TFile, folder?: PlaylistMemberFolder, fields?: Record<string, unknown>) {
    const medium = playlistTitleRoot(file.path, folder);
    if (!medium || app.vault.getFileByPath(file.path) !== file) return;
    if (folder) {
        if (folder.folder.path !== folder.path || app.vault.getFolderByPath(folder.path) !== folder.folder) return;
        if (folder.medium === 'book' || folder.medium === 'tv') {
            const parent = file.path.slice(0, file.path.lastIndexOf('/'));
            if (!file.parent || file.parent.path !== parent || app.vault.getFolderByPath(parent) !== file.parent) return;
        } else if (folder.medium === 'movie' ? !isScopedMovieChild(file, folder) : !isScopedGameCreationCandidate(file, folder)) return;
    }
    const fm = fields ?? front(app, file);
    if (medium === 'tv' && ['tv-season', 'tv-episode'].includes(tvNoteKind(fm, file.path) ?? '')) return;
    if (folder && medium === 'game' && !isScopedGameNote(resolveFrontmatter(fm), folder.path)) return;
    if (playlistMemberMedium(fm, file, folder) === medium) return {medium, fm};
}

export function isPlaylistMember(app: App, playlist: TFile, file: TFile, folder?: PlaylistMemberFolder,
    fields?: Record<string, unknown>, listFields?: Record<string, unknown>): boolean {
    if (file === playlist || isPlaylistTrackingPath(playlist.path) || app.vault.getFileByPath(playlist.path) !== playlist) return false;
    const title = eligiblePlaylistTitle(app, file, folder, fields);
    if (!title) return false;
    const list = listFields ?? front(app, playlist), declared = list['Media Type'];
    if (Object.hasOwn(list, 'Playlist Source Folder') && list['Playlist Source Folder'] !== (folder?.path ?? LEGACY_MEDIA_FOLDERS[title.medium])) return false;
    return (declared == null || typeof declared === 'string' && declared.trim().toLowerCase() === title.medium)
        && linksPlaylist(app, file, title.fm, playlist);
}
export function requireWorkPlaylist(text: string, path: string) {
    const parsed = splitMediaFrontmatter(text);
    if (!isWorkPlaylist(resolveFrontmatter(parsed.fm), path)) throw new Error('Library: playlist unavailable');
    return parsed;
}
export function workPlaylists(app: App): TFile[] {return app.vault.getMarkdownFiles().filter(file => isWorkPlaylist(front(app, file), file.path));}
/** Check literal vault and relative paths before asking Obsidian to resolve a link. */
function isTrackingTarget(path: string, from: string): boolean {
    const normalized = path.replace(/\\/gu, '/'), relative = /^\.\.?\//u.test(normalized);
    const parts: string[] = relative ? from.split('/').slice(0, -1) : [];
    for (const part of normalizePath(normalized).split('/')) {
        if (part === '..') parts.pop();
        else if (part && part !== '.') parts.push(part);
    }
    return isPlaylistTrackingPath(parts.join('/'));
}

function itemsTarget(app: App, path: string, from: string, exactRoot = false): TFile | null {
    if (!path || isTrackingTarget(path, from)) return null;
    if (path.includes('%')) {
        let decoded = path;
        try {decoded = decodeURIComponent(path);} catch { /* expected: a literal percent sign is valid in a note name */ }
        if (decoded !== path && isTrackingTarget(decoded, from)) return null;
    }
    // Short links also need a post-resolution check because their root is absent from the literal target.
    const dest = exactRoot
        ? app.vault.getFileByPath(path.slice(1) + (/\.md$/iu.test(path) ? '' : '.md'))
        : app.metadataCache.getFirstLinkpathDest(path, from);
    return dest && !isPlaylistTrackingPath(dest.path) ? dest : null;
}

function cachedItemsOrder(app: App, file: TFile): Map<string, number> {
    const out = new Map<string, number>();
    if (isPlaylistTrackingPath(file.path)) return out;
    const cache = app.metadataCache.getFileCache(file), heads = cache?.headings ?? [], at = heads.findIndex(h => h.level === 2 && h.heading === 'Items');
    if (at < 0) return out;
    const start = heads[at].position.start.line, end = heads.slice(at + 1).find(h => h.level <= 2)?.position.start.line ?? Infinity;
    const run = cache?.sections?.find(s => s.type === 'list' && s.position.start.line > start && s.position.start.line < end);
    if (!run) return out;
    for (const link of [...cache?.links ?? []].sort((a, b) => a.position.start.offset - b.position.start.offset)) {
        const line = link.position.start.line;
        if (line <= start || line >= end || line < run.position.start.line || line > run.position.end.line) continue;
        const path = str(link.link).replace(/^!?\[\[/u, '').replace(/\]\]$/u, '').split(/\||#/u)[0].trim();
        const dest = itemsTarget(app, path, file.path);
        if (dest && !out.has(dest.path)) out.set(dest.path, out.size);
    }
    return out;
}
interface PlaylistRead {
    file: TFile;
    folder?: PlaylistMemberFolder;
    fm: Record<string, unknown>;
    items: Map<string, number>;
    members: TFile[];
    backlinkPaths?: string[];
}

function addMember(app: App, list: PlaylistRead, path: string) {
    list.backlinkPaths?.push(path);
    const title = app.vault.getFileByPath(path);
    if (title?.path === path && isPlaylistMember(app, list.file, title, list.folder, undefined, list.fm)) list.members.push(title);
}

/** Keep the direct target lookup for one list. For several, group the same current links in source order. */
function readMembers(app: App, lists: PlaylistRead[]) {
    if (!lists.length) return;
    const single = lists.length === 1 ? lists[0] : undefined;
    const wanted = single ? undefined : new Map(lists.map(list => [list.file.path, list]));
    const links = app.metadataCache.resolvedLinks ?? {};
    for (const path of Object.keys(links)) {
        if (isPlaylistTrackingPath(path)) continue;
        const targets = links[path];
        if (single) {
            if (targets[single.file.path] > 0) addMember(app, single, path);
            continue;
        }
        for (const target in targets) {
            const list = wanted?.get(target);
            if (list && Object.hasOwn(targets, target) && targets[target] > 0) addMember(app, list, path);
        }
    }
}

/** Resolve only marked Work notes. A backlink is a candidate, subject to the same membership checks as the playlist page. */
export function followedPlaylistStates(app: App, paths: readonly string[], read?: () => MediaFolderRevision): PlaylistState[] {
    const lists: PlaylistRead[] = [];
    for (const path of paths) {
        if (!path.endsWith('.md') || isTrackingPath(path) || isResearchRunPath(path)
            || path.split('/').some(part => !validComponent(part) || part.toLowerCase() === 'resume_session.md')) continue;
        const file = app.vault.getFileByPath(path);
        if (file?.path !== path) continue;
        const fm = front(app, file);
        if (fm.jack_preview_of || !isWorkPlaylist(fm, path)) continue;
        const medium = playlistFolderMedium(path, read, fm);
        const folder = Object.hasOwn(fm, 'Playlist Source Folder') && (!medium ||
            playlistSourceIssue({medium, root: playlistSourceRoot(medium, read), path, fm})) ? null
            : medium && read ? playlistFolder(app, medium, read)
            : read && path.includes('/Playlists/') ? null : undefined;
        const items = folder === null ? new Map<string, number>() : cachedItemsOrder(app, file);
        lists.push({file, folder, fm, items, members: []});
    }
    // Empty or unavailable Work notes still need to be watched for changes.
    readMembers(app, lists.filter(list => list.folder !== null));
    return lists.map(list => playlistSummary(app, list));
}

export function playlistState(app: App, file: TFile, folder?: PlaylistMemberFolder): PlaylistState {
    const list: PlaylistRead = {file, folder, fm: front(app, file), items: cachedItemsOrder(app, file), members: [], backlinkPaths: []};
    if (!isPlaylistTrackingPath(file.path)) readMembers(app, [list]);
    return {...playlistSummary(app, list), backlinkPaths: list.backlinkPaths};
}

function playlistSummary(app: App, {file, folder, fm, items, members}: PlaylistRead): PlaylistState {
    const order = (f: TFile): [number, number] => {
        if (items.has(f.path)) return [0, items.get(f.path)!];
        const old = front(app, f)['Playlist Order - ' + file.basename];
        if (old !== undefined && old !== null && str(old) !== '' && Number.isFinite(Number(old))) return [1, Number(old)];
        return [2, 0];
    };
    const year = (f: TFile) => Number(front(app, f).Year) || Number(front(app, f)['Publish Year']) || Number(front(app, f)['Release Year']) || Infinity;
    members.sort((a, b) => {const x = order(a), y = order(b); return x[0] - y[0] || x[1] - y[1] || year(a) - year(b) || (str(front(app, a).Title) || a.basename).localeCompare(str(front(app, b).Title) || b.basename);});
    const status = (f: TFile) => {
        const fm = front(app, f);
        return fm.Status ?? fm.status;
    };
    const entries = members.map((f, rank) => ({file: f, done: status(f) === 'Completed'
        || (status(f) === 'Read' && playlistMemberMedium(front(app, f), f, folder) === 'book'), rank})), unfinished = entries.filter(e => !e.done), media = new Set(members.map(f => playlistMemberMedium(front(app, f), f, folder)));
    const minutes = unfinished.map(e => {
        // The existing runtimeMinutes contract: old notes use 2h 5m or 95 min as well as numeric minutes.
        const raw: unknown = front(app, e.file).Runtime, text = str(Array.isArray(raw) ? raw[0] : raw).toLowerCase();
        if (/^\d+(\.\d+)?$/u.test(text)) return Math.round(Number(text));
        const hours = /(\d+)\s*h/u.exec(text), mins = /(\d+)\s*m/u.exec(text);
        return (hours ? Number(hours[1]) * 60 : 0) + (mins ? Number(mins[1]) : 0);
    });
    const minutesLeft = unfinished.length && unfinished.every((e, i) => playlistMemberMedium(front(app, e.file), e.file, folder) === 'movie' && minutes[i] > 0 && Number.isFinite(minutes[i])) ? minutes.reduce((a, b) => a + b, 0) : null;
    return {file, memberFolder: folder, title: playlistTitle(fm, file), entries, done: entries.length - unfinished.length, total: entries.length, next: unfinished.find(e => status(e.file) !== 'Abandoned')?.file ?? null, minutesLeft, verb: [...media].every(m => m === 'movie' || m === 'tv') && media.size ? 'watched' : media.size === 1 && media.has('book') ? 'read' : 'finished'};
}
/** Items can retain removed or unrelated links. Copy only current members in display order. */
export function playlistCopyFiles(app: App, state: PlaylistState): TFile[] {
    const files = new Map<string, TFile>();
    for (const {file} of state.entries) if (isPlaylistMember(app, state.file, file, state.memberFolder)) files.set(file.path, file);
    return [...files.values()];
}
export type PlaylistOrder = 'release' | 'verb' | 'az';
export type PlaylistSorts = Record<PlaylistOrder, TFile[]>;
/** Strict calendar dates only; malformed dates never silently roll into the next month. */
export function playlistDate(value: unknown): number | null {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
    const date = new Date(value + 'T00:00:00Z'), stamp = date.getTime();
    return Number.isFinite(stamp) && date.toISOString().slice(0, 10) === value ? stamp : null;
}
export function playlistSortTitle(fm: Record<string, unknown>, file: TFile): string {
    return (str(fm.Title) || file.basename).replace(/^(?:The|An|A) /iu, '');
}
export function playlistReleaseDate(fm: Record<string, unknown>): number {
    const release = playlistDate(fm['Release Date']);
    if (release !== null) return release;
    for (const key of ['Year', 'Publish Year', 'Release Year']) {
        const year = str(fm[key]);
        if (/^\d{4}$/u.test(year)) {const date = playlistDate(year + '-01-01'); if (date !== null) return date;}
    }
    return Infinity;
}
export function playlistCompletedDate(fm: Record<string, unknown>): number {
    for (const key of ['Date Completed', 'Date-Completed', 'Date Finished', 'Finished']) {
        const dates = [fm[key]].flat().map(playlistDate).filter((date): date is number => date !== null);
        if (dates.length) return Math.min(...dates);
    }
    return Infinity;
}
/** Sort only the already-resolved members, reading each member's metadata once. */
export function playlistSorts(app: App, state: PlaylistState): PlaylistSorts {
    const rows = state.entries.map(({file}) => {const fm = front(app, file); return {file, title: playlistSortTitle(fm, file), release: playlistReleaseDate(fm), completed: playlistCompletedDate(fm)};});
    type Row = typeof rows[number];
    const az = (a: Row, b: Row) => a.title.localeCompare(b.title, undefined, {sensitivity: 'base', numeric: true});
    const compare = (a: number, b: number) => a < b ? -1 : a > b ? 1 : 0;
    const release = (a: Row, b: Row) => compare(a.release, b.release) || az(a, b);
    return {release: [...rows].sort(release).map(row => row.file), verb: [...rows].sort((a, b) => compare(a.completed, b.completed) || (a.completed === Infinity ? release(a, b) : az(a, b))).map(row => row.file), az: [...rows].sort(az).map(row => row.file)};
}
export function currentPlaylistOrder(state: PlaylistState, sorts: PlaylistSorts): PlaylistOrder | 'custom' {
    return (['release', 'verb', 'az'] as const).find(which => sorts[which].every((file, i) => state.entries[i]?.file.path === file.path)) ?? 'custom';
}
export function playlistOrderLabel(state: PlaylistState, which: PlaylistOrder | 'custom'): string {
    return which === 'release' ? 'Release order' : which === 'az' ? 'A to Z' : which === 'custom' ? 'Custom' : state.verb === 'watched' ? 'Watch order' : state.verb === 'read' ? 'Read order' : 'Play order';
}
/** Resolve the current Items snapshot without silently dropping malformed, ambiguous or unindexed entries. */
export function currentItemsOrder(app: App, file: TFile, text: string): ItemsEntry[] {
    if (isPlaylistTrackingPath(file.path)) throw new Error('Library: cannot edit tracking notes as playlists');
    const lines = linesOf(text), run = itemsRun(lines), out: ItemsEntry[] = [], seen = new Set<string>();
    if (!run || run.start === run.end) return out;
    const paths = app.vault.getMarkdownFiles().map(candidate => candidate.path.replace(/\.md$/iu, '').toLowerCase()), exactPaths = new Set(paths), basenames = new Map<string, number>();
    for (const path of paths) {const name = path.slice(path.lastIndexOf('/') + 1); basenames.set(name, (basenames.get(name) ?? 0) + 1);}
    const invalid = () => new Error(`Library: ${playlistTitle(front(app, file), file)} has a link that can't be resolved`);
    const notJustLink = () => new Error(`Library: ${playlistTitle(front(app, file), file)} has an Items line that isn't just a link`);
    for (const line of lines.slice(run.start, run.end)) {
        const item = /^(?:\d+\.|[-+*]) (.*)$/u.exec(line.text), links = itemLinks(line.text);
        if (!links || links.length > 1) throw invalid();
        if (!links.length) throw notJustLink();
        const {target, link} = links[0];
        if (!item || item[1].trimEnd() !== link) throw notJustLink();
        const path = target.trim(), rooted = path.startsWith('/');
        const dest = itemsTarget(app, path, file.path, rooted);
        if (!dest || dest.extension !== 'md') throw invalid();
        // Relative paths identify one location. Other shortened paths must have only one candidate,
        // even if Obsidian's resolver would pick the nearest of two equal basenames or suffixes.
        if (!rooted && !/^\.\.?\//u.test(path)) {
            const key = path.replace(/^\//u, '').replace(/\.md$/iu, '').toLowerCase();
            const candidates = key.includes('/') ? exactPaths.has(key) ? 1 : paths.filter(candidate => candidate.endsWith('/' + key)).length : basenames.get(key) ?? 0;
            if (candidates > 1) throw invalid();
        }
        if (seen.has(dest.path)) throw new Error(`Library: ${playlistTitle(front(app, file), file)} has the same title twice`);
        seen.add(dest.path); out.push({file: dest, link});
    }
    return out;
}
/** The current note bytes own Items order; only unlisted members retain the metadata model's fallback order. */
export function playlistOrderFromText(app: App, state: PlaylistState, text: string): TFile[] {
    const listed = currentItemsOrder(app, state.file, text), paths = new Set(listed.map(entry => entry.file.path));
    return [...listed.map(entry => entry.file), ...state.entries.filter(({file}) => !paths.has(file.path)
        && isPlaylistMember(app, state.file, file, state.memberFolder)).map(entry => entry.file)];
}
/** Replace only the first list run, preserving every byte around it (including CRLF). */
export function withItemsOrder(text: string, order: ReadonlyArray<TFile | ItemsEntry>): string {
    const lines = linesOf(text), eol = text.includes('\r\n') ? '\r\n' : '\n', run = itemsRun(lines);
    const bullet = run && run.start < run.end ? /^([-+*]) /u.exec(lines[run.start].text)?.[1] : undefined;
    const list = order.map((entry, i) => `${bullet ?? String(i + 1) + '.'} ${'link' in entry ? entry.link : `[[${entry.path.replace(/\.md$/u, '')}|${entry.basename}]]`}`).join(eol);
    if (run) {
        if (run.start < run.end) {const first = lines[run.start], last = lines[run.end - 1]; return text.slice(0, first.from) + list + (last.end > last.to && list ? eol : '') + text.slice(last.end);}
        const at = lines[run.heading].end; return text.slice(0, at) + (at === lines[run.heading].to ? eol : '') + eol + list + eol + text.slice(at);
    }
    const visible = markdownLines(lines), at = lines.find((l, i) => visible[i] && /^## /u.test(l.text))?.from ?? text.length;
    return text.slice(0, at) + (at && !text.slice(0, at).endsWith(eol + eol) ? text[at - 1] === '\n' ? eol : eol + eol : '') + '## Items' + eol + eol + list + eol + eol + text.slice(at);
}
