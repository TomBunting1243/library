import type {App, TFile} from 'obsidian';
import type {ArtSources} from './art-chooser';
import {captureBookFolderScope, checkCurrentBookFolder, checkOriginalBookFolder} from './book-folder-scope';
import {editorsAgree, UNSAVED_EDITOR} from './editor-write-guard';
import {currentPosterUrl} from './current-poster';
import {isReservedHubPath} from './hub-ownership';
import {isTitleCandidate} from './manual-title-matches';
import {captureMediaEdit, roleOf} from './media-edit-scope';
import {pathKey, protectedMediaFolderPath, resolveMediaFolder, validComponent, type MediaFolderRevision} from './media-folders';
import {splitMediaFrontmatter} from './media-frontmatter';
import {ProductionEdits} from './production-edits';
import {readScopedBookBytes} from './scoped-book-bytes';
import {isResearchRunPath} from './tracking-fence';

type Swap = {app: App; file: TFile; path: string; before: string; after: string; label: string;
    original: () => boolean; validate: (source: string) => void; active: () => boolean};
const approved = new WeakMap<object, Swap>();
const downloading = new WeakSet<TFile>();
const changed = () => Error('The poster or its note changed. Reopen Page actions.');
/** One previously admitted poster publication only. Never accepts a caller-supplied document or scope. */
export function takePosterSwap(app: App, ticket: object): Swap {
    const swap = approved.get(ticket);
    approved.delete(ticket);
    if (swap?.app !== app) throw changed();
    return swap;
}

/** Menu admission is synchronous and read-only. All file I/O waits for a deliberate click. */
export function capturePosterTarget(app: App, file: TFile, kind: string, read: () => MediaFolderRevision,
    current: () => boolean, sources: ArtSources): (() => Promise<void>) | null {
    if (kind !== 'movie' && kind !== 'game' && kind !== 'book' && kind !== 'tv-show') return null;
    const {vault} = app, {path, parent} = file, parentPath = parent?.path;
    if (!parent || !parentPath || !path.split('/').every(validComponent) || !path.endsWith('.md')
        || isReservedHubPath(path) || isResearchRunPath(path) || protectedMediaFolderPath(path, vault.configDir)
        || /^index\.md$/iu.test(file.name)) return null;
    const medium = kind === 'tv-show' ? 'tv' : kind;
    try {
        const start = read(), root = resolveMediaFolder(vault, medium, start.selection);
        if (!('folder' in root) || path.slice(root.path.length + 1).split('/').slice(0,-1)
            .some(part => ['artwork', 'playlists'].includes(pathKey(part)))) return null;
        const book = medium === 'book' ? captureBookFolderScope(vault, read) : undefined;
        const media = book ? undefined : captureMediaEdit(app, file, read);
        const scope = {medium, folderPath: root.path} as const;
        const fields = () => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const url = currentPosterUrl(kind, fields());
        if (!url) return null;
        const eligible = (fm: Record<string, unknown>) => !Object.hasOwn(fm, 'jack_preview_of') && isTitleCandidate(scope, file, fm)
            && (book ? roleOf(path, fm) === null : roleOf(path, fm) === kind) && currentPosterUrl(kind, fm) === url && (!media || media(fm));
        const alive = ProductionEdits.sessionGuard(app);
        const original = () => {
            if (book) {try {checkOriginalBookFolder(vault, book);} catch {return false;}}
            return alive() && app.vault === vault && root.folder.path === root.path && vault.getFolderByPath(root.path) === root.folder
                && parent.path === parentPath && vault.getFolderByPath(parentPath) === parent && file.parent === parent
                && file.path === path && vault.getFileByPath(path) === file && parent.children.includes(file)
                && !parent.children.some(child => child !== file && pathKey(child.path) === pathKey(path));
        };
        const check = (source?: string) => {
            const now = read(), here = resolveMediaFolder(vault, medium, now.selection);
            if (!current() || !original() || now.revision !== start.revision || !('folder' in here) || here.folder !== root.folder
                || here.path !== root.path || !eligible(fields()) || source !== undefined && !eligible(splitMediaFrontmatter(source).fm)) throw changed();
            if (book) checkCurrentBookFolder(vault, book);
        };
        check();
        const opened = {...file.stat};
        const download = async () => {
            check();
            if (file.stat.mtime !== opened.mtime || file.stat.ctime !== opened.ctime || file.stat.size !== opened.size) throw changed();
            const snapshot = book ? await (await import('./book-folder-replacement')).openBookFolderNote(app, file, path, book, alive) : undefined;
            const before = snapshot?.before ?? await readScopedBookBytes(vault, file);
            const {patchArt, saveCurrentPoster} = await import('./art-chooser');
            const checkBefore = () => {
                check(before);
                if (!editorsAgree(app, file, before)) throw Error(UNSAVED_EDITOR);
                if (file.stat.mtime !== opened.mtime || file.stat.ctime !== opened.ctime || file.stat.size !== opened.size) throw changed();
                snapshot?.check();
            };
            checkBefore();
            const edits = new ProductionEdits(app, () => {});
            await saveCurrentPoster(app, file, kind, sources, edits, {expectedUrl: url, prepared: {
                before, check: checkBefore,
                replace: async (after, label, images, restoreImages) => {
                    checkBefore();
                    const value = splitMediaFrontmatter(after).fm.display_cover;
                    if (typeof value !== 'string' || patchArt(before, {display_cover: value}, file) !== after) throw changed();
                    const validate = (text: string) => {
                        checkBefore(); images();
                        if (text !== before) throw changed();
                    };
                    if (snapshot) return snapshot.replacePoster(after, () => validate(before), () => {
                        if (!original()) throw changed();
                        if (!editorsAgree(app, file, after)) throw Error(UNSAVED_EDITOR);
                        restoreImages();
                    });
                    const ticket = {};
                    approved.set(ticket, {app, file, path, before, after, label, active: alive, original, validate});
                    try {return await edits.replaceScopedPoster(ticket);}
                    finally {approved.delete(ticket);}
                },
            }});
        };
        let used = false;
        return async () => {
            if (used || downloading.has(file)) throw changed();
            used = true;
            downloading.add(file);
            try {await download();} finally {downloading.delete(file);}
        };
    } catch {return null;}
}
