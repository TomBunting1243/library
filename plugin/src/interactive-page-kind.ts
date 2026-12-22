import type {TFile} from 'obsidian';
import type LibraryPlugin from './main';
import {isScopedMovieNote} from './movie-note-eligibility';
import {resolveMediaFolder, type MediaFolderRevision} from './media-folders';
import {isWorkPlaylist, playlistFolderMedium} from './playlist-display';
import {tvLoggingKind} from './tv-log-scope';
import {isTrackingFrontmatter, isTrackingNote} from './tracking-write-retired';

/** Automatic display requires both current membership and a matching role.
 * The editor buffer or rendered section can be newer than the metadata cache. */
export function interactivePageKind(plugin: LibraryPlugin, file: TFile, source?: Record<string, unknown> | null): string {
    if (!plugin.runtimeReady || plugin.disposed || !plugin.api || source === null
        || plugin.app.vault.getFileByPath(file.path) !== file || isTrackingNote(plugin.app, file)) return '';
    const cached = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const read = () => plugin.readMediaFolderRevision();
    const {path} = file;
    // A confirmed old settings document without the field uses the historical
    // roots. A fresh installation or dismissal has an explicit empty selection.
    let snapshot: MediaFolderRevision;
    try {snapshot = read();} catch {return '';}
    const {selection} = snapshot;
    if (selection !== undefined && selection.version !== 1) return '';
    const role = (fm: Record<string, unknown>): string => {
        if (fm.jack_preview_of || isTrackingFrontmatter(fm)) return '';
        const types = Object.keys(fm).filter(key => key.toLowerCase() === 'type').map(key => fm[key]);
        const type = typeof types[0] === 'string' ? types[0].trim().toLowerCase() : '';
        if (types.some(value => typeof value !== 'string' || !type || value.trim().toLowerCase() !== type)) return '';
        if (isWorkPlaylist(fm, path)) return 'playlist';
        if (type === 'book') return 'book';
        if (type === 'game' || type === 'video game') return 'game';
        if ((!type || type === 'movie') && isScopedMovieNote(fm, path)) return 'movie';
        if (type && !['tv', 'tv-show', 'tv-season', 'tv-episode'].includes(type)) return '';
        if (!type && !fm.Series && !fm.Show && !fm.Code && fm.Episode === undefined && fm['Episode Number'] === undefined
            && ![fm.tags].flat().some(tag => typeof tag === 'string' && /^#?TV\/(?:Episode|Season|Series)$/iu.test(tag))) return '';
        return tvLoggingKind(fm, path) ?? '';
    };
    const kind = role(cached);
    if (!kind || (source && role(source) !== kind)) return '';
    const medium = kind === 'playlist' ? playlistFolderMedium(path, () => snapshot, cached)
        : kind === 'movie' || kind === 'game' || kind === 'book' ? kind : 'tv';
    if (!medium) return '';
    const root = resolveMediaFolder(plugin.app.vault, medium, selection);
    if (!('folder' in root) || !path.startsWith(root.path + '/')) return '';
    if (kind === 'playlist') {
        return file.parent?.parent === root.folder
            && file.parent.path === root.path + '/Playlists'
            && plugin.api.pages.kindOf(file) === kind ? kind : '';
    }
    if (kind === 'book') return plugin.admitsBook(file) ? kind : '';
    if (kind === 'movie' || kind === 'game') {
        return plugin.index.isReady && file.parent === root.folder && plugin.index.isScopedMember(kind, file) ? kind : '';
    }
    return plugin.scopedTvKind(file) === kind ? kind : '';
}
