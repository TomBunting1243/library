import {creationPostersEnabled, creationPosterPeers, stageCreationPoster, type CreationPosterReceipt} from './creation-poster';
import {editorsAgree, UNSAVED_EDITOR} from './editor-write-guard';
import {NoteFeedback} from './undo-feedback';
import {requireTitlePath} from './hub-ownership';
import {moveToTrash} from './trash';
import {TFile, normalizePath, parseYaml, stringifyYaml} from 'obsidian';
import {showToast, type ToastAction, type ToastHost} from './undo-toast';
import {keepBom, sameNoteText, withoutBom} from './note-bom';
import type {App, Vault} from 'obsidian';
import {canonicalNotePath} from './command-context';
import type {Json} from './providers/types';
import {propertyRegistry} from './property-registry';
import {
    assertGameCreationScope, checkCurrentGameScope, checkOriginalGameRoot, type GameCreationScope,
    assertMovieCreationScope, checkCurrentMovieScope, checkOriginalMovieRoot, pathKey, validComponent, type MovieCreationScope,
} from './media-folders';
import {isScopedMovieChild, isScopedMovieNote, scopedMovieProviderIds} from './movie-note-eligibility';
import {assertBookFolderScope, checkCurrentBookFolder, checkOriginalBookFolder, isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {claimProviderIds} from './provider-id-claims';
import {assertWishlistDestination} from './wishlist';
import {readScopedBookBytes} from './scoped-book-bytes';
import {resolveFrontmatter} from './props';
import {bookProviderIdentities, comparableBookId} from './book-provider-identities';
import {explicitManualBookAddProof, ordinaryBookAddPeerProof} from './book-folder-scan';
import {isGameCreateDestination, isScopedGameCreationCandidate, isScopedGameNote, scopedGameProviderId} from './game-note-eligibility';
export type {MovieCreationScope} from './media-folders';
const PREVIEW = 'Projects/Library System/';
export type FrontmatterPatch = Record<string, Json | undefined>;
export interface WriteOptions {approved?: boolean; dryRun?: boolean; expectedContent?: string; label?: string; guard?: () => boolean;}
export type WriteOp = WriteOptions & ({kind: 'frontmatter'; file: TFile; patch: FrontmatterPatch} | {kind: 'create'; path: string; content: string; verifyPlaylists?: () => Promise<void>; posterUrl?: string} | {kind: 'process'; file: TFile; process: (current: string) => string});
export interface WriteResult {id: string; path: string; kind: WriteOp['kind']; status: 'dry-run' | 'written' | 'unchanged'; before: string | null; after: string; undoable: boolean;}
export interface QueueNotice {hide?(): void;setMessage?(content:string|DocumentFragment):void;done?(text?:string):void;host?:ToastHost;}
/** An undone write's toast says so in place; a host without that (a test double) just closes. */
const settle = (notice?: QueueNotice) => {if (notice?.done) notice.done(); else notice?.hide?.();};
export interface BatchPresentation {notice?:QueueNotice;open?:()=>void;coalesceId?:string;silent?:boolean;captureCreatedFile?:boolean;captureCreatedFiles?:boolean;beforeCreate?:()=>void;beforeUndo?:()=>void;}
export type NoticeFactory = (content: string | DocumentFragment, duration: number) => QueueNotice;
export interface ProductionWriteScope {medium:'movie'|'book'|'game'|'plays';approved:()=>boolean;movieCreation?:MovieCreationScope;bookCreation?:BookFolderScope;gameCreation?:GameCreationScope;}
type SelectedCreationScope = MovieCreationScope | BookFolderScope | GameCreationScope;
const isBookScope = (scope: SelectedCreationScope): scope is BookFolderScope => 'medium' in scope && scope.medium === 'book';
const isGameScope = (scope: SelectedCreationScope): scope is GameCreationScope => 'medium' in scope && scope.medium === 'game';
const selectedTitle = (scope: SelectedCreationScope) => isBookScope(scope) ? 'Book' : isGameScope(scope) ? 'Game' : 'Movie';
const selectedMedium = (scope: SelectedCreationScope) => isBookScope(scope) ? 'Books' : selectedTitle(scope);
const exactGameScanDecoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
function checkCurrentCreationFolder(vault: Vault, scope: SelectedCreationScope): void {
    if (isBookScope(scope)) checkCurrentBookFolder(vault,scope);
    else if (isGameScope(scope)) checkCurrentGameScope(vault,scope);
    else checkCurrentMovieScope(vault,scope);
}
export interface WriteQueueOptions {productionScope?:ProductionWriteScope;approved?: (operation: WriteOp) => boolean; dryRun?: boolean; notice?: NoticeFactory; maxJournalEntries?: number; maxJournalBytes?: number;}
export interface BatchWriteResult {id: string; changed: number; undoable: boolean; createdFile?:TFile;createdFiles?:TFile[]; createdText?: string; createdTexts?: string[];}
interface BatchJournal {entries: Journal[]; folders: string[]; uncertainPaths?: readonly string[]; notice?: QueueNotice;}
interface Journal {op: WriteOp; path: string; file: TFile; before: string | null; after: string; notice?: QueueNotice; bytes: number; poster?: CreationPosterReceipt; noteRemoved?: boolean;}
function pathGuard(path: string,scope?:ProductionWriteScope): void {
    // Production creation is opt-in for one G10 medium. The default queue remains preview-only.
    const roots={movie:['Library/Movies/'],book:['Library/Books/'],game:['Library/Video Games/'],plays:['Library/Podcast/','Library/YouTube/']};
    const production=Boolean(scope&&roots[scope.medium].some(root=>path.startsWith(root))&&path.endsWith('.md'));
    if(path==='Library/Movies/RESUME_SESSION.md'||!canonicalNotePath(path)||normalizePath(path)!==path||(!path.startsWith(PREVIEW)&&!production)||path.split('/').some(part=>part.startsWith('.'))||!/\.(?:md|json)$/u.test(path))throw new Error('Library: write outside approved preview scope');
}
function selectedCreationPathGuard(path: string, scope: SelectedCreationScope): void {
    const prefix = scope.path + '/', name = path.slice(prefix.length);
    if (!path.startsWith(prefix) || !name.endsWith('.md') || !validComponent(name) || (isBookScope(scope) && !isScopedBookPath(path,scope))
        || pathKey(name) === 'resume_session.md' || !canonicalNotePath(path) || normalizePath(path) !== path) {
        throw new Error(`Library: write outside the selected ${selectedMedium(scope)} folder`);
    }
}
const managedPrefix = /^(?:plex_|arr_|radarr_|sonarr_|download_status$)/iu;
const managedSpellings = new Set(propertyRegistry.filter(entry => managedPrefix.test(entry.key)).flatMap(entry => [entry.key, ...entry.aliases]).map(name => name.toLowerCase()));
const managed = (name: string) => managedPrefix.test(name) || managedSpellings.has(name.toLowerCase());
function frontmatter(content: string): {properties: Record<string, unknown>; body: string; present: boolean} {
    const match = /^---\r?\n(?:---(?:\r?\n|$)|([\s\S]*?)\r?\n---(?:\r?\n|$))/u.exec(content);
    if (!match) {if (/^---(?:\r?\n|$)/u.test(content)) throw new Error('Library: invalid preview frontmatter'); return {properties:{},body:content,present:false};}
    let value: unknown; try {value = parseYaml(match[1] ?? '');} catch {throw new Error('Library: invalid preview frontmatter');}
    if (value !== undefined && value !== null && (typeof value !== 'object' || Array.isArray(value))) throw new Error('Library: invalid preview frontmatter');
    return {properties:(value ?? {}) as Record<string,unknown>,body:content.slice(match[0].length),present:true};
}
function prepareOnly(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {value.forEach(prepareOnly); return;}
    for (const [name,item] of Object.entries(value)) {if (name === 'dispatch' && item !== false) throw new Error('Library: preview requests must remain prepare-only'); prepareOnly(item);}
}
/** Retain folio-plan-store's matching owner/path boundary for prepared plan files. */
function planIdentity(path: string, value: unknown): string | null {
    const playlist = path.startsWith(PREVIEW + 'Playlists/Research Plans/'), media = path.startsWith(PREVIEW + 'Research Plans/');
    if (!playlist && !media) return null;
    const key = playlist ? 'playlist' : 'preview', other = playlist ? 'preview' : 'playlist';
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Library: invalid prepared plan identity');
    const plan = value as Record<string,unknown>, owner = plan[key], prefix = PREVIEW + (playlist ? 'Playlists/' : 'Media Pages/');
    if (plan.mode !== 'preview' || plan.dispatch !== false || other in plan || !canonicalNotePath(owner) || !owner.startsWith(prefix) || !owner.endsWith('.md')) throw new Error('Library: invalid prepared plan identity');
    const expected = PREVIEW + (playlist ? 'Playlists/Research Plans/' : 'Research Plans/') + owner.split('/').pop()!.slice(0,-3) + '.json';
    if (path !== expected) throw new Error('Library: prepared plan target does not match its owner');
    return owner;
}
function dataGuard(path: string, before: string | null, after: string, initialDefaults = false): Record<string, unknown> | undefined {
    if (path.endsWith('.json')) {
        let value: unknown; try {value = JSON.parse(after);} catch {throw new Error('Library: invalid preview JSON');}
        prepareOnly(value); const owner = planIdentity(path,value);
        if (owner !== null && before !== null) {let previous: unknown; try {previous = JSON.parse(before);} catch {throw new Error('Library: preserve invalid existing prepared plan');} if (planIdentity(path,previous) !== owner) throw new Error('Library: prepared plan owner changed');}
        return;
    }

    const previous = frontmatter(withoutBom(before ?? '')).properties, next = frontmatter(withoutBom(after)).properties;
    for (const name of new Set([...Object.keys(previous),...Object.keys(next)])) if (managed(name) && !(initialDefaults && before === null && [null,'',false,0,'N/A','Not Requested'].includes(next[name] as never)) && JSON.stringify(previous[name]) !== JSON.stringify(next[name])) throw new Error('Library: service-owned properties are read-only');
    prepareOnly(next);
    return next;
}
async function checkProviderCollisions(vault: Vault, scope: SelectedCreationScope, ids: ReadonlySet<string>,
    created: ReadonlySet<TFile> = new Set(), ordinaryAddVerify?: () => void): Promise<() => void> {
    const book = isBookScope(scope), game = isGameScope(scope);
    const ordinaryAdd = book ? ordinaryBookAddPeerProof(vault, scope, ordinaryAddVerify) : undefined;
    const checkScanScope = () => {if (book || game) checkCurrentCreationFolder(vault,scope);};
    const changed = () => new Error(`Library: ${selectedMedium(scope)} folder contents changed during duplicate check · retry`);
    const belongs = (file: TFile) => book ? isScopedBookPath(file.path,scope)
        : game ? isScopedGameCreationCandidate(file,scope)
        : isScopedMovieChild(file,scope);
    const members = () => vault.getMarkdownFiles().filter(file => !created.has(file) && belongs(file));
    const scanned = new Map(members().map(file => [file,{path:file.path,...file.stat}]));
    const requireUnchanged = (file: TFile) => {
        const original = scanned.get(file);
        if (!original || vault.getFileByPath(original.path) !== file || file.path !== original.path
            || !belongs(file) || file.stat.mtime !== original.mtime
            || file.stat.ctime !== original.ctime || file.stat.size !== original.size) throw changed();
    };
    const readers = book ? await import('./book-scan-readers') : undefined;
    for (const [file,{path}] of scanned) {
        checkScanScope();
        requireUnchanged(file);
        // Obsidian does not attest which revision a populated metadata cache describes.
        const content = book ? await readScopedBookBytes(vault, file)
            : game ? exactGameScanDecoder.decode(await vault.readBinary(file)) : await vault.read(file);
        checkScanScope();
        requireUnchanged(file);
        let providerIds: string[];
        if (book) {
            const {readBookAddPeerFrontmatter, readBookCandidateFrontmatter} = readers!;
            const marker = ordinaryAdd?.markerPeer(file);
            const peer = ordinaryAdd?.peer(file);
            if (ordinaryAdd && (!peer || peer.path !== path || peer.text !== content)) throw changed();
            if (!/^\uFEFF?---(?:\r?\n|$)/u.test(content)) continue;
            const usesPeerException = content.includes('\uFFFD') && Boolean(ordinaryAdd);
            if (usesPeerException && !marker) throw changed();
            const fm = resolveFrontmatter(usesPeerException ? readBookAddPeerFrontmatter(content) : readBookCandidateFrontmatter(content));
            providerIds = isScopedBookNote(fm) ? bookProviderIdentities(fm) : [];
        } else if (game) {
            const fm = resolveFrontmatter(frontmatter(withoutBom(content)).properties);
            const id = scopedGameProviderId(fm['IGDB ID']);
            providerIds = id && isScopedGameNote(fm,scope.path) ? [id] : [];
        } else {
            const fm = frontmatter(withoutBom(content)).properties;
            providerIds = isScopedMovieNote(fm,path) ? scopedMovieProviderIds(fm) : [];
        }
        if (providerIds.some(id => ids.has(id) || (book && ids.has(comparableBookId(id))))) throw new Error('Library: provider item already exists · open it');
    }
    return () => {
        checkScanScope();
        const latest = members();
        if (latest.length !== scanned.size) throw changed();
        latest.forEach(requireUnchanged);
    };
}

class MovieUndoIoError extends Error {
    constructor(readonly undoId: string, cause: unknown) {
        super('Library: Undo incomplete · retry verified changes', {cause});
    }
}

async function movieReceiptIo<T>(io: () => Promise<T>, undoId?: string): Promise<T> {
    try {
        return await io();
    } catch (error) {
        if (undoId) throw new MovieUndoIoError(undoId,error);
        throw error;
    }
}

function uncertainMovieCreate(message: string, uncertainPaths: readonly string[], undoId?: string): Error {
    return Object.assign(new NoteFeedback(message + ' · check ' + uncertainPaths.join(', '), uncertainPaths),
        {hasPartialWrites:true,uncertainPaths,...(undoId ? {undoId} : {})});
}

/** Session-only serialized writers. Default scope is preview-only; G10 creation can opt into one explicitly approved medium. */
export class WriteQueue {
    private tail: Promise<void> = Promise.resolve(); private disposed = false; private sequence = 0; private pending = 0; private readonly session = crypto.randomUUID();
    readonly #batches = new Map<string,BatchJournal>();
    readonly #journal = new Map<string,Journal>(); private readonly limit: number; private readonly byteLimit: number;
    private readonly notice?: NoticeFactory;
    readonly #options: Readonly<WriteQueueOptions>;
    constructor(private readonly app: App, options: WriteQueueOptions = {}) {
        const production = options.productionScope, movieCreation = production?.movieCreation;
        if (movieCreation && production.medium !== 'movie') throw new Error('Library: selected Movie folder requires a Movie writer');
        if (movieCreation) assertMovieCreationScope(app.vault,movieCreation);
        if (production?.bookCreation) {
            if (production.medium !== 'book' || movieCreation) throw new Error('Library: selected Books folder requires a Book writer');
            assertBookFolderScope(app.vault, production.bookCreation);
        }
        if (production?.gameCreation) {
            if (production.medium !== 'game') throw new Error('Library: selected Game folder requires a Game writer');
            assertGameCreationScope(app.vault, production.gameCreation);
        }
        this.#options = Object.freeze({...options,...(production ? {
            productionScope: Object.freeze({...production})
        } : {})});
        this.limit = options.maxJournalEntries ?? 128; this.byteLimit = options.maxJournalBytes ?? 4 * 1024 * 1024;
        if (!Number.isInteger(this.limit) || this.limit < 1 || !Number.isInteger(this.byteLimit) || this.byteLimit < 1) throw new Error('Invalid session Undo limits');
        this.notice = options.notice;
    }
    private enqueue<T>(run: () => Promise<T>): Promise<T> {this.pending++; const result = this.tail.then(run).finally(() => {this.pending--;}); this.tail = result.then(() => undefined,() => undefined); return result;}
    private get movieCreation(): MovieCreationScope | undefined {return this.#options.productionScope?.movieCreation;}
    private get selectedCreation(): SelectedCreationScope | undefined {
        return this.#options.productionScope?.gameCreation ?? this.#options.productionScope?.bookCreation ?? this.movieCreation;
    }
    private check(op: WriteOp, path: string, mustApprove = false): void {
        if (this.disposed) throw new Error('Library: write queue is disposed');
        const scope = this.selectedCreation;
        if (scope) {
            if (op.kind !== 'create') throw new Error(`Library: selected ${selectedMedium(scope)} folder allows new notes only`);
            selectedCreationPathGuard(path,scope);
        } else pathGuard(path,this.#options.productionScope);
        if (op.kind === 'create' && this.#options.productionScope) requireTitlePath(path);
        if (mustApprove && (scope || !path.startsWith(PREVIEW)) && this.#options.productionScope?.approved() !== true) throw new Error('Library: production medium is not approved');
        if (op.guard && op.guard() !== true) throw new Error('Library: preview write context changed');
        if (op.kind !== 'create' && (op.file.path !== path || this.app.vault.getFileByPath(path) !== op.file)) throw new Error('Library: preview file moved or was replaced');
        if (mustApprove && (op.approved !== true || this.#options.approved?.(op) !== true || this.#options.dryRun || op.dryRun)) throw new Error('Library: preview write is not approved');
        if (scope) checkCurrentCreationFolder(this.app.vault,scope);
    }
    /** A preference change can cancel a pending creation. It never blocks recovery or Undo. */
    private checkWishlistCreation(fields: Record<string, unknown> | undefined): boolean {
        const medium = this.#options.productionScope?.medium;
        if (!medium || (fields?.Status !== 'Wishlist' && fields?.status !== 'Wishlist')) return false;
        assertWishlistDestination(this.app, medium, 'Wishlist');
        return true;
    }
    private occupied(path: string, scope?: SelectedCreationScope, owned?: TFile): boolean {
        const existing = this.app.vault.getAbstractFileByPath(path);
        if (existing && existing !== owned) return true;
        if (!scope) return false;
        const key = pathKey(path);
        return scope.folder.children.some(child => child !== owned && pathKey(child.path) === key);
    }
    write(operation: WriteOp): Promise<WriteResult> {
        if (this.selectedCreation) throw new Error(`Library: selected ${selectedMedium(this.selectedCreation)} folder requires a creation batch`);
        // Capture path, options and patches when submitted, never follow a queued rename.
        const op: WriteOp = operation.kind === 'frontmatter' ? {...operation,patch:structuredClone(operation.patch)} : {...operation};
        const path = op.kind === 'create' ? op.path : op.file.path;
        pathGuard(path,this.#options.productionScope); const id = 'library-write-' + this.session + '-' + ++this.sequence;
        return this.enqueue(async () => {
            this.check(op,path); const dryRun = this.#options.dryRun === true || op.dryRun === true || op.approved !== true || this.#options.approved?.(op) !== true;
            if (op.kind === 'create') {
                if (typeof op.content !== 'string') throw new Error('Library: preview content must be text');
                if (this.app.vault.getAbstractFileByPath(path)) throw new Error('Library: preview target already exists');
                const parent = path.slice(0,path.lastIndexOf('/')), folder = this.app.vault.getAbstractFileByPath(parent);
                if (!folder || !('children' in folder)) throw new Error('Library: existing preview parent folder required');
                const fields = dataGuard(path,null,op.content); this.reserve(null,op.content);
                if (dryRun) return {id,path,kind:op.kind,status:'dry-run',before:null,after:op.content,undoable:false};
                this.check(op,path,true);
                this.checkWishlistCreation(fields);
                const file = await this.app.vault.create(path,op.content);
                // create() never overwrites; guard output identity before recording ownership.
                if (file.path !== path || this.app.vault.getFileByPath(path) !== file) throw new Error('Library: created preview identity changed');
                const undoable = this.record(id,{op,path,file,before:null,after:op.content,bytes:this.size(null,op.content)});
                return {id,path,kind:op.kind,status:'written',before:null,after:op.content,undoable};
            }
            const transform = (current: string): string => {
                this.check(op,path,!dryRun);
                if (op.expectedContent !== undefined && !sameNoteText(current, op.expectedContent)) throw new Error('Library: preview changed; preserve newer edits');
                let after: string;
                if (op.kind === 'frontmatter') {

                    const parsed = frontmatter(withoutBom(current));
                    for (const [name,value] of Object.entries(op.patch)) {
                        if (!name || ['__proto__','prototype','constructor'].includes(name) || managed(name)) throw new Error('Library: invalid or service-owned property patch');
                        if (value === undefined) delete parsed.properties[name]; else parsed.properties[name] = structuredClone(value);
                    }
                    after = keepBom(current, '---\n' + stringifyYaml(parsed.properties) + '---\n' + parsed.body);
                } else after = op.process(current);
                if (typeof after !== 'string') throw new Error('Library: preview process must return text synchronously');
                dataGuard(path,current,after); this.reserve(current,after); return after;
            };
            if (dryRun) {const before = await this.app.vault.read(op.file); this.check(op,path); return {id,path,kind:op.kind,status:'dry-run',before,after:transform(before),undoable:false};}
            let before: string | null = null, after: string | null = null;
            await this.app.vault.process(op.file,current => {before = current; after = transform(current); return after;});
            if (before === null || after === null) throw new Error('Library: preview write did not complete');
            if (before === after) return {id,path,kind:op.kind,status:'unchanged',before,after,undoable:false};
            const undoable = this.record(id,{op,path,file:op.file,before,after,bytes:this.size(before,after)});
            return {id,path,kind:op.kind,status:'written',before,after,undoable};
        });
    }
    /** Host-only all-or-rollback group. Public v1 facade deliberately does not expose it. */
    batch(operations: WriteOp[], label: string, presentation:BatchPresentation = {}): Promise<BatchWriteResult> {
        const ops = operations.map(op => op.kind === 'frontmatter' ? {...op,patch:structuredClone(op.patch)} : {...op});
        return this.enqueue(async () => {
            if (!ops.length || ops.length > 10000) throw new Error('Library: invalid preview batch');
            const paths = ops.map(op => op.kind === 'create' ? op.path : op.file.path);
            const scope = this.selectedCreation, movie = this.movieCreation;
            if (new Set(scope ? paths.map(pathKey) : paths).size !== paths.length) throw new Error('Library: duplicate preview batch target');
            const planned: Array<{op: WriteOp; path: string; before: string | null; after: string; providerIds?: Set<string>; wishlist: boolean}> = [];
            const selectedIds = new Set<string>();
            let bytes = 0;
            for (const [i,op] of ops.entries()) {
                const path = paths[i]; this.check(op,path,true);
                const before = op.kind === 'create' ? null : await this.app.vault.read(op.file);
                if (op.kind === 'create' && this.occupied(path,scope)) throw new Error('Library: preview target already exists');
                if (op.expectedContent !== undefined && !sameNoteText(before!, op.expectedContent)) throw new Error('Library: preview changed; preserve newer edits');
                let after: string;
                if (op.kind === 'create') after = op.content;
                else if (op.kind === 'process') after = op.process(before!);
                else {const parsed = frontmatter(before!); for (const [key,value] of Object.entries(op.patch)) {if (!key || ['__proto__','constructor','prototype'].includes(key) || managed(key)) throw new Error('Library: invalid or service-owned property patch'); if (value === undefined) delete parsed.properties[key]; else parsed.properties[key] = structuredClone(value);} after = '---\n' + stringifyYaml(parsed.properties) + '---\n' + parsed.body;}
                if (typeof after !== 'string') throw new Error('Library: preview process must return text synchronously');
                const fm = dataGuard(path,before,after,op.kind==='create');
                if (scope && isBookScope(scope) && (!fm || !isScopedBookNote(fm))) throw new Error('Library: typed Book content required');
                const gameFm = scope && isGameScope(scope) && fm ? resolveFrontmatter(fm) : undefined;
                if (scope && isGameScope(scope) && (!gameFm || !isScopedGameNote(gameFm,'')
                    || !isGameCreateDestination(gameFm.Status))) throw new Error('Library: typed Game creation content required');
                const gameId = scopedGameProviderId(gameFm?.['IGDB ID']);
                const providerIds = scope && fm ? new Set(isBookScope(scope) ? bookProviderIdentities(fm)
                    : gameFm ? (gameId ? [gameId] : []) : scopedMovieProviderIds(fm)) : undefined;
                // Retain exact IDs for concurrent claims and compare ISBN equivalents across
                // documents only. One edition can legitimately declare both ISBN lengths.
                if (providerIds && scope && isBookScope(scope)) {
                    for (const id of [...providerIds]) providerIds.add(comparableBookId(id));
                }
                for (const providerId of providerIds ?? []) {
                    if (selectedIds.has(providerId)) throw new Error('Library: duplicate provider identity · open the existing note');
                    selectedIds.add(providerId);
                }
                const wishlist = op.kind === 'create' && this.checkWishlistCreation(fm);
                bytes += this.size(before,after); planned.push({op,path,before,after,providerIds,wishlist});
            }
            if (scope && isBookScope(scope) && ordinaryBookAddPeerProof(this.app.vault, scope, presentation.beforeCreate)
                && (planned.length !== 1 || !selectedIds.size)) {
                throw new Error('Library: a verified provider ID is required for this Book Search add');
            }
            const manualAdd = scope && isBookScope(scope) ? explicitManualBookAddProof(this.app.vault,scope,presentation.beforeCreate) : undefined;
            if (manualAdd && (planned.length !== 1 || planned[0].op.kind !== 'create'
                || planned[0].path !== manualAdd.targetPath || selectedIds.size)) {
                throw new Error('Library: review the manual Book before adding');
            }
            if (bytes > this.byteLimit) throw new Error('Library: preview batch exceeds session Undo capacity');
            const previous=presentation.coalesceId?this.#batches.get(presentation.coalesceId):undefined;
            if(presentation.coalesceId&&(!previous||previous.entries.length!==planned.length||planned.some(entry=>!previous.entries.some(old=>old.path===entry.path&&old.after===entry.before))))throw new Error('Library: coalesced preview changed');
            if(previous&&planned.reduce((total,entry)=>total+this.size(previous.entries.find(old=>old.path===entry.path)!.before,entry.after),0)>this.byteLimit)throw new Error('Library: preview batch exceeds session Undo capacity');
            const id = presentation.coalesceId ?? ('library-batch-' + this.session + '-' + ++this.sequence), group: BatchJournal = {entries:[],folders:[]};
            // No mutation until the full set, paths, guards, managed fields and capacity pass.
            const creates=planned.filter(e=>e.op.kind==='create').map(e=>e.path),release=creates.length?await (await import('./creation-lease')).reserveCreationPaths(this.app,creates):undefined;
            let releaseSelectedIds: (() => void) | undefined;
            let pendingPoster: {receipt: CreationPosterReceipt; notePath: string} | undefined;
            let offeredTitle = false;
            let posterLane = false;
            const uncertainPaths = (...paths: string[]) => {
                group.uncertainPaths = Object.freeze([...new Set([...(group.uncertainPaths ?? []), ...paths])]);
            };
            const peers = creationPosterPeers(this.app, async file => {
                const entry = group.entries.find(item => item.file === file && !item.noteRemoved);
                if (!entry || !scope) return;
                try { await this.verifySelectedReceipt(entry, scope, 'verify', undefined, undefined, false); return entry.after; }
                catch { return; }
            });
            try {
            try {
                let requireCurrentScan: (() => void) | undefined;
                const createdTitles = new Set<TFile>();
                // An opaque seed ID grants no provider identity. Generic Book creations
                // still need a strict folder scan. Explicit manual adds verify their own bytes.
                if (scope && (selectedIds.size || (isBookScope(scope) && !manualAdd))) {
                    if (selectedIds.size) releaseSelectedIds = claimProviderIds(this.app.vault,scope.path,selectedIds);
                    checkCurrentCreationFolder(this.app.vault,scope);
                    requireCurrentScan = await checkProviderCollisions(this.app.vault,scope,selectedIds,createdTitles,isBookScope(scope) ? presentation.beforeCreate : undefined);
                }
                for (const [index,entry] of planned.entries()) {
                    if (movie && index > 0) {
                        requireCurrentScan = entry.providerIds?.size
                            ? await checkProviderCollisions(this.app.vault,movie,entry.providerIds)
                            : undefined;
                    }
                    // Only forward Movie Add depends on selected playlists. Undo owns the title alone.
                    if (movie && entry.op.kind === 'create' && entry.op.verifyPlaylists) await entry.op.verifyPlaylists();
                    this.check(entry.op,entry.path,true);
                    if (entry.op.kind === 'create') {
                        if (scope) {
                            if (this.occupied(entry.path,scope)) throw new Error(`Library: ${selectedMedium(scope)} target already exists`);
                        } else {
                            const parts = entry.path.split('/'); parts.pop();
                            for (let depth = 3; depth <= parts.length; depth++) {
                                const parent = parts.slice(0,depth).join('/'), existing = this.app.vault.getAbstractFileByPath(parent);
                                if (existing && !('children' in existing)) throw new Error('Library: preview parent is a file');
                                if (!existing) {this.check(entry.op,entry.path,true); await this.app.vault.createFolder(parent); group.folders.push(parent);}
                            }
                        }
                        if (manualAdd) {
                            await manualAdd.verifyBytes();
                            this.check(entry.op,entry.path,true);
                            if (this.occupied(entry.path,scope)) throw new Error('Library: Book target already exists');
                        }
                        // The vault offers no atomic duplicate check and create. Recheck the loaded
                        // membership and each scanned file synchronously up to the create call.
                        if (scope && isGameScope(scope) && presentation.beforeCreate) {
                            presentation.beforeCreate();
                            this.check(entry.op,entry.path,true);
                            if (this.occupied(entry.path,scope)) throw new Error('Library: Game target already exists');
                            requireCurrentScan?.();
                        } else {
                            requireCurrentScan?.();
                            presentation.beforeCreate?.();
                        }
                        if (entry.wishlist) assertWishlistDestination(this.app, this.#options.productionScope!.medium, 'Wishlist');
                        let poster: CreationPosterReceipt | undefined;
                        const requested = entry.op.posterUrl;
                        const medium = this.#options.productionScope?.medium;
                        if (scope && requested && medium && medium !== 'plays' && creationPostersEnabled(this.app)) {
                            posterLane = true;
                            const original = () => {
                                if (this.disposed || this.#options.productionScope?.approved() !== true) throw Error('Library: creation session changed');
                                if (isBookScope(scope)) checkOriginalBookFolder(this.app.vault,scope);
                                else if (isGameScope(scope)) checkOriginalGameRoot(this.app.vault,scope);
                                else checkOriginalMovieRoot(this.app.vault,scope);
                            };
                            const forward = () => {
                                original();
                                // Poster staging includes a network wait. The caller's approved peers and
                                // live editor checks still govern the very first attachment/folder write.
                                presentation.beforeCreate?.();
                                this.check(entry.op,entry.path,true);
                                if (this.occupied(entry.path,scope)) throw Error('Library: title path changed');
                                requireCurrentScan?.();
                                if (entry.wishlist) assertWishlistDestination(this.app,medium,'Wishlist');
                            };
                            offeredTitle = false;
                            try {
                                poster = await stageCreationPoster(this.app,medium,entry.path,entry.after,requested,{forward,original,peers});
                            } catch (error) {
                                if (error && typeof error === 'object' && 'hasPartialWrites' in error) {
                                    const paths = 'uncertainPaths' in error && Array.isArray(error.uncertainPaths)
                                        ? error.uncertainPaths.filter((path): path is string => typeof path === 'string') : [];
                                    uncertainPaths(entry.path,...paths);
                                }
                                throw error;
                            }
                            if (poster) pendingPoster = {receipt:poster,notePath:entry.path};
                            // Recheck peer/playlist bytes and the old selection after network/disk waits.
                            if (entry.op.verifyPlaylists) await entry.op.verifyPlaylists();
                            presentation.beforeCreate?.(); forward();
                            if (poster && !poster.enabled()) {
                                await poster.discard();
                                pendingPoster = undefined; poster = undefined;
                                presentation.beforeCreate?.(); forward();
                            }
                            if (poster) {
                                const ready = await poster.verify();
                                presentation.beforeCreate?.(); forward(); ready();
                                if (!poster.enabled()) throw Error('Library: poster setting changed; try Add again');
                                const nextBytes = bytes - this.size(null,entry.after) + this.size(null,poster.content);
                                if (nextBytes > this.byteLimit) throw Error('Library: poster batch exceeds session Undo capacity');
                                bytes = nextBytes;
                                entry.after = poster.content;
                            }
                        }
                        let file: TFile;
                        offeredTitle = true;
                        try { file = await this.app.vault.create(entry.path,entry.after); }
                        catch (error) {
                            if (!scope && !presentation.captureCreatedFile) throw error;
                            // No acknowledgement means no owned file to roll back. A create
                            // can already have published, moved, or disappeared at this point.
                            if (scope) {
                                uncertainPaths(entry.path,...(poster ? [poster.path] : []));
                                throw uncertainMovieCreate('Library: could not verify whether the title was created',group.uncertainPaths!);
                            }
                            throw Object.assign(new Error('Library: could not verify whether the title was created'), {hasPartialWrites:true});
                        }
                        group.entries.push({...entry,file,bytes:this.size(null,entry.after),poster});
                        pendingPoster = undefined; offeredTitle = false;
                        if (scope && !movie) createdTitles.add(file);
                    } else if (entry.before !== entry.after) {
                        await this.app.vault.process(entry.op.file,current => {this.check(entry.op,entry.path,true); if (!sameNoteText(current, entry.before!)) throw new Error('Library: preview changed; preserve newer edits'); return keepBom(current, entry.after);});
                        group.entries.push({...entry,file:entry.op.file,bytes:this.size(entry.before,entry.after)});
                    }
                }
                await release?.();
                if (scope) {
                    const recheck = await this.verifySelectedGroup(group.entries,scope);
                    if (movie) for (const {op} of planned) {
                        if (op.kind === 'create' && op.verifyPlaylists) await op.verifyPlaylists();
                    }
                    recheck();
                }
                if (scope && !movie) requireCurrentScan?.();
                for (const entry of planned) this.check(entry.op,entry.path,true);
                if (this.disposed) throw new Error('Library: preview unloaded after write');
            } catch (error) {
                if (pendingPoster && !offeredTitle) {
                    try {await pendingPoster.receipt.discard();}
                    catch {uncertainPaths(pendingPoster.notePath,pendingPoster.receipt.path);}
                }
                const remaining: Journal[] = [];
                // An original file receipt survives a change of folders, but a List
                // must never start another deletion after its owning session ends.
                const session = scope ? presentation.beforeUndo : undefined;
                for (const entry of [...group.entries].reverse()) {
                    try {
                        session?.();
                        await this.restoreBatchEntry(entry,true,undefined,session);
                    } catch {
                        if (entry.poster && (entry.noteRemoved || this.app.vault.getFileByPath(entry.path) !== entry.file))
                            uncertainPaths(entry.path,entry.poster.path);
                        else remaining.unshift(entry);
                    }
                }
                if (remaining.length && session) {
                    try { session(); }
                    catch {
                        // A new plugin session cannot redeem this session's Undo.
                        const paths = [...new Set([...remaining.map(entry => entry.path), ...group.uncertainPaths ?? []])];
                        throw uncertainMovieCreate('Library: the session ended during recovery', paths);
                    }
                }
                group.entries = remaining; await this.cleanBatchFolders(group);
                if (remaining.length) {
                    this.#batches.set(id,group);
                    const titles = scope ? selectedTitle(scope) + 's' : 'Movies';
                    const label = group.uncertainPaths
                        ? `${titles} partly added · check ` + group.uncertainPaths.join(', ')
                        : scope ? `${titles} partly added · newer edits preserved` : 'Preview partly changed · newer edits preserved';
                    this.batchNotice(group,id,label,{...presentation,silent:false});
                    if (group.uncertainPaths) throw uncertainMovieCreate('Library: partial rollback · use Undo for verified changes',group.uncertainPaths,id);
                    const message = scope && !movie
                        ? 'Library: partial rollback · check ' + remaining.map(entry => entry.path).join(', ')
                        : 'Library: partial rollback · use Undo for remaining changes';
                    throw Object.assign(new Error(message), {hasPartialWrites:true,...(scope ? {undoId:id} : {})});
                }
                if (posterLane && group.uncertainPaths) throw uncertainMovieCreate('Library: could not confirm the creation or rollback',group.uncertainPaths);
                throw error;
            }
            if (!group.entries.length) return {id,changed:0,undoable:false};
            if(previous){for(const entry of group.entries){const old=previous.entries.find(e=>e.path===entry.path)!;entry.before=old.before;entry.bytes=this.size(entry.before,entry.after);}group.folders=previous.folders;group.notice=previous.notice;}
            this.#batches.set(id,group);
            while (this.#batches.size > 16 || [...this.#batches.values()].reduce((total,item) => total + item.entries.reduce((n,e)=>n+e.bytes,0),0) > this.byteLimit) {const oldest=this.#batches.keys().next().value!;this.#batches.get(oldest)?.notice?.hide?.();this.#batches.delete(oldest);}
            this.batchNotice(group,id,label,presentation);
            const createdFile = presentation.captureCreatedFile && group.entries.length===1 && group.entries[0].op.kind==='create'
                ? group.entries[0].file : undefined;
            const createdFiles = presentation.captureCreatedFiles ? group.entries.filter(entry => entry.op.kind === 'create').map(entry => entry.file) : undefined;
            const createdText = createdFile ? group.entries[0].after : undefined;
            const createdTexts = createdFiles ? group.entries.filter(entry => entry.op.kind === 'create').map(entry=>entry.after) : undefined;
            return {createdText,createdTexts,id,changed:group.entries.length,undoable:this.#batches.has(id),...(createdFile ? {createdFile} : {}),...(createdFiles ? {createdFiles} : {})};
            } finally {
                try {await release?.();} finally {releaseSelectedIds?.();}
            }
        });
    }
    private batchNotice(group: BatchJournal,id: string,label: string,presentation:BatchPresentation={}): void {
        if(presentation.silent===true)return;
        try {const actions:ToastAction[]=[];if(presentation.open)actions.push({text:'Open',run:presentation.open});actions.push(this.undoAction(id,'Undo unavailable · newer edits preserved',group.uncertainPaths !== undefined,presentation.beforeUndo));const existing=presentation.notice??group.notice;group.notice=this.toast(label,actions,existing?.host??existing);} catch {/* Notice failure cannot invalidate saved content. */}
    }
    private async verifySelectedGroup(entries: readonly Journal[], scope: SelectedCreationScope, undoId?: string) {
        const recheck: Array<() => void> = [];
        for (const entry of entries) recheck.push(await this.verifySelectedReceipt(entry,scope,'verify',undoId));
        return () => {for (const verify of recheck) verify();};
    }
    /** Recovery authority comes from the original folder, path, file and postimage in this queue. */
    private async verifySelectedReceipt(entry: Journal, scope: SelectedCreationScope, action: 'verify' | 'undo' | 'rollback' = 'verify',
        undoId?: string, recheckGroup?: () => void, verifyPoster = true): Promise<() => void> {
        const {path,file,after} = entry;
        const {poster} = entry;
        const check = () => {
            if (action !== 'rollback' && this.disposed) throw new Error('Library: write queue is disposed');
            selectedCreationPathGuard(path,scope);
            if (isBookScope(scope)) checkOriginalBookFolder(this.app.vault,scope);
            else if (isGameScope(scope)) checkOriginalGameRoot(this.app.vault,scope);
            else checkOriginalMovieRoot(this.app.vault,scope);
            if (entry.noteRemoved || file.path !== path || file.parent !== scope.folder || this.app.vault.getFileByPath(path) !== file
                || this.occupied(path,scope,file)) throw new Error(`Library: created ${selectedTitle(scope)} moved or was replaced`);
        };
        check();
        const {mtime,ctime,size} = file.stat;
        const changed = () => new Error(`Library: newer ${selectedTitle(scope)} edits prevent Undo · ${path}`);
        const checkUnchanged = () => {
            check();
            if (file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) throw changed();
        };
        const peerReady = poster && verifyPoster ? await poster.verify(file) : undefined;
        const expected = new TextEncoder().encode(after);
        const bytes = new Uint8Array(await movieReceiptIo(() => this.app.vault.readBinary(file),undoId));
        const ready = () => {
            checkUnchanged(); peerReady?.();
            if (!editorsAgree(this.app,file,after)) throw Error(UNSAVED_EDITOR);
        };
        ready();
        if (bytes.length !== expected.length || bytes.some((byte,i) => byte !== expected[i])) throw changed();
        // The vault has no atomic compare-and-trash. Recheck the group again beside the first trash call.
        if (action !== 'verify') {
            recheckGroup?.();
            ready();
            try {await movieReceiptIo(() => moveToTrash(this.app, file),undoId);}
            catch (error) {
                if (poster && (this.app.vault.getFileByPath(path) !== file || file.path !== path)) {
                    throw uncertainMovieCreate('Library: could not confirm title removal',[path,poster.path],undoId);
                }
                throw error;
            }
            if (poster) {
                if (this.app.vault.getAbstractFileByPath(path) || await this.app.vault.adapter.exists(path)) {
                    throw uncertainMovieCreate('Library: could not confirm title removal',[path,poster.path],undoId);
                }
                entry.noteRemoved = true;
                try {await poster.discard();}
                catch {throw uncertainMovieCreate('Library: title removed but poster cleanup uncertain',[path,poster.path],undoId);}
            }
        }
        return ready;
    }
    private async restoreBatchEntry(entry: Journal,rollback=false,undoId?:string,recheckGroup?: () => void): Promise<void> {
        if (this.selectedCreation) {
            await this.verifySelectedReceipt(entry,this.selectedCreation,rollback ? 'rollback' : 'undo',undoId,recheckGroup);
            return;
        }
        const {op,path,file,before,after}=entry; const check=()=>{if(rollback){pathGuard(path,this.#options.productionScope);if(file.path!==path||this.app.vault.getFileByPath(path)!==file)throw new Error('Library: preview identity changed');}else this.check(op,path,true);};check();
        if (this.app.vault.getFileByPath(path)!==file) throw new Error('Library: preview identity changed');
        if (before === null) {if(!sameNoteText(await this.app.vault.read(file),after))throw new Error('Library: newer preview edits prevent Undo');await moveToTrash(this.app, file);}
        else await this.app.vault.process(file,current=>{check();if(!sameNoteText(current,after))throw new Error('Library: newer preview edits prevent Undo');return keepBom(current,before);});
    }
    private async cleanBatchFolders(group: BatchJournal): Promise<void> {
        for(const path of [...group.folders].reverse()) {const folder=this.app.vault.getAbstractFileByPath(path);if(folder&&'children' in folder&&Array.isArray(folder.children)&&!folder.children.length)try{await moveToTrash(this.app, folder);}catch{/* Keep nonempty or concurrently changed folders. */}}
    }
    frontmatter(file: TFile, patch: FrontmatterPatch, options: WriteOptions = {}): Promise<WriteResult> {return this.write({...options,kind:'frontmatter',file,patch});}
    create(path: string, content: string, options: WriteOptions = {}): Promise<WriteResult> {return this.write({...options,kind:'create',path,content});}
    process(file: TFile, process: (current: string) => string, options: WriteOptions = {}): Promise<WriteResult> {return this.write({...options,kind:'process',file,process});}
    private size(before: string | null, after: string): number {return ((before?.length ?? 0) + after.length) * 2;}
    private reserve(before: string | null, after: string): void {if (this.size(before,after) > this.byteLimit) throw new Error('Library: preview exceeds session Undo capacity');}
    private record(id: string, entry: Journal): boolean {
        if (this.disposed) return false;
        this.#journal.set(id,entry);
        while (this.#journal.size > this.limit || [...this.#journal.values()].reduce((total,item) => total + item.bytes,0) > this.byteLimit) {const oldest = this.#journal.keys().next().value!; this.#journal.get(oldest)?.notice?.hide?.(); this.#journal.delete(oldest);}
        try {
            entry.notice = this.toast(entry.op.label ?? 'Saved to preview',[this.undoAction(id,'Undo unavailable · the note changed')]);
        } catch { /* An unavailable Notice never changes a completed write or its journal. */ }
        return this.#journal.has(id);
    }

    private toast(label: string, actions: ToastAction[], host?: ToastHost): QueueNotice {
        const doc = this.app.workspace.getLeaf(false).view.containerEl.ownerDocument, factory = this.notice;
        return showToast(label, actions, {doc, host, create: factory ? (content, duration) => factory(content, duration) : undefined});
    }
    private undoAction(id: string, unavailable: string, hasUncertainty = false, beforeUndo?: () => void): ToastAction {
        return {text: 'Undo', done: 'Undone', run: () => this.undo(id,beforeUndo).catch((error:unknown) => {
            if (hasUncertainty || error instanceof MovieUndoIoError || error instanceof NoteFeedback) throw error;
            throw new Error(unavailable);
        })};
    }
    /** Verify only paired assets and the exact title handles. The surrounding
     * list owns later membership postimages and checks them separately. */
    preflightCreationPosters(id: string): Promise<() => void> {
        return this.enqueue(async () => {
            const group = this.#batches.get(id);
            if (!group || this.disposed) throw Error('Library: creation receipt unavailable');
            const guards: (() => void)[] = [];
            for (const entry of group.entries) {
                if (entry.poster) guards.push(await entry.poster.verify(entry.file));
            }
            const check = () => {if (this.disposed) throw Error('Library: session ended'); for (const guard of guards) guard();};
            check(); return check;
        });
    }
    /** A host grouping several creation receipts can verify all of them before its first Undo. */
    preflightSelectedUndo(id: string): Promise<void> {
        return this.enqueue(async () => {
            const scope = this.selectedCreation, batch = this.#batches.get(id);
            if (!scope || !batch) throw new Error('Library: session Undo is unavailable');
            const recheck = await this.verifySelectedGroup(batch.entries,scope,id);
            recheck();
        });
    }
    undo(id: string, checkScopedUndo?: () => void): Promise<void> {
        return this.enqueue(async () => {
            if (checkScopedUndo && !this.selectedCreation) throw new Error('Library: selected creation receipt required');
            checkScopedUndo?.();
            const batch = this.#batches.get(id);
            if (batch) {
                try {
                    let recheck: (() => void) | undefined;
                    if (this.selectedCreation) {
                        recheck = await this.verifySelectedGroup(batch.entries,this.selectedCreation,id);
                        recheck();
                    } else for (const entry of batch.entries) {this.check(entry.op,entry.path,true); if(this.app.vault.getFileByPath(entry.path)!==entry.file || !sameNoteText(await this.app.vault.read(entry.file),entry.after))throw new Error('Library: newer preview edits prevent Undo');}
                    for (const entry of [...batch.entries].reverse()) {
                        try {await this.restoreBatchEntry(entry,false,id, () => {checkScopedUndo?.(); recheck?.();});}
                        catch (error) {
                            if (entry.poster && (entry.noteRemoved || this.app.vault.getFileByPath(entry.path) !== entry.file)) {
                                batch.entries.splice(batch.entries.indexOf(entry),1);
                                batch.uncertainPaths = Object.freeze([...new Set([...(batch.uncertainPaths ?? []),entry.path,entry.poster.path])]);
                            }
                            throw error;
                        }
                        recheck = undefined;
                        batch.entries.splice(batch.entries.indexOf(entry),1);
                    }
                    await this.cleanBatchFolders(batch);
                } catch (error) {
                    if (batch.uncertainPaths) throw uncertainMovieCreate('Library: Undo incomplete · retry verified changes',batch.uncertainPaths,id);
                    throw error;
                }
                this.#batches.delete(id);
                if (batch.uncertainPaths) throw uncertainMovieCreate('Library: verified changes undone',batch.uncertainPaths);
                settle(batch.notice);
                return;
            }
            const entry = this.#journal.get(id); if (!entry) throw new Error('Library: session Undo is unavailable');
            const {op,path,file,before,after} = entry;
            const check = () => {this.check(op,path,true); if (file.path !== path || this.app.vault.getFileByPath(path) !== file) throw new Error('Library: preview moved or was replaced; Undo refused');};
            check(); await this.app.vault.process(file,current => {check(); if (!sameNoteText(current, after)) throw new Error('Library: newer preview edits prevent Undo'); return keepBom(current, before ?? current);});
            if (before === null) {
                const current = await this.app.vault.read(file); check(); if (!sameNoteText(current, after)) throw new Error('Library: newer preview edits prevent Undo');
                // Obsidian has no atomic conditional-trash API. The last check and
                // configured trash preserve the user’s deletion preference. An external
                // writer racing trashFile() remains an API limitation.
                await moveToTrash(this.app, file);
            }
            settle(entry.notice); this.#journal.delete(id);
        });
    }
    status(): {pending: boolean; undoEntries: number} {return {pending:this.pending > 0,undoEntries:this.#journal.size+this.#batches.size};}
    dispose(): void {this.disposed = true; for (const item of this.#journal.values()) item.notice?.hide?.(); this.#journal.clear(); for(const batch of this.#batches.values())batch.notice?.hide?.();this.#batches.clear();}
}

/** Public scripts receive capabilities only, never the host queue or authorizer. */
export type WriteQueueFacade = Readonly<Pick<WriteQueue, 'frontmatter' | 'create' | 'process' | 'write' | 'status'> & {
    undo(id: string): Promise<void>;
}>;
export function createWriteQueueFacade(queue: WriteQueue): WriteQueueFacade {
    return Object.freeze({frontmatter: queue.frontmatter.bind(queue), create: queue.create.bind(queue), process: queue.process.bind(queue), write: queue.write.bind(queue), undo: queue.undo.bind(queue), status: queue.status.bind(queue)});
}
