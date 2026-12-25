import {NoteFeedback} from './undo-feedback';
import {readScopedBookBytes} from './scoped-book-bytes';
export {readScopedBookBytes} from './scoped-book-bytes';
import type {App, TFile, Vault} from 'obsidian';
import {isAlias, isMap, isScalar, parseDocument, visit} from 'yaml';
import {bookProviderIdentities, comparableBookId} from './book-provider-identities';
import {claimProviderIds} from './provider-id-claims';
import {stringValue} from './lens';
import {resolveFrontmatter, resolveProperty} from './props';
import {checkBookProviderRestoreScope, checkCurrentBookFolder, checkOriginalBookFolder, isScopedBookNote, isScopedBookPath, occupiesBookQueue, type BookFolderScope} from './book-folder-scope';

interface BookReplacement {file: TFile; path: string; before: string; after: string;}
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

/** Parse literal Properties without granting authority to write. Agree with the old parser's first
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

function captureBookFile(app: App, file: TFile, path: string, scope: BookFolderScope, alive: () => boolean) {
    const {vault} = app, {parent} = file;
    const check = () => {
        if (!alive()) throw new Error('Library: this Book action is no longer available');
        checkCurrentBookFolder(vault, scope);
        if (!isScopedBookPath(path, scope) || file.path !== path || vault.getFileByPath(path) !== file) {
            throw new Error('Library: the Book moved or was replaced');
        }
    };
    check();
    return {check, parent};
}

export async function openBookFolderNote(app: App, file: TFile, path: string, scope: BookFolderScope, alive: () => boolean) {
    const {check, parent} = captureBookFile(app, file, path, scope, alive);
    const before = await readScopedBookBytes(app.vault, file);
    check();
    const frontmatter = readBookCandidateFrontmatter(before);
    if (!isScopedBookNote(frontmatter)) throw new Error('Library: the note is no longer a Book');
    return {before, frontmatter, check,
        replace: (after: string, verify?: () => void) =>
            replaceScopedBook(app, scope, {file, path, before, after}, alive, verify),
        replaceFinishDate: (after: string, verify?: () => void) =>
            publishBook(app, scope, {file, path, before, after}, alive, verify, () => true, {parent}),
    };
}

/** Save uses the confirmed folder revision. Recovery and Undo own only the original handle and exact postimage. */
export function replaceScopedBook(app: App, scope: BookFolderScope, replacement: BookReplacement,
    alive: () => boolean, verify?: () => void, recoveryActive = () => true): Promise<BookUndo> {
    return publishBook(app, scope, replacement, alive, verify, recoveryActive);
}

type MarkedStatus = {parent: TFile['parent']; initial: TFile['stat']; ids: Set<string>; priorRank?: number; nextRank?: number; allocatedTail: boolean};
class BookRankCollision extends Error {}
async function availableRank(vault: Vault, scope: BookFolderScope, file: TFile, rank: number, check: () => void, mustBeTail = false) {
    const {scanScopedBooks} = await import('./book-folder-scan');
    const scan = await scanScopedBooks(vault, scope, check, file);
    if (scan.rows.some(({frontmatter: fm}) => occupiesBookQueue(fm.Status)
        && (mustBeTail ? Number(fm['Queue Position']) >= rank : Number(fm['Queue Position']) === rank))) throw new BookRankCollision('Library: another Book now uses that Queue position');
    return scan.verify;
}
const sameStat = (a: TFile['stat'], b: TFile['stat']) => a.mtime === b.mtime && a.ctime === b.ctime && a.size === b.size;

/** Only this selected-title action can issue a marked-body write. The caller
 * supplies a destination, never a replacement image, patch or parser escape. */
export async function setBookHeldStatus(app: App, file: TFile, path: string, scope: BookFolderScope, alive: () => boolean, value: string) {
    if (!['Index', 'Queue', 'Backlog', 'Wishlist'].includes(value)) throw Error('Unknown held Book status');
    const {check, parent} = captureBookFile(app, file, path, scope, alive);
    const initial = {...file.stat};
    const before = await readScopedBookBytes(app.vault, file);
    check();
    const marked = before.includes('\uFFFD');
    const {markedBookHeader, hasEffectiveMarker, assertSelectedBookIdentity, sameProperty} = await import('./book-exact-envelope');
    const {splitMediaFrontmatter, preserveMediaFrontmatter} = await import('./media-frontmatter');
    const {statusPatch, checkWishlistStatus} = await import('./status-change');
    check();
    const source = marked ? markedBookHeader(before) : before;
    const raw = marked ? readLiteralBookPeerHeader(source) : readBookCandidateFrontmatter(before);
    if (!isScopedBookNote(raw)) throw Error('Library: the note is no longer a Book');
    if (marked) {
        const {assertBookLiteralIdentity} = await import('./book-add-peer-frontmatter');
        assertBookLiteralIdentity(raw);
        assertSelectedBookIdentity(raw);
        const types = resolveProperty(raw, 'Type').present;
        const owned = ['Type','type','Status','status','Queue Position','Backlog Position','tags'];
        const fold = (key: string) => key.normalize('NFKC').toLowerCase().replace(/[\s_-]/gu, '');
        const keys = new Set(owned.map(fold));
        const ambiguousKey = Object.keys(raw).some(k => !owned.includes(k) && keys.has(fold(k)));
        const invalidRank = ['Queue Position', 'Backlog Position'].some(k => Object.hasOwn(raw,k)
            && !((typeof raw[k] === 'number' || typeof raw[k] === 'string' && /^[1-9]\d*$/u.test(raw[k]))
                && Number.isSafeInteger(Number(raw[k])) && Number(raw[k]) > 0));
        if (!types.length || types.some(k => typeof raw[k] !== 'string' || raw[k].trim().toLowerCase() !== 'book')
            || Object.hasOwn(raw, 'jack_preview_of') || hasEffectiveMarker(raw) || !sameStat(initial, file.stat)
            || ambiguousKey || invalidRank || ['Status','status'].some(k => Object.hasOwn(raw, k) && typeof raw[k] !== 'string')) {
            throw Error('Library: selected Book Properties need review');
        }
    }
    const fm = resolveFrontmatter(raw), status = stringValue(fm.Status ?? '').trim();
    const patch = statusPatch(raw, value);
    let verify: (() => void) | undefined = value === 'Wishlist' ? () => checkWishlistStatus(app, file, raw) : undefined;
    verify?.();
    if (value === 'Wishlist' && status === value) return false;
    const position = Number(raw['Queue Position']);
    const allocatedTail = value === 'Queue' && (!occupiesBookQueue(status) || !Number.isFinite(position) || position <= 0);
    if (allocatedTail) {
        const {scanScopedBooks} = await import('./book-folder-scan');
        const scan = await scanScopedBooks(app.vault, scope, check, file);
        patch['Queue Position'] = scan.reserveQueuePosition();
        verify = scan.verify;
    } else if (marked && value === 'Queue') {
        // Normalizing the selected note's existing Queue spelling is not a new
        // allocation. Refuse a pre-existing conflicting rank before publishing.
        verify = await availableRank(app.vault, scope, file, position, check);
    }
    const {fm: native, body} = splitMediaFrontmatter(source);
    if (marked && body !== '') throw Error('Library: Book frontmatter boundary needs review');
    const edited = preserveMediaFrontmatter(source, {...(marked ? native : raw), ...patch}, body);
    const after = marked ? edited + before.slice(source.length) : edited;
    let permit: MarkedStatus | undefined;
    if (marked) {
        // The body has never been passed to a transformer. Check both literal
        // headers, the exact new boundary and every effective value in them.
        const afterHeader = markedBookHeader(after);
        if (afterHeader !== edited || after.slice(afterHeader.length) !== before.slice(source.length)) {
            throw Error('Library: Book frontmatter boundary needs review');
        }
        const next = readLiteralBookPeerHeader(edited);
        const expected = Object.fromEntries(Object.entries({...raw, ...patch}).filter(([, val]) => val !== undefined));
        if (hasEffectiveMarker(next) || Object.keys(expected).length !== Object.keys(next).length
            || Object.keys(expected).some(k => !Object.hasOwn(next, k) || !sameProperty(expected[k], next[k]))) {
            throw Error('Library: Book Properties did not match the status change');
        }
        const ids = new Set(bookProviderIdentities(resolveFrontmatter(raw)));
        const priorRank = occupiesBookQueue(status) && Number.isSafeInteger(position) ? position : undefined;
        const nextRank = value === 'Queue' ? Number(next['Queue Position']) : undefined;
        permit = {parent, initial, ids, priorRank, nextRank, allocatedTail};
    }
    const undo = await publishBook(app, scope, {file, path, before, after}, alive, verify, () => true, undefined, permit);
    return {undo, changed: after !== before};
}

async function publishBook(app: App, scope: BookFolderScope, replacement: BookReplacement, alive: () => boolean,
    verify: (() => void) | undefined, recoveryActive: () => boolean, finishDate?: {parent: TFile['parent']}, marked?: MarkedStatus): Promise<BookUndo> {
    const {vault} = app, {file, path, before, after} = replacement;
    const parentPath = path.slice(0, path.lastIndexOf('/'));
    const guarded = finishDate ?? marked;
    const guardEditor = marked ? (await import('./editor-write-guard')).editorsAgree : undefined;
    const checkEditor = (image: string) => {if (guardEditor && !guardEditor(app, file, image)) throw Error('Save your edits before changing this Book.');};
    const checkFile = () => {
        if (!isScopedBookPath(path, scope) || file.path !== path || vault.getFileByPath(path) !== file
            || guarded && (!guarded.parent || file.parent !== guarded.parent || file.parent.path !== parentPath
                || vault.getFolderByPath(parentPath) !== guarded.parent)) {
            throw new Error('Library: the Book moved or was replaced');
        }
    };
    const checkOriginal = () => { checkOriginalBookFolder(vault, scope); checkFile(); };
    const checkAlive = () => { if (!alive()) throw new Error('Library: Add Book is closed'); };
    const checkCurrent = () => { checkAlive(); checkCurrentBookFolder(vault, scope); checkFile(); };
    const read = async () => {
        checkOriginal();
        const stamp = guarded && {...file.stat};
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
        const previousIds = marked?.ids ?? bookIds(before), nextIds = marked?.ids ?? bookIds(after);
        if (marked && !sameStat(marked.initial, file.stat)) throw Error('Library: the Book changed; reopen the action');
        checkEditor(before);
        if (await read() !== before) throw new Error('Library: the Book changed; reopen the action');
        checkCurrent();
        if (before === after) {
            verify?.();
            checkCurrent();
            const unchanged = async () => {};
            return Object.assign(unchanged, {preflight: unchanged, rollback: unchanged});
        }

        let savedStat: TFile['stat'] | undefined;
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
            const verifyRank = marked?.priorRank !== undefined ? await availableRank(vault, scope, file, marked.priorRank, check) : undefined;
            const image = await read();
            if (savedStat && !sameStat(savedStat, file.stat)) throw Error('Library: newer Book edits prevent Undo');
            if (rollback && image === before) return;
            if (image !== after) throw new Error('Library: newer Book edits prevent Undo');
            await withNewBookIds(vault, scope, file, nextIds, previousIds, check, async verifyPeer => {
                let restoreOffered = false, compensating = false, confirmedCompensation = false;
                try {
                    const restored = await vault.process(file, current => {
                        verifyPeer();
                        verifyRank?.();
                        verify?.();
                        if (current !== after) throw new Error('Library: newer Book edits prevent Undo');
                        if (marked) check();
                        if (savedStat && !sameStat(savedStat, file.stat)) throw Error('Library: newer Book edits prevent Undo');
                        checkEditor(current);
                        restoreOffered = true;
                        return before;
                    });
                    const restoredStat = marked ? {...file.stat} : undefined;
                    if (!restoreOffered || restored !== before || await read() !== before) {
                        throw new Error('Library: Book Undo was not acknowledged');
                    }
                    verifyPeer();
                    if (marked?.priorRank !== undefined) {
                        // A changed, unrelated peer is not a reason to undo an Undo.
                        // Rescan the actual bytes to distinguish collision from uncertainty.
                        try {
                            const noCollision = await availableRank(vault, scope, file, marked.priorRank, check);
                            if (await read() !== before || !restoredStat || !sameStat(restoredStat, file.stat)) throw Error('Library: newer Book edits prevent Undo');
                            noCollision();
                        } catch (collision) {
                            if (!(collision instanceof BookRankCollision)) throw collision;
                            compensating = true;
                            let compensated = false;
                            const response = await vault.process(file, current => {
                                check();
                                if (current !== before || !restoredStat || !sameStat(restoredStat, file.stat)) throw Error('Library: newer Book edits prevent restoration');
                                checkEditor(current);
                                compensated = true;
                                return after;
                            });
                            const stamp = {...file.stat};
                            if (!compensated || response !== after || await read() !== after || !sameStat(stamp, file.stat)) {
                                throw Error('Library: Book compensation was not acknowledged');
                            }
                            check();
                            savedStat = stamp;
                            confirmedCompensation = true;
                            throw Object.assign(collision, {retryableUndo: true});
                        }
                    }
                } catch (error) {
                    if (confirmedCompensation || !restoreOffered || !compensating && await read().catch(() => undefined) === after) throw error; // expected: an unreadable result is treated as uncertain below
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
                    if (marked && !sameStat(marked.initial, file.stat)) throw Error('Library: the Book changed; reopen the action');
                    checkEditor(current);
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
            if (marked) savedStat = {...file.stat};
            try {
                if (await read() !== after) throw new Error('Library: the saved Book changed; check again');
                verifyPeer();
                if (marked?.nextRank !== undefined) {
                    verify?.(); // reject a changed reservation snapshot after acknowledgment
                    const noCollision = await availableRank(vault, scope, file, marked.nextRank, checkCurrent, marked.allocatedTail);
                    if (await read() !== after || !savedStat || !sameStat(savedStat, file.stat)) throw Error('Library: the saved Book changed; check again');
                    noCollision();
                    verify?.();
                }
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
                    if (marked?.priorRank !== undefined) (await availableRank(vault, scope, file, marked.priorRank, () => checkRestore()))();
                    if (marked) {checkEditor(after); if (savedStat && !sameStat(savedStat, file.stat)) throw Error('Library: newer Book edits prevent Undo');}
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
