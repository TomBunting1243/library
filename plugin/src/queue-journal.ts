import {NoteFeedback} from './undo-feedback';
import {editorsAgree, NEWER_EDITOR, UNSAVED_EDITOR} from './editor-write-guard';
import {orderMedium, orderValue, selectionSnapshot, type OrderField, type OrderPin, type OrderScope} from './base-order';
import {reportError} from './error-report';
import {claimPublication, stalePublication, type PublicationOwner} from './publication-owner';
import {checkWishlistStatus, statusChanges} from './status-change';
import {assertWishlistDestination} from './wishlist';

import {editMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {checkCurrentBookFolder, checkOriginalBookFolder, isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {readScopedBookBytes} from './scoped-book-bytes';
import type {replaceScopedBook} from './book-folder-replacement';
import type {BookBatchScope} from './book-batch-scope';
import {scanScopedBooks} from './book-folder-scan';
import {isTrackingPath} from './tracking-fence';
import {isScopedMovieNote} from './movie-note-eligibility';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {resolveFrontmatter} from './props';
import {stringValue} from './lens';
import {BOOK_STATUS_ORDER} from './media-lens-schemas';
import {statusPatch} from './status-change-core';
import {finishedValue} from './book-signals-core';
import {tvToday} from './tv-writer';
import {editorMediaFromFrontmatter} from './editor-media';
import type {App, TFile} from 'obsidian';
import {canonicalNotePath} from './command-context';
import {ProductionEdits, productionTarget} from './production-edits';
import {keepBom, sameNoteText} from './note-bom';
export interface FavouriteScope extends BookBatchScope {
    active: (savedMovie?: (file: TFile) => boolean) => boolean;
}
interface Target {
    file: TFile;
    expectedPath?: string;
    expectedContent?: string;
    expectedQueuePosition?: number | null;
    expectedMedium?: string;
    expectedSelection?: string;
    expectedRank?: number | null;
}
export interface QueuePositionChange extends Target {position: number;}
type StatusChange = Target & {status: string};
type Change = Target & {position?: number; status?: string; rank?: number | null; favourite?: boolean};
type BookReceipt = Awaited<ReturnType<typeof replaceScopedBook>>;
type Planned = {order?: OrderPin; file: TFile; path: string; before: string; fm?: Record<string, unknown>; folder?: BookFolderScope};
const sourceFields = (text: string) => /^\uFEFF?---(?:\r?\n|$)/u.test(text) ? splitMediaFrontmatter(text).fm : {};
type Transform = (change: Change, source: Planned, reserveBook?: () => number) => string;
type Playlist = Readonly<{file: TFile; path: string; medium: string; on: boolean}>;
export interface JournalEntry {
    file: TFile; path: string; before: string; after: string; exactText?: boolean;
    /** A forward offer could not be inspected, or a restore callback already offered these bytes. */
    mayHavePreimage?: boolean;
}
type Entry = JournalEntry & {order?: OrderPin; partialGroup?: true; book?: BookReceipt; folder?: BookFolderScope; canRestore?: () => boolean; owner?: PublicationOwner};
/** An observed conflict is terminal. A failed storage operation can be retried explicitly. */
class RestoreConflict extends Error {}
const journals = new WeakMap<App, QueueJournal>();
export function recoveryJournal(app: App): QueueJournal {return journals.get(app) ?? new QueueJournal(app);}
export interface QueueJournalResult {id:string;changed:number;}



export class QueueJournal {
    #journal=new Map<string,Entry[]>(); #pending=false; #disposed=false; #sequence=0;
    constructor(private app:App,private available:()=>boolean=()=>true) {journals.set(app,this);}
    /** Failed production rollback preimages remain host-only; never evict unresolved recovery entries. */
    retainRollback(entries: Entry[]): string {const id='library-recovery-'+ ++this.#sequence;this.#journal.set(id,entries.map(entry=>({...entry})));return id;}
    /** Keep the originating lifetime on the journal's copies, even if retry bypasses the toast. */
    retainGuardedRollback(entries: Entry[], active: () => boolean, owners?: readonly PublicationOwner[]): string {
        if (owners && owners.length !== entries.length) throw Error('Library: missing recovery owner');
        const id = this.retainRollback(entries);
        for (const [i, entry] of this.#journal.get(id)!.entries()) {
            if (owners) entry.owner = owners[i];
            const prior = entry.canRestore;
            entry.canRestore = prior ? () => active() && prior() : active;
        }
        return id;
    }
    /** Keep the original toast and Recent changes action only while this recovery is still live. */
    async retryRollback(id: string): Promise<void> {
        const entries = this.#journal.get(id);
        if (!entries?.length || entries.some(entry => !entry.canRestore)) throw Error('Undo unavailable');
        return this.retryAction(id);
    }
    /** Year Rank uses ordinary queue receipts, separate from guarded production recovery.
     * Scoped Book restorations keep their existing, separate conflict semantics. */
    async retryYearRank(id: string): Promise<void> {
        const entries = this.#journal.get(id);
        if (!id.startsWith('library-queue-') || !entries?.length) throw Error('Undo unavailable');
        if (entries.some(entry => entry.book || !entry.exactText)) return this.undo(id);
        return this.retryAction(id);
    }
    private async retryAction(id: string): Promise<void> {
        try {await this.undo(id);}
        catch (cause) {
            const pending = this.#journal.get(id);
            if (cause instanceof RestoreConflict || !pending?.length) throw cause;
            for (const entry of pending) this.check(entry);
            const paths = pending.map(entry => entry.path);
            throw Object.assign(new NoteFeedback('Library: Undo interrupted. Check ' + paths.join(', ') + ' before retrying.', paths, {cause}),
                {retryableUndo: true, uncertainPaths: paths});
        }
    }
    private check(entry: Pick<Entry, 'file' | 'path' | 'order' | 'canRestore' | 'owner'>, scoped = false): void {
        if (this.#disposed || !this.available()) throw Error('preview unavailable');
        // Recovery can outlive the caller that admitted a replacement. Check its lifetime
        // around the preflight read and again inside the atomic restore callback.
        if (entry.order?.original() === false || entry.canRestore?.() === false) throw Error('Library: Undo unavailable');
        if (entry.owner && !entry.owner.owns()) throw new RestoreConflict('file changed');
        const {file, path} = entry;
        if (!canonicalNotePath(path) || !path.endsWith('.md') || path.split('/').some(part => part.toLowerCase() === 'resume_session.md')
            || !(scoped || entry.order || path.startsWith('Projects/Library System/') || path.startsWith('Library/') && productionTarget(file))) {
            throw Error('preview only');
        }
        if (file.path !== path || this.app.vault.getFileByPath(path) !== file) throw Error('file changed');
    }

    private checkOrder(source: Planned, field: OrderField, expected: number | null | undefined): void {
        const fm = source.fm!;
        const message = field === 'Year Rank' ? 'ranking' : source.folder ? 'Book queue' : 'queue';
        const value = orderValue(field, fm[field]), medium = orderMedium(source.path, fm, field);
        if (value === undefined || expected !== undefined && value !== expected
            || (source.order || ProductionEdits.usesScopedBooks(this.app)) && !medium
            || source.order && medium !== source.order.medium) {
            throw Error('Library: the ' + message + ' changed. Reopen the Base.');
        }
    }

    async setPositions(changes: QueuePositionChange[], books?: BookBatchScope, peers: readonly Target[] = []): Promise<QueueJournalResult> {
        return this.setGroup(changes, (change, source) => {
            if (source.folder && statusOf(source.fm!) !== 'Queue') throw Error('Library: this Book left the queue');
            if (books) this.checkOrder(source, 'Queue Position', change.expectedQueuePosition);
            return editMediaFrontmatter(source.before, fm => {fm['Queue Position'] = change.position!;});
        }, books, undefined, peers, 'Queue Position');
    }

    async setStatuses(changes: StatusChange[], books?: BookBatchScope, selection = false): Promise<QueueJournalResult> {
        const plan = statusChanges(this.app);
        let writer: typeof import('./media-add-writer-core') | undefined;
        const wishlist = new Set<'book' | 'game'>();
        // Retain the live setting check for every publication, including the scoped Book callback.
        const prepare = async () => {
            if (books?.folder && changes.some(change => ['Reading', 'Completed', 'Wishlist'].includes(change.status))) {
                writer = await import('./media-add-writer-core');
            }
            return () => {for (const medium of wishlist) assertWishlistDestination(this.app, medium, 'Wishlist');};
        };
        return this.setGroup(changes, (change, source, reserveBook) => {
            const value = change.status;
            if (!value) throw Error('invalid status');
            if (!/^\uFEFF?---\r?\n/u.test(source.before)) throw Error('invalid frontmatter');
            if (value === 'Wishlist') {
                const fields = source.fm ?? sourceFields(source.before);
                const medium = checkWishlistStatus(this.app, source.file, fields, true);
                if ((fields.Status ?? fields.status) === value) return source.before;
                wishlist.add(medium);
            }
            return editMediaFrontmatter(source.before, fm => {
                if (selection && !source.folder) {
                    const media = editorMediaFromFrontmatter(source.file, fm);
                    if (!media || media.status !== value && (media.medium === 'game'
                        ? value === 'In Progress' || value === 'Completed' || media.status === 'In Progress'
                        : value === 'Completed' && !media.fm['Date Completed']) ) {
                        throw Error('Library: change this title one at a time');
                    }
                }
                if (source.folder && writer) {
                    const today = tvToday();
                    writer.assertBookMove(source.before, value, today);
                    if (value === 'Completed') writer.assertHeldBookRestoration(source.before, today);
                }
                const patch = source.folder ? bookStatus(fm, value, reserveBook) : plan(source.file, fm, value);
                Object.assign(fm, patch);
            });
        }, books, prepare);
    }

    /** Opt-in selection edits share the same exact note receipts as grouped status and queue moves. */
    async setFavourites(changes: Target[], on: boolean, books: FavouriteScope): Promise<QueueJournalResult> {
        // An Obsidian save can evict the published note's cache while a sibling is still pending.
        // Only this Favourite transaction can present its own read-back Movie receipts.
        const savedMovies = new Map<TFile, PublicationOwner>();
        const savedMovie = (file: TFile) => savedMovies.get(file)?.owns() === true;
        return this.setGroup(changes, (_change, source) => editMediaFrontmatter(source.before, fm => {
            const key = Object.prototype.hasOwnProperty.call(fm, 'favorite') ? 'favorite' : 'Favorite';
            if (key === 'favorite' && Object.prototype.hasOwnProperty.call(fm, 'Favorite')
                || fm[key] != null && typeof fm[key] !== 'boolean') throw Error('Library: check the Favorite property before editing.');
            if ((fm[key] === true) !== on) fm[key] = on;
        }), {folder: books.folder, active: () => books.active(savedMovie), savedMovies});
    }
    async setPlaylists(changes: Target[], playlist: Playlist, books: BookBatchScope): Promise<QueueJournalResult> {
        const playlistModel = await import('./production-playlists');
        const {memberships, playlistLink, playlistTarget, toggledPlaylists} = playlistModel;
        return this.setGroup(changes, (_change, source) => {
            if (source.folder && playlist.medium !== 'book') throw Error('Library: select a Books playlist');
            const medium = source.folder ? 'book' : editorMediaFromFrontmatter(source.file, source.fm ?? {})?.medium;
            if (medium !== playlist.medium) throw Error('Library: the note is no longer the playlist’s media type');
            return editMediaFrontmatter(source.before, fm => {
                if (playlistTarget(this.app, playlistLink(playlist.file), source.path) !== playlist.file) throw Error('Library: the playlist moved');
                if (memberships(this.app, source.file, fm).includes(playlist.file) !== playlist.on) {
                    fm.Playlists = toggledPlaylists(this.app, source.file, playlist.file, playlist.on, fm);
                }
            });
        }, books, () => this.playlistGuard(playlist, playlistModel, playlist.medium === 'book' ? books.folder : undefined));
    }
    async setYearRanks(changes: Array<Target & {rank: number | null}>, books: BookBatchScope, peers: readonly Target[] = []): Promise<QueueJournalResult> {
        return this.setGroup(changes, (change, source) => {
            if (change.rank !== null && (!Number.isSafeInteger(change.rank) || change.rank! < 1)) throw Error('invalid year rank');
            this.checkOrder(source, 'Year Rank', change.expectedRank);
            return editMediaFrontmatter(source.before, fm => {fm['Year Rank'] = change.rank ?? undefined;});
        }, books, undefined, peers, 'Year Rank');
    }

    private async prepare(target: Target, books?: OrderScope, field?: OrderField): Promise<Planned> {
        const {file} = target, path = target.expectedPath ?? file.path;
        const order = field && books?.pinOrder?.(file, field);
        const folder = books?.folder, candidate = Boolean(folder && isScopedBookPath(path, folder));
        this.check({file, path, order}, candidate);
        if (books && (!books.active() || isTrackingPath(path))) throw Error('Library: this selection is unavailable');
        const before = await (books ? readScopedBookBytes(this.app.vault, file) : this.app.vault.read(file));
        this.check({file, path, order}, candidate);
        if (target.expectedContent !== undefined && !sameNoteText(before, target.expectedContent)) throw Error('file changed');
        if (!books) return {file, path, before};
        const fm = sourceFields(before);
        if (target.expectedSelection !== undefined && selectionSnapshot(fm) !== target.expectedSelection)
            throw Error('Library: the selection changed. Review the notes and try again.');
        const book = isScopedBookNote(fm);
        const medium = book ? 'book' : editorMediaFromFrontmatter(file, fm)?.medium;
        if (target.expectedMedium && medium !== target.expectedMedium) throw Error('Library: the media type changed');
        if (isTrackingFrontmatter(fm)) throw Error('Library: this media type is unavailable');
        if (book && (order || candidate || !path.startsWith('Projects/Library System/'))) {
            if (!folder || !candidate) throw Error('Library: the Book is outside the confirmed Books folder');
            checkCurrentBookFolder(this.app.vault, folder);
            return {file, path, before, fm, folder, order};
        }
        this.check({file, path, order});
        return {file, path, before, fm, order};
    }

    private async playlistGuard(playlist: Playlist, model: typeof import('./production-playlists'), books?: BookFolderScope): Promise<() => void> {
        const {file, path, medium} = playlist;
        if (books) checkCurrentBookFolder(this.app.vault, books);
        const selected = books && path.startsWith(books.path + '/Playlists/');
        this.check({file, path}, Boolean(selected));
        return model.reviewTitlePlaylist(this.app, file, medium, path, books);
    }

    private async setGroup(changes: Change[], transform: Transform, books?: OrderScope & {savedMovies?: Map<TFile, PublicationOwner>}, prepareGroup?: () => Promise<(() => void) | void>,
        peers: readonly Target[] = [], field?: OrderField): Promise<QueueJournalResult> {
        if (this.#pending) throw Error('move pending');
        this.#pending = true;
        const id = 'library-queue-' + ++this.#sequence, done: Entry[] = [], residual: Entry[] = [];
        try {
            if (!changes.length || new Set(changes.map(x => x.file)).size !== changes.length) throw Error('invalid queue changes');
            const scopedOrder = field && typeof books?.pinOrder === 'function';
            const savedOrderTitles = scopedOrder ? new Map<TFile, PublicationOwner>() : undefined;
            const forward = changes.map(({file}) => {
                if (ProductionEdits.usesScopedBooks(this.app) && file.path.toLowerCase().startsWith('projects/library system/media pages/')) {
                    throw Error('The selection changed. Review the notes and try again.');
                }
                const check = ProductionEdits.forwardGuard(this.app, file, scopedOrder ? 'order' : 'queue', savedOrderTitles ?? books?.savedMovies);
                return (source?: Planned) => {
                    check(source?.before);
                    if (field && source && !books && ProductionEdits.usesScopedBooks(this.app)
                        && !orderMedium(source.path, sourceFields(source.before), field)) {
                        throw Error('The selection changed. Review the notes and try again.');
                    }
                };
            });
            const sources: Planned[] = [];
            for (const change of changes) {
                if (change.position !== undefined && !Number.isFinite(change.position)) throw Error('invalid queue position');
                const source = await this.prepare(change, books, field);
                forward[sources.length](source);
                sources.push(source);
            }
            const orderPeers = books && field ? await this.orderWitnesses(peers, sources, books, field) : [];
            const checkPrepared = await prepareGroup?.();
            const folder = sources.find(source => source.folder)?.folder;
            const checkForward = () => {
                if (books && !books.active()) throw Error('Library: this selection is unavailable');
                if (savedOrderTitles) for (const owner of savedOrderTitles.values()) if (!owner.owns()) throw new RestoreConflict('file changed');
                forward.forEach((check, i) => {if (!sources[i].folder) check();});
                if (folder) checkCurrentBookFolder(this.app.vault, folder);
                for (const source of sources) {
                    this.check(source, Boolean(source.folder));
                    if (source.order && !source.order.current()) throw Error('The selection changed. Review the notes and try again.');
                }
                if (checkPrepared) checkPrepared();
                for (const verify of orderPeers) verify();
            };
            const needsPosition = sources.some((source, i) => source.folder && changes[i].status === 'Queue' && !hasQueuePosition(source.fm!));
            const scan = folder && needsPosition
                ? await scanScopedBooks(this.app.vault, folder, checkForward, new Set(changes.map(change => change.file))) : undefined;
            const previousTail = sources.reduce((tail, source) => source.folder && hasQueuePosition(source.fm!)
                ? Math.max(tail, Number(source.fm!['Queue Position'])) : tail, 0);
            const reserve = scan && (() => scan.reserveQueuePosition(previousTail));
            const planned = sources.map((source, i) => ({
                file: source.file, path: source.path, before: source.before, folder: source.folder, order: source.order,
                after: transform(changes[i], source, reserve), exactText: Boolean(books),
            })).filter((entry, index) => entry.before !== entry.after || (!books && changes[index].status !== 'Wishlist'));
            const bytes = planned.reduce((total, entry) => total + 2 * (entry.before.length + entry.after.length), 0);
            if (bytes > 32 * 1024 * 1024) throw Error('queue exceeds Undo capacity');
            const verify = () => {checkForward(); scan?.verify();};
            const writer = folder ? await import('./book-folder-replacement') : undefined;
            // Preflight the full selection before the first write, including no-op members of scoped actions.
            for (const source of sources) {
                verify();
                const current = await (books ? readScopedBookBytes(this.app.vault, source.file) : this.app.vault.read(source.file));
                if (books ? current !== source.before : !sameNoteText(current, source.before)) throw Error('file changed');
            }
            for (const entry of planned) {
                verify();
                if (entry.folder) {
                    const book = await writer!.replaceScopedBook(this.app, entry.folder, entry, () => !this.#disposed && this.available(), verify);
                    done.push({...entry, book});
                } else {
                    const saved = await this.publish(entry, verify, done, residual);
                    // publish() already checked process acknowledgement and the exact on-disk postimage.
                    if (saved.order && saved.owner) savedOrderTitles?.set(saved.file, saved.owner);
                    if (books?.savedMovies && saved.owner
                        && saved.path.slice(0, saved.path.lastIndexOf('/')) === LEGACY_MEDIA_FOLDERS.movie
                        && isScopedMovieNote(sourceFields(saved.before), saved.path)) {
                        books.savedMovies.set(saved.file, saved.owner);
                    }
                }
            }
            if (books) await this.verifySavedGroup(done, verify);
            else verify();
            if (this.#disposed) throw Error('preview unloaded after write');
            if (done.length) this.remember(id, done);
            return {id, changed: done.length};
        } catch (error) {
            // An unreadable last offer is already in residual. Only independently
            // confirmed publications can be compensated on this attempt.
            for (const entry of [...done].reverse()) {
                try {await this.restore(entry, true);}
                catch {residual.push(entry);}
            }
            const recoverable = residual.filter(item =>
                (!item.owner || item.owner.owns()) && item.book?.recoveryState?.() !== 'superseded');
            if (recoverable.length && !this.#disposed) {
                reportError('note-rollback', error);
                this.#journal.set(id, recoverable.reverse().map(item => ({...item, partialGroup: true})));
                throw new QueuePartialError(id, recoverable.length, error);
            }
            throw error;
        } finally {this.#pending = false;}
    }

    private async orderWitnesses(peers: readonly Target[], sources: readonly Planned[], books: BookBatchScope, field: OrderField): Promise<Array<() => void>> {
        const folder = sources.find(source => source.folder)?.folder;
        const changed = () => Error(folder ? 'Library: the Book queue changed; try again' : 'Library: the order changed. Reopen the Base.');

        return Promise.all(peers.filter(peer => !sources.some(source => source.file === peer.file)).map(async peer => {
            const {file} = peer, {mtime, ctime, size} = file.stat;
            const source = await this.prepare(peer, books, field);
            const forward = ProductionEdits.forwardGuard(this.app, file, source.order ? undefined : 'queue');
            forward(source.before);
            if (field === 'Year Rank') this.checkOrder(source, 'Year Rank', peer.expectedRank);
            else this.checkOrder(source, 'Queue Position', peer.expectedQueuePosition);
            const {path} = source;
            const verify = () => {
                forward();
                if (source.order && !source.order.current()) throw changed();
                if (source.folder) checkCurrentBookFolder(this.app.vault, source.folder);
                if (file.path !== path || (source.folder && !isScopedBookPath(file.path, source.folder)) || this.app.vault.getFileByPath(path) !== file
                    || file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) throw changed();
            };
            verify();
            return verify;
        }));
    }

    private async verifySavedGroup(entries: readonly Entry[], verify: () => void): Promise<void> {
        const markers = entries.map(({file}) => ({...file.stat}));
        for (const entry of entries) {
            verify();
            if (await readScopedBookBytes(this.app.vault, entry.file) !== entry.after) throw Error('Library: a saved note changed');
        }
        verify();
        for (const [i, {file}] of entries.entries()) {
            const {mtime, ctime, size} = markers[i];
            if (file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) throw Error('Library: a saved note changed');
        }
    }

    private async publish(entry: Entry, verify: () => void, done: Entry[], residual: Entry[]): Promise<Entry> {
        let offered: Entry | undefined;
        try {
            const saved = await this.app.vault.process(entry.file, current => {
                verify();
                if (entry.exactText ? current !== entry.before : !sameNoteText(current, entry.before)) throw Error('file changed');
                if (!editorsAgree(this.app, entry.file, current)) throw Error(UNSAVED_EDITOR);
                const after = entry.exactText ? entry.after : keepBom(current, entry.after);
                // A rejected process promise may still have published these exact bytes.
                offered = {...entry, before: current, after, exactText: true, owner: claimPublication(entry.file, current, after)};
                return after;
            });
            if (!offered || saved !== offered.after || entry.exactText && await readScopedBookBytes(this.app.vault, entry.file) !== entry.after) {
                throw Error('file changed');
            }
            // The initial vault.read may have stripped a BOM. Keep the callback's
            // actual preimage and postimage for earlier members of a failed group too.
            done.push(offered);
            return offered;
        } catch (error) {
            if (!offered || !offered.owner?.owns()) throw error;
            const uncertain = () => Error('Library: could not verify the group save · check ' + entry.path, {cause: error});
            const original = () => entry.file.path === entry.path && this.app.vault.getFileByPath(entry.path) === entry.file;
            if (!original()) throw uncertain();
            const {mtime, ctime, size} = entry.file.stat;
            let current: string;
            try {current = await this.app.vault.adapter.read(entry.path);}
            catch {
                // Retry owns the exact callback images, never a BOM-stripped planning read.
                // Without a readback even an unpublished offer still needs explicit resolution.
                if (original() && offered.owner.owns()) residual.push({...offered, mayHavePreimage: true});
                throw uncertain();
            }
            if (!offered.owner.owns()) throw error;
            if (!original()) throw uncertain();
            const stat = entry.file.stat;
            if (stat.mtime !== mtime || stat.ctime !== ctime || stat.size !== size) {
                residual.push({...offered, mayHavePreimage: true});
                throw uncertain();
            }
            if (current !== offered.before) {
                if (current !== offered.after) throw uncertain();
                done.push(offered);
            } else offered.owner.release();
            throw error;
        }
    }

    private remember(id: string, entries: Entry[]): void {
        this.#journal.set(id, entries);
        while (this.#journal.size > 32 || [...this.#journal.values()].flat().reduce((bytes, entry) =>
            bytes + 2 * (entry.before.length + entry.after.length), 0) > 32 * 1024 * 1024) {
            const oldest = [...this.#journal.keys()].find(key => !key.startsWith('library-recovery-'));
            if (!oldest) break;
            this.#journal.delete(oldest);
        }
    }

    /** A reply alone cannot settle a restore. Inspect the pinned original even
     * when the host rejects or fulfills with a different string. */
    private async verifyRestore(entry: Entry, expected: string, failure?: {cause: unknown}): Promise<void> {
        const {vault} = this.app;
        const check = () => {
            this.check(entry, Boolean(entry.book && entry.folder));
            if (entry.folder) checkOriginalBookFolder(vault, entry.folder);
        };
        check();
        const {mtime, ctime, size} = entry.file.stat;
        const message = 'Library: could not verify Undo · check ' + entry.path;
        const unchanged = () => {
            check();
            const stat = entry.file.stat;
            if (stat.mtime !== mtime || stat.ctime !== ctime || stat.size !== size) throw new RestoreConflict(message, failure);
        };
        let current: string;
        try {
            current = typeof vault.readBinary === 'function'
                ? await readScopedBookBytes(vault, entry.file) : await vault.adapter.read(entry.path);
        } catch (error) {
            unchanged();
            if (!failure) throw error;
            throw new AggregateError([failure.cause, error], message, {cause: failure.cause});
        }
        unchanged();
        if (current === expected) {entry.owner?.release(); return;}
        if (current !== entry.after) throw new RestoreConflict(message, failure);
        // Unpublished: leave the same exact postimage available for explicit retry.
        if (failure) throw failure.cause;
        throw Error(message);
    }

    private async restore(entry: Entry, rollback = false, checkGroup?: () => void): Promise<void> {
        let offered: string | undefined, restored: string;
        try {
            if (entry.book) {
                if (rollback) await entry.book.rollback();
                else await entry.book(checkGroup);
                return;
            }
            restored = await this.app.vault.process(entry.file, current => {
                this.check(entry);
                checkGroup?.();
                if (entry.exactText ? current !== entry.after : !sameNoteText(current, entry.after)) throw new RestoreConflict('file changed');
                if (!editorsAgree(this.app, entry.file, current)) throw new RestoreConflict(NEWER_EDITOR);
                offered = entry.exactText ? entry.before : keepBom(current, entry.before);
                // A lost reply or failed verification can leave the original text on disk.
                if (entry.exactText) entry.mayHavePreimage = true;
                return offered;
            });
        } catch (error) {
            // The scoped Book writer marks an uncertain publication only after offering its preimage.
            if (entry.book && error instanceof Error && 'hasPartialWrites' in error && error.hasPartialWrites === true) offered = entry.before;
            if (offered === undefined) throw error;
            return this.verifyRestore(entry, offered, {cause: error});
        }
        if (entry.exactText) {
            if (offered === undefined) throw new RestoreConflict('Library: restore callback missing · ' + entry.path);
            const failure = restored === offered ? undefined : {cause: Error('Library: unexpected Undo acknowledgement · ' + entry.path)};
            await this.verifyRestore(entry, offered, failure);
        }
    }

    async undo(id: string): Promise<void> {
        if (this.#pending) throw Error('move pending');
        const entries = this.#journal.get(id);
        if (!entries) throw Error('Undo unavailable');
        this.#pending = true;
        try {
            const remaining: Entry[] = [], settled: Array<() => void> = [];
            for (const entry of entries) {
                if (entry.book) {
                    // A partial action only covers still-owned failures. An ordinary
                    // successful group always keeps its strict all-peer preflight.
                    const state = entry.partialGroup && entry.book.recoveryState?.();
                    if (state === 'superseded') continue;
                    if (state === 'busy') throw Object.assign(new Error('Library: a Book is still being saved. Try Undo again.'), {retryableUndo: true});
                    await entry.book.preflight();
                    remaining.push(entry);
                    continue;
                }
                this.check(entry);
                const canSettle = entry.exactText && entry.mayHavePreimage && (entry.canRestore || id.startsWith('library-queue-'));
                const stamp = canSettle ? {...entry.file.stat} : undefined;
                const current = await (entry.exactText ? this.app.vault.adapter.read(entry.path) : this.app.vault.read(entry.file));
                this.check(entry);
                // Only an unverified offer or a restore callback can explain an original
                // preimage. A normal first Undo still requires the exact postimage.
                if (stamp && current === entry.before) {
                    settled.push(() => {
                        this.check(entry);
                        const {mtime, ctime, size} = entry.file.stat;
                        if (stamp.mtime !== mtime || stamp.ctime !== ctime || stamp.size !== size) throw new RestoreConflict('file changed');
                    });
                    continue;
                }
                if (entry.exactText ? current !== entry.after : !sameNoteText(current, entry.after)) throw new RestoreConflict('file changed');
                if (!editorsAgree(this.app, entry.file, current)) throw new RestoreConflict(NEWER_EDITOR);
                remaining.push(entry);
            }
            if (entries.length && !remaining.length && !settled.length) throw new RestoreConflict('Library: newer Book edits prevent Undo');
            for (const verify of settled) verify();
            // A peer may have been superseded while we awaited the last read.
            for (const entry of remaining) if (!entry.book) this.check(entry);
            if (settled.length) {
                const pending = new Set(remaining);
                for (const entry of entries) if (!pending.has(entry)) entry.owner?.release();
            }
            const stale = stalePublication(remaining);
            const books = new Set(remaining.filter(item => item.book));
            const checkGroup = (restoring?: Entry) => {
                if (stale()) throw new RestoreConflict('file changed');
                // A Book holds its own lock during its transform. A peer holding
                // that lock can already have written with its reply pending.
                for (const item of books) {
                    if (item === restoring) continue;
                    // A later grade can arrive while another member is being read.
                    // Do not change the set under this click. On an explicit retry
                    // recheck every remaining receipt and skip only proven successors.
                    const state = item.partialGroup && item.book?.recoveryState?.();
                    if (state === 'busy' || state === 'superseded') {
                        throw Object.assign(new Error('Library: a Book changed during recovery. Check the notes and try Undo again.'), {retryableUndo: true});
                    }
                    item.book?.checkCurrentReceipt?.();
                }
            };
            try {
                for (const entry of [...remaining].reverse()) {
                    checkGroup();
                    if (entry.book && (this.#disposed || !this.available())) throw Error('Undo unavailable');
                    await this.restore(entry, false, () => checkGroup(entry));
                    books.delete(entry);
                    remaining.pop();
                }
            } finally {
                if (remaining.length && !this.#disposed) this.#journal.set(id, remaining);
                else this.#journal.delete(id);
            }
        } finally {this.#pending = false;}
    }
    status():{pending:boolean;undoEntries:number} {return {pending:this.#pending,undoEntries:this.#journal.size};}
    dispose():void {this.#disposed=true;this.#journal.clear();if(journals.get(this.app)===this)journals.delete(this.app);}
}
const statusOf = (fm: Record<string, unknown>) => stringValue(resolveFrontmatter(fm).Status ?? '').replace(/[*"]/gu, '').trim();
const hasQueuePosition = (fm: Record<string, unknown>) => statusOf(fm) === 'Queue'
    && Number.isFinite(Number(fm['Queue Position'])) && Number(fm['Queue Position']) > 0;
function bookStatus(fm: Record<string, unknown>, value: string, reserve?: () => number): Record<string, unknown> {
    if (!BOOK_STATUS_ORDER.includes(value)) throw Error('Library: this Book status is unavailable');
    const old = statusOf(fm), finished = finishedValue(resolveFrontmatter(fm));
    if (value === 'Completed' && value !== old && (!finished || old === 'Reading')) {
        throw Error('Library: log this Book one at a time');
    }
    const patch = statusPatch(fm, value);
    if (!Object.hasOwn(fm, 'Status') && Object.hasOwn(fm, 'status')) delete patch.Status;
    if (value === 'Queue' && !hasQueuePosition(fm)) {
        if (!reserve) throw Error('Library: the Book queue is unavailable');
        patch['Queue Position'] = reserve();
    }
    return patch;
}
export class QueuePartialError extends Error {constructor(public readonly undoId:string,public readonly remaining:number,cause:unknown){super('Queue partly changed; newer edits preserved. Undo remaining changes.',{cause});}}
