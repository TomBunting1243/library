import type {TFile, TFolder, Vault} from 'obsidian';
import {isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {readScopedBookBytes} from './scoped-book-bytes';
import {resolveFrontmatter} from './props';
import {stringValue} from './lens';

// The queue is shared by Book Add and title actions. Pending moves can reserve
// consecutive positions before the vault reports either updated file stat.
const reservedQueuePositions = new WeakMap<TFolder, number>();

export class BookFolderPropertiesError extends Error {
    constructor(readonly notePath: string, cause: unknown) {
        super(`Library: check properties in ${notePath}`, {cause});
        this.name = 'BookFolderPropertiesError';
    }
}

type ScanBatch = {size: number; pause(): Promise<void>};
type MarkerPeer = Readonly<{path: string; text: string}>;
type AddPeerProof = Readonly<{vault: Vault; scope: BookFolderScope; firstMarkerPath?: string;
    markerPeer(file: TFile): MarkerPeer | undefined; peer(file: TFile): MarkerPeer | undefined}>;
const addPeerVerifiers = new WeakMap<() => void, AddPeerProof>();
type ManualAddProof = Readonly<{vault: Vault; scope: BookFolderScope; targetPath: string; verifyBytes(): Promise<void>}>;
const manualPeerVerifiers = new WeakMap<() => void, ManualAddProof>();

export function explicitManualBookAddProof(vault: Vault, scope: BookFolderScope, verify?: () => void): ManualAddProof | undefined {
    const proof = verify && manualPeerVerifiers.get(verify);
    return proof && proof.vault === vault && proof.scope === scope ? proof : undefined;
}


export function ordinaryBookAddPeerProof(vault: Vault, scope: BookFolderScope, verify?: () => void): AddPeerProof | undefined {
    const proof = verify && addPeerVerifiers.get(verify);
    return proof && proof.vault === vault && proof.scope === scope ? proof : undefined;
}

export function scanScopedBooks(vault: Vault, scope: BookFolderScope, check: () => void, omit?: TFile | ReadonlySet<TFile>, batch?: ScanBatch) {
    return scanBooks(vault, scope, check, omit, batch);
}

export async function scanBookAddPeers(vault: Vault, scope: BookFolderScope, check: () => void) {
    const scan = await scanBooks(vault, scope, check, undefined, undefined, true);
    return {...scan, rows: scan.rows.map(({file, path, frontmatter}) => ({file, path, frontmatter}))};
}

/** The scan alone grants nothing. Only the owning Manual attempt arms its exact verifier for one commit. */
export async function scanExplicitManualBookPeers(vault: Vault, scope: BookFolderScope, targetPath: string, check: () => void) {
    const images = new Map<TFile, MarkerPeer>();
    const scan = await scanBooks(vault, scope, check, undefined, undefined, false, images);
    const before = scan.verify;
    return {...scan, arm() {
        before();
        if (manualPeerVerifiers.has(before)) throw new Error('Library: the manual Book attempt is already saving');
        const proof = Object.freeze({vault, scope, targetPath, async verifyBytes() {
            const changed = () => new Error('Library: Books folder changed during matching · try again');
            before();
            for (const [file, image] of images) {
                const sameHandle = () => {
                    check();
                    if (file.path !== image.path || vault.getFileByPath(image.path) !== file) throw changed();
                };
                sameHandle();
                const source = await readScopedBookBytes(vault, file);
                sameHandle();
                if (source !== image.text) throw changed();
            }
            before();
        }});
        manualPeerVerifiers.set(before, proof);
        return () => {manualPeerVerifiers.delete(before);};
    }};
}

async function scanBooks(vault: Vault, scope: BookFolderScope, check: () => void, omit?: TFile | ReadonlySet<TFile>,
    batch?: ScanBatch, ordinaryNewAdd = false, manualImages?: Map<TFile, MarkerPeer>) {
    check();
    const omitted = omit && 'has' in omit ? omit : new Set(omit ? [omit] : []);
    const members = () => vault.getMarkdownFiles().filter(file => !omitted.has(file) && isScopedBookPath(file.path, scope));
    const originals = new Map(members().map(file => [file, {path: file.path, ...file.stat}]));
    const changed = () => new Error('Library: Books folder changed during matching · try again');
    const verifyFile = (file: TFile) => {
        const original = originals.get(file);
        if (!original || file.path !== original.path || vault.getFileByPath(original.path) !== file
            || file.stat.mtime !== original.mtime || file.stat.ctime !== original.ctime || file.stat.size !== original.size) throw changed();
    };
    const verify = () => {
        check();
        const latest = members();
        if (latest.length !== originals.size) throw changed();
        latest.forEach(verifyFile);
    };
    const rows: {file: TFile; path: string; text: string; frontmatter: Record<string, unknown>}[] = [];
    let scanned = 0;
    const markerPeers = new Map<TFile, MarkerPeer>();
    const peers = new Map<TFile, MarkerPeer>();
    const {readBookCandidateFrontmatter, readBookAddPeerFrontmatter, readExplicitManualBookPeerFrontmatter} = await import('./book-scan-readers');
    for (const [file, {path}] of originals) {
        if (batch && scanned === batch.size) {
            check();
            await batch.pause();
            scanned = 0;
        }
        check(); verifyFile(file);
        const text = await readScopedBookBytes(vault, file);
        check(); verifyFile(file);
        scanned++;
        manualImages?.set(file, Object.freeze({path, text}));
        if (ordinaryNewAdd) peers.set(file, Object.freeze({path, text}));
        if (!/^\uFEFF?---(?:\r?\n|$)/u.test(text) || /^\uFEFF?---\r?\n---(?:\r?\n|$)/u.test(text)) continue;
        let frontmatter: Record<string, unknown>;
        try {
            const hasMarker = ordinaryNewAdd && text.includes('\uFFFD');
            const manualMarker = manualImages !== undefined && text.includes('�');
            // Reuse Search's rank/identity validation for marked peers, but also
            // refuse hidden markers even in custom Properties on Manual Add.
            if (manualMarker || hasMarker) readExplicitManualBookPeerFrontmatter(text);
            frontmatter = resolveFrontmatter(hasMarker || manualMarker ? readBookAddPeerFrontmatter(text) : readBookCandidateFrontmatter(text));
            if (hasMarker) markerPeers.set(file, Object.freeze({path, text}));
        }
        catch (cause) { throw new BookFolderPropertiesError(path, cause); }
        if (isScopedBookNote(frontmatter)) rows.push({file, path, text, frontmatter});
    }
    const reserveQueuePosition = (minimum = 0) => {
        verify();
        let last = Math.max(minimum, reservedQueuePositions.get(scope.folder) ?? 0);
        for (const {frontmatter} of rows) {
            if (stringValue(frontmatter.Status ?? '').replace(/[*"]/gu, '').trim().toLowerCase() !== 'queue') continue;
            const position = Number(frontmatter['Queue Position']);
            if (Number.isFinite(position)) last = Math.max(last, position);
        }
        const next = Math.floor(last) + 1;
        if (!Number.isSafeInteger(next) || next <= last) throw Error('Library: Book queue positions need review');
        reservedQueuePositions.set(scope.folder, next);
        return next;
    };
    verify();
    if (ordinaryNewAdd) addPeerVerifiers.set(verify, Object.freeze({vault, scope,
        firstMarkerPath: markerPeers.values().next().value?.path,
        markerPeer: (file: TFile) => markerPeers.get(file),
        peer: (file: TFile) => peers.get(file),
    }));
    return {rows, verify, reserveQueuePosition};
}
