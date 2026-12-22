import type {App, TFile} from 'obsidian';
import {canLinkMoviePlaylistFile, capturePlaylistDestination, eligiblePlaylistTitle, isWorkPlaylist, requireWorkPlaylist} from './playlist-model';
import type {MediaFolderRevision} from './media-folders';
import {assertPlaylistSource} from './playlist-source';
import {playlistDestinationRole} from './playlist-target';
import {withoutBom} from './note-bom';
import {splitMediaFrontmatter} from './media-frontmatter';
import {isScopedTvPath} from './tv-import-scope';

const changed = () => new Error('Library: the TV playlist changed. Open it again.');

/** Only an explicit TV Work playlist grants edits. */
export function tvPlaylistScope(app: App, file: TFile, read: () => MediaFolderRevision) {
    const {vault} = app, {path, parent} = file, {mtime, ctime, size} = file.stat;
    const destination = capturePlaylistDestination(app, 'tv', read);
    const {directory, memberRoot, parent: root} = destination;
    if (!root || !parent || path !== directory + '/' + file.name || !canLinkMoviePlaylistFile(file)) throw changed();
    const folder = {path: memberRoot, folder: root, medium: 'tv' as const, revision: read().revision};
    const original = () => {
        if (file.path !== path || file.parent !== parent || parent.path !== directory || parent.parent !== root
            || root.path !== memberRoot || vault.getFolderByPath(memberRoot) !== root
            || vault.getFolderByPath(directory) !== parent || vault.getFileByPath(path) !== file) throw changed();
    };
    const forward = () => {
        original();
        if (!destination.current()) throw changed();
    };
    const validate = (fm: Record<string, unknown>, text?: string) => {
        assertPlaylistSource({app, file, path, root: memberRoot, medium: 'tv', fm, text});
        if (!isWorkPlaylist(fm, path) || !playlistDestinationRole(fm, 'tv') || typeof fm['Media Type'] !== 'string'
            || fm['Media Type'].trim().toLowerCase() !== 'tv') throw changed();
    };
    const check = () => {
        forward();
        if (file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) throw changed();
        validate(app.metadataCache.getFileCache(file)?.frontmatter ?? {});
    };
    const current = () => {try {check(); return true;} catch {return false;}};
    const review = async () => {
        check();
        const text = await vault.adapter.read(path);
        check();
        validate(requireWorkPlaylist(withoutBom(text), path).fm, text);
        return text;
    };
    check();
    return {file, path, folder, directory, current, original, forward, check, review, validate};
}
export type TvPlaylistScope = ReturnType<typeof tvPlaylistScope>;

export function tvPlaylistShow(app: App, scope: TvPlaylistScope, show: TFile) {
    const {path, parent} = show, {folder} = scope;
    if (!parent || !isScopedTvPath(folder.path, path, app.vault.configDir) || !canLinkMoviePlaylistFile(show)) throw changed();
    const original = () => {
        if (show.path !== path || show.parent !== parent || parent.path !== path.slice(0, path.lastIndexOf('/'))
            || app.vault.getFolderByPath(parent.path) !== parent || app.vault.getFileByPath(path) !== show
            || app.vault.getFolderByPath(folder.path) !== folder.folder) throw changed();
    };
    const forward = () => {scope.forward(); original();};
    const read = async () => {
        forward();
        const text = await app.vault.adapter.read(path);
        forward();
        const fm = splitMediaFrontmatter(withoutBom(text)).fm;
        if (text.includes('\uFFFD') || fm.jack_preview_of || eligiblePlaylistTitle(app, show, folder, fm)?.medium !== 'tv') throw changed();
        return {text, fm};
    };
    return {show, path, original, forward, read};
}
