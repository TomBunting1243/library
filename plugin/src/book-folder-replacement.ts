import {NoteFeedback} from './undo-feedback';
import {readScopedBookBytes} from './scoped-book-bytes';
export {readScopedBookBytes} from './scoped-book-bytes';
import type {App, TFile, Vault} from 'obsidian';
import {isAlias, isMap, isScalar, parseDocument, visit} from 'yaml';
import {bookProviderIdentities, comparableBookId} from './book-provider-identities';
import {claimProviderIds} from './provider-id-claims';
import {resolveFrontmatter} from './props';
import {checkBookProviderRestoreScope, checkCurrentBookFolder, checkOriginalBookFolder, isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';

interface BookReplacement {file: TFile; path: string; before: string; after: string; verifyPosterRestore?: () => void;}
type BookUndo = ((verify?: () => void) => Promise<void>) & {preflight(): Promise<void>; rollback(verify?: () => void): Promise<void>; checkCurrentReceipt?(): void;
    recoveryState?(): 'busy' | 'superseded' | 'unconfirmed' | 'current'};

const inFlight = new WeakSet<TFile>();
const receipts = new WeakMap<TFile, object>();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const encoder = new TextEncoder();
const bookEnvelope = /^\uFEFF?---\r?\n([\s\S]*?)^---(?:\r?\n|$)/mu;

async function withBookWrite<T>(file: TFile, write: () => Promise<T>): Promise<T> {
    if (inFlight.has(file)) throw new Error('Library: this Book is already being changed');
    inFlight.add(file);
    try { return await write(); }
    finally { inFlight.delete(file); }
}

/** Reject invalid YAML and lossy text decoding before matching or writing a Book. */
export function readBookCandidateFrontmatter(content: string): Record<string, unknown> {
    return parseBookCandidate(content, false);
}

function parseBookCandidate(content: string, literalPeer: boolean): Record<string, unknown> {
    if (content.includes('\uFFFD') || decoder.decode(encoder.encode(content)) !== content) {
        throw new Error('Library: exact Book note bytes need review');
    }
    const header = bookEnvelope.exec(content);
    if (header?.index !== 0) throw new Error('Library: Book frontmatter unavailable');
    for (const char of header[1]) {
        const code = char.codePointAt(0)!;
        if (code === 9 || code === 10 || code === 13 || code === 0x85 || (code >= 0x20 && code <= 0x7e)
            || (code >= 0xa0 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000) continue;
        throw new Error('Library: Book frontmatter contains an invalid YAML character');
    }
    const doc = parseDocument(header[1]);
    const invalid = () => new Error('Library: Book frontmatter needs review');
    if (doc.errors.length || doc.warnings.length) throw invalid();
    if (literalPeer) {
        if (!isMap(doc.contents)) throw invalid();
        visit(doc, (_key, node) => {
            if (isAlias(node) || (node && typeof node === 'object' && (('anchor' in node && node.anchor)
                || ('tag' in node && node.tag)))) throw invalid();
            if (isMap(node) && node.items.some(({key}) => !isScalar(key) || typeof key.value !== 'string' || key.value === '<<')) throw invalid();
        });
    }
    if (doc.contents === null) return {};
    const fm: unknown = doc.toJS();
    if (fm === null || typeof fm !== 'object' || Array.isArray(fm)) throw new Error('Library: Book frontmatter needs review');
    return fm as Record<string, unknown>;
}

/** Only a read-only Add peer can use this. Agree with the old parser's first
 * fence, but prove its boundary using actual LF/CRLF or absolute EOF. */
export function readLiteralBookPeerHeader(content: string): Record<string, unknown> {
    const envelope = bookEnvelope.exec(content);
    if (envelope?.index !== 0) throw new Error('Library: Book frontmatter unavailable');
    const prefix = envelope[0], closer = prefix.indexOf('\n') + 1 + envelope[1].length;
    if (prefix[closer - 1] !== '\n' || (!prefix.endsWith('\n') && prefix.length !== content.length)
        || /(?:\r(?!\n)|[\u0085\u2028\u2029])/u.test(prefix)) throw new Error('Library: Book frontmatter boundary needs review');
    return parseBookCandidate(prefix, true);
}

function bookIds(content: string): Set<string> {
    const fm = readBookCandidateFrontmatter(content);
    if (!isScopedBookNote(fm)) throw new Error('Library: the note is no longer a Book');
    return new Set(bookProviderIdentities(resolveFrontmatter(fm)));
}

class BookProviderConflict extends Error {}
async function withNewBookIds<T>(vault: Vault, scope: BookFolderScope, file: TFile, from: ReadonlySet<string>, to: ReadonlySet<string>,
    check: () => void, action: (verify: () => void, claims: ReadonlySet<string>) => Promise<T>,
    outerClaims?: ReadonlySet<string>): Promise<T> {
    // Scan every new spelling. Only the immediate recovery of this same
    // save can inherit its still-held ISBN claim when reversing a format swap.
    const added = new Set([...to].filter(id => !from.has(id)).flatMap(id => [id, comparableBookId(id)]));
    if (!added.size) return action(check, added);
    check();
    const release = claimProviderIds(vault, scope.path, outerClaims ? new Set([...added].filter(id => !outerClaims.has(id))) : added);
    try {
        const {scanScopedBooks} = await import('./book-folder-scan');
        const scan = await scanScopedBooks(vault, scope, check, file);
        const peer = scan.rows.find(row => bookProviderIdentities(row.frontmatter).some(id => added.has(comparableBookId(id))));
        if (peer) throw new BookProviderConflict(`Library: another Book already has the provider ID · ${peer.path}`);
        return await action(scan.verify, added);
    } finally {release();}
}

function uncertain(path: string, message: string, cause?: unknown): Error {
    return Object.assign(new NoteFeedback(`${message} · check ${path}`, [path], {cause}), {
        hasPartialWrites: true, uncertainPaths: Object.freeze([path]),
    });
}

export async function openBookFolderNote(app: App, file: TFile, path: string, scope: BookFolderScope, alive: () => boolean) {
    const {vault} = app, {parent} = file;
    const check = () => {
        if (!alive()) throw new Error('Library: this Book action is no longer available');
        checkCurrentBookFolder(vault, scope);
        if (!isScopedBookPath(path, scope) || file.path !== path || vault.getFileByPath(path) !== file) {
            throw new Error('Library: the Book moved or was replaced');
        }
    };
    check();
    const before = await readScopedBookBytes(vault, file);
    check();
    const frontmatter = readBookCandidateFrontmatter(before);
    if (!isScopedBookNote(frontmatter)) throw new Error('Library: the note is no longer a Book');
    return {before, frontmatter, check,
        replace: (after: string, verify?: () => void) =>
            replaceScopedBook(app, scope, {file, path, before, after}, alive, verify),
        replacePoster: (after: string, verify: () => void, verifyPosterRestore: () => void) =>
            replaceScopedBook(app, scope, {file, path, before, after, verifyPosterRestore}, alive, verify),
        replaceFinishDate: (after: string, verify?: () => void) =>
            publishBook(app, scope, {file, path, before, after}, alive, verify, () => true, {parent}),
    };
}

/** Save uses the confirmed folder revision. Recovery and Undo own only the original handle and exact postimage. */
export function replaceScopedBook(app: App, scope: BookFolderScope, replacement: BookReplacement,
    alive: () => boolean, verify?: () => void, recoveryActive = () => true): Promise<BookUndo> {
    return publishBook(app, scope, replacement, alive, verify, recoveryActive);
}

async function publishBook(app: App, scope: BookFolderScope, replacement: BookReplacement, alive: () => boolean,
    verify: (() => void) | undefined, recoveryActive: () => boolean, finishDate?: {parent: TFile['parent']}): Promise<BookUndo> {
    const {vault} = app, {file, path, before, after} = replacement;
    const parentPath = path.slice(0, path.lastIndexOf('/'));
    const checkFile = () => {
        if (!isScopedBookPath(path, scope) || file.path !== path || vault.getFileByPath(path) !== file
            || finishDate && (!finishDate.parent || file.parent !== finishDate.parent || file.parent.path !== parentPath
                || vault.getFolderByPath(parentPath) !== finishDate.parent)) {
            throw new Error('Library: the Book moved or was replaced');
        }
    };
    const checkOriginal = () => { checkOriginalBookFolder(vault, scope); checkFile(); };
    const checkAlive = () => { if (!alive()) throw new Error('Library: Add Book is closed'); };
    const checkCurrent = () => { checkAlive(); checkCurrentBookFolder(vault, scope); checkFile(); };
    const read = async () => {
        checkOriginal();
        const stamp = finishDate && {...file.stat};
        const content = await readScopedBookBytes(vault, file);
        checkOriginal();
        if (stamp && (file.stat.mtime !== stamp.mtime || file.stat.ctime !== stamp.ctime || file.stat.size !== stamp.size)) {
            throw new Error('Library: the Book changed during verification');
        }
        return content;
    };

    // Only the inline date owns a rejected offer with a verified postimage.
    // Stay under the file lock, without creating even a temporary Undo receipt.
    const uncertainDate = 'Library: could not confirm the finish date';
    const restoreRejectedDate = async (cause: unknown): Promise<never> => {
        let offered = false;
        try {
            checkOriginal();
            await vault.process(file, current => {
                checkOriginal();
                if (current !== after) throw new Error('Library: newer Book edits prevent restoration');
                offered = true;
                return before;
            });
        } catch (failure) {
            // The restore can itself lose its acknowledgement. Inspect once, never retry.
            cause = failure;
        }
        if (!offered) throw uncertain(path, uncertainDate, cause);
        const restored = await read().catch(() => undefined); // expected: unreadable bytes leave the original failure unresolved.
        if (restored !== before) throw uncertain(path, uncertainDate, cause);
        throw new Error('Library: the finish date was not saved · original note restored', {cause});
    };

    return withBookWrite(file, async () => {
        checkCurrent();
        const previousIds = bookIds(before), nextIds = bookIds(after);
        if (await read() !== before) throw new Error('Library: the Book changed; reopen the action');
        checkCurrent();
        if (before === after) {
            verify?.();
            checkCurrent();
            const unchanged = async () => {};
            return Object.assign(unchanged, {preflight: unchanged, rollback: unchanged});
        }

        const checkReceipt = (rollback = false) => {
            if (!rollback) checkAlive();
            else if (!recoveryActive()) throw new Error('Library: this Book action is no longer available');
            if (receipts.get(file) !== receipt) throw new Error('Library: a newer Book edit prevents Undo');
        };
        const receipt = {};
        const restoresProviderId = [...previousIds].some(id => !nextIds.has(id));
        const checkRestore = (rollback = false) => {
            checkReceipt(rollback);
            checkOriginal();
            if (restoresProviderId) checkBookProviderRestoreScope(vault, scope);
        };
        const restore = async (rollback: boolean, verify?: () => void, outerClaims?: ReadonlySet<string>) => {
            const check = () => checkRestore(rollback);
            check();
            const image = await read();
            if (rollback && image === before) return;
            if (image !== after) throw new Error('Library: newer Book edits prevent Undo');
            await withNewBookIds(vault, scope, file, nextIds, previousIds, check, async verifyPeer => {
                let restoreOffered = false;
                try {
                    const restored = await vault.process(file, current => {
                        verifyPeer();
                        verify?.();
                        if (current !== after) throw new Error('Library: newer Book edits prevent Undo');
                        replacement.verifyPosterRestore?.();
                        restoreOffered = true;
                        return before;
                    });
                    if (!restoreOffered || restored !== before || await read() !== before) {
                        throw new Error('Library: Book Undo was not acknowledged');
                    }
                    verifyPeer();
                } catch (error) {
                    if (!restoreOffered || await read().catch(() => undefined) === after) throw error; // expected: an unreadable result is treated as uncertain below
                    receipts.delete(file);
                    throw uncertain(path, 'Library: could not verify whether Book Undo finished', error);
                }
            }, outerClaims);
        };

        await withNewBookIds(vault, scope, file, previousIds, nextIds, checkCurrent, async (verifyPeer, claims) => {
            let offered = false, resolved = false;
            try {
                const saved = await vault.process(file, current => {
                    verifyPeer();
                    if (current !== before) throw new Error('Library: the Book changed; reopen the action');
                    verify?.();
                    checkCurrent();
                    offered = true;
                    return after;
                });
                resolved = true;
                if (!offered || saved !== after) throw new Error('Library: Book save was not acknowledged');
            } catch (error) {
                if (!offered) throw error;
                const observed = await read().catch(() => undefined); // expected: unreadable bytes prevent recovery and surface the failed save.
                if (observed === before) throw error;
                receipts.delete(file);
                if (finishDate && !resolved && observed === after) return restoreRejectedDate(error);
                // For all other Book operations identical bytes do not establish ownership.
                throw uncertain(path, finishDate ? uncertainDate : 'Library: could not verify whether the Book was saved', error);
            }
            receipts.set(file, receipt);
            try {
                if (await read() !== after) throw new Error('Library: the saved Book changed; check again');
                verifyPeer();
            } catch (error) {
                try { await restore(true, undefined, claims); }
                catch (failure) { throw uncertain(path, 'Library: could not restore the acknowledged Book save', failure); }
                finally { receipts.delete(file); }
                throw error;
            }
        });

        const undo = (verify?: () => void) => withBookWrite(file, async () => {
            try {
                await restore(false, verify);
            } catch (error) {
                if (error instanceof Error && ('uncertainPaths' in error || 'retryableUndo' in error || 'hasPartialWrites' in error)) throw error;
                if (error instanceof BookProviderConflict) throw Object.assign(error, {retryableUndo: true});
                const current = await read().catch(() => undefined); // expected: absence of a verified postimage disables retry
                if (current !== after) throw error;
                checkReceipt();
                throw Object.assign(new Error('Library: Book Undo failed · try again', {cause: error}), {retryableUndo: true});
            }
            receipts.delete(file);
        });
        return Object.assign(undo, {
            // A failed group may return only the work it still owns. Missing receipts
            // and temporary locks cannot prove that another save succeeded.
            recoveryState: (): 'busy' | 'superseded' | 'unconfirmed' | 'current' => {
                try {checkAlive(); checkOriginal();}
                catch {return 'unconfirmed';}
                if (inFlight.has(file)) return 'busy';
                const owner = receipts.get(file);
                return !owner ? 'unconfirmed' : owner === receipt ? 'current' : 'superseded';
            },
            // A mixed queue can lose this receipt while awaiting another note.
            checkCurrentReceipt: () => {
                if (inFlight.has(file)) throw new Error('Library: this Book is already being changed');
                checkRestore();
            },
            preflight: () => withBookWrite(file, async () => {
                await withNewBookIds(vault, scope, file, nextIds, previousIds, checkRestore, async verifyPeer => {
                    if (await read() !== after) throw new Error('Library: newer Book edits prevent Undo');
                    verifyPeer();
                });
            }),
            rollback: (verify?: () => void) => withBookWrite(file, async () => {
                await restore(true, verify);
                receipts.delete(file);
            })
        });
    });
}
