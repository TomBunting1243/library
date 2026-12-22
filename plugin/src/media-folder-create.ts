import {TFolder, type Vault} from 'obsidian';
import type {Medium} from './media-lens-schemas';
import {LEGACY_MEDIA_FOLDERS, overlappingMediaFolder, pathKey, protectedMediaFolderPath, validComponent, type MediaFolderSelection} from './media-folders';

type CreateVault = Pick<Vault, 'configDir' | 'getRoot' | 'getFolderByPath' | 'getAllLoadedFiles' | 'createFolder'>;

interface CreateMediaFolderRequest {
    /** Capture the path when offering the folder, since a TFolder's path can change in place. */
    readonly parent: {readonly folder: TFolder; readonly path: string};
    readonly name: string;
    readonly medium: Medium;
    readonly paths: MediaFolderSelection['paths'];
}

type CreateMediaFolderResult = {readonly folder: TFolder}
    | {readonly problem: 'overlap'; readonly medium: Medium}
    | {readonly problem: 'invalid' | 'protected' | 'parent-unavailable' | 'folder-exists' | 'file-exists' | 'pending' | 'unconfirmed'};

const pendingPaths = new WeakMap<CreateVault, Set<string>>();

/**
 * Call on explicit form submission. The caller owns the settings draft. Folder creation
 * has its own lifetime and has no rollback on draft discard or settings conflict.
 *
 * Vault lookups validate the loaded logical paths only. The API has no physical
 * containment or symlink check and cannot make preflight and creation atomic against
 * adapter or Sync changes. A rejection or unexpected result can follow a disk write.
 * Report it as unconfirmed and leave any resulting folder available for rediscovery.
 */
export async function createMediaFolder(
    vault: CreateVault,
    {parent, name, medium, paths}: CreateMediaFolderRequest,
): Promise<CreateMediaFolderResult> {
    const atRoot = parent.path === '/';
    const path = atRoot ? name : `${parent.path}/${name}`;
    if (protectedMediaFolderPath(path, vault.configDir)) {
        return {problem: 'protected'};
    }
    if (!validComponent(name)) return {problem: 'invalid'};
    const parentParts = atRoot ? [] : parent.path.split('/');
    if (!parentParts.every(validComponent)) return {problem: 'parent-unavailable'};

    const key = pathKey(path);
    const pending = pendingPaths.get(vault) ?? new Set<string>();
    if (pending.has(key)) return {problem: 'pending'};

    const ancestors = new Map<string, string>();
    let ancestorPath = '';
    for (const part of parentParts) {
        ancestorPath = ancestorPath ? `${ancestorPath}/${part}` : part;
        ancestors.set(pathKey(ancestorPath), ancestorPath);
    }
    for (const entry of vault.getAllLoadedFiles()) {
        const entryKey = pathKey(entry.path);
        if (entryKey === key) return {problem: entry instanceof TFolder ? 'folder-exists' : 'file-exists'};
        const ancestor = ancestors.get(entryKey);
        if (ancestor !== undefined && entry.path !== ancestor) return {problem: 'parent-unavailable'};
    }

    const other = overlappingMediaFolder(paths, medium, path);
    if (other !== undefined) return {problem: 'overlap', medium: other};

    // Keep this check synchronous with the create call. A same-path replacement
    // must not silently become the parent the user selected.
    const currentParent = atRoot ? vault.getRoot() : vault.getFolderByPath(parent.path);
    if (currentParent !== parent.folder || currentParent.path !== parent.path) {
        return {problem: 'parent-unavailable'};
    }

    pendingPaths.set(vault, pending);
    pending.add(key);
    try {
        const folder = await vault.createFolder(path);
        if (folder.path === path && folder.parent === parent.folder && parent.folder.path === parent.path
            && vault.getFolderByPath(path) === folder) {
            return {folder};
        }
        return {problem: 'unconfirmed'};
    } catch {
        return {problem: 'unconfirmed'};
    } finally {
        pending.delete(key);
    }
}

export interface StandardMediaFolderPlan {
    readonly path: string;
    readonly missing: readonly string[];
    readonly folder: TFolder | null;
}

type StandardContext = {
    vault: CreateVault;
    medium: Medium;
    paths: MediaFolderSelection['paths'];
    root: TFolder;
    parent: TFolder | null;
};

const standardPlans = new WeakMap<StandardMediaFolderPlan, StandardContext>();
const library = 'Library';

// Only the exact default child may be selected. Library itself remains protected
// as a collection. Never adopt a file, differently cased parent or stale handle.
export function standardState(vault: CreateVault, path: string) {
    const root = vault.getRoot(), parent = vault.getFolderByPath(library), folder = vault.getFolderByPath(path);
    if (root.path !== '/' || protectedMediaFolderPath(path, vault.configDir)
        || (!parent && pathKey(vault.configDir).startsWith('library/'))
        || (parent && (parent.path !== library || parent.parent !== root))
        || (folder && (!parent || folder.path !== path || folder.parent !== parent))) return null;
    const parentKey = pathKey(library), childKey = pathKey(path);
    let sawParent = false, sawChild = false;
    for (const entry of vault.getAllLoadedFiles()) {
        const key = pathKey(entry.path);
        if (key === parentKey) {
            if (entry !== parent || !(entry instanceof TFolder)) return null;
            sawParent = true;
        } else if (key === childKey) {
            if (entry !== folder || !(entry instanceof TFolder)) return null;
            sawChild = true;
        } else if ((!parent && key.startsWith(parentKey + '/')) || (!folder && key.startsWith(childKey + '/'))) return null;
    }
    return sawParent === !!parent && sawChild === !!folder ? {root, parent, folder} : null;
}

export function planStandardMediaFolder(vault: CreateVault, medium: Medium, paths: MediaFolderSelection['paths']):
    StandardMediaFolderPlan | {problem: 'overlap' | 'unavailable' | 'pending'} {
    try {
        if (!Object.hasOwn(LEGACY_MEDIA_FOLDERS, medium)) return {problem: 'unavailable'};
        const path = LEGACY_MEDIA_FOLDERS[medium];
        if (overlappingMediaFolder(paths, medium, path)) return {problem: 'overlap'};
        const pending = pendingPaths.get(vault);
        if (pending?.has(pathKey(library)) || pending?.has(pathKey(path))) return {problem: 'pending'};
        const state = standardState(vault, path);
        if (!state) return {problem: 'unavailable'};
        const {root, parent, folder} = state;
        const missing = Object.freeze(folder ? [] : parent ? [path] : [library, path]);
        const plan = Object.freeze({path, missing, folder});
        standardPlans.set(plan, {vault, medium, paths, root, parent});
        return plan;
    } catch { return {problem: 'unavailable'}; }
}

export async function createStandardMediaFolder(vault: CreateVault, plan: StandardMediaFolderPlan, current: () => boolean,
    afterParent?: (parent: TFolder) => Promise<boolean>):
    Promise<{folder: TFolder} | {problem: 'changed' | 'pending' | 'unconfirmed' | 'parent-created'}> {
    const context = standardPlans.get(plan);
    if (!context || context.vault !== vault) return {problem: 'changed'};
    const {medium, paths, root} = context;
    const path = LEGACY_MEDIA_FOLDERS[medium];
    const pending = pendingPaths.get(vault) ?? new Set<string>();
    if (pending.has(pathKey(library)) || pending.has(pathKey(path))) return {problem: 'pending'};
    standardPlans.delete(plan);
    pendingPaths.set(vault, pending);
    const keys = plan.missing.map(pathKey);
    for (const key of keys) pending.add(key);
    let parent = context.parent, createdParent = false, attempted = false;
    const matches = (folder: TFolder | null) => {
        if (!current() || path !== plan.path || overlappingMediaFolder(paths, medium, path)) return false;
        const state = standardState(vault, path);
        return state?.root === root && state.parent === parent && state.folder === folder;
    };
    try {
        if (!matches(plan.folder)) return {problem: 'changed'};
        if (plan.folder) return {folder: plan.folder};
        attempted = true;
        if (!parent) {
            parent = await vault.createFolder(library);
            createdParent = true;
            if (!parent || !matches(null)) return {problem: 'parent-created'};
            // A batch must still have the same siblings and settings after the shared parent write.
            if (afterParent && (!await afterParent(parent) || !matches(null))) return {problem: 'parent-created'};
        }
        const folder = await vault.createFolder(path);
        if (folder && matches(folder)) return {folder};
    } catch {
        if (!attempted) return {problem: 'changed'};
    } finally {
        for (const key of keys) pending.delete(key);
    }
    // Sync can change either path during an await. Never delete on a partial result.
    return {problem: createdParent ? 'parent-created' : 'unconfirmed'};
}
