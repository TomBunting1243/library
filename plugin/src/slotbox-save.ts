import {moveToTrash} from './trash';
import {MarkdownView, type App, type TFile} from 'obsidian';
import {isScopedBookNote} from './book-folder-scope';
import {readBookCandidateFrontmatter, readScopedBookBytes} from './book-folder-replacement';
import {bookUnavailable, folderUnavailable, HighlightError, sameHighlightFolder, type HighlightBook, type HighlightFolder} from './highlight-folder';
import {pathKey, validComponent} from './media-folders';
import {undoNotice} from './production-edits';
import {bookLinkState, pendingBookLink} from './slotbox-book-link';
import {earlierCopies, hasWrittenQuote, highlightsIn, isLocalQuoteKey, keyOf, keysInSlotboxNote, safeTitle, slotboxNoteText, type Highlight, type SlotboxIndex} from './slotbox-note';
import {hasTrackingSource, matchesRetainedWriteKind} from './tracking-write-retired';

const saving = new WeakMap<App, Set<string>>();
const collision = 'Another note has that title · choose another';
const saved = 'This highlight already has a note or is being saved · reopen the Book';
const review = 'Saved highlights changed · reopen the Book';
const indexing = 'Highlight links are still being indexed · reopen the Book';
const changed = 'That note or its folder changed · nothing removed';
export class HighlightPublicationError extends HighlightError {}

export function highlightDestination(folder: HighlightFolder, title: string): string | undefined {
    const name = title.trim();
    if (!name || safeTitle(name) !== name || !validComponent(name + '.md') || pathKey(name) === 'resume_session') return;
    return folder.path + '/' + name + '.md';
}

/** Guard the original handle, not whatever now occupies the name. Binary reads retain a BOM. */
async function verifyCreated(app: App, folder: HighlightFolder, path: string, file: TFile, bytes: string, active: () => boolean): Promise<() => void> {
    const {mtime, size} = file.stat;
    const current = () => active() && sameHighlightFolder(app, folder) && file.path === path && file.parent === folder.folder
        && app.vault.getFileByPath(path) === file && file.stat.mtime === mtime && file.stat.size === size;
    const check = () => {if (!current()) throw new HighlightError(changed);};
    check();
    if (await readScopedBookBytes(app.vault, file) !== bytes) throw new HighlightError(changed);
    return check;
}

/** Only a veto for a copy with no exact current passage. A pre-fix writer could
 * include continuation lines without the Note: marker. Require the same opening
 * and every current line (including literal Note: lines) in order. */
function possibleEarlierCopy(candidate: string, key: string): boolean {
    const lines = key.split('\n');
    let next = 0;
    for (const line of candidate.split('\n')) {
        const text = next === lines.length - 1 ? line.trimEnd() : line;
        if (text === lines[next]) {
            if (++next === lines.length) return true;
        } else if (!next) return false;
    }
    return false;
}

/** The sheet can be older than the links in the vault. Read only this Book's linked notes in
 * the chosen folder, then recheck their identities and stamps immediately before creation. */
async function reviewPassage(index: SlotboxIndex, book: HighlightBook, folder: HighlightFolder, key: string, check: () => void) {
    const {app} = index;
    const candidates = index.candidates(book, folder), local = isLocalQuoteKey(key), older = new Set<string>();
    const links: Array<{path: string; target: string; status: 'resolved' | 'other'}> = [];
    const files = [...candidates].map(([path, {file, provisional}]) => ({path, file, provisional, ...file.stat}));
    await Promise.all(files.map(async ({path, file, provisional}) => {
        if (provisional !== undefined) {
            if (provisional === key) throw new HighlightError(saved);
            return;
        }
        check();
        const text = await readScopedBookBytes(app.vault, file);
        check();
        const keys = keysInSlotboxNote(text, target => {
            if (!local) return app.metadataCache.getFirstLinkpathDest(target, path) === book.file;
            const status = bookLinkState(app, book.file, path, target);
            if (status === 'pending') throw new HighlightError(indexing);
            links.push({path, target, status});
            return status === 'resolved';
        });
        if (keys.has(key)) throw new HighlightError(saved);
        if (local) for (const candidate of keys) if (!isLocalQuoteKey(candidate) || candidate.includes('\n')) older.add(candidate);
    }));
    return (notes: readonly TFile[], content: string, passages: readonly Highlight[]) => {
        check();
        const current = index.candidates(book, folder);
        if (current.size !== files.length || files.some(({path, file, provisional, mtime, size}) => {
            const candidate = current.get(path);
            return candidate?.file !== file || candidate.provisional !== provisional || file.stat.mtime !== mtime || file.stat.size !== size;
        })) throw new HighlightError(review);
        if (older.size) {
            const copies = earlierCopies(content, passages), exact = new Set(passages.map(keyOf));
            for (const candidate of older) {
                if (copies.get(candidate)?.has(key)) throw new HighlightError(saved);
                if (!exact.has(candidate) && possibleEarlierCopy(candidate, key)) {
                    throw new HighlightError('An older margin may be part of the saved quote · check your notes');
                }
            }
        }
        if (local && notes.some(file => !current.has(file.path) && pendingBookLink(app, book.file, folder, file))) {
            throw new HighlightError(indexing);
        }
        // A short link can retarget without either file changing or a prose backlink disappearing.
        if (links.some(({path, target, status}) => bookLinkState(app, book.file, path, target) !== status)) throw new HighlightError(review);
        check();
    };
}

/** A highlight Save creates one file. Its preimage is absence, never a folder or a replacement. */
export async function saveSlotboxNote(app: App, file: TFile, highlight: Highlight, title: string, thought: string,
    index: SlotboxIndex, notice = undoNotice, canSave?: () => boolean): Promise<TFile> {
    const folder = index.folder();
    if (!folder || index.app !== app) throw new HighlightError(folderUnavailable);
    title = title.trim();
    const path = highlightDestination(folder, title);
    if (!path) throw new HighlightError('Choose a valid note title');
    const book = index.book(file), active = index.session();
    if (!book || /[#^[\]|]/u.test(book.path)) throw new HighlightError(bookUnavailable);
    const {mtime, size} = file.stat;
    const current = () => {
        try {return book.current() && file.stat.mtime === mtime && file.stat.size === size && canSave?.() !== false;}
        catch {return false;}
    };
    const check = () => {
        if (index.folder() !== folder) throw new HighlightError(folderUnavailable);
        if (!current()) throw new HighlightError(bookUnavailable);
    };
    check();
    const lock = pathKey(title), pending = saving.get(app) ?? new Set<string>();
    const key = keyOf(highlight), passage = JSON.stringify([folder.path, book.path, key]);
    if (pending.has(lock)) throw new HighlightError(collision);
    if (pending.has(passage)) throw new HighlightError(saved);
    saving.set(app, pending);
    pending.add(lock);
    pending.add(passage);
    try {
        const verifyPassage = await reviewPassage(index, book, folder, key, check);
        check();
        const content = await readScopedBookBytes(app.vault, file);
        check();
        const fm = readBookCandidateFrontmatter(content);
        if (!isScopedBookNote(fm) || !matchesRetainedWriteKind(fm, 'book')) throw new HighlightError(bookUnavailable);
        const passages = highlightsIn(content), found = passages.find(h => h.lineStart === highlight.lineStart);
        if (!found || found.lineEnd !== highlight.lineEnd || found.quote !== highlight.quote || found.readwise !== highlight.readwise) {
            throw new HighlightError('That highlight changed · reopen the Book');
        }
        const source = typeof fm.Title === 'string' || typeof fm.Title === 'number' ? String(fm.Title) : file.basename;
        const bytes = slotboxNoteText(book.path, source, found, thought);
        if (hasTrackingSource(bytes) || !hasWrittenQuote(bytes, book.path, key)) {
            throw new HighlightError('Check the Markdown in your thought · the quote would be hidden');
        }
        // Preserve the vault-wide basename guard, including unresolved aliases and case variants.
        if (app.vault.getAbstractFileByPath(path) || app.metadataCache.getFirstLinkpathDest(title, book.path)) throw new HighlightError(collision);
        const notes = app.vault.getMarkdownFiles();
        if (notes.some(other => pathKey(other.basename) === lock)) throw new HighlightError(collision);
        verifyPassage(notes, content, passages);
        let created: TFile;
        try {
            created = await app.vault.create(path, bytes);
            const recheck = await verifyCreated(app, folder, path, created, bytes, active);
            recheck();
        } catch {
            // A rejected create can already have published. Never retry or trash an unverified file.
            const message = 'Couldn’t verify the new note · check ' + path + ' before saving again';
            if (active()) index.invalidate();
            if (active()) notice(message);
            throw new HighlightPublicationError(message);
        }
        const unchanged = current() && index.folder() === folder;
        index.published(book, folder, created, key);
        if (!active()) throw new HighlightPublicationError('Created a note · check ' + path);
        notice(unchanged ? source + ' → ' + folder.path : 'Created ' + path + ' · check the source and folder', async () => {
            const recheck = await verifyCreated(app, folder, path, created, bytes, active);
            // Disk can lag a background editor. Check every pane after the last read.
            app.workspace.iterateAllLeaves(({view}) => {
                if (!(view instanceof MarkdownView) || view.file !== created || view.getMode() === 'preview') return;
                if (view.getMode() !== 'source' || view.editor.getValue() !== bytes || view.getViewData() !== bytes) {
                    throw new HighlightError(changed);
                }
            });
            recheck();
            const failed = () => new HighlightError('Couldn’t confirm Undo · check ' + path);
            try {await moveToTrash(app, created);}
            catch {throw failed();}
            finally {if (active()) index.invalidate();}
            if (!active() || app.vault.getFileByPath(path) === created) throw failed();
        }, 'Undo', {active});
        return created;
    } finally {
        pending.delete(lock);
        pending.delete(passage);
    }
}
