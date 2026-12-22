import {isGameCreateDestination} from './game-note-eligibility';
import type {TFile} from 'obsidian';
import type LibraryPlugin from './main';
import {editorMedia} from './editor-media';
import {folderLogOffers} from './folder-log-offer';
import {captureFolderPersonal} from './folder-personal';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';
import {matchesRetainedWriteKind, trackingWriteRetired} from './tracking-write-retired';
import {movieLogLabel} from './movie-log-label';

export interface FolderCommand {
    id?: 'log-watch' | 'log-session' | 'update-progress';
    label: string;
    run(): Promise<unknown>;
}

/** Undefined preserves the default collection and preview commands. Null closes
 * a custom folder route, even if a general editor action also exists. */
export function capturePersonalFolderRoute(plugin: LibraryPlugin, file: TFile): FolderCommand | null | undefined {
    try {
        const book = plugin.readMediaFolderRevision().selection?.paths.book;
        if (!plugin.requiresScopedTitle(file) && !(book && book !== LEGACY_MEDIA_FOLDERS.book && file.path.startsWith(book + '/'))) return;
        return captureFolderCommand(plugin, file);
    } catch {return null;}
}

export function captureFolderCommand(plugin: LibraryPlugin, file: TFile): FolderCommand | null {
    try {
        const {app, index} = plugin;
        const read = () => plugin.readMediaFolderRevision();
        const media = editorMedia(app, file);
        if (!media || media.medium === 'tv') return null;
        const {medium, kind, fm, status} = media;
        const root = read().selection?.paths[medium];
        if (!root || root === LEGACY_MEDIA_FOLDERS[medium] || !file.path.startsWith(root + '/')) return null;
        const alive = () => !plugin.disposed;
        const personal = medium === 'book' ? null : captureFolderPersonal(app, file, read, alive);
        const opening = () => {
            const now = editorMedia(app, file);
            return alive() && plugin.runtimeReady && index.isReady && app.workspace.getActiveFile() === file
                && now?.kind === kind && now.fm.Status === fm.Status && matchesRetainedWriteKind(now.fm, medium)
                && !trackingWriteRetired(app, file, kind)
                && (medium === 'book' ? plugin.admitsBook(file) : personal?.kind === kind && personal.active());
        };
        if (!opening()) return null;
        const offer = folderLogOffers(plugin, alive, opening)(medium, {file, frontmatter: fm});
        if (!offer) return null;
        const check = () => {
            if (!opening() || !offer.active()) throw new Error('The title changed. Reopen the note.');
        };
        if (medium === 'book') {
            const actions = plugin.productionActions(file);
            if (status === 'Completed' || !actions?.scopedBook || !actions.supports?.('note:progress', kind)) return null;
            return {id: 'update-progress', label: 'Update progress…', run: async () => {
                check();
                if (!actions.supports?.('note:progress', kind)) throw new Error('Book progress is unavailable.');
                return actions.noteControls(file, 'progress');
            }};
        }
        const choose = offer.choose;
        if (!choose) return null;
        const run = async () => {check(); return choose();};
        if (medium === 'movie') return {id: 'log-watch', label: movieLogLabel(app, file, status, fm), run};
        if (fm.Status === 'In Progress') return {id: 'log-session', label: 'Log session…', run};
        if (isGameCreateDestination(fm.Status)) return {label: 'Start playing…', run};
        return null; // Log search can also offer navigation alone.
    } catch {return null;}
}
