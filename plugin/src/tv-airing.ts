import type {App, Component, TFile} from 'obsidian';
import type {LibraryIndex, MediaRow} from './lens-index';
import {LEGACY_MEDIA_FOLDERS, resolveMediaFolder, type MediaFolderRevision} from './media-folders';
import {isScopedTvPath} from './tv-import-scope';
import type {TmdbDetails, TmdbEndpoint, TmdbResponse} from './providers/types';
import type {ShowProgress} from './tv-model';
import {stringValue} from './lens';
import {displayDate} from './display-format';
import {dayKey, daysFrom, newOf, upcomingOf, type AiringEntry, type AiringStore, type EpisodeRef, type Furthest} from './tv-airing-model';

export const AIRING_STORE = 'library-tv-airing';
interface AiringSelection {
    root: string;
    revision: number;
    indexRevision: number;
    flight?: Promise<void>;
}
interface AiringDeps {
    app: App;
    scope: Component;
    index: Pick<LibraryIndex, 'ready' | 'rows' | 'mediaScopeRevision' | 'scopedFolderPath' | 'isScopedMember'>;
    readMediaFolders(): MediaFolderRevision;
    ready?(): Promise<boolean>;
    tmdb: {request(endpoint: TmdbEndpoint, params: {language: string}): Promise<TmdbResponse>};
    showProgress(file: TFile): Promise<ShowProgress>;
    seasonNumber(file: TFile): number;
    now?: () => Date;
    sleep?: (ms: number) => Promise<void>;
}
const emptyEntry = (): AiringEntry => ({status: '', next: null, last: null, counts: {}, seen: null});
const emptyStore = (): AiringStore => ({v: 1, day: '', checkedAt: 0, shows: {}});
const clean = (value: unknown): string => stringValue(value ?? '').trim();
const fmOf = (row: MediaRow): Record<string, unknown> => row.frontmatter ?? {};
const idOf = (row: MediaRow): number => Number(fmOf(row).tmdb_id);
const followed = (row: MediaRow): boolean => {
    const fm = fmOf(row), id = idOf(row);
    return Number.isSafeInteger(id) && id > 0 && ['Watching', 'Queue', 'Backlog', 'Completed'].includes(clean(fm.Status)) && ['', 'Returning Series', 'In Production', 'Planned'].includes(clean(fm['Airing Status']));
};
const episodeRef = (value: TmdbDetails['next_episode_to_air']): EpisodeRef | null => value && Number.isInteger(value.season_number) && value.season_number >= 0 && Number.isInteger(value.episode_number) && value.episode_number > 0 && /^\d{4}-\d{2}-\d{2}$/u.test(value.air_date ?? '') ? {s: value.season_number, e: value.episode_number, date: value.air_date!} : null;

/** One per plugin instance. Rendering is synchronous; reads and episode recounts happen in the background. */
export class TvAiring {
    private store = emptyStore();
    private root?: string;
    private current?: AiringSelection;
    private listeners = new Set<() => void>();
    private counting: Promise<void> = Promise.resolve();
    private disposed = false;
    private started = false;
    private enabled = false;
    private layoutReady = false;
    private launchTimer?: number;
    private retryTimer?: number;
    constructor(private deps: AiringDeps) {}
    private now(): Date { return this.deps.now?.() ?? new Date(); }
    private selection() {
        if (this.disposed) return;
        const {app, index} = this.deps;
        try {
            const {selection, revision} = this.deps.readMediaFolders();
            const selected = resolveMediaFolder(app.vault, 'tv', selection);
            if ('folder' in selected && index.scopedFolderPath('tv') === selected.path) {
                const root = selected.path, indexRevision = index.mediaScopeRevision;
                if (this.current?.root !== root || this.current.revision !== revision || this.current.indexRevision !== indexRevision) {
                    this.current = {root, revision, indexRevision};
                    if (this.root !== root) this.restore(root);
                }
                return this.current;
            }
        } catch { /* Unconfirmed settings and unavailable folders suspend background reads. */ }
        this.current = undefined;
        return undefined;
    }
    private member(root: string, file: TFile): boolean {
        return isScopedTvPath(root, file.path, this.deps.app.vault.configDir) && this.deps.index.isScopedMember('tv', file);
    }
    private save(): void {
        try { this.deps.app.saveLocalStorage(AIRING_STORE, {...this.store, root: this.root}); }
        catch { /* keep the in-memory snapshot */ }
    }
    private restore(root: string): void {
        this.root = root;
        try {
            const value = this.deps.app.loadLocalStorage(AIRING_STORE) as (AiringStore & {root?: string}) | null;
            this.store = value?.v === 1 && (value.root ?? LEGACY_MEDIA_FOLDERS.tv) === root
                && typeof value.day === 'string' && Number.isFinite(value.checkedAt) && value.shows && typeof value.shows === 'object' ? value : emptyStore();
        } catch { this.store = emptyStore(); }
    }
    async load(): Promise<void> {
        await this.deps.index.ready;
        if (this.deps.ready && !await this.deps.ready()) return;
        await this.recount();
    }
    start(): void {
        if (this.started) return;
        this.started = true;
        const {app, scope} = this.deps;
        let changedTimer = 0;
        scope.register(() => { this.setEnabled(false); this.disposed = true; window.clearTimeout(changedTimer); this.listeners.clear(); });
        scope.registerEvent(app.metadataCache.on('changed', file => {
            const selected = this.selection();
            if (!selected || !isScopedTvPath(selected.root, file.path, app.vault.configDir)) return;
            window.clearTimeout(changedTimer);
            changedTimer = window.setTimeout(() => { if (this.selection() === selected) void this.recount().catch(() => undefined); }, 600);
        }));
        void this.load().catch(() => undefined);
        app.workspace.onLayoutReady(() => {
            if (this.disposed) return;
            this.layoutReady = true;
            this.schedule();
        });
    }
    setEnabled(enabled: boolean): void {
        if (this.disposed || this.enabled === enabled) return;
        this.enabled = enabled;
        // Invalidate a running pass, including one currently waiting between shows.
        this.current = undefined;
        window.clearTimeout(this.launchTimer);
        window.clearInterval(this.retryTimer);
        this.schedule();
    }
    private schedule(): void {
        if (!this.layoutReady || !this.enabled || this.disposed) return;
        this.launchTimer = window.setTimeout(() => { void this.refresh(); }, 20000);
        this.retryTimer = window.setInterval(() => { void this.refresh(); }, 3600000);
    }
    onChange(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
    refresh(): Promise<void> {
        if (!this.enabled) return Promise.resolve();
        const selected = this.selection();
        if (!selected || this.store.day === dayKey(this.now())) return Promise.resolve();
        if (selected.flight) return selected.flight;
        selected.flight = this.readPass(selected).catch(() => undefined).finally(() => { selected.flight = undefined; });
        return selected.flight;
    }
    private async readPass(selected: AiringSelection): Promise<void> {
        await this.deps.index.ready;
        if (this.selection() !== selected || this.store.day === dayKey(this.now())) return;
        const day = dayKey(this.now()), updates: Record<string, AiringEntry> = {};
        const rows = this.deps.index.rows('tv').filter(row => this.member(selected.root, row.file) && followed(row) && (clean(fmOf(row)['Airing Status']) !== '' || !['Ended', 'Canceled'].includes(this.store.shows[String(idOf(row))]?.status)));
        const targets = [...new Map(rows.map(row => [idOf(row), row.file]))];
        for (const [i, [id, file]] of targets.entries()) {
            if (i) await (this.deps.sleep?.(500) ?? new Promise(resolve => window.setTimeout(resolve, 500)));
            if (this.selection() !== selected || !this.member(selected.root, file)) return;
            try {
                const data = await this.deps.tmdb.request(`tv/${id}`, {language: 'en-US'}) as TmdbDetails;
                if (this.selection() !== selected || !this.member(selected.root, file)) return;
                const counts: Record<string, number> = {};
                for (const season of data.seasons ?? []) if (season.season_number > 0 && Number.isInteger(season.season_number) && Number.isInteger(season.episode_count) && season.episode_count >= 0) counts[String(season.season_number)] = season.episode_count;
                updates[String(id)] = {status: data.status ?? '', next: episodeRef(data.next_episode_to_air), last: episodeRef(data.last_episode_to_air), counts, seen: this.store.shows[String(id)]?.seen ?? null};
            } catch (error) {
                if ((error as {status?: number})?.status === 404) continue;
                return;
            }
        }
        if (this.selection() !== selected || targets.some(([, file]) => !this.member(selected.root, file))) return;
        for (const [id, entry] of Object.entries(updates)) this.store.shows[id] = {...entry, seen: this.store.shows[id]?.seen ?? null};
        this.store.day = day; this.store.checkedAt = this.now().getTime();
        this.save();
        await this.recount();
    }
    recount(): Promise<void> {
        const selected = this.selection();
        if (!selected) return Promise.resolve();
        // Serialize metadata bursts and refresh/load so an older async read cannot overwrite newer progress.
        this.counting = this.counting.catch(() => undefined).then(async () => {
            await this.deps.index.ready;
            if (this.selection() !== selected) return;
            const pending = new Map<string, Furthest | null>();
            for (const row of this.deps.index.rows('tv').filter(followed)) {
                if (!this.member(selected.root, row.file)) continue;
                const progress = await this.deps.showProgress(row.file);
                if (this.selection() !== selected || !this.member(selected.root, row.file)) return;
                let seen: Furthest | null = null;
                for (const season of progress.seasons) {
                    const s = this.deps.seasonNumber(season.season), watched = season.episodes.filter(episode => episode.watched).map(episode => episode.n);
                    if (s > 0 && watched.length && (!seen || s > seen.s || s === seen.s && Math.max(...watched) > (seen.e ?? 0))) seen = {s, e: Math.max(...watched)};
                }
                if (!seen && clean(fmOf(row).Status) === 'Completed') seen = {s: Number(fmOf(row)['Total Seasons']), e: null};
                pending.set(String(idOf(row)), seen);
            }
            let changed = false;
            for (const [id, seen] of pending) {
                const entry = this.store.shows[id] ??= emptyEntry();
                if (entry.seen?.s !== seen?.s || entry.seen?.e !== seen?.e) { entry.seen = seen; changed = true; }
            }
            if (changed) { this.save(); for (const listener of this.listeners) listener(); }
        });
        return this.counting;
    }
    fresh(rows: MediaRow[], today: Date): Array<{row: MediaRow; news: Exclude<ReturnType<typeof newOf>, null>; date: string}> {
        const selected = this.selection();
        if (!selected) return [];
        return rows.filter(row => this.member(selected.root, row.file) && followed(row)).flatMap(row => {
            const entry = this.store.shows[String(idOf(row))], news = entry && newOf(entry, today);
            return news ? [{row, news, date: entry.last!.date}] : [];
        }).sort((a, b) => b.date.localeCompare(a.date) || a.row.title.localeCompare(b.row.title));
    }
    upcoming(rows: MediaRow[], today: Date): Array<{row: MediaRow; ref: EpisodeRef}> {
        const selected = this.selection();
        if (!selected) return [];
        return rows.filter(row => this.member(selected.root, row.file) && followed(row) && fmOf(row)['Suppress From Upcoming'] !== true).flatMap(row => {
            const entry = this.store.shows[String(idOf(row))], ref = entry && upcomingOf(entry, today);
            return ref ? [{row, ref}] : [];
        }).sort((a, b) => a.ref.date.localeCompare(b.ref.date) || a.row.title.localeCompare(b.row.title));
    }
    nextFact(file: TFile, today: Date): string {
        const selected = this.selection();
        if (!selected || !this.member(selected.root, file)) return '';
        const row = this.deps.index.rows('tv').find(row => row.file.path === file.path);
        if (!row || !followed(row)) return '';
        const entry = this.store.shows[String(idOf(row))], ref = entry && upcomingOf(entry, today);
        if (!ref) return '';
        const weekday = new Intl.DateTimeFormat('en', {weekday: 'short', timeZone: 'UTC'}).format(new Date(`${ref.date}T00:00:00Z`));
        return `Next: S${ref.s} E${ref.e} · ${weekday} ${displayDate(ref.date, ref.date.slice(0, 4) !== String(today.getFullYear()))}`;
    }
    checkedDays(today: Date): number | null { return this.selection() && this.store.checkedAt > 0 ? -daysFrom(dayKey(new Date(this.store.checkedAt)), today) : null; }
}
