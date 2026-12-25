import {editorsAgree, UNSAVED_EDITOR} from './editor-write-guard';
import {Notice, type App, type DataWriteOptions, type TFile} from 'obsidian';
import {commandContext} from './command-context';
import type {TemplaterCompat} from './templater-compat';
import {bookProviderIdentities} from './book-provider-identities';
import {checkHubEditors} from './native-hub-write';
import {tvPlaylistScope, tvPlaylistShow} from './playlist-tv-scope';
import {PlaylistAddPicker, TvPlaylistAddPicker} from './playlist-add-picker';
import {ProductionEdits, productionTarget} from './production-edits';
import {memberships} from './production-playlists';
import {playlistMembershipUpdate} from './playlist-add-membership';
import {currentItemsOrder, eligiblePlaylistTitle, isPlaylistTrackingPath, linksPlaylist, playlistState, playlistTitleRoot, requireWorkPlaylist, withItemsOrder, type ItemsEntry, type PlaylistState} from './playlist-model';
import {reviewOrderMembers, verifyOrderLinks} from './playlist-order-review';
import {isScopedMovieChild} from './movie-note-eligibility';
import {withoutBom} from './note-bom';
import {playlistMembershipText, splitMediaFrontmatter} from './media-frontmatter';
import {undoToast} from './undo-toast';
import {captureBookFolderScope, checkCurrentBookFolder, checkOriginalBookFolder, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {readBookCandidateFrontmatter, readScopedBookBytes} from './book-folder-replacement';
import {scanScopedBooks} from './book-folder-scan';
import {canAddPlaylistTitles, playlistAddMedium, reviewWorkPlaylist, titleOf, withPlaylistItemsLock, type PlaylistAddHandoff, type PlaylistGameCreation, type PlaylistPageDeps} from './playlist-page';
import {LEGACY_MEDIA_FOLDERS, captureGameCreationScope, type MediaFolderRevision} from './media-folders';
import {assertPlaylistSource, playlistSourceChanged} from './playlist-source';
import {captureJoinDirectory, gamePlaylistFrontmatter, reviewGamePlaylist, reviewGameWorkPlaylist, type GamePlaylistReview} from './game-playlist-scope';
import {scopedGameProviderId} from './game-note-eligibility';
import {playlistMembershipAction} from './playlist-membership-ownership';
import {moviePlaylistWriter, reviewMoviePlaylist, type MovieOffer} from './playlist-add-movie';
type MovieReview = Awaited<ReturnType<typeof reviewMoviePlaylist>>;
type TvReview = {list: ReturnType<typeof tvPlaylistScope>; show: ReturnType<typeof tvPlaylistShow>; before: string};
type JoinDeps = Pick<PlaylistPageDeps, 'app' | 'active'> & Partial<PlaylistPageDeps> & {bookReview?: Awaited<ReturnType<typeof reviewBookPlaylist>>; tv?: TvReview; movie?: {review: MovieReview; offer: MovieOffer}};
type AddOwner = {compat: Pick<TemplaterCompat, 'create'>; register(cleanup: () => void): unknown};
const addSheets = new WeakMap<AddOwner, Set<{close(): void}>>();
const addOperations = new WeakMap<PlaylistPageDeps['register'], Set<{dispose(): void}>>();

function openSet<K extends object, T>(sets: WeakMap<K, Set<T>>, key: K, register: AddOwner['register'], dispose: (item: T) => void): Set<T> {
    const existing = sets.get(key);
    if (existing) return existing;
    const opened = new Set<T>();
    register(() => {
        for (const item of opened) dispose(item);
        sets.delete(key);
    });
    sets.set(key, opened);
    return opened;
}
function playlistAddOperations(register: PlaylistPageDeps['register']) {
    return openSet(addOperations, register, register, item => item.dispose());
}
const addSheetUnavailable = () => new Notice('Couldn’t do that · add sheet unavailable');
/** The sheet set remains plugin-owned; its launch and disposal code loads only with playlist Add. */
export async function openPlaylistAdd(owner: AddOwner, active: () => boolean, medium: 'movie' | 'book' | 'game', playlist: PlaylistAddHandoff): Promise<void> {
    if (!active()) return;
    try {
        const tp = commandContext(await owner.compat.create('mediaAddLens', null), active);
        if (!active()) return;
        const entry = tp.user[medium + 'AddLens'];
        if (typeof entry !== 'function') {addSheetUnavailable(); return;}
        const sheet = await entry(tp, {playlist}) as {close?: unknown} | null;
        if (!sheet || typeof sheet !== 'object' || typeof sheet.close !== 'function') return;
        const owned = sheet as {close(): void};
        if (!active()) {owned.close(); return;}
        const sheets = openSet(addSheets, owner, cleanup => owner.register(cleanup), current => current.close());
        sheets.add(owned);
        const close = owned.close.bind(owned);
        owned.close = () => {sheets.delete(owned); close();};
    } catch {
        if (active()) addSheetUnavailable();
    }
}

const changeFailed = () => new Notice("Couldn't change that · try again");
const showUnconfirmed = (error: PlaylistWriteUnconfirmed) => undoToast(error.message);

export async function addPlaylistTitle(state: PlaylistState, host: PlaylistPageDeps,
    {file: playlist, path, origin, created}: {readonly created?: boolean; readonly file: TFile; readonly path: string; readonly origin?: () => boolean}): Promise<void> {
    if (origin?.() === false) return;
    if (!canAddPlaylistTitles(playlist, host)) {if (host.active()) changeFailed(); return;}
    const medium = joinMedium(playlist, host);
    const readGames = medium === 'game' ? host.readGameFolders : undefined;
    const opening = readGames?.();
    const gameScope = readGames && opening?.selection !== undefined ? captureGameCreationScope(host.app.vault, readGames) : undefined;
    const deps = {...host, active: () => {
        if (!host.active()) return false;
        if (!readGames || gameScope) return true;
        try {
            const current = readGames();
            return current.selection === undefined && current.revision === opening?.revision;
        } catch {return false;}
    }};
    const {app, register} = deps, title = state.title;
    const canSelect = () => {
        if (!deps.active() || origin?.() === false) return false;
        if (isSameFile(app, playlist, path)) return true;
        changeFailed();
        return false;
    };
    if (!canSelect()) return;
    const members = new Set(state.entries.map(e => e.file.path));
    if (medium === 'tv' && deps.readMovieFolders) {
        const read = deps.readMovieFolders, list = tvPlaylistScope(app, playlist, read);
        const before = await list.review();
        const offers = new Map<TFile, {path: string; text: string}>();
        for (const file of app.vault.getMarkdownFiles()) {
            if (!canSelect()) return;
            if (eligiblePlaylistTitle(app, file, list.folder)?.medium !== 'tv') continue;
            try {
                const show = tvPlaylistShow(app, list, file);
                const {text, fm} = await show.read();
                if (!linksPlaylist(app, file, fm, playlist)) offers.set(file, {path: show.path, text});
            } catch {list.check();} // Skip unrecognised or unreadable title notes.
        }
        if (!canSelect()) return;
        list.check();
        const owned = playlistAddOperations(register);
        const picker = new TvPlaylistAddPicker(app, [...offers.keys()].sort((a, b) => titleOf(app, a).localeCompare(titleOf(app, b))), title, file => {
            const offer = offers.get(file);
            if (!offer || !canSelect()) return;
            if (file.path !== offer.path || !list.current()) {changeFailed(); return;}
            void reviewTvMembership(app, playlist, file, read, deps.active, offer.text, before)
                .then(review => review.apply('add')).then(result => {
                    if (result && deps.active()) undoToast(result.label, quietAfterUnload(deps, result.undo));
                }).catch(error => {
                    if (!deps.active()) return;
                    if (error instanceof PlaylistWriteUnconfirmed) showUnconfirmed(error);
                    else changeFailed();
                });
        }, () => {owned.delete(picker);}, created);
        origin = undefined;
        owned.add(picker);
        try {picker.open();} catch (error) {picker.dispose(); throw error;}
        return;
    }
    if (medium !== 'movie' && medium !== 'book' && medium !== 'game') return;
    const scope = medium === 'book' && deps.readBookFolders ? captureBookFolderScope(app.vault, deps.readBookFolders) : undefined;
    const bookReview = medium === 'book' ? await reviewBookPlaylist(app, playlist, path, scope) : undefined;
    const joining = bookReview ? {...deps, bookReview} : deps;
    const movies = medium === 'movie' && deps.readMovieFolders ? await reviewMoviePlaylist(app, deps.readMovieFolders, playlist, path) : undefined;
    const movieOffers = new Map<TFile, MovieOffer>();
    if (movies) {
        if (!canSelect()) return;
        for (const file of app.vault.getMarkdownFiles()) {
            const offer = movies.offer(file);
            if (offer) movieOffers.set(file, offer);
        }
    }
    const games = gameScope ? await reviewGamePlaylist(app, gameScope, {file: playlist, path}) : undefined;
    const gameWork = games ?? (medium === 'game' ? await reviewGameWorkPlaylist(app, {file: playlist, path}) : undefined);
    const playlistOpening = movies?.before ?? bookReview?.before ?? gameWork?.before;
    const draftPeers = new Map<TFile,string>();
    const checkDrafts = () => {
        if (playlistOpening !== undefined && !editorsAgree(app,playlist,playlistOpening)) throw Error(UNSAVED_EDITOR);
        for (const [file,text] of draftPeers) if (!editorsAgree(app,file,text)) throw Error(UNSAVED_EDITOR);
    };
    const scopeActive = () => {
        if (!deps.active()) return false;
        try {checkDrafts(); bookReview?.check(); gameWork?.unchanged(); movies?.unchanged(); return true;}
        catch {return false;}
    };
    const checkScope = () => {
        if (!deps.active() || origin?.() === false) throw new PlaylistAddCancelled('Playlist Add cancelled');
        if (scope) checkCurrentBookFolder(app.vault, scope);
    };
    let scopedRows: Awaited<ReturnType<typeof scanScopedBooks>>['rows'] | undefined;
    if (scope) {
        // Fast local reads can otherwise occupy one task until the entire
        // collection has been parsed. Keep one verified scan across pauses.
        const pause = async () => {
            await new Promise<void>(resolve => window.setTimeout(resolve, 0));
            if (!canSelect()) throw new PlaylistAddCancelled('Playlist Add cancelled');
        };
        try {scopedRows = (await scanScopedBooks(app.vault, scope, checkScope, undefined, {size: 32, pause})).rows;}
        catch (error) {if (error instanceof PlaylistAddCancelled) return; throw error;}
        if (!canSelect()) return;
        checkScope();
    }
    if (games) {
        scopedRows = [];
        for (const file of app.vault.getMarkdownFiles().filter(games.files.admitted)) {
            if (!deps.active() || origin?.() === false) return;
            const path = file.path;
            const row = await games.readTitle({file, path});
            if (!row.eligible) continue;
            scopedRows.push({file, path, text: row.text, frontmatter: row.frontmatter});
        }
        await games.verify();
        if (!canSelect()) return;
    }
    const inPlaylist = games ? new Set(scopedRows?.filter(row => memberships(app, row.file, row.frontmatter).includes(playlist))
        .map(row => row.path)) : members;
    const files = (movies ? [...movieOffers.keys()] : scopedRows ? scopedRows.map(row => row.file) : app.vault.getMarkdownFiles().filter(f =>
        f.name !== 'RESUME_SESSION.md' && !isPlaylistTrackingPath(f.path) && eligiblePlaylistTitle(app, f)?.medium === medium
    )).filter(file => !inPlaylist.has(file.path)).sort((a, b) => titleOf(app, a).localeCompare(titleOf(app, b)));
    const reviewed = new Map(scopedRows?.map(({file, text}) => [file, text]));
    // Keep every claim until the picker has checked each file for conflicting aliases.
    const bookFiles: [string, TFile][] = [];
    const catalog = movies ? {ids: new Set([...movieOffers.values()].flatMap(offer => offer.ids)), active: scopeActive}
        : scopedRows ? {ids: new Set(scopedRows.flatMap(row => {
        if (!games) {
            const ids = bookProviderIdentities(row.frontmatter);
            for (const id of ids) bookFiles.push([id, row.file]);
            return ids;
        }
        const id = scopedGameProviderId(row.frontmatter['IGDB ID']);
        return id ? [id] : [];
    })), bookFiles, active: scopeActive} : undefined;
    const offeredPaths = new Map(files.map(file => [file, file.path]));
    const owned = playlistAddOperations(register);
    const picker = new PlaylistAddPicker(app, files, medium, deps.providers, title, file => {
        if (!canSelect()) return;
        if (!scopeActive()) {new Notice(playlistSourceChanged); return;}
        const titlePath = offeredPaths.get(file);
        if (!titlePath || !isSameFile(app, file, titlePath)) {changeFailed(); return;}
        const offer = movieOffers.get(file);
        const selected = movies && offer ? {...deps, movie: {review: movies, offer}} : joining;
        void appendPlaylistTitle(file, playlist, selected, path, titlePath, scope, reviewed.get(file), games).catch(error => {
            if (!deps.active()) return;
            if (error instanceof PlaylistWriteUnconfirmed) showUnconfirmed(error);
            else changeFailed();
        });
    }, pick => {
        if (!canSelect()) return;
        if (!scopeActive()) {new Notice(playlistSourceChanged); return;}
        let added = false;
        const openRemote = async () => {
            draftPeers.clear();
            if (playlistOpening !== undefined) {
                const related = new Set([...state.entries.map(entry=>entry.file), ...currentItemsOrder(app,playlist,playlistOpening).map(entry=>entry.file)]);
                for (const peer of related) {
                    if (peer !== playlist) draftPeers.set(peer,await app.vault.adapter.read(peer.path));
                }
                checkDrafts();
            }
            if (!scopeActive()) throw Error(NOTE_CHANGED);
            await deps.openAdd(medium, {title, pick, ...(scope ? {bookScope: scope} : {}),
            ...(movies ? {verifyMoviePlaylist: async () => {checkDrafts(); const verify = await movies.verify(); checkDrafts(); return verify;}, active: scopeActive,
                movieWriter: moviePlaylistWriter(deps, movies, async (file, text) => {
                    if (!await waitForFrontmatter(app, file, deps) || !deps.active()) throw new Error(NOTE_CHANGED);
                    const offer = movies.offer(file);
                    if (!offer) throw new Error(NOTE_CHANGED);
                    const joined = await joinPlaylist(file, playlist, {...deps, movie: {review: movies, offer}}, path, offer.path, undefined, text);
                    if (!joined) throw new Error(NOTE_CHANGED);
                    if (deps.active()) undoToast(`${titleOf(app, file)} added to Library and to ${title}`, quietAfterUnload(deps, joined.undo));
                })} : {}),
            ...(games ? {gameScope: games.scope} : {}),
            ...(gameWork ? {active: scopeActive, verifyGamePlaylist: async () => {checkDrafts(); await gameWork.verify(); checkDrafts();}} : {}),
            ...(bookReview ? {verifyBookPlaylist: async () => {
                checkDrafts(); const verify = await bookReview.verify(); checkDrafts();
                return () => {checkDrafts(); verify();};
            }} : {}),
            added: async (file, created) => {
            if (movies || added || !deps.active()) return; added = true;
            await addNewPlaylistTitle(file, playlist, joining, path, title, scope, games, created);
            }});
        };
        void openRemote().catch(() => {if (deps.active()) addSheetUnavailable();});
    }, () => {owned.delete(picker);}, catalog);
    if (!canSelect()) {picker.dispose(); return;}
    // The header owns preparation only. From here the picker and any writes
    // it starts have their own plugin, file and folder guards.
    origin = undefined;
    owned.add(picker);
    try {picker.open();} catch (error) {picker.dispose(); throw error;}
}
class PlaylistAddCancelled extends Error {}
class PlaylistWriteUnconfirmed extends Error {
    constructor(paths: Iterable<string>, cause: unknown) {super(`Library: could not confirm the playlist change · check ${[...paths].join(', ')}`, {cause});}
}
interface ScopedPlaylistCheck {original(target?: TFile): void; forward(): void; checkWrite?(file: TFile, text: string): void;}

type PlaylistRecovery = {file: TFile; before: string; after?: string; trackOffer?: (offered: boolean) => void};
type PlaylistImages = {before: string; after: string};
const isSameFile = (app: App, file: TFile, path: string) => file.path === path && app.vault.getFileByPath(path) === file;
const NOTE_CHANGED = 'Library: the note changed; check again';
/** A toast outlives its runtime: after unload its Undo settles quietly with no write, as main's notification Undo does. */
const quietAfterUnload = (deps: Pick<PlaylistPageDeps, 'active'>, undo: () => Promise<void>) => async () => {if (deps.active()) return undo();};
function joinMedium(file: TFile, deps: JoinDeps) {
    return playlistAddMedium(file, deps.readMovieFolders ?? deps.readBookFolders ?? deps.readGameFolders,
        deps.app.metadataCache.getFileCache(file)?.frontmatter);
}

async function reviewBookPlaylist(app: App, file: TFile, path: string, scope?: BookFolderScope) {
    if (!scope && !productionTarget(file)) throw new Error(NOTE_CHANGED);
    const original = captureJoinDirectory(app, file, path, 'book', scope);
    const forward = () => {
        original();
        if (scope) checkCurrentBookFolder(app.vault, scope);
    };
    forward();
    const work = await reviewWorkPlaylist(app, file, path);
    const fm = requireWorkPlaylist(work.before, path).fm;
    const check = () => {
        forward();
        work.check();
        assertPlaylistSource({app, file, path, medium: 'book', root: scope?.path ?? LEGACY_MEDIA_FOLDERS.book, fm, text: work.before});
    };
    check();
    const verify = async () => {
        check();
        if (await app.vault.adapter.read(path) !== work.before) throw new Error(NOTE_CHANGED);
        check();
        return check;
    };
    return {...work, original, check, verify, file, path, scope};
}

/** The exact membership/order route writes only through process; reads retain their original identity. */
function playlistApp(app: App, active: () => boolean, recovery: () => PlaylistRecovery | undefined, identities: ReadonlyMap<TFile, string>, images: Map<TFile, PlaylistImages>, action: ReturnType<typeof playlistMembershipAction>, peerIsCurrent: () => boolean, scope: ScopedPlaylistCheck | undefined, rejectMissingCallback: boolean): App {
    const check = (file: TFile) => {
        const ownedRecovery = recovery()?.file === file;
        if (!active() && !ownedRecovery) throw new PlaylistAddCancelled('Playlist Add cancelled');
        if (ownedRecovery) scope?.original(file);
        else scope?.forward();
        const owned = ownedRecovery ? [[file, identities.get(file)]] as const : identities;
        for (const [target, path] of owned) if (!path || !isSameFile(app, target, path)) throw new Error('Library: newer edits prevent Undo');
    };
    const vault = new Proxy(app.vault, {get(target, key) {
        if (key === 'process') return async (file: TFile, change: (text: string) => string, options?: DataWriteOptions) => {
            const operation = recovery();
            let entered = false, offered: PlaylistImages | undefined, result: string;
            try {
                result = await target.process(file, text => {
                    entered = true;
                    check(file);
                    scope?.checkWrite?.(file, text);
                    if (!peerIsCurrent() || (operation && (operation.file !== file || text !== operation.before))) throw new Error(NOTE_CHANGED);
                    const after = change(text);
                    offered = {before: text, after};
                    if (!operation && scope && text !== after) action.claim();
                    if (!scope) {
                        if (!operation && !images.has(file)) {action.claim(); images.set(file, offered);}
                        operation?.trackOffer?.(true);
                    }
                    return after;
                }, options);
                if (scope && (!offered || result !== offered.after)) throw new PlaylistWriteUnconfirmed(identities.values(), undefined);
            } catch (error) {
                // A rejected reply can follow a complete write. Confirm the exact offered bytes,
                // including the BOM, before the paired writer decides whether to compensate.
                const path = identities.get(file);
                if (rejectMissingCallback && !entered) {
                    if (!operation) action.claim();
                    throw new PlaylistWriteUnconfirmed(identities.values(), error);
                }
                if (scope && offered && (!path || !isSameFile(app, file, path))) throw new PlaylistWriteUnconfirmed(identities.values(), error);
                if (offered === undefined || !path || !isSameFile(app, file, path)) throw error;
                const current = await target.adapter.read(path).catch(() => null);
                if (scope) {
                    // A failed acknowledgement does not establish who wrote matching bytes.
                    operation?.trackOffer?.(false);
                    if (isSameFile(app, file, path) && current === offered.before) throw error;
                    throw new PlaylistWriteUnconfirmed(identities.values(), error);
                }
                if (operation && current === operation.before && isSameFile(app, file, path)) operation.trackOffer?.(false);
                if (!isSameFile(app, file, path) || current !== offered.after) throw error;
                result = current;
            }
            if (offered) {
                if (scope) {
                    if (!operation && !images.has(file)) images.set(file, offered);
                    operation?.trackOffer?.(true);
                }
                if (operation) operation.after = offered.after;
            }
            return result;
        };
        return Reflect.get(target, key) as unknown;
    }});
    return new Proxy(app, {get(target, key) {return key === 'vault' ? vault : Reflect.get(target, key) as unknown;}});
}
/** Membership and the full Items order form one action, so every sorting fallback still appends the new title. */
export async function joinPlaylist(file: TFile, playlist: TFile, deps: JoinDeps, playlistPath = playlist.path, titlePath = file.path, bookScope?: BookFolderScope, reviewed?: string, game?: GamePlaylistReview): Promise<{label: string; undo: () => Promise<void>} | null> {
    const joined = await withPlaylistItemsLock(deps.app, playlistPath, () => joinLocked(file, playlist, deps, playlistPath, titlePath, bookScope, reviewed, game));
    if (joined === undefined) throw new Error(NOTE_CHANGED);
    return joined;
}
async function joinLocked(file: TFile, playlist: TFile, deps: JoinDeps, playlistPath: string, titlePath: string, bookScope?: BookFolderScope, reviewed?: string, game?: GamePlaylistReview): Promise<{label: string; undo: () => Promise<void>} | null> {
    if (!deps.active()) return null;
    const {app} = deps;
    const medium = joinMedium(playlist, deps), gamePlaylist = medium === 'game', bookPlaylist = medium === 'book';
    const movies = medium === 'movie' && deps.readMovieFolders
        ? deps.movie?.review ?? await reviewMoviePlaylist(app, deps.readMovieFolders, playlist, playlistPath) : undefined;
    const tv = deps.tv;
    if (medium === 'tv' && (!tv || tv.list.file !== playlist || tv.list.path !== playlistPath || tv.show.show !== file
        || tv.show.path !== titlePath || reviewed === undefined) || tv && medium !== 'tv') throw new Error(NOTE_CHANGED);
    const memberFolder = tv?.list.folder ?? bookScope ?? game?.scope ?? (movies ? {...movies.scope, medium: 'movie' as const} : undefined);
    if (!medium || playlistTitleRoot(titlePath, memberFolder) !== medium
        || (bookPlaylist && !bookScope && deps.readBookFolders?.().selection !== undefined)
        || (gamePlaylist && !game && deps.readGameFolders?.().selection !== undefined)) throw new Error(NOTE_CHANGED);
    const movie = deps.movie?.offer ?? movies?.offer(file);
    if (movies && (!movie || movies.list !== playlist || movies.path !== playlistPath || movie.file !== file || movie.path !== titlePath)) throw new Error(NOTE_CHANGED);
    if (movie && !movies) throw new Error(NOTE_CHANGED);
    const action = playlistMembershipAction(playlist, file);
    const originalLegacyTitle = () => {
        if (!isSameFile(app, file, titlePath) || !productionTarget(file) || file.name.toLowerCase() === 'resume_session.md') {
            throw new Error(NOTE_CHANGED);
        }
    };
    const bookWork = bookPlaylist ? deps.bookReview ?? await reviewBookPlaylist(app, playlist, playlistPath, bookScope) : undefined;
    if (bookWork && (bookWork.file !== playlist || bookWork.path !== playlistPath || bookWork.scope !== bookScope)) throw new Error(NOTE_CHANGED);
    if (deps.bookReview) await deps.bookReview.verify();
    const scope: ScopedPlaylistCheck | undefined = movie ?? (tv ? {
        original: (target?: TFile) => {
            if (target !== file) tv.list.original();
            if (target !== playlist) tv.show.original();
        },
        forward: tv.show.forward,
        checkWrite: (target: TFile, text: string) => checkHubEditors(app, target, text),
    } : bookScope ? {
        original: target => {checkOriginalBookFolder(app.vault, bookScope); if (target !== file) bookWork?.original();},
        forward: () => {checkCurrentBookFolder(app.vault, bookScope); bookWork?.original();},
    } : game ? {
        original: () => {game.original(); game.files.check({file, path: titlePath});},
        forward: () => {game.forward(); game.files.check({file, path: titlePath});},
    } : gamePlaylist || bookPlaylist ? {original: originalLegacyTitle, forward: originalLegacyTitle} : undefined);
    if (bookScope && (!bookPlaylist || !isScopedBookPath(titlePath, bookScope))) throw new Error(NOTE_CHANGED);
    if (game && (!gamePlaylist || game.target.file !== playlist || game.target.path !== playlistPath || reviewed === undefined)) throw new Error(NOTE_CHANGED);
    if (gamePlaylist && /[#^|[\]]/u.test(playlistPath)) throw new Error('Library: the playlist path cannot be written as an exact membership link');
    if (isPlaylistTrackingPath(playlistPath) || isPlaylistTrackingPath(titlePath)) throw new Error(NOTE_CHANGED);
    scope?.forward();
    if (!isSameFile(app, playlist, playlistPath) || !isSameFile(app, file, titlePath)) throw new Error(NOTE_CHANGED);
    const identities = new Map([[file, titlePath], [playlist, playlistPath]]), state = playlistState(app, playlist, memberFolder);
    if (!game && state.entries.some(entry => entry.file.path === file.path)) return null;
    const work = movies ?? game ?? (gamePlaylist ? await reviewGameWorkPlaylist(app, {file: playlist, path: playlistPath}) : undefined);
    await game?.verify();
    await movies?.verify();
    if (tv && await tv.list.review() !== tv.before) throw new Error(NOTE_CHANGED);
    const beforePlaylist = tv?.before ?? (work ?? bookWork)?.before ?? await app.vault.adapter.read(playlistPath);
    if (!deps.active()) return null;
    if (!isSameFile(app, file, titlePath) || !isSameFile(app, playlist, playlistPath)) throw new Error(NOTE_CHANGED);
    if (beforePlaylist.includes('\uFFFD')) throw new Error('Library: cannot safely edit this note’s text encoding');
    const playlistText = withoutBom(beforePlaylist);
    // The legacy Movie helper also accepts an Items-only document. Scoped pages require a Work note.
    const fields = scope || /^---\r?\n/u.test(playlistText) ? requireWorkPlaylist(playlistText, playlistPath).fm : undefined;
    if (!scope && medium === 'movie' && fields && ('Playlist Source Folder' in fields || playlistText.includes('```base'))) {
        assertPlaylistSource({app, file: playlist, path: playlistPath, root: LEGACY_MEDIA_FOLDERS.movie, medium, text: playlistText, fm: fields});
    }
    const declared = fields?.['Media Type'];
    if (declared != null && (typeof declared !== 'string' || declared.trim().toLowerCase() !== medium)) throw new Error(NOTE_CHANGED);
    const items: ItemsEntry[] = currentItemsOrder(app, playlist, playlistText);
    if (tv && items.some(entry => eligiblePlaylistTitle(app, entry.file, tv.list.folder)?.medium !== 'tv')) throw new Error(NOTE_CHANGED);
    if (items.some(entry => entry.link.startsWith('!'))) throw new Error(`Library: ${state.title} has an Items line that isn't just a link`);
    const indexed = new Set(items.map(entry => entry.file.path));
    const implicit = state.entries.filter(entry => !indexed.has(entry.file.path) && entry.file !== file).map(entry => entry.file);
    if (implicit.some(title => playlistTitleRoot(title.path, memberFolder) !== medium
        || (movies && !isScopedMovieChild(title, movies.scope)))) throw new Error(NOTE_CHANGED);
    const order = [...items, ...implicit];
    if (!indexed.has(file.path)) order.push(file);
    const bom = beforePlaylist.startsWith('\uFEFF') ? '\uFEFF' : '';
    const afterPlaylist = bom + withItemsOrder(playlistText, order);
    const verifyLinks = () => verifyOrderLinks(app, playlist, withoutBom(afterPlaylist), order);
    verifyLinks();
    const beforeTitle = await (game ? game.files.read({file, path: titlePath}) : movie || tv || gamePlaylist || (bookPlaylist && !bookScope) ? app.vault.adapter.read(titlePath)
        : bookScope ? readScopedBookBytes(app.vault, file) : app.vault.read(file));
    if (!deps.active()) return null;
    scope?.forward();
    if (beforeTitle.includes('\uFFFD')) throw new Error('Library: cannot safely edit this note’s text encoding');
    const readTitle = movie || tv ? (text: string) => splitMediaFrontmatter(text).fm : gamePlaylist ? gamePlaylistFrontmatter : readBookCandidateFrontmatter;
    const fm = scope ? readTitle(beforeTitle) : splitMediaFrontmatter(withoutBom(beforeTitle)).fm;
    movie?.checkTitle(fm);
    if (eligiblePlaylistTitle(app, file, memberFolder, fm)?.medium !== medium
        || (reviewed !== undefined && reviewed !== beforeTitle)) throw new Error(NOTE_CHANGED);
    // A standalone playlist join owns membership, not the newly created title or JPEG.
    // Check both editors before its first write and inside each atomic transform.
    const protectPoster = reviewed !== undefined && typeof fm.display_cover === 'string'
        && /(?:^|\/)Artwork\/[^/]+\.jpg$/u.test(fm.display_cover);
    const protectPeers = protectPoster || gamePlaylist && !game;
    const checkEditor = (target:TFile,text:string) => {
        if (protectPeers && !editorsAgree(app,target,text)) throw Error(UNSAVED_EDITOR);
    };
    checkEditor(file,beforeTitle); checkEditor(playlist,beforePlaylist);
    if (scope && protectPeers) scope.checkWrite = checkEditor;
    const Playlists = playlistMembershipUpdate(app, file, playlist, fm, 'add');
    if (!Playlists) return null;
    // After unload, owned recovery is honoured only for a rollback (cancellation, or an Undo compensating its own first step);
    // any other write, including a toast Undo, is refused like main's disposed edit session.
    let recovery: PlaylistRecovery | undefined, rollback = false;
    const stillOwnsAction = action.owns;
    let peerIsCurrent: (() => boolean) | undefined;
    const images = new Map<TFile, PlaylistImages>();
    let peers: ReturnType<typeof reviewOrderMembers> | undefined;
    let checkPublishedMovie: (() => void) | undefined;
    const writer = playlistApp(app, () => deps.active(), () => rollback || deps.active() ? recovery : undefined, identities, images,
        action, () => {
            if (!rollback && !recovery) {
                peers?.check();
                verifyLinks();
                bookWork?.check();
                game?.unchanged();
            }
            return peerIsCurrent?.() ?? true;
        }, scope, gamePlaylist || bookPlaylist || !!tv);
    // A rejected reverse can still be published. Only the pair's own verified
    // readback can settle it. An extra read here could bypass explicit Retry.
    const deferred = new Map<TFile, (image: string) => void>();
    const edits = new ProductionEdits(writer, () => {}, (target, settle) => deferred.set(target, settle));
    const title = titleOf(app, file), label = `${title} → ${state.title}`;
    let undoMembership: () => Promise<void>;
    const recover = async (target: TFile, before: string | undefined, restore: () => Promise<unknown>, trackOffer?: (offered: boolean) => void) => {
        if (before === undefined) throw new Error(NOTE_CHANGED);
        const operation: PlaylistRecovery = {file: target, before, trackOffer};
        recovery = operation;
        try {await restore(); return operation.after;} finally {recovery = undefined;}
    };
    const restoreMembership = (trackOffer?: (offered: boolean) => void) => recover(file, images.get(file)?.after, undoMembership, trackOffer);
    const readOwnedImage = async (target: TFile): Promise<string | null | undefined> => {
        const path = identities.get(target);
        if (!path || !isSameFile(app, target, path)) return undefined;
        scope?.original(target);
        // An unavailable read can be retried. A lost file identity is a confirmed conflict.
        const current = await app.vault.adapter.read(path).catch(() => null);
        scope?.original(target);
        if (!isSameFile(app, target, path)) return undefined;
        if (current !== null && stillOwnsAction()) {
            deferred.get(target)?.(current);
            deferred.delete(target);
        }
        return current;
    };
    const matchesImage = async (target: TFile, expected: string | undefined) => expected !== undefined && await readOwnedImage(target) === expected;
    const readPair = async () => {
        let invalidated = false;
        const reference = app.vault.on('modify', current => {if (current === playlist || current === file) invalidated = true;});
        try {
            const order = await readOwnedImage(playlist), title = await readOwnedImage(file);
            return {
                order: isSameFile(app, playlist, playlistPath) ? order : undefined,
                title: isSameFile(app, file, titlePath) ? title : undefined,
                invalidated,
            };
        } finally {app.vault.offref(reference);}
    };
    const expectPair = async (expectedOrder: string, expectedTitle: string | undefined) => {
        const pair = await readPair();
        if (pair.invalidated || pair.order !== expectedOrder || pair.title !== expectedTitle || expectedTitle === undefined) throw new Error(NOTE_CHANGED);
        checkEditor(playlist,expectedOrder); checkEditor(file,expectedTitle);
    };
    const withPeer = async <T>(peer: TFile, expected: string, write: () => Promise<T>, checkAfter = true): Promise<T> => {
        const path = identities.get(peer)!;
        let modified = false;
        const stat = {...peer.stat};
        const reference = app.vault.on('modify', current => {if (current === peer) modified = true;});
        const current = () => !modified && isSameFile(app, peer, path) && (!scope
            || (peer.stat.mtime === stat.mtime && peer.stat.ctime === stat.ctime && peer.stat.size === stat.size));
        try {
            if (!await matchesImage(peer, expected) || !current()) throw new Error(NOTE_CHANGED);
            peerIsCurrent = () => {
                if (tv) checkHubEditors(app, peer, expected);
                checkEditor(peer,expected);
                return current();
            };
            const result = await write();
            if (checkAfter && !current()) throw new Error(NOTE_CHANGED);
            return result;
        } finally {
            peerIsCurrent = undefined;
            app.vault.offref(reference);
        }
    };
    const canResume = (current: string | null | undefined, owned: PlaylistImages | undefined, allowPreimage = true) => Boolean(
        owned && (current === null || current === owned.after || (allowPreimage && current === owned.before)),
    );
    const offerRetry = (message: string, retry: () => Promise<void>) => {
        if (deps.active()) undoToast(message, quietAfterUnload(deps, retry), 'Undo', {active: () => deps.active()});
    };
    const offerFailedSaveRecovery = async (restore: () => Promise<void>, canRetry: () => Promise<boolean>) => {
        if (!deps.active() || !await canRetry()) return;
        const message = `Couldn't finish adding to ${state.title} · Undo available`;
        let retired = false;
        const retry = async () => {
            if (retired) throw new Error(NOTE_CHANGED);
            try {
                const restored = await withPlaylistItemsLock(app, playlistPath, async () => {
                    if (!stillOwnsAction()) {retired = true; throw new Error(NOTE_CHANGED);}
                    if (deps.active()) await restore();
                    return true;
                });
                if (!restored) throw new Error(NOTE_CHANGED);
                retired = true;
            } catch (error) {
                retired ||= !stillOwnsAction() || !await canRetry();
                if (!retired) offerRetry(message, retry);
                throw error;
            }
        };
        offerRetry(message, retry);
    };
    const requireRecoverablePair = async (order: PlaylistImages, membership: PlaylistImages | undefined) => {
        const current = await readPair();
        if (current.invalidated || typeof current.order !== 'string' || typeof current.title !== 'string' || !canResume(current.order, order) || !canResume(current.title, membership)) {
            throw new Error('Library: newer edits prevent Undo');
        }
        return current.title;
    };
    if (!deps.active()) return null;
    try {
        if (implicit.length) {
            peers = reviewOrderMembers(app, state, implicit, title => game
                ? game.files.read({file: title, path: title.path})
                : bookScope ? readScopedBookBytes(app.vault, title) : app.vault.adapter.read(title.path), () => {
                if (!deps.active()) throw new PlaylistAddCancelled('Playlist Add cancelled');
                if (checkPublishedMovie) checkPublishedMovie();
                else scope?.forward();
                if (!isSameFile(app, playlist, playlistPath) || !isSameFile(app, file, titlePath)) throw new Error(NOTE_CHANGED);
            });
            await peers.verify();
        }
        if (movie || tv || gamePlaylist || (bookPlaylist && !bookScope)) {
            const after = playlistMembershipText(beforeTitle, Playlists);
            const save = () => writer.vault.process(file, current => {
                tv?.list.check();
                work?.unchanged();
                bookWork?.check();
                if (current !== beforeTitle) throw new Error(NOTE_CHANGED);
                movie?.checkTitle(readTitle(current));
                return after;
            });
            if (bookWork || movie || tv || game) await withPeer(playlist, beforePlaylist, save, false);
            else {await expectPair(beforePlaylist, beforeTitle); await save();}
            undoMembership = async () => {
                await writer.vault.process(file, current => {
                    if (current !== after) throw new Error(NOTE_CHANGED);
                    return beforeTitle;
                });
            };
        } else if (bookScope && bookWork) {
            undoMembership = await withPeer(playlist, beforePlaylist, () => {
                bookWork.check();
                return edits.editScopedBookMembership(app.vault, bookScope, file, titlePath, beforeTitle, Playlists);
            }, false);
        } else undoMembership = await edits.editMany([{file, patch: {Playlists}, expectedContent: beforeTitle}], label, {preservePlaylists: true});
    } catch (error) {
        peers?.close();
        if (error instanceof PlaylistAddCancelled) return null;
        if (error instanceof PlaylistWriteUnconfirmed) throw error;
        const membership = images.get(file);
        if (membership) {
            const restore = async () => {
                const current = await readOwnedImage(file);
                if (current === membership.before) return;
                if (current !== membership.after) throw new Error(NOTE_CHANGED);
                rollback = true;
                try {await recover(file, membership.after, () => writer.vault.process(file, () => membership.before));}
                finally {rollback = false;}
            };
            try {await restore();}
            catch {
                await offerFailedSaveRecovery(async () => {
                    await requireRecoverablePair({before: beforePlaylist, after: beforePlaylist}, membership);
                    await withPeer(playlist, beforePlaylist, restore);
                    await expectPair(beforePlaylist, membership.before);
                }, async () => {
                    const pair = await readPair();
                    return canResume(pair.order, {before: beforePlaylist, after: beforePlaylist}) && canResume(pair.title, membership);
                });
            }
        }
        throw error;
    }
    const writeOrder = async (captureRollback?: (restore: () => Promise<void>) => void) => {
        // Custom lists have no generic production-edit grant. Use only this pair's
        // process port, which rechecks the live scope, peer, handles and exact images.
        if (tv || movies && movies.scope.path !== LEGACY_MEDIA_FOLDERS.movie
            || (bookScope || game) && !productionTarget(playlist)) {
            const restore = async () => {
                await writer.vault.process(playlist, current => {
                    if (current !== afterPlaylist) throw new Error(NOTE_CHANGED);
                    return beforePlaylist;
                });
            };
            await writer.vault.process(playlist, current => {
                movies?.unchanged();
                if (!recovery) {tv?.list.check(); bookWork?.check(); game?.unchanged();}
                if (current !== beforePlaylist) throw new Error(NOTE_CHANGED);
                return afterPlaylist;
            });
            captureRollback?.(restore);
            return restore;
        }
        return edits.replace([{
            file: playlist, before: beforePlaylist, after: afterPlaylist, expectedIdentity: {path: playlistPath, file: playlist},
            validate: bookWork || movie ? current => {
                if (!recovery) movies?.unchanged();
                requireWorkPlaylist(current, playlistPath);
            } : undefined,
        }], label, undefined, {exactText: true, captureRollback});
    };
    const cancelled = async () => {
        rollback = true;
        try {await restoreMembership();} catch (error) {if (deps.active()) throw error; /* expected: disposal rollback refuses newer edits without a late notice. */}
        return null;
    };
    if (!deps.active()) {peers?.close(); return cancelled();}
    let offeredOrderRollback: (() => Promise<void>) | undefined;
    const restoreOrder = () => scope && !images.has(playlist) ? undefined : offeredOrderRollback;
    const canRetrySaveRecovery = async () => {
        const pair = await readPair();
        return canResume(pair.order, {before: beforePlaylist, after: restoreOrder() ? afterPlaylist : beforePlaylist}) && canResume(pair.title, images.get(file));
    };
    const restoreScopedMembership = async () => {
        const membership = images.get(file)!;
        let expected = beforePlaylist;
        if (movies && !images.has(playlist)) {
            // No Items write was acknowledged. A different owner may now have the
            // playlist. Undo only our exact title edit, never that owner's bytes.
            if (!stillOwnsAction()) throw new PlaylistWriteUnconfirmed(identities.values(), undefined);
            if (!movies.sameList()) {
                await restoreMembership();
                if (!await matchesImage(file, membership.before)) throw new PlaylistWriteUnconfirmed(identities.values(), undefined);
                return;
            }
            const current = await readOwnedImage(playlist);
            if (typeof current !== 'string') throw new Error(NOTE_CHANGED);
            if (current !== beforePlaylist && currentItemsOrder(app, playlist, withoutBom(current)).some(entry => entry.file === file)) {
                throw new PlaylistWriteUnconfirmed(identities.values(), undefined);
            }
            expected = current;
        }
        let acknowledged = false, issue: unknown;
        try {
            await withPeer(playlist, expected, () => restoreMembership(saved => {acknowledged = saved;}));
        } catch (error) {
            if (error instanceof PlaylistWriteUnconfirmed) throw error;
            issue = error;
        }
        // Check both notes after the write, including edits for which Obsidian has not emitted modify yet.
        const pair = await readPair();
        if (!pair.invalidated && pair.order === expected && pair.title === membership.before) return;
        if (!acknowledged && issue instanceof Error && pair.title === membership.after) throw issue;
        try {
            if (!pair.invalidated && acknowledged && pair.title === membership.before && typeof pair.order === 'string'
                && currentItemsOrder(app, playlist, withoutBom(pair.order)).some(entry => entry.file === file)) {
                // Another owner kept the Book in Items. Restore only the membership from our own rollback.
                const exactOrder = pair.order;
                await withPeer(playlist, exactOrder, () =>
                    recover(file, membership.before, () => writer.vault.process(file, () => membership.after)));
                await expectPair(exactOrder, membership.after);
            }
        } catch (error) {
            throw new PlaylistWriteUnconfirmed(identities.values(), error);
        }
        throw new PlaylistWriteUnconfirmed(identities.values(), issue);
    };
    const restoreFailedSave = async (retryTitle?: string) => {
        rollback = true;
        try {
            // Keep membership until the first order write is proved absent or restored.
            const restore = restoreOrder();
            if (restore && retryTitle !== undefined) await withPeer(file, retryTitle, () => recover(playlist, afterPlaylist, restore));
            else if (restore) await recover(playlist, afterPlaylist, restore);
            if (scope) {await restoreScopedMembership(); return;}
            try {
                if (retryTitle !== undefined) await withPeer(playlist, beforePlaylist, () => restoreMembership());
                else await restoreMembership();
            }
            catch (error) {if (!await matchesImage(file, images.get(file)?.before)) throw error;}
        } finally {rollback = false;}
    };
    let undoOrder: () => Promise<void>;
    try {
        const membership = images.get(file)!;
        if (peers) await peers.verify();
        undoOrder = await withPeer(file, membership.after, () => writeOrder(restore => {offeredOrderRollback = restore;}));
        // The last peer read can outlive either written image. Observe both
        // handles until the final synchronous check, even for same-stamp edits.
        const published = peers || movie || tv ? [...identities].map(([target, path]) => ({target, path, parent: target.parent, ...target.stat})) : [];
        let modified = false;
        const observer = (peers || movie || tv) && app.vault.on('modify', target => {
            if (target === playlist || target === file) modified = true;
        });
        const publicationChanged = () => modified || published.some(({target, path, parent, mtime, ctime, size}) =>
            !isSameFile(app, target, path) || target.parent !== parent || target.stat.mtime !== mtime
            || target.stat.ctime !== ctime || target.stat.size !== size);
        try {
            await expectPair(afterPlaylist, membership.after);
            if (movie) {
                checkPublishedMovie = () => {
                    if (publicationChanged()) throw new Error(NOTE_CHANGED);
                    movie.checkPublishedPair(afterPlaylist, membership.after);
                };
            }
            // A complete pair can outlive the session. Do not start a new read or reverse it on disposal.
            if (peers && deps.active()) {
                try {
                    await peers.verify();
                    // Silent changes are invisible to events and stamps. Read the
                    // pair again while the peer observer is still installed.
                    if (deps.active() && !await matchesImage(playlist, afterPlaylist)) throw new Error(NOTE_CHANGED);
                    if (deps.active() && !await matchesImage(file, membership.after)) throw new Error(NOTE_CHANGED);
                } catch (error) {if (deps.active()) throw error;}
            }
            const active = deps.active();
            if (active) {
                tv?.show.forward();
                peers?.check();
                verifyLinks();
            }
            if (checkPublishedMovie) checkPublishedMovie();
            else if (active && publicationChanged()) throw new Error(NOTE_CHANGED);
        } finally {
            checkPublishedMovie = undefined;
            if (observer) app.vault.offref(observer);
        }
        if (!movie) scope?.forward();
    } catch (error) {
        if (error instanceof PlaylistWriteUnconfirmed) throw error;
        try {await restoreFailedSave();}
        catch (restoreError) {
            if (!deps.active()) return null;
            if (restoreError instanceof PlaylistWriteUnconfirmed) throw restoreError;
            await offerFailedSaveRecovery(async () => {
                const exactTitle = await requireRecoverablePair({before: beforePlaylist, after: restoreOrder() ? afterPlaylist : beforePlaylist}, images.get(file));
                await restoreFailedSave(exactTitle);
                await expectPair(beforePlaylist, images.get(file)?.before);
            }, canRetrySaveRecovery);
            throw new AggregateError([error, restoreError], 'Library: could not restore both notes', {cause: error});
        }
        if (error instanceof PlaylistAddCancelled || !deps.active()) return null;
        throw error;
    } finally {peers?.close();}
    const skipped = (target: string) => new Error(`${target} changed · Undo skipped`);
    // A retry can adopt a preimage only after this Undo offered that file's exact restore.
    let offeredOrderRestore = false, offeredMembershipRestore = false;
    let undoRetired = false;
    const readUndoImage = async (target: TFile, owned: PlaylistImages | undefined) => {
        const current = await readOwnedImage(target);
        if (owned && current === owned.after) {
            if (target === playlist) offeredOrderRestore = false;
            else offeredMembershipRestore = false;
        }
        return current;
    };
    const undoFailure = (target: string, current: string | null | undefined, owned: PlaylistImages | undefined, allowPreimage = true) => {
        if (!canResume(current, owned, allowPreimage)) undoRetired = true;
        return skipped(target);
    };
    const undoUnderLock = async () => {
        scope?.original();
        if (!stillOwnsAction()) {undoRetired = true; throw skipped(state.title);}
        const order = images.get(playlist), membership = images.get(file);
        const currentOrder = await readUndoImage(playlist, order);
        if (!order || (currentOrder !== order.after && !(offeredOrderRestore && currentOrder === order.before))) throw undoFailure(state.title, currentOrder, order, offeredOrderRestore);
        const currentTitle = await readUndoImage(file, membership);
        if (!membership || (currentTitle !== membership.after && !(offeredMembershipRestore && currentTitle === membership.before))) throw undoFailure(title, currentTitle, membership, offeredMembershipRestore);
        if (!deps.active()) throw new Error(NOTE_CHANGED);
        if (currentOrder !== order.before) {
            offeredOrderRestore = false;
            const restore = () => recover(playlist, order.after, undoOrder, offered => {offeredOrderRestore = offered;});
            try {
                if (scope) await withPeer(file, currentTitle, restore);
                else await restore();
            }
            catch (error) {
                if (error instanceof PlaylistWriteUnconfirmed) {undoRetired = true; throw error;}
                const settledOrder = await readUndoImage(playlist, order);
                if (!offeredOrderRestore || settledOrder !== order.before) throw undoFailure(state.title, settledOrder, order, offeredOrderRestore);
            }
        }
        // The order write can settle after a different writer edits or replaces the playlist.
        const settledOrder = await readUndoImage(playlist, order);
        if (settledOrder !== order.before) throw undoFailure(state.title, settledOrder, order, offeredOrderRestore);
        try {
            if (currentTitle !== membership.before) {
                offeredMembershipRestore = false;
                await withPeer(playlist, order.before, () => restoreMembership(offered => {offeredMembershipRestore = offered;}));
            }
            else if (await readUndoImage(file, membership) !== membership.before) throw skipped(title);
        }
        catch (error) {
            if (error instanceof PlaylistWriteUnconfirmed) {undoRetired = true; throw error;}
            const settledTitle = await readUndoImage(file, membership);
            if (!offeredMembershipRestore || settledTitle !== membership.before) {
                // Keep the acknowledged Items link if the Book still names this playlist.
                let stillLinked = false;
                if (scope && typeof settledTitle === 'string' && settledTitle !== membership.after) {
                    try {stillLinked = memberships(app, file, readTitle(settledTitle)).includes(playlist);}
                    catch (cause) {undoRetired = true; throw new PlaylistWriteUnconfirmed(identities.values(), cause);}
                }
                if (settledTitle === membership.after || stillLinked) {
                    offeredMembershipRestore = false;
                    rollback = true;
                    const reapply = () => recover(playlist, order.before, async () => {undoOrder = await writeOrder();});
                    try {
                        if (scope && typeof settledTitle === 'string') await withPeer(file, settledTitle, reapply);
                        else await reapply();
                    }
                    catch (restoreError) {
                        if (restoreError instanceof PlaylistWriteUnconfirmed) {undoRetired = true; throw restoreError;}
                        const settledOrder = await readUndoImage(playlist, order);
                        throw undoFailure(state.title, settledOrder, order, offeredOrderRestore);
                    }
                    finally {rollback = false;}
                    offeredOrderRestore = false;
                }
                throw undoFailure(title, settledTitle, membership, offeredMembershipRestore);
            }
        }
        const settled = await readPair();
        if (settled.invalidated || settled.order !== order.before) {
            const finalOrder = settled.invalidated ? await readOwnedImage(playlist) : settled.order;
            if (typeof finalOrder === 'string' && finalOrder !== order.before) undoRetired = true;
            if (offeredMembershipRestore && typeof finalOrder === 'string' && finalOrder !== order.before) {
                // A foreign order can keep the title listed. Only restore the membership bytes owned by this Undo.
                try {
                    const listsTitle = currentItemsOrder(app, playlist, withoutBom(finalOrder)).some(entry => entry.file === file);
                    if (listsTitle) {
                        rollback = true;
                        await withPeer(playlist, finalOrder, () => recover(file, membership.before, () => writer.vault.process(file, () => membership.after)));
                        offeredMembershipRestore = false;
                    }
                } catch (restoreError) {
                    if (restoreError instanceof PlaylistWriteUnconfirmed) throw restoreError;
                    /* Keep foreign bytes. Undo reports the conflict below. */
                } finally {rollback = false;}
            }
            throw undoFailure(state.title, finalOrder, order, offeredOrderRestore);
        }
        if (settled.title !== membership.before) throw undoFailure(title, settled.title, membership, offeredMembershipRestore);
        undoRetired = true;
        return true;
    };
    const undo = async () => {
        if (!deps.active()) throw new Error(NOTE_CHANGED);
        if (undoRetired) throw skipped(state.title);
        try {
            if (!await withPlaylistItemsLock(app, playlistPath, undoUnderLock)) throw skipped(state.title);
        } catch (error) {
            // A failed toast action is retired by Recent Changes. Publish a fresh action for the same pending Undo.
            if (!undoRetired) offerRetry(`Undo incomplete · ${state.title}`, undo);
            throw error;
        }
    };
    return {label, undo};
}
export async function appendPlaylistTitle(file: TFile, playlist: TFile, deps: JoinDeps, playlistPath = playlist.path, titlePath = file.path, bookScope?: BookFolderScope, reviewed?: string, game?: GamePlaylistReview): Promise<void> {
    const joined = await joinPlaylist(file, playlist, deps, playlistPath, titlePath, bookScope, reviewed, game);
    if (joined && deps.active()) undoToast(joined.label, quietAfterUnload(deps, joined.undo));
}
/** The writer confirms the file before the metadata cache catches up. */
function waitForFrontmatter(app: App, file: TFile, deps: PlaylistPageDeps): Promise<boolean> {
    const ready = () => Boolean(app.metadataCache.getFileCache(file)?.frontmatter);
    if (ready()) return Promise.resolve(true);
    return new Promise(resolve => {
        const owned = playlistAddOperations(deps.register);
        const timers = app.workspace.containerEl.ownerDocument.defaultView ?? window;
        const pending = {dispose: () => finish(false)};
        const finish = (available: boolean) => {
            if (!owned.delete(pending)) return;
            timers.clearTimeout(timer);
            app.metadataCache.offref(ref);
            resolve(available);
        };
        const ref = app.metadataCache.on('changed', changed => {
            if (changed.path === file.path && ready()) finish(true);
        });
        const timer = timers.setTimeout(() => finish(false), 5000);
        owned.add(pending);
        if (ready()) finish(true);
    });
}
export async function addNewPlaylistTitle(file: TFile, playlist: TFile, deps: PlaylistPageDeps, playlistPath = playlist.path, playlistTitle?: string, bookScope?: BookFolderScope, game?: GamePlaylistReview, created?: PlaylistGameCreation): Promise<void> {
    if (!deps.active() || isPlaylistTrackingPath(file.path) || isPlaylistTrackingPath(playlist.path)) return;
    const {app} = deps, titlePath = file.path;
    playlistTitle ??= titleOf(app, playlist);
    let title = titleOf(app, file);
    try {
        if (!isSameFile(app, playlist, playlistPath) || !isSameFile(app, file, titlePath)) throw new Error(NOTE_CHANGED);
        if (bookScope) checkCurrentBookFolder(app.vault, bookScope);
        if (game && (!created || created.file !== file || created.path !== titlePath)) throw new Error(NOTE_CHANGED);
        const ready = game ? true : await waitForFrontmatter(app, file, deps);
        if (!deps.active()) return;
        if (!ready || !isSameFile(app, file, titlePath)) throw new Error(NOTE_CHANGED);
        title = titleOf(app, file);
        const joined = await joinPlaylist(file, playlist, deps, playlistPath, titlePath, bookScope, created?.text, game);
        if (joined && deps.active()) undoToast(`${title} added to Library and to ${playlistTitle}`, quietAfterUnload(deps, joined.undo));
    } catch (error) {
        if (!deps.active()) return;
        if (error instanceof PlaylistWriteUnconfirmed) showUnconfirmed(error);
        else undoToast(`${title} added to Library · couldn't add it to ${playlistTitle}`);
    }
}

/** Pin both notes before offering a membership change. Removal leaves authored Items slots alone. */
export async function reviewTvMembership(app: App, playlist: TFile, file: TFile, read: () => MediaFolderRevision,
    active: () => boolean, expectedShow?: string, expectedList?: string) {
    if (!active()) throw new Error(NOTE_CHANGED);
    const list = tvPlaylistScope(app, playlist, read), show = tvPlaylistShow(app, list, file);
    const action = playlistMembershipAction(playlist, file);
    const [before, {text, fm}] = await Promise.all([list.review(), show.read()]);
    const check = () => {
        if (!active() || !action.unchanged() || (expectedShow !== undefined && text !== expectedShow)
            || (expectedList !== undefined && before !== expectedList)) throw new Error(NOTE_CHANGED);
        list.check();
        show.forward();
        checkHubEditors(app, file, text);
        checkHubEditors(app, playlist, before);
    };
    check();
    const apply = async (edit: 'add' | 'remove' | 'link', underLock = false) => {
        check();
        if (edit === 'add') return joinPlaylist(file, playlist, {app, active, readMovieFolders: read,
            tv: {list, show, before}}, list.path, show.path, undefined, text);
        const operation = edit === 'link' ? 'add' : 'remove';
        const links = playlistMembershipUpdate(app, file, playlist, fm, operation);
        if (!links) return null;
        const after = playlistMembershipText(text, links);
        const publish = async (undo: boolean) => {
            const guard = () => {
                if (!undo) check();
                else {
                    if (!active() || !action.owns()) throw new Error(NOTE_CHANGED);
                    list.original();
                    show.original();
                }
            };
            guard();
            let changed = false, offered = false;
            const observer = app.vault.on('modify', target => {if (target === playlist) changed = true;});
            try {
                if (await app.vault.adapter.read(list.path) !== before) throw new Error(NOTE_CHANGED);
                guard();
                const next = undo ? text : after;
                const result = await app.vault.process(file, current => {
                    guard();
                    checkHubEditors(app, file, current);
                    checkHubEditors(app, playlist, before);
                    if (changed || current !== (undo ? after : text)) throw new Error(NOTE_CHANGED);
                    if (!undo) {
                        const fresh = playlistMembershipUpdate(app, file, playlist, fm, operation);
                        if (!fresh || playlistMembershipText(text, fresh) !== after) throw new Error(NOTE_CHANGED);
                    }
                    action.claim();
                    offered = true;
                    return next;
                });
                if (!offered || result !== next || await app.vault.adapter.read(show.path) !== next) throw new Error(NOTE_CHANGED);
                show.original();
            } catch (error) {
                if (offered) throw Object.assign(new PlaylistWriteUnconfirmed([show.path], error), {hasPartialWrites: true});
                throw error;
            } finally {app.vault.offref(observer);}
            return true;
        };
        if (underLock) await publish(false);
        else if (!await withPlaylistItemsLock(app, list.path, () => publish(false))) throw new Error(NOTE_CHANGED);
        return {label: `${titleOf(app, file)} · ${edit === 'link' ? 'added to' : 'out of'} ${titleOf(app, playlist)}`, undo: async () => {
            if (!await withPlaylistItemsLock(app, list.path, () => publish(true))) throw new Error(NOTE_CHANGED);
        }};
    };
    return {apply};
}
