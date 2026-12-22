import type {App, TFile} from 'obsidian';
import {gameFileStamp, scopedGameFiles, type GameFileTarget} from './game-folder-file';
import {isScopedGameNote} from './game-note-eligibility';
import {assertPlaylistSource, playlistDirectory} from './playlist-source';
import {LEGACY_MEDIA_FOLDERS, checkCurrentGameScope, checkOriginalGameRoot, type GameCreationScope} from './media-folders';
import {splitMediaFrontmatter} from './media-frontmatter';
import {canLinkMoviePlaylistFile, requireWorkPlaylist} from './playlist-model';
import {PLAYLIST_ROOTS} from './production-playlists';
import {resolveFrontmatter} from './props';
import {isResearchRunPath} from './tracking-fence';

const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const changed = () => new Error('Library: the playlist changed; open it again');
export const gamePlaylistFrontmatter = (text: string) => resolveFrontmatter(splitMediaFrontmatter(text).fm);
export type GamePlaylistReview = Awaited<ReturnType<typeof reviewGamePlaylist>>;

/** A selected Book/Game directory has a narrow grant for its direct children.
 * Fixed legacy destinations still require their own source evidence on disk. */
export function captureJoinDirectory(app: App, file: TFile, path: string, medium: 'game' | 'book',
    scope?: Pick<GameCreationScope, 'path' | 'folder'>) {
    const parent = file.parent, directory = path.slice(0, path.lastIndexOf('/'));
    const selected = scope && directory === playlistDirectory(medium, scope.path);
    const legacy = path.startsWith(PLAYLIST_ROOTS[medium] + '/');
    const original = () => {
        if ((!legacy && !selected) || isResearchRunPath(path) || file.extension !== 'md'
            || file.path !== path || file.parent !== parent || app.vault.getFileByPath(path) !== file) throw changed();
        if (scope && (!parent || parent.path !== directory || app.vault.getFolderByPath(directory) !== parent
            || (selected && parent.parent !== scope.folder) || !canLinkMoviePlaylistFile(file))) throw changed();
    };
    original();
    return original;
}

export async function reviewGameWorkPlaylist(app: App, target: GameFileTarget,
    scope?: GameCreationScope, checkRevision?: () => void,
) {
    const {vault} = app, {file, path} = target;
    const directory = captureJoinDirectory(app, file, path, 'game', scope);
    const original = () => {
        directory();
        if (scope) checkOriginalGameRoot(vault, scope);
        if (file.name.toLowerCase() === 'resume_session.md') throw changed();
    };
    const forward = () => {
        if (scope) checkCurrentGameScope(vault, scope);
        checkRevision?.();
        original();
    };
    forward();
    const stamp = gameFileStamp(file);
    const unchanged = () => {
        original();
        if (file.stat.mtime !== stamp.mtime || file.stat.ctime !== stamp.ctime || file.stat.size !== stamp.size) throw changed();
    };
    const read = async () => {
        original();
        const text = scope ? decoder.decode(await vault.readBinary(file)) : await vault.adapter.read(path);
        original();
        return text;
    };
    const before = await read();
    unchanged();
    forward();
    if (before.includes('\uFFFD')) throw new Error('Library: playlist unavailable');
    const {fm} = requireWorkPlaylist(before, path);
    const source = () => {
        if (scope || 'Playlist Source Folder' in fm || before.includes('```base')) {
            assertPlaylistSource({app, file, path, medium: 'game', root: scope?.path ?? LEGACY_MEDIA_FOLDERS.game, text: before, fm});
        }
    };
    source();
    const verify = async () => {
        unchanged();
        if (await read() !== before) throw changed();
        unchanged();
        source();
    };
    return {before, original, forward, unchanged: () => {unchanged(); source();}, verify};
}

export async function reviewGamePlaylist(app: App, scope: GameCreationScope, target: GameFileTarget) {
    const {vault} = app;
    const playlist = await reviewGameWorkPlaylist(app, target, scope);
    const {forward} = playlist;
    const unchanged = () => {forward(); playlist.unchanged();};
    const verify = async () => {forward(); await playlist.verify(); forward();};
    const files = scopedGameFiles(vault, scope);
    async function readTitle(target: {file: TFile; path: string}) {
        forward();
        const text = await files.read(target);
        forward();
        const frontmatter = /^\uFEFF?---\r?\n/u.test(text) && !/^\uFEFF?---\r?\n---(?:\r?\n|$)/u.test(text)
            ? gamePlaylistFrontmatter(text) : {};
        return {text, frontmatter, eligible: isScopedGameNote(frontmatter, scope.path)};
    }
    return {...playlist, scope, target, files, unchanged, verify, readTitle};
}
