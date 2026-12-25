import type {App, TFile, TFolder} from 'obsidian';
import {captureMovieCreationScope, checkCurrentMovieScope, pathKey, validComponent, type MediaFolderRevision} from './media-folders';
import {createMoviePlaylistChoices} from './movie-add-playlists';
import {isScopedMovieChild, isScopedMovieNote, scopedMovieProviderIds} from './movie-note-eligibility';
import {isResearchRunPath} from './tracking-fence';
import {listTitleRole} from './list-add-playlists';
import {readBookCandidateFrontmatter, readScopedBookBytes} from './book-folder-replacement';
import {resolveFrontmatter} from './props';
import {stringValue} from './lens';
import {libraryMatch, type ListLocalMatches} from './list-add';
import type {MediaRow} from './lens-index';
import type {CreationRequest} from './media-creation';

export type MovieListReview = Awaited<ReturnType<typeof reviewMoviesForList>>;
const reservedPositions = new WeakMap<TFolder, number>();

/** Find and Add share one confirmed folder, the same reviewed files and the production Movie writer. */
export async function reviewMoviesForList(app: App, readSelection: () => MediaFolderRevision, active: () => boolean, finding: () => boolean) {
    const {vault} = app, scope = captureMovieCreationScope(vault, readSelection);
    const changed = () => new Error('Library: Movies folder contents changed · find titles again');
    const check = () => {
        if (!active()) throw new Error('Library: Add from a list is unavailable');
        checkCurrentMovieScope(vault, scope);
    };
    if (isResearchRunPath(scope.path) || scope.path.split('/').some(part => pathKey(part) === 'resume_session.md')) {
        throw new Error('Library: selected Movie folder is unavailable');
    }
    const members = () => vault.getMarkdownFiles().filter(file => isScopedMovieChild(file, scope) && validComponent(file.name));
    const files = new Map(members().map(file => [file, {path: file.path, ...file.stat}]));
    const originals = new Map<TFile, {file: TFile; path: string; text: string}>();
    const rows: MediaRow[] = [];
    const checkFile = (file: TFile) => {
        const pin = files.get(file);
        if (!pin || file.path !== pin.path || vault.getFileByPath(pin.path) !== file || !isScopedMovieChild(file, scope)
            || pin.mtime !== file.stat.mtime || pin.ctime !== file.stat.ctime || pin.size !== file.stat.size) throw changed();
    };
    const checkCollection = (created: readonly TFile[] = []) => {
        check();
        const current = members().filter(file => !created.includes(file));
        if (current.length !== files.size) throw changed();
        current.forEach(checkFile);
    };
    for (const [file, {path}] of files) {
        if (!finding()) throw changed();
        check(); checkFile(file);
        const text = await readScopedBookBytes(vault, file);
        check(); checkFile(file);
        if (!/^\uFEFF?---\r?\n/u.test(text) || /^\uFEFF?---\r?\n---(?:\r?\n|$)/u.test(text)) continue;
        let fm: Record<string, unknown>;
        try {fm = readBookCandidateFrontmatter(text);}
        catch (cause) {throw new Error('Library: check properties in ' + path, {cause});}
        if (!listTitleRole(fm, 'movie') || !isScopedMovieNote(fm, path)) continue;
        originals.set(file, {file, path, text});
        const frontmatter = resolveFrontmatter(fm);
        rows.push({file, frontmatter, title: stringValue(frontmatter.Title ?? file.basename).replace(/\s*\(\d{4}\)\s*$/u, ''),
            year: frontmatter.Year ?? '', status: frontmatter.Status});
    }
    checkCollection();
    const playlists = createMoviePlaylistChoices(app, scope, check);
    const byIdentity = (ids: string[]) => {
        const matching = rows.filter(row => scopedMovieProviderIds(row.frontmatter).some(id => ids.includes(id)));
        if (matching.length !== 1) return null;
        const saved = scopedMovieProviderIds(matching[0].frontmatter);
        return ids.some(id => saved.some(other => other.split(':')[0] === id.split(':')[0] && other !== id)) ? null : matching[0];
    };
    const matches: ListLocalMatches = {
        entry(entry) {
            if (!entry.link) return libraryMatch(entry, rows);
            const {source, medium, id} = entry.link;
            if (medium && medium !== 'movie') return null;
            if (source === 'tmdb') return byIdentity(scopedMovieProviderIds({tmdb_id: id}));
            if (source === 'imdb') return byIdentity(scopedMovieProviderIds({imdb_id: id}));
            return null;
        },
        candidate: item => byIdentity(scopedMovieProviderIds({tmdb_id: item.id, imdb_id: item.imdbId})),
    };
    const reservePosition = () => {
        let tail = reservedPositions.get(scope.folder) ?? 0;
        for (const {frontmatter: fm} of rows) {
            const position = Number(fm['Queue Position']);
            if (stringValue(fm.Status ?? '').trim().toLowerCase() === 'queue' && Number.isFinite(position)) tail = Math.max(tail, position);
        }
        const next = Math.floor(tail) + 1;
        if (!Number.isSafeInteger(next) || next <= tail) throw new Error('Library: Movie queue positions need review');
        reservedPositions.set(scope.folder, next);
        return next;
    };
    async function add(requests: readonly Record<string, unknown>[], label: string, checkSave: () => void, link?: string) {
        if (!requests.length || requests.length > 50) throw new Error('Library: add between 1 and 50 titles');
        const {MediaCreationWriter} = await import('./media-creation');
        checkSave(); checkCollection();
        const writer = new MediaCreationWriter(app, 'movie', 'production', active, undefined, scope);
        const docs = await Promise.all(requests.map(({metadata, status, today}) => writer.prepare({
            metadata, status, today, medium: 'movie', ...(status === 'Queue' ? {queuePosition: reservePosition()} : {}),
            ...(link ? {details: {playlistLinks: [link]}} : {}),
        } as CreationRequest, playlists)));
        let started = false;
        const beforeCreate = () => {
            checkSave();
            if (!started) checkCollection();
            else files.forEach((_, file) => checkFile(file));
            started = true;
        };
        const beforeUndo = () => {if (!active()) throw new Error('Library: session Undo is unavailable');};
        const receipt = await writer.commit(docs, label, {silent: true, captureCreatedFiles: true, beforeCreate, beforeUndo});
        const created = receipt.createdFiles ?? [];
        const images = docs.map(({path, content}, i) => ({file: created[i], path, text: receipt.createdTexts?.[i] ?? content}));
        const undo = () => writer.undo(receipt.id, beforeUndo);
        try {
            checkSave();
            if (created.length !== docs.length) throw changed();
            checkCollection(created);
        } catch (error) {
            try {await undo();}
            catch (cause) {throw Object.assign(new AggregateError([error, cause], 'Library: Movies partly added · check '
                + docs.map(doc => doc.path).join(', ')), {hasPartialWrites: true});}
            throw error;
        }
        return {files: created, images, undo, preflightPosters: () => writer.preflightCreationPosters(receipt.id)};
    }
    return {scope, active, check, checkFile, rows, originals, matches, playlists, add};
}
