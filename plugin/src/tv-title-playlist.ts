import type {App, TFile} from 'obsidian';
import {readScopedBookBytes} from './book-folder-replacement';
import {splitMediaFrontmatter} from './media-frontmatter';
import {checkHubEditors} from './native-hub-write';
import {canLinkMoviePlaylistFile, capturePlaylistDestination, eligiblePlaylistTitle} from './playlist-model';
import {pickPlaylist} from './production-playlists';
import type {TvLoggingOptions} from './tv-log-scope';
import {undoToast} from './undo-toast';

/** One bound show throughout selection. Never infer membership from TV Collections. */
export async function tvTitlePlaylist(app: App, show: TFile, options: TvLoggingOptions,
    check: (fm?: Record<string, unknown>) => void, list?: TFile, on = true) {
    const {readSelection: read, active} = options;
    const target = capturePlaylistDestination(app, 'tv', read);
    const verify = () => {
        check();
        if (!active() || !target.current()) throw Error('The TV folder changed. Reopen the show.');
    };
    verify();
    const offeredPath = list?.path, modified = list?.stat.mtime;
    const before = await readScopedBookBytes(app.vault, show);
    verify();
    checkHubEditors(app, show, before);
    const {fm} = splitMediaFrontmatter(before);
    check(fm);
    if (!target.parent || !canLinkMoviePlaylistFile(show)
        || !eligiblePlaylistTitle(app, show, {medium:'tv', path:target.memberRoot, folder:target.parent}, fm))
        throw Error('Choose a whole show in the selected TV folder.');
    const change = async (playlist: TFile) => {
        verify();
        const {path, parent, stat: {mtime}} = playlist;
        const {reviewTvMembership} = await import('./playlist-add');
        verify();
        if (playlist.path !== path || playlist.parent !== parent || playlist.stat.mtime !== mtime
            || app.vault.getFileByPath(path) !== playlist) throw Error('That playlist changed. Choose it again.');
        const review = await reviewTvMembership(app, playlist, show, read, active, before);
        verify();
        const result = await review.apply(on ? 'link' : 'remove');
        if (result && active()) undoToast(result.label, result.undo, 'Undo', {active});
    };
    if (list) {
        if (list.path !== offeredPath || list.stat.mtime !== modified) throw Error('That playlist changed. Choose it again.');
        return change(list);
    }
    pickPlaylist(app, show, 'tv', change, fm, target.directory, async name => {
        const {openSearchPlaylist} = await import('./search-playlist-sheet');
        const failureReason = () => 'This title or its folder changed. Reopen Add to playlist.';
        try {verify();} catch {throw Error(failureReason());}
        openSearchPlaylist({app, medium:'tv', files:[show], expected:new Map([[show, before]]), read, active, failureReason,
            current: () => {try {verify(); return true;} catch {return false;}}}, name ?? '');
    });
}
