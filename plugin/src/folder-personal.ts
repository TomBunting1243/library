import type {App, TFile} from 'obsidian';
import type {parseDocument} from 'yaml';
import {isScopedGameChild, isScopedGameNote} from './game-note-eligibility';
import {captureMediaEdit} from './media-edit-scope';
import {LEGACY_MEDIA_FOLDERS, pathKey, protectedMediaFolderPath, resolveMediaFolder, validComponent, type MediaFolderRevision} from './media-folders';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {isScopedMovieChild, isScopedMovieNote} from './movie-note-eligibility';
import {withoutBom} from './note-bom';
import {ProductionEditCancelledError, ProductionEdits} from './production-edits';
import type {HeaderActions} from './page-header';
import {resolveProperty} from './props';
import {captureQuickNoteOwner, QuickNoteModal} from './quick-note-modal';
import {readQuickNote, writeQuickNote} from './quick-note-text';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {captureTvImportScope, tvImportSeriesIdentity} from './tv-import-scope';
import {pinTvLogLocation} from './tv-log-scope';
import {tvNoteKind} from './tv-schema';
import {undoToast} from './undo-toast';

type Kind = 'movie' | 'tv-show' | 'game';
type Fields = Record<string, unknown>;
export interface FolderPersonal {
    readonly kind: Kind;
    active(): boolean;
    readNote(): Promise<string>;
    saveConnection?(ticket: object): Promise<unknown>;
    saveReviewedTitle?(ticket: object): Promise<unknown>;
    favorite(on: boolean): Promise<unknown>;
    quickNote(value: string, before?: string, runtimeActive?: () => boolean): Promise<unknown>;
    openQuickNote(invoking?: HTMLElement): Promise<unknown>;
}

const busy = new WeakSet<TFile>();
const receipts = new WeakMap<TFile, object>();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const changed = () => new Error('Library: the folder or title changed. Reopen the note.');
const ambiguous = () => new Error('Library: check the note properties before editing.');
// An unregistered capitalization of an owned or role-defining property could
// hide another value in Obsidian. Do not silently add or choose a spelling.
const spellings = new Set(['Type', 'type', 'Status', 'status', 'Title', 'title', 'Favorite', 'favorite', 'Quick Note',
    'Season', 'Series', 'Show', 'Episode', 'Episode Number', 'Code', 'jack_preview_of']);
const reserved = new Set([...spellings].map(key => key.toLowerCase()));

// The broad media edit fence is negative authority. This route additionally
// needs a positive, unambiguous title declaration from *both* cache and file.
function role(fm: Fields, path: string): Kind | null {
    if (Object.keys(fm).some(key => !spellings.has(key) && reserved.has(key.trim().toLowerCase()))) return null;
    if (Object.hasOwn(fm, 'jack_preview_of') || [fm.cssclasses, fm.cssclass].flat().some(value =>
        typeof value === 'string' && value.split(/[\s,]+/u).includes('folio-page'))) return null;
    for (const key of ['Type', 'Status', 'Title', 'Favorite']) {
        const prop = resolveProperty(fm, key);
        if (prop.present.length > 1 && (key === 'Favorite' || prop.present.some(name => fm[name] !== prop.value))) return null;
    }
    const type = resolveProperty(fm, 'Type').value;
    if (typeof type !== 'string' || fm.Season !== undefined || fm.Show !== undefined) return null;
    const declared = type.trim().toLowerCase();
    if (declared === 'tv' || declared === 'tv-show') {
        if (fm.Series !== undefined && fm.Series !== true
            && !(typeof fm.Series === 'string' && fm.Series.trim().toLowerCase() === 'true')) return null;
        return tvImportSeriesIdentity(fm, path) ? 'tv-show' : null;
    }
    if (tvNoteKind(fm, path)) return null;
    if (declared === 'movie' && isScopedMovieNote(fm, path)) return 'movie';
    if (declared === 'game' || declared === 'video game') {
        const status = resolveProperty(fm, 'Status').value;
        const root = path.slice(0, path.lastIndexOf('/'));
        if (typeof status === 'string' && status.trim() && isScopedGameNote({Type: type, Status: status}, root)) return 'game';
    }
    return null;
}

function properties(text: string, parse: typeof parseDocument) {
    // A body-only change must not bypass duplicate-key detection in YAML.
    const header = /^\uFEFF?---\r?\n([\s\S]*?)^---(?:\r?\n|$)/mu.exec(text);
    if (header?.index !== 0 || !header[1].trim()) throw ambiguous();
    const doc = parse(header[1]);
    if (doc.errors.length || doc.warnings.length) throw ambiguous();
    const data = splitMediaFrontmatter(text);
    if (/^==(?:CODEX|CLAUDE)==[ \t]*\r?$/mu.test(data.body)) throw ambiguous();
    return data;
}

function quickValue(before: string) {
    const {fm} = splitMediaFrontmatter(before);
    const existing = readQuickNote(before);
    const legacy = fm['Quick Note'];
    if (legacy != null && (typeof legacy !== 'string' || (legacy.trim() && existing.section && legacy !== existing.value))) throw ambiguous();
    return existing.value;
}

// Callouts trim the outside and represent a blank line with a bare quote.
// Any other difference on reopening can signal a legacy section boundary.
const words = (value: string) => value.trim().replace(/\r\n/gu, '\n').replace(/^[ \t]+$/gmu, '');

async function exclusive<T>(file: TFile, action: () => Promise<T>): Promise<T> {
    if (busy.has(file)) throw Object.assign(new Error('Library: finish the current edit first.'), {retryableUndo: true});
    busy.add(file);
    try {return await action();}
    finally {busy.delete(file);}
}

/** Capture only the visible file. There is no path lookup by title, file
 * creation, general patch callback, service call or fallback to legacy roots. */
export function captureFolderPersonal(app: App, file: TFile, read: () => MediaFolderRevision, alive: () => boolean): FolderPersonal | null {
    try {
        const {vault} = app, {path, parent} = file;
        const session = ProductionEdits.sessionGuard(app);
        const live = () => session() && alive();
        if (!live() || !parent || file.extension !== 'md' || path !== parent.path + '/' + file.name
            || !path.split('/').every(part => validComponent(part) && pathKey(part) !== 'resume_session.md')
            || isTrackingPath(path) || isResearchRunPath(path) || pathKey(path).startsWith('projects/library system/media pages/')
            || vault.getFileByPath(path) !== file) return null;
        const initial = read(), {selection, revision} = initial;
        if (!selection || !Number.isSafeInteger(revision) || revision < 0) return null;
        const cached = () => role(app.metadataCache.getFileCache(file)?.frontmatter ?? {}, path);
        const kind = cached();
        if (!kind) return null;
        const medium = kind === 'tv-show' ? 'tv' : kind;
        if (!Object.hasOwn(selection.paths, medium)) return null;
        const selected = resolveMediaFolder(vault, medium, selection);
        if (!('folder' in selected) || Object.values(LEGACY_MEDIA_FOLDERS).some(root => pathKey(root) === pathKey(selected.path))) return null;
        const {folder, path: root} = selected;
        const tvLocation = kind === 'tv-show' ? pinTvLogLocation(vault, captureTvImportScope(vault, () => initial), file) : undefined;
        if (kind === 'movie' && !isScopedMovieChild(file, selected) || kind === 'game' && !isScopedGameChild(file, selected)) return null;
        const original = () => {
            if (app.vault !== vault || protectedMediaFolderPath(root, vault.configDir)
                || file.path !== path || file.parent !== parent || path !== parent.path + '/' + file.name
                || folder.path !== root || vault.getFolderByPath(root) !== folder || vault.getFileByPath(path) !== file) throw changed();
            tvLocation?.();
        };
        const forward = captureMediaEdit(app, file, () => {
            const current = read();
            if (current.selection?.paths[medium] !== root || current.revision !== revision) throw changed();
            return current;
        });
        let retired = false;
        const active = () => {
            if (!retired) try {
                original();
                retired = !live() || !forward() || cached() !== kind;
            } catch {retired = true;}
            return !retired;
        };
        if (!active()) return null;
        const check = (runtime?: () => boolean) => {
            if (!live() || runtime?.() === false) throw new ProductionEditCancelledError();
            if (!active()) throw changed();
        };
        const pinRead = () => {
            original();
            const {mtime, ctime, size} = file.stat;
            return () => {
                original();
                if (file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) throw changed();
            };
        };
        const bytes = async () => {
            const verify = pinRead();
            const text = decoder.decode(await vault.readBinary(file));
            verify();
            return text;
        };
        // Pin the note through the entire cold load. Compensation and Undo
        // need only exact bytes and never depend on the document parser.
        const readForEdit = async () => {
            const verify = pinRead();
            const [raw, parser] = await Promise.all([vault.readBinary(file), import('./yaml-document')]);
            verify();
            return [decoder.decode(raw), parser] as const;
        };
        const inspect = (text: string, parse: typeof parseDocument) => {
            const data = properties(text, parse);
            if (role(data.fm, path) !== kind || !forward(data.fm)) throw changed();
            return data;
        };
        const uncertain = (cause: unknown) => Object.assign(new Error('Library: could not confirm the edit. Check ' + path, {cause}),
            {hasPartialWrites: true, uncertainPaths: [path]});

        // Only an acknowledged write with an exact readback owns compensation.
        // Never infer ownership from matching bytes after a rejected process.
        const publish = async (from: string, to: string, verify: () => void) => {
            original();
            let offered = false;
            try {
                const result = await vault.process(file, current => {
                    original();
                    verify();
                    if (current !== from) throw changed();
                    offered = true;
                    return to;
                });
                if (!offered || result !== to || await bytes() !== to) throw changed();
            } catch (error) {
                if (!offered) throw error;
                receipts.delete(file);
                throw uncertain(error);
            }
        };

        const save = (action: {connection: object} | {ticket: object} | {favorite: boolean} | {value: string; before?: string; modal?: boolean}, runtime?: () => boolean) =>
            exclusive(file, async () => {
                check(runtime);
                const [before, {parseDocument}] = await readForEdit();
                check(runtime);
                const {fm, body} = inspect(before, parseDocument);
                let after: string, label: string;
                let review: ReturnType<typeof import('./native-title-metadata').takeTitleReview>
                    | ReturnType<typeof import('./connection-curation').takeConnectionPatch> | undefined;
                if ('ticket' in action || 'connection' in action) {
                    review = 'ticket' in action
                        ? (await import('./native-title-metadata')).takeTitleReview(action.ticket, file, kind)
                        : (await import('./connection-curation')).takeConnectionPatch(action.connection, file);
                    if (review.before !== before) throw changed();
                    ({after, label} = review);
                } else if ('favorite' in action) {
                    const on = action.favorite, {spelling, value} = resolveProperty(fm, 'Favorite');
                    if (typeof on !== 'boolean' || (value != null && typeof value !== 'boolean')) throw ambiguous();
                    if ((value === true) === on) return;
                    after = preserveMediaFrontmatter(before, {...fm, [spelling ?? 'Favorite']: on}, body);
                    label = on ? 'Added to favourites' : 'Removed from favourites';
                } else {
                    if (action.before !== undefined && action.before !== before && (action.modal || action.before !== withoutBom(before))) throw changed();
                    const value = action.value;
                    if (typeof value !== 'string' || value.includes('\0') || /\p{Cs}|\r(?!\n)/u.test(value)) throw ambiguous();
                    quickValue(before);
                    after = writeQuickNote(before, value);
                    if (words(quickValue(after)) !== words(value)) throw new Error('Library: check the Quick note formatting before saving.');
                    label = file.basename + ' · quick note saved';
                }
                if (after === before) return;
                inspect(after, parseDocument);
                check(runtime);
                if (review) await review.verify();
                await publish(before, after, () => {check(runtime); review?.check();});
                try {
                    // Obsidian can briefly evict this note's cache between the
                    // acknowledged process and its metadata refresh. Wait only
                    // for missing metadata, never for a contradictory role.
                    if (!app.metadataCache.getFileCache(file)?.frontmatter) {
                        for (const delay of [16, 32, 64, 128, 256]) {
                            original();
                            if (!live() || runtime?.() === false) throw new ProductionEditCancelledError();
                            await new Promise<void>(resolve => window.setTimeout(resolve, delay));
                            if (app.metadataCache.getFileCache(file)?.frontmatter) break;
                        }
                        if (await bytes() !== after) throw changed();
                    }
                    check(runtime);
                    if (review) {
                        await review.verify();
                        check(runtime);
                    }
                }
                catch (stale) {
                    try {await publish(after, before, original);}
                    catch (error) {throw uncertain(error);}
                    throw stale;
                }

                const receipt = {};
                receipts.set(file, receipt);
                const undo = () => exclusive(file, async () => {
                    const verify = () => {
                        original();
                        if (!live() || receipts.get(file) !== receipt || cached() !== kind) throw changed();
                    };
                    verify();
                    if (await bytes() !== after) throw changed();
                    verify();
                    await publish(after, before, verify);
                    receipts.delete(file);
                });
                undoToast(label, undo, 'Undo', {active: live});
                return undo;
            });
        return {
            kind, active,
            async readNote() {
                check();
                const [before, {parseDocument}] = await readForEdit();
                check();
                inspect(before, parseDocument);
                quickValue(before);
                return before;
            },
            saveConnection: connection => save({connection}),
            saveReviewedTitle: kind === 'tv-show' ? undefined : ticket => save({ticket}),
            favorite: on => save({favorite: on}),
            quickNote: (value, before, runtime) => save({value, before}, runtime),
            async openQuickNote(invoking) {
                const owner = captureQuickNoteOwner(invoking);
                if (owner && !owner.canOpen()) return;
                check();
                const [before, {parseDocument}] = await readForEdit();
                if (owner && !owner.canOpen()) return;
                check();
                const {fm} = inspect(before, parseDocument);
                const name = resolveProperty(fm, 'Title').value;
                const title = typeof name === 'string' && name.trim() ? name.trim() : file.basename;
                const initialValue = quickValue(before);
                const modal = new QuickNoteModal(app, title, initialValue, (value, visible) =>
                    save({value, before, modal: true}, visible), owner);
                check();
                modal.open();
            },
        };
    } catch {return null;}
}

/** Expose the two personal edits to the editor. Do not borrow a generic
 * change callback, a preview writer or a bridge for a different collection. */
export function personalNoteActions(file: TFile, personal: FolderPersonal): HeaderActions {
    const refuse = (): never => {throw changed();};
    const check = (target: TFile) => {
        if (target !== file || !personal.active()) refuse();
    };
    return {
        folderPersonal: personal,
        supports: (name, kind) => kind === personal.kind && (name === 'favorite' || name === 'note:note') && personal.active(),
        favorite: async (target, on) => {check(target); return personal.favorite(on);},
        noteControls: async (target, mode, invoking) => {
            check(target);
            if (mode !== 'note') refuse();
            return personal.openQuickNote(invoking);
        },
        quickNote: async (target, value, before, runtime) => {check(target); return personal.quickNote(value, before, runtime);},
        setStatus: refuse, rate: refuse, log: refuse, tv: refuse, change: refuse, addToPlaylist: refuse, deleteNote: refuse, game: refuse
    };
}
