import type {TFile} from 'obsidian';
import type LibraryPlugin from './main';
import {isScopedBookPath} from './book-folder-scope';
import {isScopedGameCreationCandidate} from './game-note-eligibility';
import {isReservedHubPath} from './hub-ownership';
import {pathKey, resolveMediaFolder, validComponent} from './media-folders';
import {isScopedMovieChild} from './movie-note-eligibility';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {matchesRetainedWriteKind} from './tracking-write-retired';
import {tvNoteKind} from './tv-schema';

type Fields = Record<string, unknown>;
export type ReviewKind = 'movie' | 'game' | 'book';

const roleFields = new Set(['Type','type','Show','Series','Season','Episode','Episode Number','Code','jack_preview_of','Review Added']);
const folded = new Set([...roleFields].map(key => key.toLowerCase()));

function kindOf(fields: Fields, path: string): ReviewKind | null {
    if (Object.keys(fields).some(key => !roleFields.has(key) && folded.has(key.trim().toLowerCase()))
        || Object.hasOwn(fields, 'jack_preview_of') || fields.Season !== undefined || fields.Show !== undefined
        || tvNoteKind(fields, path) || [fields.cssclasses, fields.cssclass].flat().some(value =>
            typeof value === 'string' && value.split(/[\s,]+/u).includes('folio-page'))) return null;
    const type = fields.Type ?? fields.type;
    if (typeof type !== 'string') return null;
    const value = type.trim().toLowerCase();
    const kind = value === 'video game' ? 'game' : value;
    if (kind !== 'movie' && kind !== 'game' && kind !== 'book') return null;
    return matchesRetainedWriteKind(fields, kind) ? kind : null;
}

export interface ReviewTarget {
    file: TFile;
    path: string;
    kind: ReviewKind;
    check(fields?: Fields, undo?: boolean, settling?: boolean): boolean;
}

/** Palette checks consult only the active file, its cached role and the confirmed folder. */
export function captureReviewCommand(plugin: LibraryPlugin, file: TFile): (() => Promise<unknown>) | null {
    try {
        const {app} = plugin, {vault, workspace, metadataCache} = app, {path, parent} = file;
        if (!plugin.runtimeReady || plugin.disposed || !parent || file.extension !== 'md'
            || path !== parent.path + '/' + file.name || !path.split('/').every(validComponent)
            || path.split('/').some(part => /^(?:resume_session\.md|(?:t3[ _-]+)?secrets(?:\.md)?|plex[ _-]+error[ _-]+logs?(?:\.md)?)$/iu.test(part))
            || pathKey(path).startsWith('projects/library system/media pages/') || isTrackingPath(path)
            || isResearchRunPath(path) || isReservedHubPath(path)) return null;
        const cached = () => kindOf(metadataCache.getFileCache(file)?.frontmatter ?? {}, path);
        const kind = cached();
        if (!kind) return null;
        const {selection, revision} = plugin.readMediaFolderRevision();
        const scope = resolveMediaFolder(vault, kind, selection);
        if (!('folder' in scope) || !Number.isSafeInteger(revision) || revision < 0) return null;
        const live = plugin.playlistActivity();
        const check = (fields?: Fields, undo = false, settling = false) => {
            const metadata = metadataCache.getFileCache(file)?.frontmatter;
            const current = plugin.readMediaFolderRevision();
            const folder = resolveMediaFolder(vault, kind, current.selection);
            if (!live() || !plugin.runtimeReady || plugin.app !== app || app.vault !== vault || app.workspace !== workspace
                || app.metadataCache !== metadataCache || (!undo && workspace.getActiveFile() !== file)
                || current.revision !== revision || !('folder' in folder) || folder.path !== scope.path || folder.folder !== scope.folder
                || file.path !== path || file.parent !== parent || path !== parent.path + '/' + file.name
                || vault.getFolderByPath(parent.path) !== parent || vault.getFileByPath(path) !== file
                || !(kind === 'book' ? isScopedBookPath(path, folder) : kind === 'movie' ? isScopedMovieChild(file, folder)
                    : isScopedGameCreationCandidate(file, folder)) || (metadata ? kindOf(metadata, path) !== kind : !settling)
                || fields && kindOf(fields, path) !== kind) {
                throw Error('The note or folder changed. Open the review again.');
            }
            return !!metadata;
        };
        check();
        const {mtime, ctime, size} = file.stat;
        return async () => {
            check();
            const {openReviewSheet} = await import('./review-sheet');
            check();
            if (file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) {
                throw Error('The note changed. Open the review again.');
            }
            return openReviewSheet(app, {file, path, kind, check});
        };
    } catch {return null;}
}
