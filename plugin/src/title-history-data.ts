import {bookTitleHistory} from './book-title-history';
import {gameTitleHistory} from './game-title-history';
import type {MediaRow} from './lens-index';
import type LibraryPlugin from './main';
import {isTitleCandidate, titleIdentity} from './manual-title-matches';
import {resolveMediaFolder} from './media-folders';
import {splitMediaFrontmatter} from './media-frontmatter';
import type {Medium} from './media-lens-schemas';
import {movieTitleHistory} from './movie-title-history';
import {resolveFrontmatter} from './props';
import {captureTvImportScope} from './tv-import-scope';
import {captureTvHistory} from './tv-title-history';

export interface HistoryEvent {
    date: string;
    label: string;
    episodeCode?: string;
    detail?: string;
    grade?: string;
    note?: string;
}

export interface HistoryOffer {
    active(): boolean;
    invalidate(paths: string[]): void;
    read(visible: () => boolean): Promise<HistoryEvent[] | undefined>;
}

export type HistorySource = Pick<LibraryPlugin, 'app' | 'index' | 'readMediaFolderRevision'>;

/** Bind the result at render time. A delayed click never acquires a newer title at this path. */
export function captureHistory(source: HistorySource, medium: Medium, row: MediaRow, alive: () => boolean, movieProjection?: 'event-grades'): HistoryOffer | undefined {
    const {app, index} = source;
    const {file, frontmatter} = row, {path, parent} = file, {ctime, mtime, size} = file.stat;
    try {
        const {selection, revision} = source.readMediaFolderRevision();
        const folder = resolveMediaFolder(app.vault, medium, selection);
        if (!('folder' in folder) || !parent) return;
        const scope = index.mediaScopeRevision, selected = index.scopedFolderPath(medium);
        if (selection ? selected !== folder.path : selected !== undefined && selected !== folder.path) return;
        const location = {medium, folderPath: folder.path}, parentPath = parent.path;
        const sameTitle = titleIdentity(frontmatter);
        const matches = (fm: Record<string, unknown>) => isTitleCandidate(location, file, fm) && titleIdentity(fm) === sameTitle;
        if (!matches(frontmatter)) return;
        const selectedTitle = () => {
            try {
                return alive() && index.isReady && source.readMediaFolderRevision().revision === revision
                    && index.mediaScopeRevision === scope && index.scopedFolderPath(medium) === selected
                    && app.vault.getFolderByPath(folder.path) === folder.folder && folder.folder.path === folder.path
                    && file.path === path && file.parent === parent && parent.path === parentPath
                    && app.vault.getFolderByPath(parentPath) === parent && app.vault.getFileByPath(path) === file
                    && file.stat.mtime === mtime && file.stat.ctime === ctime && file.stat.size === size
                    && (selected === undefined || index.isScopedMember(medium, file))
                    && matches(resolveFrontmatter(app.metadataCache.getFileCache(file)?.frontmatter ?? {}));
            } catch {return false;} // A settings reload can leave selection temporarily unavailable.
        };
        if (!selectedTitle()) return;
        let series: ReturnType<typeof captureTvHistory> | undefined;
        const active = () => {
            try {return selectedTitle() && (!series || series.current());}
            catch {return false;}
        };
        return {
            active,
            invalidate(paths) {series?.invalidate(paths);},
            async read(visible) {
                if (!visible() || !selectedTitle()) return;
                if (medium === 'tv') {
                    series = captureTvHistory(app, file, captureTvImportScope(app.vault, () => source.readMediaFolderRevision()));
                }
                const text = await app.vault.read(file);
                if (!visible() || !active()) return;
                const {fm, body} = splitMediaFrontmatter(text);
                const fields = resolveFrontmatter(fm);
                if (!matches(fields)) return;
                if (series) {
                    const rows = await series.read(() => visible() && selectedTitle());
                    return active() ? rows : undefined;
                }
                if (medium === 'movie') return movieTitleHistory(fields, body, movieProjection);
                if (medium === 'game') return gameTitleHistory(fields, body);
                if (!Array.isArray(fields.Rereads) || !fields.Rereads.length) return bookTitleHistory(fields, body);
                const {bookReadTable} = await import('./media-add-writer-core');
                return visible() && active() ? bookTitleHistory(fields, body, bookReadTable) : undefined;
            }
        };
    } catch {return;} // An ambiguous cached title is unavailable until it can be verified.
}
