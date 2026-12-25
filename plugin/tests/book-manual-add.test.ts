import {createProviders, MemoryProviderCache} from '../src/providers';
import {bindTestProviders} from './add-provider-fixture';
import {afterEach, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import moment from 'moment';
import {captureBookFolderScope} from '../src/book-folder-scope';
import {createBookAddCreationHost} from '../src/book-add-creation';
import {MediaCreationWriter} from '../src/media-creation';
import {bundledAddScripts} from '../src/bundled-add-media';
import {registerLibraryMediaCommands} from '../src/library-media-commands';
import {MediaCommandController} from '../src/media-commands';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import type {MediaFolderRevision} from '../src/media-folders';
import {TemplaterCompat, type MomentFactory} from '../src/templater-compat';
import {createMockApp, installObsidianDom, TFile, TFolder} from './obsidian-mock';

const books = 'Media/Books';
const legacy = 'Library/Books';
const manual = 'Add without lookup…';
const offline = 'Add without lookup';
const selection = (book: string, revision = 0): MediaFolderRevision => ({revision, selection: {version: 1, paths: {book}}});
const cleanups: Array<() => void> = [];

afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

function fixture() {
    installObsidianDom();
    const descriptor = Object.getOwnPropertyDescriptor(DocumentFragment.prototype, 'createDiv');
    Object.defineProperty(DocumentFragment.prototype, 'createDiv', {value: HTMLElement.prototype.createDiv, configurable: true});
    const appendText = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'appendText');
    Object.defineProperty(HTMLElement.prototype, 'appendText', {
        value(this: HTMLElement, value: string) { this.append(value); }, configurable: true,
    });
    cleanups.push(() => {
        if (appendText) Object.defineProperty(HTMLElement.prototype, 'appendText', appendText);
        else Reflect.deleteProperty(HTMLElement.prototype, 'appendText');
        if (descriptor) Object.defineProperty(DocumentFragment.prototype, 'createDiv', descriptor);
        else Reflect.deleteProperty(DocumentFragment.prototype, 'createDiv');
    });
    const m = createMockApp();
    for (const path of [books, legacy]) m.files.set(path, new TFolder(path));
    const trash = vi.fn(async (file: TFile) => {
        m.files.delete(file.path);
        m.texts.delete(file.path);
    });
    Object.assign(m.raw.fileManager, {trashFile: trash});
    Object.assign(m.raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (path: string) => m.files.get(path) instanceof TFolder ? m.files.get(path) : null,
        readBinary: async (file: TFile) => new TextEncoder().encode(await m.raw.vault.adapter.read(file.path)).buffer,
    });
    Object.assign(m.raw.metadataCache, {on: m.raw.vault.on, offref: m.raw.vault.offref});

    const google = vi.fn().mockResolvedValue({items: []});
    const openLibrary = vi.fn().mockResolvedValue({docs: []});
    const documentLookup = vi.fn(), workDetails = vi.fn(), isbnLookup = vi.fn();
    const details = vi.fn<(id: string) => Promise<{id: string; volumeInfo: {title: string}}>>(() => { throw new Error('Unexpected details lookup'); });
    const requestUrl = vi.fn<(options: {url: string}) => Promise<{text: string}>>(() => { throw new Error('Unexpected request'); });
    const fetch = vi.fn(() => { throw new Error('Unexpected fetch'); });
    const getSecret = vi.fn(() => { throw new Error('Unexpected credential read'); });
    Object.assign(m.raw, {secretStorage: {getSecret}});
    const providers = vi.fn(() => ({
        googleBooks: {search: google, details}, openLibrary: {search: openLibrary, details: workDetails, isbn: isbnLookup, document: documentLookup},
    }));
    vi.stubGlobal('app', m.app);
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('JackLibrary', {get api() { throw Error('Wrong Book owner'); }});

    let closeSheet: (() => void) | undefined;
    class Modal {
        modalEl = document.body.createDiv();
        contentEl = this.modalEl.createDiv();
        onOpen() {}
        onClose() {}
        open() {
            closeSheet = () => this.close();
            this.modalEl.createEl('button', {text: 'Close'}).addEventListener('click', () => this.close());
            this.onOpen();
        }
        close() { this.onClose(); this.modalEl.remove(); closeSheet = undefined; }
    }
    const progress: string[] = [];
    const seen = new WeakSet<Element>();
    const watch = new MutationObserver(changes => {
        for (const change of changes) for (const node of change.addedNodes) {
            if (!(node instanceof HTMLElement)) continue;
            const label = node.querySelector('.jp-message .jp-progress > span');
            if (!label || seen.has(label)) continue;
            seen.add(label);
            const status = label.textContent;
            if (status?.startsWith('Adding ') && status.endsWith('…')) progress.push(status);
        }
    });
    watch.observe(document.body, {childList: true, subtree: true});
    cleanups.push(() => watch.disconnect());
    class Notice {
        readonly el = document.body.createDiv();
        constructor(content: string | DocumentFragment) {
            if (typeof content === 'string') progress.push('Native notice: ' + content);
            this.el.append(content);
        }
        hide() { this.el.remove(); }
    }
    type PickerSpec = {obsidian: typeof obsidian & {mobileSheet?: unknown}};
    const scripts = bundledAddScripts as typeof bundledAddScripts & {
        JackPicker(): {openSheet(app: unknown, spec: PickerSpec): unknown};
        bookSearchProvider(...args: unknown[]): unknown;
    };
    const bookProvider = vi.spyOn(scripts, 'bookSearchProvider');
    const picker = scripts.JackPicker();
    vi.spyOn(scripts, 'JackPicker').mockReturnValue({
        ...picker,
        openSheet: (app: unknown, spec: PickerSpec) => picker.openSheet(app, {...spec, obsidian: {...spec.obsidian, mobileSheet: undefined}}),
    });
    let current = selection(books);
    const compat = new TemplaterCompat(m.app, {...obsidian, Modal, Notice, requestUrl} as unknown as typeof obsidian,
        (() => moment('2026-12-11')) as MomentFactory, undefined, () => current);
    bindTestProviders(compat, providers);
    const controller = new MediaCommandController({app: m.app, compat, ready: async () => true, preview: () => {}});
    const registered = new Map<string, obsidian.Command>();
    const plugin = {addCommand: (command: obsidian.Command) => registered.set(command.id, command)};
    const failed = vi.fn();
    registerLibraryMediaCommands(plugin as never, () => controller, () => true, async () => {}, failed);
    cleanups.push(() => { closeSheet?.(); controller.dispose(); compat.disposeAddMedia(); });

    const open = async () => {
        expect(registered.get('add-book')?.checkCallback?.(false)).toBe(true);
        await vi.waitFor(() => expect(document.querySelector('.jp-sheet .jp-input')).toBeTruthy(), {timeout: 4000});
        expect(failed).not.toHaveBeenCalled();
    };
    const openShared = async (options: Record<string, unknown>) => {
        const tp = await compat.create('mediaAddLens', null);
        const open = tp.user.mediaAddLens;
        if (typeof open !== 'function') throw new Error('Shared Add is unavailable');
        await open(tp, {medium: 'book', ...options});
    };
    const openPlaylist = async () => {
        const added = vi.fn();
        await openShared({playlist: {
            title: 'Test playlist', bookScope: captureBookFolderScope(m.app.vault, () => current), added,
        }});
        return added;
    };
    const type = (value: string) => {
        const input = document.querySelector<HTMLInputElement>('.jp-sheet .jp-input')!;
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles: true}));
    };
    const actions = () => [...document.querySelectorAll<HTMLButtonElement>('.jp-state-actions button')];
    const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === text);
    const state = (text: string) => vi.waitFor(() => expect(document.querySelector('.jp-state-title')?.textContent).toBe(text));
    const title = () => document.querySelector<HTMLInputElement>('.jp-step input[aria-label="Title"]')!;
    const enterTitle = (value: string) => {
        const input = title();
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles: true}));
    };
    const save = () => document.querySelector<HTMLButtonElement>('.jp-step .mod-cta')!;
    const choose = (status: string) => [...document.querySelectorAll<HTMLButtonElement>('.jp-step [role="radio"]')]
        .find(button => button.textContent === status)!.click();
    const expectOffline = () => {
        for (const spy of [bookProvider, providers, google, openLibrary, documentLookup, workDetails, isbnLookup, details, requestUrl, fetch, getSecret]) expect(spy).not.toHaveBeenCalled();
    };
    return {...m, trash, google, openLibrary, workDetails, isbnLookup, details, requestUrl, open, openPlaylist, type, actions, button, state,
        title, enterTitle, save, choose, expectOffline, progress, documentLookup, openShared,
        disposeAdd: () => compat.disposeAddMedia(),
        setSelection: (value: MediaFolderRevision) => { current = value; },
    };
}

const pastedWork = 'https://openlibrary.org/works/OL123W';
const wantedHit = (identifier: string) => ({key: '/works/OL12W', title: 'Wanted edition', isbn: [identifier]});
const pastePrimary = () => document.querySelector<HTMLButtonElement>('.jp-sheet .jp-foot .mod-cta')!;
const pasteRows = () => [...document.querySelectorAll<HTMLButtonElement>('.jp-sheet .jp-row[role="option"]')];

async function pasteBook(f: ReturnType<typeof fixture>, text: string) {
    await f.open();
    const event = new Event('paste', {bubbles: true, cancelable: true});
    Object.assign(event, {clipboardData: {getData: (type: string) => type === 'text/plain' ? text : ''}});
    document.querySelector('.jp-sheet .jp-input')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
}
async function addOnlySelected(f: ReturnType<typeof fixture>, title: string, year = '') {
    await vi.waitFor(() => expect(pasteRows().filter(row => row.getAttribute('aria-selected') === 'true')
        .map(row => row.querySelector('.jp-name')?.textContent)).toEqual([title + year]));
    expect(pastePrimary().disabled).toBe(false);
    expect(f.writes).toEqual([]);
    pastePrimary().click();
    await vi.waitFor(() => expect(f.button('Undo')).toBeDefined(), {timeout: 4000});
    const path = books + '/' + title + '.md';
    expect(f.writes).toEqual([{operation: 'create', path, content: f.texts.get(path)}]);
    const {fm} = splitMediaFrontmatter(f.writes[0].content!);
    expect(fm).toMatchObject({Title: title, Status: 'Queue'});
    expect(f.writes[0].content).not.toContain('wrong-volume');
    return fm;
}

it('retains a pasted edition’s own preview, date and key even when a work shares its title', async () => {
    const f = fixture();
    f.documentLookup.mockResolvedValue({key: '/books/OL456M', title: 'Edition', publishers: ['Edition Press'],
        number_of_pages: 222, publish_date: 'May 14, 2020', works: [{key: '/works/OL123W'}], description: 'Edition notes.'});
    await pasteBook(f, 'https://openlibrary.org/books/OL456M');
    await vi.waitFor(() => expect(document.body.textContent).toContain('Edition notes.'));
    expect(document.body.textContent).toContain('Edition Press');
    expect(document.body.textContent).toContain('222');
    const fm = await addOnlySelected(f, 'Edition', '2020');
    expect(fm).toMatchObject({'Open Library Key': '/books/OL456M', URL: 'https://openlibrary.org/books/OL456M',
        Pages: 222, Publisher: 'Edition Press', release_date_type: 'Publication date (edition)'});
    expect(f.openLibrary).not.toHaveBeenCalled();
    expect(f.workDetails).not.toHaveBeenCalled();
});

it('does not let a stale work link replace the latest pasted edition', async () => {
    const f = fixture();
    let finish!: (response: unknown) => void;
    f.documentLookup.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce({key: '/books/OL222M', title: 'Latest'});
    await pasteBook(f, pastedWork);
    const event = Object.assign(new Event('paste', {bubbles: true, cancelable: true}), {
        clipboardData: {getData: () => 'https://openlibrary.org/books/OL222M'},
    });
    document.querySelector('.jp-sheet .jp-input')!.dispatchEvent(event);
    await vi.waitFor(() => expect(document.querySelector('.jp-row.is-selected .jp-name')?.textContent).toBe('Latest'));
    finish({key: '/works/OL123W', title: 'Earlier'});
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.openLibrary).not.toHaveBeenCalled();
    expect(document.querySelector('.jp-row.is-selected .jp-name')?.textContent).toBe('Latest');
    expect(f.writes).toEqual([]);
});

it('fills missing author and artwork on a pasted edition without replacing its publication data', async () => {
    const f = fixture(), key = '/books/OL456M', title = 'Verified edition';
    f.documentLookup.mockResolvedValue({key, title, authors: [{key: '/authors/OL123A'}], publish_date: '2004',
        number_of_pages: 211, publishers: ['First Press'], isbn_13: ['9780140328721'], subjects: ['form:novel', 'Adventure', 'History']});
    const medium = 'https://covers.openlibrary.org/b/id/89-M.jpg';
    f.isbnLookup.mockResolvedValue({key, title, authors: [{name: 'A Writer'}], publishers: [{name: 'Changed'}],
        publish_date: '2008', number_of_pages: 222, identifiers: {isbn_10: ['0140328726']}, cover: {medium}});
    await pasteBook(f, 'https://openlibrary.org' + key);
    const fm = await addOnlySelected(f, title, '2004');
    expect(fm).toMatchObject({'Open Library Key': key, Author: ['A Writer'], Pages: 211, Publisher: 'First Press',
        display_cover: medium, Genres: ['Adventure', 'History']});
    expect(String(fm['Release Date'])).toBe('2004');
    expect(f.isbnLookup.mock.calls).toEqual([['9780140328721']]);
    expect(f.openLibrary).not.toHaveBeenCalled();
});

it('stops at a missing Goodreads-derived ISBN without searching for a title or offering manual URL capture', async () => {
    const f = fixture();
    f.requestUrl.mockResolvedValue({text: '<title>Other book by Example</title><script>{"isbn13":"9780140328721"}</script>'});
    f.isbnLookup.mockResolvedValue(null);
    f.openLibrary.mockResolvedValue({docs: [wantedHit('9780140328721')]});
    await pasteBook(f, 'https://www.goodreads.com/book/show/910099');
    await f.state('No books match');
    expect(f.isbnLookup.mock.calls).toEqual([['9780140328721']]);
    expect(f.openLibrary).not.toHaveBeenCalled();
    expect(pasteRows()).toEqual([]);
    expect(f.button(manual)).toBeUndefined();
    f.button(offline)!.click();
    expect(f.title().value).toBe('');
    expect(f.writes).toEqual([]);
});


it.each([
    [{code:'rate-limit',status:429,retryAfterMs:120000}, 'Open Library is rate limiting requests. Try again in 2 minutes.'],
    [{code:'busy'}, 'Book lookup is busy. Try again in a moment.'],
] as const)('keeps the typed Add Book query and Retry action when the lookup reports %j', async (error, message) => {
    const f=fixture();
    f.openLibrary.mockRejectedValueOnce(Object.assign(new Error('redacted'),{provider:'openLibrary',...error}));
    await f.open(); f.type('Cloud fixture');
    await f.state(message);
    expect(document.querySelector<HTMLInputElement>('.jp-sheet .jp-input')?.value).toBe('Cloud fixture');
    expect(f.google).not.toHaveBeenCalled();expect(f.openLibrary).toHaveBeenCalledOnce();expect(f.writes).toEqual([]);
    f.button('Try again')!.click();
    await f.state('No books match');
    expect(f.openLibrary).toHaveBeenCalledTimes(2);expect(f.writes).toEqual([]);
});

it('reports an exact-link cooldown instead of calling a rate-limited work a missing book', async () => {
    const f=fixture();
    f.documentLookup.mockRejectedValue(Object.assign(new Error(), {provider:'openLibrary', code:'rate-limit',status:429,retryAfterMs:120000}));
    await pasteBook(f,pastedWork);
    await vi.waitFor(()=>expect(document.body.textContent).toContain('Open Library is rate limiting requests.'));
    expect(f.documentLookup).toHaveBeenCalledOnce();expect(f.openLibrary).not.toHaveBeenCalled();expect(f.writes).toEqual([]);
});

it('retries a real Add Book search only after the shared provider deadline, without losing the query', async () => {
    const f = fixture();
    let now = 0;
    const request = vi.fn().mockResolvedValueOnce({status:429,headers:{'Retry-After':'60'}})
        .mockResolvedValueOnce({status:200,json:{numFound:0,start:0,docs:[]}});
    const providers = createProviders({get:()=>null}, () => ({cacheMinutes:{metadata:1}}), {
        now:()=>now,sleep:async ms=>{now+=ms;},request,cache:new MemoryProviderCache(),hash:async text=>text,
    });
    f.openLibrary.mockImplementation(providers.openLibrary.search);
    try {
        await f.open(); f.type('Cloud fixture');
        const message='Open Library is rate limiting requests. Try again in 1 minute.';
        await f.state(message);
        expect(request).toHaveBeenCalledOnce();
        f.button('Try again')!.click();
        await vi.waitFor(()=>expect(f.openLibrary).toHaveBeenCalledTimes(2));
        await f.state(message);
        expect(request).toHaveBeenCalledOnce();
        expect(document.querySelector<HTMLInputElement>('.jp-sheet .jp-input')?.value).toBe('Cloud fixture');
        now=60000;
        f.button('Try again')!.click(); await f.state('No books match');
        expect(request).toHaveBeenCalledTimes(2);
        expect(f.google).not.toHaveBeenCalled();expect(f.writes).toEqual([]);
    } finally {providers.dispose();}
});

it.each([
    [{code:'rate-limit',status:429,retryAfterMs:120000}, 'Open Library is rate limiting requests. Try again in 2 minutes.'],
    [{code:'busy'}, 'Book lookup is busy. Try again in a moment.'],
] as const)('reports pressure while searching a title-only pasted Goodreads link (%j)', async (error, message) => {
    const f = fixture();
    f.requestUrl.mockResolvedValue({text:'<title>The Clockwork Comet | Goodreads</title>'});
    f.openLibrary.mockRejectedValue(Object.assign(new Error(),{provider:'openLibrary',...error}));
    await pasteBook(f,'https://www.goodreads.com/book/show/810909');
    await vi.waitFor(()=>expect(document.body.textContent).toContain(message));
    expect(document.body.textContent).not.toContain("Couldn't find that book");
    expect(f.openLibrary).toHaveBeenCalledOnce();
    expect(f.openLibrary.mock.calls[0][0]).toBe('The Clockwork Comet');
    expect(f.isbnLookup).not.toHaveBeenCalled();expect(f.google).not.toHaveBeenCalled();expect(f.writes).toEqual([]);
});
