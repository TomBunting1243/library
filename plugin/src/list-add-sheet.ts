import {assertWishlistDestination, watchWishlist, wishlistChoices, WishlistDisabledError} from './wishlist';
import {guardDraft, type DraftGuard} from './draft-guard';
import {focusSheetField} from './sheet-field-focus';
import {ButtonComponent, Setting, SettingGroup, setIcon, type App, type TFile} from 'obsidian';
import {MobileModal, MobileSuggestModal} from './mobile-sheet';
import {candidateLibrary, capEntries, listLines, parseBulkLines, reconcileListDuplicates, resolveList, reviewCount, type ListAddOptions, type ListCandidate, type ListLine, type ListMedium} from './list-add';
import {bookSheetVisible, paintGoogleSource} from './google-list-display';
import type {BookLookupInfo} from './list-add-books';
import {ListProviders} from './list-add-providers';
import {memberships, playlistCandidates} from './production-playlists';
import {playlistState} from './playlist-model';
import {paintRowGlyphs, posterSignals} from './poster-signals';
import {writeList, type ListBatchWriter} from './list-add-writer';
import {writeTvList} from './list-add-tv';
import {reviewTvForList, type TvListReview} from './tv-list-review';
import {undoToast, toastMessage} from './undo-toast';
import {displayStatus} from './display-format';
import type {Providers} from './providers';
import type {MediaRow} from './lens-index';
import type {TemplaterCompat} from './templater-compat';
import {stringValue} from './lens';
import {reviewBooksForList, type BookListReview} from './book-list-review';
import {reviewMoviesForList, type MovieListReview} from './list-add-movies';
import {listPlaylistChoices, listTitleRole, type ListPlaylistChoices} from './list-add-playlists';
import {describePlaylistDestination, playlistDestinationHint} from './native-hub-actions';
import {captureGameCreationScope, LEGACY_MEDIA_FOLDERS, type MediaFolderRevision} from './media-folders';
import {reviewGamesForList, type GameListReview} from './game-list-review';

export interface ListAddDeps {
    app: App; providers: Providers; rows(medium: ListMedium): readonly MediaRow[];
    batch(medium: Exclude<ListMedium, 'tv'>): Promise<ListBatchWriter | null>;
    compat: TemplaterCompat; today(): string; cover(file: TFile): string;
    register(cleanup: () => void): () => void;
    tvListActive?: () => boolean;
    bookFolders?: {readSelection: () => MediaFolderRevision; active: () => boolean};
    movieFolders?: {readSelection: () => MediaFolderRevision; active: () => boolean};
    gameFolders?: {readSelection: () => MediaFolderRevision; active: () => boolean};
}
const LABELS: Record<ListMedium, string> = {movie: 'Movies', tv: 'TV', book: 'Books', game: 'Games'};
const TITLE_NOUN: Record<ListMedium, string> = {movie: 'movie', book: 'book', game: 'game', tv: 'show'};
export function listOutcomeLabel(medium: ListMedium, count: number, destination: string): string {
    return `${count} ${TITLE_NOUN[medium]}${count === 1 ? '' : 's'} → ${destination}`;
}
const GLYPHS: Record<ListMedium, string> = {movie: 'film', tv: 'tv', book: 'book-open', game: 'gamepad-2'};
const STATUSES: Record<ListMedium, string[]> = {movie: ['Index', 'Backlog', 'Queue'], tv: ['Index', 'Backlog', 'Queue', 'Watching'], book: ['Queue', 'Backlog', 'Wishlist', 'Index'], game: ['Queue', 'Backlog', 'Wishlist', 'Index']};
const openLibraryName = 'Open Library';
const noMatchChoice = Symbol('None of these');
type CandidateChoice = ListCandidate | typeof noMatchChoice;
class CandidatePicker extends MobileSuggestModal<CandidateChoice> {
    private located = new Set<ListCandidate>();
    constructor(app: App, private choices: ListCandidate[], title: string, private choose: (item: ListCandidate | null) => void, private restore: () => void) {
        super(app);
        this.modalEl.addClass('library-list-candidate');
        if (choices.some(item => item.bookKind)) {
            this.limit = choices.length + 1;
        }
        this.setPlaceholder(`Which ${title}?`);
    }
    getSuggestions(query: string): CandidateChoice[] {
        const term = query.toLocaleLowerCase();
        const matches = this.choices.filter(item => `${item.title} ${item.year} ${item.fact}`.toLocaleLowerCase().includes(term));
        if (!this.choices.some(item => item.bookKind)) return [...matches, noMatchChoice];
        this.located = new Set(term.trim() ? matches : []);
        return [...this.choices, noMatchChoice];
    }
    renderSuggestion(item: CandidateChoice, el: HTMLElement): void {
        if (item === noMatchChoice) {el.setText('None of these'); return;}
        el.createDiv({cls: 'suggestion-title', text: [item.title, item.year].filter(Boolean).join(' · ')});
        if (item.bookKind === 'Google edition') paintGoogleSource(el, item.id, item.rank);
        if (item.conflict) {el.setAttribute('aria-disabled', 'true'); el.createDiv({cls: 'suggestion-note', text: 'Conflicting identity · cannot add'});}
        const found = this.located.has(item);
        el.createDiv({cls: 'suggestion-note', text: found ? ['Search match', item.fact].filter(Boolean).join(' · ') : item.fact});
        if (found && item === this.located.values().next().value) {
            queueMicrotask(() => {if (el.isConnected) el.scrollIntoView?.({block: 'nearest'});});
        }
    }
    onClose(): void {
        super.onClose();
        queueMicrotask(this.restore);
    }
    selectSuggestion(item: CandidateChoice, event: MouseEvent | KeyboardEvent): void {
        if (item === noMatchChoice || !item.conflict) super.selectSuggestion(item, event);
    }
    onChooseSuggestion(item: CandidateChoice): void {if (item === noMatchChoice || !item.conflict) this.choose(item === noMatchChoice ? null : item);}
}
export class ListAddSheet extends MobileModal {
    private medium: ListMedium; private text: string; private reviewText = ''; private reviewMedium?: ListMedium;
    private lines: ListLine[] = []; private later: string[] = []; private source: ListProviders;
    private step: 'paste' | 'review' = 'paste'; private status = 'Index'; private playlist = ''; private playlistName = '';
    private choices: TFile[] = []; private rowElements: HTMLButtonElement[] = []; private rowPaints: string[] = [];
    private count!: HTMLElement; private body!: HTMLElement; private errorEl!: HTMLElement; private primary!: ButtonComponent;
    private lookupBusy = false; private saving = false; private error = ''; private alive = true; private generation = 0;
    private draft?: DraftGuard;
    private picker?: CandidatePicker;
    private back?: HTMLButtonElement;
    private bookReview?: BookListReview;
    private movieReview?: MovieListReview;
    private playlists?: ListPlaylistChoices;
    private tvReview?: TvListReview;
    private gameReview?: GameListReview;
    private rows() {
        if (this.bookReview) return this.bookReview.rows.filter(row => listTitleRole(row.frontmatter, 'book'));
        return this.tvReview?.rows ?? this.movieReview?.rows ?? this.gameReview?.rows ?? this.deps.rows(this.medium);
    }
    private matchCandidate(choice: ListCandidate) {
        const matches = this.tvReview?.matches ?? this.gameReview?.matches ?? this.movieReview?.matches;
        return matches ? matches.candidate(choice) : candidateLibrary(choice, this.rows(), Boolean(this.bookReview));
    }
    private membershipSelections = new WeakMap<ListLine, string>();
    constructor(private deps: ListAddDeps, private options: ListAddOptions) {
        super(deps.app); this.medium = options.medium ?? 'movie'; this.text = options.text ?? ''; this.source = new ListProviders(deps.providers, this.medium);
        this.modalEl.addClass('library-list-add', 'library-ui');
    }
    onOpen(): void {
        this.draw();
        this.draft = guardDraft(this, 'list', () => Boolean(this.text.trim() || this.playlistName.trim()));
    }
    close(): void {
        if (!this.alive || this.saving || this.picker || this.modalEl.inert) return;
        if (this.draft) this.draft.dismiss(() => this.finish());
        else this.finish();
    }
    private finish(): void {
        this.alive = false;
        this.generation++;
        this.draft?.dispose();
        this.picker?.dispose();
        super.close();
    }
    dispose(): void {
        this.finish();
        super.dispose();
    }
    private unwatch?: () => void;
    private release?: () => void;
    openTracked(): void {
        this.release = this.deps.register(() => this.dispose());
        try {this.open();}
        catch (error) {this.release(); this.dispose(); throw error;}
    }
    onClose(): void {
        this.unwatch?.();
        this.release?.();
        this.release = undefined;
        this.alive = false;
        this.draft?.dispose();
        this.contentEl.empty();
    }
    private draw(): void {
        this.unwatch?.();
        this.contentEl.empty();
        const heading = this.contentEl.createDiv({cls: 'library-list-heading'});
        heading.createEl('h2', {text: 'Add from a list'}); this.count = heading.createSpan({cls: 'library-list-count'});
        this.body = this.contentEl.createDiv({cls: 'library-mobile-sheet-body library-list-body'});
        this.errorEl = this.body.createDiv({cls: 'library-list-error', attr: {role: 'status', 'aria-live': 'polite'}});
        const footer = this.contentEl.createDiv({cls: 'library-mobile-sheet-footer library-list-footer'});
        if (this.step === 'paste') this.drawPaste(footer); else this.drawReview(footer);
        this.sync();
    }
    private group(): HTMLElement {return new SettingGroup(this.body.createDiv({cls: 'library-finish-group library-sheet-group'})).listEl;}
    private drawPaste(footer: HTMLElement): void {
        new Setting(this.group()).setName('Collection').addDropdown(drop => {
            drop.selectEl.setAttribute('aria-label', 'Collection');
            for (const medium of Object.keys(LABELS) as ListMedium[]) drop.addOption(medium, LABELS[medium]);
            drop.setValue(this.medium).onChange(value => {this.medium = value as ListMedium; this.sync();});
        });
        const setting = new Setting(this.body).setClass('library-list-input');
        setting.addTextArea(area => {
            area.setPlaceholder('One title per line').setValue(this.text).onChange(value => {this.text = value; this.sync();});
            area.inputEl.classList.add('library-list-text');
            area.inputEl.setAttribute('aria-label', 'One title per line');
            focusSheetField(area.inputEl, false, () => this.alive && this.step === 'paste');
        });
        this.primary = new ButtonComponent(footer).setCta().onClick(() => {void this.find();});
    }
    private drawReview(footer: HTMLElement): void {
        const group = this.group();
        new Setting(group).setName('Status').addDropdown(drop => {
            drop.selectEl.setAttribute('aria-label', 'Status');
            const update = () => {
                drop.selectEl.replaceChildren();
                const choices = wishlistChoices(this.app, this.medium, STATUSES[this.medium]);
                for (const status of choices) drop.addOption(status, displayStatus(status, this.medium));
                drop.setValue(this.status);
                if (this.status === 'Wishlist') {
                    const warning = new WishlistDisabledError().message;
                    if (!choices.includes(this.status)) this.error = warning;
                    else if (this.error === warning) this.error = '';
                }
            };
            update();
            if (this.medium === 'book' || this.medium === 'game') {
                this.unwatch = watchWishlist(this.app, () => {update(); this.sync();});
            }
            drop.onChange(value => {
                if (this.saving || !this.body.contains(drop.selectEl)) return;
                this.status = value;
                if (this.error === new WishlistDisabledError().message) this.error = '';
                this.sync();
            });
        });
        if (this.medium !== 'tv' && !this.gameReview && (this.playlists?.ordered !== false || this.playlists.files.length)) {
            this.choices = this.playlists?.files ?? playlistCandidates(this.app, this.medium);
            let name: Setting | undefined, hint: HTMLElement | undefined, select: HTMLSelectElement;

            const showName = () => {
                if (this.playlist !== 'new' || this.playlists?.ordered === false) {
                    name?.settingEl.remove(); name = undefined;
                    hint?.remove(); hint = undefined;
                    select.removeAttribute('aria-describedby');
                    if (this.playlist && this.playlists?.ordered === false)
                        hint = describePlaylistDestination(group, select, 'Adds links only. The playlist keeps its current order.');
                    return;
                }
                if (name) return;
                const root = this.movieReview?.scope.path ?? this.bookReview?.scope.path ?? LEGACY_MEDIA_FOLDERS[this.medium];
                name = new Setting(group).setName('Playlist name').addText(text => {
                    text.inputEl.setAttribute('aria-label', 'Playlist name');
                    hint = describePlaylistDestination(group, text.inputEl, playlistDestinationHint(this.medium, root));
                    text.setValue(this.playlistName).onChange(value => {this.playlistName = value; this.sync();});
                });
            };
            new Setting(group).setName('Playlist').addDropdown(drop => {
                select = drop.selectEl;
                select.setAttribute('aria-label', 'Playlist');
                drop.addOption('', 'None');
                if (this.playlists?.ordered !== false) drop.addOption('new', 'New playlist…');
                for (const file of this.choices) drop.addOption(file.path, file.basename);
                drop.setValue(this.playlist).onChange(value => {
                    if (this.saving || !this.body.contains(drop.selectEl)) return;
                    this.error = ''; this.playlist = value; this.syncMemberships(); showName(); this.sync();
                    (name?.settingEl.querySelector('input') ?? drop.selectEl).focus();
                });
            });
            showName();
        }
        const list = this.body.createDiv({cls: 'library-list-rows'});
        this.rowPaints = []; this.rowElements = this.lines.map((line, i) => {
            const wrapper = list.createDiv({cls: 'library-list-entry'});
            const row = wrapper.createEl('button', {cls: 'library-list-row', attr: {type: 'button'}});
            row.addEventListener('click', () => {
                if (this.saving || row.disabled || this.picker) return;
                if (line.chooseAgain && !line.candidate) this.chooseMatch(line, i);
                else {line.ticked = !line.ticked; line.error = undefined; this.sync();}
            });
            return row;
        });
        this.back = new ButtonComponent(footer).setButtonText('Back').onClick(() => {
            if (this.saving || this.picker) return;
            this.generation++;
            for (const line of this.lines) if (line.state === 'looking') line.state = 'unchecked';
            this.lookupBusy = false; this.step = 'paste'; this.draw();
        }).buttonEl;
        this.primary = new ButtonComponent(footer).setCta().onClick(() => {void this.save();});
        group.querySelector('select')?.focus();
    }
    private chooseMatch(line: ListLine, i: number): void {
        if (this.picker || this.saving || this.draft?.confirming || !this.alive) return;
        const generation = this.generation;
        const current = () => this.alive && !this.saving && this.step === 'review' && this.generation === generation && this.lines[i] === line;
        this.picker = new CandidatePicker(this.app, line.candidates, line.entry.title || line.candidate?.title || line.entry.line, choice => {
            if (!current() || choice && (choice.conflict || !line.candidates.includes(choice))) return;
            line.candidate = choice ?? undefined;
            line.library = choice ? this.matchCandidate(choice) ?? undefined : undefined;
            line.state = line.library ? 'library' : choice ? 'chosen' : 'none';
            line.ticked = Boolean(choice) && !line.library;
            line.error = undefined;
            this.membershipSelections.delete(line);
            reconcileListDuplicates(this.lines, line);
            this.syncMemberships(); this.sync();
        }, () => {
            this.picker = undefined;
            if (!current()) return;
            const row = this.rowElements[i];
            const button = row.parentElement?.querySelector<HTMLButtonElement>('.library-change-match') ?? row;
            if (button.isConnected) button.focus({preventScroll: true});
        });
        this.picker.open();
    }
    private selectedPlaylist(): TFile | {newName: string} | null {
        if (this.playlist === 'new') return this.playlists?.ordered === false ? null : {newName: this.playlistName};
        return this.choices.find(file => file.path === this.playlist) ?? null;
    }
    private playlistLabel(): string {const playlist = this.selectedPlaylist(); return playlist ? 'newName' in playlist ? playlist.newName : playlist.basename : '';}
    private syncMemberships(): void {
        if (this.tvReview) return;
        const playlist = this.selectedPlaylist();
        const target = playlist && !('newName' in playlist) ? playlist : undefined;
        if (this.playlists && this.playlist) {
            try {
                if (!playlist) throw new Error('Library: playlist unavailable · find titles again');
                if (target) this.playlists.check(target, this.playlist);
            } catch (error) {
                this.error = toastMessage(error, 'Playlist unavailable');
                return;
            }
        }
        const members = target && this.playlists?.ordered !== false
            ? new Set(playlistState(this.app, target).entries.map(entry => entry.file)) : new Set<TFile>();
        for (const line of this.lines) if (line.library && (line.state === 'library' || line.state === 'on-playlist')) {
            if (this.membershipSelections.get(line) === this.playlist) continue;
            const {file, frontmatter} = line.library;
            const joined = members.has(file) || target && this.playlists && memberships(this.app, file, frontmatter).includes(target);
            line.state = joined ? 'on-playlist' : 'library';
            line.ticked = Boolean(playlist) && line.state === 'library';
            this.membershipSelections.set(line, this.playlist);
        }
    }
    private paintRow(i: number): void {
        const line = this.lines[i], row = this.rowElements[i]; if (!row) return;
        const candidate = line.candidate, local = line.library;
        const signature = JSON.stringify([line.state, line.ticked, line.error, line.sourceNote, line.allowOpenLibrary, line.candidates.length, this.lookupBusy, candidate, this.playlist, this.playlistName, this.saving]);
        if (this.rowPaints[i] === signature) return; this.rowPaints[i] = signature;
        row.empty();
        const choose = line.chooseAgain && !candidate;
        const toggle = line.state === 'match' || line.state === 'chosen'
            || line.state === 'library' && Boolean(this.playlist || local && this.tvReview?.canImport(local.file));
        row.disabled = this.saving || (!choose && !toggle);
        if (toggle) {row.setAttribute('role', 'checkbox'); row.setAttribute('aria-checked', String(line.ticked));}
        else {row.removeAttribute('role'); row.removeAttribute('aria-checked');}
        row.toggleClass('is-ambiguous', Boolean(choose));
        const check = row.createSpan({cls: 'library-list-check'});
        if (toggle) setIcon(check, line.ticked ? 'square-check' : 'square');
        const wrapper = row.parentElement!;
        wrapper.querySelector('.library-list-alternatives')?.remove();
        wrapper.querySelector('.library-list-google-source')?.remove();
        const googleSource = candidate?.bookKind === 'Google edition' ? candidate : line.candidates.find(c => c.bookKind === 'Google edition');
        if (googleSource || line.sourceNote || line.allowOpenLibrary) {
            const attribution = wrapper.createDiv({cls: 'library-list-google-source'});
            if (googleSource) paintGoogleSource(attribution, googleSource.id, googleSource.rank);
            if (line.sourceNote) attribution.createDiv({text: line.sourceNote});
            if (line.allowOpenLibrary) {
                const retry = attribution.createEl('button', {text: 'Search ' + openLibraryName, attr: {type: 'button'}});
                retry.disabled = this.lookupBusy || this.saving;
                retry.addEventListener('click', () => {
                    if (!this.alive || this.lookupBusy || this.saving || line.entry.link && line.entry.link.source !== 'isbn' || !this.lines.includes(line)) return;
                    line.state = 'unchecked'; line.openOnly = true; line.allowOpenLibrary = false; void this.resolve();
                });
            }
        }
        if (candidate && line.chooseAgain) {
            const actions = wrapper.createDiv({cls: 'library-list-alternatives'});
            const edit = actions.createEl('button', {cls: 'library-change-match', text: 'Change match…', attr: {type: 'button'}});
            edit.disabled = this.saving;
            edit.addEventListener('click', () => this.chooseMatch(line, i));
        }
        const cover = row.createSpan({cls: 'library-list-cover'}), src = candidate?.cover || (local ? this.deps.cover(local.file) : '');
        const fallback = () => {cover.empty(); if (line.state !== 'looking') setIcon(cover, GLYPHS[this.medium]);};
        if (src) {const img = cover.createEl('img', {attr: {alt: '', loading: 'lazy'}}); img.addEventListener('error', fallback, {once: true}); img.addEventListener('load', () => img.addClass('is-loaded'), {once: true}); img.src = src;} else fallback();
        const copy = row.createSpan({cls: 'library-list-copy'}), name = copy.createSpan({cls: 'library-list-title', text: candidate?.title || local?.title || line.entry.title || line.entry.line});
        const year = candidate?.year || (local ? stringValue(local.year ?? '') : line.entry.year ? String(line.entry.year) : '');
        if (year) name.createSpan({cls: 'library-list-year', text: ` ${year}`});
        const state = line.error || ({looking: 'Finding…', match: [candidate?.fact, 'Add'].filter(Boolean).join(' · '), library: this.playlist ? 'In library · add to playlist' : `In library · ${stringValue(local?.status ?? local?.frontmatter.Status ?? 'Index')}`, 'on-playlist': `Already on ${this.playlistLabel()}`, ambiguous: 'Choose match…', chosen: [candidate?.fact, 'Chosen'].filter(Boolean).join(' · '), none: choose ? 'No selection · Choose match…' : 'No match', conflict: 'Check conflicting book identities in your library.', repeat: 'Already in this list', unchecked: 'Not checked'}[line.state]);
        const stateEl = copy.createSpan({cls: 'library-list-state', text: state});
        if (local && line.state === 'library') paintRowGlyphs(stateEl, posterSignals(local.frontmatter, this.medium));
    }
    private sync(): void {
        if (!this.alive) return;
        if (this.step === 'paste') {
            const count = parseBulkLines(this.text).length;
            const label = `${count} ${count === 1 ? 'title' : 'titles'}`;
            this.count.setText(label);
            this.primary.setButtonText(count > 50 ? `Find first 50 of ${count}` : `Find ${label}`).setDisabled(!count || this.lookupBusy);
        } else {
            if (this.back) this.back.disabled = this.saving;
            this.count.setText(reviewCount(this.lines.map(line => line.state), this.lines.map(line => line.ticked), Boolean(this.tvReview || this.playlist)));
            const count = this.lines.filter(line => line.ticked).length, playlist = this.playlistLabel();
            this.primary.setButtonText(this.saving ? `Adding ${count}…` : playlist ? `Add ${count} to ${playlist}` : `Add ${count}`).setDisabled(this.saving || this.lookupBusy || !count || this.playlist === 'new' && !this.playlistName.trim());
            for (let i = 0; i < this.lines.length; i++) this.paintRow(i);
        }
        for (const field of Array.from(this.body.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select'))) field.disabled = this.saving;
        this.errorEl.empty();
        const unchecked = this.lines.filter(line => line.state === 'unchecked').length;
        if (this.error) this.errorEl.createSpan({text: this.error});
        else if (this.step === 'review' && unchecked) {
            const provider = this.medium === 'movie' || this.medium === 'tv' ? 'TMDB' : this.medium === 'game' ? 'IGDB' : 'book catalogues';
            this.errorEl.createSpan({text: `Couldn’t finish searching ${provider}. ${unchecked} ${unchecked === 1 ? 'title' : 'titles'} left to check.`});
            new ButtonComponent(this.errorEl).setButtonText('Try again').setDisabled(this.lookupBusy || this.saving).onClick(() => {void this.resolve();});
        }
    }
    private async find(): Promise<void> {
        if (!this.alive || this.step !== 'paste' || this.lookupBusy || this.saving) return;
        if (this.lines.length && this.reviewMedium === this.medium && this.reviewText === this.text && !this.error
            && (this.medium !== 'tv' || this.tvReview)) {
            this.step = 'review'; this.draw();
            if (this.lines.some(line => line.state === 'unchecked')) await this.resolve();
            return;
        }
        const folders = this.medium === 'book' ? this.deps.bookFolders : this.medium === 'movie' ? this.deps.movieFolders : undefined;
        const gameFolders = this.medium === 'game' ? this.deps.gameFolders : undefined;
        const pinnedGame = this.medium === 'game' ? this.options.gameList : undefined;
        const tvAccess = this.medium === 'tv' ? this.deps.compat.tvListAccess?.(this.deps.tvListActive) : undefined;
        this.tvReview = undefined;
        this.gameReview = undefined;
        this.movieReview = undefined;
        this.bookReview = undefined;
        this.playlists = undefined;
        this.choices = [];
        if (this.medium === 'tv' && !tvAccess) {
            this.error = 'Library: the selected TV folder is unavailable';
            this.sync();
            return;
        }
        if (tvAccess) {
            const text = this.text, generation = ++this.generation;
            const finding = () => this.alive && this.generation === generation && this.medium === 'tv' && this.text === text;
            this.error = ''; this.lookupBusy = true; this.sync();
            try {
                const review = await reviewTvForList(this.app, tvAccess, finding);
                if (!finding()) return;
                this.tvReview = review;
                this.lines = [];
            } catch (error) {
                if (finding()) this.error = toastMessage(error, 'Couldn’t find TV shows');
                return;
            } finally {this.lookupBusy = false; if (this.alive) this.sync();}
        } else if (pinnedGame || gameFolders) {
            const text = this.text, generation = ++this.generation;
            const finding = () => this.alive && this.generation === generation && this.medium === 'game' && this.text === text;
            this.error = ''; this.lookupBusy = true; this.sync();
            try {
                const access = pinnedGame ?? {
                    scope: captureGameCreationScope(this.app.vault, gameFolders!.readSelection),
                    active: gameFolders!.active,
                };
                const review = await reviewGamesForList(this.app, access, finding);
                if (!finding()) return;
                this.gameReview = review;
                this.lines = [];
            } catch (error) {
                if (finding()) this.error = toastMessage(error, 'Couldn’t find Games');
                return;
            } finally {this.lookupBusy = false; if (this.alive) this.sync();}
        } else if (folders && (this.medium === 'movie' || this.medium === 'book')) {
            const medium = this.medium, text = this.text, generation = ++this.generation;
            const finding = () => this.alive && this.generation === generation && this.medium === medium && this.text === text;
            this.error = ''; this.lookupBusy = true; this.sync();
            try {
                const review = await (medium === 'movie' ? reviewMoviesForList : reviewBooksForList)(this.app, folders.readSelection, folders.active, finding);
                if (!finding()) return;
                review.check();
                if ('playlists' in review) this.movieReview = review;
                else this.bookReview = review;
                this.playlists = listPlaylistChoices(this.app, medium, review.scope.path, this.movieReview?.playlists);
                this.lines = [];
            } catch (error) {
                if (finding()) this.error = toastMessage(error, 'Couldn’t find ' + LABELS[medium]);
                return;
            } finally {this.lookupBusy = false; if (this.alive) this.sync();}
        }
        if (this.text !== this.reviewText || this.medium !== this.reviewMedium || !this.lines.length) {
            const split = capEntries(parseBulkLines(this.text));
            if (!split.now.length) return;
            this.lines = listLines(split.now); this.later = split.later.map(entry => entry.line);
            this.reviewText = this.text; this.reviewMedium = this.medium; this.status = 'Index'; this.playlist = ''; this.playlistName = '';
            this.source = new ListProviders(this.deps.providers, this.medium);
        }
        this.error = ''; this.step = 'review'; this.draw();
        if (this.lines.some(line => line.state === 'looking' || line.state === 'unchecked')) await this.resolve();
    }
    private async resolve(): Promise<void> {
        if (this.lookupBusy) return;
        this.lookupBusy = true; const generation = ++this.generation;
        const tv = this.tvReview;
        const game = this.gameReview;
        const review = this.movieReview ?? this.bookReview;
        try {
            review?.check();
            tv?.check();
            game?.check();
            await resolveList(this.lines, this.rows(), async entry => {
                review?.check();
                tv?.check();
                game?.check();
                if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('offline');
                const line = this.lines.find(l => l.entry === entry);
                const info: BookLookupInfo = {};
                const current = () => this.alive && generation === this.generation && (this.medium !== 'book' || bookSheetVisible(this.modalEl, this.containerEl));
                let candidates;
                try {candidates = await this.source.lookup(entry, current, info, line?.openOnly);}
                finally {if (line && this.alive && generation === this.generation) {line.sourceNote = info.note; line.allowOpenLibrary = info.allowOpenLibrary;}}
                if (!current()) throw new Error('Book search is no longer active');
                review?.check();
                tv?.check();
                game?.check();
                return candidates;
            }, () => {if (this.alive && generation === this.generation) {this.syncMemberships(); this.sync();}},
            () => this.alive && generation === this.generation, Boolean(this.bookReview), tv?.matches ?? game?.matches ?? this.movieReview?.matches);
            if (this.alive && generation === this.generation) {tv?.check(); game?.check(); review?.check();}
        } catch (error) {
            if (!tv && !game && !review) throw error;
            if (this.alive && generation === this.generation) this.error = toastMessage(error, tv ? 'Couldn’t find TV shows' : 'Couldn’t find ' + LABELS[this.medium]);
        } finally {
            if (generation === this.generation) {this.lookupBusy = false; this.sync();}
        }
    }
    private async save(): Promise<void> {
        if (!this.alive || this.step !== 'review' || this.saving || this.lookupBusy || this.picker || this.draft?.confirming) return;
        const selected = this.lines.filter(line => line.ticked && (line.library || line.candidate));
        if (!selected.length) return;
        const status = this.status, playlist = this.selectedPlaylist(), playlistLabel = this.playlistLabel(), playlistPath = this.playlist;
        this.saving = true; this.error = ''; this.sync();
        try {
            const checkDestination = () => {
                if (this.medium === 'book' && (!this.alive || !bookSheetVisible(this.modalEl, this.containerEl))) throw new Error('Book review is no longer active');
                assertWishlistDestination(this.app, this.medium, status);
                if (!STATUSES[this.medium].includes(status)) throw new Error('Choose a status before adding titles.');
            };
            checkDestination();
            if (playlistPath && !playlist) throw new Error('Library: playlist unavailable · find titles again');
            const review = this.movieReview ?? this.bookReview;
            const game = this.gameReview;
            if (game) {
                game.check();
                if (playlistPath || selected.some(line => line.library)) throw new Error('Library: playlists are unavailable for a configured Games list');
            }
            if (review) {
                review.check();
                if (!playlist && (playlistPath || selected.some(line => line.library))) throw new Error('Library: playlist unavailable');
                if (playlist && !('newName' in playlist)) this.playlists?.check(playlist, playlistPath);
            }
            const requests: Record<string, unknown>[] = [], prepared = new Map<ListLine, Record<string, unknown>>();
            if (this.medium !== 'tv') {
                let next = 0;
                const fresh = selected.filter(line => !line.library);
                await Promise.all(Array.from({length: Math.min(4, fresh.length)}, async () => {
                    while (next < fresh.length) {
                        if (review || game) {
                            if (!this.alive) return;
                            review?.check(); game?.check();
                        }
                        const line = fresh[next++];
                        try {prepared.set(line, await this.source.details(line.candidate!, status, this.deps.today(), Boolean(game)));}
                        catch {line.ticked = false; line.error = 'Couldn’t get details';}
                        game?.check();
                        review?.check();
                    }
                }));
            }
            checkDestination();
            const ready = selected.filter(line => line.ticked);
            if (!ready.length) return;
            const label = listOutcomeLabel(this.medium, ready.length, playlistLabel || status);
            if (this.medium === 'tv') {
                const tv = this.tvReview;
                if (!tv) throw new Error('Library: the selected TV folder is unavailable');
                const targets = ready.map(line => line.library
                    ? {file: line.library.file, show: tv.existingShow(line.library)}
                    : {show: this.source.tvShows([line.candidate!])[0]});
                const scoped = tv.confirm(targets, () => this.alive);
                await writeTvList(this.app, this.deps.compat, targets.map(target => target.show), status, label, scoped);
            } else if (game) {
                const result = await game.add(ready.map(line => prepared.get(line)!), label, () => this.alive);
                if (game.active()) undoToast(label, () => result.undo(), 'Undo', {active: game.active});
            } else {
                const pasted = ready.map(line => line.library ? {existing: line.library.file} : {created: requests.push(prepared.get(line)!) - 1});
                const batch = review ? null : await this.deps.batch(this.medium);
                const scoped = review ? {review, viewActive: () => this.alive && (this.medium !== 'book' || bookSheetVisible(this.modalEl, this.containerEl)), playlistPath, choices: this.playlists} : undefined;
                const result = await writeList(this.app, this.medium, batch, requests, ready.flatMap(line => line.library ? [line.library.file] : []), pasted, playlist, label, scoped);
                if (!review || review.active()) undoToast(label, () => result.undo(), 'Undo', {active: review?.active});
            }
            if (!this.alive) return;
            // A successful write invalidates the review's pinned collection and playlist.
            // Retry from the original input with fresh identities and no already-saved rows.
            const pending = this.lines.filter(line => line.error || line.state === 'unchecked');
            if (pending.length || this.later.length) {
                this.text = [...pending.map(line => line.entry?.line || line.candidate!.title), ...this.later].join('\n');
                if (pending.length) this.error = `${ready.length} added · ${pending.length} couldn’t be checked or added. ${pending.length === 1 ? 'That title is' : 'Those titles are'} first below.`;
                else this.error = `${ready.length} added · ${this.later.length} remaining`;
                this.lines = []; this.later = []; this.step = 'paste'; this.draw();
            } else this.finish();
        } catch (error) {this.error = toastMessage(error, 'Couldn’t add these titles');}
        finally {this.saving = false; if (this.alive) this.sync();}
    }
}
export function openListAdd(deps: ListAddDeps, options: ListAddOptions = {}): void {
    new ListAddSheet(deps, options).openTracked();
}
