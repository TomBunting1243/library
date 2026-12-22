import type {App, TFile} from 'obsidian';
import {LEGACY_MEDIA_FOLDERS, pathKey, resolveMediaFolder, type MediaFolderRevision} from './media-folders';
import {canLinkMoviePlaylistFile, isWorkPlaylist, playlistFolderMedium} from './playlist-display';
import {playlistSourceIssue} from './playlist-source';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {isScopedTvPath} from './tv-import-scope';
import {captureBookFolderScope, checkCurrentBookFolder, isScopedBookNote, isScopedBookPath} from './book-folder-scope';
import {scopedMovieProviderIds} from './movie-note-eligibility';
import {hasGameIdentity} from './game-note-eligibility';
import {tvNoteKind, type TvNoteKind} from './tv-schema';

type Fields = Record<string, unknown>;
type Role = 'movie' | 'game' | TvNoteKind;
export type MediaEditGuard = (fresh?: Fields, source?: string) => boolean;
const denied = () => false;
const unrelated = () => true;
const mediumOf = (role: Role) => role === 'movie' || role === 'game' ? role : 'tv';
const spelling = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';

/** Moving a custom collection under Library must never add legacy capabilities.
 * Books already have their own admission and writer. Scoped TV logging and
 * personal edits have explicit grants independent of these default actions. */
export function requiresScopedTitle(path: string, read?: () => MediaFolderRevision): boolean {
    if (!read) return false;
    try {
        const selection = read().selection;
        if (!selection) return false;
        const key = pathKey(path);
        return (['movie', 'tv', 'game'] as const).some(medium => {
            const root = selection.paths[medium];
            return !!root && root !== LEGACY_MEDIA_FOLDERS[medium] && key.startsWith(pathKey(root) + '/');
        });
    } catch { return true; } // An unconfirmed setting cannot grant a generic action.
}

const declaresPlaylist = (fm: Fields) => [fm.Type, fm.type].some(value =>
    ['playlist', 'folio playlist'].includes(spelling(value)));

/** Only a direct playlist of the current collection can offer personal actions.
 * Keep the original root and directory handles across menus, sheets and confirmation. */
export function capturePlaylistEdit(app: App, file: TFile, read?: () => MediaFolderRevision): MediaEditGuard {
    const {vault} = app, {path, parent} = file;
    if (!read || !parent || file.extension !== 'md' || isTrackingPath(path) || isResearchRunPath(path)
        || !canLinkMoviePlaylistFile(file)) return denied;
    const cached = (): Fields => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    try {
        const start = read(), initial = cached(), medium = playlistFolderMedium(path, () => start, initial);
        if (!medium) return denied;
        const root = resolveMediaFolder(vault, medium, start.selection);
        if (!('folder' in root)) return denied;
        const directory = root.path + '/Playlists';
        const identity = ['Media Type', 'Playlist Source Folder', 'Playlist Kind'].map(key => ({key, value: initial[key]}));
        const matches = (fm: Fields, text?: string) => !Object.hasOwn(fm, 'jack_preview_of') && isWorkPlaylist(fm, path)
            && identity.every(({key, value}) => fm[key] === value)
            && !playlistSourceIssue({medium, root: root.path, path, fm, text, app, file});
        const valid: MediaEditGuard = (fresh, source) => {
            try {
                const now = read(), current = resolveMediaFolder(vault, medium, now.selection);
                return now.revision === start.revision && 'folder' in current && current.folder === root.folder
                    && current.path === root.path && file.path === path && path === directory + '/' + file.name
                    && file.parent === parent && parent.path === directory && parent.parent === root.folder
                    && vault.getFolderByPath(directory) === parent && vault.getFileByPath(path) === file
                    && matches(cached()) && (!fresh || matches(fresh, source));
            } catch {return false;}
        };
        return valid() ? valid : denied;
    } catch {return denied;}
}

export function captureMediaWrite(app: App, file: TFile, read?: () => MediaFolderRevision, savedOrder?: () => boolean): MediaEditGuard {
    const cached = (): Fields => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    if (declaresPlaylist(cached())) return capturePlaylistEdit(app, file, read);
    const edit = captureMediaEdit(app, file, read, savedOrder && {kind: 'order', owns: savedOrder});
    return fresh => !declaresPlaylist(cached()) && (!fresh || !declaresPlaylist(fresh)) && edit(fresh);
}

/** A folder called Media Pages can still be an ordinary collection. */
export function capturePreviewEdit(app: App, file: TFile, read: () => MediaFolderRevision): MediaEditGuard {
    const {path, parent} = file;
    if (!path.startsWith('Projects/Library System/Media Pages/')) return denied;
    const key = pathKey(path);
    const isolated = ({selection}: MediaFolderRevision) => !selection || selection.version === 1
        && !Object.values(selection.paths).some(root => root && key.startsWith(pathKey(root) + '/'));
    const fields = (): Fields => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    try {
        const start = read(), initial = fields(), source = initial.jack_preview_of;
        if (typeof source !== 'string' || !source.trim() || !isolated(start)) return denied;
        const role = roleOf(path, initial);
        const same = (fm: Fields) => fm.jack_preview_of === source && role !== false
            && !isTrackingFrontmatter(fm) && roleOf(path, fm) === role;
        return fresh => {
            try {
                const current = read();
                return current.revision === start.revision && isolated(current)
                    && file.path === path && file.parent === parent && app.vault.getFileByPath(path) === file
                    && same(fields()) && (!fresh || same(fresh));
            } catch { return false; }
        };
    } catch { return denied; }
}

/** Classify only the retained title roles. Books and genuine previews have their own guards. */
export function roleOf(path: string, fields: Fields): Role | null | false {
    if ([fields.Type, fields.type].some(value => value != null && typeof value !== 'string')) return false;
    const type = spelling(fields.Type), alias = spelling(fields.type);
    if (type && alias && type !== alias) return false;
    const declared = type || alias;
    if (declared === 'book' || declared === 'playlist' || declared === 'folio playlist') return null;
    if (isTrackingFrontmatter(fields)) return null;
    const tv = tvNoteKind(fields, path);
    if (declared === 'movie' || declared === 'game' || declared === 'video game') {
        if (tv) return false;
        return declared === 'movie' ? 'movie' : hasGameIdentity(fields, '') ? 'game' : false;
    }
    if (declared === 'tv') return tv ?? 'tv-show';
    if (declared === 'tv-show' || declared === 'tv-season' || declared === 'tv-episode') {
        return tv && tv !== declared ? false : declared;
    }
    if (declared) return tv ? false : null;
    if (tv) return tv;
    if (path.startsWith(LEGACY_MEDIA_FOLDERS.movie + '/') && scopedMovieProviderIds(fields).length) return 'movie';
    if (path.slice(0, path.lastIndexOf('/')) === LEGACY_MEDIA_FOLDERS.game && Object.hasOwn(fields, 'IGDB ID')) {
        return hasGameIdentity(fields, LEGACY_MEDIA_FOLDERS.game) ? 'game' : false;
    }
    return null;
}

/**
 * Additional forward-only guard. Never grants a writer permission or replaces its
 * own role checks. Capture while the user sees a target, then check again inside
 * the mutation using the current frontmatter. Undo keeps the original receipt.
 */
export function captureMediaEdit(app: App, file: TFile, read?: () => MediaFolderRevision, saved?: {kind: 'order' | 'favourite'; owns: () => boolean}): MediaEditGuard {
    if (!read) return unrelated;
    const {path, parent} = file;
    const fields = () => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    try {
        const initial = fields();
        if (path.startsWith('Projects/Library System/Media Pages/') && initial.jack_preview_of) return capturePreviewEdit(app, file, read);
        const role = roleOf(path, initial);
        if (role === false) return denied;
        if (!role) return fresh => !fresh || roleOf(path, fresh) === null;
        if (isTrackingPath(path) || isResearchRunPath(path) || initial.jack_preview_of
            || path.toLowerCase().endsWith('/resume_session.md')) return denied;
        const medium = mediumOf(role), original = read();
        const folder = resolveMediaFolder(app.vault, medium, original.selection);
        if (!('folder' in folder) || !path.endsWith('.md')) return denied;
        if (medium === 'tv' ? !isScopedTvPath(folder.path, path, app.vault.configDir)
            : path.slice(0, path.lastIndexOf('/')) !== folder.path || parent !== folder.folder) return denied;
        const matches = (fm: Fields) => !Object.hasOwn(fm, 'jack_preview_of') && roleOf(path, fm) === role;
        return fresh => {
            try {
                const now = read();
                const cache = app.metadataCache.getFileCache(file);
                // Only an acknowledged, still-owned title write can bridge a missing cache.
                // Favourite grants remain Movie-only. TV child roles never receive an order grant.
                const justSaved = !fresh && cache === null && saved && (role === 'movie'
                    || saved.kind === 'order' && (role === 'game' || role === 'tv-show')) && saved.owns();
                if (now.revision !== original.revision || file.path !== path || file.parent !== parent
                    || app.vault.getFileByPath(path) !== file || (!justSaved && !matches(cache?.frontmatter ?? {}))
                    || (fresh && !matches(fresh))) return false;
                const current = resolveMediaFolder(app.vault, medium, now.selection);
                return 'folder' in current && current.path === folder.path && current.folder === folder.folder;
            } catch { return false; }
        };
    } catch { return denied; }
}

/** Group status and ordering need a title, even when the generic guard has no role to protect. */
export function captureQueueTitle(app: App, file: TFile, read: () => MediaFolderRevision, savedMovie?: () => boolean): MediaEditGuard {
    const {path, parent} = file;
    const fields = (): Fields => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const initial = fields(), role = roleOf(path, initial);
    if (role === false || isTrackingFrontmatter(initial) || Object.hasOwn(initial, 'jack_preview_of')) return denied;
    if (role) return captureMediaEdit(app, file, read, savedMovie && {kind: 'favourite', owns: savedMovie});
    if (!isScopedBookNote(initial)) return denied;
    try {
        const root = captureBookFolderScope(app.vault, read);
        if (!isScopedBookPath(path, root)) return denied;
        const matches = (fm: Fields) => isScopedBookNote(fm) && roleOf(path, fm) === null && !Object.hasOwn(fm, 'jack_preview_of');
        return fresh => {
            try {
                checkCurrentBookFolder(app.vault, root);
                return file.parent === parent && file.path === path
                    && app.vault.getFileByPath(path) === file && matches(fields()) && (!fresh || matches(fresh));
            } catch { return false; }
        };
    } catch { return denied; }
}
