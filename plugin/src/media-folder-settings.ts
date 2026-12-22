import type {DataAdapter, Vault} from 'obsidian';
import {resolveMediaFolders, storedMediaFolders, type MediaFolderRevision, type MediaFolderSelection} from './media-folders';
import {editSettingsDocument, normalizeSettings, settingsDocumentText} from './settings-model';
import type {LibrarySettings} from './settings';
import {SettingsEdit} from './settings-edit';

export type MediaFolderSaveResult =
    | {kind: 'saved'}
    | {kind: 'conflict'; current: MediaFolderSelection | undefined}
    | {kind: 'failed'};

interface SettingsStorage {
    vault(): Pick<Vault, 'configDir' | 'getFolderByPath'> &
        {adapter: Pick<DataAdapter, 'exists' | 'process' | 'read'>};
    path(): string;
    active(): boolean;
    ready(): Promise<void>;
    settings(): LibrarySettings;
    initialize(data: Partial<LibrarySettings>): Promise<void>;
    publish(selection: MediaFolderSelection | undefined): void;
}

function document(text: string): Record<string, unknown> {
    let data: unknown;
    try { data = JSON.parse(text); }
    catch { throw new Error('Invalid Library settings'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid Library settings');
    return data as Record<string, unknown>;
}

// Folder choices and sorted marks each have their own guarded persistence path.
function ordinary<T extends {mediaFolders?: unknown; sorted?: unknown}>(data: T) {
    const {mediaFolders, sorted, ...preferences} = data;
    return preferences;
}

function initialSettings(settings: LibrarySettings): Partial<LibrarySettings> {
    const initial = editSettingsDocument({}, normalizeSettings({}), normalizeSettings(settings));
    return JSON.parse(settingsDocumentText(initial)) as Partial<LibrarySettings>;
}

function changed(): never {
    throw new Error('Library settings changed. Reload settings and try again.');
}

function selectionOf(data: Record<string, unknown>): MediaFolderSelection | undefined {
    return Object.hasOwn(data, 'mediaFolders') ? storedMediaFolders(data.mediaFolders) : undefined;
}

function sameSelection(a: MediaFolderSelection | undefined, b: MediaFolderSelection | undefined): boolean {
    return a === undefined || b === undefined
        ? a === b
        : a.version === b.version && Object.keys(a.paths).length === Object.keys(b.paths).length
            && Object.entries(a.paths).every(([medium, path]) => Object.hasOwn(b.paths, medium)
                && b.paths[medium as keyof MediaFolderSelection['paths']] === path);
}

class FolderConflict extends Error {
    constructor(readonly current: MediaFolderSelection | undefined) {
        super('Library media folders changed');
    }
}

/** Coordinates local settings initialization and edits. Existing files are changed through the adapter. */
export class MediaFolderSettings {
    private pending = Promise.resolve();
    private readonly panelEdits = new Set<SettingsEdit>();
    private revision = 0;
    private generation = 0;
    private selectionWrite?: Promise<void>;
    private awaitingReadback = false;
    private pendingRefresh?: number;
    private revisionListeners = new Set<() => void>();
    // Only the allowlisted ordinary preferences are retained in memory. Local queued
    // saves advance the same guard. A full external load establishes a new one.
    private observed: {preferences?: string | null; model?: LibrarySettings; unreadable?: boolean; incomplete?: boolean} = {};

    constructor(private readonly storage: SettingsStorage) {}

    private enqueue<T>(run: (settled: Promise<void>) => Promise<T>): Promise<T> {
        const work: Promise<T> = this.pending.then(() => run(settled));
        const settled: Promise<void> = work.then(() => {}, () => {});
        this.pending = settled;
        return work;
    }

    readRevision(): MediaFolderRevision {
        if (!this.storage.active() || this.selectionWrite || this.awaitingReadback || this.pendingRefresh !== undefined) {
            throw new Error('Library: media folder settings are not confirmed');
        }
        return {selection: this.storage.settings().mediaFolders, revision: this.revision};
    }

    /** Includes transitions into and out of an unconfirmed revision. */
    watchRevision(listener: () => void): () => void {
        this.revisionListeners.add(listener);
        return () => {this.revisionListeners.delete(listener);};
    }

    private revisionChanged(): void {
        this.revisionListeners.forEach(listener => listener());
    }

    beginSnapshot(): number {
        this.awaitingReadback = true;
        const snapshot = ++this.generation;
        this.pendingRefresh = snapshot;
        this.revisionChanged();
        return snapshot;
    }

    async applySnapshot(snapshot: number, saved: unknown): Promise<void> {
        const current = () => this.storage.active() && this.pendingRefresh === snapshot
            && snapshot === this.generation && !this.selectionWrite;
        // A newer snapshot may arrive before the write that it superseded has settled.
        if (this.selectionWrite && this.pendingRefresh === snapshot && snapshot === this.generation) {
            await this.selectionWrite;
        }
        if (!current()) return;
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
            this.observed = {preferences: JSON.stringify(ordinary(normalizeSettings(saved)))};
            this.adopt(selectionOf(saved as Record<string, unknown>));
        } else {
            // loadData can return null for an unreadable store. Require independent evidence of absence.
            const absent = saved === null && !await this.storage.vault().adapter.exists(this.storage.path());
            if (!current()) return;
            this.observed = absent ? {preferences: null} : {unreadable: true};
            // Only an existing settings document without a folder field inherits old roots.
            // Keep the disk preimage absent for the first guarded setup save.
            if (absent) this.adopt({version: 1, paths: {}});
        }
    }

    finishSnapshot(snapshot: number): void {
        if (this.pendingRefresh !== snapshot) return;
        // The full reload publishes its normalized model after applying the folder
        // snapshot. A superseded reload can still replace that model later.
        if (snapshot === this.generation) {
            // A failed full reload can leave a control displaying its fallback.
            // A subsequent whole-model save must not publish that stale value.
            // Targeted edits can still use a previously verified baseline and
            // a fresh disk image. Never weaken the unreadable-store guard.
            if (this.awaitingReadback) this.observed.incomplete = true;
            else this.observed.model = this.storage.settings();
        }
        this.pendingRefresh = undefined;
        this.revisionChanged();
    }

    private adopt(selection: MediaFolderSelection | undefined): void {
        if (!sameSelection(this.storage.settings().mediaFolders, selection)) {
            this.storage.publish(selection);
            this.revision++;
        }
        this.awaitingReadback = false;
    }

    private beginSelectionWrite(current: MediaFolderSelection | undefined, settled: Promise<void>): void {
        this.generation++;
        this.selectionWrite = settled;
        // The preimage came from the store. A write can return to the selection already held in memory.
        this.adopt(current);
        this.awaitingReadback = true;
        this.revisionChanged();
    }

    private endSelectionWrite(): void {
        // A refresh begun during readback already fenced that read. Let it keep its generation.
        if (this.pendingRefresh !== this.generation) this.generation++;
        this.selectionWrite = undefined;
        this.revisionChanged();
    }

    // Null means no document. Undefined means an older document with implicit folders.
    private async readPersisted(): Promise<MediaFolderSelection | undefined | null> {
        const {adapter} = this.storage.vault();
        const path = this.storage.path();
        return await adapter.exists(path) ? selectionOf(document(await adapter.read(path))) : null;
    }

    async read(): Promise<MediaFolderSelection | undefined> {
        await this.storage.ready();
        const generation = this.generation;
        const selection = await this.readPersisted();
        if (this.storage.active() && this.awaitingReadback && this.pendingRefresh === undefined && !this.selectionWrite && generation === this.generation) {
            this.generation++;
            this.adopt(selection === null ? {version: 1, paths: {}} : selection);
            this.revisionChanged();
        }
        return selection ?? undefined;
    }

    async saveOrdinary(): Promise<void> {
        const observed = this.observed;
        const model = this.storage.settings();
        const request = SettingsEdit.take(model);
        await this.storage.ready();
        // A request made while loading must use the restored model, never the initial defaults.
        let image = normalizeSettings(this.storage.settings());
        // A queued whole-model save may have captured an older value for a switch
        // that was still saving. Carry forward only edits that pass readback.
        const preceding = [...this.panelEdits].filter(edit => !edit.confirmed);
        if (request) this.panelEdits.add(request);
        const save = this.enqueue(async () => {
            for (const earlier of preceding) if (earlier.confirmed) earlier.apply(image);
            const {adapter} = this.storage.vault();
            const path = this.storage.path();
            const requireCurrent = () => {
                if (!this.storage.active()) throw new Error('Library settings storage is closed');
                if ((request && this.storage.settings() !== model) || this.observed.unreadable || observed.unreadable ||
                    (!request && (this.observed.incomplete || observed.incomplete)) ||
                    (this.observed.model && this.observed.model !== this.storage.settings()) ||
                    (observed.preferences !== undefined && observed.preferences !== this.observed.preferences)) changed();
            };
            requireCurrent();
            let interruption: {error: unknown} | undefined;
            if (!await adapter.exists(path) && !await adapter.exists(path)) {
                requireCurrent();
                if (observed.preferences != null || this.observed.incomplete || observed.incomplete) changed();
                if (request) {
                    // An absent file has no saved preferences. Do not initialize
                    // it with another caller's in-memory drafts.
                    image = normalizeSettings({mediaFolders: {version: 1, paths: {}}});
                    request.apply(image);
                } else {
                    const selection = this.storage.settings().mediaFolders;
                    if (selection === undefined) delete image.mediaFolders;
                    else image.mediaFolders = selection;
                }
                const initial = initialSettings(image);
                await this.storage.initialize(initial);
                if (observed.preferences === null && JSON.stringify(document(await adapter.read(path))) !== JSON.stringify(initial)) changed();
            } else {
                const beforeText = await adapter.read(path);
                const before = document(beforeText);
                requireCurrent();
                const previous = ordinary(normalizeSettings(before));
                const current = JSON.stringify(previous);
                if (observed.preferences === undefined) observed.preferences = current;
                if (observed.preferences !== current) changed();
                // Panel edits own a single preference. Do not publish another
                // caller's in-memory changes alongside it.
                if (request) {
                    image = normalizeSettings(before);
                    request.apply(image);
                }
                let published: string | undefined;
                const change = (text: string) => {
                    requireCurrent();
                    const data = document(text);
                    if (text !== beforeText) {
                        // Accept changes confined to the two independently owned fields.
                        const owners = (raw: Record<string, unknown>) => JSON.stringify([raw.mediaFolders, raw.sorted]);
                        if (owners(before) === owners(data) || JSON.stringify(ordinary(before)) !== JSON.stringify(ordinary(data))) changed();
                    }
                    published = settingsDocumentText(editSettingsDocument(data, previous, ordinary(image)));
                    return published;
                };
                let readback: string;
                try {
                    await adapter.process(path, change);
                    if (published === undefined) changed();
                    readback = await adapter.read(path);
                } catch (error) {
                    if (!request || published === undefined) throw error;
                    // A lost acknowledgement can precede an unrelated queued save.
                    // Advance its baseline only on exact readback, and still report
                    // the original interruption to the panel for guarded reload.
                    readback = await adapter.read(path);
                    requireCurrent();
                    interruption = {error};
                }
                if (readback !== published) changed();
            }
            // An edit can append an optional key in a different order from the
            // next normalized read. Compare the same representation both times.
            const preferences = JSON.stringify(ordinary(normalizeSettings(image)));
            if (this.observed.preferences !== observed.preferences && this.observed.preferences !== preferences) changed();
            // A refresh may already have published an older model in the meantime.
            // Leave its guard intact so a second edit cannot roll this write back.
            observed.preferences = preferences;
            if (request && this.storage.active() && this.storage.settings() === model) request.confirm(model);
            if (interruption) throw interruption.error;
        });
        if (!request) return save;
        try {
            await save;
        } catch (error) {
            // Let already queued writers settle before the panel reloads from disk.
            await this.pending;
            throw error;
        } finally {
            this.panelEdits.delete(request);
        }
    }

    async save(
        expected: MediaFolderSelection | undefined,
        next: MediaFolderSelection,
        ownerActive: () => boolean,
        diskPreflight?: () => Promise<boolean>,
    ): Promise<MediaFolderSaveResult> {
        const requireActive = () => {
            if (!this.storage.active() || !ownerActive()) throw new Error('Library media folder dialog is closed');
        };

        try {
            requireActive();
            const previous = expected && storedMediaFolders(expected);
            const draft = storedMediaFolders(next);
            if (draft.version !== 1 || Object.keys(draft.paths).length === 0) return {kind: 'failed'};
            const vault = this.storage.vault();
            const selected = resolveMediaFolders(vault, draft);
            if (Object.values(selected).some(folder => 'problem' in folder && folder.problem !== 'unassigned')) {
                return {kind: 'failed'};
            }
            const requireSameFolders = () => {
                const latest = Object.values(resolveMediaFolders(vault, draft));
                if (Object.values(selected).some((folder, index) =>
                    'folder' in folder && (!('folder' in latest[index]) || latest[index].folder !== folder.folder))) {
                    throw new Error('Selected Library folder is unavailable');
                }
            };

            return await this.enqueue(async (settled): Promise<MediaFolderSaveResult> => {
                await this.storage.ready();
                requireActive();
                const {adapter} = vault;
                const path = this.storage.path();
                let readingBack = false;
                let changingRevision: number | undefined;
                try {
                    const exists = await adapter.exists(path);
                    // First setup checks the standard paths here, after any queued saves.
                    // The preflight only probes the adapter, never this settings queue.
                    if (diskPreflight) {
                        if (!await diskPreflight()) return {kind: 'failed'};
                        requireActive();
                    }
                    // Check again before initialization in case Sync supplied a file during the first lookup.
                    if (exists || await adapter.exists(path)) {
                        let transformed = false;
                        await adapter.process(path, text => {
                            requireActive();
                            const data = document(text);
                            const current = selectionOf(data);
                            if (!sameSelection(current, previous)) {
                                this.beginSelectionWrite(current, settled);
                                throw new FolderConflict(current);
                            }
                            requireSameFolders();
                            transformed = true;
                            const changingWrite = !sameSelection(current, draft);
                            if (changingWrite) changingRevision = this.revision;
                            if (changingWrite || !sameSelection(current, this.storage.settings().mediaFolders)) {
                                this.beginSelectionWrite(current, settled);
                            }
                            return changingWrite ? settingsDocumentText(editSettingsDocument(
                                data, {mediaFolders: current}, {mediaFolders: draft},
                            )) : text;
                        });
                        if (!transformed) return {kind: 'failed'};
                    } else {
                        requireActive();
                        const initializingRevision = this.revision;
                        this.beginSelectionWrite(undefined, settled);
                        if (previous !== undefined) throw new FolderConflict(undefined);
                        if (this.observed.unreadable || this.observed.incomplete || this.observed.preferences != null) changed();
                        requireSameFolders();
                        // The local queue coordinates Library callers. The public API offers no exclusive create.
                        changingRevision = initializingRevision;
                        const initial = initialSettings({...this.storage.settings(), mediaFolders: draft});
                        await this.storage.initialize(initial);
                        this.observed.preferences = JSON.stringify(ordinary(normalizeSettings(initial)));
                    }

                    readingBack = true;
                    const generation = this.generation;
                    const current = selectionOf(document(await adapter.read(path)));
                    if (generation !== this.generation) return {kind: 'failed'};
                    if (this.storage.active()) {
                        // Fence reloads even when a no-op save confirms the current selection on disk.
                        this.generation++;
                        this.adopt(current);
                    }
                    requireActive();
                    if (!sameSelection(current, draft)) {
                        return sameSelection(current, previous) ? {kind: 'failed'} : {kind: 'conflict', current};
                    }
                    requireSameFolders();
                    // An unchanged generation means any pending snapshot predates this readback.
                    // Its absence probe or load can no longer hold admission closed.
                    if (this.pendingRefresh !== undefined) {
                        this.pendingRefresh = undefined;
                        if (!this.selectionWrite) this.revisionChanged();
                    }
                    return {kind: 'saved'};
                } catch (error) {
                    if (this.selectionWrite && !readingBack && this.storage.active()) {
                        // A rejected acknowledgement can follow publication. Only a fresh read can settle it.
                        try {
                            const generation = this.generation;
                            const current = await this.readPersisted();
                            if (this.storage.active() && generation === this.generation) this.adopt(current === null ? {version: 1, paths: {}} : current);
                        } catch {
                            // expected: the store may still be unreadable. Leave scope admission blocked.
                        }
                    }
                    throw error;
                } finally {
                    // An attempted change can publish and be reverted before readback.
                    if (this.revision === changingRevision) this.revision++;
                    if (this.selectionWrite) this.endSelectionWrite();
                }
            });
        } catch (error) {
            // A rejected write/read may already have published. Do not roll back over another writer.
            return error instanceof FolderConflict && this.storage.active() && ownerActive()
                ? {kind: 'conflict', current: error.current}
                : {kind: 'failed'};
        }
    }
}
