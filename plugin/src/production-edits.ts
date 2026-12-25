import {projectGradePatch} from './title-grade-patch';
import {NoteFeedback} from './undo-feedback';
import type {PlaylistWriteScope} from './playlist-write-scope';
import {editorsAgree, NEWER_EDITOR, UNSAVED_EDITOR} from './editor-write-guard';
import {keepBom, sameNoteText, withoutBom} from './note-bom';
import {captureQueueTitle, captureMediaWrite, capturePreviewEdit, requiresScopedTitle, roleOf, type MediaEditGuard} from './media-edit-scope';
import {checkWishlistStatus, statusChanges} from './status-change';



import {normalizePath, parseYaml, type App, type TFile, type TFolder} from 'obsidian';
import {appendReview} from './review-order';
import {tvNoteKind} from './tv-schema';
import {captureTvImportScope} from './tv-import-scope';
import {GUIDE_FIELDS} from './tv-writer-core';
import {stringValue} from './lens';
import {undoToast, type ToastOptions, type Toast} from './undo-toast';
import {playlistMembershipText, preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {recoveryJournal, type JournalEntry} from './queue-journal';
import {claimPublication, stalePublication, type PublicationOwner} from './publication-owner';
import {reportError} from './error-report';
import {toPropertiesFormatError} from './properties-format-error';
import {pluginById} from './host-seams';
import {LEGACY_MEDIA_FOLDERS, resolveMediaFolder, validComponent, type MediaFolderRevision, type MediaFolderSelection} from './media-folders';
import type {MarginNoteHighlight} from './margin-note-transform';
import {captureBookFolderScope, checkCurrentBookFolder, checkOriginalBookFolder, isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {isTrackingPath} from './tracking-fence';
import {isTrackingFrontmatter} from './tracking-write-retired';
export {PropertiesFormatError} from './properties-format-error';

const BOOK_FACT_FIELDS = new Set(['Pages', 'Publisher', 'Release Date', 'Publish Year', 'Subtitle', 'ISBN 13', 'ISBN 10', 'Author', 'Metadata Checked At']);
const wrapField = (key: string) => key === 'Favourite Line' || key === 'Favourite Line From';
const wrapNote = (file: TFile) => /^Library\/Your \d{4}\.md$/u.test(file.path);
const factField = (key: string) => key === 'Updated' || BOOK_FACT_FIELDS.has(key);

/** Personal fields the header may change on a real note. Service fields (plex_*, arr_*, download_status…) are never in here. */
export const PERSONAL_FIELDS: ReadonlySet<string> = new Set([
    'Status', 'status', 'Rating', 'Favorite',
    // Connections: per-page curation, on an explicit tap with exact Undo.
    'library_connections_pinned', 'library_connections_hidden',
    // Playlists to work through (31 Oct): Playlist_Toggle_Completion and its legacy aliases.
    'Playlist Completed', 'Playlist Completed Date', 'Completed', 'completed',
    'Date Watched', 'Date Completed', 'Date Started', 'Date-Completed',
    'StartedWatching', 'FinishedWatching', 'season-started',

    'SeriesStarted', 'SeriesFinished', 'Started',
    'Quick Note',
    // Movies: the watch log's own fields and the queue/backlog order (the same keys Add Movie Review and Set Status write).
    'Theater', 'Viewing-Notes', 'Viewing Notes', 'Queue Position', 'Backlog Position',
    // Books: reading progress and the legacy finish keys the old commands retire on completion.
    'Current Page', 'Progress', 'Date Finished', 'Finished',

    'Reviewed',

    'Primary Platform',

    'Downloaded',
    // Game length: a manually entered main-story estimate, owned by the Quick sheet.
    'HLTB Main',

    'Playlists',

    'Year Rank',

    'tags',
]);
/** Per-episode watch dates and grades kept on a season note (`ep-3-watched`), the fields Plex and the season inputs already fill. */
const EPISODE_FIELD = /^ep-\d+-(?:watched|rating|favorite)$/u;
export const isPersonalField = (key: string): boolean => PERSONAL_FIELDS.has(key) || EPISODE_FIELD.test(key);
type Value = string | number | boolean | null | string[];
type ValidateForward = (file: TFile, current: string) => void;
type FileIdentity = Readonly<{path: string; file: TFile; onlyRetainedMedia?: boolean; forward?: (source?: string) => void; validate?: ValidateForward}>;
type Replacement = {file: TFile; before: string; after: string; expectedIdentity?: FileIdentity; validate?: (current: string) => void};
export type ProductionPatch = Record<string, Value | undefined>;

/** Absence and explicit false look alike, but only the exact value shown may be replaced. */
export function gameDownloadState(fields: Record<string, unknown>): boolean | undefined | 'incompatible' {
    if (Object.keys(fields).some(key => key !== 'Downloaded' && key.trim().toLowerCase() === 'downloaded')) return 'incompatible';
    if (!Object.hasOwn(fields, 'Downloaded')) return undefined;
    return typeof fields.Downloaded === 'boolean' ? fields.Downloaded : 'incompatible';
}

export function productionTarget(file: TFile): boolean {
    return file.extension === 'md' && normalizePath(file.path) === file.path && file.path.startsWith('Library/') && !file.path.split('/').some(part => part.startsWith('.'));
}
type BookMarginHost = {settings?: {mediaFolders?: MediaFolderSelection}; readMediaFolderRevision?(): MediaFolderRevision};

function bookMarginFolder(app: App, path: string): TFolder | undefined {
    const settings = pluginById<BookMarginHost>(app, 'jack-library')?.settings;
    if (!settings || typeof app.vault.getFolderByPath !== 'function') return undefined;
    const selected = settings.mediaFolders === undefined ? LEGACY_MEDIA_FOLDERS.book : settings.mediaFolders.paths.book;
    if (!selected || !path.startsWith(selected + '/')) return undefined;
    const book = resolveMediaFolder(app.vault, 'book', settings.mediaFolders);
    return 'folder' in book ? book.folder : undefined;
}
const inBookFolder = (file: TFile, root: string): boolean => file.extension === 'md' && file.path.startsWith(root + '/')
    && file.path !== 'Library/Books/Books.md' && file.path.split('/').every(part => validComponent(part) && part.toLowerCase() !== 'resume_session.md');

/** Keep displaying existing Book margins even if the legacy folder is no longer writable. */
export function isLocalBookMargins(app: App, file: TFile): boolean {
    if (file.path.startsWith(LEGACY_MEDIA_FOLDERS.book + '/')) return true;
    const folder = bookMarginFolder(app, file.path);
    return !!folder && inBookFolder(file, folder.path) && isScopedBookNote(app.metadataCache.getFileCache(file)?.frontmatter ?? {});
}

export type BookMarginTarget = Readonly<FileIdentity & {root: string; folder: TFolder; scope?: BookFolderScope}>;
/** Capture the exact destination and effective root when the annotation opens. */
export function captureBookMarginTarget(app: App, file: TFile): BookMarginTarget | undefined {
    const plugin = pluginById<BookMarginHost>(app, 'jack-library');
    if (plugin?.readMediaFolderRevision) {
        try {
            const scope = captureBookFolderScope(app.vault, () => plugin.readMediaFolderRevision!());
            if (!isScopedBookPath(file.path, scope) || app.vault.getFileByPath(file.path) !== file) return undefined;
            return {file, path: file.path, root: scope.path, folder: scope.folder, scope};
        } catch {
            return undefined; // expected: unconfirmed, unassigned and replaced folders cannot open a write receipt
        }
    }
    const folder = bookMarginFolder(app, file.path);
    if (!folder || !inBookFolder(file, folder.path) || app.vault.getFileByPath(file.path) !== file) return undefined;
    return {file, path: file.path, root: folder.path, folder};
}
function sameBookMarginTarget(app: App, target: BookMarginTarget): boolean {
    const folder = bookMarginFolder(app, target.path);
    return folder === target.folder && folder.path === target.root && target.file.path === target.path
        && inBookFolder(target.file, target.root) && app.vault.getFileByPath(target.path) === target.file;
}
// Obsidian's rendered Markdown and editor can omit a BOM or normalize CRLF.
// The atomic comparison and Undo still use the original disk bytes.
const marginViewText = (text: string): string => withoutBom(text).replace(/\r\n/gu, '\n');

export {statusPatch} from './status-change';

const otherTags = (value: unknown) => JSON.stringify((Array.isArray(value) ? value.map(String) : value == null ? [] : [stringValue(value)]).filter(tag => !tag.startsWith('Status/')));
/** Compare parsed YAML maps without depending on mapping key order; unsupported values fail closed. */
function sameFrontmatterValue(left: unknown, right: unknown): boolean {
    if (Object.is(left, right)) return true;
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
    if (left instanceof Date || right instanceof Date) return left instanceof Date && right instanceof Date && left.getTime() === right.getTime();
    if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, i) => sameFrontmatterValue(value, right[i]));
    const plain = (value: object) => Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null;
    if (!plain(left) || !plain(right)) return false;
    const a = left as Record<string, unknown>, b = right as Record<string, unknown>, keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameFrontmatterValue(a[key], b[key]));
}

export type AfterUndo = (() => void | Promise<void>) & {recent?: boolean; saved?: (label: string, undo: () => Promise<void>, toast?: Toast) => void};
/** An owned inline operation was cancelled; callers must retain its unconfirmed draft/preimage. */
export class ProductionEditCancelledError extends Error {
    constructor() {super('Library: edit runtime is disposed'); this.name = 'ProductionEditCancelledError';}
}
export interface ReplaceOptions {
    /** A live control can distinguish losing its target from its own runtime ending. */
    guard?: (() => boolean) & {targetChanged?: () => boolean};
    /** The caller supplied raw text for the forward swap. Undo always owns the raw callback text. */
    exactText?: boolean;
    /** Attachment cleanup requires both an acknowledged restore and exact note bytes. */
    pairedAttachment?: boolean;
    /** The paired writer owns the entire Undo, including a rejected note restore. */
    wrapNoticeUndo?: (restore: () => Promise<void>) => Promise<void>;
    /** Optional presentation after a changed, verified receipt; never delays save or Undo. */
    onVerifiedChange?: (receipt?: Toast) => void;
    /** Verify read-only peers after acknowledged swaps, before offering the receipt. */
    verifyPublished?: () => Promise<void>;
    /** Leave an unacknowledged write in place and roll back only acknowledged writes. */
    preserveUnacknowledged?: boolean;
    /** A paired transaction owns compensation for its single replacement once the transform is admitted. */
    captureRollback?: (restore: () => Promise<void>) => void;
}
type EditSession = {disposed: boolean; scopedBooks?: boolean; readMediaFolders?: () => MediaFolderRevision};
const sessions = new WeakMap<App, EditSession>();
function sessionFor(app: App): EditSession {
    let session = sessions.get(app);
    if (!session) {session = {disposed: false}; sessions.set(app, session);}
    return session;
}
export class ProductionEdits {
    private readonly session: EditSession;
    constructor(private readonly app: App, private readonly notice: (text: string, undo?: () => unknown) => void = undoNotice,
        // A paired playlist action, when present, owns the lost-reply read for both notes.
        private readonly deferRestore?: (file: TFile, settle: (image: string) => void) => void) {this.session = sessionFor(app);}
    /** Plugin sessions never revive retained writers or Undo closures from a previous load. */
    static beginSession(app: App, options?: {scopedBooks: boolean; readMediaFolders?: () => MediaFolderRevision}): void {
        sessions.set(app, {disposed: false, ...options});
    }
    /** The standalone host can edit a verified existing preview, never create an implicit one. */
    static previewGuard(app: App, file: TFile | null): MediaEditGuard {
        const session = sessionFor(app);
        if (!session.readMediaFolders) return () => true;
        if (!file) return () => false;
        const allowed = capturePreviewEdit(app, file, session.readMediaFolders);
        return fields => sessions.get(app) === session && !session.disposed && allowed(fields);
    }
    /** Pin before reading. The original postimage, not a new preference, owns Undo and compensation. */
    static forwardGuard(app: App, file: TFile, operation?: 'queue' | 'order', published?: ReadonlyMap<TFile, PublicationOwner>): (source?: string) => void {
        const session = sessionFor(app);
        if (!session.readMediaFolders) return () => {};
        const owns = () => published?.get(file)?.owns() === true;
        const allowed = operation === 'queue' ? captureQueueTitle(app, file, session.readMediaFolders, owns)
            : captureMediaWrite(app, file, session.readMediaFolders, operation === 'order' ? owns : undefined);
        const check = (source?: string) => {
            const fields = source === undefined ? undefined
                : /^\uFEFF?---\r?\n/u.test(source) ? splitMediaFrontmatter(source).fm : {};
            if (sessions.get(app) !== session || session.disposed || !allowed(fields, source)
                || operation === 'queue' && requiresScopedTitle(file.path, session.readMediaFolders)) {
                throw new Error('Library: the media folder or note changed. Reopen the title.');
            }
        };
        check();
        return check;
    }
    private refuseUnscopedBook(content: string): void {
        if (this.session.scopedBooks && /^\uFEFF?---\r?\n(?!---(?:\r?\n|$))/u.test(content) && isScopedBookNote(splitMediaFrontmatter(content).fm)) {
            throw new Error('Library: this edit requires a scoped Book control');
        }
    }
    static usesScopedBooks(app: App): boolean {return sessions.get(app)?.scopedBooks === true;}
    static dispose(app: App): void {sessionFor(app).disposed = true;}
    static sessionGuard(app: App): () => boolean {
        const session = sessionFor(app);
        return () => sessions.get(app) === session && !session.disposed;
    }
    private ownsSession(): boolean {return sessions.get(this.app) === this.session && !this.session.disposed;}
    private checkActive(): void {if (this.session.disposed) throw new Error('Library: the note changed; check again');}
    /** Applies `patch` (undefined deletes a key). Fact previews and article property selections can require exact preimages. */
    async edit(file: TFile, patch: ProductionPatch, label: string, expected?: string, afterUndo?: AfterUndo): Promise<() => Promise<void>> {
        this.checkActive();
        const identity = {path: file.path, file, forward: ProductionEdits.forwardGuard(this.app, file)};
        if (expected !== undefined) {
            this.check(file, patch);
            const articleProperties = file.path.startsWith('Library/Articles/') && Object.keys(patch).every(key => key === 'Topic' || key === 'Subjects');
            if (!articleProperties && !Object.keys(patch).every(factField)) throw new Error('Library: expected-byte edits require fact fields');
            let step: Step;
            try {step = articleProperties ? await this.applyArticleLines(file, patch, identity, expected) : await this.applyFacts(file, patch, expected, identity);}
            catch (error) {return this.rejectForward([], error);}
            const undo = async () => {await step.undo(); await afterUndo?.();};
            this.notify(label, undo, afterUndo);
            return undo;
        }
        if (Object.hasOwn(patch, 'display_cover') || Object.hasOwn(patch, 'display_banner')) {
            const {patchArt} = await import('./art-chooser'), before = await this.app.vault.read(file);
            this.checkIdentity(file, identity);
            identity.forward(before);
            return this.replace([{file, before, after: patchArt(before, patch, file), expectedIdentity: identity}], label, afterUndo);
        }
        return this.editMany([{file, patch}], label, afterUndo);
    }
    /** Several notes as one action (Mark season watched): checked up front, applied in order, one Notice, one Undo that reverses them all. */
    async editMany(items: ReadonlyArray<{file: TFile; patch: ProductionPatch; review?: string; expectedContent?: string}>, label: string, optionsOrAfterUndo: {onVerifiedChange?: (receipt?: Toast) => void; preservePlaylists?: boolean; onlyRetainedMedia?: boolean; progress?: (done: number) => unknown; validate?: ValidateForward; download?: {expected: boolean | undefined}} | AfterUndo = {}, afterUndo?: AfterUndo): Promise<() => Promise<void>> {
        this.checkActive();
        const options = typeof optionsOrAfterUndo === 'function' ? {} : optionsOrAfterUndo;
        const identities = items.map(({file}) => ({path: file.path, file, onlyRetainedMedia: options.onlyRetainedMedia, validate: options.validate,
            forward: ProductionEdits.forwardGuard(this.app, file)}));
        if (typeof optionsOrAfterUndo === 'function') afterUndo = optionsOrAfterUndo;
        if (!items.length) throw new Error('Library: nothing to change');
        if (options.preservePlaylists && items.some(item => Object.keys(item.patch).length !== 1 || !Object.hasOwn(item.patch, 'Playlists') || item.review || item.expectedContent === undefined)) throw new Error('Library: exact playlist preimages required');
        for (const {file, patch, review} of items) this.check(file, patch, Boolean(review?.trim()));
        if (new Set(identities.map(x => x.path)).size !== items.length) throw new Error('Library: duplicate note in group');
        if (items.some(item => Object.hasOwn(item.patch, 'Downloaded'))) {
            const {file, patch, review} = items[0], expected = options.download?.expected;
            if (!options.download || items.length !== 1 || review || Object.keys(patch).length !== 1
                || patch.Downloaded !== (expected === true ? undefined : true)) throw new Error('Library: check the Downloaded property.');
            const identity = identities[0];
            const verify = (target: TFile, text: string) => {
                this.checkIdentity(target, identity);
                identity.forward(text);
                const {fm} = splitMediaFrontmatter(text);
                if (requiresScopedTitle(identity.path, this.session.readMediaFolders) || roleOf(identity.path, fm) !== 'game'
                    || gameDownloadState(fm) !== expected) throw new Error('Library: Downloaded changed. Reopen the game.');
                options.validate?.(target, text);
            };
            verify(file, await this.app.vault.read(file));
            identity.validate = verify;
        }
        // Own every production Status write, including the hub selection bar's already-built patches.
        // Parse the selected note's current bytes; metadata may still describe its previous status.
        const plan = statusChanges(this.app), prepared: typeof items[number][] = [];
        for (const [i, item] of items.entries()) {
            const wishlist = item.patch.Status === 'Wishlist' || item.patch.status === 'Wishlist';
            const destination = wishlist ? 'Wishlist' : item.patch.Status;
            if (typeof destination !== 'string') {prepared.push(item); continue;}
            const text = await this.app.vault.read(item.file), match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text);
            this.checkIdentity(item.file, identities[i]);
            const raw: unknown = this.properties<unknown>(item.file, () => match ? parseYaml(match[1]) as unknown : {});
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid frontmatter');
            if (wishlist) {
                if (['Status', 'status'].some(key => Object.hasOwn(item.patch, key) && item.patch[key] !== 'Wishlist')) {
                    throw Error('Conflicting Status and status properties need review.');
                }
                const fields = raw as Record<string, unknown>;
                checkWishlistStatus(this.app, item.file, fields, true);
                const validate = identities[i].validate;
                identities[i].validate = (file, current) => {
                    validate?.(file, current);
                    if (!sameNoteText(current, text)) throw Error('Library: the note changed; check again');
                    checkWishlistStatus(this.app, file, fields, true);
                };
            }
            const patch = {...item.patch}; delete patch['Queue Position'];
            prepared.push({...item, patch: {...patch, ...plan(item.file, raw as Record<string, unknown>, destination)}});
        }
        items = prepared;
        for (const [i, {file, patch, review}] of items.entries()) {
            identities[i].forward(items[i].expectedContent);
            this.checkIdentity(file, identities[i]);
            this.check(file, patch, Boolean(review?.trim()));
        }
        const steps: Step[] = [];
        try {for (const [i, {file, patch, review, expectedContent}] of items.entries()) {
            const identity = identities[i];
            steps.push(await (options.preservePlaylists ? this.applyPlaylists(file, patch, expectedContent!, identity) : review?.trim() ? this.applyWithReview(file, patch, review, identity) : this.apply(file, patch, identity)));

            if (options.progress && steps.length % 100 === 0 && steps.length < items.length) await options.progress(steps.length);
        }}
        catch (error) {return this.rejectForward(steps, error);}
        const restore = steps.length > 1 ? this.groupRestore(steps, () => this.checkActive()) : undefined;
        const undo = async () => {
            this.checkActive();
            if (restore) await restore();
            else {
                if (options.preservePlaylists && !steps[0].entry.mayHavePreimage && await steps[0].changedSince()) throw new Error('Library: newer edits prevent Undo · ' + items[0].file.path);
                await steps[0].undo();
            }
            await afterUndo?.();
        };
        const receipt = this.notify(label, undo, afterUndo);
        this.verifiedFeedback(steps, options.onVerifiedChange, receipt);
        return undo;
    }
    /** The only custom Books-folder grant. The submitted action can change one captured annotation. */
    async saveBookMargin(target: BookMarginTarget | undefined, displayed: string, highlight: MarginNoteHighlight, next: string, active: () => boolean): Promise<void> {
        if (!target) throw new Error('Library: not a writable Book note');
        const checkEditor = () => {if (!active()) throw new Error('Library: the note changed; check again');};
        const current = () => {
            if (!this.ownsSession()) throw new Error('Library: the note changed; check again');
            checkEditor();
            if (target.scope) {
                checkCurrentBookFolder(this.app.vault, target.scope);
                if (target.file.path !== target.path || this.app.vault.getFileByPath(target.path) !== target.file) {
                    throw new Error('Library: the note changed; check again');
                }
            } else if (!sameBookMarginTarget(this.app, target)) throw new Error('Library: the note changed; check again');
        };
        current();
        const {file, path} = target;
        const bookWriter = target.scope ? await import('./book-folder-replacement') : undefined;
        current();
        const before = bookWriter ? await bookWriter.readScopedBookBytes(this.app.vault, file) : await this.app.vault.adapter.read(path);
        current();
        if (marginViewText(before) !== marginViewText(displayed)) throw new Error('Library: the note changed; check again');
        const {fm, body} = splitMediaFrontmatter(before);
        if (!isScopedBookNote(fm)) throw new Error('Library: not a writable Book note');
        const {withMarginNote} = await import('./margin-note-transform');
        current();
        const change = withMarginNote(before, highlight, next);
        if (change.kind === 'none') return;
        if (!change.text.startsWith(before.slice(0, before.length - body.length))) throw new Error('Library: the note changed; check again');
        // The forward check owns the editor's lifetime. Undo owns the plugin session and file/root identity.
        const label = {added: 'Note added', saved: 'Note saved', removed: 'Note removed'}[change.kind];
        if (target.scope && bookWriter) {
            const session = () => this.ownsSession();
            const undo = await bookWriter.replaceScopedBook(this.app, target.scope, {file, path, before, after: change.text},
                session, current, session);
            if (session()) this.notify(label, undo);
            return;
        }
        await this.replaceScoped([{file, before, after: change.text, expectedIdentity: target, validate: checkEditor}],
            label, undefined, {exactText: true}, target);
    }
    /** Whole-note replacements the caller has already vetted (Update series: provider fields and guide lines only).
     *  Each note must still read exactly `before`. Group Undo preflights every note and retains unfinished restores. */
    replace(docs: readonly Replacement[], label: string, afterUndo?: AfterUndo, options?: ReplaceOptions): Promise<() => Promise<void>> {
        return this.replaceScoped(docs, label, afterUndo, options);
    }
    /** Only a reviewed Work page or its single Movie membership may use this route. */
    async replacePlaylist(scope: PlaylistWriteScope, doc: Replacement, label: string, afterUndo?: AfterUndo, options?: ReplaceOptions) {
        const {issuedPlaylistScope} = await import('./playlist-write-scope');
        const {file, path} = scope;
        if (!issuedPlaylistScope(scope) || scope.app !== this.app || doc.file !== file || !this.ownsSession()
            || doc.expectedIdentity && (doc.expectedIdentity.file !== file || doc.expectedIdentity.path !== path)) throw new ProductionEditCancelledError();
        const original = () => {
            try {scope.original(); return this.ownsSession();} catch {return false;}
        };
        const {before, after, validate} = doc;
        scope.checkChange(before, after);
        return this.replaceScoped([{file, before, after, expectedIdentity: {file, path}, validate: current => {
            scope.checkChange(current, after);
            validate?.(current);
        }}], label, afterUndo, {...options, exactText: true, preserveUnacknowledged: true, verifyPublished: async () => {
            if (!original() || await this.readReceiptText(file, path) !== after || !original()) throw Error('Library: playlist save could not be confirmed');
            await options?.verifyPublished?.();
        }}, undefined, new Map([[file, original]]), () => scope.forward(this.session.readMediaFolders));
    }
    /** Existing show and season guide updates only. Generic replacements keep the Library fence. */
    async replaceTvGuide(docs: readonly Replacement[], label: string, active: () => boolean): Promise<() => Promise<void>> {
        const read = this.session.readMediaFolders;
        const denied = () => new Error('Library: the selected TV guide changed');
        if (!read || !read().selection?.paths.tv || !this.ownsSession()) throw denied();
        const scope = captureTvImportScope(this.app.vault, read);
        const allowed = new Set([...GUIDE_FIELDS, 'Updated']);
        const originals = new Map<TFile, () => boolean>();
        const checked = docs.map(doc => {
            const {file, expectedIdentity, validate} = doc, {path, parent} = file;
            if (!validate || expectedIdentity?.file !== file || expectedIdentity.path !== path || !parent
                || file.extension !== 'md' || !scope.contains(path) || isTrackingPath(path)) throw denied();
            const before = splitMediaFrontmatter(doc.before).fm, after = splitMediaFrontmatter(doc.after).fm;
            const role = roleOf(path, before);
            if ((role !== 'tv-show' && role !== 'tv-season') || roleOf(path, after) !== role
                || before.jack_preview_of || after.jack_preview_of || tvNoteKind(before,path) !== role || tvNoteKind(after,path) !== role) throw denied();
            for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
                if (!allowed.has(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key])) throw denied();
            }
            originals.set(file, () => {
                try {
                    scope.checkOriginal();
                    return this.ownsSession() && file.parent === parent && this.app.vault.getFolderByPath(parent.path) === parent
                        && parent.children.includes(file) && scope.contains(path);
                } catch {return false;}
            });
            return {...doc, validate: (text: string) => {scope.checkCurrent(); validate(text);}};
        });
        return this.replaceScoped(checked, label, undefined, {guard: active, exactText: true}, undefined, originals);
    }
    private async replaceScoped(docs: readonly Replacement[], label: string, afterUndo?: AfterUndo, options?: ReplaceOptions, book?: BookMarginTarget,
        originals?: ReadonlyMap<TFile, () => boolean>, playlistForward?: () => void): Promise<() => Promise<void>> {
        const checkRuntime = () => {
            if (options?.guard?.() === false) throw new ProductionEditCancelledError();
            this.checkActive();
            if (book && !this.ownsSession()) throw new Error('Library: the note changed; check again');
        };
        checkRuntime();
        if (!docs.length) throw new Error('Library: nothing to change');
        const matches = options?.exactText ? (text: string, expected: string) => text === expected : sameNoteText;
        // A text-only transform cannot tell a real replacement character from a decoding error.
        if (options?.exactText && docs.some(({before, after}) => before.includes('\uFFFD') || after.includes('\uFFFD'))) {
            throw new Error('Library: cannot safely edit this note’s text encoding');
        }
        if ((options?.captureRollback || options?.pairedAttachment) && docs.length !== 1) throw new Error('Library: paired replacement must own one note');
        // Snapshot before any await: Save, Undo and rollback retain the same path/TFile.
        const planned = docs.map(({file, before, after, expectedIdentity, validate}) => {
            const path = expectedIdentity === undefined ? file.path : expectedIdentity.path, expectedFile = expectedIdentity === undefined ? file : expectedIdentity.file;
            const sameFile = () => file === expectedFile && file.path === path && (book
                ? this.ownsSession() && book.file === file && book.path === path && sameBookMarginTarget(this.app, book)
                : (originals ? originals.get(file)?.() === true : productionTarget(file)) && this.app.vault.getFileByPath(path) === file);
            if (!sameFile()) throw new Error('Library: not a Library media note');
            const forward = book ? undefined : playlistForward ?? ProductionEdits.forwardGuard(this.app, file);
            forward?.(before);
            const identity = {path, file: expectedFile, forward};
            return {file, before, after, sameFile, validate, identity, offered: undefined as Step | undefined};
        });
        if (new Set(planned.map(x => x.identity.path)).size !== docs.length) throw new Error('Library: duplicate note in group');
        const swap = (doc: typeof planned[number]) => this.app.vault.process(doc.file, text => {
            checkRuntime();
            if (!doc.sameFile() || !matches(text, doc.before)) throw new Error('Library: the note changed; check again');
            if (!book) {this.refuseUnscopedBook(text); this.refuseUnscopedBook(doc.after);}
            doc.validate?.(text);
            if (!doc.sameFile()) throw new Error('Library: the note changed; check again');
            doc.identity.forward?.(text);
            if (!editorsAgree(this.app, doc.file, text)) throw Error(UNSAVED_EDITOR);
            const next = options?.exactText ? doc.after : keepBom(text, doc.after);
            // The caller may have read through Vault.read, which strips the mark. Capture both raw
            // images here so even an interrupted swap and its eventual retry own the same bytes.
            const step = this.exactStep(doc.file, text, next, doc.identity, options?.guard, doc.sameFile, options?.pairedAttachment);
            try {options?.captureRollback?.(this.replacementRollback(doc.file, doc.identity.path, doc.sameFile, text, next, step.owner));}
            catch (error) {step.owner.release(); throw error;}
            doc.offered = step;
            return next;
        });
        const published = async (doc: typeof planned[number]): Promise<boolean> => {
            const step = doc.offered;
            if (!step?.owner.owns() || !doc.sameFile()) return false;
            const {entry, owner} = step;
            const current = await this.readReceiptText(doc.file, entry.path);
            if (!owner.owns() || !doc.sameFile()) return false;
            if (current === entry.before) {owner.release(); return false;}
            return current === entry.after;
        };
        const done: Step[] = [];
        let attempted: typeof planned[number] | undefined;
        try {
            for (const doc of planned) {
                checkRuntime();
                attempted = doc;
                await swap(doc);
                if (!doc.offered) throw new Error('Library: could not confirm the save for ' + doc.identity.path);
                done.push(doc.offered);
                attempted = undefined;
                if (!this.session.disposed) doc.identity.forward?.();
            }
            if (options?.verifyPublished && !this.session.disposed && options.guard?.() !== false) await options.verifyPublished();
        }
        catch (error) {
            if (options?.captureRollback) throw error;
            if (options?.preserveUnacknowledged && attempted?.offered) {
                const uncertain = new Error(`Library: could not confirm the save for ${attempted.identity.path}. Check the note before trying again.`, {cause: error});
                try {await this.rollback(done, uncertain, () => options.guard?.() === false);}
                catch (rollbackError) {
                    throw new AggregateError([uncertain, rollbackError], `${uncertain.message} Library could not restore every acknowledged note.`, {cause: uncertain});
                }
                if (playlistForward) throw Object.assign(uncertain, {hasPartialWrites: true});
                throw uncertain;
            }
            if (book && attempted?.offered) {
                // A rejected acknowledgement may have published these bytes. Keep the same
                // session and Book target for automatic recovery and any user retry.
                const {before, after} = attempted.offered.entry;
                const restore = this.replacementRollback(attempted.file, book.path, attempted.sameFile, before, after, attempted.offered.owner, () => this.ownsSession());
                try {await restore();}
                catch (failure) {
                    reportError('note-rollback', failure);
                    if (this.ownsSession()) this.notify('Library: newer edits prevent Undo · ' + book.path, restore);
                    throw new AggregateError([error, failure], 'Library: newer edits prevent Undo', {cause: error});
                }
                throw error;
            }
            let unreadable: UnreadableWrite | undefined;
            if (attempted?.offered) {
                const step = attempted.offered;
                try {if (options?.guard?.() === false || await published(attempted)) done.push(step);}
                catch (inspectionError) {
                    // No proof this swap landed. Retain its exact images for explicit recovery
                    // without issuing another read or a compensating write on this attempt.
                    unreadable = {entry: step.entry, owner: step.owner, error: inspectionError};
                }
                if (!unreadable && options?.guard?.() === false && !done.includes(step)) done.push(step);
            }
            // The attachment owner retains both paths after any uncertain restore.
            // A generic note-only retry must never authorize deleting its image.
            if (options?.pairedAttachment) {
                try {
                    if (unreadable) throw unreadable.error;
                    if (done.length) await done[0].undo();
                    else if (attempted?.offered && !attempted.offered.owner.returned()) throw new Error('Library: check the attachment note');
                } catch (failure) {
                    throw new AggregateError([error, failure], 'Library: could not confirm the attachment rollback', {cause: error});
                }
                throw error;
            }
            try {await this.rollback(done, error, () => options?.guard?.() === false, unreadable);}
            catch (rollbackError) {
                if (options?.guard?.() !== false) throw rollbackError;
                const cancelled = new ProductionEditCancelledError(); cancelled.cause = error; throw cancelled;
            }
            if (options?.guard?.() === false) {const cancelled = new ProductionEditCancelledError(); cancelled.cause = error; throw cancelled;}
            throw error;
        }
        // A committed postimage is not rolled back merely because its promise settled after unload.
        // Cancellation remains explicit, so an inline field cannot confirm/clear its retained draft.
        checkRuntime();
        const restore = done.length > 1 ? this.groupRestore(done, checkRuntime) : undefined;
        const undo = async (fromNotice: boolean) => {
            try {
                checkRuntime();
                if (restore) await restore();
                else await done[0].undo();
                checkRuntime(); await afterUndo?.();
            } catch (error) {
                // Keep the raw cancellation contract and teardown silence. A live toast must
                // never report "Undone" when the original Quick note target disappeared.
                if (options?.guard?.() !== false) throw error;
                if (fromNotice && this.ownsSession() && options?.guard?.targetChanged?.()) {
                    throw new Error('Library: newer edits prevent Undo', {cause: error});
                }
            }
        };
        checkRuntime();
        const restoreFromNotice = () => undo(true);
        const wrap = options?.wrapNoticeUndo;
        const receipt = this.notify(label, wrap ? () => wrap(restoreFromNotice) : restoreFromNotice, afterUndo);
        this.verifiedFeedback(done, options?.onVerifiedChange, receipt);
        return () => undo(false);
    }
    /** Restore only the exact bytes offered by an admitted swap, within any scoped owner's lifetime. */
    private replacementRollback(file: TFile, path: string, sameFile: () => boolean, before: string, after: string, owner: PublicationOwner, ownsScope?: () => boolean): () => Promise<void> {
        // A later paired Retry may reconfirm an already restored image. Only
        // the original, still-current publication can initiate a write.
        const checkOwner = () => {if (!(owner.owns() || owner.returned()) || ownsScope?.() === false) throw new Error('Library: newer edits prevent Undo');};
        const checkIdentity = () => {
            checkOwner();
            if (!sameFile()) throw new Error('Library: newer edits prevent Undo');
        };
        const read = async () => {
            checkIdentity();
            const text = await this.app.vault.adapter.read(path);
            checkIdentity();
            return text;
        };
        return async () => {
            const current = await read();
            checkOwner();
            if (current === before) {owner.release(); return;}
            if (!owner.owns() || current !== after) throw new Error('Library: newer edits prevent Undo');
            try {
                await this.app.vault.process(file, text => {
                    checkIdentity();
                    if (!owner.owns() || text !== after) throw new Error('Library: newer edits prevent Undo');
                    if (!editorsAgree(this.app, file, text)) throw Error(NEWER_EDITOR);
                    return before;
                });
            } catch (error) {
                if (await read() !== before) throw error;
                owner.release();
                return;
            }
            if (await read() !== before) throw new Error('Library: could not verify Undo · ' + path);
            checkIdentity();
            owner.release();
        };
    }



    async editWithReview(file: TFile, patch: ProductionPatch, review: string, label: string, also: ReadonlyArray<{file: TFile; patch: ProductionPatch; review?: string}> = [], afterUndo?: AfterUndo, validate?: ValidateForward, onVerifiedChange?: (receipt?: Toast) => void): Promise<() => Promise<void>> {
        return this.editMany([{file, patch, review}, ...also], label, {validate, onVerifiedChange}, afterUndo);
    }
    /** Decoration only: reuse the receipt's exact text, owner and original-handle checks.
     * Returning to search and offering Undo never wait for this readback. */
    private verifiedFeedback(steps: Step[], feedback?: (receipt?: Toast) => void, receipt?: Toast): void {
        if (!feedback || !steps.some(({entry}) => entry.before !== entry.after)) return;
        const expires = performance.now() + 1500;
        const fresh = () => performance.now() < expires && this.ownsSession();
        void (async () => {
            for (const step of steps) {
                if (!fresh() || !step.owner.owns() || await step.changedSince()) return;
            }
            if (fresh() && steps.every(step => step.owner.owns())) feedback(receipt);
        })().catch(() => { /* A retired window, unavailable note or changed receipt has no visual confirmation. */ });
    }
    private notify(label: string, undo: () => Promise<void>, afterUndo?: AfterUndo): Toast | undefined {
        if (this.session.disposed) return;
        // The raw Undo still refuses after unload; an old toast must settle without resurrecting a notice.
        const noticeUndo = async () => {try {await undo();} catch (error) {if (!this.session.disposed) throw error;}};
        if (this.notice === undoNotice) {
            const toast = undoToast(label, noticeUndo, 'Undo', {recent: afterUndo?.recent === false ? false : undefined});
            if (afterUndo?.recent === false) afterUndo.saved?.(label, noticeUndo, toast);
            else afterUndo?.saved?.(label, noticeUndo);
            return toast;
        }
        this.notice(label, noticeUndo);
        afterUndo?.saved?.(label, noticeUndo);
        return undefined;
    }
    private async applyWithReview(file: TFile, patch: ProductionPatch, review: string, identity: FileIdentity): Promise<Step> {
        return this.processForward(file, identity, current => {
            this.checkIdentity(file, identity);
            const bom = current.startsWith('\uFEFF') ? '\uFEFF' : '', content = current.slice(bom.length);
            const intended = {...splitMediaFrontmatter(content).fm};
            for (const [key, value] of Object.entries(patch)) {
                if (value === undefined) delete intended[key]; else intended[key] = value;
            }
            const kind = /^(?:book|movie|game)$/iu.test(String(intended.Type)) ? null : tvNoteKind(intended, file.path);
            const reviewed = appendReview(Object.keys(patch).length ? this.patchedContent(file, content, patch) : content, review,
                kind === 'tv-season' ? 'Season Review' : kind === 'tv-show' ? 'Series Review' : 'Review');
            try {
                if (!sameFrontmatterValue(splitMediaFrontmatter(reviewed).fm, intended)) throw new Error('Frontmatter changed');
            } catch {throw new Error('Library: the note changed; check again');}
            return bom + reviewed;
        });
    }
    private properties<T>(file: TFile, parse: () => T): T {
        try {return parse();}
        catch (error) {throw toPropertiesFormatError(error, {title: file.basename, lineOffset: 1}) ?? error;}
    }
    /** Obsidian's adapter and process callback both include the BOM. Adapterless hosts must
     *  expose raw text through read itself. Never fall back on a failed adapter read. */
    private readReceiptText(file: TFile, path: string): Promise<string> {
        const {vault} = this.app;
        return vault.adapter ? vault.adapter.read(path) : vault.read(file);
    }
    /** A rejected acknowledgement can still have published the callback's exact postimage. */
    private async processForward(file: TFile, identity: FileIdentity, change: (current: string) => string): Promise<Step> {
        let offered: Step | undefined;
        try {
            await this.app.vault.process(file, current => {
                const after = this.properties(file, () => {
                    this.refuseUnscopedBook(current);
                    if (identity.onlyRetainedMedia && (isTrackingPath(identity.path) || isTrackingFrontmatter(splitMediaFrontmatter(current).fm))) {
                        throw new Error('Library: tracking notes are read-only in Library batches');
                    }
                    return change(current);
                });
                // A retained choice can only narrow this forward edit. Undo and rollback use their own receipts.
                identity.validate?.(file, current);
                identity.forward?.(current);
                if (!editorsAgree(this.app, file, current)) throw Error(UNSAVED_EDITOR);
                offered = this.exactStep(file, current, after, identity);
                return after;
            });
            if (!this.session.disposed) identity.forward?.();
        } catch (cause) {
            // A callback rejection (including validation) never offered bytes for publication.
            if (!offered?.owner.owns()) throw cause;
            const step = offered;
            const {before, after} = step.entry;
            const sameFile = () => file === identity.file && productionTarget(file) && file.path === identity.path && this.app.vault.getFileByPath(identity.path) === file;
            let state: 'preimage' | 'owned-postimage' | 'foreign' = 'foreign';
            try {
                if (sameFile()) {
                    const current = await this.readReceiptText(file, identity.path);
                    if (sameFile()) {
                        state = current === before ? 'preimage' : current === after ? 'owned-postimage' : 'foreign';
                    }
                }
            } catch (error) {
                // Never compensate an uninspected attempt. Its raw receipt and both errors
                // travel together while earlier acknowledged writes roll back normally.
                if (!step.owner.owns()) throw cause;
                throw new ForwardWriteFailure(cause, {entry: step.entry, owner: step.owner, error});
            }
            if (!step.owner.owns()) throw cause;
            if (state === 'preimage') {step.owner.release(); throw cause;}
            throw new ForwardWriteFailure(cause, state === 'owned-postimage' ? step : {...step, undo: async () => {throw new Error('Library: newer edits prevent Undo');}});
        }
        if (!offered) throw new Error('Library: could not confirm the save for ' + identity.path);
        return offered;
    }
    private async rejectForward(steps: readonly Step[], error: unknown): Promise<never> {
        const cause = error instanceof ForwardWriteFailure ? error.cause : error;
        const attempt = error instanceof ForwardWriteFailure ? error.attempt : undefined;
        if (attempt && 'error' in attempt) await this.rollback(steps, cause, undefined, attempt);
        else await this.rollback(attempt ? [...steps, attempt] : steps, cause);
        throw cause;
    }
    /** The same toast / Recent changes entry owns the remaining restores. Never replay a finished step. */
    private groupRestore(steps: readonly Step[], checkRuntime: () => void): () => Promise<void> {
        const pending = [...steps];
        const stale = stalePublication(pending);
        const checkGroup = () => {
            const peer = stale();
            if (peer) throw new Error('Library: newer edits prevent Undo · ' + peer.entry.path);
        };
        let busy = false, started = false;
        return async () => {
            if (busy || !pending.length) throw new Error('Library: Undo unavailable');
            busy = true;
            try {
                checkRuntime();
                // A rejected or unreadable reply may become verifiable on the next explicit attempt.
                if (started && await pending[pending.length - 1].restored()) pending.pop();
                for (const step of pending) {
                    if (await step.changedSince()) throw new Error('Library: newer edits prevent Undo · ' + step.entry.path);
                }
                while (pending.length) {
                    checkRuntime();
                    checkGroup();
                    started = true;
                    await pending[pending.length - 1].undo(checkGroup);
                    pending.pop();
                }
                checkRuntime();
            } catch (cause) {
                checkRuntime();
                if (!started || !pending.length) throw cause;
                const paths = pending.map(step => step.entry.path);
                throw Object.assign(new NoteFeedback('Library: Undo interrupted. Check ' + paths.join(', ') + ' before retrying.', paths, {cause}),
                    {retryableUndo: true, uncertainPaths: paths});
            } finally {busy = false;}
        };
    }
    /** Every retained closure checks the whole postimage, including quotes, comments and unrelated fields. */
    private exactStep(file: TFile, before: string, after: string, identity: FileIdentity, guard?: () => boolean, scopedIdentity?: () => boolean, pairedAttachment = false): Step {
        const path = identity.path;
        // #43: Undo also refuses once the note is no longer a Library Markdown target.
        const sameFile = scopedIdentity ?? (() => file === identity.file && productionTarget(file) && file.path === path && this.app.vault.getFileByPath(path) === file);
        const checkRuntime = () => {
            if (guard?.() === false) throw new ProductionEditCancelledError();
            if (!this.ownsSession()) throw new Error('Library: the note changed; check again');
        };
        const entry: JournalEntry = {file, path, before, after, exactText: true};
        const owner = claimPublication(file, before, after);
        const authorized = () => owner.owns() || owner.returned();
        const restored = async () => {
            checkRuntime();
            if (!entry.mayHavePreimage || !sameFile() || !authorized()) return false;
            const {mtime, ctime, size} = file.stat ?? {};
            let current: string;
            try {current = await this.readReceiptText(file, path);}
            catch (cause) {
                checkRuntime();
                if (!sameFile() || !owner.owns()) throw cause;
                throw Object.assign(new NoteFeedback('Library: could not verify Undo · ' + path, [path], {cause}),
                    {retryableUndo: true, uncertainPaths: [path]});
            }
            checkRuntime();
            if (!sameFile() || current !== before || mtime !== file.stat?.mtime || ctime !== file.stat?.ctime || size !== file.stat?.size) return false;
            // A lost Undo reply can be settled by this exact readback.
            owner.release();
            return owner.returned();
        };
        const changedSince = async () => {
            checkRuntime();
            if (!sameFile() || !authorized()) return true;
            const current = await this.readReceiptText(file, path);
            checkRuntime();
            if (!sameFile() || !authorized() || current !== after) return true;
            if (!editorsAgree(this.app, file, current)) throw Error(NEWER_EDITOR);
            return false;
        };
        const undo = async (checkGroup?: () => void) => {
            checkRuntime();
            // A readback failure can leave an already-restored file on disk.
            // Settle only our own earlier offer, without another mutation.
            if (!checkGroup && !this.deferRestore && entry.mayHavePreimage && owner.owns() && await restored()) return;
            if (await changedSince() || !authorized()) throw new Error('Library: newer edits prevent Undo');
            checkGroup?.();
            let attempted = false, fulfilled = false;
            try {
                await this.app.vault.process(file, current => {
                    checkRuntime();
                    checkGroup?.();
                    if (!sameFile() || !authorized() || current !== after) throw new Error('Library: newer edits prevent Undo');
                    if (!editorsAgree(this.app, file, current)) throw Error(NEWER_EDITOR);
                    attempted = entry.mayHavePreimage = true;
                    return before;
                });
                fulfilled = true;
                if (!attempted || !await restored()) throw new Error('Library: could not verify Undo · ' + path);
            } catch (error) {
                if (!attempted) throw error;
                if (pairedAttachment) {
                    // Exact bytes can restore the preceding receipt, but a lost reply
                    // still requires inspection. Never let readback authorize cleanup.
                    if (!fulfilled) await restored();
                    throw error;
                }
                if (this.deferRestore) {
                    this.deferRestore(file, image => {
                        if (image === before && this.ownsSession() && sameFile()) owner.release();
                    });
                    throw error;
                }
                if (fulfilled || !await restored()) throw error;
            }
        };
        return {undo, changedSince, restored, entry, owner};
    }

    private async rollback(steps: readonly Step[], cause?: unknown, quiet = () => false,
        unreadable?: UnreadableWrite): Promise<void> {
        const rejected: UnreadableWrite[] = [];
        if (unreadable) rejected.push({...unreadable, entry: {...unreadable.entry, mayHavePreimage: true}});
        for (const step of [...steps].reverse()) {
            try {await step.undo();}
            catch (error) {rejected.push({entry: step.entry, owner: step.owner, error});}
        }
        // A later publication can supersede an earlier failure while we restore
        // another note. Do not let that stale entry block its peers' recovery.
        const pending = rejected.filter(item => item.owner.owns());
        if (!pending.length) return;
        const failed = pending.map(item => item.entry), errors = pending.map(item => item.error);
        const owners = pending.map(item => item.owner);
        const canRestore = () => this.ownsSession() && !quiet();
        const journal = recoveryJournal(this.app);
        const id = journal.retainGuardedRollback(failed, canRestore, owners);
        reportError('note-rollback', errors[0]);
        const message = unreadable ? 'Library: could not confirm the save' : 'Library: newer edits prevent Undo';
        if (canRestore()) this.notice(message + ' · ' + failed.map(entry => entry.path).join(', '), () => journal.retryRollback(id));
        throw new AggregateError(cause === undefined ? errors : [cause, ...errors], message, {cause});
    }

    private check(file: TFile, patch: ProductionPatch, review = false): void {
        if (!productionTarget(file) || this.app.vault.getFileByPath(file.path) !== file) throw new Error('Library: not a Library media note');
        const keys = Object.keys(patch);
        if (!keys.length && !review) throw new Error('Library: nothing to change');
        const articleProperties = file.path.startsWith('Library/Articles/') && keys.every(key => key === 'Topic' || key === 'Subjects');
        const blocked = keys.filter(key => !articleProperties && !isPersonalField(key) && !(wrapNote(file) && wrapField(key)) && key !== 'Updated' && !(file.path.startsWith('Library/Books/') && BOOK_FACT_FIELDS.has(key)));
        if (blocked.length) throw new Error('Library: these fields are not personal: ' + blocked.join(', '));
    }
    private checkIdentity(file: TFile, identity: FileIdentity): void {
        this.checkActive();
        if (file !== identity.file || !productionTarget(file) || file.path !== identity.path || this.app.vault.getFileByPath(identity.path) !== file) throw new Error('Library: the note changed; check again');
    }
    private async applyFacts(file: TFile, patch: ProductionPatch, expected: string | undefined, identity: FileIdentity): Promise<Step> {
        return this.processForward(file, identity, content => {
            this.checkIdentity(file, identity);
            if (expected !== undefined && !sameNoteText(content, expected)) throw new Error('Library: the note changed; check again');
            const {fm, body} = splitMediaFrontmatter(content);
            if (Object.hasOwn(patch, 'tags') && otherTags(fm.tags) !== otherTags(patch.tags)) throw new Error('Library: only Status tags may change');
            return projectGradePatch(this.app, file.path, fm, patch, content, preserveMediaFrontmatter(content, {...fm, ...patch}, body));
        });
    }
    /** Article marks (2 Nov ruling): only the Reviewed and Favorite lines change; every other byte, BOM and EOL stays. */
    private async applyArticleLines(file: TFile, patch: ProductionPatch, identity: FileIdentity, expected?: string): Promise<Step> {
        const path = identity.path, properties = Object.keys(patch).some(key => key === 'Topic' || key === 'Subjects');
        return this.processForward(file, identity, current => {
            this.checkIdentity(file, identity);
            if (expected !== undefined && !sameNoteText(current, expected)) throw new Error('Library: the note changed; check again');
            const bom = current.startsWith('﻿') ? '﻿' : '', content = current.slice(bom.length), {fm, body} = splitMediaFrontmatter(content);
            if (properties) {this.check(file, patch); if (file.path !== path || String(fm.Type).toLowerCase() !== 'article') throw new Error('Library: not an article note');}
            return bom + preserveMediaFrontmatter(content, {...fm, ...patch}, body);
        });
    }
    private async apply(file: TFile, patch: ProductionPatch, identity: FileIdentity): Promise<Step> {
        if (file.path.startsWith('Library/Articles/') && Object.keys(patch).every(key => key === 'Reviewed' || key === 'Favorite' || key === 'Topic' || key === 'Subjects')) return this.applyArticleLines(file, patch, identity);
        if (Object.keys(patch).some(key => key === 'library_connections_pinned' || key === 'library_connections_hidden') || Object.keys(patch).some(factField) || wrapNote(file) && Object.keys(patch).some(wrapField)) return this.applyFacts(file, patch, undefined, identity);
        return this.processForward(file, identity, current => {
            this.checkIdentity(file, identity);
            return this.patchedContent(file, current, patch);
        });
    }
    private patchedContent(file: TFile, current: string, patch: ProductionPatch): string {
        const bom = current.startsWith('\uFEFF') ? '\uFEFF' : '', content = current.slice(bom.length), {fm, body} = splitMediaFrontmatter(content);
        if (Object.hasOwn(patch, 'tags') && otherTags(fm.tags) !== otherTags(patch.tags)) throw new Error('Library: only Status tags may change');
        const next = {...fm};
        for (const [key, value] of Object.entries(patch)) {
            if (value === undefined) delete next[key]; else next[key] = value;
        }
        return bom + projectGradePatch(this.app, file.path, fm, patch, content, preserveMediaFrontmatter(content, next, body));
    }
    /** The selected Books grant can change only Playlist membership on this exact Book. */
    async editScopedBookMembership(source: App['vault'], scope: BookFolderScope, file: TFile, path: string, before: string, links: string[]): Promise<() => Promise<void>> {
        const sameFile = () => {
            checkOriginalBookFolder(source, scope);
            return file.path === path && isScopedBookPath(path, scope) && source.getFileByPath(path) === file;
        };
        const check = () => {
            this.checkActive();
            checkCurrentBookFolder(source, scope);
            if (!sameFile()) throw new Error('Library: the Book moved or was replaced');
        };
        check();
        if (!isScopedBookNote(splitMediaFrontmatter(withoutBom(before)).fm)) throw new Error('Library: the note is no longer a Book');
        const after = playlistMembershipText(before, links);
        let offered: Step | undefined;
        try {
            await this.app.vault.process(file, current => {
                check();
                if (current !== before) throw new Error('Library: the Book changed · choose it again');
                if (!editorsAgree(this.app, file, current)) throw Error(UNSAVED_EDITOR);
                offered = this.exactStep(file, before, after, {file, path}, undefined, sameFile);
                return after;
            });
        } catch (error) {
            // A rejected transform might have reached disk. Only the exact original
            // at the same Book can leave the preceding receipt in charge.
            try {
                if (offered?.owner.owns() && this.ownsSession() && sameFile()) {
                    const current = await this.readReceiptText(file, path);
                    if (current === before && this.ownsSession() && sameFile()) offered.owner.release();
                }
            } catch { /* An unverified offer stays protected. Preserve the original failure. */ }
            throw error;
        }
        if (!offered) throw new Error('Library: could not confirm the save for ' + path);
        const step = offered;
        return () => step.undo();
    }
    /** Opt-in list membership route. The caller's exact preimage is checked inside the atomic process. */
    private async applyPlaylists(file: TFile, patch: ProductionPatch, expected: string, identity: FileIdentity): Promise<Step> {
        return this.processForward(file, identity, current => {
            this.checkIdentity(file, identity);
            this.check(file, patch);
            if (!sameNoteText(current, expected)) throw new Error('Library: the note changed; check again · ' + identity.path);
            return playlistMembershipText(current, patch.Playlists);
        });
    }
}
interface Step {undo(checkGroup?: () => void): Promise<void>; changedSince(): Promise<boolean>; restored(): Promise<boolean>; entry: JournalEntry; owner: PublicationOwner}
type UnreadableWrite = {entry: JournalEntry; owner: PublicationOwner; error: unknown};
class ForwardWriteFailure extends Error {
    constructor(cause: unknown, readonly attempt: Step | UnreadableWrite) {super('Forward publication rejected', {cause});}
}

export function undoNotice(text: string, undo?: () => unknown, action = 'Undo', options: ToastOptions = {}): void {undoToast(text, undo, action, options);}
