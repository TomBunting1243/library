import {prepareFuzzySearch, setIcon, type App, type TFile} from 'obsidian';
import {MobileSuggestModal} from './mobile-sheet';
import {CREATION_ROOTS, providerIdentities, type CreationMedium} from './media-creation';
import {hasGoogleBooksLinkEvidence, parseMediaLink} from './media-lens-schemas';
import {lookupBookCatalogues, type BookLookupInfo} from './list-add-books';
import {bookSheetVisible, paintGoogleSource} from './google-list-display';
import {bookIdentityConflict, bookProviderIdentities, comparableBookId, pinnedGoogleBook} from './book-provider-identities';
import type {PlaylistAddHandoff, PlaylistPageDeps} from './playlist-page';

type Pick = PlaylistAddHandoff['pick'];
type Catalogue = {kind: 'catalogue'; rank?: number; existing?: 'In Library' | 'Already on this playlist' | 'Conflicting identity'; local?: TFile; title: string; note: string; pick: Pick};
export type PlaylistAddItem = {kind: 'library'; file: TFile} | Catalogue | {kind: 'status'; text: string; searchOpen?: boolean; query?: string};
const bookLink = (query: string) => parseMediaLink(hasGoogleBooksLinkEvidence(query) ? query : query.replace(/^isbn(?:-1[03])?:\s*/iu, ''));
const malformedGoogleInput = (query: string) => hasGoogleBooksLinkEvidence(query) && !bookLink(query);
const SOURCES = {movie: 'TMDB', game: 'IGDB', book: 'Open Library'};
/** A synchronous library list, with one serialized, debounced catalogue request. */
export class PlaylistAddPicker extends MobileSuggestModal<PlaylistAddItem> {
    private readonly prepared: {file: TFile; text: string}[];
    private readonly identities: Set<string>;
    private readonly books: ReadonlyMap<string, TFile | null>;
    private readonly savedIds = new Map<TFile, string[]>();
    private readonly googlePins = new Map<TFile, string>();
    private readonly offered: Set<TFile>;
    private readonly cache = new Map<string, Catalogue[] | null>();
    private readonly notes = new Map<string, BookLookupInfo>();
    private readonly googleOffers = new WeakMap<Catalogue, {pick: Pick; existing?: Catalogue['existing']; local?: TFile}>();
    private manualOpen = '';
    private pendingChoice?: PlaylistAddItem;
    private query = '';
    private timer?: number;
    private readonly timers: Window;
    private flight = false;
    private ready = false;
    private closed = false;
    private generation = 0;
    constructor(app: App, files: TFile[], private readonly medium: CreationMedium, private readonly providers: PlaylistPageDeps['providers'], title: string, private readonly library: (file: TFile) => void, private readonly catalogue: (pick: Pick) => void, private readonly release?: () => void, private readonly scopedBooks?: {bookFiles?: Iterable<readonly [string, TFile | null]>; bookFrontmatter?: ReadonlyMap<TFile, Record<string, unknown>>; ids: ReadonlySet<string>; active: () => boolean}) {
        super(app);
        this.timers = this.modalEl.ownerDocument.defaultView ?? window;
        this.prepared = files.map(file => ({file, text: file.basename}));
        this.identities = new Set(scopedBooks?.ids ?? app.vault.getMarkdownFiles().filter(f => f.name !== 'RESUME_SESSION.md' && f.path.startsWith(CREATION_ROOTS[medium] + '/')).flatMap(f => providerIdentities(medium, app.metadataCache.getFileCache(f)?.frontmatter ?? {})));
        this.offered = new Set(files);
        const books = new Map<string, TFile | null>();
        for (const [id, file] of scopedBooks?.bookFiles ?? []) {
            const key = comparableBookId(id);
            books.set(key, books.has(key) && books.get(key) !== file ? null : file);
            if (file) this.savedIds.set(file, [...(this.savedIds.get(file) ?? []), id]);
        }
        this.books = books;
        for (const [file, fm] of scopedBooks?.bookFrontmatter ?? []) {
            const pin = pinnedGoogleBook(fm);
            if (pin.kind === 'google') this.googlePins.set(file, pin.id);
        }
        if (medium === 'book') this.identities = new Set([...this.identities].map(comparableBookId));
        this.limit = Math.max(files.length, 32);
        this.setPlaceholder(`Add to ${title}…`);
        this.emptyStateText = "Every title's already here";
        this.modalEl.addClass('library-ui', 'library-playlist-add');
    }
    getSuggestions(raw: string): PlaylistAddItem[] {
        const query = raw.trim();
        const link = this.medium === 'book' ? bookLink(query) : null;
        const pinned = link?.source === 'googlebooks';
        const owned = pinned && this.books.has('google:' + link.id);
        const invalidLink = this.medium === 'book' && malformedGoogleInput(query);
        const legacy = this.medium === 'book' && (owned || invalidLink || pinned && !this.providers.googleBooks);
        if (query !== this.query) {
            if (this.medium === 'book' && this.cache.get(this.query) === null) {this.cache.delete(this.query); this.notes.delete(this.query);}
            this.query = query; this.generation++; this.manualOpen = ''; this.pendingChoice = undefined; this.ready = false; this.timers.clearTimeout(this.timer);
            if (!legacy && query.length >= 2 && !this.cache.has(query)) this.timer = this.timers.setTimeout(() => {this.ready = true; void this.fetch();}, 260);
        }
        else if (this.medium === 'book' && !legacy && query.length >= 2 && !this.closed && !this.timer && !this.ready && !this.flight
            && !this.cache.has(query) && bookSheetVisible(this.modalEl, this.containerEl)) {
            this.timer = this.timers.setTimeout(() => {this.ready = true; void this.fetch();}, 260);
        }
        if (legacy) {
            const file = link?.source === 'googlebooks' && this.books.get('google:' + link.id);
            if (file && link?.source === 'googlebooks' && this.googlePins.get(file) === link.id && !bookIdentityConflict(this.savedIds.get(file) ?? [], [])) {
                return this.offered.has(file) ? [{kind: 'library', file}] : [{kind: 'status', text: 'Already on this playlist'}];
            }
            return [{kind: 'status', text: owned ? 'Conflicting book identities in Library.' : invalidLink ? 'Invalid Google Books volume link.' : 'Configure Google Books to look up this volume.'}];
        }
        const search = prepareFuzzySearch(query);
        const matches = query
            ? this.prepared.map(row => ({row, match: search(row.text)})).filter(row => row.match).sort((a, b) => b.match!.score - a.match!.score).slice(0, 20).map(({row}) => row)
            : this.prepared;
        const rows: PlaylistAddItem[] = pinned ? [] : matches.map(({file}) => ({kind: 'library', file}));
        if (query.length < 2) return rows;
        const result = this.cache.get(query), info = this.notes.get(query);
        const source = this.medium === 'book' && this.providers.googleBooks ? 'book catalogues' : SOURCES[this.medium];
        if (result?.length) rows.push(...result);
        else if (!info?.note) rows.push({kind: 'status', text: result === undefined ? `Searching ${source}…` :
            result === null ? this.medium === 'book' ? 'Couldn’t reach ' + source + '. Try again.' : "Can't search right now" : `No other matches on ${source}`});
        if (info?.note) rows.push({kind: 'status', text: info.note});
        if (info?.allowOpenLibrary) rows.push({kind: 'status', text: 'Search Open Library', searchOpen: true, query});
        return rows;
    }
    private async fetch(): Promise<void> {
        if (this.closed || this.scopedBooks?.active() === false || this.flight || !this.ready || this.query.length < 2 || this.cache.has(this.query)) return;
        const query = this.query, generation = this.generation;
        this.flight = true;
        const current = () => !this.closed && this.scopedBooks?.active() !== false && generation === this.generation
            && (this.medium !== 'book' || bookSheetVisible(this.modalEl, this.containerEl));
        let result: Catalogue[] | null;
        const info: BookLookupInfo = {};
        try {result = await this.search(query, current, info);} catch {result = null;}
        this.flight = false;
        if (this.closed || this.scopedBooks?.active() === false) return;
        if (generation === this.generation) {
            if (!current()) {this.ready = false; this.timer = undefined; return;}
            this.cache.set(query, result);
            this.notes.set(query, info);
            queueMicrotask(() => {if (!this.closed && generation === this.generation && this.modalEl.isConnected) this.inputEl.dispatchEvent(new Event('input'));});
        } else if (this.ready) void this.fetch();
    }
    private async search(query: string, current: () => boolean, info: BookLookupInfo): Promise<Catalogue[]> {
        const make = (title: string, note: string[], source: Pick['source'], id: string): Catalogue => ({kind: 'catalogue', title, note: note.filter(Boolean).join(' · '), pick: {source, medium: this.medium, id}});
        if (this.medium === 'movie') return (await this.providers.tmdb.search('movie', query)).results.filter(row => !this.identities.has('tmdb:' + row.id)).slice(0, 10).map(row => make(row.title ?? '', [row.release_date?.slice(0, 4) ?? ''], 'tmdb', String(row.id)));
        if (this.medium === 'book') {
            const link = bookLink(query);
            const saved = link?.source === 'isbn' && this.books.get(comparableBookId('isbn:' + link.id));
            const verifyParent = Boolean(saved && this.savedIds.get(saved)?.some(id => /^openlibrary:OL\d+W$/u.test(id)));
            const seeds = await lookupBookCatalogues(this.providers, query, link, current, verifyParent, info, this.manualOpen === query);
            const results = seeds.map(seed => {
                const year = seed.published?.match(/\d{4}/u)?.[0] ?? '';
                const google = seed.reviewedGoogle;
                const row = make(seed.title, [seed.authors.join(', '), year, google ? 'Google Books edition' : seed.id.startsWith('/books/') ? 'Edition' : 'Work'], google ? 'googlebooks' : 'openlibrary', seed.id);
                if (google) {row.rank = seed.rank; row.pick.reviewedGoogle = google; row.pick.isbn10 = seed.isbn10; row.pick.isbn13 = seed.isbn13;}
                row.pick.title = seed.title;
                row.pick.authors = seed.authors;
                row.pick.year = year;
                if (seed.cover) row.pick.cover = seed.cover;
                if (seed.categories?.length) row.pick.categories = seed.categories;
                row.pick.isbn = link?.source === 'isbn' ? link.id : seed.isbn13 || seed.isbn10;
                const rawIds = bookProviderIdentities({[google ? 'Google Books ID' : 'Open Library Key']: seed.id, 'ISBN 13': seed.isbn13, 'ISBN 10': seed.isbn10});
                const ids = rawIds.map(comparableBookId);
                const matches = new Set(ids.filter(key => this.books.has(key)).map(key => this.books.get(key)));
                if (!matches.size && !ids.some(key => this.identities.has(key))) return row;
                const file = matches.size === 1 && matches.values().next().value;
                row.existing = 'In Library';
                if (file && (google && this.googlePins.get(file) !== seed.id || bookIdentityConflict(this.savedIds.get(file) ?? [], rawIds, seed.verifiedWork))) {if (google) row.existing = 'Conflicting identity'; return row;}
                if (file && !this.offered.has(file)) row.existing = 'Already on this playlist';
                else if (file) row.local = file;
                return row;
            });
            for (const row of results) if (row.pick.source === 'googlebooks') {
                this.googleOffers.set(row,{pick:structuredClone(row.pick),existing:row.existing,local:row.local});
            }
            // The native picker selects the first suggestion and owns Enter and arrow navigation.
            return results.some(row => row.pick.source === 'googlebooks') ? results : results.sort((a, b) => Number(Boolean(a.existing && !a.local)) - Number(Boolean(b.existing && !b.local)));
        }
        const escaped = query.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"');
        const rows = await this.providers.igdb.request('games', `search "${escaped}"; fields id,name,slug,first_release_date,platforms.abbreviation,platforms.name; limit 20;`);
        return rows.filter(row => !this.identities.has('igdb:' + row.id)).slice(0, 10).map(row => make(String(row.name ?? ''), [row.first_release_date ? String(new Date(row.first_release_date * 1000).getUTCFullYear()) : '', (row.platforms ?? []).map(p => (p as typeof p & {abbreviation?: string}).abbreviation ?? p.name).filter(Boolean).slice(0, 2).join(', ')], 'igdb', String((row as typeof row & {slug?: string}).slug ?? '')));
    }
    renderSuggestion(row: PlaylistAddItem, el: HTMLElement): void {
        if (row.kind === 'status' && !row.searchOpen || row.kind === 'catalogue' && row.existing && !row.local) el.setAttribute('aria-disabled', 'true');
        if (row.kind !== 'catalogue') {
            el.setText(row.kind === 'library' ? row.file.basename : row.text);
            return;
        }
        el.addClass('mod-complex');
        const content = el.createDiv({cls: 'suggestion-content'});
        if (row.pick.source === 'googlebooks') paintGoogleSource(content, row.pick.id, row.rank);
        else if (row === this.cache.get(this.query)?.[0]) {
            content.createDiv({cls: 'suggestion-note', text: `From ${SOURCES[this.medium]}`});
        }
        content.createDiv({cls: 'suggestion-title', text: row.title});
        content.createDiv({cls: 'suggestion-note', text: row.note});
        if (row.existing) {
            content.createDiv({cls: 'suggestion-note', text: row.existing});
            if (!row.local) return;
        }
        const aux = el.createDiv({cls: 'suggestion-aux'}); setIcon(aux.createSpan(), 'plus'); aux.createSpan({text: 'Add'});
    }
    private offeredLibrary(file: TFile): boolean {
        if (!this.offered.has(file)) return false;
        const link = bookLink(this.query);
        // A stale fuzzy-library row cannot authorize an association with an explicit volume.
        return link?.source !== 'googlebooks' || this.books.get('google:' + link.id) === file
            && this.googlePins.get(file) === link.id && !bookIdentityConflict(this.savedIds.get(file) ?? [], []);
    }
    private approved(row: Catalogue): boolean {
        const offer = this.googleOffers.get(row);
        if (!offer) return row.pick.source !== 'googlebooks';
        return offer.existing === row.existing && offer.local === row.local && JSON.stringify(offer.pick) === JSON.stringify(row.pick);
    }
    private searchOpen(row: PlaylistAddItem): boolean {
        if (row.kind !== 'status' || !row.searchOpen) return false;
        if (!this.closed && row.query === this.query && bookSheetVisible(this.modalEl, this.containerEl) && this.notes.get(this.query)?.allowOpenLibrary) {
            this.manualOpen = this.query; this.generation++; this.ready = true; this.cache.delete(this.query); this.notes.delete(this.query); void this.fetch();
        }
        return true;
    }
    selectSuggestion(row: PlaylistAddItem, event: MouseEvent | KeyboardEvent): void {
        if (this.searchOpen(row)) return;
        if (this.medium === 'book' && (malformedGoogleInput(this.query) || !bookSheetVisible(this.modalEl, this.containerEl) || this.scopedBooks?.active() === false || this.closed)) return;
        if (this.medium === 'book' && row.kind === 'library' && !this.offeredLibrary(row.file)) return;
        if (row.kind === 'catalogue' && (!this.approved(row) || row.existing && !row.local || this.medium === 'book' && !this.cache.get(this.query)?.includes(row))) return;
        this.pendingChoice = row;
        queueMicrotask(() => {if (this.pendingChoice === row) this.pendingChoice = undefined;});
        if (row.kind === 'library' || row.kind === 'catalogue') super.selectSuggestion(row, event);
    }
    onChooseSuggestion(row: PlaylistAddItem): void {
        if (this.searchOpen(row)) return;
        const accepted = this.pendingChoice === row;
        this.pendingChoice = undefined;
        if (this.medium === 'book' && (malformedGoogleInput(this.query) || this.scopedBooks?.active() === false || !accepted && (this.closed || !bookSheetVisible(this.modalEl, this.containerEl))
            || row.kind === 'catalogue' && (!this.approved(row) || !this.cache.get(this.query)?.includes(row)) || row.kind === 'library' && !this.offeredLibrary(row.file))) return;
        if (row.kind === 'library') this.library(row.file);
        else if (row.kind === 'catalogue') {
            if (row.local) this.library(row.local);
            else if (!row.existing) this.catalogue(this.googleOffers.get(row)?.pick ?? row.pick);
        }
    }
    close(): void {
        this.closed = true;
        this.generation++;
        this.timers.clearTimeout(this.timer);
        this.release?.();
        super.close();
    }
}

/** TV membership is local. There is no catalogue or title creation route in this picker. */
export class TvPlaylistAddPicker extends MobileSuggestModal<TFile> {
    private picked = false;
    constructor(app: App, private readonly shows: TFile[], title: string,
        private readonly choose: (file: TFile) => void, private readonly release: () => void, created = false) {
        super(app);
        this.limit = Math.max(shows.length, 32);
        this.modalEl.addClass('library-ui', 'library-playlist-add');
        this.setPlaceholder(`Add to ${title}…`);
        this.emptyStateText = shows.length ? 'No matching shows' : 'No more shows to add';
        const header = this.modalEl.createDiv({cls: 'library-playlist-add-header'});
        header.createSpan({text: 'Add shows from your TV library.'});
        header.createEl('button', {text: created ? 'Skip' : 'Close', attr: {type: 'button'}}).addEventListener('click', () => {this.picked = true; this.close();});
        this.modalEl.prepend(header);
    }
    getSuggestions(raw: string): TFile[] {
        const query = raw.trim();
        if (!query) return this.shows;
        const match = prepareFuzzySearch(query);
        return this.shows.filter(file => match(file.basename));
    }
    renderSuggestion(file: TFile, el: HTMLElement): void {
        el.addClass('mod-complex');
        const content = el.createDiv({cls: 'suggestion-content'});
        content.createDiv({cls: 'suggestion-title', text: file.basename});
        content.createDiv({cls: 'suggestion-note', text: file.path});
    }
    onChooseSuggestion(file: TFile): void {
        if (!this.picked && this.shows.includes(file)) {this.picked = true; this.choose(file);}
    }
    close(): void {this.release(); super.close();}
}
