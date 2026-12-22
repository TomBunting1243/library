import type {TFolder, Vault} from 'obsidian';
import type {Medium} from './media-lens-schemas';
import {isTrackingPath} from './tracking-fence';

export const LEGACY_MEDIA_FOLDERS: Readonly<Record<Medium, string>> = {
    movie: 'Library/Movies',
    tv: 'Library/TV',
    book: 'Library/Books',
    game: 'Library/Video Games',
};
const media = Object.keys(LEGACY_MEDIA_FOLDERS) as Medium[];

export interface MediaFolderSelection {
    readonly version: number | null;
    readonly paths: Readonly<Partial<Record<Medium, string>>>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/** Keep a broken explicit selection available for repair through unrelated settings saves. */
export function storedMediaFolders(value: unknown): MediaFolderSelection {
    const input = isRecord(value) ? value : {};
    const paths: Partial<Record<Medium, string>> = {};
    const saved = Object.hasOwn(input, 'paths') && isRecord(input.paths) ? input.paths : {};
    for (const medium of media) {
        const path = Object.hasOwn(saved, medium) ? saved[medium] : undefined;
        if (typeof path === 'string') paths[medium] = path;
    }
    const version = Object.hasOwn(input, 'version') ? input.version : undefined;
    return {version: typeof version === 'number' && Number.isSafeInteger(version) ? version : null, paths};
}

export const pathKey = (path: string) => path.normalize('NFC').toLowerCase();
const within = (path: string, root: string) => path === root || path.startsWith(`${root}/`);
const overlap = (left: string, right: string) => within(left, right) || within(right, left);
const encoder = new TextEncoder();

export function validComponent(part: string): boolean {
    return Boolean(part && part === part.trim() && !part.startsWith('.') && !part.endsWith('.')
        && !/[<>:/"\\|?*\p{Cc}]/u.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part)
        && encoder.encode(part).length <= 255);
}

// Apply the private run exclusions from Book discovery to every medium, even before folder lookup.
export function privateMediaPath(path: string): boolean {
    return /(?:^|\/)resume_session\.md(?:\/|$)/iu.test(path)
        || /^(?:resources\/ai research\/requests|projects\/library system\/research 2\.0\/(?:requests|status))(?:\/|$)/iu.test(path);
}

export function protectedMediaFolderPath(path: string, configDir: string): boolean {
    const key = pathKey(path);
    return key === 'library' || privateMediaPath(key) || isTrackingPath(key) || Boolean(configDir && overlap(key, pathKey(configDir)));
}

export function overlappingMediaFolder(
    paths: MediaFolderSelection['paths'],
    medium: Medium,
    path: string,
): Medium | undefined {
    const key = pathKey(path);
    return media.find(other => {
        const otherPath = paths[other];
        return other !== medium && otherPath !== undefined && overlap(key, pathKey(otherPath));
    });
}

type FolderProblem = 'unsupported' | 'unassigned' | 'invalid' | 'protected' | 'overlap' | 'unavailable';
export type MediaFolder = {readonly path: string; readonly folder: TFolder}
    | {readonly path: string | undefined; readonly problem: FolderProblem};

/** Read a logical vault path. The Vault API does not expose physical symlink targets. */
export function resolveMediaFolder(
    vault: Pick<Vault, 'configDir' | 'getFolderByPath'>,
    medium: Medium,
    selection?: MediaFolderSelection,
): MediaFolder {
    const paths = selection?.paths ?? LEGACY_MEDIA_FOLDERS;
    const path = paths[medium];
    if (selection && selection.version !== 1) return {path, problem: 'unsupported'};
    if (path === undefined) return {path, problem: 'unassigned'};
    if (protectedMediaFolderPath(path, vault.configDir)) return {path, problem: 'protected'};
    if (!path.split('/').every(validComponent)) return {path, problem: 'invalid'};
    if (overlappingMediaFolder(paths, medium, path)) return {path, problem: 'overlap'};
    const folder = vault.getFolderByPath(path);
    return folder?.path === path ? {path, folder} : {path, problem: 'unavailable'};
}

export function resolveMediaFolders(
    vault: Pick<Vault, 'configDir' | 'getFolderByPath'>,
    selection?: MediaFolderSelection,
): Readonly<Record<Medium, MediaFolder>> {
    return {
        movie: resolveMediaFolder(vault, 'movie', selection),
        tv: resolveMediaFolder(vault, 'tv', selection),
        book: resolveMediaFolder(vault, 'book', selection),
        game: resolveMediaFolder(vault, 'game', selection),
    };
}

type ResolvedMediaFolder = Extract<MediaFolder, {folder: TFolder}>;
declare const movieScopeBrand: unique symbol;
export type MovieCreationScope = ResolvedMediaFolder & {readonly [movieScopeBrand]: true};
export interface MediaFolderRevision {
    readonly selection: MediaFolderSelection | undefined;
    readonly revision: number;
}

declare const gameScopeBrand: unique symbol;
export type GameCreationScope = ResolvedMediaFolder & {readonly medium: 'game'; readonly [gameScopeBrand]: true};

type CreationFolderMedium = 'movie' | 'game';
const scopeNames = {movie: 'Movie', game: 'Game'} as const;
const creationScopes = new WeakMap<ResolvedMediaFolder, {
    medium: CreationFolderMedium;
    vault: Vault;
    revision: number;
    readSelection: () => MediaFolderRevision;
}>();

function captureCreationScope(vault: Vault, medium: CreationFolderMedium, readSelection: () => MediaFolderRevision) {
    const {selection, revision} = readSelection();
    const resolved = resolveMediaFolder(vault, medium, selection);
    if (!('folder' in resolved)) throw new Error(`Library: selected ${scopeNames[medium]} folder is unavailable`);
    const scope = Object.freeze(medium === 'game' ? {...resolved, medium} : resolved);
    creationScopes.set(scope, {medium, vault, revision, readSelection});
    return scope;
}

/** The host supplies its live settings and a confirmed revision, including when no selection is stored. */
export function captureMovieCreationScope(vault: Vault, readSelection: () => MediaFolderRevision): MovieCreationScope {
    return captureCreationScope(vault, 'movie', readSelection) as MovieCreationScope;
}

export function captureGameCreationScope(vault: Vault, readSelection: () => MediaFolderRevision): GameCreationScope {
    return captureCreationScope(vault, 'game', readSelection) as GameCreationScope;
}

function assertCreationScope(vault: Vault, scope: ResolvedMediaFolder, medium: CreationFolderMedium) {
    const source = creationScopes.get(scope);
    if (source?.vault !== vault || source.medium !== medium) {
        throw new Error(`Library: trusted ${scopeNames[medium]} creation scope required`);
    }
    return source;
}

function checkOriginalCreationRoot(vault: Vault, scope: ResolvedMediaFolder, medium: CreationFolderMedium) {
    const source = assertCreationScope(vault, scope, medium);
    if (protectedMediaFolderPath(scope.path, vault.configDir) || scope.folder.path !== scope.path
        || vault.getFolderByPath(scope.path) !== scope.folder) {
        throw new Error(`Library: selected ${scopeNames[medium]} folder moved or was replaced`);
    }
    return source;
}

function checkCurrentCreationScope(vault: Vault, scope: ResolvedMediaFolder, medium: CreationFolderMedium): void {
    const source = checkOriginalCreationRoot(vault, scope, medium);
    const {selection, revision} = source.readSelection();
    const changed = () => new Error(`Library: selected ${scopeNames[medium]} folder settings changed`);
    if (revision !== source.revision) throw changed();
    const resolved = resolveMediaFolder(vault, medium, selection);
    if (!('folder' in resolved) || resolved.path !== scope.path || resolved.folder !== scope.folder) throw changed();
}

export function assertMovieCreationScope(vault: Vault, scope: MovieCreationScope): void {
    assertCreationScope(vault, scope, 'movie');
}

export function assertGameCreationScope(vault: Vault, scope: GameCreationScope): void {
    assertCreationScope(vault, scope, 'game');
}

/** Recovery can use the original folder even if the setting now points elsewhere. */
export function checkOriginalMovieRoot(vault: Vault, scope: MovieCreationScope): void {
    checkOriginalCreationRoot(vault, scope, 'movie');
}

export function checkOriginalGameRoot(vault: Vault, scope: GameCreationScope): void {
    checkOriginalCreationRoot(vault, scope, 'game');
}

export function checkCurrentMovieScope(vault: Vault, scope: MovieCreationScope): void {
    checkCurrentCreationScope(vault, scope, 'movie');
}

export function checkCurrentGameScope(vault: Vault, scope: GameCreationScope): void {
    checkCurrentCreationScope(vault, scope, 'game');
}
