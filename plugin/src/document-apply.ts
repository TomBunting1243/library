import {DocumentIssue} from './document-defaults';
import {MarkdownView, TFile, type App, type Editor, type Vault, type Workspace, type WorkspaceLeaf} from 'obsidian';
import {unresolvedNotePath} from './note-pane';
import {canonicalNotePath} from './command-context';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';

export interface ArrangementPreview {
    readonly before: string;
    readonly after: string;
    readonly path: string;
    apply(): Promise<() => Promise<void>>;
}

interface NoteIdentity {
    readonly file: TFile;
    readonly path: string;
    readonly stat: TFile['stat'];
}

interface NoteImage extends NoteIdentity {
    readonly text: string;
}

// Each linked file has one shared reader image. Only a verified write from
// this batch may advance it. A target's own preview remains immutable.
const batches = new WeakMap<ArrangementBatch, WeakMap<TFile, NoteImage>>();
type Readers = Map<string, number>;
const previews = new WeakMap<ArrangementBatch, Map<string, Readers>>();

function selectedReaders(links: App['metadataCache']['resolvedLinks'], paths: Iterable<string>) {
    const selected = new Map<string, Readers>();
    for (const path of paths) selected.set(path, new Map());
    if (!selected.size) return selected;
    for (const source in links) {
        if (!Object.hasOwn(links, source)) continue;
        const destinations = links[source];
        for (const path in destinations) {
            const readers = selected.get(path);
            if (readers && path !== source && Object.hasOwn(destinations, path) && destinations[path] > 0) {
                readers.set(source, destinations[path]);
            }
        }
    }
    return selected;
}

function sameReaders(before: Readers, after: Readers) {
    if (before.size !== after.size) return false;
    for (const [source, count] of before) if (after.get(source) !== count) return false;
    return true;
}

export class ArrangementBatch {
    constructor() {batches.set(this, new WeakMap());}

    // Compare the whole selection twice. Never use this snapshot as authority to write.
    beginPreview(app: App, paths: readonly string[]): void {
        previews.delete(this);
        const links = app.metadataCache.resolvedLinks;
        if (links) previews.set(this, selectedReaders(links, paths));
    }

    finishPreview(app: App): ReadonlySet<string> {
        const before = previews.get(this);
        previews.delete(this);
        const changed = new Set<string>();
        if (!before) return changed;
        const links = app.metadataCache.resolvedLinks;
        if (!links) return new Set(before.keys());
        const after = selectedReaders(links, before.keys());
        for (const [path, readers] of before) {
            if (!sameReaders(readers, after.get(path)!)) changed.add(path);
        }
        return changed;
    }
}

function capture(images: WeakMap<TFile, NoteImage>, note: NoteImage): NoteImage {
    const known = images.get(note.file);
    if (known) {
        if (known.path !== note.path || known.text !== note.text || known.stat.ctime !== note.stat.ctime ||
            known.stat.mtime !== note.stat.mtime || known.stat.size !== note.stat.size) throw stale();
        return known;
    }
    images.set(note.file, note);
    return note;
}

interface Pane {
    readonly view: MarkdownView;
    readonly file: TFile;
    readonly mode: ReturnType<MarkdownView['getMode']>;
    readonly editor?: Editor;
}

const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const encoder = new TextEncoder();
const pendingVaults = new WeakSet<Vault>();
const generations = new WeakMap<TFile, object>();

class ArrangementError extends DocumentIssue {}

function stale() {
    return new ArrangementError('The note, an open tab or a note that links here changed. Preview again.');
}

function protectedPath(path: string): boolean {
    return !canonicalNotePath(path) || !/\.md$/iu.test(path)
        || path.split('/').some(part => part.startsWith('.') ||
            /^(?:resume_session\.md|(?:t3[ _-]+)?secrets(?:\.md)?|plex[ _-]+error[ _-]+logs?(?:\.md)?)$/iu.test(part));
}

function identify(file: TFile): NoteIdentity {
    return {file, path: file.path, stat: {...file.stat}};
}

function checkFile(vault: Vault, {file, path, stat}: NoteIdentity) {
    if (file.path !== path || vault.getFileByPath(path) !== file || file.stat.ctime !== stat.ctime ||
        file.stat.mtime !== stat.mtime || file.stat.size !== stat.size) throw stale();
}

async function checkAdapter(vault: Vault, note: NoteIdentity) {
    const stat = await vault.adapter.stat(note.path);
    checkFile(vault, note);
    if (stat?.type !== 'file' || stat.ctime !== note.stat.ctime ||
        stat.mtime !== note.stat.mtime || stat.size !== note.stat.size) throw stale();
}

async function readImage(vault: Vault, note: NoteIdentity): Promise<string> {
    checkFile(vault, note);
    try {
        await checkAdapter(vault, note);
        const bytes = new Uint8Array(await vault.readBinary(note.file));
        await checkAdapter(vault, note);
        if (bytes.length !== note.stat.size) throw stale();
        const text = decoder.decode(bytes);
        const encoded = encoder.encode(text);
        if (text.includes('\0') || encoded.length !== bytes.length || !bytes.every((byte, index) => byte === encoded[index])) {
            throw new ArrangementError('Save this file as UTF-8 Markdown before applying the layout.');
        }
        return text;
    } catch (error) {
        if (error instanceof ArrangementError) throw error;
        throw new ArrangementError('Couldn’t verify the original file. Check the note before applying this layout.');
    }
}

// Obsidian may strip the leading BOM and normalize CRLF in its editor. Disk
// images and the Vault.process comparison retain both without normalization.
function editorText(text: string) {
    return text.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
}

function inspectPanes(workspace: Workspace, target: TFile, notes: ReadonlyMap<string, NoteIdentity & {text?: string}>,
    alternate?: string) {
    const panes = new Map<WorkspaceLeaf, Pane>();
    let targetPanes = 0;
    workspace.iterateAllLeaves(leaf => {
        const {view} = leaf;
        if (!(view instanceof MarkdownView)) {
            const path = unresolvedNotePath(leaf);
            if (typeof path === 'string' && notes.has(path)) throw stale();
            return;
        }

        const file = view.file;
        if (!file) return;
        const expected = notes.get(file.path);
        if (!expected) return;
        if (expected.file !== file) throw stale();
        if (file === target && ++targetPanes > 1) {
            throw new ArrangementError('Close the other tab for this note, then preview again.');
        }
        const mode = view.getMode();
        if (mode !== 'source' && mode !== 'preview') throw stale();
        const editor = mode === 'source' ? view.editor : undefined;
        if (mode === 'source' && !editor) throw stale();
        if (expected.text !== undefined) {
            const allowed = [expected.text, editorText(expected.text)];
            if (file === target && alternate !== undefined) allowed.push(alternate, editorText(alternate));
            if (!allowed.includes(view.getViewData()) || (editor && !allowed.includes(editor.getValue()))) {
                throw new ArrangementError('Save your edits, then preview again.');
            }
        }
        panes.set(leaf, {view, file, mode, editor});
    });
    return panes;
}

function checkPanes(expected: ReadonlyMap<WorkspaceLeaf, Pane>, current: ReadonlyMap<WorkspaceLeaf, Pane>) {
    if (current.size !== expected.size) throw stale();
    for (const [leaf, pane] of expected) {
        const open = current.get(leaf);
        if (!open || open.view !== pane.view || open.file !== pane.file ||
            open.mode !== pane.mode || open.editor !== pane.editor) throw stale();
    }
}

function linksTo(links: App['metadataCache']['resolvedLinks'], path: string) {
    if (!links) throw new ArrangementError('Library couldn’t verify the notes that link here. Check this note’s backlinks.');
    const readers: Readers = new Map();
    for (const source in links) {
        if (source === path || !Object.hasOwn(links, source)) continue;
        const destinations = links[source];
        if (Object.hasOwn(destinations, path) && destinations[path] > 0) readers.set(source, destinations[path]);
    }
    return readers;
}

/** Capture one selected file without writing. The caller owns the preview presentation. */
export async function previewArrangement(app: App, file: TFile, transform: (before: string) => string,
    alive: () => boolean, batch = new ArrangementBatch()): Promise<ArrangementPreview> {
    const images = batches.get(batch)!;
    const {vault, workspace, metadataCache} = app;
    if (!(file instanceof TFile) || protectedPath(file.path) || isResearchRunPath(file.path) || isTrackingPath(file.path)) {
        throw new ArrangementError('Library can’t rearrange this note. Choose another note.');
    }
    const adapter = vault.adapter;
    const target = identify(file);
    const {path} = target;
    const generation = generations.get(file);
    const snapshot = previews.get(batch)?.get(path);
    const readers = snapshot ?? linksTo(metadataCache.resolvedLinks, path);
    let planning = true;
    const readerImages: NoteImage[] = [];
    const available = () => {
        if (!alive() || app.vault !== vault || vault.adapter !== adapter || app.workspace !== workspace || app.metadataCache !== metadataCache) throw stale();
    };
    const checkReaders = () => {
        if ((!planning || !snapshot) && !sameReaders(readers, linksTo(metadataCache.resolvedLinks, path))) throw stale();
        for (const reader of readerImages) checkFile(vault, reader);
    };
    available();
    checkFile(vault, target);
    const readerIdentities = [...readers.keys()].map(source => {
        if (protectedPath(source)) throw new ArrangementError('Couldn’t check a note that links here. Check this note’s backlinks.');
        const link = vault.getFileByPath(source);
        if (!(link instanceof TFile) || link.path !== source) throw stale();
        return identify(link);
    });
    const panes = inspectPanes(workspace, file, new Map([target, ...readerIdentities].map(note => [note.path, note])));
    for (const identity of readerIdentities) {
        readerImages.push(capture(images, {...identity, text: await readImage(vault, identity)}));
        available();
    }
    const before = await readImage(vault, target);
    const shared = capture(images, {...target, text: before});
    const notes = new Map(readerImages.map(reader => [reader.path, reader]));
    notes.set(path, {...target, text: before});
    const check = (expected: NoteIdentity, owner: object | undefined, expectedPanes: ReadonlyMap<WorkspaceLeaf, Pane>,
        alternate?: string) => {
        available();
        checkFile(vault, expected);
        if (generations.get(file) !== owner) throw stale();
        checkReaders();
        checkPanes(expectedPanes, inspectPanes(workspace, file, notes, alternate));
    };
    check(target, generation, panes);
    const after = transform(before);
    if (typeof after !== 'string' || after.includes('\0') || decoder.decode(encoder.encode(after)) !== after ||
        before.startsWith('\uFEFF') !== after.startsWith('\uFEFF')) {
        throw new ArrangementError('Library couldn’t preserve the Markdown encoding. Check the note before rearranging it.');
    }
    check(target, generation, panes);

    async function exclusive<T>(action: () => Promise<T>): Promise<T> {
        if (pendingVaults.has(vault)) throw new ArrangementError('Another layout update is in progress. Wait for it to finish.');
        pendingVaults.add(vault);
        try {return await action();}
        finally {pendingVaults.delete(vault);}
    }

    async function replace(expected: NoteImage, next: string, owner: object | undefined,
        expectedPanes: ReadonlyMap<WorkspaceLeaf, Pane>, action: 'arrangement' | 'Undo'): Promise<NoteIdentity> {
        check(expected, owner, expectedPanes);
        for (const reader of readerImages) {
            if (await readImage(vault, reader) !== reader.text) throw stale();
            available();
        }
        if (await readImage(vault, expected) !== expected.text) throw stale();
        check(expected, owner, expectedPanes);
        let offered = false;
        try {
            const written = await vault.process(file, text => {
                check(expected, owner, expectedPanes);
                if (offered || text !== expected.text) throw stale();
                offered = true;
                return next;
            });
            if (!offered || written !== next) throw new Error('Unexpected acknowledgment');
            const image = identify(file);
            if (image.path !== path || image.stat.ctime !== target.stat.ctime) throw stale();
            check(image, owner, expectedPanes, next);
            for (const reader of readerImages) {
                if (await readImage(vault, reader) !== reader.text) throw stale();
                available();
            }
            if (await readImage(vault, image) !== next) throw stale();
            check(image, owner, expectedPanes, next);
            Object.assign(shared, image, {text: next});
            return image;
        } catch (error) {
            // Once the host can have written, only a verified receipt permits Undo.
            if (!offered && error instanceof ArrangementError) throw error;
            generations.set(file, {});
            throw Object.assign(
                new ArrangementError(action === 'Undo'
                    ? 'Library couldn’t confirm Undo. Check this note before making more edits.'
                    : 'Library couldn’t confirm the layout change. Check this note before making more edits.'),
                {hasPartialWrites: true, uncertainPaths: [path]},
            );
        }
    }

    planning = false;
    let applied = false;
    return {
        before, after, path,
        apply: () => exclusive(async () => {
            if (applied) throw new ArrangementError('You already used this preview. Preview again.');
            if (after === before) throw new ArrangementError('This arrangement makes no changes.');
            applied = true;
            const saved = await replace({...target, text: before}, after, generation, panes, 'arrangement');
            const receipt = {};
            generations.set(file, receipt);
            notes.set(path, {...saved, text: after});
            let undone = false;
            return () => exclusive(async () => {
                if (undone) throw new ArrangementError('You already used this Undo.');
                undone = true;
                available();
                const undoPanes = inspectPanes(workspace, file, notes);
                await replace({...saved, text: after}, before, receipt, undoPanes, 'Undo');
                generations.set(file, {});
            });
        }),
    };
}
