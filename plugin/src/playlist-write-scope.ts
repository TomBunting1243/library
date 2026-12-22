import type {App, TFile} from 'obsidian';
import {canLinkMoviePlaylistFile, capturePlaylistDestination, playlistDeclaredType, playlistFolderMedium, requireWorkPlaylist} from './playlist-model';
import {assertPlaylistSource, playlistSourceChanged} from './playlist-source';
import {LEGACY_MEDIA_FOLDERS, type MediaFolderRevision} from './media-folders';
import {isScopedMovieChild, isScopedMovieNote} from './movie-note-eligibility';
import {playlistMembershipUpdate} from './playlist-add-membership';
import {playlistMembershipText, splitMediaFrontmatter} from './media-frontmatter';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {checkHubEditors} from './native-hub-write';

type Reader = () => MediaFolderRevision;
type Host = {app: App; readMovieFolders?: Reader; readBookFolders?: Reader; readGameFolders?: Reader};
const changed = () => new Error(playlistSourceChanged);
const issued = new WeakSet<PlaylistWriteScope>();
export interface PlaylistWriteScope {
    readonly app: App;
    readonly file: TFile;
    readonly path: string;
    original(): void;
    forward(read?: Reader): void;
    validate(text: string): void;
    checkChange(before: string, after: string): void;
}
function issue(scope: PlaylistWriteScope) {
    issued.add(scope);
    return Object.freeze(scope);
}
export function issuedPlaylistScope(scope: PlaylistWriteScope) {return issued.has(scope);}

export function isCustomPlaylist(file: TFile, deps: Host): boolean {
    const fm = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const medium = playlistFolderMedium(file.path, deps.readMovieFolders ?? deps.readBookFolders ?? deps.readGameFolders, fm);
    if (medium) return !file.path.startsWith(LEGACY_MEDIA_FOLDERS[medium] + '/Playlists/');
    // Only a reviewed Movie member removal can use the title writer without a playlist directory.
    return playlistDeclaredType(fm) !== 'movie' || !file.path.startsWith(LEGACY_MEDIA_FOLDERS.movie + '/');
}

/** Pin the selected root and direct Work page separately from its forward-only revision. */
export function capturePlaylistWrite(file: TFile, deps: Host) {
    const {app} = deps, {vault} = app, {path, parent, stat: {ctime, mtime, size}} = file;
    if (!parent || file.extension !== 'md' || isTrackingPath(path) || isResearchRunPath(path) || !canLinkMoviePlaylistFile(file)) throw changed();
    const cached = () => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const medium = playlistFolderMedium(path, deps.readMovieFolders ?? deps.readBookFolders ?? deps.readGameFolders, cached());
    const read = medium === 'book' ? deps.readBookFolders : medium === 'game' ? deps.readGameFolders : deps.readMovieFolders;
    if (!medium || !read) throw changed();
    const {directory, memberRoot: root, parent: folder, current} = capturePlaylistDestination(app, medium, read);
    const original = () => {
        if (file.path !== path || path !== directory + '/' + file.name || file.parent !== parent || parent.path !== directory
            || parent.parent !== folder || folder.path !== root || vault.getFolderByPath(root) !== folder
            || vault.getFolderByPath(directory) !== parent || vault.getFileByPath(path) !== file) throw changed();
    };
    const forward = (live?: Reader) => {
        original();
        if (!current()) throw changed();
        if (live) {
            const now = live();
            if (now.revision !== read().revision || now.selection?.paths[medium] !== root) throw changed();
        }
    };
    const check = (text?: string) => {
        forward();
        if (file.stat.ctime !== ctime || file.stat.mtime !== mtime || file.stat.size !== size) throw changed();
        assertPlaylistSource({app, file, medium, root, path, fm: cached()});
        if (text !== undefined) assertPlaylistSource({app, file, medium, root, path, fm: requireWorkPlaylist(text, path).fm, text});
    };
    check();
    return issue({app, file, path, original, forward, validate: check, checkChange(before, after) {
        check(before);
        check(after);
        const source = splitMediaFrontmatter(before).fm, result = splitMediaFrontmatter(after).fm;
        for (const key of new Set([...Object.keys(source), ...Object.keys(result)])) {
            if (['Playlist Completed', 'Playlist Completed Date', 'Quick Note'].includes(key)) continue;
            if (JSON.stringify(source[key]) !== JSON.stringify(result[key])) throw changed();
        }
    }});
}

/** The only title mutation on this route removes the reviewed Movie's own link. */
export function captureMovieRemoval(file: TFile, list: TFile, deps: Host, listText: string) {
    const page = capturePlaylistWrite(list, deps), {app} = deps, {path} = file;
    const folder = list.parent?.parent;
    if (!folder || !canLinkMoviePlaylistFile(file) || isTrackingPath(path) || isResearchRunPath(path)
        || playlistFolderMedium(list.path, deps.readMovieFolders, requireWorkPlaylist(listText, list.path).fm) !== 'movie') throw changed();
    const root = folder.path;
    const original = () => {
        if (folder.path !== root || app.vault.getFolderByPath(root) !== folder || app.vault.getFileByPath(path) !== file
            || file.path !== path || !isScopedMovieChild(file, {folder, path: root})) throw changed();
    };
    const validate = (text: string) => {
        original();
        page.validate(listText);
        checkHubEditors(app, list, listText);
        const {fm} = splitMediaFrontmatter(text);
        if (playlistDeclaredType(fm) !== 'movie' || !isScopedMovieNote(fm, path)) throw changed();
    };
    return issue({app, file, path, original, forward: page.forward, validate, checkChange(before, after) {
        validate(before);
        const links = playlistMembershipUpdate(app, file, list, splitMediaFrontmatter(before).fm, 'remove');
        if (!links || playlistMembershipText(before, links) !== after) throw changed();
    }});
}
