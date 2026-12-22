import {TFile, type App} from 'obsidian';
import {LEGACY_MEDIA_FOLDERS, pathKey, validComponent} from './media-folders';
import type {MoviePlaylistChoices} from './movie-add-playlists';
import {assertPlaylistSource, playlistSourceIssue} from './playlist-source';
import {isLegacyAwardsPath, playlistDestinationRole, requireMembershipText} from './playlist-target';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {playlistLink, playlistTarget} from './production-playlists';
import {canLinkMoviePlaylistFile, conflictingTitleRole, currentItemsOrder, isPlaylistMember, playlistDeclaredType, playlistTitleRoot, type ItemsEntry} from './playlist-model';
import {isScopedMovieNote} from './movie-note-eligibility';
import {readBookCandidateFrontmatter, readScopedBookBytes} from './book-folder-replacement';

type Medium = 'movie' | 'book';
type Frontmatter = Record<string, unknown>;
const unavailable = () => new Error('Library: playlist unavailable · find titles again');

/** Evaluate both spellings on the raw note. A canonical Type cannot hide a second, retired role. */
export function listTitleRole(fm: Frontmatter, medium: Medium): boolean {
    return !conflictingTitleRole(fm) && (medium === 'movie' ? isScopedMovieNote(fm, '') : playlistDeclaredType(fm) === 'book');
}

export const listPlaylistRole = playlistDestinationRole;

export function listPlaylistPath(path: string, root: string): boolean {
    const parts = path.split('/');
    return path.startsWith(root + '/Playlists/') && path.endsWith('.md') && validComponent(parts.at(-1)!.slice(0, -3)) && !/\.md\.md$/iu.test(path)
        && !/[[\]#^]|%[\da-f]{2}/iu.test(path) && !isTrackingPath(path) && !isResearchRunPath(path)
        && !isLegacyAwardsPath(path) && parts.every(part => validComponent(part) && pathKey(part) !== 'resume_session.md');
}

/** Pin once at Find. Drawing the sheet again must never adopt another file at the offered path. */
export function listPlaylistChoices(app: App, medium: Medium, root: string, movieChoices?: MoviePlaylistChoices) {
    const ordered = root === LEGACY_MEDIA_FOLDERS[medium];
    const candidates = ordered ? app.vault.getMarkdownFiles() : (movieChoices?.choices() ?? []).flatMap(choice => {
        const file = app.vault.getFileByPath(root + '/Playlists/' + choice.label + '.md');
        return file && playlistLink(file) === choice.value ? [file] : [];
    });
    const eligible = (file: TFile) => listPlaylistPath(file.path, root) && app.vault.getFileByPath(file.path) === file
        && file.parent && file.parent.path + '/' + file.name === file.path && app.vault.getFolderByPath(file.parent.path) === file.parent
        && !playlistSourceIssue({medium, root, path: file.path, fm: app.metadataCache.getFileCache(file)?.frontmatter ?? {}});
    const files = candidates.filter(eligible);
    if (ordered) {
        const label = (file: TFile) => {
            const title: unknown = app.metadataCache.getFileCache(file)?.frontmatter?.Title;
            return typeof title === 'string' && title.trim() ? title.trim() : file.basename;
        };
        files.sort((a, b) => label(a).localeCompare(label(b)));
    }
    const offered = new Map(files.map(file => [file.path, {file, parent: file.parent, ...file.stat}]));
    const check = (file: TFile, path: string) => {
        const pin = offered.get(path);
        if (!pin || pin.file !== file || file.path !== path || file.parent !== pin.parent
            || file.stat.mtime !== pin.mtime || file.stat.ctime !== pin.ctime || file.stat.size !== pin.size || !eligible(file)
            || file.parent?.children.filter(child => pathKey(child.path) === pathKey(path)).length !== 1 || !file.parent.children.includes(file)) {
            throw unavailable();
        }
    };
    return {ordered, files, check};
}
export type ListPlaylistChoices = ReturnType<typeof listPlaylistChoices>;

export async function readListPlaylist(app: App, file: TFile, medium: Medium, root: string, check: () => void, expected?: string) {
    check();
    const text = await readScopedBookBytes(app.vault, file);
    check();
    if (expected !== undefined && expected !== text) throw unavailable();
    const fm = readBookCandidateFrontmatter(text);
    if (!listPlaylistRole(fm, medium)) throw unavailable();
    assertPlaylistSource({app, file, path: file.path, medium, root, text, fm});
    return text;
}

export function listMemberships(fm: Frontmatter): string[] {
    const value = fm.Playlists;
    const links: unknown[] = Array.isArray(value) ? value : value == null ? [] : [value];
    for (const link of links) requireMembershipText(link);
    return links as string[];
}

export function alreadyMember(app: App, file: TFile, links: readonly string[], playlist: TFile): boolean {
    return links.some(link => link.trim() && playlistTarget(app, link.trim(), file.path) === playlist);
}

/** A new playlist has no TFile yet. Resolve each generated wikilink from its proposed path before create. */
export function exactListLink(app: App, file: TFile, from: string): string {
    if (!canLinkMoviePlaylistFile(file) || !validComponent(file.basename) || file.name !== file.basename + '.md'
        || app.vault.getFileByPath(file.path) !== file
        || app.metadataCache.getFirstLinkpathDest(file.path.slice(0, -3), from) !== file) {
        throw new Error('Library: cannot write an exact link to ' + file.path);
    }
    return playlistLink(file);
}

/** Preserve the exact original links. Only explicitly reviewed additions can be awaiting their own membership edit. */
export function checkListItems(app: App, playlist: TFile, text: string, order: readonly (TFile | ItemsEntry)[],
    additions: ReadonlyMap<TFile, {path: string; fm: Frontmatter}> = new Map(), authored: readonly ItemsEntry[] = []) {
    const items = currentItemsOrder(app, playlist, text);
    if (items.length !== order.length || order.some((entry, i) => {
        const file = 'file' in entry ? entry.file : entry;
        if (items[i].file !== file || app.vault.getFileByPath(file.path) !== file) return true;
        if ('link' in entry) return entry.link.startsWith('!') || authored[i]?.file !== file
            || authored[i].link !== entry.link || items[i].link !== entry.link;
        if (!canLinkMoviePlaylistFile(file)) return true;
        const addition = additions.get(file);
        if (!addition) return !isPlaylistMember(app, playlist, file);
        const medium = playlistTitleRoot(file.path);
        return (medium !== 'movie' && medium !== 'book') || !listPlaylistPath(playlist.path, LEGACY_MEDIA_FOLDERS[medium])
            || addition.path !== file.path || !listTitleRole(addition.fm, medium);
    })) throw new Error('Library: cannot write the exact Items links in ' + playlist.path);
}
