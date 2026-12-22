import {isScopedMovieChild, isScopedMovieNote} from './movie-note-eligibility';
import {pathKey, resolveMediaFolder, resolveMediaFolders, validComponent, type MediaFolderRevision} from './media-folders';
import type {App, TFile} from 'obsidian';
import {captureBookBatchScope, type BookBatchScope} from './book-batch-scope';
import {isScopedGameChild} from './game-note-eligibility';
import {isScopedTvPath} from './tv-import-scope';
import {isTrackingPath, isResearchRunPath} from './tracking-fence';
import {tvNoteKind} from './tv-schema';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {storedRank} from './year-model';
import type {Medium} from './media-lens-schemas';

type Fields = Record<string, unknown>;
export type OrderField = 'Queue Position' | 'Year Rank';

const selectionFields = ['Type', 'type', 'Status', 'status', 'Rating', 'rating', 'Favorite', 'favorite',
    'Playlists', 'Queue Position', 'Backlog Position', 'Date Completed'];
/** Compare the properties the user selected against the raw source before planning a batch. */
export function selectionSnapshot(fm: Fields): string {
    return JSON.stringify(selectionFields.map(key => [Object.prototype.hasOwnProperty.call(fm, key), fm[key]]));
}

/** Never treat a hand-written value that cannot be ordered as an empty cell. */
export function orderValue(field: OrderField, value: unknown): number | null | undefined {
    if (value == null || value === '') return null;
    if (field === 'Year Rank') return storedRank(value) ?? undefined;
    if (typeof value !== 'number' && !(typeof value === 'string' && /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/iu.test(value.trim()))) return undefined;
    return Number.isFinite(Number(value)) ? Number(value) : undefined;
}

/** Positive title identity and real stored fields only. The caller still verifies the selected folder. */
export function orderMedium(path: string, fm: Fields, field: OrderField): Medium | undefined {
    const status = fm.Status ?? fm.status;
    if (typeof status !== 'string' || orderValue(field, fm[field]) === undefined
        || Object.keys(fm).some(key => key !== field && key.trim().toLowerCase() === field.toLowerCase())) return;
    if (field === 'Queue Position' ? status.trim() !== 'Queue' : !/^(Completed|Read)$/iu.test(status.trim())) return;
    const medium = baseTitleMedium(path, fm);
    return medium !== 'book' && status.trim().toLowerCase() === 'read' ? undefined : medium;
}

export function baseTitleMedium(path: string, fm: Fields): Medium | undefined {
    const type = fm.Type ?? fm.type ?? '', status = fm.Status ?? fm.status;
    if (typeof type !== 'string' || typeof status !== 'string' || isTrackingFrontmatter(fm)
        || fm.Type !== undefined && fm.type !== undefined && fm.Type !== fm.type
        || fm.Status !== undefined && fm.status !== undefined && fm.Status !== fm.status
        || !status.trim()) return;
    const kind = type.trim().toLowerCase(), tv = tvNoteKind(fm, path);
    if (tv === 'tv-episode' || tv === 'tv-season' || fm.Season !== undefined) return;
    if (pathKey(path).startsWith('projects/library system/media pages/')
        || isTrackingPath(path) || isResearchRunPath(path) || fm.Show !== undefined || fm.Episode !== undefined
        || fm['Episode Number'] !== undefined || Object.keys(fm).some(key => {
            const lower = key.trim().toLowerCase();
            return lower === 'jack_preview_of'
                || ['type', 'status', 'season', 'show', 'episode', 'episode number', 'series'].includes(lower)
                    && !['Type','type','Status','status','Season','Show','Episode','Episode Number','Series'].includes(key);
        })) return;
    if (kind === 'book' && !tv) return 'book';
    if (kind === 'movie' && !tv && isScopedMovieNote(fm, path)) return 'movie';
    if (!tv && (kind === 'game' || kind === 'video game')) return 'game';
    if ((kind === 'tv' || kind === 'tv-show') && (fm.Series === undefined || fm.Series === true || fm.Series === 'true')) return 'tv';
    return;
}

export interface OrderPin {
    medium: Medium;
    original(): boolean;
    current(): boolean;
}
export interface OrderScope extends BookBatchScope {
    pinOrder?(file: TFile, field: OrderField): OrderPin;
}

/** Pin settings at gesture start. Undo owns the original file and folder, never their replacements. */
export function captureOrderScope(app: App, read: (() => MediaFolderRevision) | undefined, active: () => boolean,
    member: (medium: Medium, file: TFile) => boolean): OrderScope | undefined {
    if (!read) return;
    const {vault} = app, {selection, revision} = read(), books = captureBookBatchScope(vault, read, active);
    // A missing setting means the four default roots. An explicit selection may leave a medium unassigned.
    const roots = resolveMediaFolders(vault, selection);
    return {
        ...books, active: () => active() && read().revision === revision,
        pinOrder(file, field) {
            const {path, parent} = file;
            const medium = orderMedium(path, app.metadataCache.getFileCache(file)?.frontmatter ?? {}, field);
            const changed = () => Error('The selection changed. Review the notes and try again.');
            if (!medium || !parent || !path.split('/').every(validComponent) || !path.endsWith('.md')
                || revision < 0 || !Number.isSafeInteger(revision)) throw changed();
            const selected = roots[medium];
            if (!('folder' in selected)) throw changed();
            const {path: root, folder} = selected;
            const original = () => app.vault === vault && file.path === path && file.parent === parent
                && parent.path + '/' + file.name === path && vault.getFileByPath(path) === file
                && folder.path === root && vault.getFolderByPath(root) === folder;
            const current = () => {
                const now = read();
                if (!active() || now.revision !== revision || (now.selection === undefined) !== (selection === undefined) || !original()) return false;
                const live = resolveMediaFolder(vault, medium, now.selection);
                return 'folder' in live && live.path === root && live.folder === folder && member(medium, file)
                    && (medium === 'movie' ? isScopedMovieChild(file, live) : medium === 'game' ? isScopedGameChild(file, live)
                        : medium === 'tv' ? isScopedTvPath(root, path, vault.configDir) : path.startsWith(root + '/'));
            };
            if (!current()) throw changed();
            return {medium, original, current};
        }
    };
}
