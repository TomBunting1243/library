import type {TFolder, Vault} from 'obsidian';
import {stringValue} from './lens';
import {LEGACY_MEDIA_FOLDERS, pathKey, protectedMediaFolderPath, resolveMediaFolder, validComponent, type MediaFolderRevision} from './media-folders';
import {resolveProperty} from './props';
import {isTrackingPath} from './tracking-fence';

declare const bookFolderBrand: unique symbol;
export type BookFolderScope = Readonly<{medium: 'book'; path: string; folder: TFolder; [bookFolderBrand]: true}>;

const scopes = new WeakMap<BookFolderScope, {
    vault: Vault;
    revision: number;
    readSelection: () => MediaFolderRevision;
}>();

const privateRunRoots = [
    'resources/ai research/requests',
    'projects/library system/research 2.0/requests',
    'projects/library system/research 2.0/status',
];
const inPrivateRun = (key: string): boolean => privateRunRoots.some(root => key === root || key.startsWith(root + '/'));

/** Queue occupancy includes legacy quoted or Markdown-emphasized status values. */
export function occupiesBookQueue(status: unknown): boolean {
    return stringValue(status ?? '').replace(/[*"]/gu, '').trim().toLowerCase() === 'queue';
}

export function captureBookFolderScope(vault: Vault, readSelection: () => MediaFolderRevision): BookFolderScope {
    const {selection, revision} = readSelection();
    const path = selection?.paths.book ?? LEGACY_MEDIA_FOLDERS.book;
    if (inPrivateRun(pathKey(path))) throw new Error('Library: selected Books folder is unavailable');
    const book = resolveMediaFolder(vault, 'book', selection);
    if (!('folder' in book)) throw new Error('Library: selected Books folder is unavailable');
    const scope = Object.freeze({medium: 'book', ...book}) as BookFolderScope;
    scopes.set(scope, {vault, revision, readSelection});
    return scope;
}

export function assertBookFolderScope(vault: Vault, scope: BookFolderScope): void {
    if (scopes.get(scope)?.vault !== vault) throw new Error('Library: trusted Books folder scope required');
}

/** An Undo receipt owns its original folder even after Settings points elsewhere. */
export function checkOriginalBookFolder(vault: Vault, scope: BookFolderScope): void {
    assertBookFolderScope(vault, scope);
    if (protectedMediaFolderPath(scope.path, vault.configDir) || scope.folder.path !== scope.path
        || vault.getFolderByPath(scope.path) !== scope.folder) {
        throw new Error('Library: selected Books folder moved or was replaced');
    }
}

export function checkCurrentBookFolder(vault: Vault, scope: BookFolderScope): void {
    checkOriginalBookFolder(vault, scope);
    const owner = scopes.get(scope)!;
    const {selection, revision} = owner.readSelection();
    if (revision !== owner.revision) throw new Error('Library: selected Books folder settings changed');
    const book = resolveMediaFolder(vault, 'book', selection);
    if (!('folder' in book) || book.path !== scope.path || book.folder !== scope.folder) {
        throw new Error('Library: selected Books folder settings changed');
    }
}

/** An ID-restoring Undo can scan its original grant, even after a settings change. An ancestor
 * selection also includes Books outside that grant, where the ID may now be in use. */
export function checkBookProviderRestoreScope(vault: Vault, scope: BookFolderScope): void {
    checkOriginalBookFolder(vault, scope);
    const {selection} = scopes.get(scope)!.readSelection();
    const current = selection === undefined ? LEGACY_MEDIA_FOLDERS.book : selection.paths.book;
    if (current && pathKey(scope.path).startsWith(pathKey(current) + '/')) {
        throw Object.assign(new Error('Library: the Books folder now includes the original folder · choose the original Books folder to retry Undo'), {
            retryableUndo: true,
        });
    }
}

/** Book discovery may use nested folders. Folder authority never reaches sibling paths. */
export function isScopedBookPath(path: string, scope: Pick<BookFolderScope, 'path'>): boolean {
    if (!path.startsWith(scope.path + '/') || !path.endsWith('.md')) return false;
    const key = pathKey(path);
    return key !== 'library/books/books.md' && !key.endsWith('/resume_session.md')
        && !isTrackingPath(key) && !inPrivateRun(key) && path.split('/').every(validComponent);
}

/** Reuse the discovery index's canonical-property precedence and legacy value coercion. */
export function isScopedBookNote(fm: Record<string, unknown>): boolean {
    return stringValue(resolveProperty(fm, 'Type').value ?? '').trim().toLowerCase() === 'book';
}
