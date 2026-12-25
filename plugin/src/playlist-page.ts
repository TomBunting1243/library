import {capturePlaylistWrite, isCustomPlaylist} from './playlist-write-scope';
import {playlistSourceRoot, playlistSourceIssue, playlistSourceChanged, playlistSourceUnclear} from './playlist-source';
import type {Medium} from './media-lens-schemas';
import {checkHubEditors} from './native-hub-write';
import {tvPlaylistScope} from './playlist-tv-scope';
import {openCollectionItem, restoreCollection} from './collection-navigation';
import {libraryMotionReduced, onLibraryMotionChange} from './motion-preference';
import {Menu, Notice, setIcon, type App, type Component, type TFile} from 'obsidian';
import {seeAll} from './credits-widget';
import {attachFileMenu} from './file-menu';
import {paintRowGlyphs, posterSignals} from './poster-signals';
import {displayGrade} from './display-format';
import {memberships, toggledPlaylists, PLAYLIST_ROOTS} from './production-playlists';
import {captureBookFolderScope, isScopedBookNote, type BookFolderScope} from './book-folder-scope';
import {openBookFolderNote, readScopedBookBytes} from './book-folder-replacement';
import {playlistMembershipText, preserveMediaFrontmatter} from './media-frontmatter';
import {isScopedGameNote} from './game-note-eligibility';
import {captureGameCreationScope, checkCurrentMovieScope, resolveMediaFolder, type GameCreationScope, type MediaFolderRevision} from './media-folders';
import {productionTarget, type ProductionEdits} from './production-edits';
import {undoToast} from './undo-toast';
import {playlistFolderMedium, playlistFolder, canLinkMoviePlaylistFile, currentItemsOrder, currentPlaylistOrder, eligiblePlaylistTitle, isPlaylistMember, isPlaylistTrackingPath, isWorkPlaylist, playlistHiddenRanges, playlistMemberMedium, playlistOrderLabel, playlistSorts, playlistState, requireWorkPlaylist, withItemsOrder, type ItemsEntry, type PlaylistMemberFolder, type PlaylistOrder, type PlaylistState} from './playlist-model';
import {isResearchRunPath} from './tracking-fence';
import {playlistMembershipAction} from './playlist-membership-ownership';
import {reviewOrderMembers, verifyOrderLinks} from './playlist-order-review';
import {isScopedMovieChild} from './movie-note-eligibility';
import {bindPlaylistPage, editablePlaylist, openPlaylistAction, playlistChanged, playlistSaveFailure, requireMovieOpening, reviewMovieRemoval, savePlaylistChange, type MovieOffer, type PlaylistActionDeps} from './playlist-movie-actions';

export interface PlaylistGameCreation {file: TFile; path: string; text: string;}
export interface PlaylistAddHandoff {
    title: string;
    pick: {source: 'tmdb' | 'igdb' | 'openlibrary' | 'googlebooks'; reviewedGoogle?: import('./list-add-books').GoogleListRow; isbn10?: string; isbn13?: string; medium: string; id: string; title?: string; authors?: string[]; year?: string; isbn?: string; cover?: string; categories?: string[]};
    bookScope?: BookFolderScope;
    gameScope?: GameCreationScope;
    active?(): boolean;
    verifyMoviePlaylist?(): Promise<() => void>;
    movieWriter?: import('./playlist-add-movie').MoviePlaylistWriter;
    verifyGamePlaylist?(): Promise<void>;
    verifyBookPlaylist?(): Promise<() => void>;
    added(file: TFile, created?: PlaylistGameCreation): Promise<void>;
}
export interface PlaylistPageDeps {
    app: App;
    active(): boolean;
    staleSelection?(): void;
    register: (cleanup: () => void) => void;
    readMovieFolders?: () => MediaFolderRevision;
    readBookFolders?: () => MediaFolderRevision;
    readGameFolders?: () => MediaFolderRevision;
    providers: ReturnType<typeof import('./api').createApi>['api']['providers'];
    openAdd(medium: 'movie' | 'book' | 'game', playlist: PlaylistAddHandoff): Promise<void>;
    edits: ProductionEdits;
    cover(file: TFile): string;
    runtime(value: unknown): string;
}
const orderWrites = new WeakMap<App, Set<string>>();
function writingOrder(app: App, file: TFile): boolean {return orderWrites.get(app)?.has(file.path) ?? false;}
function orderLock(app: App): Set<string> {let lock = orderWrites.get(app); if (!lock) {lock = new Set(); orderWrites.set(app, lock);} return lock;}
/** Every Items writer shares this non-queuing lock for the App and playlist path. */
export async function withPlaylistItemsLock<T>(app: App, playlistPath: string, fn: () => Promise<T>): Promise<T | undefined> {
    const lock = orderLock(app);
    if (lock.has(playlistPath)) return undefined;
    lock.add(playlistPath);
    try {return await fn();} finally {lock.delete(playlistPath);}
}
type OrderAction = PlaylistActionDeps & {moveOpening?: Promise<Awaited<ReturnType<typeof reviewWorkPlaylist>> | null>};

/** The Items writer supplies the links for implicit members. Move just the link
 * in each existing slot, keeping its number, spacing and original line ending. */
function withMovedItems(text: string, listed: ItemsEntry[], rows: Array<ItemsEntry | TFile>): string {
    const next = withItemsOrder(text, rows);
    if (!listed.length) return next;
    const run = playlistHiddenRanges(text).find(({from}) => /[\d+*-]/u.test(text[from]));
    if (!run) throw new Error('Library: missing Items run');
    const original = text.slice(run.from, run.to).split('\n');
    const generated = next.slice(run.from).split(/\r?\n/u, rows.length);
    if (original.length !== listed.length || generated.length !== rows.length) throw new Error('Library: playlist order changed');
    const moved = original.map((line, i) => line.replace(listed[i].link, () => generated[i].replace(/^(?:\d+\.|[-+*]) /u, '')));
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const extra = generated.slice(listed.length).map(line => eol + line);
    return text.slice(0, run.from) + moved.join('\n') + extra.join('') + text.slice(run.to);
}

/** Menu picks and moves share the same per-note lock and conditional, byte-exact Undo. */
export async function writeOrder(state: PlaylistState, change: (current: PlaylistState) => readonly TFile[] | null, label: string, deps: OrderAction, retry: 'order' | 'move', failure: string, isCurrent: () => boolean = () => true): Promise<void> {
    const {app} = deps;
    if (!deps.active() || !isCurrent() || isPlaylistTrackingPath(state.file.path) || app.vault.getFileByPath(state.file.path) !== state.file || writingOrder(app, state.file)) return;
    const opened = openPlaylistAction(state, deps);
    if (!editablePlaylist(opened)) {new Notice(playlistChanged); return;}
    const path = state.file.path, parent = state.file.parent;
    await withPlaylistItemsLock(app, path, async () => {
        let published = false, verifyLinks: (() => void) | undefined;
        let peers: ReturnType<typeof reviewOrderMembers> | undefined;
        let offered: {before: string; after: string} | undefined;
        const folder = state.memberFolder;
        const changed = () => new Error('Library: playlist order changed');
        const staleMove = new Error(playlistChanged);
        let badOrder: unknown;
        const apply = (text: string): string => {
            if (!deps.active() || !isCurrent() || app.vault.getFileByPath(path) !== state.file || state.file.path !== path) return text;
            if (!peers) throw changed();
            opened.checkOrderMembers?.();
            peers.check();
            const {fm} = requireWorkPlaylist(text, path);
            checkPageSource(state.file, deps, text);
            opened.tvPage?.check();
            opened.tvPage?.validate(fm);
            if (opened.tvPage || folder) checkHubEditors(app, state.file, text);
            let listed: ItemsEntry[];
            try {listed = currentItemsOrder(app, state.file, text);} catch (error) {badOrder = error; throw error;}
            const links = new Map(listed.map(entry => [entry.file.path, entry]));
            const cached = playlistState(app, state.file, folder);
            const members = new Set<TFile>();
            for (const {file} of cached.entries) {
                if (!peers.includes(file)) throw changed();
                members.add(file);
            }
            const implicit = [...members].filter(file => !links.has(file.path));
            const order = [...listed.map(entry => entry.file), ...implicit];
            const declared = fm['Media Type'];
            for (const file of order) {
                const kind = eligiblePlaylistTitle(app, file, folder)?.medium;
                if (!kind || declared != null && (typeof declared !== 'string' || declared.trim().toLowerCase() !== kind)) throw changed();
            }
            // Remove deliberately leaves an authored Items row. Only the visible
            // members occupy move destinations. Keep all other slots in place.
            // An explicit sort still orders the full, current Items run.
            const moves = (file: TFile) => retry === 'order' || members.has(file);
            const targets = order.filter(moves);
            const fresh = {...cached, entries: targets.map((file, rank) => ({file, rank, done: app.metadataCache.getFileCache(file)?.frontmatter?.Status === 'Completed'}))}, files = change(fresh);
            if (!files || files.length === targets.length && files.every((file, i) => file === targets[i])) return text;
            const allowed = new Set(targets);
            if (files.length !== targets.length || files.some(file => !allowed.delete(file))) throw changed();
            let index = 0;
            const rows = order.map(slot => {
                const file = moves(slot) ? files[index++] : slot;
                return links.get(file.path) ?? file;
            });
            const next = retry === 'move' ? withMovedItems(text, listed, rows) : withItemsOrder(text, rows);
            verifyLinks = () => verifyOrderLinks(app, state.file, next, rows);
            verifyLinks();
            return next;
        };
        try {
            const medium = pageMedium(state.file, deps);
            const read = medium === 'book' ? deps.readBookFolders : medium === 'game' ? deps.readGameFolders : undefined;
            const revision = read?.().revision;
            const work = opened.movieOpening ? await requireMovieOpening(state.file, opened) : undefined;
            const current = () => {
                if (!deps.active() || (!published && !isCurrent()) || state.file.path !== path || app.vault.getFileByPath(path) !== state.file
                    || state.file.parent !== parent) throw changed();
                if (read?.().revision !== revision) throw new Error(playlistSourceChanged);
                const live = configuredGamePlaylistFolder(state.file, deps);
                if (folder === null || !sameMemberFolder(live, folder)) throw new Error(playlistSourceChanged);
                // The order write itself can advance the playlist stamp and redraw its header.
                if (published && work) {work.original(); checkCurrentMovieScope(app.vault, work.scope);}
                else work?.unchanged();
                if (published) opened.tvPage?.forward();
                else opened.tvPage?.check();
            };
            const opening = deps.moveOpening ?? opened.workOpening;
            const review = opening && await opening;
            if (review === null) throw changed();
            if (read) checkPageSource(state.file, deps, review?.before ?? await app.vault.adapter.read(path));
            current();
            opened.checkOrderMembers?.();
            const snapshot = playlistState(app, state.file, folder), members = snapshot.entries.map(entry => entry.file);
            const drawn = new Set(state.entries.map(entry => entry.file));
            if (members.some(file => !drawn.has(file) || (work && !isScopedMovieChild(file, work.scope)))) throw changed();
            peers = reviewOrderMembers(app, snapshot, members,
                file => folder ? readScopedBookBytes(app.vault, file) : app.vault.adapter.read(file.path), current);
            await peers.verify();
            const verifyPublished = async (expected: string) => {
                published = true;
                try {
                    if (!peers || !verifyLinks) throw changed();
                    await peers.verify();
                    current();
                    if (await app.vault.adapter.read(path) !== expected) throw changed();
                    peers.check();
                    verifyLinks();
                } catch (error) {
                    // The host cancels a late receipt on unload. Do not start recovery in a retired runtime.
                    if (deps.active()) throw error;
                }
            };
            if (work) {
                const next = apply(work.before);
                if (work.before === next) return;
                await savePlaylistChange(opened, label, {file: state.file, path, before: work.before, after: next, receipt: work.original,
                    verifyPublished: () => verifyPublished(next),
                    validate: current => {
                        work.unchanged();
                        if (!isCurrent() || apply(current) !== next) throw new Error('Library: playlist order changed');
                    }});
                return;
            }
            const unconfirmed = (cause: unknown) => Object.assign(new Error('Library: could not confirm the save · check ' + path, {cause}), {hasPartialWrites: true});
            try {
                await app.vault.process(state.file, before => {
                    if (!deps.active()) return before;
                    if (!isCurrent()) {deps.staleSelection?.(); return before;}
                    if (review && before !== review.before) throw staleMove;
                    review?.check();
                    const after = apply(before);
                    if (before !== after) offered = {before, after};
                    return after;
                });
            } catch (error) {
                if (offered) throw unconfirmed(error);
                throw error;
            }
            if (!offered || !deps.active()) return;
            const {before, after} = offered;
            const restore = async (recovering: boolean) => {
                const refused = () => new Error(`${state.title} changed · ${retry} it again`);
                const owns = () => deps.active() && state.file.path === path && app.vault.getFileByPath(path) === state.file
                    && (!recovering && !folder || state.file.parent === parent)
                    && (!folder || !!parent && app.vault.getFolderByPath(parent.path) === parent && app.vault.getFolderByPath(folder.path) === folder.folder);
                if (recovering && (!owns() || await app.vault.adapter.read(path) !== after)) throw refused();
                if (!owns()) throw refused();
                let exact = false;
                await app.vault.process(state.file, text => {
                    if (!owns() || text !== after) throw refused();
                    opened.tvPage?.original();
                    if (opened.tvPage || folder) checkHubEditors(app, state.file, text);
                    exact = true;
                    return before;
                });
                if (!exact) throw refused();
            };
            try {
                await verifyPublished(after);
                if (!deps.active()) return;
                current();
            } catch (error) {
                try {await restore(true);}
                catch (rollback) {throw unconfirmed(new AggregateError([error, rollback], 'Playlist order recovery failed', {cause: error}));}
                throw error;
            }
            // A successful write may already have retired the initiating header.
            undoToast(label, () => restore(false));
        } catch (error) {
            if (deps.active() && !offered && !published && !isCurrent() && !(error instanceof Error && ('hasPartialWrites' in error || 'uncertainPaths' in error))) {
                deps.staleSelection?.();
            } else if (deps.active() && (offered || isCurrent() || error instanceof Error && ('hasPartialWrites' in error || 'uncertainPaths' in error))) new Notice(error === badOrder && badOrder ? 'Check the links under Items before reordering this playlist.'
                : error === staleMove ? staleMove.message : playlistSaveFailure(error, failure));
        } finally {peers?.close();}
    });
}
export async function orderPlaylist(state: PlaylistState, which: PlaylistOrder, deps: PlaylistPageDeps, isCurrent: () => boolean = () => true): Promise<void> {
    await writeOrder(state, fresh => playlistSorts(deps.app, fresh)[which], `${state.title} · ${playlistOrderLabel(state, which)}`, deps, 'order', "Couldn't reorder that · try again", isCurrent);
}

export function canCompletePlaylist(state: PlaylistState, page: PlaylistActionDeps): boolean {
    try {
        if (!editablePlaylist(page, 'complete') || isPlaylistTrackingPath(state.file.path) || playlistPageIssue(state.file, page)) return false;
        if (!isCustomPlaylist(state.file, page)) return productionTarget(state.file);
        capturePlaylistWrite(state.file, page);
        return sameMemberFolder(configuredGamePlaylistFolder(state.file, page), state.memberFolder);
    } catch {return false;}
}

export async function setPlaylistCompleted(state: PlaylistState, done: boolean, deps: PlaylistPageDeps, isCurrent: () => boolean): Promise<void> {
    const {app} = deps, {file} = state, path = file.path;
    const opened = openPlaylistAction(state, deps);
    const parent = file.parent, medium = pageMedium(file, deps), read = medium ? pageReader(medium, deps) : undefined;
    const revision = read?.().revision;
    const check = () => {
        if (file.parent !== parent || read?.().revision !== revision || !sameMemberFolder(configuredGamePlaylistFolder(file, deps), state.memberFolder)) throw new Error(playlistSourceChanged);
        if (!deps.active() || !isCurrent() || !canCompletePlaylist(state, opened) || file.path !== path || app.vault.getFileByPath(path) !== file) throw new Error(playlistChanged);
    };
    check();
    await withPlaylistItemsLock(app, path, async () => {
        const work = opened.movieOpening ? await requireMovieOpening(file, opened) : undefined;
        const reviewed = await opened.workOpening;
        if (reviewed === null) throw new Error(playlistSourceChanged);
        reviewed?.check();
        const before = work?.before ?? reviewed?.before ?? await app.vault.adapter.read(path);
        check();
        const {fm, body} = requireWorkPlaylist(before, path);
        checkPageSource(file, deps, before);
        const today = new Date();
        const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        const after = preserveMediaFrontmatter(before, {...fm,
            'Playlist Completed': done, 'Playlist Completed Date': done ? date : undefined,
        }, body);
        await savePlaylistChange(opened, `${state.title} · ${done ? 'Complete' : 'Not complete'}`, {file, path, before, after, receipt: work?.original, validate: current => {
            check();
            reviewed?.check();
            checkPageSource(file, deps, current);
        }});
    });
}

export const titleOf = (app: App, f: TFile) => String(app.metadataCache.getFileCache(f)?.frontmatter?.Title ?? f.basename).replace(/\s*\(\d{4}\)$/u, '');
type SourceDeps = Pick<PlaylistPageDeps, 'app' | 'readMovieFolders' | 'readGameFolders' | 'readBookFolders'>;
export function playlistAddMedium(file: TFile, read?: () => MediaFolderRevision, fm?: Record<string, unknown>): Medium | '' {
    return playlistFolderMedium(file.path, read, fm) ?? '';
}
function pageMedium(file: TFile, deps: SourceDeps, fm: Record<string, unknown> = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) {
    const read = deps.readMovieFolders ?? (playlistFolderMedium(file.path, undefined, fm) ? undefined : deps.readBookFolders ?? deps.readGameFolders);
    return playlistAddMedium(file, read, fm);
}
function pageReader(medium: Medium, deps: SourceDeps) {
    return medium === 'book' ? deps.readBookFolders : medium === 'game' ? deps.readGameFolders : deps.readMovieFolders;
}

/** Renderers may prefilter with cache fields. Forward writes must pass the actual note bytes. */
export function playlistPageIssue(file: TFile, deps: SourceDeps, text?: string, backlinkPaths?: Iterable<string>, verified?: () => Record<string, unknown>): string | undefined {
    const {app} = deps, {path} = file;
    try {
        const cached = app.metadataCache.getFileCache(file)?.frontmatter ?? verified?.() ?? {};
        const fm = text === undefined ? cached : requireWorkPlaylist(text, path).fm;
        const medium = pageMedium(file, deps, cached);
        if (!medium) {
            // A displaced custom directory can explain its previous assignment, never authorize a write.
            const declared = String(fm['Media Type'] ?? '').trim().toLowerCase();
            if (declared === 'book' || declared === 'game' || declared === 'movie' || declared === 'tv') {
                const root = playlistSourceRoot(declared, pageReader(declared, deps));
                return playlistSourceIssue({medium: declared, root, path, fm, text}) ?? playlistSourceUnclear;
            }
            return playlistSourceUnclear;
        }
        const read = pageReader(medium, deps);
        const root = playlistSourceRoot(medium, read);
        if (read) {
            const selected = playlistFolder(app, medium, read);
            if (selected === null) return playlistSourceIssue({medium, root: null, path, fm, text}) ?? playlistSourceChanged;
            if (selected) {
                const directory = path.slice(0, path.lastIndexOf('/'));
                if (!file.parent || (directory === selected.path + '/Playlists' && file.parent.parent !== selected.folder)
                    || file.parent.path !== directory
                    || app.vault.getFolderByPath(directory) !== file.parent || app.vault.getFileByPath(path) !== file
                    || path !== directory + '/' + file.name || !canLinkMoviePlaylistFile(file)) return playlistSourceChanged;
            }
        }
        // Older hosts with no settings capability keep generic legacy membership semantics.
        if (!read && !('Playlist Source Folder' in fm) && !text?.includes('```base')) return;
        return playlistSourceIssue({medium, root, path, fm, text, app, file, backlinkPaths});
    } catch {return playlistSourceChanged;}
}
function checkPageSource(file: TFile, deps: SourceDeps, text: string) {
    const issue = playlistPageIssue(file, deps, text);
    if (issue) throw new Error(playlistSourceChanged);
}

export function configuredGamePlaylistFolder(file: TFile, deps: SourceDeps): PlaylistMemberFolder | undefined {
    const medium = pageMedium(file, deps);
    if (!medium) return null;
    const read = pageReader(medium, deps);
    // Displaced lists retain legacy read-only navigation. Movie edits have a separate live scope.
    if (medium === 'movie' && file.path.startsWith(PLAYLIST_ROOTS.movie + '/')) return undefined;
    return read ? playlistFolder(deps.app, medium, read) : undefined;
}
export function canAddPlaylistTitles(file: TFile, deps: SourceDeps,
    verifiedMoviePlaylist?: () => Record<string, unknown>): boolean {
    if (playlistPageIssue(file, deps, undefined, undefined, verifiedMoviePlaylist)) return false;
    const medium = pageMedium(file, deps, deps.app.metadataCache.getFileCache(file)?.frontmatter ?? verifiedMoviePlaylist?.() ?? {});
    if (medium === 'tv') {
        try {return !!deps.readMovieFolders && tvPlaylistScope(deps.app, file, deps.readMovieFolders).current();}
        catch {return false;}
    }
    if (medium !== 'movie' && medium !== 'game' && medium !== 'book') return false;
    const read = medium === 'movie' ? deps.readMovieFolders : medium === 'game' ? deps.readGameFolders : deps.readBookFolders;
    if (!read) return true;
    try {
        const {selection} = read();
        if (medium !== 'movie' && selection === undefined) return true;
        const folder = resolveMediaFolder(deps.app.vault, medium, selection);
        if (!('folder' in folder) || isResearchRunPath(folder.path)) return false;
        if (medium !== 'movie') return true;
        const fm = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? verifiedMoviePlaylist?.() ?? {};
        const directory = folder.path + '/Playlists';
        const legacy = directory === PLAYLIST_ROOTS.movie;
        return file.extension === 'md' && (legacy ? productionTarget(file) && file.path.startsWith(directory + '/')
            : file.path === directory + '/' + file.name && file.parent?.parent === folder.folder && file.parent.path === directory)
            && (fm['Media Type'] == null || String(fm['Media Type']).trim().toLowerCase() === 'movie')
            && !!file.parent && deps.app.vault.getFolderByPath(file.path.slice(0, file.path.lastIndexOf('/'))) === file.parent
            && deps.app.vault.getFileByPath(file.path) === file && !fm.jack_preview_of
            && !isResearchRunPath(file.path) && canLinkMoviePlaylistFile(file) && isWorkPlaylist(fm, file.path);
    }
    catch {return false;}
}
export function addPlaylistTitle(state: PlaylistState, deps: PlaylistPageDeps, origin?: () => boolean, created = false): void {
    const file = state.file, target = {file, path: file.path, origin, created};
    const failed = () => {if (deps.active() && origin?.() !== false) new Notice('Couldn’t open that · try again');};
    const medium = pageMedium(file, deps);
    const read = medium ? pageReader(medium, deps) : undefined;
    let host = deps;
    if (read) {
        try {
            const opening = read();
            const original = file.parent;
            const guarded = () => {
                const current = read();
                if (current.revision !== opening.revision || file.parent !== original) throw new Error(playlistSourceChanged);
                return current;
            };
            host = medium === 'book' ? {...deps, readBookFolders: guarded} : medium === 'game' ? {...deps, readGameFolders: guarded} : {...deps, readMovieFolders: guarded};
        } catch {failed(); return;}
    }
    void import('./playlist-add').then(m => m.addPlaylistTitle(state, host, target)).catch(failed);
}
export async function appendPlaylistTitle(file: TFile, playlist: TFile, deps: PlaylistPageDeps): Promise<void> {
    const m = await import('./playlist-add'); return m.appendPlaylistTitle(file, playlist, deps);
}
/** Verify a Work playlist from disk and keep a synchronous guard for the write callback. */
export async function reviewWorkPlaylist(app: App, file: TFile, path: string) {
    const changed = () => new Error('Library: the note changed; check again');
    const sameFile = () => file.path === path && app.vault.getFileByPath(path) === file;
    if (!sameFile() || isPlaylistTrackingPath(path) || file.name.toLowerCase() === 'resume_session.md') throw changed();
    const {mtime, ctime, size} = file.stat;
    const check = () => {
        if (!sameFile() || file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) {
            throw changed();
        }
    };
    const before = await app.vault.adapter.read(path);
    check();
    requireWorkPlaylist(before, path);
    return {before, check};
}

/** Removal changes membership only. The playlist's Items order is retained for a future re-add. */
async function reviewBookRemoval(file: TFile, path: string, playlist: TFile, playlistPath: string,
    deps: PlaylistPageDeps, readFolders: () => MediaFolderRevision, isCurrent: () => boolean,
) {
    const {app} = deps;
    const action = playlistMembershipAction(playlist, file);
    const verifyPlaylist = () => {
        if (isPlaylistTrackingPath(playlistPath) || playlist.path !== playlistPath || app.vault.getFileByPath(playlistPath) !== playlist) {
            throw new Error('Library: the playlist moved or was replaced');
        }
    };
    const verifyAction = () => {
        if (!isCurrent()) throw new Error('Library: this playlist action is no longer available');
        verifyPlaylist();
        if (!action.unchanged()) throw new Error('Library: the playlist membership changed; open the menu again');
    };
    verifyAction();
    const scope = captureBookFolderScope(app.vault, readFolders);
    const parent = playlist.parent;
    const opening = await reviewWorkPlaylist(app, playlist, playlistPath);
    checkPageSource(playlist, deps, opening.before);
    const note = await openBookFolderNote(app, file, path, scope, () => deps.active());
    return async (label: string) => {
        verifyAction();
        note.check();
        if (!memberships(app, file, note.frontmatter).includes(playlist)) return;
        const kept = toggledPlaylists(app, file, playlist, false, note.frontmatter);
        const verifyLinks = () => {
            verifyPlaylist();
            const current = toggledPlaylists(app, file, playlist, false, note.frontmatter);
            if (kept.length !== current.length || kept.some((link, i) => link !== current[i])) {
                throw new Error('Library: the playlist links changed; open it again');
            }
        };
        const after = playlistMembershipText(note.before, kept);
        let modified = false;
        const ref = app.vault.on('modify', changed => {if (changed === playlist) modified = true;});
        let undo: Awaited<ReturnType<typeof note.replace>>;
        try {
            const work = await reviewWorkPlaylist(app, playlist, playlistPath);
            const verifyForward = () => {
                verifyAction();
                work.check();
                opening.check();
                if (parent !== playlist.parent || opening.before !== work.before) throw new Error(playlistSourceChanged);
                checkPageSource(playlist, deps, work.before);
                if (modified) throw new Error('Library: the playlist changed; open it again');
            };
            verifyForward();
            undo = await note.replace(after, () => {
                verifyForward();
                verifyLinks();
                action.claim();
            });
        } finally {
            app.vault.offref(ref);
        }
        if (deps.active()) undoToast(label, async () => {
            const undone = await withPlaylistItemsLock(app, playlistPath, async () => {
                const checkUndo = () => {
                    if (!action.owns()) throw new Error('Library: a newer playlist action prevents Undo');
                    verifyLinks();
                };
                checkUndo();
                await undo(checkUndo);
                return true;
            });
            if (!undone) throw Object.assign(new Error('Library: this playlist is being changed · try Undo again'), {retryableUndo: true});
        }, 'Undo', {active: () => deps.active()});
    };
}

async function reviewGameRemoval(file: TFile, path: string, playlist: TFile, playlistPath: string,
    deps: PlaylistPageDeps, isCurrent: () => boolean, scope?: GameCreationScope, checkRevision?: () => void,
) {
    const {app} = deps, {vault} = app;
    const action = playlistMembershipAction(playlist, file);
    const {gamePlaylistFrontmatter, reviewGameWorkPlaylist} = await import('./game-playlist-scope');
    const playlistTarget = {file: playlist, path: playlistPath}, target = {file, path};
    const review = await reviewGameWorkPlaylist(app, playlistTarget, scope, checkRevision);
    const {scopedGameFiles, guardedGameFiles} = await import('./game-folder-file');
    const files = scope ? scopedGameFiles(vault, scope) : guardedGameFiles(vault, current => {
        if (current.file.path !== current.path || vault.getFileByPath(current.path) !== current.file
            || !productionTarget(current.file) || isResearchRunPath(current.path)
            || current.file.name.toLowerCase() === 'resume_session.md') {
            throw new Error('Library: the Game moved or was replaced');
        }
    }, current => vault.adapter.read(current.path));
    const text = await files.read(target), frontmatter = gamePlaylistFrontmatter(text);
    if (text.includes('\uFFFD') || !(scope ? isScopedGameNote(frontmatter, scope.path) : eligiblePlaylistTitle(app, file, undefined, frontmatter)?.medium === 'game')) {
        throw new Error('Library: the note is no longer a Game');
    }
    review.forward();
    await review.verify();
    // Items are a read-only peer on Remove. Watch it across the exact membership write.
    const withReviewedPlaylist = async <T>(write: (check: () => void) => Promise<T>) => {
        let modified = false;
        const ref = vault.on('modify', changed => {if (changed === playlist) modified = true;});
        const check = () => {
            if (modified) throw new Error('Library: the playlist changed; open it again');
            review.unchanged();
        };
        try {
            await review.verify();
            check();
            return await write(check);
        } finally {vault.offref(ref);}
    };
    return async (label: string) => {
        const forward = () => {
            if (!isCurrent()) throw new Error('Library: this playlist action is no longer available');
            if (!action.unchanged()) throw new Error('Library: the playlist membership changed; open the menu again');
            review.forward();
        };
        forward();
        if (!memberships(app, file, frontmatter).includes(playlist)) return;
        const kept = toggledPlaylists(app, file, playlist, false, frontmatter);
        const after = playlistMembershipText(text, kept);
        try {
            await withReviewedPlaylist(check => files.publish(target, text, after, () => {
                forward();
                check();
                const current = toggledPlaylists(app, file, playlist, false, frontmatter);
                if (!memberships(app, file, frontmatter).includes(playlist) || kept.length !== current.length
                    || kept.some((link, index) => link !== current[index])) {
                    throw new Error('Library: the playlist links changed; open it again');
                }
                action.claim();
            }, 'save', () => new Error('Library: the Game changed; open the menu again')));
        } catch (error) {
            if (error instanceof Error && 'hasPartialWrites' in error) action.claim();
            throw error;
        }
        let available = true;
        const checkUndo = () => {
            if (!available || !action.owns() || !deps.active()) throw new Error('Library: session Undo is unavailable');
        };
        if (deps.active()) undoToast(label, async () => {
            const undone = await withPlaylistItemsLock(app, playlistPath, async () => {
                checkUndo();
                try {
                    await withReviewedPlaylist(check => files.publish(target, after, text, () => {
                        checkUndo();
                        check();
                    }, 'restore', () => new Error('Library: newer Game edits prevent Undo')));
                    available = false;
                } catch (error) {
                    if (error instanceof Error && 'hasPartialWrites' in error) available = false;
                    throw error;
                }
                return true;
            });
            if (!undone) throw Object.assign(new Error('Library: this playlist is being changed · try Undo again'), {retryableUndo: true});
        }, 'Undo', {active: () => deps.active()});
    };
}

/** A custom reorder handle: Obsidian has no reorder-list control. Every gesture has a native Menu equivalent. */
function sameMemberFolder(current?: PlaylistMemberFolder, drawn?: PlaylistMemberFolder): boolean {
    return current === drawn || Boolean(current && drawn && current.folder === drawn.folder && current.path === drawn.path
        && current.medium === drawn.medium && current.revision === drawn.revision);
}

/** A metadata event can retire a member while the previous list is still visible. */
export function playlistTarget(state: PlaylistState, file: TFile, deps: PlaylistPageDeps, current: () => boolean) {
    const {app} = deps, path = file.path, playlist = state.file, destination = playlist.path;
    return () => {
        if (!current() || !deps.active() || file.path !== path || playlist.path !== destination
            || app.vault.getFileByPath(destination) !== playlist || app.vault.getFileByPath(path) !== file
            || !(app.metadataCache.resolvedLinks[path]?.[destination] > 0)) return null;
        const folder = configuredGamePlaylistFolder(playlist, deps);
        const fields = app.metadataCache.getFileCache(playlist)?.frontmatter ?? {};
        return sameMemberFolder(folder, state.memberFolder) && !fields.jack_preview_of && isWorkPlaylist(fields, destination)
            && isPlaylistMember(app, playlist, file, folder, undefined, fields) ? file : null;
    };
}

// Menus live outside the header DOM. Retire only this render's own open menu.
export function playlistMenuOwner(scope: Component) {
    let open: Menu | undefined;
    const close = () => {
        const prior = open;
        open = undefined;
        prior?.hide?.();
    };
    scope.register(close);
    return {close, create() {
        close();
        const menu = new Menu();
        open = menu;
        menu.onHide?.(() => {if (open === menu) open = undefined;});
        return menu;
    }};
}

// AutoHeader keeps this host through metadata redraws and replaces it on navigation.
const expandedPlaylists = new WeakMap<HTMLElement, TFile>();
export function mountPlaylistList(root: HTMLElement, state: PlaylistState, scope: Component, deps: PlaylistPageDeps, owner = root): void {
    const {app} = deps;
    if (!state.total || playlistPageIssue(state.file, deps)) return;
    const page = bindPlaylistPage(state.file, deps);
    const host = root.createDiv({cls: 'library-playlist'}), head = host.createDiv({cls: 'library-playlist-count'});
    const count = head.createSpan({cls: 'lhm-count'});
    const order = state.total > 1 ? currentPlaylistOrder(state, playlistSorts(app, state)) : undefined;
    const orderLabel = order === 'custom' ? 'Manual order' : order ? playlistOrderLabel(state, order) : '';
    const list = host.createDiv({cls: 'library-playlist-rows'});
    const pane = owner.closest<HTMLElement>('.library-auto-header') ?? owner;
    const menus = playlistMenuOwner(scope);
    const visitKey = 'playlist:' + state.file.path;
    let expanded = expandedPlaylists.get(pane) === state.file, busy = false, disposed = false, cancelDrag = () => {};
    scope.register(() => {disposed = true; cancelDrag();});
    const playlistPath = state.file.path;
    const remove = (file: TFile, review?: Promise<(label: string) => Promise<void>>) => {
        const {file: playlist} = state;
        if (disposed) {deps.staleSelection?.(); return;}
        if (busy || isPlaylistTrackingPath(file.path) || isPlaylistTrackingPath(playlist.path) || writingOrder(app, playlist)) return;
        if (!review && (app.vault.getFileByPath(playlist.path) !== playlist || app.vault.getFileByPath(file.path) !== file)) return;
        void withPlaylistItemsLock(app, review ? playlistPath : playlist.path, async () => {
            busy = true;
            try {
                if (!sameMemberFolder(configuredGamePlaylistFolder(playlist, deps), state.memberFolder)) throw new Error(playlistSourceChanged);
                const label = `${titleOf(app, file)} · out of ${state.title}`;
                if (review) await (await review)(label);
                else {
                    if (deps.readBookFolders && isScopedBookNote(app.metadataCache.getFileCache(file)?.frontmatter ?? {})) {
                        throw new Error('Library: the title changed; open the menu again');
                    }
                    await deps.edits.edit(file, {Playlists: toggledPlaylists(app, file, playlist, false)}, label);
                }
            } catch (error) {
                if (error instanceof Error && ('uncertainPaths' in error || 'hasPartialWrites' in error) && deps.active()) new Notice(error.message);
                else if (!disposed) new Notice(playlistSaveFailure(error, "Couldn't change that · try again"));
                else deps.staleSelection?.();
            } finally {busy = false;}
        });
    };
    const openMove = (): OrderAction => {
        const opened = openPlaylistAction(state, page);
        // A newly appended row can still be missing from the backlink index.
        // Pin the original bytes on pointer-down or menu open, as Movies already do.
        if (opened.movieOpening || opened.workOpening || state.total < 2) return opened;
        return {...opened, moveOpening: reviewWorkPlaylist(app, state.file, playlistPath).catch(() => null)};
    };
    const move = async (file: TFile, to: number, opened: OrderAction) => {
        if (disposed) {deps.staleSelection?.(); return;}
        if (busy || isPlaylistTrackingPath(file.path) || isPlaylistTrackingPath(state.file.path) || writingOrder(app, state.file) || app.vault.getFileByPath(state.file.path) !== state.file || app.vault.getFileByPath(file.path) !== file) return;
        await writeOrder(state, fresh => {
            if (fresh.total !== state.total || fresh.entries.length !== state.entries.length || fresh.entries.some((entry, i) => entry.file !== state.entries[i].file)) {new Notice(playlistChanged); return null;}
            const files = fresh.entries.map(e => e.file), from = files.indexOf(file);
            if (from === to || from < 0 || to < 0 || to >= files.length) return files;
            files.splice(from, 1); files.splice(to, 0, file); return files;
        }, `${titleOf(app, file)} → position ${to + 1}`, opened, 'move', "Couldn't move that · try again", () => !disposed);
    };
    function handleMenu(file: TFile, path: string, book: boolean, handle: HTMLElement, movie?: MovieOffer): void {
        if (disposed || !deps.active() || !list.contains(handle) || !editablePlaylist(page)) return;
        const opened = openMove();
        const index = state.entries.findIndex(e => e.file === file), menu = menus.create();
        if (index > 0) {menu.addItem(i => i.setTitle('Move to top').setIcon('arrow-up-to-line').onClick(() => {void move(file, 0, opened);})); menu.addItem(i => i.setTitle('Move up').setIcon('arrow-up').onClick(() => {void move(file, index - 1, opened);}));}
        if (index < state.total - 1) menu.addItem(i => i.setTitle('Move down').setIcon('arrow-down').onClick(() => {void move(file, index + 1, opened);}));
        const readFolders = deps.readBookFolders, readGames = deps.readGameFolders;
        const medium = pageMedium(state.file, deps), game = medium === 'game';
        const isCurrent = () => !disposed && deps.active() && list.contains(handle) && editablePlaylist(opened)
            && sameMemberFolder(configuredGamePlaylistFolder(state.file, deps), state.memberFolder);
        const refused = (error: unknown) => () => {throw error;};
        // Snapshot at menu open, before the user picks Remove. A failed review stays on its route.
        let review: Promise<(label: string) => Promise<void>> | undefined;
        if (opened.tvPage && deps.readMovieFolders) {
            const read = deps.readMovieFolders, tv = opened.tvPage;
            const before = tv.review();
            const show = app.vault.adapter.read(path);
            review = Promise.all([import('./playlist-add'), before, show]).then(async ([api, listBytes, showBytes]) => {
                tv.check();
                if (!isCurrent() || file.path !== path) throw new Error('Library: the show changed');
                const offer = await api.reviewTvMembership(app, state.file, file, read, () => deps.active(), showBytes, listBytes);
                return async (label: string) => {
                    if (!isCurrent()) throw new Error('Library: the playlist changed');
                    const result = await offer.apply('remove', true);
                    if (result && deps.active()) undoToast(label, result.undo);
                };
            }).catch(refused);
        } else if (movie) {
            review = reviewMovieRemoval(movie, state.file, opened, isCurrent).catch(refused);
        } else if (game) {
            try {
                const opening = readGames?.();
                const readPinnedGames = readGames && (() => {
                    const current = readGames();
                    if (current.revision !== opening?.revision
                        || (current.selection === undefined) !== (opening?.selection === undefined)) {
                        throw new Error('Library: selected Game folder settings changed');
                    }
                    return current;
                });
                const gameScope = readPinnedGames && opening?.selection !== undefined
                    ? captureGameCreationScope(app.vault, readPinnedGames) : undefined;
                review = reviewGameRemoval(file, path, state.file, playlistPath, deps, isCurrent, gameScope,
                    gameScope ? undefined : readPinnedGames).catch(refused);
            } catch (error) {review = Promise.resolve(refused(error));}
        } else if (readFolders && (medium === 'book' || book || isScopedBookNote(app.metadataCache.getFileCache(file)?.frontmatter ?? {}))) {
            review = reviewBookRemoval(file, path, state.file, playlistPath, deps, readFolders, isCurrent).catch(refused);
        }
        if (review || !page.moviePage) {
            if (state.total > 1) menu.addSeparator();
            menu.addItem(i => i.setTitle('Remove from playlist').setIcon('list-minus').onClick(() => remove(file, review)));
        }
        const r = handle.getBoundingClientRect(); menu.showAtPosition({x: r.left, y: r.bottom}, handle.ownerDocument);
    }
    const draw = () => {
        const started = performance.now();
        menus.close(); cancelDrag(); list.empty();
        const nextIndex = state.entries.findIndex(e => e.file === state.next), start = expanded || state.total <= 30 ? 0 : Math.max(0, Math.min(state.total - 30, nextIndex - 2));
        const gameFolder = configuredGamePlaylistFolder(state.file, deps);
        const entries = expanded ? state.entries : state.entries.slice(start, start + 30);
        const range = entries.length < state.total ? `${start + 1}–${start + entries.length} of ${state.total}`
            : `${state.total} ${state.total === 1 ? 'title' : 'titles'}`;
        count.setText(orderLabel ? `${range} · ${orderLabel}` : range);
        for (const entry of entries) {
            const file = entry.file, fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {}, medium = playlistMemberMedium(fm, file, gameFolder), title = titleOf(app, file);
            const path = file.path, book = Boolean(deps.readBookFolders && isScopedBookNote(fm));
            const row = list.createDiv({cls: 'library-playlist-row', attr: {'data-path': path}});
            row.draggable = false; row.addEventListener('dragstart', event => event.preventDefault());
            const target = playlistTarget(state, file, deps, () => !disposed && row.isConnected && list.contains(row));
            const open = (event: MouseEvent) => {
                const member = target();
                if (member) openCollectionItem(app, member, row, visitKey, event.metaKey || event.ctrlKey, expanded);
            };
            row.addEventListener('click', event => {if (!(event.target as Element).closest('a,button')) open(event);});
            const link = row.createEl('a', {cls: 'library-playlist-link', attr: {href: file.path}});
            link.addEventListener('click', event => {event.preventDefault(); open(event);});
            attachFileMenu(app, row, target);
            const cover = link.createDiv({cls: 'library-playlist-cover'}), fallback = () => {cover.empty(); setIcon(cover, medium === 'movie' ? 'film' : medium === 'tv' ? 'tv' : medium === 'book' ? 'book-open' : 'gamepad-2');}, src = deps.cover(file);
            if (src) cover.createEl('img', {attr: {src, alt: '', loading: 'lazy', decoding: 'async'}}).addEventListener('error', fallback, {once: true}); else fallback();
            const copy = link.createDiv({cls: 'library-playlist-copy'}), name = copy.createDiv({cls: 'library-playlist-title', text: title}), year = String(fm.Year ?? fm['Publish Year'] ?? fm['Release Year'] ?? '');
            if (year) name.createSpan({cls: 'library-playlist-year', text: ' ' + year});
            const meta = copy.createDiv({cls: 'library-playlist-meta'}), signals = posterSignals(fm, medium); paintRowGlyphs(meta, signals);
            const runtime = deps.runtime(fm.Runtime);
            if (file === state.next) {meta.createSpan({cls: 'library-playlist-next', text: 'Next'}); if (runtime) meta.appendText(' · ');}
            meta.appendText(runtime);
            const word = entry.done ? signals.grade ? displayGrade(signals.grade) : medium === 'movie' || medium === 'tv' ? 'Watched' : medium === 'book' ? 'Read' : 'Finished' : signals.word;
            if (entry.done || ['Queue', 'Backlog', 'Watching', 'Reading', 'Playing'].includes(word)) {
                const pill = row.createSpan({cls: 'library-status library-status-' + (entry.done ? 'green' : signals.tone)});
                if (entry.done) setIcon(pill.createSpan({cls: 'library-playlist-check'}), 'check'); pill.createSpan({text: word});
            }
            if (!editablePlaylist(page)) continue;
            const movie = page.moviePage && memberships(app, file, fm).includes(state.file) ? page.moviePage.offer(file) : undefined;
            if (page.moviePage && !movie && !book && state.total < 2) continue;
            const handle = row.createEl('button', {cls: 'library-playlist-handle', attr: {type: 'button', 'aria-haspopup': 'menu'}});
            setIcon(handle.createSpan(), 'grip-vertical');
            handle.createSpan({cls: 'library-visually-hidden', text: `Actions for ${title}`});
            if (state.total > 1) handle.setAttribute('aria-description', 'Drag to reorder');
            handle.draggable = false;
            let suppressClick = false;
            handle.addEventListener('click', event => {event.stopPropagation(); if (suppressClick) {suppressClick = false; return;} handleMenu(file, path, book, handle, movie);});
            handle.addEventListener('pointerdown', event => {
                if (event.button !== 0 || busy || writingOrder(app, state.file) || disposed || !deps.active() || !editablePlaylist(page)) return;
                const opened = openMove();
                event.stopPropagation(); cancelDrag();
                const win = handle.ownerDocument.defaultView!, rows = [...list.querySelectorAll<HTMLElement>('.library-playlist-row')], origin = rows.indexOf(row), bounds = rows.map(r => r.getBoundingClientRect()), y = event.clientY, x = event.clientX;
                let active = false, ended = false, to = origin, timer = 0;
                let reduced = libraryMotionReduced(row), offset = 0;
                const follow = () => {
                    row.setCssProps({transform: `translateY(${offset}px) scale(${reduced ? 1 : 1.02})`});
                    rows.forEach((other, i) => {
                        if (i === origin) return;
                        const shift = origin < i && i <= to ? -bounds[origin].height : to <= i && i < origin ? bounds[origin].height : 0;
                        if (reduced) other.style.removeProperty('transform');
                        else other.setCssProps({transform: `translateY(${shift}px)`});
                        other.classList.toggle('is-drop-target', reduced && i === to);
                        other.classList.toggle('is-drop-after', reduced && i === to && to > origin);
                    });
                };
                const stopMotion = onLibraryMotionChange(row, value => {reduced = value; if (active) follow();});
                const lift = () => {active = true; row.addClass('is-dragging');};
                const clear = () => {
                    ended = true; stopMotion(); win.clearTimeout(timer); win.removeEventListener('pointermove', moving, true); win.removeEventListener('pointerup', end, true); win.removeEventListener('pointercancel', cancel, true); win.removeEventListener('keydown', key, true); handle.removeEventListener('lostpointercapture', cancel);
                    try {handle.releasePointerCapture(event.pointerId);} catch {/* Already released. */}
                    for (const r of rows) {r.classList.remove('is-dragging', 'is-drop-target', 'is-drop-after'); r.style.removeProperty('transform');}
                    cancelDrag = () => {};
                };
                const cancel = () => {if (ended) return; suppressClick = active; clear();};
                const key = (e: KeyboardEvent) => {if (e.key === 'Escape') {e.preventDefault(); cancel();}};
                const moving = (e: PointerEvent) => {
                    if (ended || e.pointerId !== event.pointerId) return;
                    if (!active && Math.hypot(e.clientX - x, e.clientY - y) > 8) {cancel(); return;}
                    if (!active) return; e.preventDefault();
                    const center = bounds[origin].top + bounds[origin].height / 2 + e.clientY - y;
                    to = bounds.reduce((best, r, i) => Math.abs(r.top + r.height / 2 - center) < Math.abs(bounds[best].top + bounds[best].height / 2 - center) ? i : best, origin);
                    offset = e.clientY - y; follow();
                };
                const end = (e: PointerEvent) => {if (ended || e.pointerId !== event.pointerId) return; const moved = active && Math.abs(e.clientY - y) >= 4; suppressClick = moved; const target = entries[to]?.rank; clear(); if (moved && target !== undefined) void move(file, target, opened);};
                cancelDrag = cancel;
                win.addEventListener('pointermove', moving, {capture: true, passive: false}); win.addEventListener('pointerup', end, true); win.addEventListener('pointercancel', cancel, true); win.addEventListener('keydown', key, true); handle.addEventListener('lostpointercapture', cancel);
                // Keep a stationary tap targeted at the menu button through pointerup.
                try {handle.setPointerCapture(event.pointerId);} catch {/* Synthetic clicks still open the menu; a real pointer captures. */}
                if (event.pointerType === 'touch') timer = win.setTimeout(lift, 250); else {event.preventDefault(); lift();}
            });
        }
        performance.measure('library-playlist-draw', {start: started, detail: {path: state.file.path, total: state.total, count: entries.length}});
    };
    const setExpanded = (open: boolean) => {
        expanded = open;
        if (open) expandedPlaylists.set(pane, state.file);
        else expandedPlaylists.delete(pane);
        draw();
    };
    const toggle = state.total > 30 ? seeAll(head, state.total, setExpanded) : undefined;
    const showExpanded = () => {
        if (!toggle) return;
        toggle.setText('Show less');
        toggle.setAttr('aria-expanded', 'true');
    };
    if (expanded) showExpanded();
    draw();
    scope.register(restoreCollection(app, host, visitKey, (target, wasExpanded) => {
        if (disposed || !deps.active() || !state.entries.some(entry => entry.file === target)) return;
        if (wasExpanded && !expanded && toggle) {setExpanded(true); showExpanded();}
        return [...list.querySelectorAll<HTMLElement>('.library-playlist-row')].find(row => row.dataset.path === target.path);
    }));
}

/** A member edit invalidates this model even though the playlist note's bytes didn't change. */
export function watchPlaylist(app: App, file: TFile, scope: Component, redraw: () => PlaylistState | void,
    readGameFolders?: PlaylistPageDeps['readGameFolders'], readBookFolders?: PlaylistPageDeps['readBookFolders'], initial?: PlaylistState, readMovieFolders?: PlaylistPageDeps['readMovieFolders']): () => void {
    let timer = 0, disposed = false;
    // Consume only this pane's synchronous draw. Retain paths for invalidation,
    // never the rendered state as evidence for an edit or a later draw.
    const memberPaths = (drawn: PlaylistState | void) => {
        const folder = configuredGamePlaylistFolder(file, {app, readGameFolders, readBookFolders, readMovieFolders}), prior = drawn?.memberFolder;
        const sameFolder = sameMemberFolder(folder, prior);
        const current = drawn && drawn.file === file && sameFolder && app.vault.getFileByPath(file.path) === file
            && drawn.entries.every(({file: member}) => !isPlaylistTrackingPath(member.path)
                && app.vault.getFileByPath(member.path) === member && app.metadataCache.resolvedLinks?.[member.path]?.[file.path] > 0);
        return new Set((current ? drawn : playlistState(app, file, folder)).entries.map(e => e.file.path));
    };
    let members = memberPaths(initial);
    const update = () => {
        if (disposed) return;
        const drawn = redraw();
        if (!disposed) members = memberPaths(drawn);
    };
    const changed = (changed: TFile) => {
        if (disposed || isPlaylistTrackingPath(changed.path)) return;
        if (changed.path !== file.path && !members.has(changed.path) && !(app.metadataCache.resolvedLinks[changed.path]?.[file.path] > 0)) return;
        window.clearTimeout(timer); timer = window.setTimeout(update, 200);
    };
    scope.registerEvent(app.metadataCache.on('changed', changed));
    // New memberships (including Undo of a removal) become visible only when their links have resolved.
    scope.registerEvent(app.metadataCache.on('resolve', changed));
    scope.register(() => {disposed = true; window.clearTimeout(timer);});
    return update;
}
