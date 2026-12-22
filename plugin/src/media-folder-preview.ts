import {TFile, TFolder, type MetadataCache, type Vault} from 'obsidian';
import {MEDIA} from './dashboard-definitions';
import {isScopedBookNote, isScopedBookPath} from './book-folder-scope';
import {isScopedGameChild, isScopedGameNote} from './game-note-eligibility';
import {
    pathKey, privateMediaPath as privatePath, protectedMediaFolderPath, resolveMediaFolder, storedMediaFolders, validComponent,
    type MediaFolder, type MediaFolderSelection,
} from './media-folders';
import type {Medium} from './media-lens-schemas';
import {isScopedMovieChild, isScopedMovieNote} from './movie-note-eligibility';
import {resolveProperty} from './props';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {consistentTvNumbers, isScopedTvPath, tvImportSeriesIdentity} from './tv-import-scope';
import {tvIdentity} from './tv-schema';

type PreviewHost = {
    readonly vault: Pick<Vault, 'configDir' | 'getFolderByPath' | 'getFileByPath'>;
    readonly metadataCache: Pick<MetadataCache, 'getFileCache'>;
};
type Scope = Extract<MediaFolder, {folder: TFolder}>;
export type MediaFolderPreviewSample = {readonly title: string; readonly path: string};
export type MediaFolderPreviewRow =
    | {readonly kind: 'unavailable'; readonly problem: Extract<MediaFolder, {problem: string}>['problem']}
    | {
        readonly kind: 'ready' | 'partial';
        /** Eligible title notes, a lower bound while metadata is pending. TV counts series here. */
        readonly count: number;
        readonly episodes: number;
        readonly samples: readonly MediaFolderPreviewSample[];
        readonly skipped: number;
        readonly reasons: {readonly unrecognized: number; readonly season: number};
        readonly pending: number;
    };
export type MediaFolderPreview = Readonly<Record<Medium, MediaFolderPreviewRow>>;

const unavailable = Object.freeze({kind: 'unavailable', problem: 'unavailable'} as const);
type Entry = MediaFolderPreviewSample | 'episode' | 'season' | 'unrecognized' | 'pending';

function record(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

const text = (value: unknown) => value == null || typeof value === 'string';
const scalar = (value: unknown) => text(value) || typeof value === 'number' && Number.isFinite(value);
const textList = (value: unknown) => text(value) || Array.isArray(value) && value.every(text);
const tvFields = ['tags', 'Code', 'Season', 'Episode Number', 'Show', 'Series'];
const fields = {
    movie: [...tvFields, 'jack_preview_of', 'tmdb_id', 'imdb_id', 'TMDB ID', 'IMDB ID'],
    game: [...tvFields, 'jack_preview_of', 'Status', 'IGDB ID'], book: [], tv: tvFields,
};

/** Project only fields used by the scoped readers. Absent keys must stay absent for legacy ID fallbacks. */
function discoveryFields(raw: Record<string, unknown>, medium: Medium): Record<string, unknown> {
    const type = resolveProperty(raw, 'Type');
    const fm: Record<string, unknown> = type.spelling === undefined ? {} : {Type: type.value};
    for (const key of fields[medium]) {
        const {spelling, value} = resolveProperty(raw, key);
        if (spelling !== undefined) fm[key] = value;
    }
    // As in the index, game identity needs the original spellings to reject
    // competing declarations. An absent Type is distinct from an empty Type.
    if (medium === 'game') {
        for (const key of Object.keys(raw)) {
            if (key === 'status' || (key !== 'Type' && key.toLowerCase() === 'type')) fm[key] = raw[key];
        }
    }
    // The TV number consistency check deliberately inspects both original spellings.
    if (medium === 'tv' && Object.hasOwn(raw, 'Episode')) fm.Episode = raw.Episode;
    return fm;
}

/** Don't let object coercion or a truthy malformed field manufacture a title or an exact zero. */
function usable(fm: Record<string, unknown>, medium: Medium): boolean {
    if (!text(fm.Type)) return false;
    if (medium === 'book') return true;
    if (medium === 'game') return text(fm.Status);
    if (!textList(fm.tags) || !text(fm.Code) || !scalar(fm.Season) || !scalar(fm['Episode Number'])
        || !scalar(fm.Episode) || !textList(fm.Show) || typeof fm.Series !== 'boolean' && !textList(fm.Series)) return false;
    return medium !== 'movie' || [fm.tmdb_id, fm.imdb_id, fm['TMDB ID'], fm['IMDB ID']].every(scalar);
}

function tvRole(fm: Record<string, unknown>, path: string): 'series' | 'episode' | 'season' | 'unrecognized' | 'pending' {
    if (tvImportSeriesIdentity(fm, path)) return 'series';
    const {kind, seasonNumber, episodeNumber} = tvIdentity(fm, path);
    const type = typeof fm.Type === 'string' ? fm.Type.trim().toLowerCase() : '';
    if (type && type !== 'tv' && type !== kind) return 'unrecognized';
    if (fm.Season !== undefined && seasonNumber === null) return 'pending';
    if (kind === 'tv-episode') {
        if (episodeNumber !== null && seasonNumber !== null) {
            if (!consistentTvNumbers(fm, path, seasonNumber, episodeNumber)) return 'pending';
        } else {
            // A legacy note can identify an episode without specifying a season.
            for (const value of [fm['Episode Number'], fm.Episode]) {
                if (value !== undefined && (episodeNumber === null || tvIdentity({Episode: value}).episodeNumber !== episodeNumber)) return 'pending';
            }
        }
        return 'episode';
    }
    if (kind === 'tv-season') {
        if (seasonNumber !== null && !consistentTvNumbers(fm, path, seasonNumber)) return 'pending';
        return 'season';
    }
    return 'unrecognized';
}

function cachedEntry(app: PreviewHost, medium: Medium, scope: Scope, file: TFile, stockIndex: boolean): Entry | null {
    try {
        const cache = app.metadataCache.getFileCache(file);
        if (!record(cache)) return 'pending';
        const raw: unknown = Object.hasOwn(cache, 'frontmatter') ? cache.frontmatter : undefined;
        // Setup writes Markdown without properties. Still classify existing titles at these exact paths.
        if (stockIndex && raw === undefined) return null;
        if (!record(raw)) return 'pending';
        if (isTrackingFrontmatter(raw)) return 'unrecognized';
        const fm = discoveryFields(raw, medium);
        if (!usable(fm, medium)) return 'pending';
        const {path} = file;
        if (medium === 'movie' && !isScopedMovieNote(fm, path)) return 'unrecognized';
        if (medium === 'book' && !isScopedBookNote(fm)) return 'unrecognized';
        if (medium === 'game' && !isScopedGameNote(fm, scope.path)) return 'unrecognized';
        if (medium === 'tv') {
            const role = tvRole(fm, path);
            if (role !== 'series') return role;
        }
        const value = resolveProperty(raw, 'Title').value;
        if (!scalar(value)) return 'pending';
        const name = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
        const label = !name || /\[\[|[\p{Cc}\\]|(?:^|\/)\./u.test(name) || privatePath(name)
            || name.includes('/') && protectedMediaFolderPath(name, app.vault.configDir) ? file.basename : name;
        const title = medium === 'book' ? label : label.replace(/\s*\(\d{4}\)\s*$/u, '');
        return {title: title || file.basename, path};
    } catch {
        // Cache misses and unreadable metadata never justify a body read or an error containing a path.
        return 'pending';
    }
}

function collect(app: PreviewHost, medium: Medium, root: Scope): MediaFolderPreviewRow {
    const {vault} = app;
    const folders = [root];
    const samples: MediaFolderPreviewSample[] = [];
    const reasons = {unrecognized: 0, season: 0};
    let count = 0, episodes = 0, pending = 0;
    while (folders.length) {
        const {folder, path: parent} = folders.pop()!;
        if (!(folder instanceof TFolder) || folder.path !== parent || vault.getFolderByPath(parent) !== folder) return unavailable;
        const names = new Set<string>();
        for (const child of folder.children) {
            if (child instanceof TFolder && (medium === 'movie' || medium === 'game')) continue;
            if (child instanceof TFile && child.extension !== 'md') continue;
            const {path, name} = child;
            if (path !== parent + '/' + name || !validComponent(name) || privatePath(path)
                || protectedMediaFolderPath(path, vault.configDir)) continue;
            if (medium === 'tv' && !isScopedTvPath(root.path, path, vault.configDir)) continue;
            const key = pathKey(name);
            if (child.parent !== folder || names.has(key)) return unavailable;
            names.add(key);
            if (child instanceof TFolder) {
                folders.push({folder: child, path});
                continue;
            }
            if (!(child instanceof TFile)) return unavailable;
            if (medium === 'book' && !isScopedBookPath(path, root)) continue;
            if (vault.getFileByPath(path) !== child) return unavailable;
            if (medium === 'movie' && !isScopedMovieChild(child, root) || medium === 'game' && !isScopedGameChild(child, root)) {
                reasons.unrecognized++;
                continue;
            }
            const stockIndex = root.path === MEDIA[medium].folder && path === MEDIA[medium].hubNote;
            const entry = cachedEntry(app, medium, root, child, stockIndex);
            if (child.path !== path || child.parent !== folder || vault.getFileByPath(path) !== child) return unavailable;
            if (entry === null || (stockIndex && entry === 'unrecognized')) continue;
            if (entry === 'pending') pending++;
            else if (entry === 'episode') episodes++;
            else if (typeof entry === 'string') reasons[entry]++;
            else {
                count++;
                samples.push(entry);
                samples.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
                if (samples.length > 3) samples.pop();
            }
        }
        if (folder.path !== parent || vault.getFolderByPath(parent) !== folder) return unavailable;
    }
    if (root.folder.path !== root.path || vault.getFolderByPath(root.path) !== root.folder) return unavailable;
    return {kind: pending ? 'partial' : 'ready', count, episodes, samples, skipped: reasons.unrecognized + reasons.season, reasons, pending};
}

/** Synchronous preview of an explicit draft. No implicit defaults, migration, writes or note opens. */
export function previewMediaFolders(app: PreviewHost, draft: MediaFolderSelection): MediaFolderPreview {
    const selection = storedMediaFolders(draft);
    function preview(medium: Medium): MediaFolderPreviewRow {
        try {
            const path = selection.paths[medium];
            if (selection.version === 1 && path && privatePath(path)) return {kind: 'unavailable', problem: 'protected'};
            const scope = resolveMediaFolder(app.vault, medium, selection);
            if ('problem' in scope) return {kind: 'unavailable', problem: scope.problem};
            return collect(app, medium, scope);
        } catch {
            // A broken folder lookup affects just this row. Never expose the host's error text.
            return unavailable;
        }
    }
    return {movie: preview('movie'), tv: preview('tv'), book: preview('book'), game: preview('game')};
}
