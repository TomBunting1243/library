import {Notice, TFile, TFolder, type App} from 'obsidian';
import {pathKey, validComponent, privateMediaPath} from './media-folders';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {moveToTrash} from './trash';
import {pluginById} from './host-seams';
import {validateArt} from './validate-art';
import {currentPosterUrl, downloadCurrentPoster} from './current-poster';

type Kind = 'movie' | 'book' | 'game' | 'tv-show';
/** Host-owned acquisition returns a validated, decoded JPEG of the exact requested URL or rejects. */
type Acquire = (kind: Kind, url: string) => Promise<ArrayBuffer>;
type SourceReader = (kind: Kind, fm: Record<string, unknown>) => string | null;
const readers = new WeakMap<App, {acquire: Acquire; source: SourceReader}>();
const production = {source: currentPosterUrl, async acquire(kind: Kind, url: string) {
    const bytes = await downloadCurrentPoster(kind,url,(input, init) => activeWindow.fetch(input,init));
    await validateArt(bytes);
    return bytes;
}};
const readerFor = (app: App) => readers.get(app) ?? production;
/** Synthetic hosts may inject an acquisition transport; production shares the individual-download policy. */
export function bindCreationPosterReader(app: App, acquire: Acquire, source: SourceReader): () => void {
    const reader = {acquire, source};
    readers.set(app, reader);
    return () => {if (readers.get(app) === reader) readers.delete(app);};
}
function enabledModel(app: App) {
    const plugin = pluginById<{settings?: {downloadNewPosters?: boolean}; disposed?: boolean}>(app, 'jack-library');
    return plugin && !plugin.disposed && plugin.settings && Object.hasOwn(plugin.settings, 'downloadNewPosters')
        && plugin.settings.downloadNewPosters === true ? plugin : undefined;
}
export function creationPostersEnabled(app: App): boolean {
    return !!enabledModel(app);
}

const partial = (path: string, cause?: unknown) => Object.assign(
    new Error('Library: poster write not verified · check ' + path, {cause}), {hasPartialWrites: true, uncertainPaths: [path]});
const changedPeer = (path: string) => Error('Library: another note changed; could not rule out a poster reference · ' + path);
const changed = (path: string) => Error('Library: poster or destination changed · ' + path);
const siblingName = (directory: TFolder, name: string) => directory.children.filter(child => pathKey(child.name) === pathKey(name));
const arrayEqual = (a: Uint8Array,b: Uint8Array) => a.length === b.length && a.every((v,i) => v === b[i]);
const digest = async (data: ArrayBuffer) => new Uint8Array(await crypto.subtle.digest('SHA-256', data));
const fileStamp = (file: TFile) => [file.path, file.stat.ctime, file.stat.mtime, file.stat.size].join('\0');
const mentions = (source: string, name: string) => {
    let decoded = source;
    try {decoded = decodeURIComponent(source);} catch { /* a malformed escape cannot erase the original */ }
    return pathKey(source).includes(pathKey(name)) || pathKey(decoded).includes(pathKey(name));
};
function linked(app: App, path: string, owner?: TFile) {
    const name = path.slice(path.lastIndexOf('/')+1);
    for (const [from, links] of Object.entries(app.metadataCache.resolvedLinks)) {
        if (from !== owner?.path && Object.keys(links).some(to => pathKey(to) === pathKey(path))) return true;
    }
    for (const [from, links] of Object.entries(app.metadataCache.unresolvedLinks)) {
        if (from !== owner?.path && Object.keys(links).some(to => mentions(to,name))) return true;
    }
    return false;
}

/** O(one vault roster per Add group), no private note reads. A plain-string Cover may not be a native link.
 * If another note has changed since allocation and the transaction cannot attest its content, retain the image. */
export function creationPosterPeers(app: App, exactOwnedText: (file: TFile) => Promise<string | undefined>) {
    const {vault} = app;
    let baseline: Map<TFile,string> | undefined;
    const images = new WeakMap<TFile, () => Promise<() => void>>();
    return {
        recordImage(file: TFile, verify: () => Promise<() => void>) {images.set(file,verify);},
        async exclusive(file: TFile) {
            const other = vault.getFiles().filter(peer => peer !== file);
            const verified = new Map<TFile, () => void>();
            for (const peer of other) {
                const verify = images.get(peer);
                if (!verify) return () => false;
                try {verified.set(peer, await verify());} catch {return () => false;}
            }
            return () => vault.getFiles().every(peer => {
                if (peer === file) return true;
                const check = verified.get(peer);
                if (!check) return false;
                try {check();return true;} catch {return false;}
            });
        },
        start() {baseline ??= new Map(vault.getMarkdownFiles().map(f=>[f,fileStamp(f)]));},
        async preflight(path: string, owner?: TFile) {
            if (!baseline || linked(app,path,owner)) throw changed(path);
            const seen = new Map<TFile,string>(), name = path.slice(path.lastIndexOf('/')+1);
            for (const file of vault.getMarkdownFiles()) {
                if (file === owner || baseline.get(file) === fileStamp(file)) continue;
                const stamp = fileStamp(file), source = await exactOwnedText(file);
                if (source === undefined || stamp !== fileStamp(file)) throw changedPeer(path);
                if (mentions(source,name)) throw changed(path);
                seen.set(file,stamp);
            }
            return () => {
                if (!baseline || linked(app,path,owner)) throw changed(path);
                for (const file of vault.getMarkdownFiles()) if (file !== owner && baseline.get(file) !== fileStamp(file)
                    && seen.get(file) !== fileStamp(file)) throw changedPeer(path);
            };
        },
    };
}
export type CreationPosterPeers = ReturnType<typeof creationPosterPeers>;

export interface CreationPosterReceipt {
    readonly path: string;
    readonly content: string;
    /** Check policy immediately before publishing the new note, not during later Undo. */
    enabled(): boolean;
    verify(owner?: TFile, forRemoval?: boolean): Promise<() => void>;
    /** Call only after verifying that this invocation's note has not been published or was fully reversed. */
    discard(): Promise<void>;
}

/** For a host-attested new title only. Caller retains its canonical path through Undo. No note writes here. */
export async function stageCreationPoster(app: App, kind: Kind, notePath: string, draft: string, expectedUrl: string, scope: {forward(): void; original(): void; peers: CreationPosterPeers}): Promise<CreationPosterReceipt | undefined> {
    const reader = readerFor(app), plugin = enabledModel(app);
    const enabled = () => readerFor(app) === reader && !!plugin && enabledModel(app) === plugin;
    if (!enabled() || !notePath.includes('/') || !notePath.endsWith('.md')
        || privateMediaPath(notePath) || !notePath.split('/').every(validComponent)) return;
    const {fm,body} = splitMediaFrontmatter(draft);
    // Refuse two competing cover properties rather than leave inconsistent persisted values.
    const keys = ['display_cover','Cover','cover','Poster','poster_url'].filter(k => Object.hasOwn(fm,k));
    if (keys.length !== 1 || fm[keys[0]] !== expectedUrl || reader.source(kind,fm) !== expectedUrl) return;
    const {vault} = app, root = notePath.slice(0,notePath.lastIndexOf('/')), base = notePath.slice(root.length+1,-3);
    const parent = vault.getFolderByPath(root), directory = root + '/Artwork';
    if (!parent) return;
    const checkParent = () => {
        scope.original();
        if (parent.path !== root || vault.getFolderByPath(root) !== parent) throw changed(root);
    };
    const checkVacant = () => {
        scope.forward(); checkParent();
        if (vault.getAbstractFileByPath(notePath) || siblingName(parent,base+'.md').length) throw changed(notePath);
    };
    checkVacant();
    let bytes: ArrayBuffer, hash: Uint8Array;
    try {
        bytes = await reader.acquire(kind,expectedUrl);
        if (!bytes.byteLength || bytes.byteLength > 8*1024*1024) return;
        const view = new Uint8Array(bytes);
        if (view[0] !== 255 || view[1] !== 216 || view.at(-2) !== 255 || view.at(-1) !== 217) return;
        hash = await digest(bytes);
    } catch {checkVacant(); return;}
    checkVacant();
    if (!enabled()) return;
    let folder = vault.getFolderByPath(directory);
    if (vault.getAbstractFileByPath(directory) !== folder || siblingName(parent,'Artwork').some(f => f !== folder)) return;
    // A new unguessable name cannot adopt a pre-existing plain-string Cover pointing to a missing file.
    const name = base + ' - poster ' + crypto.randomUUID() + '.jpg', path = directory + '/' + name;
    scope.peers.start();
    if (!validComponent(name) || draft.toLowerCase().includes(name.toLowerCase()) || linked(app,path)) return;
    const content = preserveMediaFrontmatter(draft,{...fm,[keys[0]]:path},body);
    if (!folder) {
        if (await vault.adapter.exists(directory)) return;
        checkVacant(); if (!enabled()) return;
        try {folder = await vault.createFolder(directory);}
        catch (error) {if (await vault.adapter.exists(directory)) throw partial(directory,error); return;}
    }
    const checkFolder = () => {
        checkParent();
        if (!(folder instanceof TFolder) || folder.path !== directory || vault.getFolderByPath(directory) !== folder || folder.parent !== parent
            || !parent.children.includes(folder) || siblingName(parent,'Artwork').length !== 1) throw changed(directory);
    };
    checkVacant(); checkFolder();
    if (vault.getAbstractFileByPath(path) || siblingName(folder,name).length || await vault.adapter.exists(path)) return;
    checkVacant(); checkFolder();
    if (!enabled() || linked(app,path)) return;
    let file: TFile;
    try {file = await vault.createBinary(path,bytes);}
    catch (error) {if (await vault.adapter.exists(path) || vault.getAbstractFileByPath(path)) throw partial(path,error); return;}
    const stat = {...file.stat};
    const identity = () => {
        checkFolder();
        if (!(file instanceof TFile) || file.path !== path || file.parent !== folder || vault.getFileByPath(path) !== file ||
            file.stat.ctime !== stat.ctime || file.stat.mtime !== stat.mtime || file.stat.size !== bytesLength ||
            !folder.children.includes(file) || siblingName(folder,name).length !== 1) throw changed(path);
    };
    const bytesLength = bytes.byteLength;
    const verify = async (owner?: TFile, forRemoval = false) => {
        identity();
        const saved = await vault.readBinary(file); identity();
        if (saved.byteLength !== bytesLength || !arrayEqual(await digest(saved),hash)) throw changed(path);
        identity();
        const checkOwner = () => {
            if (owner && (owner.path !== notePath || vault.getFileByPath(notePath) !== owner || owner.parent !== parent
                || !parent.children.includes(owner) || siblingName(parent,owner.name).length !== 1)) throw changed(notePath);
        };
        checkOwner();
        const recheck = forRemoval ? await scope.peers.preflight(path,owner) : undefined;
        const ready = () => {identity(); checkOwner(); recheck?.();};
        ready(); return ready;
    };
    try {await verify();} catch (error) {throw partial(path,error);}
    scope.peers.recordImage(file,() => verify());
    return {path,content,verify,enabled: () => !!enabled(),discard: async () => {
        const guard = await verify(undefined,true);
        if (vault.getAbstractFileByPath(notePath) || await vault.adapter.exists(notePath)) throw changed(notePath);
        const exclusive = await scope.peers.exclusive(file);
        guard();
        if (vault.getAbstractFileByPath(notePath) || linked(app,path)) throw changed(path);
        // Obsidian does not index plain-string properties or all Canvas references. Even a file
        // whose timestamp did not change may own the image. Do not read private peers to find out.
        if (!exclusive()) {
            new Notice('Library kept a poster another note or Canvas may use: ' + path);
            return;
        }
        await moveToTrash(app,file);
        checkFolder();
        if (vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) throw partial(path);
        // Never recursively remove a just-empty Artwork folder: another file may arrive before trash resolves.
    }};
}
