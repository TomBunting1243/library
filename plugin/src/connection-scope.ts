import type {TFile} from 'obsidian';
import type {ConnectionKind, ConnectionsDeps} from './connections-core';
import {captureFolderPersonal} from './folder-personal';
import {LEGACY_MEDIA_FOLDERS, resolveMediaFolder, validComponent} from './media-folders';
import {mediaRow} from './lens-index';
import {resolveFrontmatter} from './props';
import {roleOf} from './media-edit-scope';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';

export function declaredTitle(fields: Record<string, unknown>, kind: ConnectionKind): boolean {
    const type = kind === 'tv-show' ? 'tv' : kind;
    const names = [fields.Type, fields.type].filter(value => value !== undefined);
    return !Object.hasOwn(fields, 'jack_preview_of') && names.length > 0 &&
        names.every(value => typeof value === 'string' && value.trim().toLowerCase() === type) &&
        (kind !== 'tv-show' || (fields.Series === true && fields.Season === undefined && fields.Episode === undefined));
}

const mediumOf = (kind: ConnectionKind) => kind === 'tv-show' ? 'tv' : kind;
const denied = () => new Error('The collection changed. Reopen Connections.');

/** Bind a writer to one collection. Stock cross-media links retain their own
 * stock scope. A custom source can only curate its own indexed peers. */
export function connectionScope(file: TFile, kind: Exclude<ConnectionKind, 'book'>, deps: ConnectionsDeps) {
    const {app, readMediaFolders: read, index} = deps;
    const medium = mediumOf(kind), initial = read?.();
    const stock = LEGACY_MEDIA_FOLDERS[medium], settingsRevision = initial?.revision, implicit = initial?.selection === undefined;
    const root = initial?.selection ? initial.selection.paths[medium] : stock;
    if (!root || !file.path.startsWith(root + '/')) throw denied();
    const local = root !== stock;
    const revision = read ? index.mediaScopeRevision : undefined;
    const personal = local && read ? captureFolderPersonal(app, file, read, () => true) : null;
    if (local && (!personal?.saveConnection || personal.kind !== kind)) throw denied();
    const current = (target: TFile, role: ConnectionKind, expected: string) => {
        const {path, parent} = target;
        if (!path.startsWith(expected + '/') || !validComponent(target.name) || /^(?:resume_session|index)\.md$/iu.test(target.name)
            || target.extension !== 'md' || app.vault.getFileByPath(path) !== target || isTrackingPath(path) || isResearchRunPath(path)) return false;
        // Legacy embedders have no selection reader or index contract.
        if (!read) return true;
        const now = read(), key = mediumOf(role);
        if (now.revision !== settingsRevision || (now.selection === undefined) !== implicit
            || !index.isReady || index.mediaScopeRevision !== revision) return false;
        const folder = resolveMediaFolder(app.vault, key, now.selection);
        if (!('folder' in folder) || folder.path !== expected || !parent || parent.path + '/' + target.name !== path
            || app.vault.getFolderByPath(parent.path) !== parent) return false;
        // Startup binds the production index to resolved folders, even with no saved selection.
        const indexedRoot = index.scopedFolderPath(key);
        if (indexedRoot !== undefined || now.selection !== undefined) {
            if (indexedRoot !== folder.path || !index.isScopedMember(key, target)) return false;
        }
        const fields = app.metadataCache.getFileCache(target)?.frontmatter ?? {};
        if (indexedRoot === undefined && mediaRow(target, resolveFrontmatter(fields))?.medium !== key) return false;
        return declaredTitle(fields, role) && (role === 'book' || roleOf(path, fields) === role);
    };
    const allows = (target: TFile) => {
        try {
            if (target === file || !current(file, kind, root) || personal && !personal.active()) return false;
            if (local) return current(target, kind, root);
            return (['movie', 'game', 'book', 'tv-show'] as const).some(role =>
                current(target, role, LEGACY_MEDIA_FOLDERS[mediumOf(role)]));
        } catch {return false;}
    };
    if (!current(file, kind, root)) throw denied();
    return {personal, allows};
}
