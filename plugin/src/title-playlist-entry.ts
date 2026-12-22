import type {App, TFile} from 'obsidian';
import type {MediaFolderRevision} from './media-folders';
import {splitMediaFrontmatter} from './media-frontmatter';
import {checkHubEditors} from './native-hub-write';
import {canLinkMoviePlaylistFile, capturePlaylistDestination, eligiblePlaylistTitle, playlistTitleRoot} from './playlist-model';
import {readScopedBookBytes} from './scoped-book-bytes';

export interface TitlePlaylistFolder {
    readSelection: () => MediaFolderRevision;
    alive: () => boolean;
}

/** Pin the title before offering creation. Only the plugin lifetime follows the receipt into Undo. */
export async function titlePlaylistEntry(app: App, file: TFile, medium: 'movie' | 'book' | 'game',
    folder: TitlePlaylistFolder, check: (text?: string) => void, reviewed?: string) {
    const {vault} = app, {path, parent} = file;
    const {readSelection: read, alive: active} = folder;
    const target = capturePlaylistDestination(app, medium, read);
    const scope = {medium, path: target.memberRoot, folder: target.parent};
    const failureReason = () => 'This title or its folder changed. Reopen Add to playlist.';
    const verify = () => {
        if (!active() || app.vault !== vault || file.path !== path || !parent || file.parent !== parent
            || vault.getFileByPath(path) !== file || vault.getFolderByPath(parent.path) !== parent
            || !target.current()) throw Error(failureReason());
        check();
    };
    if (!canLinkMoviePlaylistFile(file) || playlistTitleRoot(path, scope) !== medium) return;
    verify();
    const before = reviewed ?? await readScopedBookBytes(vault, file);
    verify();
    check(before);
    if (!eligiblePlaylistTitle(app, file, scope, splitMediaFrontmatter(before).fm)) return;
    checkHubEditors(app, file, before);
    return async (name = '') => {
        const {openSearchPlaylist} = await import('./search-playlist-sheet');
        verify();
        checkHubEditors(app, file, before);
        openSearchPlaylist({app, medium, files: [file], expected: new Map([[file, before]]), read, active, failureReason,
            current: () => {try {verify(); return true;} catch {return false;}}}, name);
    };
}
