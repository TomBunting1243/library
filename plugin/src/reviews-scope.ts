import {TFile, TFolder, type App} from 'obsidian';
import {isScopedBookNote, isScopedBookPath} from './book-folder-scope';
import {isScopedGameChild, isScopedGameNote} from './game-note-eligibility';
import {isScopedMovieChild, isScopedMovieNote} from './movie-note-eligibility';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {isTrackingFrontmatter, matchesRetainedWriteKind} from './tracking-write-retired';
import {isScopedTvPath} from './tv-import-scope';
import {tvNoteKind} from './tv-schema';
import {resolveMediaFolders, type MediaFolderRevision} from './media-folders';
import type {Medium} from './media-lens-schemas';

type Root = {medium: Medium; path: string; folder: TFolder};
type Fields = Record<string, unknown>;
const beneath = (path: string, folder: string) => path.startsWith(folder + '/');

/** Reviews also includes TV child notes, which are deliberately absent from title rows. */
function classify(file: TFile, root: Root, fm: Fields) {
    if (fm.jack_preview_of || isTrackingFrontmatter(fm)) return;
    const {medium} = root;
    if (medium !== 'tv' && !matchesRetainedWriteKind(fm, medium)) return;
    if (medium === 'movie') return isScopedMovieNote(fm, file.path) ? medium : undefined;
    if (medium === 'book') return isScopedBookNote(fm) ? medium : undefined;
    if (medium === 'game') {
        const type = fm.Type ?? fm.type;
        if (typeof type !== 'string' || !type.trim()) return;
        // Older reviews may predate Status. An explicit Game declaration is sufficient.
        return isScopedGameNote({...fm, Type: type}, root.path) || type.trim().toLowerCase() === 'game' ? medium : undefined;
    }
    const declared = [fm.Type, fm.type].filter(v => v != null && v !== '');
    if (declared.some(value => typeof value !== 'string')) return;
    const types = declared.map(value => String(value).trim().toLowerCase());
    const kind = tvNoteKind({...fm, Type: types[0]}, file.path);
    if (kind && types.every(type => type === 'tv' || type === kind)) return kind;
    if (!kind && types.length && types.every(type => type === types[0]) && ['tv-show','tv-season','tv-episode'].includes(types[0])) return types[0];
}

export function reviewScope(app: App, read?: () => MediaFolderRevision) {
    const {vault} = app;
    let revision: number | undefined;
    const roots: Root[] = [];
    try {
        const state = read?.();
        if (state) {
            const folders = resolveMediaFolders(vault, state.selection);
            for (const medium of Object.keys(folders) as Medium[]) {
                const folder = folders[medium];
                if ('folder' in folder && !isResearchRunPath(folder.path)) roots.push({medium, ...folder});
            }
            revision = state.revision;
        }
    } catch {
        // Unconfirmed settings grant no reads.
        roots.length = 0;
    }
    const affected = (path: string) => roots.some(root => root.path === path || beneath(path, root.path) || beneath(root.path, path));
    const contains = (root: Root, file: TFile) => {
        const {path} = file;
        if (file.extension !== 'md' || !beneath(path, root.path) || file.name.toLowerCase() === 'resume_session.md'
            || isResearchRunPath(path) || isTrackingPath(path)) return false;
        switch (root.medium) {
            case 'movie': return isScopedMovieChild(file, root);
            case 'game': return isScopedGameChild(file, root);
            case 'book': return isScopedBookPath(path, root);
            case 'tv': return isScopedTvPath(root.path, path, vault.configDir);
        }
    };
    function files() {
        const result: TFile[] = [];
        for (const root of roots) {
            const dirs = [root.folder];
            for (const dir of dirs) for (const child of dir.children) {
                if (child instanceof TFile && contains(root, child)) result.push(child);
                if (child instanceof TFolder && (root.medium === 'book' || root.medium === 'tv') && beneath(child.path, root.path)
                    && !isResearchRunPath(child.path) && !isTrackingPath(child.path)) dirs.push(child);
            }
        }
        return result;
    }
    function kind(file: TFile, fields?: Fields) {
        const root = roots.find(folder => contains(folder, file));
        if (!root || vault.getFileByPath(file.path) !== file || vault.getFolderByPath(root.path) !== root.folder) return;
        try {if (read?.().revision !== revision) return;} catch {return;}
        return classify(file, root, fields ?? app.metadataCache.getFileCache(file)?.frontmatter ?? {});
    }
    return {roots, revision, affected, files, kind};
}
export type ReviewScope = ReturnType<typeof reviewScope>;
