import type {App, TFile, TFolder} from 'obsidian';
import {captureBookFolderScope, checkCurrentBookFolder, isScopedBookPath} from './book-folder-scope';
import {pluginById} from './host-seams';
import type LibraryPlugin from './main';
import {protectedMediaFolderPath, validComponent} from './media-folders';
import {isTrackingPath} from './tracking-fence';
import {matchesRetainedWriteKind} from './tracking-write-retired';

const preference = 'jack-library-highlight-folder-v1';
export type HighlightFolder = Readonly<{path: string; folder: TFolder}>;
export const folderUnavailable = 'Choose an existing highlight notes folder';
export const bookUnavailable = 'The source Book is no longer available';
export class HighlightError extends Error {}

function ordinary(app: App, path: string): boolean {
    return path.split('/').every(part => validComponent(part) && part.toLowerCase() !== 'resume_session.md')
        && !protectedMediaFolderPath(path, app.vault.configDir)
        // Match the Book admission exclusions even on case-insensitive vaults.
        && !/^(?:Resources\/AI Research\/Requests|Projects\/Library System\/Research 2\.0\/(?:Requests|Status))(?:\/|$)/iu.test(path);
}

export function highlightFolder(app: App, path: unknown): HighlightFolder | undefined {
    if (typeof path !== 'string' || !ordinary(app, path)) return;
    const folder = app.vault.getFolderByPath(path);
    if (folder?.path === path) return {path, folder};
}

export function sameHighlightFolder(app: App, target: HighlightFolder): boolean {
    return highlightFolder(app, target.path)?.folder === target.folder;
}

export function inHighlightFolder(app: App, target: HighlightFolder, path: string): boolean {
    return path.startsWith(target.path + '/') && path.endsWith('.md') && ordinary(app, path);
}

/** A saved path is an explicit, vault-local choice. Keep the handle pinned for this session.
 * A path that disappears cannot silently admit a replacement folder. */
export class HighlightFolders {
    private restored = false;
    private selected?: HighlightFolder;
    constructor(private readonly app: App) {}

    current(): HighlightFolder | undefined {
        if (!this.restored) {
            this.restored = true;
            try {
                const path: unknown = this.app.loadLocalStorage(preference);
                this.selected = highlightFolder(this.app, path);
                if (!this.selected && typeof path === 'string' && ordinary(this.app, path)) this.revoke(path);
            } catch {return undefined;}
        }
        if (this.selected && !sameHighlightFolder(this.app, this.selected)) this.revoke();
        return this.selected;
    }
    choose(previous: HighlightFolder | undefined, next: HighlightFolder | undefined): void {
        if (this.current() !== previous || (next && !sameHighlightFolder(this.app, next))) throw new HighlightError(folderUnavailable);
        const value = next?.path ?? null;
        try {
            this.app.saveLocalStorage(preference, value);
            if (this.app.loadLocalStorage(preference) !== value) throw Error();
        } catch {
            throw new HighlightError('Couldn’t save this folder on this device');
        }
        this.selected = next && {...next};
    }
    /** An observed delete/rename of the root or its parent also revokes an unopened choice. */
    removed(path: string): boolean {
        let selected: unknown = this.selected?.path;
        if (!this.restored) {
            try {selected = this.app.loadLocalStorage(preference);}
            catch {return false;}
        }
        if (typeof selected !== 'string' || !(selected === path || selected.startsWith(path + '/'))) return false;
        this.revoke(selected);
        return true;
    }
    observedPath(): string | undefined {return this.selected?.path;}
    private revoke(previous = this.selected?.path): void {
        this.restored = true;
        this.selected = undefined;
        try {
            if (previous && this.app.loadLocalStorage(preference) === previous) this.app.saveLocalStorage(preference, null);
        } catch { /* A failed storage cleanup must never reauthorize a replacement in this session. */ }
    }
}

/** Use the same live production admission and confirmed revision as Book actions.
 * Rendering a legacy note is not a grant to read backlinks or publish a new note. */
export function captureHighlightBook(app: App, file: TFile, active: () => boolean) {
    const path = file.path;
    if (isTrackingPath(path) || path.split('/').some(part => part.toLowerCase() === 'resume_session.md')) return;
    const host = pluginById<Pick<LibraryPlugin, 'admitsBook' | 'readMediaFolderRevision'>>(app, 'jack-library');
    try {
        if (!host?.admitsBook?.(file)) return;
        const scope = captureBookFolderScope(app.vault, () => host.readMediaFolderRevision());
        const current = () => {
            try {
                if (!active() || pluginById(app, 'jack-library') !== host || file.path !== path
                    || app.vault.getFileByPath(path) !== file || !isScopedBookPath(path, scope) || !host.admitsBook(file)) return false;
                checkCurrentBookFolder(app.vault, scope);
                return matchesRetainedWriteKind(app.metadataCache.getFileCache(file)?.frontmatter ?? {}, 'book');
            } catch {return false;}
        };
        if (current()) return {file, path, current};
    } catch { /* Unconfirmed Book settings close this route. */ }
}
export type HighlightBook = NonNullable<ReturnType<typeof captureHighlightBook>>;
