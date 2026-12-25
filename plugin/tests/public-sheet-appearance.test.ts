import * as feedback from '../src/save-feedback';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Component, Modal, type TFile} from 'obsidian';
import {connectFolioAppearance} from '../src/folio-appearance';
import {MobileModal, MobileSuggestModal, registerSheetAppearance} from '../src/mobile-sheet';
import {ConfirmActionModal} from '../src/confirm-action';
import {ConfirmDeleteModal} from '../src/confirm-delete';
import {ListAddSheet} from '../src/list-add-sheet';
import {ListProviders} from '../src/list-add-providers';
import {GameProductionBridge} from '../src/production-bridge-game';
import {BookProductionBridge} from '../src/production-bridge-book';
import {EpisodePicker} from '../src/tv-season-sheets';
import {clearYearWrapLines, renderYearWrap} from '../src/year-wrap-view';
import {mountTheaterHeader} from '../src/theater';
import {HIDDEN} from '../src/connections-core';
import {renderConnections} from '../src/connections-view';
import {createMockApp, installObsidianDom} from './obsidian-mock';

const attr = 'data-folio-appearance';
const cleanup: Array<() => void> = [];
const dialogs = new Set<{close(): void}>();

// Native shells only. The production adapters own lifecycle, app lookup and root selection.
vi.mock('obsidian', async original => {
    const host = await original<typeof import('./obsidian-mock')>();
    class Modal {
        containerEl = document.createElement('div');
        modalEl = this.containerEl.createDiv({cls: 'modal'});
        titleEl = this.modalEl.createDiv({cls: 'modal-title'});
        contentEl = this.modalEl.createDiv({cls: 'modal-content'});
        scope = new host.Scope();
        constructor(readonly app: unknown) {
            this.modalEl.createEl('button', {cls: 'modal-close-button'}).onclick = () => this.close();
        }
        open() {dialogs.add(this); document.body.append(this.containerEl); this.onOpen();}
        close() {if (dialogs.delete(this)) {this.onClose(); this.containerEl.remove();}}
        setTitle(value: string) {this.titleEl.textContent = value;}
        onOpen() {}
        onClose() {}
    }
    class Suggest extends Modal {
        inputEl = this.contentEl.createEl('input');
        results = this.contentEl.createDiv({cls: 'suggestion-container'});
        constructor(app: unknown) {super(app); this.modalEl.className = 'prompt';}
        setPlaceholder(text: string) {this.inputEl.placeholder = text;}
        setInstructions() {}
        getSuggestions(_query: string): unknown[] | Promise<unknown[]> {return [];}
        renderSuggestion(_item: unknown, _el: HTMLElement) {}
        onOpen() {
            this.inputEl.oninput = async () => {
                const matches = await this.getSuggestions(this.inputEl.value);
                if (!this.modalEl.isConnected) return;
                this.results.empty();
                for (const item of matches) this.renderSuggestion(item, this.results.createDiv({cls: 'suggestion-item'}));
            };
        }
    }
    class Setting {
        settingEl: HTMLElement;
        controlEl: HTMLElement;
        constructor(parent: HTMLElement) {
            this.settingEl = parent.createDiv({cls: 'setting-item'});
            this.controlEl = this.settingEl.createDiv({cls: 'setting-item-control'});
        }
        setName(text: string) {this.settingEl.createDiv({cls: 'setting-item-name', text}); return this;}
        setClass(cls: string) {this.settingEl.addClass(cls); return this;}
        addTextArea(build: (value: InstanceType<typeof host.TextAreaComponent>) => void) {
            build(new host.TextAreaComponent(this.controlEl)); return this;
        }
        addDropdown(build: (value: InstanceType<typeof host.DropdownComponent>) => void) {
            build(new host.DropdownComponent(this.controlEl)); return this;
        }
    }
    class Menu {
        root = document.createElement('div');
        addSeparator() {return this;}
        addItem(build: (item: unknown) => void) {
            const button = this.root.createEl('button');
            const item = {
                setTitle(value: string) {button.textContent = value; return item;},
                setChecked: () => item,
                onClick: (action: () => void) => {button.onclick = () => {this.root.remove(); action();}; return item;},
            };
            build(item);
            return this;
        }
        showAtPosition() {document.body.append(this.root);}
    }
    class Notice extends host.Notice {
        containerEl = document.body.createDiv({cls: 'notice'});
        messageEl = this.containerEl.createDiv({cls: 'notice-message'});
        hide() {this.containerEl.remove();}
    }
    return {...host, Modal, SuggestModal: Suggest, FuzzySuggestModal: Suggest, Setting, Menu, Notice};
});

beforeEach(() => {
    installObsidianDom();
    vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), {matches: true}));
    vi.stubGlobal('fetch', vi.fn(() => {throw Error('Offline fixture');}));
});
afterEach(() => {
    for (const release of cleanup.splice(0).reverse()) release();
    for (const dialog of [...dialogs].reverse()) dialog.close();
    document.body.classList.remove('is-mobile');
    document.body.replaceChildren();
    expect(fetch).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function fixture() {
    const h = createMockApp();
    const look = connectFolioAppearance(h.app, 'jack-library', 'apple');
    const release = vi.fn();
    const bind = vi.fn((root: HTMLElement) => {
        const unbind = look.bind(root);
        return () => {release(root); unbind();};
    });
    cleanup.push(look.dispose, registerSheetAppearance(h.app, bind));
    const note = (path: string, source = '') => h.addFile(path, source) as unknown as TFile;
    const scope = new Component();
    scope.load();
    cleanup.push(() => scope.unload());
    return {...h, look, bind, release, scope, note};
}
class Prompt extends MobileSuggestModal<string> {
    getSuggestions() {return [];}
    renderSuggestion() {}
    onChooseSuggestion() {}
}
function cancel(root: HTMLElement) {
    root.querySelector<HTMLButtonElement>('.modal-close-button')!.click();
    expect(root.isConnected).toBe(false);
    expect(root.hasAttribute(attr)).toBe(false);
}
function prompt(marker: string, placeholder: string) {
    const root = document.querySelector<HTMLElement>('.prompt')!;
    expect(root?.querySelector('input')?.placeholder).toBe(placeholder);
    expect(root.classList.contains(marker)).toBe(true);
    expect(root.getAttribute(attr)).toBe('apple');
    return root;
}

const sheets = ['library-ui library-hub-action', 'library-ui library-waiting-sheet', 'library-ui library-finish-modal', 'library-ui library-title-history', 'library-ui library-list-add',
    'library-ui library-checkup', 'library-ui library-art-modal is-cover', 'library-ui library-lens-sheet',
    'library-ui library-marginalia-sheet', 'library-ui library-slotbox-sheet', 'library-ui library-theater-add',
    'library-ui library-card-sheet', 'library-confirm-sheet', 'library-shots-modal'];
const prompts = ['library-ui library-match-picker', 'library-ui library-person-picker', 'library-ui library-search', 'library-ui library-playlist-add', 'library-ui library-playlist-suggest',
    'library-note-picker', 'library-list-candidate', 'library-game-platform-picker', 'library-book-update-picker',
    'library-tv-episode-picker', 'library-wrap-line-picker', 'library-connections-hide', 'library-theater-film-picker'];

describe.each(['desktop', 'phone'])('Owned public adapters on %s', device => {
    beforeEach(() => {document.body.classList.toggle('is-mobile', device === 'phone');});
    it.each([...sheets, ...prompts])('only binds the presented root once for %s', classes => {
        const h = fixture(), form = prompts.includes(classes) ? new Prompt(h.app) : new MobileModal(h.app);
        const root = form.modalEl;
        root.classList.add(...classes.split(' '));
        root.setAttribute(attr, 'previous');
        const field = form.contentEl.createEl('input');
        field.value = 'A draft';
        expect(h.bind).not.toHaveBeenCalled();
        form.open();
        form.open();
        expect(root.getAttribute(attr)).toBe('apple');
        expect(h.bind).toHaveBeenCalledExactlyOnceWith(root);
        field.focus();
        h.look.set('obsidian');
        expect(document.activeElement).toBe(field);
        expect(field.value).toBe('A draft');
        expect(root.getAttribute(attr)).toBe('obsidian');
        expect(field.hasAttribute(attr)).toBe(false);
        form.close();
        form.close();
        expect(h.release).toHaveBeenCalledExactlyOnceWith(root);
        expect(root.getAttribute(attr)).toBe('previous');
        h.look.set('apple');
        expect(root.getAttribute(attr)).toBe('previous');
        expect(h.writes).toEqual([]);
    });

    it('leaves plain hosts, fallback prompts and marks on children or ancestors alone', () => {
        const h = fixture();
        const unpaired = [...sheets, ...prompts].filter(c => c.startsWith('library-ui ')).map(c => c.split(' ')[1]);
        for (const cls of ['', 'library-ui', 'library-wrap', 'library-shots', 'library-tv-native', 'library-theater-film-choice', ...unpaired]) {
            const form = new Prompt(h.app);
            if (cls) form.modalEl.addClass(cls);
            form.containerEl.addClass('library-ui', 'library-list-add');
            form.contentEl.addClass('library-list-candidate', 'library-ui', 'library-finish-modal');
            form.open();
            expect(form.modalEl.hasAttribute(attr), cls).toBe(false);
            form.close();
        }
        const plain = new Modal(h.app), other = new MobileModal(createMockApp().app);
        for (const form of [plain, other]) {
            form.modalEl.addClass('library-confirm-sheet');
            form.open();
            expect(form.modalEl.hasAttribute(attr)).toBe(false);
            form.close();
        }
        expect(h.bind).not.toHaveBeenCalled();
        expect(document.body.hasAttribute(attr)).toBe(false);
        expect(document.documentElement.hasAttribute(attr)).toBe(false);
    });
});

function button(root: ParentNode, text: string) {
    const found = [...root.querySelectorAll('button')].filter(el => el.textContent === text);
    expect(found, text).toHaveLength(1);
    return found[0];
}

it.each(['complete', 'partial', 'unconfirmed'] as const)('pasted-list save pulses only on a complete receipt · %s', async mode => {
    const h = fixture(), pulse = vi.spyOn(feedback, 'pulseSavedReceipt');
    vi.spyOn(ListProviders.prototype, 'lookup').mockImplementation(async entry =>
        [{title: entry.title, id: entry.title, year: '', fact: '', cover: ''}]);
    vi.spyOn(ListProviders.prototype, 'details').mockImplementation(async choice => {
        if (mode === 'partial' && choice.title === 'South') throw Error('missing details');
        return {metadata: {title: choice.title}, status: 'Backlog', today: '2026-01-03'};
    });
    const add = vi.fn(async (requests: readonly Record<string, unknown>[]) => ({
        files: mode === 'unconfirmed' ? [] : requests.map((_, i) => h.note('Library/Movies/' + i + '.md', 'a film')),
        undo: async () => {},
    }));
    const list = new ListAddSheet({app: h.app, providers: {} as never, compat: {} as never, rows: () => [],
        batch: async () => ({add}), today: () => '2026-01-03', cover: () => '', register: vi.fn()},
    {medium: 'movie', text: 'North\nSouth'});
    list.open();
    const root = list.modalEl;
    button(root, 'Find 2 titles').click();
    await vi.waitFor(() => expect(button(root, 'Add 2').disabled).toBe(false));
    expect(pulse).not.toHaveBeenCalled();
    button(root, 'Add 2').click();
    await vi.waitFor(() => expect(add).toHaveBeenCalledOnce());
    if (mode === 'complete') {
        await vi.waitFor(() => expect(pulse).toHaveBeenCalledExactlyOnceWith(
            document.querySelector('.notice .library-toast-label'), 'add'));
        expect(document.querySelector('.notice .library-toast-label [data-library-saved-receipt="add"]')).not.toBeNull();
        expect(document.querySelector('.notice .library-toast-action')?.textContent).toBe('Undo');
        expect(root.isConnected).toBe(false);
    } else {
        await vi.waitFor(() => expect(root.textContent).not.toContain('Adding 2…'));
        expect(pulse).not.toHaveBeenCalled();
    }
});

it('keeps a phone list bound through redraw, candidate cancellation and Back without a second lookup', async () => {
    document.body.classList.add('is-mobile');
    const h = fixture();
    const find = vi.spyOn(ListProviders.prototype, 'lookup').mockResolvedValue(['1982', '2004'].map(year =>
        ({title: 'North', id: year, year, fact: 'A film', cover: ''})));
    const list = new ListAddSheet({app: h.app, providers: {} as never, compat: {} as never, rows: () => [],
        batch: async () => null, today: () => '2026-01-03', cover: () => '', register: vi.fn()}, {medium: 'movie', text: 'North'});
    list.open();
    const root = list.modalEl;
    button(root, 'Find 1 title').click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('.library-list-row')?.disabled).toBe(false));
    root.querySelector<HTMLButtonElement>('.library-list-row')!.click();
    const child = prompt('library-list-candidate', 'Which North?');
    expect(root.getAttribute(attr)).toBe('apple');
    expect(list.containerEl.inert).toBe(true);
    const field = child.querySelector('input')!;
    field.value = '1982';
    field.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(child.querySelectorAll('.suggestion-item')).toHaveLength(2));
    const match = child.querySelector('.suggestion-title')!;
    expect(match.textContent).toBe('North · 1982');
    expect(child.textContent).toContain('None of these');
    h.look.set('obsidian');
    expect(child.getAttribute(attr)).toBe('obsidian');
    expect(root.getAttribute(attr)).toBe('obsidian');
    expect(field.value).toBe('1982');
    expect(child.querySelector('.suggestion-title')).toBe(match);
    cancel(child);
    await Promise.resolve();
    expect(document.activeElement).toBe(root.querySelector('.library-list-row'));
    expect(list.containerEl.inert).toBe(false);
    button(root, 'Back').click();
    expect(root.querySelector('textarea')!.value).toBe('North');
    expect(root.getAttribute(attr)).toBe('obsidian');
    expect(h.bind.mock.calls.map(([el]) => el)).toEqual([root, child]);
    expect(find).toHaveBeenCalledOnce();
    root.querySelector<HTMLButtonElement>('.modal-close-button')!.click();
    const discard = document.querySelector<HTMLElement>('.library-confirm-sheet')!;
    expect(discard.getAttribute(attr)).toBe('obsidian');
    button(discard, 'Discard changes').click();
    await vi.waitFor(() => expect(root.isConnected).toBe(false));
    expect(root.hasAttribute(attr)).toBe(false);
    expect(h.writes).toEqual([]);
});

it('binds Other platform and cancels without editing the Game', async () => {
    const h = fixture(), {app} = h;
    const game = h.note('Library/Video Games/North.md');
    const edit = vi.fn(), edits = {edit} as never;
    const games = new GameProductionBridge({app, edits, kindOf: () => 'game', playSheet: vi.fn(), today: () => '2026-01-03', alive: () => true});
    const pick = games.actions({} as never).platform!(game);
    const platform = prompt('library-game-platform-picker', 'Choose a platform');
    cancel(platform);
    await pick;
    expect(edit).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
});

it('binds a Book update without an ID and preserves the search field on a switch', async () => {
    const h = fixture(), {app} = h;
    const book = h.note('Library/Books/North.md', '---\nTitle: North\nType: book\n---\n');
    const edit = vi.fn(), edits = {edit} as never;
    const search = vi.fn(async (query: string) => ({numFound: 1, start: 0, docs: [{key: '/works/OL123W', title: query}]}));
    const details = vi.fn();
    const books = new BookProductionBridge({app, edits, kindOf: () => 'book', openLibrary: {search, details, document: vi.fn(), isbn: vi.fn()},
        progressSheet: vi.fn(), finishSheet: vi.fn()});
    const match = books.actions({} as never).updateInfo!(book);
    await vi.waitFor(() => expect(document.querySelector('.prompt input')).not.toBeNull());
    const matchRoot = prompt('library-book-update-picker', 'Find this book on Open Library');
    const field = matchRoot.querySelector('input')!;
    expect(field.value).toBe('North');
    expect(search).toHaveBeenCalledExactlyOnceWith('North', {limit: 12});
    field.value = 'Northern light';
    field.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(matchRoot.querySelector('.suggestion-item')?.firstChild?.textContent).toBe('Northern light'));
    const result = matchRoot.querySelector('.suggestion-item');
    field.focus();
    h.look.set('obsidian');
    expect(matchRoot.getAttribute(attr)).toBe('obsidian');
    expect(field.value).toBe('Northern light');
    expect(matchRoot.querySelector('.suggestion-item')).toBe(result);
    expect(document.activeElement).toBe(field);
    cancel(matchRoot);
    await match;
    expect(search.mock.calls).toEqual([['North', {limit: 12}], ['Northern light', {limit: 12}]]);
    expect(details).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
});

it('marks the episode review prompt, leaving the ordinary fuzzy host and its selection untouched', () => {
    const h = fixture(), choose = vi.fn();
    const sheet = new EpisodePicker(h.app, [{n: 1, title: 'Arrivals', code: 'S01E01', watched: true, grade: '',
        aired: '2020-01-03', watchedDate: '2021-01-20'}], () => true, choose);
    sheet.open();
    const root = prompt('library-tv-episode-picker', 'Review which episode?');
    expect(root.classList.contains('library-finish-modal')).toBe(false);
    cancel(root);
    expect(choose).not.toHaveBeenCalled();
});

it('binds the Year line prompt separately from the wrap block', () => {
    const h = fixture(), page = h.note('Library/Your 1998.md'), root = document.body.createDiv();
    const movie = h.note('Library/Movies/North.md', '## Review\nA line about the winter.\n');
    const row = {file: movie, frontmatter: {Rating: 'A', Year: 1998, 'Date Completed': '1998-10-12'}, title: 'North', year: '1998'};
    cleanup.push(() => clearYearWrapLines(1998));
    renderYearWrap(root, page, {year: 1998}, {app: h.app, cover: () => '', rows: () => ({movie: [row], tv: [], book: [], game: []})});
    root.querySelector<HTMLButtonElement>('.library-wrap-line button')!.click();
    const picker = prompt('library-wrap-line-picker', 'Find a line');
    expect(picker.classList.contains('library-wrap')).toBe(true);
    expect(root.querySelector('[' + attr + ']')).toBeNull();
    cancel(picker);
    expect(h.writes).toEqual([]);
});

it.each([false, true])('binds Hide a title according to the existing curation permission (%s)', canCurate => {
    const h = fixture(), page = h.note('Library/Movies/North.md'), root = document.body.createDiv();
    // Hide is offered only while a visible title remains alongside hidden ones.
    const east = h.note('Library/Movies/East.md'), west = h.note('Library/Movies/West.md');
    const rows = [page, east, west].map(file => ({file, title: file.basename, year: '1998',
        frontmatter: {Type: 'movie', Year: 1998, ...(file === page ? {[HIDDEN]: ['[[Library/Movies/East]]']} : {})}}));
    h.raw.metadataCache.getFileCache = file => ({frontmatter: rows.find(row => row.file.path === file.path)?.frontmatter ?? {}});
    const index = {rows: () => rows, scopedFolderPath: () => 'Library/Movies',
        isScopedMember: (medium: string, file: TFile) => medium === 'movie' && rows.some(row => row.file === file)};
    renderConnections(root, page, 'movie', {app: h.app, index: index as never, cover: () => '', kindOf: () => 'movie',
        isMobile: () => false, edits: {} as never, search: () => null, productionActions: () => null, canCurate: () => canCurate}, h.scope);
    expect(root.textContent).toContain('1 hidden');
    button(root, 'Connections options').click();
    if (canCurate) {
        button(document, 'Hide a title…').click();
        cancel(prompt('library-connections-hide', 'Hide a title'));
    } else {
        expect(document.body.textContent).not.toContain('Hide a title…');
        expect(h.bind).not.toHaveBeenCalled();
    }
    expect(h.writes).toEqual([]);
});

it('binds the theater film picker, returning focus and making no selection on cancellation', async () => {
    const h = fixture(), theater = h.note('Areas/Places/Movie Theaters/West.md', '---\nType: Movie Theater\n---\n'), root = document.body.createDiv();
    h.raw.metadataCache.getFileCache = file => ({frontmatter: file.path === theater.path ? {Type: 'Movie Theater'} : {}});
    const logWatch = vi.fn();
    await mountTheaterHeader(root, theater, h.scope, {app: h.app, logWatch});
    const opener = button(root, 'Log a watch here');
    opener.click();
    cancel(prompt('library-theater-film-picker', 'Choose a film'));
    expect(document.activeElement).toBe(opener);
    expect(logWatch).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
});

it('keeps confirmation cancellation and destructive button behavior independent of appearance', () => {
    const h = fixture(), answer = vi.fn(), trash = vi.fn();
    const confirm = new ConfirmActionModal(h.app, {title: 'Create page?', body: 'Create the missing page', cta: 'Create'}, answer);
    confirm.open();
    h.look.set('obsidian');
    expect(confirm.modalEl.getAttribute(attr)).toBe('obsidian');
    button(confirm.modalEl, 'Cancel').click();
    expect(answer).toHaveBeenCalledExactlyOnceWith(false);
    const remove = new ConfirmDeleteModal(h.app, h.note('Library/Movies/North.md'), trash);
    remove.open();
    expect(remove.modalEl.getAttribute(attr)).toBe('obsidian');
    expect(button(remove.modalEl, 'Delete').classList.contains('mod-warning')).toBe(true);
    cancel(remove.modalEl);
    expect(trash).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
});

it('does not bind a queued phone prompt until mount and releases its predecessor at settled close', async () => {
    document.body.classList.add('is-mobile');
    vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), {matches: false}));
    const h = fixture(), first = new MobileModal(h.app), next = new Prompt(h.app), skipped = new Prompt(h.app);
    first.modalEl.addClass('library-checkup', 'library-ui');
    for (const item of [next, skipped]) item.modalEl.addClass('library-list-candidate');
    let settle!: () => void;
    const finished = new Promise<void>(resolve => {settle = resolve;});
    first.open();
    Object.assign(first.modalEl, {animate: () => ({finished, cancel: settle})});
    first.close();
    next.open();
    skipped.open();
    skipped.close();
    expect(first.modalEl.inert).toBe(true);
    expect(first.modalEl.getAttribute(attr)).toBe('apple');
    expect(h.release).not.toHaveBeenCalled();
    expect(h.bind).toHaveBeenCalledExactlyOnceWith(first.modalEl);
    expect(next.modalEl.isConnected).toBe(false);
    h.look.set('obsidian');
    settle();
    await vi.waitFor(() => expect(next.modalEl.isConnected).toBe(true));
    expect(first.modalEl.hasAttribute(attr)).toBe(false);
    expect(h.release).toHaveBeenCalledExactlyOnceWith(first.modalEl);
    expect(next.modalEl.getAttribute(attr)).toBe('obsidian');
    expect(skipped.modalEl.isConnected).toBe(false);
    expect(h.bind).toHaveBeenCalledTimes(2);
    cancel(next.modalEl);
});
