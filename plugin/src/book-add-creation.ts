import {assertWishlistDestination, watchWishlist, wishlistChoices} from './wishlist';
import type {App, TFile} from 'obsidian';
import {captureBookFolderScope, checkCurrentBookFolder, isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {readBookCandidateFrontmatter, readScopedBookBytes, replaceScopedBook} from './book-folder-replacement';
import {assertBookMove, renderBook, type BookSeed} from './media-add-writer-core';
import {pathKey, type MediaFolderRevision} from './media-folders';
import type {MediaCreationWriter} from './media-creation';
import {bindProductionAdd} from './plugin-creation';
import {BookFolderPropertiesError, ordinaryBookAddPeerProof, scanBookAddPeers, scanExplicitManualBookPeers, scanScopedBooks} from './book-folder-scan';
import {resolveFrontmatter} from './props';

export type BookAddCreationHost = ReturnType<typeof createBookAddCreationHost>;

/** Ordinary Add Book uses an opening folder handle and one settings revision through publication. */
export function createBookAddCreationHost(app: App, readSelection: () => MediaFolderRevision) {
    const {vault} = app;
    const destinations = (): string[] => wishlistChoices(app, 'book', ['Reading', 'Queue', 'Backlog', 'Wishlist', 'Index']);
    const checkDestination = (destination: string, current?: string) => assertWishlistDestination(app, 'book', destination, current);
    let disposed = false;
    const alive = () => !disposed;
    const writers = new Set<MediaCreationWriter>();
    const unconfirmedManualPaths = new Map<string, string>(), pendingManualPaths = new Set<string>();
    let current: ReturnType<typeof capture> | undefined;

    function capture(scope: BookFolderScope, ordinaryUnpinnedAdd: boolean) {
        const check = () => {
            if (!alive()) throw new Error('Library: Add Book is closed');
            checkCurrentBookFolder(vault, scope);
        };
        const includes = (file: TFile, path = file.path) => file.path === path && isScopedBookPath(path, scope)
            && vault.getFileByPath(path) === file;
        const read = async (file: TFile, path: string) => {
            check();
            if (!includes(file, path)) throw new Error('Library: the Book moved or was replaced');
            const text = await readScopedBookBytes(vault, file);
            check();
            if (!includes(file, path)) throw new Error('Library: the Book moved or was replaced');
            return text;
        };
        const members = () => vault.getMarkdownFiles().filter(file => isScopedBookPath(file.path, scope));
        type Row = {file: TFile; frontmatter: Record<string, unknown>};
        let writer: Promise<MediaCreationWriter> | undefined;
        const propertiesError = (error: unknown): never => {
            if (!(error instanceof BookFolderPropertiesError)) throw error;
            throw new Error(`Library couldn’t verify the Books folder. Review Properties in ${error.notePath} before trying again. No changes were made for this title.`, {cause: error});
        };

        const ordinary = {
            check, includes, read, isBook: isScopedBookNote,
            watchWishlist: (refresh: () => void) => watchWishlist(app, refresh),
            checkDestination,
            checkMove: assertBookMove,
            folderPath: scope.path,
            // A title-only seed has no author suffix. Preview the same leaf the scoped writer will use.
            manualPath(metadata: BookSeed, status: string, today: string) {
                const doc = renderBook(metadata, status, {grade: '', date: today}, today, []);
                const path = scope.path + '/' + doc.path.split('/').pop()!;
                if (!isScopedBookPath(path, scope)) throw new Error('Library: choose a different Book title');
                return path;
            },
            rows(): Row[] {
                check();
                return members().filter(file => includes(file)).flatMap(file => {
                    const frontmatter = resolveFrontmatter(app.metadataCache.getFileCache(file)?.frontmatter ?? {});
                    return isScopedBookNote(frontmatter) ? [{file, frontmatter}] : [];
                });
            },
            scan: async (newSearchCandidate = false, checkPhase?: () => void) => {
                const verifyScope = checkPhase ? () => {check(); checkPhase();} : check;
                try {
                    return ordinaryUnpinnedAdd && newSearchCandidate
                        ? await scanBookAddPeers(vault, scope, verifyScope) : await scanScopedBooks(vault, scope, verifyScope);
                }
                catch (error) {
                    // This Add preflight has not called its writer. Do not say this
                    // for the whole job: another selected title may already be saved.
                    return propertiesError(error);
                }
            },
            async add(request: Record<string, unknown>, label: string, verify?: () => void) {
                check();
                checkDestination(String(request.status));
                if (!verify) throw new Error('Library: verify the Books folder before creating a note');
                writer ??= import('./media-creation').then(({MediaCreationWriter}) => {
                    check();
                    const owned = new MediaCreationWriter(app, 'book', 'production', alive, undefined, undefined, scope);
                    writers.add(owned);
                    return owned;
                }).catch((error: unknown) => { writer = undefined; throw error; });
                const saved = await bindProductionAdd(app, 'book', await writer).add(request, label, {
                    silent: true, beforeCreate: verify,
                });
                return {...saved, image: {file: saved.files[0], path: saved.createdPath}};
            },
            replace(plan: {file: TFile; path: string; before: string; after: string}, _label: string, verify?: () => void, checkPhase?: () => void) {
                // A fresh cache can still find an existing title during Search. A
                // peer-only exception must not turn that into a replacement grant.
                const blocked = ordinaryBookAddPeerProof(vault, scope, verify)?.firstMarkerPath;
                if (blocked) throw new Error('Library: existing Books still require an exact folder check · ' + blocked);
                const before = readBookCandidateFrontmatter(plan.before);
                const after = readBookCandidateFrontmatter(plan.after);
                const destination = String(after.Status ?? after.status);
                const current = String(before.Status ?? before.status);
                return replaceScopedBook(app, scope, plan, alive, () => {
                    verify?.();
                    checkPhase?.();
                    checkDestination(destination, current);
                });
            },
        };
        return {...ordinary, get destinations() {return destinations();}, manualNewAttempt(title: string, destination: string, today: string, reviewedFiles: readonly TFile[] = []) {
            check();
            checkDestination(destination);
            if (!ordinaryUnpinnedAdd || typeof title !== 'string' || !title || title !== title.trim()
                || !destinations().includes(destination)) {
                throw new Error('Library: review the manual Book before adding');
            }
            const target = ordinary.manualPath({title, id: '', manual: true, authors: []}, destination, today);
            const key = pathKey(target);
            const checkAvailable = () => {
                const earlier = unconfirmedManualPaths.get(key);
                if (earlier) throw new Error('Library: could not confirm the earlier save · check ' + earlier + ' before adding again');
                if (pendingManualPaths.has(key)) throw new Error('Library: this manual Book is still saving');
            };
            checkAvailable();
            let scanStarted = false, submitted = false;
            let opened: Awaited<ReturnType<typeof scanExplicitManualBookPeers>> | undefined;
            return Object.freeze({
                check,
                async scan() {
                    check();
                    checkAvailable();
                    if (scanStarted || submitted) throw new Error('Library: start a new manual Book attempt');
                    scanStarted = true;
                    try {
                        opened = await scanExplicitManualBookPeers(vault, scope, target, check);
                        const {rows, verify, reserveQueuePosition} = opened;
                        const fold = (value: string) => value.replace(/\s*\(\d{4}\)\s*$/u, '').normalize('NFKD')
                            .replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/gu, '').replace(/[\p{P}\s]+/gu, ' ').trim();
                        const wanted = fold(title);
                        if (wanted && rows.some(({file, frontmatter}) => {
                            const name = frontmatter.Title ?? frontmatter.title;
                            return pathKey(file.path) !== key && [typeof name === 'string' ? name : '', file.basename].some(value => fold(value) === wanted)
                                && !reviewedFiles.includes(file);
                        })) throw new Error('Library: a matching Book needs review · reopen Add and check the library');
                        return {rows, verify, reserveQueuePosition};
                    } catch (error) {return propertiesError(error);}
                },
                async add(request: Record<string, unknown>, label: string, verify?: () => void) {
                    check();
                    if (!opened || submitted || verify !== opened.verify) throw new Error('Library: verify the manual Books folder before creating a note');
                    submitted = true;
                    const seed = request.metadata as Partial<BookSeed> | undefined;
                    if (request.status !== destination || !seed || Object.keys(seed).length !== 4
                        || seed.manual !== true || seed.id !== '' || seed.title !== title
                        || !Array.isArray(seed.authors) || seed.authors.length) {
                        throw new Error('Library: the manual Book changed; review it again');
                    }
                    checkAvailable();
                    const disarm = opened.arm();
                    pendingManualPaths.add(key);
                    try {
                        return await ordinary.add({...request, metadata: {title, id: '', manual: true, authors: []}}, label, verify);
                    } catch (error) {
                        if (alive() && error instanceof Error && 'hasPartialWrites' in error && error.hasPartialWrites === true) {
                            unconfirmedManualPaths.set(key, target);
                        }
                        throw error;
                    } finally {disarm(); pendingManualPaths.delete(key);}
                },
            });
        }};
    }

    return {
        open(pinned?: BookFolderScope) {
            if (!alive()) throw new Error('Library: Add Book is closed');
            if (pinned) {
                checkCurrentBookFolder(vault, pinned);
                return capture(pinned, false);
            }
            if (current) {
                try { current.check(); return current; }
                catch { current = undefined; }
            }
            return current = capture(captureBookFolderScope(vault, readSelection), true);
        },
        dispose() {
            disposed = true;
            current = undefined;
            for (const writer of writers) writer.dispose();
            writers.clear();
            pendingManualPaths.clear();
            unconfirmedManualPaths.clear();
        },
    };
}
