import {creationPosterPeers, creationPostersEnabled, stageCreationPoster, type CreationPosterReceipt} from './creation-poster';
import {editorsAgree} from './editor-write-guard';
import {reconcileMarkdownGrade} from './markdown-grade';
import {titleGrade} from './title-grade';
import {requireTitlePath} from './hub-ownership';
import {prepareNewTvNote} from './document-layout';
import {moveToTrash} from './trash';
import {TFile, TFolder, type App, type TAbstractFile} from 'obsidian';
import {captureTvImportScope, consistentTvNumbers, scopedTvLink, tvImportSeriesIdentity, type TvImportScope} from './tv-import-scope';
import {tvIdentity} from './tv-schema';
import {resolveProperty} from './props';
import {pathKey, type MediaFolderRevision} from './media-folders';
import {seriesFileBase} from './tv-render';
import {splitMediaFrontmatter} from './media-frontmatter';
import {reserveCreationPaths} from './creation-lease';
import type {TemplaterCompat, TemplaterContext} from './templater-compat';
import type {ListWriteResult} from './list-add-writer';

export type TvImportResult = ListWriteResult & {failures?: {message: string}[]; hasPartialWrites?: boolean};
type Job = {label: string; title: string; destination: string; ownedWrites: true; quiet: boolean; cancel(): void; success(): string; run(): Promise<TvImportResult>; done(result: Pick<TvImportResult, 'files' | 'failures'>): void;};
export type TvListShow = Record<string, unknown> & {id: number; name: string};

interface NoteChange {file: TFile; path: string; before?: string; after: string; createdParent?: TFolder; flat?: {parent: TFolder; mtime: number; size: number};}
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const retained = (path: string) => new Error(`Library: newer edits or an unverified write prevent Undo · ${path}`);

/** A title can block creation, never identify a note to edit. Provider filenames add a year. */
export function conflictsWithTvTitle(note: {file: TFile; fm: Record<string, unknown>}, basename: string): boolean {
    const key = pathKey(seriesFileBase(basename));
    return [note.file.basename, note.fm.Title, note.fm.title].some(value =>
        (typeof value === 'string' || typeof value === 'number') && pathKey(seriesFileBase(String(value))) === key);
}

export function nextTvQueuePosition(notes: readonly {fm: Record<string, unknown>}[]): number {
    let max = 0;
    for (const {fm} of notes) {
        const position = Number(fm['Queue Position']);
        if (typeof fm.Status === 'string' && fm.Status.trim() === 'Queue' && Number.isFinite(position)) {
            max = Math.max(max, position);
        }
    }
    return max + 1;
}

type FlatSeries = {file: TFile; path: string; before: string; fm: Record<string, unknown>};
type SeasonPlans = ReadonlyMap<number, ReturnType<TvImportScope['seasonPaths']>>;

/** The importer emits Show + Season and no season provider ID. An optional ID must agree with the series. */
function agreesWithProvider(fm: Record<string, unknown>, id: number) {
    return [fm.tmdb_id, fm.TMDBId].every(value => value == null || value === ''
        || value === id || (typeof value === 'string' && /^\d+$/u.test(value.trim()) && Number(value) === id));
}

/** Only the selected root's flat, ID-matched series gets this extra boundary. Never search for seasons by title. */
function pinFlatSeasons(app: App, scope: TvImportScope, series: FlatSeries, id: number, sibling: string, plans: SeasonPlans,
    created: ReadonlyMap<string, TFile | TFolder>, read: (file: TFile, path: string) => Promise<string>) {
    const {vault} = app;
    const conflict = (path: string) => new Error(`Library: verify the TV series and season link before importing · ${path}`);
    if (!Number.isSafeInteger(id) || id <= 0 || tvImportSeriesIdentity(series.fm, series.path)?.tmdbId !== String(id)
        || !agreesWithProvider(series.fm, id) || series.path !== sibling + '.md' || series.path !== scope.root + '/' + series.file.name
        || !scope.contains(sibling) || scopedTvLink(`[[${sibling}]]`) !== sibling) throw conflict(series.path);

    const pinned = new Map<string, TAbstractFile | null>([[series.path, series.file]]);
    const occupied = new Map<string, {file: TFile; number: number; mtime: number; ctime: number; size: number; before?: string}>();
    function pin(path: string, number?: number) {
        scope.requirePath(path);
        const entry = vault.getAbstractFileByPath(path);
        if (entry && (number === undefined ? !(entry instanceof TFolder) : !(entry instanceof TFile))) throw conflict(path);
        if (entry instanceof TFile && number !== undefined) occupied.set(path, {file: entry, number, ...entry.stat});
        pinned.set(path, entry);
        return entry;
    }
    if (plans.size) pin(sibling);
    for (const [number, paths] of plans) {
        if (!Number.isSafeInteger(number) || number <= 0 || paths.folderPath.slice(0, paths.folderPath.lastIndexOf('/')) !== sibling) {
            throw conflict(paths.notePath);
        }
        pin(paths.folderPath);
        const canonical = pin(paths.notePath, number);
        if (pin(paths.legacyNotePath, number) && canonical) throw conflict(paths.legacyNotePath);
    }
    const expected = (path: string) => pinned.get(path) ?? created.get(path) ?? null;
    function live(path: string): boolean {
        if (path === scope.root) return vault.getFolderByPath(path) === scope.folder && scope.folder.path === path;
        const entry = expected(path);
        if (vault.getAbstractFileByPath(path) !== entry) return false;
        if (!entry) return true;
        if ((entry instanceof TFile ? vault.getFileByPath(path) : vault.getFolderByPath(path)) !== entry) return false;
        const witness = occupied.get(path);
        if (witness && (witness.file.stat.mtime !== witness.mtime || witness.file.stat.ctime !== witness.ctime
            || witness.file.stat.size !== witness.size)) return false;
        const parent = path.slice(0, path.lastIndexOf('/'));
        return entry.path === path && entry.parent === (parent === scope.root ? scope.folder : expected(parent))
            && entry.parent instanceof TFolder && live(parent);
    }
    function check() {
        for (const path of pinned.keys()) if (!live(path)) throw conflict(path);
    }
    function linked(value: unknown, from: string) {
        const target = scopedTvLink(value);
        return target === sibling || (target === series.file.basename
            && app.metadataCache.getFirstLinkpathDest(target, from) === series.file);
    }
    async function verify() {
        check();
        for (const path of pinned.keys()) {
            if (expected(path)) continue;
            scope.checkCurrent();
            if (await vault.adapter.exists(path)) throw conflict(path);
        }
        for (const [path, witness] of occupied) {
            scope.checkCurrent();
            if (!live(path) || !live(series.path)) throw conflict(path);
            const text = await read(witness.file, path);
            if (witness.before !== undefined && text !== witness.before) throw conflict(path);
            const {fm} = splitMediaFrontmatter(text);
            const declared = resolveProperty(fm, 'Type').value;
            const type = typeof declared === 'string' ? declared.trim().toLowerCase() : declared;
            if (fm.jack_preview_of || (type && type !== 'tv' && type !== 'tv-season') || tvIdentity(fm, path).kind !== 'tv-season'
                || fm.Season === undefined || !consistentTvNumbers(fm, path, witness.number)
                || !linked(fm.Show, path) || (fm.Series !== undefined && fm.Series !== true && !linked(fm.Series, path))
                || !agreesWithProvider(fm, id)) throw conflict(path);
            witness.before = text;
        }
        scope.checkCurrent();
        check();
    }
    return {series, check, verify, matches: (path: string) => !pinned.has(path) || live(path)};
}

/** The import's journal contains only its own Vault.create acknowledgements and Vault.process images. */
export function createTvImportWriter(app: App, isActive: () => boolean, scope: TvImportScope) {
    if (!scope) throw new Error('Library: the selected TV folder is unavailable');
    const checkActive = () => { if (!isActive()) throw new Error('Library: Add Media closed'); };
    const changes = new Map<string, NoteChange>();
    const created = new Map<string, TFile | TFolder>();
    const posters = new Map<string, CreationPosterReceipt>();
    const peers = creationPosterPeers(app, async file => {
        const owned = changes.get(file.path);
        if (!owned || owned.file !== file || uncertain.has(file.path)) return;
        return await read(file,file.path) === owned.after ? owned.after : undefined;
    });
    const flatSeasons: ReturnType<typeof pinFlatSeasons>[] = [];
    const uncertain = new Set<string>();
    const canReverse = ({path}: NoteChange) => !uncertain.has(path);
    const {vault} = app;
    const checkCurrent = () => {
        checkActive();
        scope.checkCurrent();
        for (const seasons of flatSeasons) seasons.check();
    };
    const checkOriginal = () => {
        checkActive();
        scope.checkOriginal();
    };
    const validPath = (path: string) => {
        requireTitlePath(path);
        scope.requirePath(path);
    };
    const sameFile = (file: TFile, path: string) => {
        const entry = changes.get(path), flat = entry?.flat, parent = entry?.createdParent;
        if (posters.size && entry && entry.before === undefined && (!parent || file.parent !== parent
            || parent.path !== path.slice(0,path.lastIndexOf('/')) || vault.getFolderByPath(parent.path) !== parent
            || !parent.children.includes(file))) return false;
        return file instanceof TFile && file.path === path && vault.getFileByPath(path) === file
            && flatSeasons.every(seasons => seasons.matches(path))
            && (!flat || (file.parent === flat.parent && flat.parent.children.includes(file)
                && file.stat.mtime === flat.mtime && file.stat.size === flat.size));
    };
    async function read(file: TFile, path: string): Promise<string> {
        checkOriginal();
        if (!sameFile(file, path)) throw retained(path);
        const text = changes.get(path)?.flat ? decoder.decode(await vault.readBinary(file)) : await vault.adapter.read(path);
        checkOriginal();
        if (!sameFile(file, path)) throw retained(path);
        return text;
    }

    async function ensureFolder(path: string): Promise<void> {
        validPath(path);
        checkCurrent();
        const folder = vault.getAbstractFileByPath(path);
        if (folder instanceof TFolder) return;
        if (folder || await vault.adapter.exists(path)) throw new Error(`Library: TV folder is unavailable · ${path}`);
        // Keep these directories on reversal. The vault has no guarded empty-directory removal.
        checkCurrent();
        const added = await vault.createFolder(path);
        if (flatSeasons.length) created.set(path, added);
    }

    async function create(path: string, after: string, flat?: {parent: TFolder; verify(): void}, offer?: {id: string; url: string}): Promise<TFile> {
        validPath(path);
        after = prepareNewTvNote(app, path, after);
        if (!path.endsWith('.md')) throw new Error('Library: invalid TV note path');
        if (flat && (flat.parent !== scope.folder || path.slice(0, path.lastIndexOf('/')) !== scope.root)) {
            throw new Error('Library: invalid TV series folder');
        }
        const release = await reserveCreationPaths(app, [path]);
        try {
            checkCurrent();
            if (vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) throw new Error(`Library: a note already exists · ${path}`);
            const urlDraft = after;
            if (offer && creationPostersEnabled(app) && !flat && /^[1-9]\d*$/u.test(offer.id)) {
                const parts = path.slice(scope.root.length+1).split('/');
                if (parts.length !== 2 || parts[0] + '.md' !== parts[1] || tvImportSeriesIdentity(splitMediaFrontmatter(after).fm,path)?.tmdbId !== offer.id) {
                    throw new Error('Library: poster does not belong to a newly selected TV series');
                }
                try {
                    const poster = await stageCreationPoster(app,'tv-show',path,after,offer.url,{forward: checkCurrent, original: checkOriginal, peers});
                    if (poster) {posters.set(path,poster); after = poster.content;}
                } catch (error) {
                    if (error instanceof Error && 'uncertainPaths' in error && Array.isArray(error.uncertainPaths)) {
                        for (const target of error.uncertainPaths) if (typeof target === 'string') uncertain.add(target);
                    }
                    throw error;
                }
                checkCurrent();
                if (vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) throw retained(path);
            }
            const staged = posters.get(path);
            const checkStaged = staged && await staged.verify();
            if (staged && !staged.enabled()) {
                // The user disabled storage while the binary write was pending. Restore the URL-only plan.
                await staged.discard(); posters.delete(path); after = urlDraft;
            } else {checkStaged?.();}
            let file: TFile;
            checkCurrent();
            flat?.verify();
            const createdParent = vault.getFolderByPath(path.slice(0,path.lastIndexOf('/'))) ?? undefined;
            try {file = await vault.create(path, after);}
            catch (error) {
                // A rejected create has no returned identity. Even matching bytes cannot establish ownership.
                uncertain.add(path);
                if (!vault.getAbstractFileByPath(path) && !await vault.adapter.exists(path)) uncertain.delete(path);
                throw error;
            }
            if (flatSeasons.length) created.set(path, file);
            changes.set(path, {file, path, after, createdParent, flat: flat && {parent: flat.parent, mtime: file.stat.mtime, size: file.stat.size}});
            try {
                if (await read(file, path) !== after || !sameFile(file, path)) throw retained(path);
                await posters.get(path)?.verify(file);
            } catch (error) {
                if (posters.size) uncertain.add(path);
                throw error;
            }
            return file;
        } finally {await release();}
    }

    async function edit(file: TFile, transform: (before: string) => Promise<string>, confirmedGrade?: string): Promise<void> {
        const path = file.path;
        validPath(path);
        checkCurrent();
        const previous = changes.get(path);
        const before = await read(file, path);
        if (previous && (previous.file !== file || before !== previous.after)) throw retained(path);
        let after = await transform(before);
        // Only a confirmed Completed import may project the grade onto an existing ID-matched show.
        if (confirmedGrade) {
            const previousId = tvImportSeriesIdentity(splitMediaFrontmatter(before).fm, path)?.tmdbId;
            const {fm} = splitMediaFrontmatter(after);
            if (!previousId || tvImportSeriesIdentity(fm, path)?.tmdbId !== previousId || titleGrade(fm) !== confirmedGrade) {
                throw Error('Library: the show or its confirmed grade changed during import');
            }
            after = reconcileMarkdownGrade(app, before, after, true);
        }
        // Draft shaping can await other work. Read every occupied season before the first publication,
        // even when this series already has the requested metadata and only a season would be created.
        for (const seasons of flatSeasons) if (seasons.series.file === file) {
            await seasons.verify();
            if (before === after && await read(file, path) !== before) throw retained(path);
        }
        if (before === after) return;
        if (before.includes('\uFFFD') || after.includes('\uFFFD')) {
            throw new Error('Library: cannot safely edit this note’s text encoding');
        }
        const change = {file, path, before: previous ? previous.before : before, createdParent: previous?.createdParent, after};
        let offered = false;
        try {
            await vault.process(file, current => {
                checkCurrent();
                if (!sameFile(file, path) || current !== before) throw retained(path);
                offered = true;
                return after;
            });
        } catch (error) {
            if (offered) {
                // Matching bytes could belong to another writer. Keep any prior acknowledgement
                // in the journal and block reversal at this path until its preimage is verified.
                uncertain.add(path);
                try {
                    if (await read(file, path) === before) uncertain.delete(path);
                } catch {
                    // expected: an unreadable witness leaves this path uncertain.
                }
            }
            throw error;
        }
        changes.set(path, change);
    }

    async function reverse(change: NoteChange, recheck?: () => void): Promise<void> {
        const {path, file, before, after} = change;
        if (await read(file, path) !== after || !sameFile(file, path) || (posters.size && !editorsAgree(app,file,after))) throw retained(path);
        if (before === undefined) {
            // Only trash a file returned by this invocation's create, still at its original path and bytes.
            checkOriginal();
            recheck?.();
            try {await moveToTrash(app, file);}
            catch (error) {
                if (vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) throw error;
                changes.delete(path);
                return;
            }
            if (vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) throw retained(path);
        } else {
            let offered = false;
            try {
                await vault.process(file, current => {
                    checkOriginal();
                    recheck?.();
                    if (!sameFile(file, path) || current !== after || (posters.size && !editorsAgree(app,file,after))) throw retained(path);
                    offered = true;
                    return before;
                });
            } catch (error) {
                if (!offered || await read(file, path) !== before) throw error;
            }
        }
        changes.delete(path);
    }

    let reversal: Promise<void> | undefined;
    const restore = (rollback: boolean): Promise<void> => reversal ??= (async () => {
        const retainedPaths = () => [...new Set([...uncertain, ...changes.keys(), ...[...posters.values()].map(p => p.path)])];
        const incomplete = (paths: string[]) => Object.assign(
            new Error('Library: TV notes or posters retained; check ' + [...new Set(paths)].join(', ')),
            {hasPartialWrites: true, uncertainPaths: [...new Set(paths)]});
        // A title/season may already exist after an unacknowledged write. Removing other known
        // members can break its references. Keep all evidence until the user can inspect it.
        if (uncertain.size && (posters.size || creationPostersEnabled(app))) throw incomplete(retainedPaths());
        const notes = [...changes.values()].filter(canReverse).reverse();
        const stamps = posters.size ? notes.map(change => ({change, stat: {...change.file.stat}})) : [];
        const recheckNotes = () => {
            for (const {change, stat} of stamps) {
                const {file, path, after} = change;
                if (changes.get(path) !== change) continue; // an acknowledged reversal in this invocation
                if (!sameFile(file,path) || file.stat.mtime !== stat.mtime || file.stat.ctime !== stat.ctime
                    || file.stat.size !== stat.size || !editorsAgree(app,file,after)) throw retained(path);
            }
        };
        if ((!rollback || posters.size) && notes.length) {
            for (const {file, path, after} of notes) if (await read(file, path) !== after || (posters.size && !editorsAgree(app,file,after))) throw retained(path);
            const verifiedImages: Array<() => void> = [];
            for (const [path, poster] of posters) {
                try {verifiedImages.push(await poster.verify(changes.get(path)?.file,true));}
                catch (error) {
                    if (!changes.has(path)) throw incomplete(retainedPaths());
                    throw error;
                }
            }
            for (const verify of verifiedImages) verify();
        }
        const failed = [...uncertain];
        for (const change of notes) {
            try {
                const poster = posters.get(change.path);
                const verifiedImage = await poster?.verify(change.file,true);
                await reverse(change, () => {recheckNotes(); verifiedImage?.();});
            }
            catch {
                // expected: an unverified reversal must report the affected path and retain its receipt.
                failed.push(change.path);
            }
        }
        // A later retry must still own every JPEG until *all* note reversals finish.
        if (failed.length && posters.size) throw incomplete(retainedPaths());
        for (const [notePath, poster] of posters) {
            try {
                if (uncertain.has(notePath) || changes.has(notePath)) throw retained(notePath);
                await poster.discard();
                posters.delete(notePath);
            } catch {failed.push(poster.path);}
        }
        if (failed.length) throw incomplete(failed);
    })().finally(() => {reversal = undefined;});

    async function verifyCommit() {
        checkCurrent();
        for (const seasons of flatSeasons) {
            await seasons.verify();
            // A metadata no-op has no journal entry. It must still own the same series ID and bytes.
            const {file, path, before} = seasons.series;
            if (!changes.has(path) && await read(file, path) !== before) throw new Error(`Library: TV series changed during import · ${path}`);
        }
        const verifiedImages: Array<() => void> = [];
        for (const {file, path, after} of changes.values()) {
            if (await read(file, path) !== after || (posters.size && !editorsAgree(app,file,after))) throw retained(path);
            const poster = posters.get(path);
            if (poster) verifiedImages.push(await poster.verify(file));
        }
        const recheck = () => {
            checkCurrent();
            for (const verify of verifiedImages) verify();
        };
        recheck();
        return recheck;
    }

    function planFlatSeasons(series: FlatSeries, id: number, sibling: string, plans: SeasonPlans) {
        checkCurrent();
        flatSeasons.push(pinFlatSeasons(app, scope, series, id, sibling, plans, created, read));
    }

    function checkCreated(file: TFile, path: string) {
        checkCurrent();
        if (changes.get(path)?.file !== file || !sameFile(file, path)) throw retained(path);
    }

    return {
        ensureFolder, create, edit, checkCurrent, checkCreated, verifyCommit, planFlatSeasons, read, undo: () => restore(false), rollback: () => restore(true),
        hasPartialWrites: () => posters.size > 0 || uncertain.size > 0 || [...changes.values()].some(canReverse),
    };
}

/**
 * The queued importer gets its own journal and the same authority for matching and destination paths.
 * The caller captures this port before enqueueing the confirmed import.
 */
export function createTvScopedImportPort(app: App, readSelection: () => MediaFolderRevision, isActive = () => true) {
    return bindTvScopedImportPort(app, captureTvImportScope(app.vault, readSelection), isActive);
}

export function bindTvScopedImportPort(app: App, scope: TvImportScope, isActive: () => boolean) {
    const {vault} = app;
    return (context: App) => {
        if (context !== app) throw new Error('Library: TV import context changed');
        const journal = createTvImportWriter(app, isActive, scope);
        const additions = new Map<string, string>();
        const writer = {...journal, verifyCommit, createSeries: (path: string, content: string, id: number, poster: unknown) => {
            if (additions.get(String(id)) !== path) throw retained(path);
            return journal.create(path,content,undefined,typeof poster === 'string' ? {id: String(id), url: poster} : undefined);
        }};

        function noteAt(path: string): TFile | null {
            scope.requirePath(path);
            writer.checkCurrent();
            const occupied = vault.getAbstractFileByPath(path);
            if (occupied && !(occupied instanceof TFile)) throw new Error(`Library: TV import path is occupied · ${path}`);
            return occupied;
        }

        async function seriesNotes() {
            writer.checkCurrent();
            const candidates = [];
            for (const file of vault.getMarkdownFiles()) {
                const {path} = file;
                if (!scope.contains(path)) continue;
                writer.checkCurrent();
                const before = await writer.read(file, path);
                if (!/^\uFEFF?---(?:\r?\n|$)/u.test(before)) continue;
                const {fm} = splitMediaFrontmatter(before);
                const identity = tvImportSeriesIdentity(fm, path);
                if (identity) candidates.push({file, path, before, tmdbId: identity.tmdbId, fm});
            }
            writer.checkCurrent();
            return candidates;
        }

        async function findSeries(id: number, canonical?: string, flat?: string) {
            if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Library: invalid TV provider ID');
            if (canonical !== undefined && flat !== undefined) {
                scope.requirePath(canonical);
                scope.requirePath(flat);
            }
            const candidates = await seriesNotes();
            const matches = candidates.filter(note => note.tmdbId === String(id));
            if (matches.length > 1) throw new Error('Library: more than one series uses this TV provider ID');
            if (matches[0] || canonical === undefined || flat === undefined) return matches[0];
            const basename = flat.slice(flat.lastIndexOf('/') + 1, -3);
            const unlinked = candidates.find(note => note.tmdbId === null && conflictsWithTvTitle(note, basename));
            if (unlinked) throw new Error(`Library: check the TMDB ID on this local series before adding it · ${unlinked.path}`);
            const existing = noteAt(canonical) ?? noteAt(flat);
            if (existing) throw new Error(`Library: TV import path is occupied · ${existing.path}`);
            additions.set(String(id), canonical);
            return undefined;
        }

        async function verifyCommit(): Promise<void> {
            if (!additions.size) {const recheck = await journal.verifyCommit(); recheck(); return;}
            // A same-ID series can appear elsewhere while Vault.create is pending.
            // Read the scoped roster once per batch, then recheck the owned images.
            journal.checkCurrent();
            const members = () => vault.getMarkdownFiles().filter(file => scope.contains(file.path));
            const pinned = new Map(members().map(file => [file, {path: file.path, ...file.stat}]));
            const notes = await seriesNotes();
            const recheck = await journal.verifyCommit();
            journal.checkCurrent();
            const latest = members();
            if (latest.length !== pinned.size || latest.some(file => {
                const prior = pinned.get(file);
                return !prior || file.path !== prior.path || vault.getFileByPath(prior.path) !== file
                    || file.stat.mtime !== prior.mtime || file.stat.ctime !== prior.ctime || file.stat.size !== prior.size;
            })) throw new Error('Library: TV folder contents changed during import');
            for (const [id, path] of additions) {
                const matches = notes.filter(note => note.tmdbId === id);
                if (matches.length > 1) throw new Error('Library: more than one series uses this TV provider ID');
                const match = matches[0];
                if (!match || match.path !== path) throw new Error(`Library: TV series selection changed · ${path}`);
                journal.checkCreated(match.file, path);
            }
            recheck();
        }

        async function nextQueuePosition() {return nextTvQueuePosition(await seriesNotes());}

        return {writer, root: scope.root, seasonPaths: scope.seasonPaths, noteAt, findSeries, nextQueuePosition, seriesNotes};
    };
}

export type TvScopedImportPort = ReturnType<typeof createTvScopedImportPort>;

export interface TvStatusImporter {
    importShowsToStatus(tp: TemplaterContext, status: string, shows: TvListShow[], options: {
        suppressOpen: true; scopedImport: TvScopedImportPort;
    }): Promise<TvImportResult>;
}

export interface ScopedTvListWrite {
    checkBeforeQueue(): void;
    importShows(tp: TemplaterContext, status: string, shows: readonly TvListShow[]): Promise<TvImportResult>;
}

/** Both TV entry points use the packaged importer's receipt and the same JackMediaServices queue. */
export async function writeTvList(app: App, compat: TemplaterCompat, shows: readonly TvListShow[], status: string, label: string, scoped: ScopedTvListWrite): Promise<ListWriteResult> {
    if (!scoped) throw new Error('Library: the selected TV folder is unavailable');
    scoped.checkBeforeQueue();
    const tp = await compat.create('mediaAddLens');
    if (tp.app !== app) throw new Error('Library: TV import context changed');
    const user = tp.user as unknown as {JackMediaServices(api: unknown): {queue: {enqueue(job: Job): void}}};
    const services = user.JackMediaServices(tp.obsidian);
    scoped.checkBeforeQueue();
    return new Promise((resolve, reject) => {
        let receipt: TvImportResult | undefined;
        services.queue.enqueue({
            label, title: `${shows.length} ${shows.length === 1 ? 'show' : 'shows'}`, destination: status, ownedWrites: true, quiet: true, success: () => label,
            cancel: () => reject(new Error('Library: Add Media closed')),
            run: async () => {
                const result = await scoped.importShows(tp, status, shows);
                if (typeof result.undo !== 'function') throw new Error('Library: TV import did not supply Undo');
                receipt = result;
                return result;
            },
            done: result => {
                if (!result.failures?.length && receipt) {resolve(receipt); return;}
                const error = new Error(result.failures?.[0]?.message ?? 'Library: TV import failed');
                // The queue omits partial status from done(). The importer reserves hasPartialWrites for
                // undoable changes. Unacknowledged notes can remain even when none are safe to reverse.
                const partial = receipt?.hasPartialWrites || receipt?.failures?.some(failure =>
                    failure.message.includes('Library: TV notes retained or restoration unverified · '));
                reject(partial ? Object.assign(error, {hasPartialWrites: true}) : error);
            },
        });
    });
}
