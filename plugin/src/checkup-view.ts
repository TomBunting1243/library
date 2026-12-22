import {projectGradePatch} from './title-grade-patch';
import {checkHubEditors} from './native-hub-write';
import {duplicateContent, redundantCheckupCopy} from './checkup-duplicate-safety';
import {moveToTrash} from './trash';
import {SettingGroup, setIcon, type App, type TFile} from 'obsidian';
import {MobileModal} from './mobile-sheet';
import {CHECKUP_RULES, checkRule, checkupGrade, checkupNote, duplicateKeys, holdsWords, repointed, type LinkSpan, type CheckNote, type CheckItem, type CheckupRule} from './checkup-model';
import type {HiddenStore} from './hidden-store';
import {openOneAtATime, type SheetStep, type Undo} from './one-at-a-time';
import {ProductionEdits, statusPatch, type ProductionPatch} from './production-edits';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {gradeOptions, whenRows, whenValid, type When} from './book-catchup-sheet';
import {displayDate} from './display-format';
import {reviewProse, tvToday} from './tv-writer';
import {quickNoteCalloutOf} from './note-callouts';
import type {ScreenshotWriter} from './game-screenshots-modal';
import {chooseArt, type ArtSources} from './art-chooser';
import {AttachmentChanged} from './attachment-ownership';
import {keepBom, sameNoteText} from './note-bom';
import type {BookFolderLogOptions} from './book-folder-log';
import {openBookFolderNote, readScopedBookBytes} from './book-folder-replacement';
import {captureBookFolderScope, checkBookProviderRestoreScope, checkCurrentBookFolder, checkOriginalBookFolder, isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {scanScopedBooks} from './book-folder-scan';
import {claimProviderIds} from './provider-id-claims';
import {bookProviderIdentities, comparableBookId} from './book-provider-identities';
import {resolveFrontmatter, resolveProperty} from './props';
import {isReservedHubPath} from './hub-ownership';
import {captureMediaEdit, roleOf, type MediaEditGuard} from './media-edit-scope';
import {LEGACY_MEDIA_FOLDERS, resolveMediaFolder, validComponent, type MediaFolderRevision} from './media-folders';

export interface CheckupDeps {
    notes(admitMedia: (file: TFile, fm: Record<string, unknown>, kind: string) => boolean): CheckNote[];
    sorted: HiddenStore;
    cover(file: TFile): string;
    artSources: ArtSources;
    bookFolder?: BookFolderLogOptions;
    watchMediaFolders?(listener: () => void): () => void;
}
export const CHECKUP_LABELS: Record<CheckupRule, string> = {
    'number-grade': 'Unrecognized rating', 'graded-unfinished': 'Unfinished titles with grades',
    duplicate: 'Possible duplicates', 'no-poster': 'Missing poster', 'no-banner': 'Missing banner',
};
const safePath = (path: string): boolean => !path.split('/').some(part => part.toLowerCase() === 'resume_session.md');
const string = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const dateOf = (note: CheckNote): string => string(note.fm['Date Completed']).slice(0, 10);
const itemKey = (item: CheckItem): string => item.rule + ':' + item.paths.join('|');

type CheckupBooks = {scope?: BookFolderScope; alive: () => boolean; readSelection?: () => MediaFolderRevision};
type MediaTarget = {file: TFile; check: MediaEditGuard};
type DuplicateEvidence = (bytes: ReadonlyMap<TFile, string>) => void;
type CheckupAdmission = {
    books: CheckupBooks; book: boolean; path: string; active?(): boolean; media?: ReadonlyMap<string, MediaTarget>;
    answer?: {note: CheckNote; rule: CheckupRule; evidence: string | null}; duplicateEvidence?: DuplicateEvidence;
};
type CheckupQueue = {notes: ReadonlyMap<string, CheckNote>; files: ReadonlyMap<string, TFile>; media: ReadonlyMap<string, MediaTarget>};
type BookCheckupScope = {scope: BookFolderScope; alive: () => boolean};

function checkupBooks(app: App, options: BookFolderLogOptions | undefined): CheckupBooks | undefined {
    if (!options) return undefined;
    let scope: BookFolderScope | undefined;
    try {scope = captureBookFolderScope(app.vault, options.readSelection);}
    catch { /* Until confirmed, omit Books and continue to show the other media. */ }
    return {scope, alive: options.alive, readSelection: options.readSelection};
}

function requireCheckupBooks(app: App, books: CheckupBooks): BookCheckupScope {
    if (!books.alive() || !books.scope) throw Error('Library: selected Books folder is unavailable');
    checkCurrentBookFolder(app.vault, books.scope);
    return {scope: books.scope, alive: books.alive};
}

function checkupHandle(app: App, file: TFile, path: string, alive?: () => boolean): void {
    if (alive?.() === false || file.path !== path || app.vault.getFileByPath(path) !== file) {
        throw Error('Library: the note moved or the action expired · reopen Checkup');
    }
}

function mediaTarget(app: App, file: TFile, read: () => MediaFolderRevision): MediaTarget {
    const {path} = file;
    const role = roleOf(path, app.metadataCache.getFileCache(file)?.frontmatter ?? {});
    const check = captureMediaEdit(app, file, () => {
        const {selection, revision} = read();
        return {selection: selection ?? {version: 1, paths: LEGACY_MEDIA_FOLDERS}, revision};
    });
    return {file, check: fresh => !!role && (!fresh || roleOf(path, fresh) === role) && safePath(path) && path.split('/').every(validComponent)
        && file.path === path && app.vault.getFileByPath(path) === file
        && !fresh?.jack_preview_of && !app.metadataCache.getFileCache(file)?.frontmatter?.jack_preview_of && check(fresh)};
}

const checkupFields = (text: string): Record<string, unknown> =>
    /^\uFEFF?---(?:\r?\n|$)/u.test(text) ? splitMediaFrontmatter(text).fm : {};
const sameStamp = (file: TFile, {mtime, ctime, size}: TFile['stat']): boolean =>
    file.stat.mtime === mtime && file.stat.ctime === ctime && file.stat.size === size;

function freshCheckupNote(file: TFile, kind: string, fields: Record<string, unknown>): CheckNote {
    const fm = resolveFrontmatter(fields);
    return checkupNote({path: file.path, kind, fm, title: string(fm.Title) || file.basename,
        hub: isReservedHubPath(file.path)});
}

const FINDING_FIELDS: Record<CheckupRule, readonly string[]> = {
    'number-grade': ['Rating'],
    'graded-unfinished': ['Rating', 'Status', 'Date Completed', 'Queue Position', 'Backlog Position'],
    'no-poster': ['Cover', 'poster_url', 'tmdb_id', 'Open Library Key', 'Google Books ID', 'Author'],
    'no-banner': ['Banner', 'banner_url', 'tmdb_id'],
    duplicate: [],
};

/** Compare what the card presented and the properties its answer depends on or replaces. */
function findingEvidence(note: CheckNote, rule: CheckupRule): string | null {
    const {fm} = note;
    try {
        const fields = FINDING_FIELDS[rule].map(key => resolveProperty(fm, key).present.map(spelling => [spelling, fm[spelling]]));
        const statusTags = rule === 'graded-unfinished' && Array.isArray(fm.tags)
            ? fm.tags.filter((tag: unknown) => typeof tag === 'string' && tag.startsWith('Status/')) : [];
        return JSON.stringify([note.title, note.year, fields, statusTags]);
    } catch {return null;}
}

function duplicateEvidence(notes: ReadonlyMap<string, CheckNote>, paths: ReadonlyMap<TFile, string>): DuplicateEvidence {
    const original = [...paths].map(([file, path]) => ({file, note: notes.get(path)!}));
    const keys = original.map(({note}) => duplicateKeys(note).sort());
    return bytes => {
        const fresh = original.map(({file, note}) => {
            const text = bytes.get(file);
            if (text === undefined || file.path !== note.path) throw Error('Library: the duplicate group changed · reopen Checkup');
            return freshCheckupNote(file, note.kind, checkupFields(text));
        });
        const groups = checkRule('duplicate', fresh, () => new Set());
        if (groups.length !== 1 || groups[0].paths.length !== paths.size
            || fresh.some((note, index) => JSON.stringify(duplicateKeys(note).sort()) !== JSON.stringify(keys[index]))) {
            throw Error('Library: the duplicate group changed · reopen Checkup');
        }
    };
}

function checkAnswer(app: App, file: TFile, path: string, admission?: CheckupAdmission, current?: string): void {
    checkupHandle(app, file, path, () => admission?.active?.() !== false && admission?.books.alive() !== false);
    const fm = current === undefined ? undefined : checkupFields(current);
    const target = admission?.media?.get(path);
    if (admission?.book) requireCheckupBooks(app, admission.books);
    else if (admission?.media && (target?.file !== file || !target.check(fm))) {
        throw Error('Library: the note or its collection changed · reopen Checkup');
    }
    if (fm && admission && isScopedBookNote(fm) !== admission.book) throw Error('Library: the kind changed · reopen Checkup');
    if (fm && admission?.answer) {
        const {note, rule, evidence} = admission.answer;
        const fresh = freshCheckupNote(file, note.kind, fm);
        if (evidence === null || findingEvidence(fresh, rule) !== evidence || !checkRule(rule, [fresh], () => new Set()).length) {
            throw Error('Library: this Checkup finding changed · reopen Checkup');
        }
    }
}

/** Use the exact replacement writer, retaining unrelated YAML lines as well as prose. */
export async function checkupEdit(app: App, edits: ProductionEdits, file: TFile, patch: ProductionPatch | ((fm: Record<string, unknown>) => ProductionPatch),
    label: string, admission?: CheckupAdmission): Promise<Undo> {
    const path = admission?.path ?? file.path;
    if (!safePath(path)) throw Error('Library: this note is excluded');
    const check = (current?: string) => checkAnswer(app, file, path, admission, current);
    check();
    const books = admission?.book ? requireCheckupBooks(app, admission.books) : undefined;
    const note = books ? await openBookFolderNote(app, file, path, books.scope, books.alive) : undefined;
    const exact = !!admission?.media;
    const before = note?.before ?? await (exact ? readScopedBookBytes(app.vault, file) : app.vault.read(file));
    check(before);
    const {fm, body} = splitMediaFrontmatter(before);
    let fields = typeof patch === 'function' ? patch(fm) : patch;
    // Checkup presents the resolved rating. Apply its explicit correction to the actual
    // raw spelling(s), never uncover or erase a second, different imported score.
    if (Object.keys(fields).length === 1 && Object.hasOwn(fields, 'Rating')) {
        const rating = resolveProperty(fm, 'Rating'), next = fields.Rating;
        if (rating.present.some(key => !Object.is(fm[key], rating.value))) throw Error('Library: conflicting rating properties');
        if (rating.present.length) fields = Object.fromEntries(rating.present.map(key => [key, next]));
    }
    const after = projectGradePatch(app, file.path, fm, fields, before, preserveMediaFrontmatter(before, {...fm, ...fields}, body));
    return note ? note.replace(after, () => check(before)) : edits.replace([{file, before, after: exact ? keepBom(before, after) : after, validate: check}],
        label, undefined, {guard: admission?.books.alive, exactText: exact});
}

/** One mark owns only its own bit; later marks on the same note survive its Undo. */
export async function checkupMark(sorted: HiddenStore, path: string, rule: CheckupRule, on: boolean): Promise<Undo> {
    const key = 'checkup:' + rule, before = sorted.keys(path).has(key);
    await sorted.set(path, key, on);
    return async () => {await sorted.set(path, key, before);};
}

/** The shell owns the sole toast/history entry, including the chooser's exact bytes and art cleanup. */
async function artAnswer(app: App, deps: CheckupDeps, note: CheckNote, file: TFile, step: SheetStep, role: 'poster' | 'banner', admission?: CheckupAdmission): Promise<Undo | null> {
    if (!admission) return chooseArt(app, file, note.kind, role, deps.artSources, step.edits, {returnUndo: true});
    checkAnswer(app, file, admission.path, admission);
    const books = admission.book ? requireCheckupBooks(app, admission.books) : undefined;
    const snapshot = books ? await openBookFolderNote(app, file, admission.path, books.scope, books.alive) : undefined;
    const exact = !!admission.media || !!snapshot;
    const read = () => exact ? readScopedBookBytes(app.vault, file) : app.vault.read(file);
    const before = snapshot?.before ?? await read();
    const check = (current?: string) => {
        try {
            checkAnswer(app, file, admission.path, admission, current);
            snapshot?.check();
        } catch (cause) {throw new AttachmentChanged(admission.path, cause);}
    };
    check(before);
    const verifyPreimage = async () => {
        check();
        const current = await read();
        check(current);
        if (current !== before) throw new AttachmentChanged(admission.path);
    };
    const sources: ArtSources = {
        readMediaFolders: deps.artSources.readMediaFolders,
        load: async (...args) => {
            await verifyPreimage();
            // The finding can depend on more than the provider identity.
            const cached = freshCheckupNote(file, note.kind, app.metadataCache.getFileCache(file)?.frontmatter ?? {});
            if (admission.answer && findingEvidence(cached, admission.answer.rule) !== admission.answer.evidence) {
                throw new AttachmentChanged(admission.path);
            }
            const options = await deps.artSources.load(...args);
            await verifyPreimage();
            return options;
        },
        fetch: async url => {
            await verifyPreimage();
            const bytes = await deps.artSources.fetch(url);
            await verifyPreimage();
            return bytes;
        },
    };
    return chooseArt(app, file, note.kind, role, sources, step.edits, {returnUndo: true, prepared: {
        before,
        check: () => check(before),
        replace: (after, label, checkImages) => snapshot
            ? snapshot.replace(after, () => {check(before); checkImages();})
            : step.edits.replace([{file, before, after: exact ? keepBom(before, after) : after, validate: current => {check(current); checkImages();}}],
                label, undefined, {guard: admission.books.alive, exactText: exact, pairedAttachment: true}),
    }});
}

export interface CheckupFacts {words: number; highlights: number; grade: string;}

export function checkupFacts(text: string): CheckupFacts {
    const {fm, body} = splitMediaFrontmatter(text), lines = body.split(/\r?\n/u);
    const personal: string[] = [], highlights: string[] = [];
    let section = '', level = 0, highlightLevel = 0;
    for (const line of lines) {
        const heading = /^(#{1,6})\s+(.+)$/u.exec(line);
        if (heading) {
            if (heading[1].length <= level) {section = ''; level = 0;}
            if (heading[1].length <= highlightLevel) highlightLevel = 0;
            if (heading[1].length === 2 && /^(?:(?:Series |Season )?Review|Notes|Quick note)$/iu.test(heading[2].trim())) {section = heading[2]; level = 2; continue;}
            if (/Highlight/iu.test(heading[2])) {highlightLevel = heading[1].length; continue;}
        }
        if (section) personal.push(line);
        if (highlightLevel && line.trim()) highlights.push(line);
    }
    personal.push(quickNoteCalloutOf(body)?.value ?? '', string(fm['Quick Note']));
    return {words: reviewProse(personal.join('\n')).match(/\S+/gu)?.length ?? 0, highlights: highlights.length, grade: checkupGrade(fm.Rating)};
}
type Replacement = {file: TFile; before: string; after: string};
type SavedNote = {file: TFile; path: string; before: string};
type LinkedReplacement = Replacement & {path: string};

const linksIn = (app: App, path: string): number => Object.values(app.metadataCache.resolvedLinks).reduce((total, links) => total + (links[path] ?? 0), 0);

/** The cache supplies destinations and token spans. Stale or unrepresentable spans refuse the whole action. */
export async function checkupLinkDocs(app: App, removed: readonly TFile[], kept: TFile,
    admit?: {path(path: string): void; file?(file: TFile): void; text(before: string, file: TFile): void}): Promise<LinkedReplacement[]> {
    const paths = new Set(removed.map(file => file.path)), docs: LinkedReplacement[] = [];
    const destination = (link: string, from: string) => app.metadataCache.getFirstLinkpathDest(link.split('#')[0], from)?.path;
    for (const [path, targets] of Object.entries(app.metadataCache.resolvedLinks)) {
        if (paths.has(path) || !removed.some(file => targets[file.path])) continue;
        if (!safePath(path)) throw Error('Library: an excluded note links here; open both to merge');
        admit?.path(path);
        const file = app.vault.getFileByPath(path);
        if (!file || file.path !== path || file.extension !== 'md') throw Error('Library: a linking note is unavailable');
        admit?.file?.(file);
        const before = await app.vault.read(file);
        checkupHandle(app, file, path);
        const cache = app.metadataCache.getFileCache(file);
        admit?.text(before, file);
        if (admit) checkHubEditors(app, file, before);
        if (!cache) throw Error('Library: links are still updating; check again');
        const spans: LinkSpan[] = [], seen = new Set<number>();
        for (const ref of [...cache.links ?? [], ...cache.embeds ?? []]) {
            if (!paths.has(destination(ref.link, path) ?? '')) continue;
            const {start, end} = ref.position;
            if (before.slice(start.offset, end.offset) !== ref.original) throw Error('Library: link positions changed; check again');
            if (!seen.has(start.offset)) spans.push({start: start.offset, end: end.offset, link: ref.link, alias: ref.displayText});
            seen.add(start.offset);
        }
        const front = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u.exec(before)?.[0] ?? '';
        for (const ref of cache.frontmatterLinks ?? []) {
            if (!paths.has(destination(ref.link, path) ?? '')) continue;
            // Cached property links lack positions. Accept only one literal,
            // quoted scalar on the named key, never a comment or substring.
            const at = front.indexOf(ref.original), end = at + ref.original.length;
            const line = front.slice(front.lastIndexOf('\n', at) + 1, front.indexOf('\n', end)).trimEnd();
            const pair = /^([\w -]+):[ \t]*(["'])(.*)\2$/u.exec(line);
            if (at < 0 || !/^!?\[\[/u.test(ref.original) || front.indexOf(ref.original, end) !== -1
                || !pair || pair[1] !== ref.key || pair[3] !== ref.original || seen.has(at)) {
                throw Error('Library: this property link needs a hand edit');
            }
            spans.push({start: at, end, link: ref.link, alias: ref.displayText});
            seen.add(at);
        }
        const expected = removed.reduce((total, other) => total + (targets[other.path] ?? 0), 0);
        if (spans.length !== expected) throw Error('Library: links are still updating; check again');
        const after = repointed(before, spans, kept.path.replace(/\.md$/u, ''));
        // Repointing a quoted property must also leave valid YAML.
        if (front) splitMediaFrontmatter(after);
        if (before !== after) docs.push({file, path, before, after});
    }
    return docs;
}

/** Same whole-document writer contract as screenshots. Library notes use the shell's writer; other backlinks use CAS. */
export function checkupLinkWriter(app: App, edits: ProductionEdits): ScreenshotWriter {
    return duplicateLinkWriter(app, edits);
}

function duplicateLinkWriter(app: App, edits: ProductionEdits, forward?: (doc: Replacement, current: string) => void): ScreenshotWriter {
    return {replace: async (docs, label, afterUndo) => {
        const paths = new Map(docs.map(doc => [doc.file, doc.file.path]));
        type Receipt = {doc: Replacement; before: string; after: string};
        const matches = (current: string, expected: string) => forward ? current === expected : sameNoteText(current, expected);
        const sameFile = (doc: Replacement) => doc.file.path === paths.get(doc.file) && app.vault.getFileByPath(doc.file.path) === doc.file;
        const valid = async (doc: Replacement, expected: string) => sameFile(doc) && matches(
            await (forward ? readScopedBookBytes(app.vault, doc.file) : app.vault.read(doc.file)), expected) && sameFile(doc);
        const uncertain = (paths: string[], errors: unknown[]) => withFeedback(Object.assign(
            new AggregateError(errors, 'Library: could not verify backlink recovery · check ' + paths.join(', ')),
            {hasPartialWrites: true, duplicateCleanup: true, uncertainPaths: paths}), 'Some links may have changed. Check these notes before continuing. ' + paths.join(', '));
        const swap = async (doc: Replacement, before: string, after: string, committed: (receipt: Receipt) => void, exact: boolean, validate = false) => {
            let offered: Receipt | undefined;
            try {
                await app.vault.process(doc.file, text => {
                    if (!sameFile(doc) || (exact ? text !== before : !matches(text, before))) throw Error('Library: the note changed; check again');
                    if (validate) forward?.(doc, text);
                    offered = {doc, before: text, after: exact ? after : keepBom(text, after)};
                    return offered.after;
                });
            } catch (cause) {
                if (!offered) throw cause;
                const path = paths.get(doc.file)!;
                // Classify lost acknowledgements from the original path and exact bytes.
                let observed: string | undefined;
                try {if (sameFile(doc)) observed = await app.vault.adapter.read(path);}
                catch (error) {throw uncertain([path], [cause, error]);}
                if (!sameFile(doc) || (observed !== offered.before && observed !== offered.after)) {
                    throw uncertain([path], [cause]);
                }
                if (observed === offered.after) committed(offered);
                throw cause;
            }
            if (offered) committed(offered);
        };
        const restore = async ({doc, before, after}: Receipt) => {
            let restored = false;
            try {await swap(doc, after, before, () => {restored = true;}, true);}
            catch (error) {if (!restored) throw error;}
        };
        const recover = async (done: Receipt[], cause: unknown, restoreLibrary?: Undo) => {
            const errors: unknown[] = [cause], failed = new Set<string>();
            for (const receipt of [...done].reverse()) {
                try {await restore(receipt);}
                catch (error) {errors.push(error); failed.add(paths.get(receipt.doc.file)!);}
            }
            try {await restoreLibrary?.();}
            catch (error) {errors.push(error); for (const doc of library) failed.add(paths.get(doc.file)!);}
            if (errors.length > 1) {
                if (cause instanceof Error && 'uncertainPaths' in cause && Array.isArray(cause.uncertainPaths)) {
                    for (const path of cause.uncertainPaths) if (typeof path === 'string') failed.add(path);
                }
                throw uncertain([...failed], errors);
            }
            throw cause;
        };
        for (const doc of docs) if (!safePath(doc.file.path) || !await valid(doc, doc.before)) throw Error('Library: a linking note changed; check again');
        const library = docs.filter(doc => doc.file.path.startsWith('Library/')), other = docs.filter(doc => !doc.file.path.startsWith('Library/'));
        let libraryUndo: Undo | undefined;
        const done: Receipt[] = [];
        try {
            if (library.length) libraryUndo = await edits.replace(forward ? library.map(doc => ({
                ...doc, validate: (current: string) => forward(doc, current),
            })) : library, label, undefined, forward ? {exactText: true} : undefined);
            for (const doc of other) await swap(doc, doc.before, doc.after, receipt => done.push(receipt), !!forward, true);
        } catch (error) {
            await recover(done, error, libraryUndo);
        }
        return async () => {
            for (const doc of docs) if (!await valid(doc, doc.after)) throw Error('Library: newer edits prevent Undo');
            const restored: Receipt[] = [];
            try {
                for (const {doc, before, after} of [...done].reverse()) {
                    await swap(doc, after, before, receipt => restored.push(receipt), true);
                }
                await libraryUndo?.();
            } catch (error) {await recover(restored, error);}
            afterUndo?.();
        };
    }};
}

/** Preflight every Book backlink before opening the first write. */
async function checkupBookLinks(app: App, docs: LinkedReplacement[], books: BookCheckupScope, exact?: readonly string[]) {
    const notes = await Promise.all(docs.map(async (doc, index) => {
        const note = await openBookFolderNote(app, doc.file, doc.path, books.scope, books.alive);
        if (exact ? note.before !== exact[index] : !sameNoteText(note.before, doc.before)) throw Error('Library: a linking note changed; check again');
        return {note, after: keepBom(note.before, doc.after)};
    }));
    const receipts: Array<Awaited<ReturnType<(typeof notes)[number]['note']['replace']>>> = [];
    const rollback = async (verifyRecreated?: () => void) => {
        const failures: unknown[] = [];
        for (const receipt of [...receipts].reverse()) {
            try {
                verifyRecreated?.();
                await receipt.rollback(verifyRecreated);
                verifyRecreated?.();
            } catch (error) {failures.push(error);}
        }
        if (failures.length) throw new AggregateError(failures, 'Library: some Books backlinks could not be restored');
    };
    return {
        publish: async (checkGroup: () => void) => {
            for (const {note, after} of notes) {
                try {receipts.push(await note.replace(after, checkGroup));}
                catch (error) {
                    try {await rollback();}
                    catch (failure) {throw new AggregateError([error, failure], 'Library: Books backlink save and recovery failed');}
                    throw error;
                }
            }
        },
        rollback,
        preflight: async () => {for (const receipt of receipts) await receipt.preflight();},
        undo: async (verifyRecreated: () => void) => {
            let restored = 0;
            for (const receipt of [...receipts].reverse()) {
                try {verifyRecreated(); await receipt(verifyRecreated); restored++; verifyRecreated();}
                catch (error) {
                    if (restored || (error instanceof Error && 'uncertainPaths' in error)) {
                        throw Object.assign(new Error('Library: some Books backlinks still need review', {cause: error}), {hasPartialWrites: true, duplicateCleanup: true});
                    }
                    throw error;
                }
            }
        },
    };
}

/** Confirmations finish before any writes. Undo preflights every destination and link postimage before creating files. */
export async function keepCheckupDuplicate(app: App, edits: ProductionEdits, kept: TFile, others: readonly TFile[], confirm: (file: TFile, links: number, paths: readonly string[]) => Promise<boolean>,
    admission?: CheckupAdmission, reviewed?: ReadonlyMap<TFile, string>): Promise<Undo | null> {
    const books = admission?.book ? requireCheckupBooks(app, admission.books) : undefined;
    const keptPath = admission?.path ?? kept.path, saved: SavedNote[] = [], confirmedPaths = new Map([kept, ...others].map(file => [file, file.path]));
    if (!others.length || new Set([kept, ...others]).size !== others.length + 1) throw Error('Library: the group changed; check again');
    const group = [kept, ...others];
    const readSelection = !books ? admission?.books.readSelection : undefined;
    const media = readSelection && (admission?.media ?? new Map(group.map(file => [file.path, mediaTarget(app, file, readSelection)])));
    if (!books && !media) throw Error('Library: collection unavailable · reopen Checkup');
    const originalParents = media && new Map(others.map(file => [file.path, {folder: file.parent, path: file.parent?.path}]));
    const remaining = new Set(group);
    const checkKept = () => checkupHandle(app, kept, keptPath, () => admission?.active?.() !== false && admission?.books.alive() !== false);
    const checkMember = (file: TFile, fm?: Record<string, unknown>) => {
        const path = confirmedPaths.get(file)!;
        const target = media?.get(path);
        if (!safePath(path) || (books ? !isScopedBookPath(path, books.scope)
            : target?.file !== file || !target.check(fm))) {
            throw Error('Library: the group changed; check again');
        }
        checkupHandle(app, file, path, admission?.books.alive);
    };
    const checkGroup = () => {
        checkKept();
        if (books) requireCheckupBooks(app, books);
        for (const file of remaining) checkMember(file);
    };
    const read = (file: TFile) => admission ? readScopedBookBytes(app.vault, file) : app.vault.read(file);
    const checkKind = (fm: Record<string, unknown>) => {
        if (admission && isScopedBookNote(fm) !== admission.book) {
            throw Error('Library: the group or a linking note changed · open both to merge');
        }
    };
    const readVerifiedGroup = async () => {
        const content = new Map<TFile, string>();
        for (const file of group) {
            checkGroup();
            const before = await read(file);
            const fm = checkupFields(before);
            checkKind(fm);
            checkMember(file, fm);
            checkHubEditors(app, file, before);
            content.set(file, before);
        }
        checkGroup();
        return content;
    };
    const links = new Map<TFile, MediaTarget>();
    const checkLinks = () => {
        for (const target of links.values()) if (!target.check()) throw Error('Library: a linking note moved or left its collection · reopen Checkup');
    };
    const checkForward = () => {checkGroup(); checkLinks();};
    const externalLink = (path: string) => withFeedback(
        Error('Other notes link to this title. Update those links before removing the duplicate. ' + path),
        'Other notes link to this title. Update those links before removing the duplicate. ' + path);
    const titleLink = (file: TFile, fm: Record<string, unknown>) => {
        if (!(fm.Type || fm.type) || !roleOf(file.path, fm) || isReservedHubPath(file.path)
            || (admission?.media && admission.media.get(file.path)?.file !== file)) throw externalLink(file.path);
    };
    const checkLinkText = (before: string, file: TFile) => {
        const fm = checkupFields(before);
        if (readSelection) titleLink(file, fm);
        checkKind(fm);
        if (readSelection && !links.get(file)?.check(fm)) {
            throw Error('Library: a linking note moved or left its collection · reopen Checkup');
        }
    };
    const linkAdmission = admission && {
        path: (path: string) => {
            checkGroup();
            if (books && !isScopedBookPath(path, books.scope)) throw externalLink(path);
        },
        file: (file: TFile) => {
            if (!readSelection) return;
            titleLink(file, app.metadataCache.getFileCache(file)?.frontmatter ?? {});
            if (!links.has(file)) {
                const target = mediaTarget(app, file, readSelection);
                if (!target.check()) throw externalLink(file.path);
                links.set(file, target);
            }
            checkLinks();
        },
        text: (before: string, file: TFile) => {checkGroup(); checkLinkText(before, file);},
    };
    checkGroup();
    const offered = await readVerifiedGroup();
    if (reviewed && group.some(file => offered.get(file) !== reviewed.get(file))) {
        throw Error('Library: the duplicate group changed · reopen Checkup');
    }
    admission?.duplicateEvidence?.(offered);
    const incoming = () => Object.entries(app.metadataCache.resolvedLinks)
        .filter(([path]) => !others.some(file => file.path === path))
        .map(([path, targets]) => ({path, counts: others.map(file => targets[file.path] ?? 0)}))
        .filter(row => row.counts.some(Boolean));
    const reviewedLinks = incoming();
    const verifyLinks = () => {
        if (JSON.stringify(incoming()) !== JSON.stringify(reviewedLinks)) {
            throw Error('Library: incoming links changed · reopen Checkup');
        }
    };
    const offeredLinks = await checkupLinkDocs(app, others, kept, linkAdmission);
    verifyLinks();
    const offeredCounts = others.map((_, i) => reviewedLinks.reduce((total, row) => total + row.counts[i], 0));
    const readLink = async (doc: LinkedReplacement) => {
        checkupHandle(app, doc.file, doc.path);
        const current = await read(doc.file);
        checkupHandle(app, doc.file, doc.path);
        return current;
    };
    const offeredBacklinks = await Promise.all(offeredLinks.map(readLink));
    if (offeredLinks.some((doc, i) => !sameNoteText(doc.before, offeredBacklinks[i]))) throw Error('Library: a linking note changed; check again');
    checkGroup();
    for (const [i, file] of others.entries()) {
        verifyLinks();
        const paths = reviewedLinks.filter(row => row.counts[i]).map(row => row.path);
        if (!await confirm(file, offeredCounts[i], paths)) return null;
        checkGroup();
    }
    const confirmed = await readVerifiedGroup();
    if (group.some(file => confirmed.get(file) !== offered.get(file))) {
        throw Error('Library: the duplicate group changed · reopen Checkup');
    }
    const keptBefore = confirmed?.get(kept) ?? await read(kept);
    const keptContent = duplicateContent(keptBefore);
    for (const file of others) {
        const before = confirmed?.get(file) ?? await read(file);
        if (holdsWords(checkupFacts(before))) throw Error('Library: the other note holds your words · open both to merge');
        if (!redundantCheckupCopy(duplicateContent(before), keptContent)) throw Error('Library: the other note has details to keep · open both to merge');
        saved.push({file, path: confirmedPaths.get(file)!, before});
    }
    const docs = await checkupLinkDocs(app, others, kept, linkAdmission);
    verifyLinks();
    if (offeredLinks.length !== docs.length
        || docs.some((doc, i) => doc.path !== offeredLinks[i].path || doc.file !== offeredLinks[i].file || doc.before !== offeredLinks[i].before || doc.after !== offeredLinks[i].after)) {
        throw Error('Library: incoming links changed · reopen Checkup');
    }
    for (const [i, doc] of docs.entries()) {
        if (await readLink(doc) !== offeredBacklinks[i]) throw Error('Library: a linking note changed · reopen Checkup');
    }
    const label = `${kept.basename.replace(/\s*\(\d{4}\)\s*$/u, '')} · kept, ${others.length} note${others.length === 1 ? '' : 's'} in Trash`;
    for (const doc of saved) {
        checkMember(doc.file);
        if (!sameNoteText(await read(doc.file), doc.before)) throw Error('Library: the group changed; check again');
    }
    checkGroup();
    // Keep the original claim keys and also guard equivalent ISBN-10 / ISBN-13 spellings.
    const restoreKeys = (fm: Record<string, unknown>) => bookProviderIdentities(fm).flatMap(id => [id, comparableBookId(id)]);
    const idsOf = (doc: SavedNote) => restoreKeys(resolveFrontmatter(splitMediaFrontmatter(doc.before).fm));
    const restoredIds = new Set(books ? saved.flatMap(idsOf) : []);
    const originalOwners = new Map<string, Set<TFile>>();
    if (books && restoredIds.size) {
        const scan = await scanScopedBooks(app.vault, books.scope, checkGroup);
        for (const row of scan.rows) for (const id of restoreKeys(row.frontmatter)) {
            if (!restoredIds.has(id)) continue;
            const peers = originalOwners.get(id) ?? new Set<TFile>();
            peers.add(row.file); originalOwners.set(id, peers);
        }
    }
    const bookLinks = books ? await checkupBookLinks(app, docs, books, offeredBacklinks) : undefined;
    checkForward();
    if (await read(kept) !== keptBefore) throw Error('Library: the kept note changed; check again');
    const linkEdits = media ? docs.map((doc, i) => ({
        ...doc, before: offeredBacklinks[i], after: keepBom(offeredBacklinks[i], doc.after),
    })) : docs;
    const keptEdit = linkEdits.find(doc => doc.file === kept);
    const expectedKept = keptEdit ? keepBom(keptBefore, keptEdit.after) : keptBefore;
    const plannedContent = duplicateContent(expectedKept);
    const expectedGroup = new Map(confirmed);
    expectedGroup.set(kept, expectedKept);
    admission?.duplicateEvidence?.(expectedGroup);
    const groupStamps = new Map<TFile, TFile['stat']>();
    if (media) for (const file of group) {
        checkMember(file);
        const stat = {...file.stat};
        if (await read(file) !== confirmed.get(file)) throw Error('Library: the group changed; check again');
        groupStamps.set(file, stat);
    }
    const linkStamps = new Map<TFile, TFile['stat']>();
    if (media) for (const doc of linkEdits) {
        const stat = {...doc.file.stat};
        if (await readLink(doc) !== doc.before) throw Error('Library: a linking note changed · reopen Checkup');
        linkStamps.set(doc.file, stat);
    }
    const checkBeforeFirstWrite = () => {
        verifyLinks();
        checkForward();
        for (const [file, stat] of groupStamps) if (!sameStamp(file, stat)) throw Error('Library: the group changed; check again');
        for (const [file, stat] of linkStamps) if (!sameStamp(file, stat)) throw Error('Library: a linking note changed · reopen Checkup');
    };
    checkBeforeFirstWrite();
    let startedLinks = false;
    const forwardLink = media ? (doc: Replacement, current: string) => {
        if (startedLinks) checkForward();
        else checkBeforeFirstWrite();
        checkHubEditors(app, doc.file, current);
        checkLinkText(current, doc.file);
        startedLinks = true;
    } : undefined;
    const undoLinks = !bookLinks && linkEdits.length ? await duplicateLinkWriter(app, edits, forwardLink).replace(linkEdits, label) as Undo : undefined;
    await bookLinks?.publish(checkGroup);
    const trashed: SavedNote[] = [];
    let trashInFlight: SavedNote | undefined;
    const recreate = async (notes: readonly SavedNote[]) => {
        const made: SavedNote[] = [];
        const removeRecreated = async ({file, path, before}: SavedNote) => {
            if (file.path === path && app.vault.getFileByPath(path) === file && await read(file) === before
                && file.path === path && app.vault.getFileByPath(path) === file) {
                checkHubEditors(app, file, before);
                await moveToTrash(app, file);
            }
        };
        const ids = new Set(books ? notes.flatMap(idsOf) : []);
        const release = books && ids.size ? claimProviderIds(app.vault, books.scope.path, ids) : undefined;
        const checkFolder = () => {
            if (originalParents) for (const {path} of notes) {
                const parent = originalParents.get(path);
                if (!parent?.folder || parent.path === undefined || parent.folder.path !== parent.path
                    || app.vault.getFolderByPath(parent.path) !== parent.folder) {
                    throw Error('Library: the original folder moved or was replaced · check ' + path);
                }
            }
            if (!books) return;
            checkOriginalBookFolder(app.vault, books.scope);
            if (ids.size) checkBookProviderRestoreScope(app.vault, books.scope);
        };
        const inspect = async () => {
            checkFolder();
            if (!books || !ids.size) return checkFolder;
            const scan = await scanScopedBooks(app.vault, books.scope, checkFolder);
            for (const row of scan.rows) for (const id of restoreKeys(row.frontmatter)) {
                const own = made.some(doc => doc.file === row.file && doc.path === row.path && doc.before === row.text);
                if (ids.has(id) && !own && !originalOwners.get(id)?.has(row.file)) {
                    throw Error('Library: another Book now has the provider ID · ' + row.path);
                }
            }
            scan.verify();
            return scan.verify;
        };
        const verifyRestored = async () => {
            const guards: Array<() => void> = [];
            for (const {file, path, before} of made) {
                const {mtime, ctime, size} = file.stat;
                const check = () => {
                    if (file.path !== path || app.vault.getFileByPath(path) !== file || file.stat.mtime !== mtime
                        || file.stat.ctime !== ctime || file.stat.size !== size) {
                        throw Object.assign(new Error('Library: recreated note changed · check ' + path), {hasPartialWrites: true, duplicateCleanup: true});
                    }
                };
                check();
                if (await read(file) !== before) {
                    throw Object.assign(new Error('Library: recreated note changed · check ' + path), {hasPartialWrites: true, duplicateCleanup: true});
                }
                check();
                guards.push(check);
            }
            const verify = () => {checkFolder(); for (const guard of guards) guard();};
            verify();
            return verify;
        };
        let creating: SavedNote | undefined;
        let verify = checkFolder;
        try {
            for (const doc of notes) {
                const verify = await inspect();
                verify();
                checkFolder();
                if (app.vault.getAbstractFileByPath(doc.path)) throw Error('Library: a note now has that name · ' + doc.path);
                creating = doc;
                const file = await app.vault.create(doc.path, doc.before);
                if (admission) {
                    checkFolder();
                    if (file.path !== doc.path || app.vault.getFileByPath(doc.path) !== file || await read(file) !== doc.before
                        || file.path !== doc.path || app.vault.getFileByPath(doc.path) !== file) {
                        throw Error('Library: recreated note changed · check ' + doc.path);
                    }
                    checkFolder();
                }
                made.push({file, path: doc.path, before: doc.before});
                creating = undefined;
            }
            if (made.length) {
                const verifyPeers = await inspect();
                if (admission) verify = await verifyRestored();
                verifyPeers();
                verify();
            }
        } catch (error) {
            if (admission && creating && app.vault.getAbstractFileByPath(creating.path)) {
                const completed = made.length ? ' · restored ' + made.map(doc => doc.path).join(', ') : '';
                throw Object.assign(new Error('Library: could not verify note restoration · check ' + creating.path + completed, {cause: error}),
                    {hasPartialWrites: true, duplicateCleanup: true});
            }
            if (!(error instanceof Error && 'hasPartialWrites' in error)) {
                for (const doc of made.reverse()) await removeRecreated(doc);
            }
            throw error;
        } finally {release?.();}
        return {verify, remove: async () => {for (const doc of made.reverse()) await removeRecreated(doc);}};
    };
    try {
        for (const doc of saved) {
            checkMember(doc.file);
            const stat = {...doc.file.stat};
            const current = await read(doc.file);
            if (admission ? current !== doc.before : !sameNoteText(current, doc.before)) throw Error('Library: the group changed; check again');
            if (!redundantCheckupCopy(duplicateContent(current), plannedContent)) throw Error('Library: the other note has details to keep · open both to merge');
            // Take the snapshot after any backlink edit Checkup made to the kept Book.
            checkKept();
            const keptStat = books || media ? {...kept.stat} : undefined;
            if (await read(kept) !== expectedKept) {
                throw Error('Library: the kept note changed; check again');
            }
            if (media) for (const link of linkEdits) {
                if (await readLink(link) !== link.after) throw Error('Library: a linking note changed · reopen Checkup');
            }
            if (admission?.duplicateEvidence) {
                // Include already-trashed members from their approved bytes. All remaining
                // members must still agree, including any backlink edit to the kept note.
                const evidence = new Map(expectedGroup), stamps = new Map<TFile, TFile['stat']>();
                for (const file of remaining) {
                    checkMember(file);
                    const stamp = {...file.stat}, text = await read(file);
                    checkMember(file, checkupFields(text));
                    if (text !== expectedGroup.get(file)) throw Error('Library: the duplicate group changed · reopen Checkup');
                    evidence.set(file, text);
                    stamps.set(file, stamp);
                }
                admission.duplicateEvidence(evidence);
                checkForward();
                for (const [file, stamp] of stamps) if (!sameStamp(file, stamp)) {
                    throw Error('Library: the duplicate group changed · reopen Checkup');
                }
            }
            if (books) requireCheckupBooks(app, books);
            checkKept();
            if (media) {
                if (trashed.length || startedLinks) checkForward();
                else checkBeforeFirstWrite();
                checkMember(doc.file, checkupFields(current));
            }
            if (keptStat && !sameStamp(kept, keptStat)) {
                throw Error('Library: the kept note changed; check again');
            }
            checkupHandle(app, doc.file, doc.path, admission?.books.alive);
            if (!sameStamp(doc.file, stat)) {
                throw Error('Library: the group changed; check again');
            }
            checkHubEditors(app, kept, expectedKept);
            checkHubEditors(app, doc.file, current);
            trashInFlight = doc;
            await moveToTrash(app, doc.file);
            if ((books || media) && app.vault.getAbstractFileByPath(doc.path)) {
                throw withFeedback(Error('Library: could not verify Trash · check ' + doc.path),
                    'Couldn’t confirm that ' + doc.path + ' moved to Trash. Check the note and Trash.');
            }
            trashed.push(doc);
            remaining.delete(doc.file);
            trashInFlight = undefined;
        }
    } catch (error) {
        const failures: unknown[] = [error];
        let verifyRecreated: (() => void) | undefined;
        try {
            const restored = await recreate(trashed);
            if (books && trashed.length) {
                restored.verify();
                verifyRecreated = restored.verify;
            }
        } catch (failure) {failures.push(failure);}
        const unconfirmedPath = (books || media) && trashInFlight && app.vault.getFileByPath(trashInFlight.path) !== trashInFlight.file
            ? trashInFlight.path : undefined;
        if (unconfirmedPath) failures.push(new Error('Library: could not confirm Trash · check ' + unconfirmedPath));
        if ((!books && !media) || failures.length === 1) {
            try {if (bookLinks) await bookLinks.rollback(verifyRecreated); else await undoLinks?.();} catch (failure) {failures.push(failure);}
        }
        if (failures.length > 1) {
            const detail = unconfirmedPath ? ' · check ' + unconfirmedPath : '';
            const failure = new AggregateError(failures, 'Library: duplicate cleanup could not fully restore its writes' + detail);
            if (books || media) Object.assign(failure, {hasPartialWrites: true, duplicateCleanup: true});
            throw withFeedback(failure, 'Couldn’t restore all changes. Check the notes, their links and Trash before continuing.'
                + (unconfirmedPath ? ' Check ' + unconfirmedPath : ''));
        }
        throw error;
    }
    return async () => {
        if (books && !books.alive()) throw Error('Library: the Book action expired');
        if (books) checkOriginalBookFolder(app.vault, books.scope);
        for (const doc of saved) if (app.vault.getAbstractFileByPath(doc.path)) throw Error(`Couldn’t bring ${doc.file.basename} back · a note has that name`);
        for (const doc of linkEdits) {
            const current = await readLink(doc);
            checkHubEditors(app, doc.file, current);
            if (media ? current !== doc.after : !sameNoteText(current, doc.after)) throw Error('Library: newer edits prevent Undo');
        }
        await bookLinks?.preflight();
        const restored = await recreate(saved);
        try {restored.verify(); if (bookLinks) await bookLinks.undo(restored.verify); else await undoLinks?.();}
        catch (error) {
            // If some backlinks were restored, leave their destinations present for manual recovery.
            if (!(error instanceof Error && 'hasPartialWrites' in error)) await restored.remove();
            throw error;
        }
    };
}

function restoreKeepFocus(modal: HTMLElement, keep: HTMLButtonElement): void {
    const doc = modal.ownerDocument, active = doc.activeElement;
    if (!keep.isConnected || !modal.contains(keep) || keep.matches(':disabled') || modal.inert || modal.parentElement?.inert
        || keep.closest('[hidden], [inert], [aria-hidden="true"], .library-sheet-suspended')
        || (active && active !== doc.body && active !== modal)
        || (typeof activeDocument !== 'undefined' && activeDocument !== doc)) return;
    const dialogs = doc.querySelectorAll('.modal, dialog[open], [role="dialog"][aria-modal="true"]');
    if (dialogs[dialogs.length - 1] === modal) keep.focus({preventScroll: true});
}

function confirmTrash(app: App, file: TFile, kept: TFile, count: number, paths: readonly string[]): Promise<boolean> {
    return new Promise(resolve => {
        class TrashConfirm extends MobileModal {
            private confirmed = false;
            private closing = false;
            close(): void {this.closing = true; super.close();}
            onOpen(): void {
                this.setTitle(this.modalEl.classList.contains('library-mobile-sheet') ? 'Move to Trash?' : `Move ${file.basename} to Trash?`);
                this.contentEl.createEl('p', {text: 'Keep ' + kept.path});
                this.contentEl.createEl('p', {text: 'Move ' + file.path + ' to Trash'});
                this.contentEl.createEl('p', {text: count === 0 ? 'No links need updating.'
                    : count === 1 ? '1 link will point to the kept note.' : `${count} links will point to the kept note.`});
                for (const path of paths) this.contentEl.createEl('p', {text: 'Update links in ' + path});
                const actions = this.contentEl.createDiv({cls: 'modal-button-container'});
                actions.createEl('button', {text: 'Cancel'}).addEventListener('click', () => this.close());
                // Spec's exact label uses the system destination's proper name.
                const trashLabel = 'Move to Trash';
                actions.createEl('button', {text: trashLabel, cls: 'mod-warning'}).addEventListener('click', () => {if (!this.closing) {this.confirmed = true; this.close();}});
                this.modalEl.addClass('library-checkup-trash-confirm', 'library-confirm-sheet');
            }
            onClose(): void {
                this.contentEl.empty();
                super.onClose();
                resolve(this.confirmed);
            }
        }
        new TrashConfirm(app).open();
    });
}

// Only Checkup can attach a path to user-facing feedback. Keep the writer's original error and recovery flags.
const checkupFeedback = new WeakMap<Error, string>();
function withFeedback<T extends Error>(error: T, message: string): T {
    checkupFeedback.set(error, message);
    return error;
}

function checkupFailure(error: unknown): string | undefined {
    if (!(error instanceof Error)) return;
    const feedback = checkupFeedback.get(error);
    if (feedback) return feedback;
    if ('hasPartialWrites' in error || 'uncertainPaths' in error) return;
    switch (error.message) {
        case 'Library: selected Books folder is unavailable':
            return 'Can’t access the Books folder. Check your folder choice in Library settings.';
        case 'Library: selected Books folder moved or was replaced':
            return 'The Books folder moved or was replaced. Check your folder choice in Library settings.';
        case 'Library: selected Books folder settings changed':
            return 'Your Books folder settings changed. Reopen Checkup.';
        case 'Library: the note moved or the action expired · reopen Checkup':
            return 'The note moved or this action expired. Reopen Checkup.';
        case 'Library: the note or its collection changed · reopen Checkup':
            return 'The note or its collection changed. Reopen Checkup.';
        case 'Library: the kind changed · reopen Checkup':
            return 'The type of title changed. Reopen Checkup.';
        case 'Library: this Checkup finding changed · reopen Checkup':
        case 'Library: the note changed; check again':
            return 'The note changed. Reopen Checkup to review it.';
        case 'Library: the duplicate group changed · reopen Checkup':
        case 'Library: the group changed; check again':
        case 'Library: the kept note changed; check again':
            return 'The notes in this group changed. Reopen Checkup to compare them again.';
        case 'Library: the note has newer editor changes':
            return 'An open note has newer edits. Save them, then reopen Checkup.';
        case 'Library: conflicting rating properties':
            return 'Rating and rating disagree. Check both properties before changing the grade.';
        case 'Media frontmatter unavailable':
        case 'Media frontmatter needs review':
            return 'Check the properties in these notes, then reopen Checkup.';
        case 'Library: collection unavailable · reopen Checkup':
            return 'Can’t access this collection. Check its folder in Library settings.';
        case 'Library: links are still updating; check again':
            return 'Obsidian is still updating links. Reopen Checkup when it finishes.';
        case 'Library: link positions changed; check again':
        case 'Library: incoming links changed · reopen Checkup':
        case 'Library: a linking note changed; check again':
        case 'Library: a linking note changed · reopen Checkup':
        case 'Library: the group or a linking note changed · open both to merge':
            return 'The notes or their links changed. Reopen Checkup to review them.';
        case 'Library: a linking note is unavailable':
        case 'Library: a linking note moved or left its collection · reopen Checkup':
            return 'Can’t verify a note that links here. Check the incoming links before removing a duplicate.';
        case 'Library: an excluded note links here; open both to merge':
        case 'Library: this property link needs a hand edit':
            return 'Checkup can’t update every link. Update the links manually before removing a duplicate.';
        case 'Library: the other note holds your words · open both to merge':
            return 'Another note has writing, highlights or a grade. Open the notes to merge them manually.';
        case 'Library: the other note has details to keep · open both to merge':
            return 'Another note has details to keep. Open the notes to merge them manually.';
        case 'Library: Books backlink save and recovery failed':
            return 'Some links may have changed. Check your book notes and their links before continuing.';
        case 'Library: the Book moved or was replaced':
            return 'The book moved or was replaced. Reopen Checkup.';
        case 'Library: the Book changed; reopen the action':
        case 'Library: the Book changed · choose it again':
        case 'Library: the Book changed during verification':
            return 'The book changed. Review the note and reopen Checkup.';
        default:
            return undefined;
    }
}

export class CheckupLedger extends MobileModal {
    private stops: Array<() => void> = [];
    constructor(app: App, private readonly deps: CheckupDeps) {super(app);}
    onOpen(): void {
        this.modalEl.addClasses(['library-ui', 'library-checkup']); this.setTitle('Checkup');
        this.contentEl.addClass('library-finish-group');
        this.stops.push(this.deps.sorted.subscribe(() => this.draw()));
        // A settings reload publishes marks before the folder scope becomes readable again.
        if (this.deps.watchMediaFolders) {
            const stop = this.deps.watchMediaFolders(() => queueMicrotask(() => {
                if (this.stops.includes(stop)) this.draw();
            }));
            this.stops.push(stop);
        }
        const changed = this.app.metadataCache.on('changed', () => this.draw()), resolved = this.app.metadataCache.on('resolved', () => this.draw());
        this.stops.push(() => this.app.metadataCache.offref(changed), () => this.app.metadataCache.offref(resolved));
        const observer = new MutationObserver(records => {
            if (records.some(record => [...record.removedNodes].some(node => node.instanceOf(HTMLElement) && (node.matches('.modal-container') || !!node.querySelector('.library-checkup-queue'))))) this.draw();
        });
        observer.observe(this.modalEl.ownerDocument.body, {childList: true});
        this.stops.push(() => observer.disconnect()); this.draw();
    }
    onClose(): void {for (const stop of this.stops.splice(0)) stop(); this.contentEl.empty();}
    private reviewItems(notes: CheckNote[]): CheckItem[] {
        const out: CheckItem[] = [];
        for (const rule of CHECKUP_RULES) {
            const paths = new Set(notes.filter(note => this.deps.sorted.keys(note.path).has('checkup:' + rule)).map(note => note.path));
            if (rule === 'duplicate' && paths.size) {
                try {
                    for (const item of checkRule(rule, notes, () => new Set())) if (item.paths.some(path => paths.has(path))) {
                        out.push({...item, paths: item.paths.filter(path => paths.has(path))});
                        for (const path of item.paths) paths.delete(path);
                    }
                } catch { /* A failed rule still lets each marked note be brought back. */ }
            }
            for (const path of paths) out.push({rule, paths: [path]});
        }
        return out;
    }
    private draw(): void {
        const root = this.contentEl; root.empty();
        const books = checkupBooks(this.app, this.deps.bookFolder);
        const media = new Map<string, MediaTarget>();
        const notes = this.deps.notes((file, fm, kind) => {
            const read = books?.readSelection;
            if (!read || fm.jack_preview_of) return false;
            const medium = kind === 'movie' || kind === 'game' ? kind : 'tv';
            try {
                const folder = resolveMediaFolder(this.app.vault, medium, read().selection);
                if (!('folder' in folder) || !file.path.startsWith(folder.path + '/')) return false;
            } catch {return false;}
            const target = mediaTarget(this.app, file, read);
            if (!target.check(fm)) return false;
            media.set(file.path, target);
            return true;
        }).filter(note => !note.hub && !isReservedHubPath(note.path) && safePath(note.path)
            && (!books || note.kind !== 'book' || !!books.scope && isScopedBookPath(note.path, books.scope)));
        const files = new Map<string, TFile>();
        for (const note of notes) {
            const file = media.get(note.path)?.file ?? this.app.vault.getFileByPath(note.path);
            if (file?.path === note.path) files.set(note.path, file);
        }
        const queue = {notes: new Map(notes.map(note => [note.path, note])), files, media};
        const start = performance.now();
        const checked = CHECKUP_RULES.map(rule => {
            try {return {rule, items: checkRule(rule, notes, path => this.deps.sorted.keys(path))};}
            catch {return {rule, items: null};}
        });
        this.modalEl.dataset.modelMs = String(performance.now() - start);
        const group = new SettingGroup(root); let rows = 0;
        const incomplete = new Set<string>();
        if (books?.readSelection) {
            try {
                const {selection} = books.readSelection();
                for (const medium of ['movie', 'tv', 'book', 'game'] as const) {
                    const folder = resolveMediaFolder(this.app.vault, medium, selection);
                    // Older settings discover only the standard folders that actually exist.
                    if (!('folder' in folder) && (folder.problem === 'unassigned'
                        || selection === undefined && folder.problem === 'unavailable')) continue;
                    if (!('folder' in folder) || medium === 'book' && !books.scope) incomplete.add(folder.path || medium);
                }
            } catch {incomplete.add('media folders');}
        }
        for (const path of incomplete) {
            rows++;
            group.addSetting(setting => {setting.settingEl.createSpan({cls: 'library-checkup-error', text: 'Couldn’t check ' + path + '. Check your folder choices in Library settings.'});});
        }
        for (const {rule, items} of checked) {
            if (!items) {
                rows++; group.addSetting(setting => {setting.setName(CHECKUP_LABELS[rule]); setting.controlEl.createSpan({cls: 'library-checkup-error', text: 'Couldn’t run this check. Close and reopen this window.'});}); continue;
            }
            if (!items.length) continue;
            rows++;
            group.addSetting(setting => {
                setting.setName(CHECKUP_LABELS[rule]); setting.settingEl.dataset.rule = rule;
                setting.controlEl.createSpan({cls: 'library-checkup-count', text: String(items.length)});
                setIcon(setting.controlEl.createSpan({cls: 'library-checkup-chevron', attr: {'aria-hidden': 'true'}}), 'chevron-right');
                setting.settingEl.setAttr('role', 'button'); setting.settingEl.tabIndex = 0;
                const open = () => this.queue(rule, items, books, queue);
                setting.settingEl.addEventListener('click', open);
                setting.settingEl.addEventListener('keydown', event => {if (event.key === 'Enter' || event.key === ' ') {event.preventDefault(); open();}});
            });
        }
        const marked = this.reviewItems(notes);
        if (!rows) {
            group.listEl.remove(); const empty = root.createDiv({cls: 'library-checkup-empty'});
            if (!notes.length) {empty.createSpan({text: 'No titles to check'}); return;}
            setIcon(empty.createSpan({attr: {'aria-hidden': 'true'}}), 'circle-check');
            empty.createSpan({text: marked.length ? 'Nothing needs attention' : 'All clear'});
        }
        if (marked.length) {
            const quiet = root.createDiv({cls: 'library-checkup-quiet'});
            quiet.createSpan({text: `${marked.length} marked not a problem · `});
            quiet.createEl('button', {text: 'Review', attr: {type: 'button'}}).addEventListener('click', () => this.queue('review', marked, books, queue));
        }
    }
    private queue(rule: CheckupRule | 'review', items: CheckItem[], books: CheckupBooks | undefined, queue: CheckupQueue): void {
        openOneAtATime(this.app, {
            heading: rule === 'review' ? 'Marked not a problem' : CHECKUP_LABELS[rule], modalClass: 'library-checkup-queue', items, key: itemKey, failureMessage: checkupFailure,
            identity: item => {
                const note = queue.notes.get(item.paths[0])!, file = queue.files.get(note.path);
                const meta = item.rule === 'number-grade' ? `Current rating · ${string(note.fm.Rating)}`
                    : item.rule === 'graded-unfinished' ? [checkupGrade(note.fm.Rating), string(note.fm.Status), displayDate(dateOf(note))].filter(Boolean).join(' · ')
                    : item.rule === 'duplicate' ? item.paths.length === 1 ? '1 note' : `${item.paths.length} notes` : CHECKUP_LABELS[item.rule];
                const sameFile = file?.path === note.path && this.app.vault.getFileByPath(note.path) === file;
                return {title: note.title, year: note.year, meta, image: sameFile ? this.deps.cover(file) : '', icon: note.kind === 'book' ? 'book-open' : note.kind === 'game' ? 'gamepad-2' : 'film'};
            },
            render: (item, body, step) => this.renderItem(item, body, step, rule === 'review', books, queue), doneText: 'End of list',
        });
    }
    private renderItem(item: CheckItem, body: HTMLElement, step: SheetStep, review: boolean, books: CheckupBooks | undefined, queue: CheckupQueue): void {
        body.addClass('library-finish-group');
        const note = queue.notes.get(item.paths[0])!, file = queue.files.get(note.path);
        if (!file) {step.setError('Couldn’t find this note. Reopen Checkup.'); step.footer([{text: 'Skip', run: () => step.skip()}]); return;}
        const admission: CheckupAdmission | undefined = books && {books, book: note.kind === 'book', path: note.path,
            active: () => step.alive(), media: books.readSelection && queue.media,
            answer: {note, rule: item.rule, evidence: findingEvidence(note, item.rule)}};
        const check = () => checkAnswer(this.app, file, note.path, admission);
        const allow = () => {
            try {check(); return true;}
            catch (error) {step.setError(checkupFailure(error) ?? 'Couldn’t check this note. Reopen Checkup.'); return false;}
        };
        if (!allow()) {step.footer([{text: 'Skip', run: () => step.skip()}]); return;}
        const mark = (on: boolean) => {
            if (!allow()) return;
            step.commit(`${note.title} · ${on ? 'not a problem' : 'brought back'}`, item.paths.map(path => () => checkupMark(this.deps.sorted, path, item.rule, on)));
        };
        if (review) {step.footer([{text: 'Bring back', cta: true, run: () => mark(false)}, {text: 'Skip', run: () => step.skip()}]); return;}
        const base = [{text: 'Not a problem', run: () => mark(true)}, {text: 'Skip', run: () => step.skip()}];
        if (item.rule !== 'duplicate' && note.kind !== 'book' && !note.path.startsWith('Library/')) {
            body.createEl('p', {text: 'Open the note to fix this issue manually.'});
            body.createEl('p', {text: note.path});
            step.footer([...base, {text: 'Open note', cta: true, run: () => {
                if (allow()) void this.app.workspace.openLinkText(note.path, '', 'tab');
            }}]);
            return;
        }
        const write = (patch: ProductionPatch, word: string) => {
            const label = `${note.title} · ${word}`;
            step.commit(label, [() => checkupEdit(this.app, step.edits, file, patch, label, admission)]);
        };
        if (item.rule === 'number-grade') {
            let grade = '';
            const footer = () => step.footer([...base, {text: grade ? 'Save grade' : 'Clear rating', cta: true, run: () => write({Rating: grade || undefined}, grade ? 'graded ' + grade : 'rating cleared')}]);
            new SettingGroup(body).addSetting(setting => {setting.setName('Grade').addDropdown(dropdown => {
                for (const [value, label] of gradeOptions()) dropdown.addOption(value, label);
                dropdown.setValue('').onChange(value => {grade = value; footer();});
            });}); footer();
        } else if (item.rule === 'graded-unfinished') {
            const date = dateOf(note), when: When = {mode: date.length === 7 ? 'month' : date ? 'day' : 'unknown', value: date};
            let finish: HTMLButtonElement | undefined;
            const changed = () => {if (finish) finish.disabled = !whenValid(when, tvToday());};
            if (!date) whenRows(new SettingGroup(body), when, {modes: [['day', 'On a day'], ['month', 'In a month'], ['unknown', 'Don’t remember']], today: tvToday(), changed});
            [, , finish] = step.footer([
                base[0], {text: 'Clear grade', run: () => write({Rating: undefined}, 'grade cleared')},
                {text: 'Mark finished', cta: true, run: () => {
                    if (!whenValid(when, tvToday())) {step.setError('Choose a date no later than today.'); return;}
                    const label = `${note.title} · ${note.kind === 'movie' ? 'Watched' : 'Finished'}`;
                    step.commit(label, [() => checkupEdit(this.app, step.edits, file, fm => ({
                        ...statusPatch(fm, 'Completed'),
                        'Date Completed': string(fm['Date Completed']) ? fm['Date Completed'] as string : when.value || undefined,
                    }), label, admission)]);
                }},
            ]); changed();
        } else if (item.rule === 'no-poster' || item.rule === 'no-banner') {
            const role = item.rule === 'no-banner' ? 'banner' : 'poster';
            step.footer([...base, {text: role === 'poster' ? 'Find poster…' : 'Find banner…', cta: true, run: () => step.attempt(`${note.title} · ${role} changed`, () => artAnswer(this.app, this.deps, note, file, step, role, admission))}]);
        } else {
            this.duplicates(item, body, step, books, queue); step.footer(base);
        }
    }
    private duplicates(item: CheckItem, body: HTMLElement, step: SheetStep, books: CheckupBooks | undefined, queue: CheckupQueue): void {
        const cards = body.createDiv({cls: 'library-checkup-compare'});
        const files = item.paths.map(path => queue.files.get(path));
        if (files.some(file => !file)) {step.setError('Couldn’t find this note. Reopen Checkup.'); return;}
        const group = files as TFile[], paths = new Map(group.map((file, i) => [file, item.paths[i]]));
        const book = queue.notes.get(item.paths[0])?.kind === 'book';
        const evidence = duplicateEvidence(queue.notes, paths);
        const scoped = books && (book || !!books.readSelection);
        const check = (file: TFile, fm?: Record<string, unknown>) => {
            const path = paths.get(file)!;
            checkupHandle(this.app, file, path, () => step.alive() && books?.alive() !== false);
            if (fm && book && !isScopedBookNote(fm)) throw Error('Library: the duplicate group changed · reopen Checkup');
            if (books && book) {
                const scope = requireCheckupBooks(this.app, books).scope;
                if (!isScopedBookPath(path, scope)) throw Error('Library: the duplicate group changed · reopen Checkup');
            } else if (scoped) {
                const target = queue.media.get(path);
                if (target?.file !== file || !target.check(fm)) throw Error('Library: the duplicate group changed · reopen Checkup');
            }
        };
        void Promise.all(group.map(async file => {
            check(file);
            return {file, text: await (scoped ? readScopedBookBytes(this.app.vault, file) : this.app.vault.read(file))};
        })).then(docs => {
            if (!cards.isConnected) return;
            for (const {file, text} of docs) {
                check(file, checkupFields(text));
                checkHubEditors(this.app, file, text);
            }
            const reviewed = new Map(docs.map(doc => [doc.file, doc.text]));
            evidence(reviewed);
            const content = docs.map(doc => duplicateContent(doc.text));
            const facts = docs.map(doc => checkupFacts(doc.text)); let busy = false;
            for (const [i, {file}] of docs.entries()) {
                const card = cards.createDiv({cls: 'library-checkup-card', attr: {'data-path': file.path}}), {fm} = content[i];
                const open = card.createEl('button', {cls: 'library-checkup-folder', attr: {'aria-label': 'Open ' + file.path}});
                const nameAt = file.path.lastIndexOf('/') + 1;
                open.createSpan({text: file.path.slice(0, nameAt)});
                open.createEl('strong', {text: file.path.slice(nameAt)});
                open.addEventListener('click', () => {void this.app.workspace.openLinkText(file.path, '', 'tab');});
                const rows = [['Status', string(fm.Status) || '–'], ['Grade', string(fm.Rating) || '–'], ['Finished', displayDate(string(fm['Date Completed'])).replace(/ \d{2}(\d{2})$/u, " '$1") || '–'], ['Word count', String(facts[i].words)], ['Highlight lines', String(facts[i].highlights)], ['Incoming links', String(linksIn(this.app, file.path))]];
                const list = card.createEl('dl');
                for (const [name, value] of rows) {list.createEl('dt', {text: name}); list.createEl('dd', {text: value});}
                if (facts.some((fact, j) => j !== i && holdsWords(fact))) card.createDiv({cls: 'library-checkup-protected', text: 'Another note has writing, highlights or a grade. Open the notes to merge them manually.'});
                else if (content.some((copy, j) => j !== i && !redundantCheckupCopy(copy, content[i]))) {
                    card.createDiv({cls: 'library-checkup-protected', text: 'Another note has details to keep. Open the notes to merge them manually.'});
                }
                else card.createEl('button', {text: 'Keep this note…', cls: 'library-checkup-keep',
                    attr: {'aria-label': 'Keep ' + file.path + '…'}}).addEventListener('click', event => {
                    if (busy || !step.alive()) return;
                    const keep = event.currentTarget as HTMLButtonElement;
                    const modal = keep.closest<HTMLElement>('.modal');
                    if (!modal || !keep.isConnected) return;
                    busy = true;
                    const buttons = modal.querySelectorAll<HTMLButtonElement>('button:enabled');
                    for (const button of buttons) button.disabled = true;
                    const path = paths.get(file)!;
                    const label = `${queue.notes.get(path)!.title} · kept, ${group.length - 1} note${group.length === 2 ? '' : 's'} in Trash`;
                    step.attempt(label, async () => {
                        let result: Undo | null;
                        try {
                            for (const member of group) check(member);
                            result = await keepCheckupDuplicate(this.app, step.edits, file, group.filter(other => other !== file),
                                (other, count, paths) => confirmTrash(this.app, other, file, count, paths),
                                books && {books, book, path, active: () => step.alive(), media: queue.media, duplicateEvidence: evidence}, reviewed);
                        }
                        finally {busy = false; for (const button of buttons) button.disabled = false;}
                        // Native restoration ran while Keep was still disabled.
                        if (result === null && step.alive()) restoreKeepFocus(modal, keep);
                        return result;
                    });
                });
            }
        }).catch((error: unknown) => step.setError(checkupFailure(error) ?? 'Couldn’t compare these notes. Check that you can open them, then reopen Checkup.'));
    }
}

export function openCheckup(app: App, deps: CheckupDeps): void {new CheckupLedger(app, deps).open();}
