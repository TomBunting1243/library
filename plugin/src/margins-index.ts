import {TFile, TFolder, type App, type Component} from 'obsidian';
import type {DeepReadonly} from './article-book-margins';
import {displayDate} from './display-format';
import {type MarginEntry} from './margins-model';
import {prepareArticleBookSource, type ArticleBookSource} from './article-book-stats';
import {isScopedBookNote, isScopedBookPath} from './book-folder-scope';
import {splitMediaFrontmatter} from './media-frontmatter';
import {matchesRetainedWriteKind} from './tracking-write-retired';

export const marginText = (value: unknown): string => {const first: unknown = Array.isArray(value) ? value[0] : value;return typeof first === 'string' || typeof first === 'number' ? String(first).trim() : '';};
const name = (value: unknown) => marginText(value).replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu, (_m, target: string, label: string | undefined) => label ?? target);
export const marginDate = (fm: Record<string, unknown>): string => [fm['Date Last Read'], fm['Date Completed'], fm['Date Published']].map(marginText).find(value => Boolean(displayDate(value)))?.slice(0, 10) ?? '';
const roots = ['Library/Articles', 'Library/Books'];
const under = (path: string, parent: string): boolean => !parent || path === parent || path.startsWith(parent + '/');
/** Includes source roots and ancestors for folder events, with segment boundaries. */
export const marginPathAffected = (path: string): boolean => !path.split('/').some(part => part.toLowerCase() === 'resume_session.md') && roots.some(root => under(path, root) || under(root, path));
export const marginCandidate = (file: TFile): boolean => file.name.toLowerCase() !== 'resume_session.md'
    && !['Library/Articles/Articles.md', 'Library/Books/Books.md'].includes(file.path)
    && roots.some(root => file.path.startsWith(root + '/'));
export interface MarginSource {
    readonly path: string; readonly book: boolean; readonly highlights: number; readonly notes: number; readonly words: number;
    readonly entries: readonly DeepReadonly<MarginEntry>[]; readonly data: ArticleBookSource;
}
interface Cached {readonly mtime: number; readonly data: ArticleBookSource;}
export interface MarginsSnapshot {
    readonly status: 'idle' | 'loading' | 'stale' | 'partial' | 'complete'; readonly revision: number;
    readonly eligible: number; readonly read: number; readonly failed: readonly string[]; readonly unsupported: readonly string[];
    readonly sources: readonly MarginSource[];
}
/** Only call on objects owned by this index, never supplied render highlights. */
function freezeOwned<T>(value: T): DeepReadonly<T> {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        for (const child of Object.values(value as Record<string, unknown>)) freezeOwned(child);
        Object.freeze(value);
    }
    return value as DeepReadonly<T>;
}
interface ReadMetrics {now(): number; measure(part: string, start: number): void;}
interface ScanHooks {pause(): Promise<void>; checkpoint(): Promise<void>; batch?(paths: readonly string[]): Promise<void>; pick?(entries: readonly DeepReadonly<MarginEntry>[]): void; metrics?: ReadMetrics;}
interface BookMarginsScope {folder: TFolder | null; path: string | null; current(): boolean;}
export const isPublicBookMargin = (fm: Record<string, unknown>): boolean => isScopedBookNote(fm) && matchesRetainedWriteKind(fm, 'book');

/** One app-scoped parsed index. Construction/subscription never enumerates or reads notes. */
export class MarginsIndex {
    private cache = new Map<string, Cached>();
    private sources = new Map<string, MarginSource>();
    private failed = new Set<string>();
    private pending = new Set<string>();
    private versions = new Map<string, number>();
    private reads = new Map<string, {version: number; promise: Promise<MarginSource | null>}>();
    private listeners = new Set<() => void>();
    private status: MarginsSnapshot['status'] = 'idle';
    private revision = 0;
    private eligible = 0;
    private running: Promise<void> | null = null;
    private runningObservation = -1;
    private tail: Promise<void> = Promise.resolve();
    private watched = 0;
    private unwatch: Array<() => void> = [];
    private disposed = false;
    private observationGap = false;
    private observationVersion = 0;
    private lifetime = 0;
    private populationVersion = 0;
    private populationDirty = false;
    private censusStarted = false;
    constructor(private readonly app: App, private readonly books?: BookMarginsScope) {}
    subscribe(fn: () => void): () => void {if (!this.disposed) this.listeners.add(fn);return () => this.listeners.delete(fn);}
    private alive(lifetime: number): boolean {return !this.disposed && this.lifetime === lifetime;}
    private changed(): void {if (this.disposed) return;this.revision++;for (const fn of this.listeners) {if (this.disposed) break;fn();}}
    snapshot(): MarginsSnapshot {
        return freezeOwned({status: this.status, revision: this.revision, eligible: this.eligible, read: this.sources.size,
            failed: [...this.failed], unsupported: [...this.sources.values()].filter(source => !source.data.supported).map(source => source.path), sources: [...this.sources.values()]});
    }
    /** Register against an explicit owner scope; no detached listeners or eager census. */
    watch(scope: Component): void {
        if (this.disposed) return;
        this.watched++;
        if (this.watched === 1) {
            const vault = this.app.vault, metadata = this.app.metadataCache;
            const changed = (file: {path: string}) => {if (this.affected(file.path)) this.invalidate([file.path]);};
            const structural = (paths: string[], folder: boolean) => {
                if (!paths.some(path => this.affected(path))) return;
                void this.refresh(paths, undefined, folder).catch(() => {if (!this.disposed) {this.status = 'partial';this.changed();}});
            };
            const refs = [vault.on('modify', changed), vault.on('create', changed), vault.on('delete', file => structural([file.path], !(file instanceof TFile))),
                vault.on('rename', (file, old) => structural([old, file.path], !(file instanceof TFile)))];
            this.unwatch.push(...refs.map(ref => () => vault.offref(ref)));
            if (metadata.on) {
                const refs = [metadata.on('changed', file => {if (this.inScope(file.path)) this.invalidate([file.path], false);}),
                    metadata.on('resolved', () => {
                        if (!this.censusStarted) return;
                        // Resolve-only updates reproject cached parse data through the
                        // existing queue; watching before the first census stays inert.
                        void this.refresh([...this.sources.keys()], undefined, false, false).catch(() => {if (!this.disposed) {this.status = 'partial';this.changed();}});
                    })];
                this.unwatch.push(...refs.map(ref => () => metadata.offref(ref)));
            }
        }
        scope.register(() => {
            this.watched--;
            if (!this.watched && !this.disposed) {
                for (const off of this.unwatch.splice(0)) off();
                this.observationGap = true;
                this.observationVersion++;this.populationVersion++;
                this.status = this.status === 'idle' ? 'idle' : 'stale';this.changed();
            }
        });
    }
    private affected(path: string): boolean {
        if (!this.books) return marginPathAffected(path);
        const root = this.books.path;
        return root !== null && this.books.current() && (under(root, path) || this.inScope(path) || (under(path, root) && !path.endsWith('.md')));
    }
    private inScope(path: string): boolean {
        if (this.books) return this.books.path !== null && this.books.current() && isScopedBookPath(path, {path: this.books.path});
        return !path.split('/').some(part => part.toLowerCase() === 'resume_session.md') && (path.startsWith('Library/Articles/') || path.startsWith('Library/Books/'));
    }
    private candidate(file: TFile): boolean {
        return this.books ? this.inScope(file.path) && this.app.vault.getFileByPath(file.path) === file : marginCandidate(file);
    }
    private *files(): Iterable<TFile> {
        const books = this.books;
        if (!books) {yield* this.app.vault.getMarkdownFiles(); return;}
        if (!books.folder || !books.path || !books.current()) return;
        const stack = [books.folder], root = books.path;
        while (stack.length && books.current()) {
            const folder = stack.pop()!;
            for (const child of folder.children) {
                if (!books.current()) return;
                if (child instanceof TFile && this.candidate(child)) yield child;
                else if (child instanceof TFolder && !child.path.split('/').some(part => part.toLowerCase() === 'resume_session.md')
                    && isScopedBookPath(child.path + '/file.md', {path: root})) stack.push(child);
            }
        }
    }
    private eligibleFile(file: TFile, cached?: Record<string, unknown>): boolean {
        if (!this.candidate(file)) return false;
        const fm = cached ?? this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        if (this.books) return isPublicBookMargin(fm);
        const type = marginText(fm.Type).toLowerCase();
        // Lists and Library's own Readwise placeholders sit in the source folders but are never sources themselves.
        return !['hub', 'index', 'template', 'base', 'playlist', 'readwise-inbox', 'movie', 'tv', 'tv-show', 'game', 'podcast', 'youtube-video'].includes(type);
    }
    invalidate(paths: readonly string[], body = true, descendants = paths.some(path => !path.endsWith('.md'))): void {
        if (this.disposed) return;
        const affected = paths.filter(path => this.affected(path));
        if (!affected.length) return;
        const known = new Set([...this.cache.keys(), ...this.sources.keys(), ...this.failed, ...this.pending, ...this.versions.keys(), ...this.reads.keys()]);
        const selected = new Set(affected.filter(path => this.inScope(path) && path.endsWith('.md')));
        for (const path of known) if (affected.some(parent => under(path, parent))) selected.add(path);
        for (const path of selected) {
            this.versions.set(path, (this.versions.get(path) ?? 0) + 1);
            if (body) this.cache.delete(path);
            if (descendants) this.sources.delete(path);
            this.pending.add(path);
        }
        if (descendants) {this.populationVersion++;this.populationDirty = true;}
        this.status = this.status === 'idle' ? 'idle' : 'stale';this.changed();
    }
    private decorate(file: TFile, data: ArticleBookSource): MarginSource {
        const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, book = this.books !== undefined || file.path.startsWith('Library/Books/');
        const type = marginText(fm.Type).toLowerCase();
        const supported = data.supported && (this.books ? isPublicBookMargin(fm) : !type || type === (book ? 'book' : 'article'));
        const entries = data.notes.map(entry => ({...entry, path: file.path, title: marginText(fm.Title) || file.basename,
            outlet: book ? '' : name(fm.Outlet), topic: name(fm.Topic), date: marginDate(fm), book}));
        return freezeOwned({path: file.path, book, highlights: data.all.length, notes: entries.filter(entry => entry.note.trim()).length, words: data.words, entries, data: supported === data.supported ? data : {...data, supported}});
    }
    private read(file: TFile, metrics?: ReadMetrics): Promise<MarginSource | null> {
        if (this.disposed) return Promise.resolve(null);
        const path = file.path, lifetime = this.lifetime, population = this.populationVersion;
        const version = this.versions.get(path) ?? 0, old = this.reads.get(path);
        if (old?.version === version) return old.promise;
        const promise = this.readOne(file, path, version, lifetime, population, metrics);
        if (!this.alive(lifetime)) return promise;
        this.reads.set(path, {version, promise});
        void promise.finally(() => {if (this.alive(lifetime) && this.reads.get(path)?.promise === promise) this.reads.delete(path);});
        return promise;
    }
    private async readOne(file: TFile, path: string, version: number, lifetime: number, population: number, metrics?: ReadMetrics): Promise<MarginSource | null> {
        const current = () => this.alive(lifetime) && this.populationVersion === population && file.path === path
            && (this.versions.get(path) ?? 0) === version && (!this.books || this.candidate(file));
        if (!current()) return null;
        const stillBook = () => !this.books || isPublicBookMargin(this.app.metadataCache.getFileCache(file)?.frontmatter ?? {});
        const removeNonBook = () => {this.cache.delete(path); this.sources.delete(path); this.failed.delete(path); this.pending.delete(path); return null;};
        const mtime = file.stat.mtime;
        try {
            if (!stillBook()) return removeNonBook();
            const hit = this.cache.get(path);
            let data = hit?.mtime === mtime ? hit.data : null;
            if (!data) {
                const start = metrics?.now() ?? 0;
                if (!current()) return null;
                const body = await this.app.vault.cachedRead(file);
                if (!current()) return null;
                if (!stillBook() || this.books && !isPublicBookMargin(splitMediaFrontmatter(body).fm)) return removeNonBook();
                metrics?.measure('read', start);
                const parsing = metrics?.now() ?? 0;
                if (!current()) return null;
                data = freezeOwned(prepareArticleBookSource(body));metrics?.measure('parse', parsing);
            }
            if (!current()) return null;
            if (file.stat.mtime !== mtime) {this.pending.add(path);this.cache.delete(path);return null;}
            const source = this.decorate(file, data);
            if (!current()) return null;
            this.cache.set(path, {mtime, data});
            this.sources.set(path, source);this.failed.delete(path);this.pending.delete(path);
            return source;
        } catch {
            if (current()) {this.cache.delete(path);this.sources.delete(path);this.failed.add(path);this.pending.delete(path);}
            return null;
        }
    }
    /** Only the normal Margins mount starts a census; concurrent mounts share this work. */
    scan(hooks: ScanHooks): Promise<void> {
        if (this.disposed) return Promise.resolve();
        if (this.running && this.runningObservation === this.observationVersion) return this.running;
        const lifetime = this.lifetime, observation = this.observationVersion;
        const current = () => this.alive(lifetime) && observation === this.observationVersion;
        const pass = async (population: number) => {
            const currentPopulation = () => current() && population === this.populationVersion;
            if (!currentPopulation()) return;
            this.status = 'loading';this.changed();
            if (!currentPopulation()) return;
            await hooks.pause();if (!currentPopulation()) return;
            const dated: Array<{file: TFile; date: string}> = [];
            for (const file of this.files()) {
                if (!currentPopulation()) return;
                if (!this.candidate(file)) continue;
                const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
                if (this.eligibleFile(file, fm)) dated.push({file, date: marginDate(fm)});
                await hooks.checkpoint();if (!currentPopulation()) return;
            }
            const files = dated.sort((a, b) => b.date.localeCompare(a.date) || a.file.path.localeCompare(b.file.path)).map(item => item.file);
            this.eligible = files.length;
            this.prune(new Set(files.map(file => file.path)));
            const candidates = [...files], visited = new Set<string>();let picked = false;
            while (candidates.length && !picked) {
                if (!currentPopulation()) return;
                const file = candidates.splice(Math.floor(Math.random() * candidates.length), 1)[0];
                const source = await this.read(file, hooks.metrics);if (!currentPopulation()) return;
                visited.add(file.path);
                if (source?.entries.some(entry => entry.note.split(/\s+/u).length >= 5)) {hooks.pick?.(source.entries);picked = true;}
                if (!currentPopulation()) return;
                await hooks.pause();if (!currentPopulation()) return;
            }
            for (let start = 0; start < files.length; start += 10) {
                for (const file of files.slice(start, start + 10)) {
                    if (!currentPopulation()) return;
                    if (!visited.has(file.path)) await this.read(file, hooks.metrics);
                    if (!currentPopulation()) return;
                    await hooks.checkpoint();if (!currentPopulation()) return;
                }
                this.changed();if (!currentPopulation()) return;
                await hooks.batch?.(files.slice(0, start + 10).map(file => file.path));if (!currentPopulation()) return;
                await hooks.pause();if (!currentPopulation()) return;
            }
            // Only this full, still-current pass can close an observation gap.
            this.observationGap = false;this.populationDirty = false;this.finish();this.changed();
            if (currentPopulation()) await hooks.batch?.(files.map(file => file.path));
        };
        const work = this.tail.then(async () => {
            // The normal request owns full demand until a current pass completes.
            // Population cancellation abandons an attempt, never that demand. Stay
            // on this tail job: awaiting a queued subset refresh would deadlock.
            while (current()) {
                const population = this.populationVersion;
                await pass(population);
                if (!current() || population === this.populationVersion) return;
            }
        });
        this.running = work;this.runningObservation = this.observationVersion;this.censusStarted = true;
        this.status = 'loading';this.changed();
        this.tail = work.catch(() => {if (current()) {this.status = 'partial';this.changed();}});
        const clear = () => {if (this.alive(lifetime) && this.running === work) this.running = null;};
        void work.then(clear, clear);
        return work;
    }
    private prune(paths: ReadonlySet<string>): void {
        for (const map of [this.cache, this.sources, this.failed, this.pending]) for (const path of map.keys()) if (!paths.has(path)) map.delete(path);
    }
    private finish(): void {
        this.status = this.observationGap || this.populationDirty || this.pending.size ? 'stale' : this.failed.size || this.sources.size !== this.eligible || [...this.sources.values()].some(source => !source.data.supported) ? 'partial' : 'complete';
    }
    refresh(paths: readonly string[], metrics?: ReadMetrics, descendants = paths.some(path => !path.endsWith('.md')), body = true): Promise<void> {
        if (this.disposed) return Promise.resolve();
        this.invalidate(paths, body, descendants);
        const lifetime = this.lifetime;
        const work = this.tail.then(async () => {
            if (!this.alive(lifetime)) return;
            const population = this.populationVersion;
            const current = () => this.alive(lifetime) && population === this.populationVersion;
            if (descendants) {
                // Folder reconciliation enumerates metadata only; it is not a second census.
                // No census has been requested yet: leave the inert population unknown.
                if (!this.censusStarted) return;
                const files = [...this.files()].filter(file => this.eligibleFile(file));
                if (!current()) return;
                this.eligible = files.length;this.prune(new Set(files.map(file => file.path)));
                for (const file of files) {
                    if (!current()) return;
                    // A structural fence may have interrupted the first census before
                    // unrelated sources were visited. Resume that missing demand here,
                    // through the same reader, alongside affected/pending identities.
                    if (!this.sources.has(file.path) || paths.some(parent => under(file.path, parent)) || this.pending.has(file.path)) await this.read(file, metrics);
                    if (!current()) return;
                }
                this.populationDirty = false;
            } else {
                for (const path of new Set(paths)) {
                    if (!current()) return;
                    if (!this.inScope(path)) continue;
                    const file = this.app.vault.getFileByPath(path);
                    if (file && this.eligibleFile(file)) await this.read(file, metrics);
                    else {this.cache.delete(path);this.sources.delete(path);this.failed.delete(path);this.pending.delete(path);}
                    if (!current()) return;
                }
                if (this.censusStarted) {
                    const files = [...this.files()].filter(file => this.eligibleFile(file));
                    if (!current()) return;
                    this.eligible = files.length;this.prune(new Set(files.map(file => file.path)));
                }
            }
            if (!current()) return;
            if (this.censusStarted) this.finish();
            this.changed();
        });
        this.tail = work.catch(() => {if (this.alive(lifetime)) {this.status = 'partial';this.changed();}});return work;
    }
    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;this.lifetime++;
        for (const off of this.unwatch.splice(0)) off();
        this.cache.clear();this.sources.clear();this.reads.clear();this.failed.clear();this.pending.clear();this.versions.clear();this.listeners.clear();
        this.running = null;this.eligible = 0;this.status = 'idle';
    }

}
const indexes = new WeakMap<App, MarginsIndex>();
const deferredOwners = new WeakMap<App, Component>();

/** The lazy chunk host supplies its lifetime even when only a Book requested the chunk. */
export function deferMarginsWatch(app: App, scope: Component): void {
    const existing = indexes.get(app);
    if (existing) {existing.watch(scope); return;}
    deferredOwners.set(app, scope);
    scope.register(() => {if (deferredOwners.get(app) === scope) deferredOwners.delete(app);});
}

export function getMarginsIndex(app: App): MarginsIndex {
    let index = indexes.get(app);
    if (!index) {index = new MarginsIndex(app); indexes.set(app, index);}
    const owner = deferredOwners.get(app);
    if (owner) {deferredOwners.delete(app); index.watch(owner);}
    return index;
}
export function disposeMarginsIndex(app: App): void {
    deferredOwners.delete(app); indexes.get(app)?.dispose(); indexes.delete(app);
}
