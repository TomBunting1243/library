import {moviePersonLink} from './person-paths';
import {Notice, type App, type TFile} from 'obsidian';
import {validDate} from './game-edits-core';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {MetadataUpdateModal} from './metadata-update-modal';
import {MobileSuggestModal} from './mobile-sheet';
import type {FolderPersonal} from './folder-personal';
import type {ProductionEdits} from './production-edits';
import {captureNativeTitle, type NativeTitleNote} from './native-title-note';
import {resolveFrontmatter, resolveProperty} from './props';
import {LEGACY_MEDIA_FOLDERS, validComponent} from './media-folders';
import {isTitleCandidate} from './manual-title-matches';
import {isScopedMovieChild} from './movie-note-eligibility';
import {isScopedGameCreationCandidate} from './game-note-eligibility';
import {claimProviderIds} from './provider-id-claims';
import type {IgdbGame, Page, TmdbDetails, TmdbImage, TmdbItem} from './providers/types';
import {tvToday, type TvWritePlan} from './tv-writer';
import {syncGeneratedFacts} from './generated-facts';
import {factDateKey} from './fact-age';

export interface MovieMetadataProvider {
    details(id: number): Promise<TmdbDetails>;
    search(query: string): Promise<Page<TmdbItem>>;
    images(id: number): Promise<{backdrops?: TmdbImage[]}>;
}
export interface GameMetadataProvider {
    details(id: number): Promise<IgdbGame | null>;
    search(query: string): Promise<IgdbGame[]>;
}

type Fields = Record<string, unknown>;
type Kind = 'movie' | 'game';
type Check = (source?: string) => void;
type Candidate = {id: number; title: string; year?: string; current?: true};
const keys = {movie: ['tmdb_id', 'TMDBId', 'TMDB ID'], game: ['IGDB ID']};
const imdbKeys = ['imdb_id', 'IMDBId', 'IMDB ID'];
const trim = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const scalar = (value: unknown) => typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
const titleValue = (value: unknown) => trim(value).replace(/[\r\n]+/gu, ' ');

function identity<T>(fm: Fields, spellings: string[], normalize: (value: unknown) => T | undefined): T | undefined {
    let known: T | undefined;
    for (const key of spellings) {
        const raw = fm[key];
        if (raw == null || raw === '') continue;
        const value = normalize(raw);
        if (value === undefined || known !== undefined && known !== value) throw new Error('The provider IDs need review.');
        known = value;
    }
    return known;
}
const providerNumber = (value: unknown) => /^\d+$/u.test(scalar(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : undefined;
const imdbNumber = (value: unknown) => /^tt\d+$/iu.test(trim(value)) ? trim(value).toLowerCase() : undefined;

export function titleProviderId(fm: Fields, kind: Kind): number | undefined {
    return identity(fm, keys[kind], providerNumber);
}

const release = (timestamp: unknown) => {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return '';
    const date = new Date(timestamp * 1000);
    if (!Number.isFinite(date.valueOf())) return '';
    return date.toISOString().slice(0, 10);
};
const names = (rows: Array<{name: string}> | undefined) => Array.isArray(rows) ? [...new Set(rows.map(row => titleValue(row?.name)).filter(Boolean))] : [];
const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

interface TitlePlan extends TvWritePlan {
    rematch?: {current: string; candidate: string; retained: string[]; unchanged: string};
    synced: string[];
    skipped: string[];
}

function factSection(key: string) {
    if (key === 'Developer' || key === 'Publisher') return 'Credits';
    if (key === 'production_budget_usd' || key === 'worldwide_gross_usd') return 'Box office';
    return 'Details';
}

function factLabel(key: string) {
    if (keys.movie.includes(key)) return 'TMDB ID';
    if (imdbKeys.includes(key)) return 'IMDb ID';
    if (key === 'release_date_region') return 'Release region';
    if (key === 'release_date_type') return 'Release type';
    if (key === 'release_date_source') return 'Release date source';
    if (key === 'display_cover') return 'Poster';
    if (key === 'display_banner') return 'Banner';
    if (key === 'production_budget_usd') return 'Production budget';
    if (key === 'worldwide_gross_usd') return 'Worldwide gross';
    if (key === 'tmdb_rating') return 'TMDB rating';
    return key;
}

export function titleMetadataPlan(note: Pick<NativeTitleNote, 'fm' | 'body' | 'path' | 'before'>, kind: Kind, id: number, data: TmdbDetails | IgdbGame, checked = tvToday(), peopleVault?: App['vault']): TitlePlan {
    const {fm, body, path, before} = note, next = {...fm};
    if (providerNumber(id) === undefined || data.id !== id) throw new Error('The provider returned a different title.');
    const originalId = titleProviderId(fm, kind);
    const matchedTitle = 'name' in data && kind === 'game' ? titleValue(data.name) : titleValue((data as TmdbDetails).title);
    if (!matchedTitle) throw new Error('The provider returned incomplete title information.');
    const changes: TvWritePlan['changes'] = [];
    const update = (key: string, value: unknown, extra: string[] = []) => {
        if (value === undefined || value === '' || Array.isArray(value) && !value.length) return;
        const spellings = [...new Set([...resolveProperty(fm, key).present, ...extra.filter(name => Object.hasOwn(fm, name))])];
        if (!spellings.length) spellings.push(key);
        const display = (entry: unknown): string => {
            if (entry == null || entry === '') return '—';
            if (Array.isArray(entry)) return entry.map(display).join(', ');
            if (typeof entry === 'string') return entry;
            if (typeof entry === 'number' || typeof entry === 'boolean') return String(entry);
            return JSON.stringify(entry) ?? '—';
        };
        for (const spelling of spellings) {
            const old = fm[spelling];
            if (JSON.stringify(old) === JSON.stringify(value)) continue;
            next[spelling] = value;
            changes.push({group: 'Changed', label: spelling, before: display(old), after: display(value)});
        }
    };
    if (originalId !== id) update(keys[kind][0], id, keys[kind]);
    if (kind === 'movie') {
        const movie = data as TmdbDetails & {production_companies?: Array<{name: string}>;budget?: number;revenue?: number};
        const oldImdb = identity(fm, imdbKeys, imdbNumber);
        const newImdb = imdbNumber(movie.imdb_id ?? movie.external_ids?.imdb_id);
        if (originalId !== id && oldImdb && !newImdb) throw new Error('The new match has no IMDb ID to verify.');
        if (newImdb !== oldImdb) update('imdb_id', newImdb, imdbKeys);
        if (!fm.release_date_region && !fm.release_date_source && !fm.release_date_type && validDate(movie.release_date)) {
            update('Release Date', movie.release_date);
            update('Year', movie.release_date?.slice(0, 4));
        }
        update('Runtime', positive(movie.runtime));
        update('Genres', names(movie.genres));
        const crew = Array.isArray(movie.credits?.crew) ? movie.credits.crew : [];
        // A linked credit can be a hand-picked target or alias in a mixed list.
        const updateCredits = (key: string, values: string[]) => {
            if (resolveProperty(fm, key).present.some(name => [fm[name]].flat().some(value => trim(value).includes('[[')))) return;
            update(key, values.map(name => moviePersonLink(name, peopleVault)));
        };
        updateCredits('Director', names(crew.filter(row => row?.job === 'Director')));
        updateCredits('Writer', names(crew.filter(row => ['Writer', 'Screenplay', 'Story'].includes(row?.job ?? ''))).slice(0, 5));
        updateCredits('Starring', names(movie.credits?.cast).slice(0, 10));
        update('Production Companies', names(movie.production_companies));
        update('tmdb_rating', positive(movie.vote_count) ? positive(movie.vote_average) : undefined);
        update('production_budget_usd', positive(movie.budget));
        update('worldwide_gross_usd', positive(movie.revenue));
    } else {
        const game = data as IgdbGame, date = release(game.first_release_date);
        if (validDate(date)) {
            update('Release Date', date);
            update('Release Year', date.slice(0, 4));
        }
        const companies = Array.isArray(game.involved_companies) ? game.involved_companies : [];
        // A linked field is curated. Preserve the complete value, including mixed lists and aliases.
        const updateNames = (key: string, values: string[]) => {
            if (resolveProperty(fm, key).present.some(name => [fm[name]].flat().some(value => trim(value).includes('[[')))) return;
            update(key, values);
        };
        updateNames('Developer', names(companies.filter(row => row?.developer).map(row => row.company)));
        updateNames('Publisher', names(companies.filter(row => row?.publisher).map(row => row.company)));
        updateNames('Platforms', names(game.platforms));
        update('Genres', names(game.genres));
    }
    update(factDateKey(kind), checked);
    const facts = syncGeneratedFacts(kind, body, fm, next);
    let rematch: TitlePlan['rematch'];
    if (kind === 'movie' && originalId !== id) {
        const movie = data as TmdbDetails;
        const previousImdb = identity(fm, imdbKeys, imdbNumber);
        if (originalId !== undefined || previousImdb && previousImdb !== identity(next, imdbKeys, imdbNumber)) {
            // The note has no reliable ownership marker for these values. Keep them visible and intact.
            const retained: string[] = [];
            const seen = new Set<string>();
            for (const key of ['Title', 'Year', 'Release Year', 'Release Date', 'release_date_region', 'release_date_type',
                'release_date_source', 'display_cover', 'display_banner', 'Director', 'Writer', 'Starring', 'Production Companies',
                'Runtime', 'Genres', 'tmdb_rating', 'production_budget_usd', 'worldwide_gross_usd']) {
                for (const name of resolveProperty(fm, key).present) {
                    if (seen.has(name) || changes.some(change => change.label === name)) continue;
                    seen.add(name);
                    const value = fm[name];
                    if (value == null || value === '' || Array.isArray(value) && !value.length) continue;
                    retained.push(factLabel(name) + ' · ' + (Array.isArray(value) ? value.join(', ') : scalar(value) || JSON.stringify(value)));
                }
            }
            const current = [titleValue(fm.Title) || path.split('/').pop(), scalar(fm.Year || fm['Release Year'] || fm['Release Date']).slice(0, 4),
                originalId ? 'TMDB ' + originalId : previousImdb].filter(Boolean).join(' · ');
            const candidate = [matchedTitle, validDate(movie.release_date) ? movie.release_date : '', 'TMDB ' + id].filter(Boolean).join(' · ');
            const unchanged = ['file name', body.trim() && 'writing', (fm.display_cover || fm.display_banner || /!\[/u.test(body)) && 'artwork',
                /^#{2,3} Credits\b/mu.test(body) && 'credits section', (fm['Date Completed'] || fm.Rewatches || fm.TimesCompleted) && 'watch history'];
            rematch = {current, candidate, retained, unchanged: unchanged.filter(Boolean).join(', ')};
        }
    }
    const documents = changes.length ? [{path, before, content: preserveMediaFrontmatter(before, next, facts.body)}] : [];
    return {documents, changes, ...(rematch && {rematch}), synced: facts.synced, skipped: facts.skipped, label: matchedTitle + ' · Information updated'};
}

class MatchPicker extends MobileSuggestModal<Candidate> {
    private picked = false;
    constructor(app: App, private readonly current: Candidate | undefined, private readonly initial: string,
        private readonly source: string, private readonly search: (query: string) => Promise<Candidate[]>, private readonly done: (result: Candidate | null) => void) {
        super(app);
        this.setPlaceholder('Search ' + source);
    }
    onOpen(): void {
        this.modalEl.addClass('library-match-picker', 'library-ui');
        void super.onOpen();
        if (!this.current) this.inputEl.value = this.initial;
        this.inputEl.dispatchEvent(new Event('input', {bubbles: true}));
    }
    async getSuggestions(query: string): Promise<Candidate[]> {
        try {
            if (!query.trim() && this.current) return [this.current];
            const results = await this.search(query.trim() || this.initial);
            return results.filter(row => providerNumber(row.id) !== undefined && row.title.trim());
        } catch {
            new Notice('Couldn’t search ' + this.source + '. Check Library settings and try again.');
            return [];
        }
    }
    renderSuggestion(row: Candidate, el: HTMLElement): void {
        el.setText(row.current ? 'Check current match · ' + row.title : [row.title, row.year, this.source + ' ' + row.id].filter(Boolean).join(' · '));
    }
    onChooseSuggestion(row: Candidate): void {this.picked = true; this.done(row);}
    onClose(): void {window.setTimeout(() => {if (!this.picked) this.done(null);}, 0);}
}

/** Use the same update sheet styles while showing every proposed field. */
class TitleMetadataReview extends MetadataUpdateModal {
    private generation = 0;
    constructor(app: App, private readonly title: string, private readonly source: string,
        private readonly load: () => Promise<TitlePlan>, private readonly save: (plan: TitlePlan) => Promise<void>) {super(app);}
    onOpen(): void {
        const generation = ++this.generation;
        this.setTitle(this.title);
        this.modalEl.addClass('library-tv-native', 'library-finish-modal', 'library-ui');
        this.contentEl.addClass('library-update');
        const status = this.contentEl.createDiv({cls: 'setting-item-description', attr: {role: 'status'}});
        const list = this.contentEl.createDiv();
        const buttons = this.contentEl.createDiv({cls: 'modal-button-container library-finish-actions'});
        const cancel = buttons.createEl('button', {text: 'Cancel', attr: {type: 'button'}});
        cancel.addEventListener('click', () => this.close());
        const submit = buttons.createEl('button', {text: 'Update', cls: 'mod-cta', attr: {type: 'button'}});
        submit.disabled = true;
        status.setText('Checking ' + this.source + '…');
        void this.load().then(plan => {
            if (this.generation !== generation) return;
            status.setText(plan.changes.length ? this.source + ' information' : 'No changes from ' + this.source);
            if (plan.rematch) {
                list.addClass('library-movie-rematch');
                const section = list.createDiv();
                for (const [label, identity] of [['Current', plan.rematch.current], ['New match', plan.rematch.candidate]]) {
                    const row = section.createDiv({cls: 'library-rematch-identity'});
                    row.createDiv({cls: 'setting-item-name', text: label});
                    row.createDiv({cls: 'setting-item-description', text: identity});
                }
                section.createDiv({text: 'Check these saved details against the new film. They will stay in the note.'});
                const retained = section.createEl('ul');
                for (const item of plan.rematch.retained) retained.createEl('li', {text: item});
                section.createDiv({text: 'Also unchanged · ' + plan.rematch.unchanged});
            }
            const groups = new Map<string, HTMLElement>();
            for (const row of plan.changes) {
                const key = resolveProperty({}, row.label).key;
                const section = factSection(key), label = factLabel(row.label);
                const heading = plan.synced.includes(row.label) ? 'Properties and ' + section : 'Properties only';
                let group = groups.get(heading);
                if (!group) {
                    group = list.createDiv();
                    groups.set(heading, group);
                    group.createDiv({cls: 'setting-item setting-item-heading'}).createDiv({cls: 'setting-item-name', text: heading});
                }
                const item = group.createDiv({cls: 'setting-item'}).createDiv({cls: 'setting-item-info'});
                if (label !== row.label) item.setAttribute('title', 'Note property · ' + row.label);
                item.createDiv({cls: 'setting-item-name', text: label});
                item.createDiv({cls: 'setting-item-description', text: (row.before ?? '—') + ' → ' + (row.after ?? '—')});
                if (plan.skipped.includes(key)) {
                    item.createDiv({cls: 'setting-item-description', text: 'Couldn’t verify ' + factLabel(key) + ' in ' + section + '. This row will stay unchanged. Check it after saving.'});
                }
            }
            if (!plan.documents.length) return;
            if (plan.changes.every(row => row.label === 'Updated')) submit.setText('Mark checked');
            let approval: HTMLInputElement | undefined;
            if (plan.rematch) {
                submit.setText('Change match');
                const section = list.createDiv({cls: 'library-rematch-approval'});
                const label = section.createEl('label');
                const checkbox = label.createEl('input', {attr: {type: 'checkbox'}});
                approval = checkbox;
                label.createSpan({text: 'Keep these details with the new match'});
                checkbox.addEventListener('change', () => {submit.disabled = checkbox.disabled || !checkbox.checked;});
            }
            submit.disabled = !!approval;
            submit.addEventListener('click', () => {
                if (submit.disabled || this.generation !== generation || approval && !approval.checked) return;
                if (approval) approval.disabled = true;
                submit.disabled = true;
                void this.commitUpdate(status, () => this.save(plan), cancel);
            });
        }, (error: unknown) => {
            if (this.generation === generation) status.setText(error instanceof Error ? error.message : 'Couldn’t update this title.');
        });
    }
    onClose(): void {this.generation++; this.contentEl.empty();}
}

// The metadata cache does not identify the revision it describes. Pin direct
// children and compare their raw text before the swap and before issuing Undo.
async function checkMatchingPeers({vault, metadataCache}: App, note: NativeTitleNote, file: TFile, root: string, kind: Kind, ids: Set<string>) {
    note.check();
    const folder = file.parent;
    const changed = () => new Error('The title folder changed. Reopen the title and try again.');
    if (!folder || folder.path !== root) throw changed();
    const scope = {folder, path: root};
    const belongs = kind === 'movie' ? isScopedMovieChild : isScopedGameCreationCandidate;
    const members = () => vault.getMarkdownFiles().filter(peer => peer !== file && belongs(peer, scope));
    const peers = new Map(members().map(peer => [peer, {path: peer.path, ...peer.stat, text: ''}]));
    const checkFile = (peer: TFile) => {
        const original = peers.get(peer);
        if (!original || peer.path !== original.path || vault.getFileByPath(original.path) !== peer ||
            !belongs(peer, scope) || peer.stat.mtime !== original.mtime || peer.stat.ctime !== original.ctime ||
            peer.stat.size !== original.size) throw changed();
    };
    // Only a failed target check during cache invalidation can be retried. Peer
    // collisions, changed bytes, failed reads and file replacements are terminal.
    let cacheMiss: unknown;
    const checkScope = () => {
        try {note.check();}
        catch (error) {
            if (kind === 'movie' && vault.getFileByPath(note.path) === file && !metadataCache.getFileCache(file)?.frontmatter) {
                cacheMiss = error;
            }
            throw error;
        }
        if (file.parent !== folder || folder.path !== root || vault.getAbstractFileByPath(root) !== folder) throw changed();
    };
    const check = () => {
        checkScope();
        const latest = members();
        if (latest.length !== peers.size) throw changed();
        latest.forEach(checkFile);
    };
    const read = async (peer: TFile, path: string) => {
        checkScope();
        checkFile(peer);
        const text = await vault.adapter.read(path);
        checkScope();
        checkFile(peer);
        return text;
    };
    for (const [peer, image] of peers) {
        image.text = await read(peer, image.path);
        if (image.text.includes('\uFFFD')) throw new Error('Another title’s text encoding needs review.');
        if (!/^\uFEFF?---(?:\r?\n|$)/u.test(image.text)) continue;
        const {fm} = splitMediaFrontmatter(image.text);
        const prefix = kind === 'movie' ? 'tmdb:' : 'igdb:';
        if (ids.has(prefix + titleProviderId(fm, kind)) || kind === 'movie' && ids.has('imdb:' + identity(fm, imdbKeys, imdbNumber))) {
            throw new Error('Another title in this folder already uses that match.');
        }
    }
    check();
    const verifyBytes = async () => {
        check();
        for (const [peer, image] of peers) {
            if (await read(peer, image.path) !== image.text) throw changed();
        }
        check();
    };
    const verifyPublished = async (after: string) => {
        try {await verifyBytes();}
        catch (error) {
            if (!error || error !== cacheMiss) throw error;
            // Obsidian can drop cached Type between vault.process and reindex.
            // Wait only after an acknowledged write, then repeat every guard.
            for (let attempt = 0; attempt < 20 && !metadataCache.getFileCache(file)?.frontmatter; attempt++) {
                if (vault.getFileByPath(note.path) !== file || file.path !== note.path) throw changed();
                await new Promise<void>(resolve => window.setTimeout(resolve, 25));
            }
            if (!metadataCache.getFileCache(file)?.frontmatter) throw error;
            check();
            if (await vault.adapter.read(note.path) !== after) throw changed();
            await verifyBytes();
            if (await vault.adapter.read(note.path) !== after) throw changed();
            check();
        }
    };
    return {check, verifyBytes, verifyPublished};
}

// A scoped writer can consume only a single reviewed plan for its exact
// target. Never expose an unrestricted text transform on FolderPersonal.
type Review = {file: TFile; kind: Kind; before: string; after: string; label: string;
    check: () => void; verify: () => Promise<void>};
const approved = new WeakMap<object, Review>();
export function takeTitleReview(ticket: object, file: TFile, kind: string) {
    const review = approved.get(ticket);
    approved.delete(ticket);
    if (!review || review.file !== file || review.kind !== kind) throw new Error('Reopen the title to review changes.');
    return review;
}

export async function openTitleUpdate(app: App, edits: ProductionEdits | FolderPersonal, file: TFile, check: Check,
    options: {kind: 'movie'; provider: MovieMetadataProvider} | {kind: 'game'; provider: GameMetadataProvider}, active?: () => boolean): Promise<void> {
    const {parent} = file;
    const folderPath = 'kind' in edits ? parent?.path : LEGACY_MEDIA_FOLDERS[options.kind];
    if (!parent || !folderPath || !validComponent(file.name) || /^index\.md$/iu.test(file.name)) throw new Error('Choose a title note.');
    const scope = {folder: parent, path: folderPath};
    const belongs = options.kind === 'movie' ? isScopedMovieChild : isScopedGameCreationCandidate;
    const note = await captureNativeTitle(app, file, source => {
        check(source);
        if (!belongs(file, scope) || parent.path !== folderPath || app.vault.getAbstractFileByPath(folderPath) !== parent) {
            throw new Error('The title folder changed. Reopen the note.');
        }
    }, active);
    if (!isTitleCandidate({medium: options.kind, folderPath}, file, resolveFrontmatter(note.fm))) {
        throw new Error('The title changed. Reopen the note.');
    }
    if ('kind' in edits) {
        if (edits.kind !== options.kind || !edits.saveReviewedTitle || await edits.readNote() !== note.before) {
            throw new Error('The title changed. Reopen the note.');
        }
        note.check(note.before);
    }
    const {kind, provider} = options, source = kind === 'movie' ? 'TMDB' : 'IGDB';
    const id = titleProviderId(note.fm, kind), title = titleValue(note.fm.Title) || file.basename;
    const search = async (query: string): Promise<Candidate[]> => {
        await note.verify();
        const results = options.kind === 'movie'
            ? (await options.provider.search(query)).results.map(row => ({id: row.id, title: titleValue(row.title), year: row.release_date?.slice(0, 4)}))
            : (await options.provider.search(query)).map(row => ({id: row.id, title: titleValue(row.name), year: release(row.first_release_date).slice(0, 4)}));
        await note.verify();
        return results;
    };
    const picked = await new Promise<Candidate | null>(resolve => new MatchPicker(app, id === undefined ? undefined : {id, title, current: true},
        title.replace(/\s*\(\d{4}\)$/u, ''), source, search, resolve).open());
    if (!picked) return;
    await note.verify();
    new TitleMetadataReview(app, 'Update ' + picked.title, source, async () => {
        await note.verify();
        let data: TmdbDetails | IgdbGame | null;
        try {data = await provider.details(picked.id);}
        catch {throw new Error('Couldn’t check ' + source + '. Check Library settings and try again.');}
        await note.verify();
        if (!data) throw new Error('The provider has no information for that ID.');
        return titleMetadataPlan(note, kind, picked.id, data, tvToday(), app.vault);
    }, async plan => {
        const doc = plan.documents[0];
        if (!doc) return;
        const next = splitMediaFrontmatter(doc.content).fm;
        const oldImdb = kind === 'movie' ? identity(note.fm, imdbKeys, imdbNumber) : undefined;
        const imdb = kind === 'movie' ? identity(next, imdbKeys, imdbNumber) : undefined;
        const ids = new Set<string>();
        if (id !== picked.id) ids.add((kind === 'movie' ? 'tmdb:' : 'igdb:') + picked.id);
        if (imdb && imdb !== oldImdb) ids.add('imdb:' + imdb);
        const root = note.path.slice(0, note.path.lastIndexOf('/'));
        const releaseClaim = claimProviderIds(app.vault, root, ids);
        try {
            const peers = ids.size ? await checkMatchingPeers(app, note, file, root, kind, ids) : undefined;
            if ('kind' in edits) {
                if (!edits.saveReviewedTitle) throw new Error('Reopen the title.');
                const ticket = {};
                approved.set(ticket, {file, kind, before: note.before, after: doc.content, label: plan.label,
                    check: () => {note.check(note.before); peers?.check();},
                    verify: async () => {note.check(); await peers?.verifyBytes();}});
                try {await edits.saveReviewedTitle(ticket);}
                finally {approved.delete(ticket);}
            } else await note.replace(edits, doc.content, plan.label, peers);
        } finally {
            releaseClaim();
        }
    }).open();
}
