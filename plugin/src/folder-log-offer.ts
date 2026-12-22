import {isGameCreateDestination} from './game-note-eligibility';
import type LibraryPlugin from './main';
import type {MediaRow} from './lens-index';
import type {Medium} from './media-lens-schemas';
import {
    captureGameCreationScope, captureMovieCreationScope, checkCurrentMovieScope, LEGACY_MEDIA_FOLDERS,
} from './media-folders';

export interface LogOffer {
    active(): boolean;
    /** Absent for the established routes in the default collections. */
    choose?: () => Promise<unknown>;
}

/** Capture when making the row, never when handling a click on a retained result.
 * The sheet keeps the plugin lifetime so an acknowledged edit remains undoable
 * after a settings change. The writer checks its own folder and original bytes. */
export function folderLogOffers(plugin: LibraryPlugin, alive: () => boolean, opening?: () => boolean) {
    const {app, index} = plugin;
    const read = () => plugin.readMediaFolderRevision();
    return (medium: Medium, row: Pick<MediaRow, 'file' | 'frontmatter'>): LogOffer | null => {
        try {
            const {selection, revision} = read();
            const {file} = row, {path, parent} = file, {ctime, mtime, size} = file.stat;
            const root = index.scopedFolderPath(medium);
            const configured = selection?.paths[medium];
            if (selection && (!configured || root !== configured)) return null;
            const active = () => {
                try {
                    return alive() && read().revision === revision && index.scopedFolderPath(medium) === root
                        && file.path === path && file.parent === parent && app.vault.getFileByPath(path) === file
                        && file.stat.ctime === ctime && file.stat.mtime === mtime && file.stat.size === size
                        && (root === undefined ? path.startsWith('Library/') : index.isScopedMember(medium, file));
                } catch {return false;} // A pending settings refresh invalidates a retained result.
            };
            if (!active()) return null;
            if (medium === 'tv') {
                const next = plugin.tvLoggingBridge?.captureNextInFolder(file);
                return next ? {active: () => active() && next.active(), choose: () => next.choose()} : null;
            }
            if (medium === 'book' || !selection) return {active};
            if (configured === LEGACY_MEDIA_FOLDERS[medium]) return {active};
            if (medium === 'movie') {
                const scope = captureMovieCreationScope(app.vault, read);
                return {active, choose: async () => {
                    const {openMovieFolderLogSheet} = await import('./movie-folder-log-sheet');
                    if (!active() || opening?.() === false) throw new Error('Movie changed. Reopen the note.');
                    checkCurrentMovieScope(app.vault, scope);
                    return openMovieFolderLogSheet(app, file, scope, alive, opening, undefined, async (...args) => {
                        const {openWatchTheater} = await import('./plugin-deps');
                        return openWatchTheater(plugin, file, ...args);
                    });
                }};
            }
            const status = row.frontmatter.Status;
            const mode = status === 'In Progress' ? 'session'
                : isGameCreateDestination(status) ? 'start' : null;
            if (!mode) return {active, choose: () => app.workspace.getLeaf(false).openFile(file)};
            const game = plugin.gameBridge;
            if (!game) return null;
            const scope = captureGameCreationScope(app.vault, read);
            return {active, choose: () => game.playInFolder(file, scope, mode)};
        } catch {return null;} // Unassigned, revoked and pending collections have no route.
    };
}
