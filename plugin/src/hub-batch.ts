import {assertWishlistDestination, wishlistChoices, WishlistDisabledError, watchWishlist} from './wishlist';
import {playlistDirectory} from './playlist-source';
import {libraryMotionReduced, onLibraryMotionChange} from './motion-preference';
import {setIcon, type App, type TFile, type WorkspaceLeaf} from 'obsidian';
import {copyList, copySource, countWords} from './copy-list';
import {confirmAction} from './confirm-action';
import {menuFrom, type MenuEntry} from './dashboard-ui';
import {editorMedia, quickSheetMedia, type EditorMedia} from './editor-media';
import {displayStatus} from './display-format';
import type {HubSelection} from './hub-selection';
import {mediaStatuses, type Medium} from './media-lens-schemas';
import {bindOwnedRoot} from './mobile-sheet';
import {ProductionEdits, productionTarget, statusPatch, type ProductionPatch} from './production-edits';
import {PLAYLIST_ROOTS, pickPlaylists, reviewTitlePlaylist} from './production-playlists';
import {playlistMembershipUpdate} from './playlist-add-membership';
import {splitMediaFrontmatter} from './media-frontmatter';
import {isTrackingFrontmatter, matchesRetainedWriteKind} from './tracking-write-retired';
import {isTrackingPath} from './tracking-fence';
import {captureBookBatchScope, type BookBatchScope} from './book-batch-scope';
import {isScopedBookNote, isScopedBookPath} from './book-folder-scope';
import type {MediaFolderRevision} from './media-folders';
import {QueuePartialError, type FavouriteScope, type QueueJournal, type QueueJournalResult} from './queue-journal';
import {showToast, toastMessage, undoToast} from './undo-toast';






export interface BatchItem {file: TFile; patch: ProductionPatch}
type FM = Record<string, unknown>;
export const CONFIRM_OVER = 50;
const QUEUE_ROOTS: Partial<Record<Medium, string>> = {movie: 'Library/Movies/', book: 'Library/Books/', game: 'Library/Video Games/'};
const raw = (app: App, file: TFile): FM => app.metadataCache.getFileCache(file)?.frontmatter ?? {};

/** The header's rule for one title: these answers need its sheet. Already there asks nothing. */
export function needsSheet(media: EditorMedia, value: string): boolean {
    if (value === media.status) return false;
    if (media.medium === 'game') return value === 'In Progress' || value === 'Completed' || media.status === 'In Progress';
    return value === 'Completed' && !media.fm['Date Completed'];
}
/** The statuses every selected title has, each marked when a title among them would need its sheet. */
export function statusRows(media: readonly EditorMedia[], app?: App): Array<{value: string; blocked: boolean}> {
    if (!media.length) return [];
    return wishlistChoices(app, media[0].medium, mediaStatuses(media[0].medium)).filter(value => media.every(item => mediaStatuses(item.medium).includes(value)))
        .map(value => ({value, blocked: media.some(item => needsSheet(item, value))}));
}
function lastQueued(app: App, medium: Medium): number {
    const root = QUEUE_ROOTS[medium];
    let last = 0;
    if (root) for (const other of app.vault.getMarkdownFiles()) {
        if (!other.path.startsWith(root) || other.path.startsWith('Library/Movies/Playlists/')) continue;
        const fm = raw(app, other);
        if (fm.Status === 'Queue') last = Math.max(last, Number(fm['Queue Position']) || 0);
    }
    return last;
}
/** Each title's own status write, as its medium's header makes it. Titles joining a queue take the next places in the order chosen.
 *  Titles already there or needing a sheet are left out. */
export function statusItems(app: App, media: readonly EditorMedia[], value: string): BatchItem[] {
    if (value === 'Wishlist') for (const item of media) assertWishlistDestination(app, item.medium, value, item.status);
    const next = new Map<Medium, number>();
    const items: BatchItem[] = [];
    for (const item of media) {
        if (item.status === value || needsSheet(item, value)) continue;
        const fm = raw(app, item.file), patch = statusPatch(fm, value), root = QUEUE_ROOTS[item.medium];
        if (root) {
            if (value === 'Queue' && fm['Queue Position'] == null) {
                const place = (next.get(item.medium) ?? lastQueued(app, item.medium)) + 1;
                next.set(item.medium, place);
                patch['Queue Position'] = place;
            }
            if (value !== 'Queue' && fm['Queue Position'] != null) patch['Queue Position'] = undefined;
            if (item.medium === 'movie' && value !== 'Backlog' && fm['Backlog Position'] != null) patch['Backlog Position'] = undefined;
        }
        items.push({file: item.file, patch});
    }
    return items;
}
export const allFavourites = (media: readonly EditorMedia[]): boolean => media.length > 0 && media.every(item => item.fm.Favorite === true);
/** Any title not yet a favourite: they all become one. All of them already: they all stop. */
export function favouriteItems(media: readonly EditorMedia[]): BatchItem[] {
    const on = !allFavourites(media);
    return media.filter(item => (item.fm.Favorite === true) !== on).map(item => ({file: item.file, patch: {Favorite: on}}));
}
/** Read the actual source for every selected title before offering the batch.
 * A stale cache must never replace a newer authored membership list. */
export async function playlistItems(app: App, media: readonly EditorMedia[], playlist: TFile) {
    const medium = playlistMedium(media);
    if (!medium || medium === 'tv') throw Error('Library: choose titles from one supported medium.');
    const path = playlist.path, check = await reviewTitlePlaylist(app, playlist, medium, path);
    const items: Array<BatchItem & {expectedContent: string}> = [];
    for (const {file} of media) {
        const expectedContent = await app.vault.read(file);
        const {fm} = splitMediaFrontmatter(expectedContent);
        if (fm.jack_preview_of || !matchesRetainedWriteKind(fm, medium)) throw Error('Library: the title changed. Select it again.');
        const Playlists = playlistMembershipUpdate(app, file, playlist, fm, 'add');
        if (Playlists) items.push({file, patch: {Playlists}, expectedContent});
    }
    check();
    return {items, verify: check.verify};
}
/** "12 movies", "1 show", "12 titles" across media. */
export function countOf(media: readonly EditorMedia[], count = media.length): string {
    return countWords(media.map(item => item.medium), count);
}
/** A playlist picker only makes sense for one medium that has playlists. */
export function playlistMedium(media: readonly EditorMedia[]): Medium | null {
    const first = media[0]?.medium;
    return first && PLAYLIST_ROOTS[first] && media.every(item => item.medium === first) ? first : null;
}

export interface SelectionBarDeps {
    app: App;
    bookFolders?: () => MediaFolderRevision;
    journal?: QueueJournal;
    /** A show going back to Watching: the same mark its header leaves. */
    resumed(file: TFile): void;
    disposed?(dispose: () => void): void;
    watchSelection?(refresh: () => void): () => void;
}
const leafOf = (app: App, host: HTMLElement): WorkspaceLeaf | null => {
    let found: WorkspaceLeaf | null = null;
    app.workspace.iterateAllLeaves(leaf => {if (leaf.view.containerEl === host) found = leaf;});
    return found;
};
const notePath = (leaf: WorkspaceLeaf | null): string => (leaf?.view as {file?: TFile | null} | undefined)?.file?.path ?? '';

/** The tab's bar, over the note and out of its flow, so nothing under it moves. Returns its removal. */
export function mountSelectionBar(selection: HubSelection, deps: SelectionBarDeps): () => void {
    const {app} = deps, host = selection.host;
    let disposed = false, owner = leafOf(app, host), path = notePath(owner);
    const mount = () => mountMediaSelectionBar(selection, deps);
    let remove = mount();
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        for (const ref of refs) app.workspace.offref(ref);
        remove();
        deps.disposed?.(dispose);
    };
    const follow = () => {
        if (!host.isConnected) {dispose(); return;}
        const next = leafOf(app, host), nextPath = notePath(next);
        if (next === owner && nextPath === path) return;
        // Keep the tab's one mount alive, but retire the old adapter and its pending actions.
        remove();
        owner = next; path = nextPath;
        remove = mount();
    };
    const refs = [app.workspace.on('file-open', follow), app.workspace.on('layout-change', follow)];
    return dispose;
}
function mountMediaSelectionBar(selection: HubSelection, deps: SelectionBarDeps): () => void {
    const {app} = deps, host = selection.host, doc = host.ownerDocument, win = doc.defaultView!;
    const bar = doc.defaultView!.createDiv({cls: 'library-select-bar library-ui', attr: {role: 'toolbar'}});
    const head = bar.createDiv({cls: 'library-select-head'});
    const count = head.createSpan({cls: 'library-select-count', attr: {role: 'status'}});
    const actions = bar.createDiv({cls: 'library-select-actions library-select-actions-media'});
    const button = (parent: HTMLElement, text: string, icon: string, run: (el: HTMLButtonElement) => void, cls = 'library-select-action'): HTMLButtonElement => {
        const el = parent.createEl('button', {cls, attr: {type: 'button'}});
        if (icon) setIcon(el.createSpan(), icon);
        el.createSpan({text});
        el.addEventListener('click', () => {
            if (parent === actions && (!selection.current() || chosen().length !== selection.size)) {draw(); return;}
            run(el);
        });
        return el;
    };
    let busy = false, disposed = false, generation = 0;
    // Selection is shared by every Base in a tab. The selected file, not the host note or view name, determines eligibility.
    const scoped = deps.journal && deps.bookFolders;
    const mediaOf = (file: TFile): EditorMedia | null => {
        const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        if (isTrackingPath(file.path) || isTrackingFrontmatter(fm)) return null;
        if (scoped && isScopedBookNote(fm)) {
            const media = quickSheetMedia(app, file, 'book');
            return media ? {...media, medium: 'book'} : null;
        }
        return productionTarget(file) ? editorMedia(app, file) : null;
    };
    const chosen = (): EditorMedia[] => selection.paths.flatMap(path => {
        const file = app.vault.getFileByPath(path), media = file && mediaOf(file);
        return media ? [media] : [];
    });
    const capture = (items: readonly {file: TFile; medium?: Medium}[]) => {
        const owner = leafOf(app, host), path = notePath(owner), started = generation, revision = scoped?.().revision;
        const targets = items.map(({file, medium}) => ({file, medium, path: file.path}));
        return (version = started, grant?: BookBatchScope, savedMovie?: (file: TFile) => boolean): boolean => !disposed && host.isConnected && owner !== null
            && leafOf(app, host) === owner && notePath(owner) === path && generation === version
            && (!scoped || scoped().revision === revision) && (version !== started || selection.current())
            && targets.every(({file, medium, path}) => {
                if (file.path !== path || app.vault.getFileByPath(path) !== file || isTrackingPath(path)) return false;
                if (medium === 'movie' && grant && savedMovie?.(file) && app.metadataCache.getFileCache(file) === null) {
                    return productionTarget(file);
                }
                if (medium === 'book' && grant?.folder && isScopedBookPath(path, grant.folder)) {
                    // A vault write can evict the previous Book's cache while the group is saving.
                    // Only the journal receives this grant. It checks the exact source, folder and
                    // postimage independently. A present cache must still identify a public Book.
                    const cache = app.metadataCache.getFileCache(file);
                    return cache === null || (!!cache.frontmatter && !isTrackingFrontmatter(cache.frontmatter)
                        && isScopedBookNote(cache.frontmatter));
                }
                return mediaOf(file) !== null;
            });
    };
    type ScopedWrite = {count: number; books: BookBatchScope; write(books: FavouriteScope): Promise<QueueJournalResult>};
    const scopedWrite = (
        media: readonly EditorMedia[],
        write: (journal: QueueJournal, targets: Array<{file: TFile; expectedPath: string; expectedMedium: Medium}>, books: BookBatchScope) => Promise<QueueJournalResult>,
    ): ScopedWrite | undefined => {
        const journal = deps.journal, books = captureBookBatchScope(app.vault, scoped, () => !disposed && host.isConnected);
        if (!books || !journal) return undefined;
        const targets = media.map(({file, medium}) => ({file, expectedPath: file.path, expectedMedium: medium, expectedSelection: selection.snapshot(file)}));
        const count = selection.paths.length;
        return {count, books, write: grant => {
            if (count !== targets.length) throw Error('Library: a selected note is unavailable');
            return write(journal, targets, grant);
        }};
    };

    /** One batch: asks first past 50 notes, answers at once, then the same toast becomes the result with its one Undo. */
    const run = async (items: readonly BatchItem[], label: string, ask: string, nothing: string, owned = capture(items),
        after?: () => void, scopedEdit?: ScopedWrite, verifyPlaylist?: () => Promise<() => void>): Promise<void> => {
        const canWrite = () => !busy && owned(), size = scopedEdit?.count ?? items.length;
        if (!canWrite()) return;
        if (!size) {showToast(nothing, [], {doc}); return;}
        if (size > CONFIRM_OVER && !await confirmAction(app, {title: `Change ${size.toLocaleString()} notes?`, body: ask, cta: 'Change'})) return;
        if (!canWrite()) return;
        busy = true;
        const was = selection.paths, progress = showToast(label, [], {duration: 0, doc});
        selection.clear();
        const pending = generation;
        try {
            if (scopedEdit && deps.journal) {
                if (verifyPlaylist) await verifyPlaylist();
                const result = await scopedEdit.write({...scopedEdit.books, active: savedMovie => scopedEdit.books.active() && owned(pending, scopedEdit.books, savedMovie)});
                if (result.changed) undoToast(label, () => deps.journal!.undo(result.id), 'Undo', {host: progress.host, doc});
                else progress.fail(nothing);
            } else {
                const validate = verifyPlaylist ? await verifyPlaylist() : undefined;
                if (validate && !owned(pending)) throw Error('Library: the selection changed. Select those titles again.');
                await new ProductionEdits(app, (text, undo) => {undoToast(text, undo, 'Undo', {host: progress.host, doc});})
                    .editMany(items, label, {onlyRetainedMedia: true, preservePlaylists: Boolean(validate), validate});
            }
            after?.();
        } catch (error) {
            if (owned(pending)) selection.restore(was);
            if (error instanceof QueuePartialError && deps.journal) {
                // A competing save may have retired the progress notice. Keep its
                // separate Recent action and offer recovery on a fresh notice.
                undoToast(error.message, () => deps.journal!.undo(error.undoId), 'Undo', {replace: progress, doc});
            } else if (error instanceof WishlistDisabledError) progress.fail(error.message);
            else progress.fail(`Couldn’t change those · ${toastMessage(error, 'try again').replace(/^./u, c => c.toLowerCase())}`);
        } finally {busy = false;}
    };
    // Done reads "Watched" only when every chosen title is a film; a mixed choice says "Finished".
    const filmsOnly = (media: readonly EditorMedia[]) => media.length && media.every(item => item.medium === 'movie') ? 'movie' : '';
    const statusWrite = (media: readonly EditorMedia[], value: string) => scopedWrite(media,
        (journal, targets, books) => journal.setStatuses(targets.map(target => ({...target, status: value})), books, true));
    const setStatus = (media: EditorMedia[], value: string, owned: ReturnType<typeof capture>, edit?: ScopedWrite) => {
        if (!owned()) return;
        if (value === 'Wishlist') {
            try {for (const item of media) assertWishlistDestination(app, item.medium, value);}
            catch (error) {showToast(error instanceof WishlistDisabledError ? error.message : toastMessage(error), [], {doc}); return;}
        }
        const items = edit ? [] : statusItems(app, media, value);
        const watching = value === 'Watching' ? media.filter(item => item.medium === 'tv' && item.status !== value) : [];
        const count = countOf(media, edit?.count ?? items.length);
        return run(items, `${count} → ${displayStatus(value, filmsOnly(media))}`, `Sets ${count} to ${displayStatus(value, filmsOnly(media))}.`,
            `Already ${displayStatus(value, filmsOnly(media))}`, owned, () => {for (const item of watching) deps.resumed(item.file);}, edit);
    };
    // Obsidian can remove its menu in an earlier window capture listener. Retain
    // ownership through the whole dispatch, including any intervening microtasks.
    let openMenu: ReturnType<typeof menuFrom> | undefined;
    let statusOpen = false;
    const actionMenu = (el: HTMLElement, entries: MenuEntry[], status = false): void => {
        const menu = menuFrom(el, entries);
        openMenu = menu;
        statusOpen = status;
        menu.onHide(() => {
            win.setTimeout(() => {if (openMenu === menu) openMenu = undefined;}, 0);
        });
    };
    // Native menu entries are snapshots. Close stale choices on a confirmed settings change.
    const stopWishlist = watchWishlist(app, () => {
        if (statusOpen) openMenu?.hide();
    });
    const statusButton = button(actions, 'Set status', 'circle-dot', el => {
        const media = chosen(), owned = capture(media);
        const entries: MenuEntry[] = statusRows(media, app).map(({value, blocked}) => {
            const edit = statusWrite(media, value);
            return {label: blocked ? `${displayStatus(value, filmsOnly(media))} · one at a time` : displayStatus(value, filmsOnly(media)),
                disabled: blocked, run: () => setStatus(media, value, owned, edit)};
        });
        actionMenu(el, entries, true);
    });
    const queueButton = button(actions, 'Add to queue', 'list-plus', () => {
        const media = chosen(), edit = statusWrite(media, 'Queue'), items = edit ? [] : statusItems(app, media, 'Queue');
        const count = countOf(media, edit?.count ?? items.length);
        void run(items, `${count} → Queue`, `Adds ${count} to the end of the queue.`, 'Already in the queue', capture(media), undefined, edit);
    });
    const playlistButton = button(actions, 'Add to playlist', 'list-music', () => {
        const media = chosen(), medium = playlistMedium(media), owned = capture(media);
        if (!medium) return;
        let target: {file: TFile; path: string} | undefined;
        const edit = scopedWrite(media, (journal, targets, books) => {
            if (!target) throw Error('Library: the playlist is unavailable');
            return journal.setPlaylists(targets, {...target, medium, on: true}, books);
        });
        pickPlaylists(app, media.map(item => item.file), medium, countOf(media), playlist => {
            if (!owned()) return;
            target = {file: playlist, path: playlist.path};
            const submit = (items: BatchItem[], verify?: () => Promise<() => void>) => {
                const count = countOf(media, edit?.count ?? items.length);
                return run(items, `${count} → ${playlist.basename}`, `Adds ${count} to ${playlist.basename}.`,
                    `Already in ${playlist.basename}`, owned, undefined, edit, verify);
            };
            const failed = (error: unknown) => {
                if (owned()) showToast(toastMessage(error, 'Couldn’t add to the playlist. Try again.'), [], {doc});
            };
            if (edit) void reviewTitlePlaylist(app, playlist, medium, playlist.path, medium === 'book' ? edit.books.folder : undefined)
                .then(review => submit([], review.verify)).catch(failed);
            else void playlistItems(app, media, playlist).then(({items, verify}) => submit(items, verify)).catch(failed);
        }, medium === 'book' && edit?.books.folder ? playlistDirectory('book', edit.books.folder.path) : undefined);
    });
    const favouriteButton = button(actions, 'Favourite', 'heart', () => {
        const media = chosen(), on = !allFavourites(media);
        const edit = scopedWrite(media, (journal, targets, books) => journal.setFavourites(targets, on, books));
        const items = edit ? [] : favouriteItems(media), what = countOf(media, edit?.count ?? items.length);
        void run(items, on ? `${what} added to favourites` : `${what} removed from favourites`,
            on ? `Adds ${what} to favourites.` : `Removes ${what} from favourites.`, 'Nothing to change', capture(media), undefined, edit);
    });
    const copyButton = button(actions, 'Copy', 'copy', el => {
        const media = chosen(), current = capture(media), sources = media.map(item => copySource(item.fm, item.file.basename)), what = countOf(media);
        actionMenu(el, [
            {label: 'Copy as list', icon: 'copy', run: () => {if (current()) return copyList(sources, false, what, doc);}},
            {label: 'Copy with grades', icon: 'clipboard-list', disabled: !sources.some(source => source.grade), run: () => {if (current()) return copyList(sources, true, what, doc);}},
        ]);
    });
    button(head, 'Done', '', () => selection.clear(), 'library-select-done');
    const buttons = [statusButton, queueButton, playlistButton, favouriteButton, copyButton];

    // Measure the actual one-line controls at the current zoom, including
    // count, Done and gaps. Reserve the same 12px per edge as the desktop bar.
    const fit = () => {
        if (disposed || !selection.active || !bar.isConnected) return;
        bar.removeClass('is-compact');
        if (bar.closest('.is-mobile')) return;
        bar.addClass('is-measuring');
        const compact = bar.offsetWidth + 24 > host.clientWidth;
        bar.removeClass('is-measuring');
        bar.toggleClass('is-compact', compact);
    };
    const resize = win.ResizeObserver && new win.ResizeObserver(fit);
    let note = '', wasActive = false, releaseAppearance: (() => void) | undefined;
    const draw = (): void => {
        const active = selection.active;
        if (active && !wasActive) {
            if (!libraryMotionReduced(bar)) bar.addClass('is-arriving');
            releaseAppearance = bindOwnedRoot(app, bar);
            resize?.observe(host);
            win.addEventListener('resize', fit);
        }
        if (!active && wasActive) {
            bar.removeClass('is-arriving');
            resize?.disconnect();
            win.removeEventListener('resize', fit);
        }
        wasActive = active;
        bar.toggleAttribute('hidden', !active);
        if (!active) {
            releaseAppearance?.();
            releaseAppearance = undefined;
            note = '';
            return;
        }
        if (!note) note = notePath(leafOf(app, host));
        const media = chosen();
        const stale = media.length !== selection.size || !selection.current();
        count.textContent = stale ? 'The selection changed. Review the notes and try again.' : media.length ? `${media.length.toLocaleString()} selected` : 'Select titles';
        for (const el of buttons) el.disabled = stale || !media.length;
        // TV has no playlists: its hub never draws the button, so the bar keeps one shape as titles are chosen.
        playlistButton.toggleAttribute('hidden', media.length ? !playlistMedium(media) : note.startsWith('Library/TV/'));
        favouriteButton.setAttribute('aria-pressed', String(allFavourites(media)));
        fit();
    };
    const off = selection.subscribe(() => {generation++; draw();});
    const unwatch = deps.watchSelection?.(() => {if (selection.active) draw();});
    // A native menu can disappear before this same keydown bubbles back to the window.
    // Observe ownership without intercepting the key or delaying the next Escape.
    const overlayEscapes = new WeakSet<KeyboardEvent>();
    const overlayOpen = () => doc.querySelector('.modal-container,.menu');
    const captureEscape = (event: KeyboardEvent): void => {
        if (event.key === 'Escape' && selection.active && overlayOpen()) overlayEscapes.add(event);
    };
    const overlayOwnsEscape = (event: KeyboardEvent) => !!openMenu || overlayEscapes.has(event) || !!overlayOpen();
    selection.overlayOwnsEscape = overlayOwnsEscape;
    const escape = (event: KeyboardEvent): void => {
        if (event.key !== 'Escape' || !selection.active || event.defaultPrevented || overlayOwnsEscape(event)) return;
        const target = event.target as HTMLElement | null;
        if (target && target !== doc.body && !host.contains(target)) return;
        selection.clear();
    };
    win.addEventListener('keydown', captureEscape, true);
    win.addEventListener('keydown', escape);
    const arrived = (event: AnimationEvent): void => {if(event.target === bar) bar.removeClass('is-arriving');};
    bar.addEventListener('animationend', arrived);
    const stopMotion = onLibraryMotionChange(bar, reduced => {if (reduced) bar.removeClass('is-arriving');});
    const dispose = (): void => {
        if (disposed) return;
        disposed = true;
        generation++;
        off();
        unwatch?.();
        stopWishlist();
        if (selection.overlayOwnsEscape === overlayOwnsEscape) delete selection.overlayOwnsEscape;
        openMenu = undefined;
        win.removeEventListener('keydown', captureEscape, true);
        win.removeEventListener('keydown', escape);
        resize?.disconnect();
        win.removeEventListener('resize', fit);
        bar.removeEventListener('animationend', arrived);
        stopMotion();
        releaseAppearance?.();
        bar.remove();
        selection.clear();
    };
    host.append(bar);
    draw();
    return dispose;
}
