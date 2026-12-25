import {titlePlaylistEntry} from './title-playlist-entry';
import {checkWishlistStatus} from './status-change';
import {playlistDirectory} from './playlist-source';
import {writeTitleGrade} from './title-grade-write';
import {reconcileMarkdownGrade} from './markdown-grade';
import {gradedFields, gradeSnapshot} from './title-grade';
import {bookPagePercent} from './book-progress-model';
import {addProductionPlaylist, pickPlaylist, playlistLink, playlistTarget, reviewTitlePlaylist, toggledPlaylists} from './production-playlists';
import {statusLine} from './display-format';
import {reviewHeadings} from './review-order';







import type {App, TFile} from 'obsidian';
import {MobileSuggestModal} from './mobile-sheet';
import {bookUpdatePatch, searchQuery} from './book-update';
import {pinnedGoogleBook} from './book-provider-identities';
import {googleBookUpdatePatch, invalidGoogleBook, loadPinnedGoogleVolume, type GoogleUpdateSource} from './book-update-google';
import {TvUpdateSheet, type UpdateSheetPlan} from './tv-sheets';
import {syncGeneratedFacts} from './generated-facts';
import {playlistMembershipText, preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {bookFacts, bookIdentity, bookMatches, bookUpdateError, matchWorkEdition, resolveBook, type BookRecord, type BookSource} from './book-update-source';
import {canLogFirstBookFinish, finishedValue} from './book-signals-core';
import {bookPages} from './book-progress-model';
import {captureBookFolderScope, checkCurrentBookFolder, isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {resolveFrontmatter} from './props';
import {stringValue} from './lens';
import {expectFinishDate} from './finish-date-state';
import {undoToast} from './undo-toast';
import type {BookFolderLogOptions} from './book-folder-log';
import {BOOK_STATUS_ORDER, GRADES} from './media-lens-schemas';
import {completionMonth, completionMonthChoice, completionMonthDate, completionMonthDraft, type CompletionMonth} from './completion-month';
import type {BookFinishDraft, BookFinishMode, BookProgressResult, BookFinishMonthOptions} from './book-sheets';
import type {MediaCreationWriter} from './media-creation';
import type {HeaderActions} from './page-header';
import type {ProductionBridge} from './production-bridge';
import {ProductionEditCancelledError, ProductionEdits, statusPatch, type ProductionPatch} from './production-edits';
import {captureQuickNoteOwner, openQuickNote, QuickNoteModal, saveQuickNote} from './quick-note-modal';
import {readQuickNote, writeQuickNote} from './quick-note-text';
import {withoutBom} from './note-bom';
import {tvToday, validateTvDate} from './tv-writer';

type FM = Record<string, unknown>;
export interface BookBridgeDeps {
    app: App;
    edits: ProductionEdits;
    kindOf(file: TFile): string;
    progressSheet(file: TFile, note: boolean, frontmatter?: FM): Promise<BookProgressResult | null>;
    confirmProgressSheet?(file: TFile, frontmatter: FM, confirm: (result: BookProgressResult) => Promise<unknown>): Promise<BookProgressResult | null>;
    finishSheet(file: TFile, review: boolean, mode: BookFinishMode, confirm?: (draft: BookFinishDraft) => Promise<unknown>, monthOptions?: BookFinishMonthOptions, frontmatter?: FM): Promise<BookFinishDraft | null>;
    /** G10b: true routes progress and finish through the typed writer (Reading log, Review). */
    typed?(): boolean;
    writer?(): Promise<MediaCreationWriter>;
    bookFolder?: BookFolderLogOptions;
    openLibrary: BookSource;
    googleBooks?: GoogleUpdateSource;
}
const SUPPORTED: ReadonlySet<string> = new Set(['setStatus', 'rate', 'favorite', 'note:note', 'note:progress', 'note:finish', 'note:reread', 'playlist', 'update-info']);

class BookUpdatePicker extends MobileSuggestModal<BookRecord> {
    private chosen = false;
    private generation = 0;
    private latest: BookRecord[] = [];
    constructor(app: App, private readonly provider: BookSource, private readonly initial: string, private readonly done: (record?: BookRecord) => void,
        private readonly work?: string, private readonly active = () => true) {
        super(app);
        this.modalEl.addClass('library-book-update-picker');
        this.setPlaceholder(work ? 'ISBN-10 or ISBN-13' : 'Find this book on Open Library');
        if (work) this.emptyStateText = 'Enter the ISBN from your copy.';
    }
    onOpen(): void {void super.onOpen(); this.inputEl.value = this.initial; this.inputEl.dispatchEvent(new Event('input', {bubbles: true}));}
    async getSuggestions(query: string): Promise<BookRecord[]> {
        const generation = ++this.generation;
        this.latest = [];
        const current = () => generation === this.generation && this.active();
        if (!current()) return [];
        if (this.work && !query.trim()) {
            this.emptyStateText = 'Enter the ISBN from your copy.';
            return [];
        }
        try {
            const results = this.work ? [await matchWorkEdition(this.provider, this.work, query, current)]
                : await bookMatches(this.provider, query.trim());
            if (current()) {
                this.emptyStateText = this.work ? 'Enter the ISBN from your copy.' : 'No matches. Try a title, author or ISBN.';
                this.latest = results;
            }
        } catch (error) {
            if (current()) this.emptyStateText = bookUpdateError(error);
        }
        return this.latest;
    }
    renderSuggestion(record: BookRecord, el: HTMLElement): void {
        el.createDiv({text: record.title});
        el.createDiv({cls: 'suggestion-note', text: bookFacts(record, true)});
    }
    onChooseSuggestion(record: BookRecord): void {
        if (this.chosen || !this.active() || !this.latest.includes(record)) return;
        this.chosen = true;
        this.done(record);
    }
    onClose(): void {this.generation++; window.setTimeout(() => {if (!this.chosen) this.done();}, 0);}
}

export class BookProductionBridge implements ProductionBridge {
    constructor(private readonly deps: BookBridgeDeps) {}
    covers(kind: string, _path?: string): boolean {
        return kind === 'book';
    }
    private fm(file: TFile): FM {return this.deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {};}
    private title(file: TFile): string {const t = this.fm(file).Title; return typeof t === 'string' && t.trim() ? t.trim() : file.basename;}
    private async scopedLog(file: TFile) {
        const options = this.deps.bookFolder;
        if (!options) return undefined;
        const active = () => options.alive() && this.deps.typed?.() === true;
        if (!active()) throw new Error('Not available on library notes yet');
        const {app} = this.deps, path = file.path;
        const scope = captureBookFolderScope(app.vault, options.readSelection);
        const {openBookFolderLog} = await import('./book-folder-log');
        return openBookFolderLog(app, file, path, scope, active);
    }
    private async scopedNote(file: TFile, options: BookFolderLogOptions, scope = captureBookFolderScope(this.deps.app.vault, options.readSelection), path = file.path) {
        const {app} = this.deps;
        const {openBookFolderNote} = await import('./book-folder-replacement');
        return openBookFolderNote(app, file, path, scope, options.alive);
    }
    private async saveScoped(
        note: Awaited<ReturnType<BookProductionBridge['scopedNote']>>, after: string,
        label: string, options: BookFolderLogOptions, verify?: () => void,
    ) {
        const undo = await note.replace(after, verify);
        if (after !== note.before && options.alive()) undoToast(label, undo, 'Undo', {active: options.alive});
        return undo;
    }
    private async scopedMembership(file: TFile, playlist: TFile, on: boolean,
        note: Awaited<ReturnType<BookProductionBridge['scopedNote']>>, options: BookFolderLogOptions, scope: BookFolderScope) {
        const {app} = this.deps;
        note.check();
        const checkPlaylist = await reviewTitlePlaylist(app, playlist, 'book', playlist.path, scope);
        const verify = () => {
            note.check();
            checkPlaylist();
            if (playlistTarget(app, playlistLink(playlist), file.path) !== playlist) throw Error('Library: the playlist changed; open it again');
        };
        verify();
        const after = playlistMembershipText(note.before, toggledPlaylists(app, file, playlist, on, note.frontmatter));
        return this.saveScoped(note, after, on ? `${this.title(file)} → ${playlist.basename}` : `${this.title(file)} · out of ${playlist.basename}`, options, verify);
    }

    /** Take the previous start from the same bytes we replace. A status change is not a completion. */
    private async startReading(file: TFile, scope?: BookFolderScope, retained?: (source?: string) => void) {
        const {app, edits, bookFolder} = this.deps, {vault} = app, {path, parent} = file;
        const session = ProductionEdits.sessionGuard(app);
        const active = () => session() && app === this.deps.app && app.vault === vault;
        const forward = bookFolder ? undefined : retained ?? ProductionEdits.forwardGuard(app, file);
        const check = (source?: string) => {
            if (!active() || this.deps.typed?.() !== true || file.path !== path || file.parent !== parent
                || vault.getFileByPath(path) !== file || !isScopedBookPath(path, scope ?? {path: 'Library/Books'})) {
                throw Error('Library: the Book moved or was replaced');
            }
            if (bookFolder) {
                if (!scope || !bookFolder.alive()) throw Error('Library: selected Books folder is unavailable');
                checkCurrentBookFolder(vault, scope);
            } else {
                forward?.(source);
                if (this.deps.kindOf(file) !== 'book') throw Error('Not a book note');
            }
        };
        check();
        const note = bookFolder && scope ? await this.scopedNote(file, bookFolder, scope, path) : undefined;
        let before: string, raw: FM;
        if (note) {
            note.check();
            before = note.before;
            raw = note.frontmatter;
        } else {
            const cached = this.fm(file);
            const completed = (cached.Status ?? cached.status) === 'Completed';
            const {readScopedBookBytes, readBookCandidateFrontmatter} = await import('./book-folder-replacement');
            check();
            before = await readScopedBookBytes(vault, file);
            check(before);
            raw = readBookCandidateFrontmatter(before);
            if (completed && (raw.Status ?? raw.status) !== 'Completed') throw Error('Library: the Book changed; reopen the action');
        }
        check(before);
        const {archiveCompletedBookStart, assertBookWriterStatus, assertHeldBookStart, isHeldBookStatus} = await import('./media-add-writer-core');
        check(before);
        assertBookWriterStatus(raw);
        const fm = resolveFrontmatter(raw);
        if (typeof fm.Type !== 'string' || fm.Type.toLowerCase() !== 'book'
            || Object.hasOwn(raw, 'type') && (typeof raw.type !== 'string' || raw.type.toLowerCase() !== 'book')
            || Object.hasOwn(raw, 'status') && raw.status !== fm.Status) throw Error('Library: Book properties need review');
        const patch = statusPatch(raw, 'Reading');
        if (patch.tags && Array.isArray(raw.tags) && raw.tags.some(tag => typeof tag !== 'string')) {
            throw Error('Library: only Status tags may change');
        }
        let archived = before;
        const status = stringValue(fm.Status ?? '').trim();
        if (status === 'Completed') {
            const today = tvToday();
            archived = archiveCompletedBookStart(before, today);
            // Keep each caller's original finish resolution for books without a recorded start.
            if (finishedValue(bookFolder ? fm : raw)) Object.assign(patch, {'Current Page': 0, Progress: 0, 'Date Started': today});
        } else if (isHeldBookStatus(status)) {
            // A held book may have a paused read. Do not assign its start to a previous finish.
            assertHeldBookStart(before, tvToday());
        }
        const {body} = splitMediaFrontmatter(archived);
        const after = preserveMediaFrontmatter(before, {...raw, ...patch}, body);
        const label = statusLine(this.title(file), 'Reading', 'book');
        const verify = () => check(before);
        verify();
        if (bookFolder && note) return this.saveScoped(note, after, label, bookFolder, verify);
        return edits.replace([{file, before, after, expectedIdentity: {path, file}, validate: check}], label,
            undefined, {exactText: true, guard: active, preserveUnacknowledged: true});
    }

    private async completeUnscoped(file: TFile, retained?: (source?: string) => void) {
        const {app, edits} = this.deps, {vault} = app, {path, parent} = file;
        const session = ProductionEdits.sessionGuard(app), forward = retained ?? ProductionEdits.forwardGuard(app, file);
        const check = (source?: string) => {
            if (!session() || this.deps.app !== app || app.vault !== vault || this.deps.typed?.() !== true
                || file.path !== path || file.parent !== parent || vault.getFileByPath(path) !== file
                || !isScopedBookPath(path, {path: 'Library/Books'})) throw Error('Library: the Book moved or was replaced');
            forward(source);
        };
        check();
        const {readScopedBookBytes, readBookCandidateFrontmatter} = await import('./book-folder-replacement');
        check();
        const before = await readScopedBookBytes(vault, file);
        const verify = () => check(before);
        verify();
        const raw = readBookCandidateFrontmatter(before);
        const {assertBookWriterStatus, assertHeldBookRestoration, isHeldBookStatus} = await import('./media-add-writer-core');
        verify();
        assertBookWriterStatus(raw);
        const fm = resolveFrontmatter(raw);
        if (!isScopedBookNote(raw) || Object.hasOwn(raw, 'status') && raw.status !== fm.Status) {
            throw Error('Library: Book properties need review');
        }
        const status = stringValue(fm.Status ?? '').trim(), priorFinish = finishedValue(fm);
        if (status === 'Reading' && priorFinish) return this.finish(file, 'reread', before, verify);
        const restoreHeldFinish = isHeldBookStatus(status) && Boolean(raw['Date Completed'] || priorFinish);
        if (restoreHeldFinish) assertHeldBookRestoration(before, tvToday());
        if (!restoreHeldFinish && !raw['Date Completed']) {
            return this.finish(file, status === 'Completed' ? 'edit' : 'finish', before, verify);
        }
        return edits.editMany([{file, patch: statusPatch(raw, 'Completed'), expectedContent: before}],
            statusLine(this.title(file), 'Completed', 'book'), {validate: (currentFile, current) => {
                verify();
                if (currentFile !== file || current !== before) throw Error('Library: the Book changed; open it again');
            }});
    }

    private async scopedStatus(file: TFile, value: string, options: BookFolderLogOptions, scope: BookFolderScope) {
        if (!BOOK_STATUS_ORDER.includes(value)) throw Error('Unknown Book status');
        const typed = this.deps.typed?.() === true;
        const note = await this.scopedNote(file, options, scope);
        const verifyCompletion = value === 'Completed' ? () => {
            note.check();
            if ((this.deps.typed?.() === true) !== typed) throw Error('Not available on library notes yet');
        } : undefined;
        verifyCompletion?.();
        const raw = note.frontmatter;
        const core = typed && value === 'Completed' ? await import('./media-add-writer-core') : undefined;
        verifyCompletion?.();
        core?.assertBookWriterStatus(raw);
        const fm = resolveFrontmatter(raw), status = stringValue(fm.Status ?? '').trim();
        if (typed && status === 'Reading' && value === 'Completed' && finishedValue(fm)) {
            return this.finish(file, 'reread', note.before, verifyCompletion);
        }
        if (value === 'Completed' && !finishedValue(fm)) {
            return this.finish(file, undefined, note.before, verifyCompletion);
        }
        const patch = statusPatch(raw, value);
        if (core && core.isHeldBookStatus(status)) core.assertHeldBookRestoration(note.before, tvToday());
        const verifyWishlist = value === 'Wishlist' ? () => checkWishlistStatus(this.deps.app, file, raw) : undefined;
        verifyWishlist?.();
        if (value === 'Wishlist' && status === value) return false;
        let verify = verifyCompletion ?? verifyWishlist;
        const position = Number(raw['Queue Position']);
        if (value === 'Queue' && (status !== 'Queue' || !Number.isFinite(position) || position <= 0)) {
            const {scanScopedBooks} = await import('./book-folder-scan');
            const scan = await scanScopedBooks(this.deps.app.vault, scope, note.check, file);
            patch['Queue Position'] = scan.reserveQueuePosition();
            verify = scan.verify;
        }
        const {body} = splitMediaFrontmatter(note.before);
        const after = preserveMediaFrontmatter(note.before, {...raw, ...patch}, body);
        return this.saveScoped(note, after, statusLine(this.title(file), value, 'book'), options, verify);
    }

    actions(preview: HeaderActions, target?: TFile): HeaderActions {
        const {edits, app, bookFolder} = this.deps, targetPath = target?.path;
        const omitted = async (): Promise<never> => {throw new Error('Not available on library notes yet');};
        let selected: BookFolderScope | undefined, statusGuard: ((source?: string) => void) | undefined;
        if (!bookFolder && target) {
            try {statusGuard = ProductionEdits.forwardGuard(app, target);}
            catch (error) {statusGuard = () => {throw error;};}
        }
        if (bookFolder) {
            try {selected = captureBookFolderScope(app.vault, bookFolder.readSelection);}
            catch { /* A retained control cannot acquire a later folder selection. */ }
        }
        const scopeFor = (file: TFile) => {
            if (!bookFolder?.alive() || !selected) throw Error('Library: selected Books folder is unavailable');
            checkCurrentBookFolder(app.vault, selected);
            if ((target && (file !== target || file.path !== targetPath)) || !isScopedBookPath(file.path, selected) || app.vault.getFileByPath(file.path) !== file) {
                throw Error('Library: the Book moved or was replaced');
            }
            return selected;
        };
        const book = (file: TFile) => {
            if (bookFolder) scopeFor(file);
            else if (this.deps.kindOf(file) !== 'book') throw new Error('Not a book note');
        };
        return {
            ...preview,
            supports: (name: string, kind: string) => kind === 'book' && SUPPORTED.has(name),
            ...(bookFolder ? {
                scopedBook: true as const,
                deleteNote: (file: TFile) => {scopeFor(file); preview.deleteNote(file);},
                finishDate: (file: TFile) => {
                    const path = file.path, open = () => this.scopedNote(file, bookFolder, scopeFor(file), path);
                    return {
                        read: async () => (await open()).before,
                        save: async (before: string, next: string, active: () => boolean) => {
                            const verify = () => {if (!active()) throw Error('Library: this Book action is no longer available');};
                            verify();
                            const note = await open();
                            verify();
                            if (before !== note.before) throw Error('Library: the Book changed; open it again');
                            const {changedFinish} = await import('./change-finish-date');
                            const {after, target} = changedFinish(before, 'book', next);
                            if (after === before) return;
                            const forget = expectFinishDate(file, before, after, target.date, next);
                            try {
                                return await this.saveScoped({...note, replace: note.replaceFinishDate}, after,
                                    `${this.title(file)} · finished ${next}`, bookFolder, verify);
                            }
                            catch (error) {forget(); throw error;}
                        },
                    };
                },
                playlistMembership: async (file: TFile, playlist: TFile, on: boolean) => {
                    const path = playlist.path;
                    const note = await this.scopedNote(file, bookFolder, scopeFor(file));
                    if (playlist.path !== path) throw Error('Library: the playlist moved; open it again');
                    return this.scopedMembership(file, playlist, on, note, bookFolder, scopeFor(file));
                },
            } : {}),
            setStatus: async (file, value) => {
                book(file);
                if (value === 'Reading' && this.deps.typed?.()) {
                    if (target && (file !== target || file.path !== targetPath)) throw Error('Library: the Book moved or was replaced');
                    return this.startReading(file, bookFolder ? scopeFor(file) : undefined, statusGuard);
                }
                if (bookFolder) return this.scopedStatus(file, value, bookFolder, scopeFor(file));
                if (value === 'Completed' && this.deps.typed?.()) {
                    if (target && (file !== target || file.path !== targetPath)) throw Error('Library: the Book moved or was replaced');
                    return this.completeUnscoped(file, statusGuard);
                }
                if (value === 'Wishlist') {
                    const {path, parent} = file;
                    const forward = statusGuard ?? ProductionEdits.forwardGuard(app, file);
                    const check = (source?: string) => {
                        if ((target && (file !== target || path !== targetPath)) || file.path !== path || file.parent !== parent
                            || app.vault.getFileByPath(path) !== file || !isScopedBookPath(path, {path: 'Library/Books'})) {
                            throw Error('Library: the Book moved or was replaced');
                        }
                        forward(source);
                    };
                    check();
                    const {readScopedBookBytes, readBookCandidateFrontmatter} = await import('./book-folder-replacement');
                    check();
                    const before = await readScopedBookBytes(app.vault, file);
                    check(before);
                    const fm = readBookCandidateFrontmatter(before);
                    if (!isScopedBookNote(fm) || Object.hasOwn(fm, 'jack_preview_of')) throw Error('Not a book note');
                    checkWishlistStatus(app, file, fm);
                    if ((fm.Status ?? fm.status) === value) return false;
                    const patch = statusPatch(fm, value);
                    return edits.editMany([{file, patch, expectedContent: before}], statusLine(this.title(file), value, 'book'),
                        {validate: (currentFile, current) => {
                            if (currentFile !== file || current !== before) throw Error('Library: the Book changed; open it again');
                            check(current);
                        }});
                }
                const fm = this.fm(file);
                if (value === 'Completed' && !fm['Date Completed']) return this.finish(file);
                return edits.edit(file, statusPatch(fm, value), statusLine(this.title(file), value, 'book'));
            },
            rate: async (file, grade, shown, expected = gradeSnapshot(app, file)) => {
                book(file);
                const label = grade ? `${this.title(file)} → ${grade}` : `${this.title(file)} · grade cleared`;
                if (!bookFolder) return writeTitleGrade(app, edits, file, grade, label, shown, expected, statusGuard);
                const note = await this.scopedNote(file, bookFolder, scopeFor(file));
                const {body} = splitMediaFrontmatter(note.before);
                const fields = gradedFields(note.frontmatter, expected, grade, shown);
                const after = reconcileMarkdownGrade(app, note.before, preserveMediaFrontmatter(note.before, fields, body), true);
                return this.saveScoped(note, after, label, bookFolder);
            },
            change: async (file, edit, label) => {
                book(file);
                const note = bookFolder ? await this.scopedNote(file, bookFolder) : undefined;
                const before = note?.frontmatter ?? this.fm(file), after = structuredClone(before); edit(after);
                const patch: ProductionPatch = {};
                for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) patch[key] = after[key] as ProductionPatch[string];
                if (!note || !bookFolder) return edits.edit(file, patch, label);
                if (Object.keys(patch).some(key => key !== 'Favorite')
                    || (patch.Favorite !== undefined && typeof patch.Favorite !== 'boolean')) {
                    throw new Error('Library: unsupported Book personal change');
                }
                const {body} = splitMediaFrontmatter(note.before);
                return this.saveScoped(note, preserveMediaFrontmatter(note.before, after, body), label, bookFolder);
            },
            noteControls: async (file, mode, invoking) => {
                book(file);
                if (mode === 'progress') return this.progress(file);
                if (mode === 'finish') return this.finish(file);
                if (mode === 'reread') return this.finish(file, 'reread');
                const owner = captureQuickNoteOwner(invoking), title = this.title(file);
                if (!bookFolder) return openQuickNote(app, file, title, edits, undefined, undefined, owner);
                const note = await this.scopedNote(file, bookFolder);
                if (owner && !owner.canOpen()) return;
                new QuickNoteModal(app, title, readQuickNote(note.before).value, (value, visible) =>
                    this.saveScoped(note, writeQuickNote(note.before, value), `${title} · quick note saved`, bookFolder, () => {
                        if (!visible()) throw new ProductionEditCancelledError();
                    }), owner).open();
            },
            quickNote: async (file, value, before, runtimeActive) => {
                book(file);
                const title = this.title(file);
                if (!bookFolder) return saveQuickNote(app, file, title, edits, value, before, runtimeActive);
                const verify = () => {
                    if (runtimeActive?.() === false) throw new Error('Library: this Book action is no longer available');
                };
                verify();
                const note = await this.scopedNote(file, bookFolder);
                verify();
                if (before !== undefined && before !== note.before && before !== withoutBom(note.before)) {
                    throw new Error('Library: the Book changed; reopen Quick note');
                }
                return this.saveScoped(note, writeQuickNote(note.before, value), `${title} · quick note saved`, bookFolder, verify);
            },
            addToPlaylist: async file => {
                book(file);
                if (!bookFolder) return addProductionPlaylist(app, file, 'book', edits);
                const note = await this.scopedNote(file, bookFolder, scopeFor(file));
                note.check();
                const create = await titlePlaylistEntry(app, file, 'book', bookFolder, note.check, note.before);
                pickPlaylist(app, file, 'book', playlist => this.scopedMembership(file, playlist, true, note, bookFolder, scopeFor(file)), note.frontmatter, playlistDirectory('book', scopeFor(file).path), create);
            },
            updateInfo: async file => {book(file); return this.updateInfo(file);},
            log: async file => {book(file); return this.progress(file);},
            tv: omitted, game: omitted,
        };
    }

    private async updateInfo(file: TFile): Promise<void> {
        const {app, edits, openLibrary, bookFolder} = this.deps, path = file.path;
        const scope = bookFolder ? captureBookFolderScope(app.vault, bookFolder.readSelection) : undefined;
        const book = scope && bookFolder ? await (await import('./book-folder-replacement')).openBookFolderNote(app, file, path, scope, bookFolder.alive) : undefined;
        const opening = book?.before ?? await app.vault.read(file);
        const original = book?.frontmatter ?? splitMediaFrontmatter(opening).fm;
        const title = book && typeof original.Title === 'string' && original.Title.trim() ? original.Title.trim() : this.title(file);
        const pin = pinnedGoogleBook(original);
        if (pin.kind === 'invalid') throw Error(invalidGoogleBook);
        const identity = bookIdentity(original);
        const stale = () => Error('Library: the Book changed. Reopen the title.');
        const verifyGoogle = async () => {
            book?.check();
            if (file.path !== path || app.vault.getFileByPath(path) !== file || this.deps.kindOf(file) !== 'book') throw stale();
            const text = book ? await (await import('./scoped-book-bytes')).readScopedBookBytes(app.vault, file) : await app.vault.read(file);
            if (text !== opening || file.path !== path || app.vault.getFileByPath(path) !== file) throw stale();
            book?.check();
        };
        let picked: BookRecord | undefined;
        if (pin.kind === 'none' && !identity.work && !identity.edition && !identity.isbn) {
            picked = await new Promise<BookRecord | undefined>(resolve => new BookUpdatePicker(app, openLibrary, searchQuery(original) || title, resolve).open());
            if (!picked) return;
        }
        book?.check();
        let generation = 0;
        let reviewed: {plan: UpdateSheetPlan; before: string; after: string} | undefined;
        let picker: BookUpdatePicker | undefined, verified: BookRecord | undefined, closed = false;
        const changeSelection = (record?: BookRecord) => {
            generation++;
            reviewed = undefined;
            picked = verified = record;
        };
        const edition = pin.kind === 'none' && identity.work && !identity.edition && !identity.isbn ? {
            pick: async (active: () => boolean) => {
                if (!reviewed || picker || closed || !active()) return false;
                const request = ++generation;
                const current = () => !closed && request === generation && active();
                const choice = await new Promise<BookRecord | undefined>(resolve => {
                    picker = new BookUpdatePicker(app, openLibrary, '', resolve, identity.work, current);
                    picker.open();
                });
                picker = undefined;
                if (!current() || !choice) return false;
                changeSelection(choice);
                return true;
            },
            back: () => changeSelection(),
            close: () => {closed = true; changeSelection(); picker?.dispose();},
        } : undefined;
        const save = async (plan?: UpdateSheetPlan) => {
            if (closed || picker || !reviewed || (plan ? plan !== reviewed.plan : reviewed.plan.changes.length)) {
                throw Error('Library: the preview changed. Check again.');
            }
            const {before, after, plan: {label}} = reviewed, saving = generation;
            const verify = () => {
                if (closed || saving !== generation) throw Error('Library: the preview changed. Check again.');
            };
            reviewed = undefined;
            if (book && bookFolder) {
                book.check();
                await this.saveScoped(book, after, label, bookFolder, verify);
            } else {
                if (!path.startsWith('Library/Books/') || this.deps.kindOf(file) !== 'book') throw Error('Not a book note');
                await edits.replace([{file, before, after, expectedIdentity: {file, path}, validate: verify}], label);
            }
        };
        new TvUpdateSheet(app, title, async () => {
            book?.check();
            const checking = ++generation;
            reviewed = undefined;
            const stillCurrent = () => {if (closed || checking !== generation) throw stale();};
            const current = async () => {stillCurrent(); await verifyGoogle(); stillCurrent();};
            let ol: BookRecord | undefined;
            if (pin.kind === 'google') await current();
            const google = pin.kind === 'google' ? await loadPinnedGoogleVolume(this.deps.googleBooks, pin.id, current) : undefined;
            if (!google) {
                try {ol = verified ?? await resolveBook(openLibrary, identity, picked);}
                catch (error) {throw new Error(bookUpdateError(error));}
            }
            if (checking === generation) verified = undefined;
            book?.check();
            const before = book ? edition ? await (await import('./scoped-book-bytes')).readScopedBookBytes(app.vault, file)
                : book.before : await app.vault.read(file);
            book?.check();
            if (closed || (google || edition) && before !== opening) throw Error('Library: the Book changed. Reopen the title.');
            const {fm, body} = splitMediaFrontmatter(before);
            if (JSON.stringify(pinnedGoogleBook(fm)) !== JSON.stringify(pin)) throw stale();
            if (!book && (file.path !== path || app.vault.getFileByPath(path) !== file || JSON.stringify(bookIdentity(fm)) !== JSON.stringify(identity)
                || picked && searchQuery(fm) !== searchQuery(original))) {
                throw Error('Library: the Book changed. Reopen the title.');
            }
            if (!google && !ol) throw stale();
            const {patch, changes} = google ? googleBookUpdatePatch(fm, google, identity.isbn) : bookUpdatePatch(fm, ol!);
            const next = {...fm, ...patch, 'Metadata Checked At': tvToday()};
            const {body: updated, synced, skipped} = syncGeneratedFacts('book', body, fm, next);
            const after = preserveMediaFrontmatter(before, next, updated);
            const plan: UpdateSheetPlan = {
                ...(google ? {googleBooks: {id: google.id}} : {openLibrary: {key: ol!.key, facts: bookFacts(ol!)}}),
                documents: changes.length ? [{path, before, content: after}] : [],
                changes, details: {synced, skipped},
                label: changes.length ? `${title} updated · ${changes.length} change${changes.length === 1 ? '' : 's'}` : `${title} · facts checked`,
            };
            if (checking === generation) reviewed = {plan, before, after};
            return plan;
        }, save, pin.kind === 'google' ? 'Google Books' : 'Open Library', () => save(), edition,
            pin.kind === 'google' ? () => {closed = true; reviewed = undefined; generation++;} : undefined).open();
    }

    /** Current Page and Progress; Status Reading, or Completed (with today's date if none) on the last page — as bookUpdateProgress does. */
    private async progress(file: TFile): Promise<unknown> {
        const {app} = this.deps, path = file.path;
        const scoped = this.deps.bookFolder ? await this.scopedLog(file) : undefined;
        const sameFile = () => file.path === path && app.vault.getFileByPath(path) === file;
        const checkIdentity = () => {
            scoped?.check();
            if (!sameFile()) throw new Error('Library: the book moved or was replaced');
        };
        checkIdentity();
        const before = scoped?.before ?? await app.vault.read(file);
        checkIdentity();
        const typed = Boolean(scoped) || this.deps.typed?.() === true && this.deps.writer !== undefined;
        const commit = async (result: BookProgressResult) => {
            checkIdentity();
            const page = result.page;
            const today = tvToday();
            if (result.started !== undefined && result.started !== '') {
                try {if (typeof result.started !== 'string') throw new Error('Invalid start'); validateTvDate(result.started); if (result.started > today) throw new Error('Future start');}
                catch {throw new Error('Choose a date no later than today.');}
            }
            if (typed) {
                const action = {kind: 'progress' as const, draft: {page, date: today, ...(result.note ? {note: result.note} : {}), ...(result.started !== undefined ? {started: result.started} : {})}};
                if (scoped) return scoped.save(action, `${scoped.title} → p. ${page}`, today);
                const writer = await this.deps.writer!(); checkIdentity();
                const doc = await writer.bookChange(file, before, action, today);
                checkIdentity();
                return writer.commit([doc], `${this.title(file)} → p. ${page}`);
            }
            const {fm, body} = splitMediaFrontmatter(before), pages = bookPages(fm), done = pages > 0 && page >= pages;
            if (!Number.isSafeInteger(page) || page < 0 || pages > 0 && page > pages) throw new Error('Choose a valid current page');
            const patch: ProductionPatch = {'Current Page': page, ...statusPatch(fm, done ? 'Completed' : 'Reading')};
            if (result.started !== undefined) {
                patch['Date Started'] = result.started || undefined;
                for (const alias of ['Started', 'In Progress Started', 'StartedWatching']) if (Object.hasOwn(fm, alias)) patch[alias] = undefined;
            }
            if (pages) patch.Progress = bookPagePercent(page, pages);
            if (done) {
                if (!fm['Date Completed']) patch['Date Completed'] = tvToday();
                if (fm['Queue Position'] != null) patch['Queue Position'] = undefined;
            }
            return this.deps.edits.replace([{file, before, after: preserveMediaFrontmatter(before, {...fm, ...patch}, body), expectedIdentity: {path, file}}], `${this.title(file)} → p. ${page}${pages ? ' of ' + pages : ''}`);
        };
        if (scoped && this.deps.confirmProgressSheet) {
            let receipt: unknown;
            const saved = await this.deps.confirmProgressSheet(file, scoped.frontmatter, async result => {
                receipt = await commit(result);
            });
            return saved ? receipt : undefined;
        }
        const result = await this.deps.progressSheet(file, typed, ...(scoped ? [scoped.frontmatter] : []));
        return result === null ? undefined : commit(result);
    }
    /** Completion-only month entry; existing typed history/approval/queue ownership is retained. */
    async logFinishedInMonth(file: TFile, context: CompletionMonth): Promise<unknown> {
        const openingPath = file.path, openingFile = file, month = completionMonth(context.medium, context.month, context.label);
        if (!month || month.medium !== 'book' || !completionMonthDraft(month, tvToday())) throw new Error('Book logging is unavailable');
        const scoped = this.deps.bookFolder ? await this.scopedLog(openingFile) : undefined;
        const check = () => {
            if (!completionMonthDraft(month, tvToday()) || (!scoped && !openingPath.startsWith('Library/Books/')) || openingFile.path !== openingPath || this.deps.app.vault.getFileByPath(openingPath) !== openingFile || this.deps.kindOf(openingFile) !== 'book' || !this.covers('book', openingPath)) throw new Error('Book logging is unavailable');
            if (scoped) {scoped.check(); return;}
            if (this.deps.typed?.() !== true || !this.deps.writer) throw new Error('Not available on library notes yet');
        };
        check();
        const before = scoped?.before ?? await this.deps.app.vault.read(openingFile); check();
        const {bookReadTable} = await import('./media-add-writer'); check();
        const {fm: raw, body} = splitMediaFrontmatter(before), table = bookReadTable(body), invalid = () => {throw new Error('Rereads table needs review');};
        const fm = scoped?.frontmatter ?? raw;
        if (!scoped && String(fm.Type).toLowerCase() !== 'book') invalid();
        const finishes: string[] = [];
        for (const key of ['Date Completed', 'Date-Completed', 'Finished', 'Date Finished']) {
            const value = fm[key]; if (value === undefined || value === null || value === '') continue;
            if (Array.isArray(value) && value.length !== 1) invalid();
            const date = finishedValue({[key]: value}); if (!date || date > tvToday()) invalid(); finishes.push(date);
        }
        if (new Set(finishes).size > 1) invalid();
        const rawCount = fm.TimesCompleted, count = rawCount === undefined || rawCount === null || rawCount === '' ? undefined : Number(rawCount);
        if (count !== undefined && (!Number.isSafeInteger(count) || count < 0 || typeof rawCount !== 'number' && (typeof rawCount !== 'string' || !/^\d+$/u.test(rawCount)))) invalid();
        const recorded = fm.Rereads;
        if (recorded !== undefined && recorded !== null && (!Array.isArray(recorded) || recorded.some(value => typeof value !== 'string' || !finishedValue({Finished: value}) || value > tvToday()))) invalid();
        const dates = table?.rows.filter(row => row.date !== '—').map(row => row.date) ?? [];
        if (dates.some(date => date > tvToday())) invalid();
        if (table) {
            if (count !== undefined && count !== table.rows.length || finishes.length && finishes[0] !== [...dates].sort().at(-1)) invalid();
            if (Array.isArray(recorded) && JSON.stringify(Array.from<unknown>(recorded).sort()) !== JSON.stringify([...dates].sort())) invalid();
        } else if (Array.isArray(recorded) && recorded.length || count !== undefined && count > 1 || count === 0 && finishes.length) invalid();
        const history = table || finishes.length || count === 1 ? 'prior' : 'none';
        if (history === 'prior' && fm.Rating !== undefined && fm.Rating !== null && fm.Rating !== '' && fm.Rating !== 0 && (typeof fm.Rating !== 'string' || !GRADES.includes(fm.Rating))) invalid();
        const choice = completionMonthChoice({context: month, query: '', selection: openingPath}, {medium: 'book', typed: true, status: typeof fm.Status === 'string' ? fm.Status : '', history}).capability;
        if (choice.kind !== 'ready' || !['finish-book', 'reread-book'].includes(choice.operation)) invalid();
        const mode: BookFinishMode = choice.kind === 'ready' && choice.operation === 'reread-book' ? 'reread' : 'finish';
        const writer = scoped ? undefined : await this.deps.writer!(); check();
        let receipt: unknown;
        const draft = await this.deps.finishSheet(openingFile, true, mode, async value => {
            check(); const today = tvToday(), valid = completionMonthDate(month, value.date, today); if (!valid.valid) throw new Error(valid.message);
            const action = {kind: mode === 'reread' ? 'reread' as const : 'finish' as const, draft: {date: value.date, grade: value.grade, favorite: value.favorite, ...(value.review?.trim() ? {note: value.review.trim()} : {})}};
            const label = `${scoped?.title ?? this.title(openingFile)} → ${mode === 'reread' ? 'Read again' : 'Finished'}`;
            if (scoped) return receipt = await scoped.save(action, label, today);
            const doc = await writer!.bookChange(openingFile, before, action, today);
            check(); if (doc.path !== openingPath) throw new Error('Book logging is unavailable');
            // No await between the opening-identity check and the existing attested commit.
            receipt = await writer!.commit([doc], label);
            return receipt;
        }, {completionMonth: month}, ...(scoped ? [scoped.frontmatter] : []));
        if (!scoped) check();
        return draft ? receipt : undefined;
    }
    /** G10b: one typed write (fields, Reading log row or Review), with the writer's own exact Undo. */
    private async typedChange(file: TFile, action: Parameters<MediaCreationWriter['bookChange']>[2], label: string, expected?: string,
        verify?: () => void): Promise<unknown> {
        verify?.();
        const writer = await this.deps.writer!(), before = expected ?? await this.deps.app.vault.read(file);
        verify?.();
        const doc = await writer.bookChange(file, before, action, tvToday());
        verify?.();
        return writer.commit([doc], label);
    }
    /** Completed with its date and grade, Progress 100, the old finish keys retired — as bookMoveByStatus does on completion. */
    private async finish(file: TFile, requested?: BookFinishMode, reviewed?: string, verify?: () => void): Promise<unknown> {
        const scoped = this.deps.bookFolder ? await this.scopedLog(file) : undefined;
        if (reviewed !== undefined && scoped && scoped.before !== reviewed) throw Error('Library: the Book changed; open it again');
        const typed = Boolean(scoped) || this.deps.typed?.() === true && this.deps.writer !== undefined;
        if (!typed && (requested === 'reread' || reviewed !== undefined || verify !== undefined)) {
            throw new Error('Not available on library notes yet');
        }
        const status = scoped ? scoped.frontmatter.Status : this.fm(file).Status;
        const mode = requested ?? (status === 'Completed' ? 'edit' : 'finish');
        const before = scoped?.before ?? reviewed ?? (typed ? await this.deps.app.vault.read(file) : '');
        // The command probe uses cached properties. A separate status change already
        // reviewed its own bytes and may intentionally finish a held book.
        // Edit finish always validates the table and recorded dates before falling back to a single finish.
        const body = before ? splitMediaFrontmatter(before).body : '';
        const history = reviewHeadings(body, false, 3).some(h => /^#{2,3} Rereads[ \t]*\r?$/mu.test(body.slice(h.at, h.after)));
        if (scoped && mode === 'finish' && reviewed === undefined
            && (history || !canLogFirstBookFinish(stringValue(status), scoped.frontmatter))) {
            throw Error('Library: the Book changed; open it again');
        }
        const confirm = typed ? (draft: BookFinishDraft) => {
            verify?.();
            const action: Parameters<MediaCreationWriter['bookChange']>[2] = {kind: mode === 'reread' ? 'reread' : mode === 'edit' ? 'edit-finish' : 'finish', draft: {grade: draft.grade, date: draft.date, favorite: draft.favorite, ...(draft.review?.trim() ? {note: draft.review.trim()} : {})}};
            const label = `${scoped?.title ?? this.title(file)} → ${mode === 'reread' ? 'Read again' : 'Finished'}${draft.grade ? ' · ' + draft.grade.replace('-', '−') : ''}`;
            return scoped ? scoped.save(action, label, tvToday()) : this.typedChange(file, action, label, before, verify);
        } : undefined;
        verify?.();
        const draft = await this.deps.finishSheet(file, true, mode, confirm, ...(scoped ? [undefined, scoped.frontmatter] as const : []));
        if (!draft) return false;
        if (typed) return undefined;
        const fm = this.fm(file), pages = bookPages(fm);
        const patch: ProductionPatch = {...statusPatch(fm, 'Completed'), 'Date Completed': draft.date, Progress: 100, Favorite: draft.favorite};
        if (draft.grade) patch.Rating = draft.grade;
        if (pages) patch['Current Page'] = pages;
        for (const key of ['Queue Position', 'Date Finished', 'Finished']) if (fm[key] != null) patch[key] = undefined;
        return this.deps.edits.editWithReview(file, patch, draft.review ?? '', `${this.title(file)} → Finished${draft.grade ? ' · ' + draft.grade.replace('-', '−') : ''}`);
    }
}
