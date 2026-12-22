import {captureMovieRemoval, capturePlaylistWrite, isCustomPlaylist, type PlaylistWriteScope} from './playlist-write-scope';
import {assertPlaylistSource, playlistSourceChanged} from './playlist-source';
import type {App, TFile} from 'obsidian';
import {tvPlaylistScope, type TvPlaylistScope} from './playlist-tv-scope';
import {captureMediaEdit} from './media-edit-scope';
import {captureMovieCreationScope, checkCurrentMovieScope, checkOriginalMovieRoot, type MediaFolderRevision} from './media-folders';
import {isScopedMovieChild, isScopedMovieNote, scopedMovieProviderIds} from './movie-note-eligibility';
import {canLinkMoviePlaylistFile, playlistDeclaredType, requireWorkPlaylist, type PlaylistState} from './playlist-model';
import {canAddPlaylistTitles, playlistAddMedium, reviewWorkPlaylist, type PlaylistPageDeps} from './playlist-page';
import {playlistMembershipUpdate} from './playlist-add-membership';
import {playlistMembershipText, splitMediaFrontmatter} from './media-frontmatter';
import {playlistMembershipAction} from './playlist-membership-ownership';

export const playlistChanged = 'The playlist changed. Reopen it and try again.';
const changed = () => new Error(playlistChanged);
type Fields = Record<string, unknown>;
const isMovie = (fm: Fields, path: string) => playlistDeclaredType(fm) === 'movie' && isScopedMovieNote(fm, path);
function stamp(file: TFile) {
    const {ctime, mtime, size} = file.stat;
    return () => file.stat.ctime === ctime && file.stat.mtime === mtime && file.stat.size === size;
}

/** Bind a Work playlist to one confirmed Movie collection, even at the default path. */
function captureMoviePlaylist(app: App, readMovieFolders: () => MediaFolderRevision, list: TFile, path: string) {
    const {vault} = app, scope = captureMovieCreationScope(vault, readMovieFolders);
    const parent = list.parent, directory = path.slice(0, path.lastIndexOf('/')), sameStamp = stamp(list);
    const sameList = () => !!parent && list.parent === parent && parent.path === directory && vault.getFolderByPath(directory) === parent
        && list.path === path && vault.getFileByPath(path) === list;
    const original = () => {
        checkOriginalMovieRoot(vault, scope);
        if (!sameList()) throw changed();
    };
    const forward = (verifiedPlaylist?: () => Fields) => {
        original();
        checkCurrentMovieScope(vault, scope);
        if (!canAddPlaylistTitles(list, {app, readMovieFolders}, verifiedPlaylist)) throw changed();
    };
    function checkSource(text: string) {
        const {fm} = requireWorkPlaylist(text, path);
        assertPlaylistSource({medium: 'movie', root: scope.path, path, fm, text, app, file: list});
        return fm;
    }
    const unchanged = () => {
        forward();
        if (!sameStamp()) throw changed();
    };
    unchanged();
    // Discovery uses cached fields only. Retain each offered file, then inspect
    // the selected note's actual bytes at publication, including inside process.
    function offer(file: TFile) {
        if (!isScopedMovieChild(file, scope) || !canLinkMoviePlaylistFile(file)) return;
        const titlePath = file.path;
        const fields = () => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const fm = fields();
        if (!isMovie(fm, titlePath)) return;
        const guard = captureMediaEdit(app, file, readMovieFolders), offered = stamp(file);
        if (!guard()) return;
        const checkTitleRole = (fresh?: Fields) => {
            if (!guard(fresh) || !isMovie(fields(), titlePath) || (fresh && !isMovie(fresh, titlePath))) throw changed();
        };
        const current = (fresh?: Fields) => {
            forward();
            checkTitleRole(fresh);
        };
        const checkTitle = (fresh: Fields) => {
            current(fresh);
            if (!offered()) throw changed();
        };
        const checkPublishedPair = (playlistText: string, titleText: string) => {
            // Add has already verified both exact postimages. Only the written Work
            // playlist may be temporarily absent from the metadata cache.
            forward(() => checkSource(playlistText));
            checkTitleRole(splitMediaFrontmatter(titleText).fm);
        };
        return {file, path: titlePath, ids: scopedMovieProviderIds(fm), checkTitle, forward: current, checkPublishedPair,
            original: (target?: TFile) => {
                if (!target || target === list) original();
                if (!target || target === file) {
                    checkOriginalMovieRoot(vault, scope);
                    if (!isScopedMovieChild(file, scope) || file.path !== titlePath || vault.getFileByPath(titlePath) !== file) throw changed();
                }
            }};
    }
    async function review() {
        unchanged();
        const before = await vault.adapter.read(path);
        unchanged();
        if (before.includes('\uFFFD') || checkSource(before).jack_preview_of) throw changed();
        const verify = async () => {
            unchanged();
            if (await vault.adapter.read(path) !== before) throw changed();
            validate();
            return validate;
        };
        function validate() {
            unchanged();
            checkSource(before);
        }
        return {list, path, before, scope, sameList, original, unchanged: validate, verify, offer};
    }
    return {unchanged, offer, review};
}

export async function reviewMoviePlaylist(app: App, read: () => MediaFolderRevision, list: TFile, path: string) {
    return captureMoviePlaylist(app, read, list, path).review();
}

export type MoviePlaylist = Awaited<ReturnType<typeof reviewMoviePlaylist>>;
export type MovieOffer = NonNullable<ReturnType<MoviePlaylist['offer']>>;

/** A missing binding belongs to another route. A rejected Movie or TV binding stays
 * read-only and must never silently fall back to the unscoped writer. */
export type PlaylistActionDeps = PlaylistPageDeps & {
    moviePage?: ReturnType<typeof captureMoviePlaylist> | null;
    tvPage?: TvPlaylistScope | null;
    movieOpening?: Promise<MoviePlaylist | null>;
    workOpening?: Promise<Awaited<ReturnType<typeof reviewWorkPlaylist>> | null>;
    checkOrderMembers?: () => void;
};

export function bindPlaylistPage(file: TFile, deps: PlaylistActionDeps): PlaylistActionDeps {
    if (deps.moviePage !== undefined || deps.tvPage !== undefined) return deps;
    const read = deps.readMovieFolders;
    const medium = playlistAddMedium(file, read ?? deps.readBookFolders ?? deps.readGameFolders,
        deps.app.metadataCache.getFileCache(file)?.frontmatter);
    if (!read && medium === 'tv') return {...deps, tvPage: null};
    if (!read) return medium ? deps : {...deps, moviePage: null};
    if (medium === 'tv') {
        try {return {...deps, tvPage: tvPlaylistScope(deps.app, file, read)};}
        catch {return {...deps, tvPage: null};}
    }
    if (medium !== 'movie') return medium ? deps : {...deps, moviePage: null};
    try {return {...deps, moviePage: captureMoviePlaylist(deps.app, read, file, file.path)};}
    catch {return {...deps, moviePage: null};}
}
export function editablePlaylist(deps: PlaylistActionDeps, _action?: 'add' | 'complete'): boolean {
    if (deps.tvPage !== undefined) return !!deps.tvPage && deps.tvPage.current();
    if (deps.moviePage === null) return false;
    try {deps.moviePage?.unchanged(); return true;}
    catch {return false;}
}

/** Start the raw read when a menu opens or a drag begins. An unused menu
 * must not surface an unhandled rejection. Keep one snapshot through dispatch. */
export function openPlaylistAction(state: PlaylistState, deps: PlaylistActionDeps): PlaylistActionDeps {
    const page = bindPlaylistPage(state.file, deps);
    if (page.movieOpening || page.workOpening) return page;
    if (!page.moviePage) {
        if (!editablePlaylist(page) || !state.memberFolder || !isCustomPlaylist(state.file, page)) return page;
        return {...page, workOpening: reviewWorkPlaylist(page.app, state.file, state.file.path).catch(() => null)};
    }
    const members = state.entries.map(({file}) => ({file, path: file.path, parent: file.parent, unchanged: stamp(file)}));
    return {...page, movieOpening: page.moviePage.review().catch(() => null), checkOrderMembers() {
        for (const {file, path, parent, unchanged} of members) {
            if (file.path !== path || file.parent !== parent || page.app.vault.getFileByPath(path) !== file || !unchanged()) throw changed();
        }
    }};
}
export async function requireMovieOpening(file: TFile, page: PlaylistActionDeps): Promise<MoviePlaylist> {
    const work = await page.movieOpening;
    if (!work || file !== work.list || !page.active()) throw changed();
    work.unchanged();
    return work;
}

export function playlistSaveFailure(error: unknown, fallback: string) {
    return error instanceof Error && ('hasPartialWrites' in error || error.message === playlistSourceChanged || error.message === playlistChanged) ? error.message : fallback;
}
/** The service owns the exact-file Undo. Only forward validation depends on
 * the opening settings. A rejected reply after offering text is uncertain. */
export async function savePlaylistChange(page: PlaylistActionDeps, label: string, change: {
    file: TFile; path: string; before: string; after: string; validate(current: string): void; receipt?(): void;
    verifyPublished?: () => Promise<void>;
    scope?: PlaylistWriteScope;
}) {
    const {file, path, before, after} = change;
    let offered = false;
    try {
        const scope = change.scope ?? (isCustomPlaylist(file, page) ? capturePlaylistWrite(file, page) : undefined);
        const doc = {file, before, after, expectedIdentity: {file, path}, validate: (text: string) => {
            change.validate(text);
            offered = true;
        }};
        const options = {
            exactText: true, preserveUnacknowledged: true,
            ...(change.verifyPublished && {verifyPublished: change.verifyPublished}),
            guard: () => {
                if (!page.active()) return false;
                if (offered) change.receipt?.();
                return true;
            }
        };
        if (scope) await page.edits.replacePlaylist(scope, doc, label, undefined, options);
        else await page.edits.replace([doc], label, undefined, options);
    } catch (error) {
        if (offered && page.movieOpening) throw Object.assign(new Error('Library: could not confirm the save · check ' + path, {cause: error}), {hasPartialWrites: true});
        throw error;
    }
}

export async function reviewMovieRemoval(offer: MovieOffer, playlist: TFile, page: PlaylistActionDeps, isCurrent: () => boolean) {
    const {file, path} = offer, {app} = page;
    const action = playlistMembershipAction(playlist, file);
    const forward = () => {
        if (!isCurrent() || !action.unchanged()) throw changed();
        offer.forward();
    };
    forward();
    const [work, before] = await Promise.all([requireMovieOpening(playlist, page), app.vault.adapter.read(path)]);
    const fm = splitMediaFrontmatter(before).fm;
    forward();
    offer.checkTitle(fm);
    if (before.includes('\uFFFD')) throw changed();
    const kept = playlistMembershipUpdate(app, file, playlist, fm, 'remove');
    if (!kept) throw changed();
    const after = playlistMembershipText(before, kept);
    return async (label: string) => {
        forward();
        let modified = false;
        const ref = app.vault.on('modify', target => {if (target === playlist) modified = true;});
        try {
            await work.verify();
            forward();
            const scope = isCustomPlaylist(playlist, page) ? captureMovieRemoval(file, playlist, page, work.before) : undefined;
            await savePlaylistChange(page, label, {file, path, before, after, scope, validate: text => {
                forward();
                work.unchanged();
                const fresh = splitMediaFrontmatter(text).fm;
                offer.checkTitle(fresh);
                const links = playlistMembershipUpdate(app, file, playlist, fresh, 'remove');
                if (modified || !links || links.length !== kept.length || links.some((link, i) => link !== kept[i])) throw changed();
                action.claim();
            }, receipt: () => {
                if (!action.owns()) throw changed();
                offer.original(file);
            }});
        } finally {app.vault.offref(ref);}
    };
}
