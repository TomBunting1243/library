import {offerPlaylist, snapshotRows} from './search-playlist-entry';
import {Menu, TFile} from 'obsidian';
import {MEDIA} from './dashboard-media';
import {HOME_MEDIA} from './home-model';
import {button} from './kit/button';
import {stateLine} from './kit/state';
import {parse, run} from './lens';
import type {MediaRow} from './lens-index';
import type LibraryPlugin from './main';
import {resolveMediaFolder, validComponent} from './media-folders';
import {schema, type LibrarySchemaRow, type Medium} from './media-lens-schemas';
import {MobileModal} from './mobile-sheet';
import {isWorkPlaylist, playlistFolderMedium, playlistTitle} from './playlist-model';
import {playlistSourceIssue} from './playlist-source';
import {LENS_STORE, savedStore, type SavedLens} from './saved-lenses';
import {titleIdentity} from './manual-title-matches';
import {captureHistory} from './title-history-data';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {isTrackingFrontmatter} from './tracking-write-retired';

type Search = SavedLens & {medium: Medium; returnOffset?: number};
type Entry = {title: string; detail: string; kind: 'query' | 'playlist' | 'title'; choose(item: HTMLButtonElement): Promise<void>};
const changed = 'The collection changed. Choose an item again.';
const pageSize = 40;
const matchesFilter = (title: string, detail: string, term: string) => (title + ' ' + detail).toLocaleLowerCase().includes(term);

/** A selected folder can have another medium’s old name. Keep old fixed lists browsable. */
function workFolder(plugin: LibraryPlugin, path: string, fm: Record<string, unknown>): Medium | undefined {
    const parent = path.slice(0, path.lastIndexOf('/'));
    const snapshot = plugin.readMediaFolderRevision();
    const medium = playlistFolderMedium(path, () => snapshot, fm);
    if (medium && (medium === 'book' || medium === 'game') && parent === MEDIA[medium].folder + '/Playlists') return medium;
    if (!medium) return;
    const folder = resolveMediaFolder(plugin.app.vault, medium, snapshot.selection);
    if (!('folder' in folder)) return;
    if (parent === folder.path + '/Playlists') return medium;
    // The source resolver admits nested work playlists only under their standard root.
    if (isWorkPlaylist(fm, path) && !playlistSourceIssue({medium, root: folder.path, path, fm})) return medium;
}

function workItem(plugin: LibraryPlugin, file: TFile) {
    const {app} = plugin;
    const {path} = file;
    if (!path.endsWith('.md') || isTrackingPath(path) || isResearchRunPath(path)
        || path.split('/').some(part => !validComponent(part) || part.toLowerCase() === 'resume_session.md')
        || app.vault.getFileByPath(path) !== file) return;
    const fm = app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm || fm.jack_preview_of || isTrackingFrontmatter(fm)) return;
    const medium = workFolder(plugin, file.path, fm);
    if (!medium) return;
    if (isWorkPlaylist(fm, file.path)) return {title: playlistTitle(fm, file), medium, type: 'Playlist'};
    const types = ['Type', 'type'].filter(key => Object.hasOwn(fm, key));
    const kind: unknown = fm['Playlist Kind'];
    if (types.length && types.every(key => typeof fm[key] === 'string' && fm[key].trim().toLowerCase() === 'collection')
        && (kind == null || (typeof kind === 'string' && !['annual', 'editorial source'].includes(kind.trim().toLowerCase())))) return {title: playlistTitle(fm, file), medium, type: 'Collection'};
}

const same = (a: Search, b: Search) => a.medium === b.medium && a.name === b.name && a.lens === b.lens && a.at === b.at;

/** Browse a saved query directly, without a source note, Add session, credentials or cover fetch. */
export class SavedViews extends MobileModal {
    private life = new AbortController();
    private screen?: AbortController;
    private cleanups: Array<() => void> = [];
    private generation = 0;
    private viewing?: Search;
    private changedTitles = new WeakSet<TFile>();
    private filter = '';
    private detail?: {value: string; start: number | null; end: number | null; direction: HTMLInputElement['selectionDirection'];
        limit: number; title?: string; back: boolean; done: boolean};
    private limit = pageSize;
    private busy = false;

    constructor(private plugin: LibraryPlugin, private alive: () => boolean, private release: () => void) {
        super(plugin.app);
        this.modalEl.addClass('library-title-history', 'library-saved-views', 'library-ui', 'library-kit');
    }

    private live = () => this.alive() && !this.life.signal.aborted && this.modalEl.isConnected && !this.modalEl.inert;

    onOpen() {
        if (!this.live()) return this.close();
        this.setTitle('Saved items');
        const store = savedStore(this.app);
        const refresh = () => {if (this.live()) this.load(this.viewing);};
        this.cleanups.push(store.subscribe(refresh), this.plugin.watchMediaFolderRevision(() => this.load()),
            this.plugin.index.on('changed', () => {if (this.viewing) refresh();}));
        const {vault, metadataCache} = this.app;
        const fileChange = (path: string) => {
            if (path === LENS_STORE || /\/Playlists(?:\/|$)/u.test(path)) refresh();
        };
        const modify = vault.on('modify', file => fileChange(file.path));
        const remove = vault.on('delete', file => fileChange(file.path));
        const rename = vault.on('rename', (file, old) => {fileChange(old); fileChange(file.path);});
        const metadata = metadataCache.on('changed', file => {
            // The index updates its rows now but batches the redraw until the next frame.
            if (this.viewing) this.changedTitles.add(file);
            else if (/\/Playlists\//u.test(file.path)) refresh();
        });
        this.cleanups.push(() => {for (const ref of [modify, remove, rename]) vault.offref(ref); metadataCache.offref(metadata);});
        this.load();
    }

    // Measure only inside this sheet. Desktop scrolls the modal, while other
    // presentations can scroll its content. Never retain a node across draws.
    private rowPosition(item: HTMLButtonElement) {
        const win = item.ownerDocument.defaultView;
        if (!win || !this.modalEl.contains(item)) return;
        for (let port = item.parentElement; port; port = port.parentElement) {
            if (port.scrollHeight > port.clientHeight && /^(auto|scroll)$/u.test(win.getComputedStyle(port).overflowY)) {
                const offset = item.getBoundingClientRect().top - port.getBoundingClientRect().top - port.clientTop;
                return {port, offset};
            }
            if (port === this.modalEl) break;
        }
    }

    private searches() {
        const store = savedStore(this.app);
        return HOME_MEDIA.flatMap(medium => store.for(MEDIA[medium].sheet).list().map(entry => ({medium, ...entry})));
    }

    private load(selected?: Search, returning?: Search, notice = '') {
        if (!this.live()) return;
        const generation = ++this.generation;
        this.busy = false;
        const input = this.contentEl.querySelector<HTMLInputElement>('.saved-filter');
        if (!selected || selected !== this.viewing) this.detail = undefined;
        else if (input) {
            const focused = this.contentEl.ownerDocument.activeElement;
            this.detail = {value: input.value, start: input.selectionStart, end: input.selectionEnd,
                direction: input.selectionDirection, limit: Math.max(pageSize, this.contentEl.querySelectorAll('.saved-title').length),
                title: focused?.closest('.saved-title')?.querySelector('.history-path')?.textContent ?? undefined,
                back: !!focused?.matches('.history-nav button:first-child'), done: !!focused?.matches('.history-nav button:last-child')};
        }
        this.viewing = selected;
        this.screen?.abort();
        this.contentEl.empty();
        const status = this.contentEl.createDiv({text: 'Loading…', attr: {role: 'status'}});
        const current = () => this.live() && generation === this.generation;
        void savedStore(this.app).ready().then(() => {
            if (!current()) return;
            const choices = this.searches();
            const missing = selected && !choices.some(entry => same(entry, selected));
            if (missing) this.viewing = undefined;
            this.draw(current, choices, missing ? 'This saved search changed. Choose it again.' : notice, returning);
        }).catch(() => {
            if (!current()) return;
            this.contentEl.empty();
            stateLine(this.contentEl, {kind: 'failed', text: 'Couldn’t load your saved items.', signal: this.life.signal,
                action: {label: 'Try again', onClick: () => {if (current()) this.load();}}});
        });
        status.addClass('history-status');
    }

    private draw(current: () => boolean, choices: Search[], message: string, returning?: Search) {
        const {app, plugin, viewing} = this;
        const store = savedStore(app);
        const revision = plugin.readMediaFolderRevision().revision;
        const valid = () => {
            try {return current() && plugin.readMediaFolderRevision().revision === revision;}
            catch {return false;}
        };
        const chooseFile = async (file: TFile, allowed: () => boolean) => {
            if (viewing) await store.ready();
            if (!current()) return;
            if (viewing && this.changedTitles.has(file)) {
                this.load(viewing);
                return;
            }
            if (!valid() || !allowed() || (viewing && !this.searches().some(entry => same(entry, viewing)))) {
                this.load(undefined, undefined, changed);
                return;
            }
            await app.workspace.getLeaf(false).openFile(file);
            if (current()) this.close();
        };
        const entries: Entry[] = [];
        let hasCollections = false;
        const titles: MediaRow[] = [];
        let restore: Entry | undefined;
        const detail = viewing && this.detail;
        const unavailable = viewing && plugin.index.scopedFolderPath(viewing.medium) === null;
        const pending = viewing && !unavailable && (!plugin.index.isReady || plugin.index.isMediaPending(viewing.medium));
        if (viewing) {
            this.changedTitles = new WeakSet();
            const {medium, lens} = viewing, definition = schema(medium);
            const rows = unavailable ? [] : run<LibrarySchemaRow>(plugin.index.rows(medium), parse(lens, definition), definition).items as MediaRow[];
            for (const row of rows) {
                const offer = captureHistory(plugin, medium, row, valid);
                if (!offer) continue;
                titles.push(row);
                entries.push({kind: 'title', title: row.title || row.file.basename, detail: row.file.path,
                    choose: () => chooseFile(row.file, () => offer.active())});
            }
            if (detail?.title) restore = entries.find(entry => entry.detail === detail.title);
        } else {
            for (const query of choices) {
                const entry: Entry = {kind: 'query', title: query.name, detail: MEDIA[query.medium].label + ' · ' + (query.lens.trim() || 'All titles'),
                    choose: async item => {
                        if (valid()) this.load({...query, returnOffset: this.rowPosition(item)?.offset});
                        else if (current()) this.load(undefined, undefined, changed);
                    }};
                entries.push(entry);
                if (returning && same(query, returning)) restore = entry;
            }
            const lists: Entry[] = [];
            for (const file of app.vault.getMarkdownFiles()) {
                if (!/\/Playlists\//u.test(file.path)) continue;
                const item = workItem(plugin, file);
                if (!item?.title) continue;
                const {title, type, medium} = item;
                const legacyTV = medium === 'tv' && type === 'Collection';
                const label = legacyTV ? 'Playlist' : type;
                if (label === 'Collection') hasCollections = true;
                const {path, parent} = file, {ctime, mtime, size} = file.stat;
                lists.push({kind: 'playlist', title, detail: label + ' · ' + path + (legacyTV ? ' · No playlist controls' : ''), choose: () => chooseFile(file, () => {
                    const latest = workItem(plugin, file);
                    return file.path === path && file.parent === parent && !!parent && app.vault.getFolderByPath(parent.path) === parent
                    && file.stat.ctime === ctime && file.stat.mtime === mtime && file.stat.size === size && latest?.title === title && latest.type === type && latest.medium === medium;
                })});
            }
            entries.push(...lists.sort((a, b) => a.title.localeCompare(b.title) || a.detail.localeCompare(b.detail)));
        }

        this.screen = new AbortController();
        const {signal} = this.screen;
        this.contentEl.empty();
        const root = this.contentEl.createDiv('history-body fd');
        const nav = root.createDiv('history-nav');
        // Keep a keyboard-reachable Done when the desktop host supplies its own visible close.
        const close = this.modalEl.querySelector<HTMLElement>('.modal-close-button:not([disabled],[hidden],[aria-disabled="true"])');
        const win = root.ownerDocument.defaultView;
        if (!viewing && close && win && !this.modalEl.matches('.library-mobile-sheet, .is-mobile *')
            && !win.matchMedia?.('(any-pointer: coarse)').matches) {
            const rect = close.getBoundingClientRect(), style = win.getComputedStyle(close);
            if (rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.pointerEvents !== 'none'
                && style.opacity !== '0') nav.addClass('saved-keyboard-dismiss');
        }
        const back = viewing && button(nav, {kind: 'quiet', label: 'Back', icon: 'chevron-left', signal, onClick: () => {
            if (current() && !this.busy) this.load(undefined, viewing);
        }});
        const done = button(nav, {kind: 'secondary', label: 'Done', signal, onClick: () => {if (current()) this.close();}});
        const failure = !store.available && stateLine(root, {kind: 'failed', signal,
            text: 'Saved searches are unavailable. Check your local data or search file.',
            action: {label: 'Try again', onClick: () => {if (current()) this.load();}}});
        if (!failure && message) stateLine(root, {kind: 'failed', signal, text: message});
        let header: HTMLElement | undefined;
        if (viewing) {
            header = root.createDiv();
            header.createEl('h2', {cls: 'history-title', text: viewing.name});
            header.createDiv({cls: 'history-path', text: MEDIA[viewing.medium].label + ' · ' + (viewing.lens.trim() || 'All titles')});
        }
        if (viewing && unavailable) stateLine(root, {kind: 'failed', signal,
            text: 'The selected ' + MEDIA[viewing.medium].label + ' folder is unavailable. Check your Library settings.',
            action: {label: 'Try again', onClick: () => {if (current()) this.load(viewing);}}});
        if (viewing && pending) root.createDiv({attr: {role: 'status'},
            text: 'Indexing ' + MEDIA[viewing.medium].label + '… Results may be incomplete.'});
        if (!entries.length && !detail) {
            this.modalEl.scrollTop = this.contentEl.scrollTop = 0;
            if (failure) {
                (failure.querySelector('button') ?? done).focus();
                return;
            }
            if (unavailable) {
                (back ?? done).focus();
                return;
            }
            if (!pending) root.createDiv({attr: {role: 'status'}, text: viewing ? 'No matching titles in this collection.'
                : 'Save a search from Movies, TV, Books or Games to see matching titles here.'});
            const routes = (viewing ? [viewing.medium] : HOME_MEDIA).flatMap(medium => {
                const file = app.vault.getFileByPath(MEDIA[medium].hubNote);
                return file instanceof TFile && file.path === MEDIA[medium].hubNote ? [{medium, file}] : [];
            });
            const open = ({medium, file}: typeof routes[number]) => {
                if (!current()) return;
                const path = MEDIA[medium].hubNote;
                if (!valid() || file.path !== path || app.vault.getFileByPath(path) !== file) {
                    this.load(viewing, undefined, 'The library changed. Choose it again.');
                    return;
                }
                this.close();
                plugin.openLens('kind:' + medium + ' ' + (viewing?.lens ?? ''), file);
            };
            if (!routes.length) {
                const directions = root.createDiv({cls: 'history-path', attr: {tabindex: '-1'}, text: viewing
                    ? 'Open Search in ' + MEDIA[viewing.medium].label + ' to change the criteria.'
                    : 'Open a library index, choose Search, then save your search.'});
                (back ?? (nav.classList.contains('saved-keyboard-dismiss') ? directions : done)).focus();
                return;
            }
            const search = button(root, {kind: 'secondary', label: viewing ? 'Refine search…' : 'Search a library…',
                icon: 'search', signal, onClick: () => {
                    if (!current()) return;
                    if (viewing) return open(routes[0]);
                    const menu = new Menu();
                    for (const route of routes) menu.addItem(item => item.setTitle(MEDIA[route.medium].label).onClick(() => open(route)));
                    const rect = search.getBoundingClientRect();
                    menu.showAtPosition({x: rect.left, y: rect.bottom}, search.ownerDocument);
                }});
            if (!viewing) search.setAttribute('aria-haspopup', 'menu');
            (back ?? search).focus();
            return;
        }
        if (viewing && header && !unavailable) button(header, {kind: 'quiet', label: 'Create playlist…', signal, onClick: () => {
            if (!valid() || this.busy) return;
            const {medium, lens, name} = viewing, definition = schema(medium);
            const query = input.value.trim(), term = query.toLocaleLowerCase();
            const filterRows = (rows: MediaRow[]) => rows.filter(row => matchesFilter(row.title || row.file.basename, row.file.path, term));
            const rows = filterRows(titles);
            const failureReason = () => {
                if (!this.live() || this.viewing !== viewing) return 'The saved search closed.';
                if (plugin.readMediaFolderRevision().revision !== revision) return 'The media folder changed.';
                if (!this.searches().some(entry => same(entry, viewing))) return 'The saved search changed.';
                const value = this.contentEl.querySelector<HTMLInputElement>('.saved-filter')?.value ?? this.detail?.value ?? '';
                return value.trim() === query ? '' : 'The title filter changed.';
            };
            offerPlaylist({app, medium, name, rows, active: plugin.playlistActivity(), read: () => plugin.readMediaFolderRevision(),
                filter: query ? {query, total: new Set(titles.map(row => row.file)).size} : undefined,
                pending: created => !plugin.index.isReady || plugin.index.isMediaPending(medium, created),
                unchanged: () => plugin.index.watchRowList(medium),
                current: () => !failureReason(), failureReason,
                results: baseline => {
                    const source = snapshotRows(plugin.index.rows(medium), baseline);
                    const matched = run<LibrarySchemaRow>(source, parse(lens, definition), definition).items as MediaRow[];
                    return filterRows(matched.filter(row => {
                        if (captureHistory(plugin, medium, row, () => true)) return true;
                        // Obsidian can drop cached metadata between a verified write and its next index event.
                        // The row must still match the live lens and the writer must own the exact file.
                        const verified = baseline.get(row.file);
                        return verified && !app.metadataCache.getFileCache(row.file)?.frontmatter
                            && titleIdentity(verified.frontmatter) === titleIdentity(row.frontmatter);
                    }));
                },
                close: () => this.close()});
        }});
        const name = viewing ? 'Filter titles' : 'Filter saved items';
        const input = root.createEl('input', {type: 'search', cls: 'saved-filter', placeholder: name, attr: {'aria-label': name}});
        input.value = viewing ? detail?.value ?? '' : this.filter;
        const status = root.createDiv({cls: 'history-path', attr: {role: 'status'}});
        const list = root.createDiv('saved-rows');
        let limit = viewing ? detail?.limit ?? pageSize : this.limit;
        const paint = (focus?: Entry) => {
            list.empty();
            let section = '', index = 0;
            const term = input.value.trim().toLocaleLowerCase();
            const matches = term ? entries.filter(entry => matchesFilter(entry.title, entry.detail, term)) : entries;
            status.textContent = unavailable ? '' : matches.length
                ? matches.length + (matches.length === 1 ? ' result' : ' results') + (pending ? ' so far' : '')
                : pending ? 'Waiting for matching titles…' : 'No matches';
            if (!matches.length && term) button(list, {kind: 'quiet', label: 'Clear filter', signal, onClick: () => {
                if (!current() || this.busy) return;
                input.value = '';
                input.dispatchEvent(new Event('input'));
                input.focus();
            }});
            let destination: HTMLButtonElement | undefined;
            for (const entry of matches.slice(0, limit)) {
                if (section !== entry.kind && !viewing) {
                    section = entry.kind;
                    list.createEl('h3', {text: section === 'query' ? 'Saved searches' : hasCollections ? 'Playlists and collections' : 'Playlists'});
                }
                const item = list.createEl('button', {cls: 'saved-row saved-' + entry.kind, attr: {type: 'button'}});
                item.createSpan({text: entry.title});
                item.createSpan({cls: 'history-path', text: entry.detail});
                item.addEventListener('click', () => {
                    if (!current() || !item.isConnected || this.busy) return;
                    this.busy = true;
                    void entry.choose(item).catch(() => {if (current()) this.load(undefined, undefined, 'Couldn’t open this item. Choose it again.');});
                });
                if (entry === focus) destination = item;
                index++;
            }
            if (index < matches.length) {
                const more = list.createEl('button', {cls: 'saved-more', text: 'Show more', attr: {type: 'button'}});
                more.addEventListener('click', () => {
                    if (!current() || !more.isConnected || this.busy) return;
                    limit += pageSize;
                    if (!viewing) this.limit = limit;
                    paint(matches[index]);
                });
            }
            const offset = focus === restore ? returning?.returnOffset : undefined;
            const position = destination && offset !== undefined ? this.rowPosition(destination) : undefined;
            if (destination && position && offset !== undefined && offset < position.port.clientHeight
                && offset + destination.getBoundingClientRect().height > 0) {
                position.port.scrollTop += position.offset - offset;
                destination.focus({preventScroll: true});
            } else destination?.focus();
            return destination;
        };
        input.addEventListener('input', () => {
            if (!current() || this.busy) return;
            limit = pageSize;
            if (!viewing) {this.limit = limit; this.filter = input.value;}
            paint();
        });
        if (!paint(restore)) {
            this.modalEl.scrollTop = 0;
            this.contentEl.scrollTop = 0;
            if (detail?.back && back) back.focus();
            else if (detail?.done) done.focus();
            else input.focus({preventScroll: true});
            if (detail) input.setSelectionRange(detail.start, detail.end, detail.direction ?? 'none');
        }
    }

    private stop() {
        this.life.abort();
        this.screen?.abort();
        this.cleanups.splice(0).forEach(stop => stop());
    }

    close() {
        this.stop();
        super.close();
    }

    onClose() {
        this.stop();
        this.contentEl.empty();
        this.release();
    }
}
