import {editorsAgree, UNSAVED_EDITOR} from './editor-write-guard';
import {NoteFeedback} from './undo-feedback';
import {assertWishlistDestination} from './wishlist';
import {moveToTrash} from './trash';
import {TFile, type App, type TFolder} from 'obsidian';
import {ProductionEdits} from './production-edits';
import {assertPlaylistSource, playlistDirectory} from './playlist-source';
import {playlistLink} from './production-playlists';
import {currentItemsOrder, isPlaylistTrackingPath, playlistState, playlistTitleRoot, withItemsOrder, type ItemsEntry} from './playlist-model';
import {reviewOrderMembers} from './playlist-order-review';
import {reserveCreationPaths} from './creation-lease';
import type {ListMedium} from './list-add';
import {hubPlaylistPlan} from './native-hub-actions';
import type {BookListReview} from './book-list-review';
import {readBookCandidateFrontmatter, readScopedBookBytes, replaceScopedBook} from './book-folder-replacement';
import {checkOriginalBookFolder, isScopedBookNote} from './book-folder-scope';
import {scanScopedBooks} from './book-folder-scan';
import type {MovieListReview} from './list-add-movies';
import {addMovieMembership} from './list-add-membership';
import {alreadyMember, checkListItems, exactListLink, listMemberships, listPlaylistPath, listPlaylistRole, listTitleRole, readListPlaylist, type ListPlaylistChoices} from './list-add-playlists';
import {checkOriginalMovieRoot, LEGACY_MEDIA_FOLDERS, pathKey} from './media-folders';
import type {MoviePlaylistGuard} from './movie-add-playlists';
import {playlistMembershipText} from './media-frontmatter';

export interface ListWriteResult {files: TFile[]; undo(): Promise<void>; preflightPosters?(): Promise<() => void>;}
export interface ListBatchWriter {add(requests: readonly Record<string, unknown>[], label: string): Promise<ListWriteResult>;}
interface Image {file: TFile; path: string; text: string;}
const image = async (app: App, file: TFile): Promise<Image> => ({file, path: file.path, text: await app.vault.read(file)});
function collides(folder: TFolder, path: string, owned?: TFile) {
    const key = pathKey(path);
    return folder.children.some(child => child !== owned && pathKey(child.path) === key);
}
function checkCreation(app: App, folder: TFolder, file: TFile, path: string) {
    if (file.path !== path || file.parent !== folder || folder.path !== path.slice(0, path.lastIndexOf('/'))
        || app.vault.getFolderByPath(folder.path) !== folder || app.vault.getFileByPath(path) !== file
        || app.vault.getAbstractFileByPath(path) !== file || collides(folder, path, file)) {
        throw new NoteFeedback('Library: created note moved or has a conflicting name · ' + path, [path]);
    }
}
function failureMessage(error: unknown): string {
    if (error instanceof AggregateError) return [...new Set([error.message, ...error.errors.map(failureMessage)])].join(' · ');
    return error instanceof Error ? error.message : 'List write failed';
}
async function assertImages(app: App, images: readonly Image[], exact = false) {
    const witnesses = images.map(item => ({...item, ...item.file.stat}));
    const check = (item: typeof witnesses[number]) => {
        if (!editorsAgree(app,item.file,item.text)) throw Error(UNSAVED_EDITOR);
        if (app.vault.getFileByPath(item.path) !== item.file || item.file.path !== item.path
            || (exact && (item.mtime !== item.file.stat.mtime || item.ctime !== item.file.stat.ctime || item.size !== item.file.stat.size))) {
            throw new NoteFeedback(`Library: newer edits prevent Undo · ${item.path}`, [item.path]);
        }
    };
    for (const item of witnesses) {
        check(item);
        const text = await (exact ? readScopedBookBytes(app.vault, item.file) : app.vault.read(item.file));
        if (text !== item.text) throw new NoteFeedback(`Library: newer edits prevent Undo · ${item.path}`, [item.path]);
    }
    const recheck = (except?: TFile) => {
        for (const item of witnesses) if (item.file !== except) check(item);
    };
    if (exact) recheck();
    return recheck;
}
export function playlistPath(medium: ListMedium, name: string, source = LEGACY_MEDIA_FOLDERS[medium]): string {
    const root = medium !== 'tv' && playlistDirectory(medium, source);
    if (!root || !name.trim() || name !== name.trim() || /[\\/:*?"<>|[\]#^\r\n]/u.test(name) || name.startsWith('.') || name.endsWith('.')) throw new Error('Library: choose a playlist name');
    return `${root}/${name}.md`;
}
// Reuse the hub's document only. The list already owns an exact, validated destination path.
function newPlaylistTemplate(medium: Exclude<ListMedium, 'tv'>, name: string, root: string): string {
    return hubPlaylistPlan(medium, name, playlistDirectory(medium, root), root).text;
}
interface ScopedList {
    review: BookListReview | MovieListReview;
    viewActive: () => boolean;
    playlistPath?: string;
    choices?: ListPlaylistChoices;
}
/** Normal batch and playlist writers, composed into one guarded, newest-first Undo. No service API is reachable here. */
export async function writeList(app: App, medium: ListMedium, batch: ListBatchWriter | null, requests: readonly Record<string, unknown>[], existing: readonly TFile[], pasted: readonly ({existing: TFile} | {created: number})[], playlist: TFile | {newName: string} | null, label: string, session?: ScopedList): Promise<ListWriteResult> {
    if (playlist && (existing.some(file => isPlaylistTrackingPath(file.path)) || playlist instanceof TFile && isPlaylistTrackingPath(playlist.path))) throw new Error('Library: cannot edit tracking notes as playlists');
    if (medium === 'tv') throw new Error('Library: TV uses its import job');
    const review = session?.review;
    const movie = review && 'playlists' in review ? review : undefined;
    const book = review && !('playlists' in review) ? review : undefined;
    if (movie && medium !== 'movie' || book && medium !== 'book') throw new Error('Library: choose a matching list');
    const expectedPath = session?.playlistPath;
    const root = review?.scope.path ?? LEGACY_MEDIA_FOLDERS[medium];
    const ordered = root === LEGACY_MEDIA_FOLDERS[medium];
    const unavailable = () => new Error('Library: playlist unavailable · find titles again');
    if (session && !playlist && (expectedPath || existing.length)) throw unavailable();
    if (playlist && !ordered && (!movie || !(playlist instanceof TFile))) throw unavailable();
    if (playlist && 'newName' in playlist && expectedPath && expectedPath !== 'new') throw unavailable();
    let playlistOffered: {path: string; before?: Image} | undefined;
    let checkChoice: MoviePlaylistGuard | undefined;
    const peerDrafts = new Map<TFile,string>();
    const checkEditors = () => {for (const [file,text] of peerDrafts) if (!editorsAgree(app,file,text)) throw Error(UNSAVED_EDITOR);};
    const checkSave = () => {
        checkEditors();
        for (const request of requests) assertWishlistDestination(app, medium, String(request.status));
        if (!session) return;
        if (!session.viewActive()) throw new Error('Library: Add from a list is closed');
        session.review.check();
        if (playlist instanceof TFile) {
            if (!expectedPath || !listPlaylistPath(expectedPath, root) || playlist.path !== expectedPath
                || app.vault.getFileByPath(expectedPath) !== playlist) throw unavailable();
            if (!playlistOffered) session.choices?.check(playlist, expectedPath);
            checkChoice?.();
        }
    };
    const originals = session ? existing.map(file => {
        const original = session.review.originals.get(file);
        if (!original || medium === 'game' || !listTitleRole(readBookCandidateFrontmatter(original.text), medium)) {
            throw new Error('Library: title is outside the reviewed list');
        }
        return original;
    }) : [];
    for (const item of originals) peerDrafts.set(item.file,item.text);
    checkSave();
    if (session) {
        const offered = new Set(existing);
        if (offered.size !== existing.length || pasted.length !== offered.size + requests.length
            || new Set(pasted.map(item => 'existing' in item ? item.existing : item.created)).size !== pasted.length
            || pasted.some(item => 'existing' in item ? !offered.has(item.existing)
            : !Number.isInteger(item.created) || item.created < 0 || item.created >= requests.length)) throw new Error('Library: list selection is unavailable');
        await assertImages(app, originals, true);
    }
    const originalPath = playlist instanceof TFile ? playlist.path : undefined;
    let reviewedPlaylist: string | undefined;
    const link = !ordered && playlist instanceof TFile ? playlistLink(playlist) : undefined;
    if (playlist instanceof TFile) {
        if (!listPlaylistPath(playlist.path, root)
            || !listPlaylistRole(app.metadataCache.getFileCache(playlist)?.frontmatter, medium)) throw unavailable();
        if (movie && link) checkChoice = await movie.playlists.review([link]);
        if (session && medium !== 'game') reviewedPlaylist = await readListPlaylist(app, playlist, medium, root, checkSave);
        else {
            reviewedPlaylist = await app.vault.read(playlist);
            assertPlaylistSource({app, file: playlist, path: playlist.path, medium, root,
                text: reviewedPlaylist, fm: readBookCandidateFrontmatter(reviewedPlaylist)});
        }
    }
    if (playlist instanceof TFile && reviewedPlaylist !== undefined) peerDrafts.set(playlist,reviewedPlaylist);
    // Include legacy Game titles and implicit playlist members before writing the first new title.
    if (playlist) {
        const other = new Set(existing);
        if (playlist instanceof TFile && reviewedPlaylist !== undefined) {
            currentItemsOrder(app,playlist,reviewedPlaylist).forEach(member=>other.add(member.file));
            playlistState(app,playlist).entries.forEach(member=>other.add(member.file));
        }
        for (const file of other) if (!peerDrafts.has(file)) peerDrafts.set(file,await app.vault.adapter.read(file.path));
        checkEditors();
    }
    const path = playlist && 'newName' in playlist ? playlistPath(medium, playlist.newName, root) : '';
    if (path && !listPlaylistPath(path, root)) throw unavailable();
    if (path && app.vault.getAbstractFileByPath(path)) throw new Error('That playlist already exists');
    if (playlist && ordered && medium !== 'game') {
        const from = playlist instanceof TFile ? playlist.path : path;
        for (const file of existing) {
            if (playlistTitleRoot(file.path) !== medium) throw unavailable();
            exactListLink(app, file, from);
        }
    }
    const template = playlist && 'newName' in playlist ? newPlaylistTemplate(medium, playlist.newName, root) : undefined;
    const release = path ? await reserveCreationPaths(app, [path]) : undefined;
    const edits = new ProductionEdits(app, () => {});
    let created: ListWriteResult | undefined, newPlaylist: TFile | undefined, playlistFile: TFile | undefined, undoMembership: (() => Promise<void>) | undefined, undoOrder: (() => Promise<void>) | undefined;
    // A changed selection can still undo its own work. A new Library session cannot.
    const checkRecovery = () => {
        if (review && !review.active()) throw new Error('Library: session Undo is unavailable');
        if (movie) checkOriginalMovieRoot(app.vault, movie.scope);
        if (book) checkOriginalBookFolder(app.vault, book.scope);
    };
    const folders: {folder: TFolder; path: string}[] = [];
    const cleanFolders = async () => {
        for (const {folder, path} of [...folders].reverse()) {
            if (folder.path === path && app.vault.getAbstractFileByPath(path) === folder && !folder.children.length) {
                checkRecovery();
                await moveToTrash(app, folder);
            }
        }
    };
    const restores: Awaited<ReturnType<typeof replaceScopedBook>>[] = [];
    const imagesByFile = new Map(originals.map(item => [item.file, item]));
    let creationImages: Image[] = [], newPlaylistText = '', playlistParent: TFolder | undefined;
    // The creation queue owns the original bytes. Until membership is undone, the group
    // instead verifies the membership postimage plus the queue's handle and collision checks.
    const checkGroup = () => {
        checkRecovery();
        if (!review) return;
        for (const image of creationImages) checkCreation(app, review.scope.folder, image.file, image.path);
        if (newPlaylist && playlistParent) checkCreation(app, playlistParent, newPlaylist, path);
    };
    const retained = (cause: unknown, target = playlistOffered?.path) => {
        const paths = new Set([target, newPlaylist && path, ...folders.map(folder => folder.path),
            ...[...imagesByFile.values()].map(item => item.path)].filter(Boolean));
        return Object.assign(new NoteFeedback(`Library: could not safely finish the save · check ${[...paths].join(', ')}`, [...paths].filter((p): p is string => !!p), {cause}), {hasPartialWrites: true});
    };
    const removeNewPlaylist = async (check?: () => void) => {
        if (!newPlaylist) return;
        checkGroup();
        const recheck = await assertImages(app, [{file: newPlaylist, path, text: newPlaylistText}], Boolean(session));
        check?.();
        checkGroup();
        recheck();
        await moveToTrash(app, newPlaylist);
        if (session && app.vault.getAbstractFileByPath(path)) throw new Error(`Library: could not confirm playlist cleanup · check ${path}`);
        playlistParent = undefined;
    };
    let peers: ReturnType<typeof reviewOrderMembers> | undefined;
    let listed: ItemsEntry[] = [], prior: TFile[] = [];
    try {
        checkSave();
        if (ordered && playlist instanceof TFile && reviewedPlaylist !== undefined) {
            listed = currentItemsOrder(app, playlist, reviewedPlaylist);
            const listedFiles = new Set(listed.map(entry => entry.file)), state = playlistState(app, playlist);
            prior = state.entries.map(entry => entry.file).filter(file => !listedFiles.has(file));
            for (const file of prior) {
                if (playlistTitleRoot(file.path) !== medium) throw unavailable();
                exactListLink(app, file, playlist.path);
            }
            if (prior.length) {
                peers = reviewOrderMembers(app, state, prior,
                    file => review ? readScopedBookBytes(app.vault, file) : app.vault.read(file), checkSave, review?.originals);
                await peers.verify();
            }
        }
        if (requests.length) {
            if (review) {
                if (book && requests.some(request => request.status === 'Queue')) {
                    const ignored = new Set(book.rows.filter(row => !listTitleRole(row.frontmatter, 'book')).map(row => row.file));
                    const scan = await scanScopedBooks(app.vault, book.scope, checkSave, ignored);
                    if (scan.rows.some(row => !listTitleRole(row.frontmatter, 'book'))) throw new Error('Library: Book type changed · find titles again');
                    requests = requests.map(request => request.status === 'Queue'
                        ? {...request, queuePosition: scan.reserveQueuePosition()} : request);
                }
                const result = await review.add(requests, label, checkSave, link);
                created = result;
                creationImages = result.images;
                creationImages.forEach(item => imagesByFile.set(item.file, item));
            } else {
                if (!batch) throw new Error('Library: batch writer unavailable');
                checkSave();
                created = await batch.add(requests, label);
                creationImages = await Promise.all(created.files.map(file => image(app, file)));
            }
        }
        checkSave();
        const files = created?.files ?? [], order = pasted.map(item => 'existing' in item ? item.existing : files[item.created]);
        if (order.some(file => !file || (session && !imagesByFile.has(file)))) throw new Error('Library: batch did not create every note');
        const recheckTitles = session ? await assertImages(app, [...imagesByFile.values()], true) : undefined;
        checkSave();
        const checkCreationAssets = await created?.preflightPosters?.();
        checkCreationAssets?.(); checkEditors(); peerDrafts.clear();
        let checkPublished = checkSave;
        if (playlist) {
            if ('newName' in playlist) {
                if (app.vault.getAbstractFileByPath(path)) throw new Error('That playlist already exists');
                const parts = path.split('/'); parts.pop();
                for (let depth = session ? parts.length : 2; depth <= parts.length; depth++) {
                    const folder = parts.slice(0, depth).join('/');
                    checkSave();
                    if (!app.vault.getAbstractFileByPath(folder)) folders.push({folder: await app.vault.createFolder(folder), path: folder});
                }
                if (session) {
                    const folderPath = parts.join('/'), parent = app.vault.getFolderByPath(folderPath);
                    if (!parent || parent.path !== folderPath || parent.parent !== session.review.scope.folder || collides(parent, path)
                        || folders.some(item => item.path === folderPath && item.folder !== parent)) throw unavailable();
                    playlistParent = parent;
                }
                recheckTitles?.();
                if (template === undefined) throw unavailable();
                newPlaylistText = withItemsOrder(template, order.map(file => ({
                    file, link: medium === 'game' ? playlistLink(file) : exactListLink(app, file, path),
                })));
                checkSave();
                if (session) playlistOffered = {path};
                newPlaylist = await app.vault.create(path, newPlaylistText);
                if (session) playlistOffered = undefined;
            }
            const target = newPlaylist ?? (playlist instanceof TFile ? playlist : undefined);
            if (!target || isPlaylistTrackingPath(target.path)) throw new Error('Library: playlist unavailable');
            playlistFile = target;
            const targetPath = newPlaylist ? path : (expectedPath ?? originalPath ?? target.path);
            const checkPlaylist = () => {
                checkSave();
                if (target.path !== targetPath || app.vault.getFileByPath(targetPath) !== target) throw new Error('Library: playlist moved or was replaced');
                if (playlistParent) checkCreation(app, playlistParent, target, targetPath);
            };
            checkPlaylist();
            const before = session && medium !== 'game'
                ? await readListPlaylist(app, target, medium, root, checkPlaylist, newPlaylist ? newPlaylistText : reviewedPlaylist)
                : await app.vault.read(target);
            checkPlaylist();
            const verifyTarget = async () => {
                await checkChoice?.verifyBytes?.();
                if (session && medium !== 'game') await readListPlaylist(app, target, medium, root, checkPlaylist, before);
                else {
                    if (await app.vault.read(target) !== before) throw unavailable();
                    assertPlaylistSource({app, file: target, path: targetPath, medium, root, text: before, fm: readBookCandidateFrontmatter(before)});
                }
                checkPlaylist();
            };
            if (reviewedPlaylist !== undefined && reviewedPlaylist !== before) throw unavailable();
            if (medium === 'game' && !newPlaylist) {
                listed = currentItemsOrder(app, target, before);
                prior = playlistState(app, target).entries.map(entry => entry.file).filter(file => !listed.some(item => item.file === file));
            }
            const listedPaths = new Set(listed.map(entry => entry.file.path));
            const fullOrder = [...listed, ...prior, ...order.filter(file => !listedPaths.has(file.path) && !prior.some(old => old.path === file.path))];
            const after = ordered ? withItemsOrder(before, fullOrder) : before;
            const selected = new Map<TFile, {path: string; fm: Record<string, unknown>}>();
            if (ordered && medium !== 'game') {
                const requested = new Set([...existing, ...files]);
                for (const file of order) {
                    if (!requested.has(file) || playlistTitleRoot(file.path) !== medium) throw unavailable();
                    const item = imagesByFile.get(file) ?? await image(app, file);
                    selected.set(file, {path: item.path, fm: readBookCandidateFrontmatter(item.text)});
                }
            }
            let recheckSelection: (() => void) | undefined;
            const checkOrder = () => {
                if (!ordered || medium === 'game') return;
                peers?.check();
                recheckSelection?.();
                checkListItems(app, target, after, fullOrder, selected, listed);
                for (const file of order) exactListLink(app, target, file.path);
            };
            if (ordered && medium !== 'game') checkPublished = () => {checkPlaylist(); checkOrder();};
            if (requests.length) await peers?.verify();
            checkOrder();
            const membership = [];
            for (const file of [...files, ...existing]) {
                if (isPlaylistTrackingPath(file.path)) throw new Error('Library: cannot edit tracking notes as playlists');
                const item = imagesByFile.get(file);
                const expectedContent = session ? item!.text : await app.vault.read(file);
                if (medium === 'game') {
                    const links = listMemberships(readBookCandidateFrontmatter(expectedContent));
                    if (!alreadyMember(app, file, links, target)) {
                        membership.push({file, patch: {Playlists: [...links, playlistLink(target)]}, expectedContent});
                    }
                    continue;
                }
                const fm = readBookCandidateFrontmatter(expectedContent);
                if (!listTitleRole(fm, medium)) throw new Error('Library: the title type changed');
                const links = listMemberships(fm), canonical = exactListLink(app, target, file.path);
                if (alreadyMember(app, file, links, target)) continue;
                const checkMembership = () => {checkPlaylist(); peers?.check(); exactListLink(app, target, file.path);};
                if (movie && item) {
                    const step = await addMovieMembership(app, movie, item, target, checkMembership, verifyTarget);
                    restores.push(step.undo);
                    imagesByFile.set(file, {...item, text: step.after});
                } else if (book && item) {
                    await verifyTarget();
                    checkPlaylist();
                    if (!isScopedBookNote(fm)) throw new Error('Library: the note is no longer a Book');
                    const after = playlistMembershipText(item.text, [...links, canonical]);
                    restores.push(await replaceScopedBook(app, book.scope,
                        {file, path: item.path, before: item.text, after, verifyPosterRestore: () => {
                            if (!editorsAgree(app,file,after)) throw Error(UNSAVED_EDITOR);
                        }}, book.active, () => {
                            if (!editorsAgree(app,file,item.text)) throw Error(UNSAVED_EDITOR);
                            checkMembership();
                        }, book.active));
                    imagesByFile.set(file, {...item, text: after});
                } else membership.push({file, patch: {Playlists: [...links, canonical]}, expectedContent});
            }
            if (membership.length) {
                await verifyTarget();
                undoMembership = await edits.editMany(membership, label, {preservePlaylists: true, validate: checkPlaylist});
            }
            await verifyTarget();
            if (session && ordered && after !== before) recheckSelection = await assertImages(app, [...imagesByFile.values()], true);
            await peers?.verify();
            checkPlaylist();
            if (session) {
                if (after === before) checkOrder();
                else undoOrder = await edits.replace([{file: target, before, after,
                    expectedIdentity: {file: target, path: targetPath}, validate: () => {
                        checkPlaylist(); checkOrder();
                        assertPlaylistSource({app, file: target, path: targetPath, medium, root, text: before, fm: readBookCandidateFrontmatter(before)});
                        playlistOffered = {path: targetPath, before: {file: target, path: targetPath, text: before}};
                    }}], label, undefined,
                    {exactText: true, preserveUnacknowledged: true, guard: () => {
                        if (!session.review.active()) return false;
                        checkGroup();
                        return true;
                    }});
                if (ordered) imagesByFile.set(target, {file: target, path: targetPath, text: after});
            } else undoOrder = await edits.replace([{file: target, before, after, validate: checkOrder}], label);
            // The synchronous process callback cannot observe a silent edit to another note.
            // Verify before acknowledging the pair, while guarded rollback still owns both writes.
            if (undoOrder) await peers?.verify();
        }
        const touched = [...new Set([...files, ...existing, ...(playlistFile ? [playlistFile] : [])])];
        const images = session ? [...imagesByFile.values()] : await Promise.all(touched.map(file => image(app, file)));
        // During the final reads another editor can change an already verified
        // title without advancing its stamps. Keep the whole group observed.
        const written = new Set(images.map(item => item.file));
        let changedPath: string | undefined;
        const observer = session && app.vault.on('modify', file => {
            if (file instanceof TFile && written.has(file)) changedPath = file.path;
        });
        try {
            if (session) {
                const recheck = await assertImages(app, images, true);
                if (link && playlist instanceof TFile && movie) {
                    await checkChoice?.verifyBytes?.();
                    await readListPlaylist(app, playlist, 'movie', root, checkSave, reviewedPlaylist);
                }
                recheck();
            }
            checkPublished();
            if (changedPath) throw new Error('Library: membership changed while saving · ' + changedPath);
        } finally {if (observer) app.vault.offref(observer);}
        let undone = false;
        const undo = async () => {
            if (undone) return;
            checkGroup();
            const recheckAssets = await created?.preflightPosters?.();
            const recheck = await assertImages(app, images, Boolean(session));
            for (const restore of restores) await restore.preflight();
            recheck(); recheckAssets?.();
            checkGroup();
            await undoOrder?.();
            checkRecovery();
            if (session) await removeNewPlaylist(() => recheck(newPlaylist));
            await undoMembership?.();
            for (const restore of [...restores].reverse()) await restore(checkGroup);
            if (!session) await removeNewPlaylist();
            if (created) {await assertImages(app, creationImages, Boolean(session)); checkGroup(); await created.undo();}
            await cleanFolders();
            undone = true;
        };
        return {files, undo};
    } catch (error) {
        // Never hide a rollback failure or overwrite an intervening user edit.
        if (review && !review.active() && (created || newPlaylist || playlistOffered || folders.length || restores.length)) throw retained(error);
        const failures: string[] = [];
        const reverse = async (action: () => Promise<void>) => {try {await action();} catch (failure) {failures.push(failure instanceof Error ? failure.message : 'Rollback failed');}};
        if (session && playlistOffered) {
            // The playlist may reference these titles. Keep them if we cannot prove its original order survived or was restored.
            const offered = playlistOffered;
            if (!offered.before) throw retained(error);
            try {
                checkGroup();
                await undoOrder?.();
                checkGroup();
                await assertImages(app, [offered.before], true);
            } catch (restoreError) {
                throw retained(new AggregateError([error, restoreError]));
            }
        } else if (undoOrder) await reverse(undoOrder);
        if (session && newPlaylist) {
            if (error instanceof Error && 'uncertainPaths' in error) throw retained(error, path);
            try {
                const linked = [...imagesByFile.values()].filter(item => item.file !== newPlaylist);
                const recheck = await assertImages(app, linked, true);
                await removeNewPlaylist(() => recheck());
            } catch (cleanupError) {
                throw retained(new AggregateError([error, cleanupError]), path);
            }
        }
        if (undoMembership) await reverse(undoMembership);
        for (const restore of [...restores].reverse()) await reverse(() => restore.rollback(checkGroup));
        if (!session && newPlaylist) await reverse(() => removeNewPlaylist());
        if (created) {
            const receipt = created;
            await reverse(async () => {
                await assertImages(app, creationImages, Boolean(session));
                checkGroup();
                await receipt.undo();
            });
        }
        await reverse(() => cleanFolders());
        if (failures.length) {
            if (session) throw retained(new AggregateError([error], failures.join(' · ')));
            throw new Error([failureMessage(error), ...failures].join(' · '));
        }
        throw error;
    } finally {peers?.close(); await release?.();}
}
