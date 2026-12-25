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

function fixture(googleEnabled = false) {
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

    const google = vi.fn().mockResolvedValue([]);
    const configured = vi.fn(async () => googleEnabled), googleVolume = vi.fn();
    const openLibrary = vi.fn().mockResolvedValue({docs: []});
    const documentLookup = vi.fn(), workDetails = vi.fn(), isbnLookup = vi.fn();
    const details = vi.fn<(id: string) => Promise<{id: string; volumeInfo: {title: string}}>>(() => { throw new Error('Unexpected details lookup'); });
    const requestUrl = vi.fn<(options: {url: string}) => Promise<{text: string}>>(() => { throw new Error('Unexpected request'); });
    const fetch = vi.fn(() => { throw new Error('Unexpected fetch'); });
    const getSecret = vi.fn(() => { throw new Error('Unexpected credential read'); });
    Object.assign(m.raw, {secretStorage: {getSecret}});
    const providers = vi.fn(() => ({
        googleBooks: {configured, search: google, volume:googleVolume, details}, openLibrary: {search: openLibrary, details: workDetails, isbn: isbnLookup, document: documentLookup},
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
    return {...m, trash, google, configured, googleVolume, openLibrary, workDetails, isbnLookup, details, requestUrl, open, openPlaylist, type, actions, button, state,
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

const googleBook = (id:string,title:string) => ({id,source:'googleBooks',sourceUrl:'https://books.google.com/books?id='+id,
    volumeInfo:{title,authors:['Fixture Author'],publisher:'Edition Press',publishedDate:'2018-07',pageCount:201,
        industryIdentifiers:[{type:'ISBN_10',identifier:'0306406152'}],description:'Not licensed for storage',
        imageLinks:{thumbnail:'https://books.google.com/books/content?id='+id+'&img=1'}}});

it('searches Google first, preserves rank and attribution, creates the selected edition and undoes only that note', async () => {
    const f = fixture(true), chosen = googleBook('B2','Zebra'), other = googleBook('A1','Alpha');
    f.google.mockResolvedValue([chosen,other]); f.googleVolume.mockResolvedValue(chosen);
    await f.open(); f.type('example');
    await vi.waitFor(()=>expect(pasteRows().map(row => row.querySelector('.jp-name')?.textContent)).toEqual(['Zebra2018','Alpha2018']));
    expect(document.body.textContent).toContain('Google Books search results');
    expect([...document.querySelectorAll<HTMLAnchorElement>('a.jp-google-volume')].map(a=>a.href)).toEqual([chosen.sourceUrl, other.sourceUrl]);
    expect(document.querySelector<HTMLImageElement>('img[alt="Powered by Google"]')?.src).toMatch(/^data:image\/png/u);
    pasteRows()[0].click();
    await vi.waitFor(()=>expect(document.querySelector('a[href="https://books.google.com/books?id=B2"]')).toBeTruthy());
    const fm = await addOnlySelected(f, 'Zebra','2018');
    expect(fm).toMatchObject({'Google Books ID':'B2','Google Books URL':chosen.sourceUrl,URL:chosen.sourceUrl,
        release_date_source:chosen.sourceUrl,release_date_type:'Publication date (edition)',Pages:201,'ISBN 10':'0306406152'});
    expect(fm).not.toHaveProperty('Open Library Key');
    expect(f.writes[0].content).not.toMatch(/licensed for storage|books\/content/u);
    expect(f.openLibrary).not.toHaveBeenCalled();expect(f.googleVolume.mock.calls).toEqual([['B2']]);
    f.button('Undo')!.click();await vi.waitFor(()=>expect(f.texts.has(books+'/Zebra.md')).toBe(false));
});
it('pastes a specific Google volume without any title query and refuses a changed volume on Add', async () => {
    const f=fixture(true), chosen=googleBook('B2','Zebra');
    f.googleVolume.mockResolvedValueOnce(chosen).mockResolvedValueOnce({...chosen,volumeInfo:{...chosen.volumeInfo,pageCount:203}});
    await pasteBook(f,chosen.sourceUrl);await vi.waitFor(()=>expect(pasteRows()[0]?.getAttribute('aria-selected')).toBe('true'));
    pastePrimary().click();await vi.waitFor(()=>expect(f.googleVolume).toHaveBeenCalledTimes(2));
    await vi.waitFor(()=>expect(document.body.textContent).toContain('edition changed'));
    expect(f.google).not.toHaveBeenCalled();expect(f.openLibrary).not.toHaveBeenCalled();expect(f.writes).toEqual([]);
});
it.each(['credentials','empty','payload'])('only searches Open Library after the user chooses it on Google %s', async reason => {
    const f=fixture(true);
    if(reason==='empty') f.google.mockResolvedValue([]);
    else f.google.mockRejectedValue(Object.assign(new Error(reason),{provider:'googleBooks',code:reason}));
    f.openLibrary.mockResolvedValue({docs:[{key:'/works/OL11W',title:'Found in Open Library'}]});
    await f.open();f.type('test title');
    await vi.waitFor(()=>expect(f.button('Search Open Library')).toBeTruthy());expect(f.openLibrary).not.toHaveBeenCalled();
    f.button('Search Open Library')!.click();
    await vi.waitFor(()=>expect(pasteRows().map(row=>row.textContent).join(' ')).toContain('Found in Open Library'),{timeout:2500});
    expect(f.openLibrary).toHaveBeenCalledTimes(1);expect(f.google).toHaveBeenCalledTimes(1);expect(f.writes).toEqual([]);
});
it.each(['quota','network'])('falls back once on Google %s, never again while hidden or inert', async reason => {
    const f=fixture(true);let stop!: (value:Error)=>void;
    const err=Object.assign(new Error('outage'),{provider:'googleBooks',code:reason==='quota'?'rate-limit':'network',status:reason==='quota'?429:undefined});
    f.google.mockRejectedValueOnce(err).mockReturnValueOnce(new Promise((_resolve,reject)=>{stop=reject;}));
    await f.open();f.type('query one');await vi.waitFor(()=>expect(f.openLibrary).toHaveBeenCalledTimes(1),{timeout:2500});
    f.type('query two');await vi.waitFor(()=>expect(f.google).toHaveBeenCalledTimes(2),{timeout:2500});
    const el=document.querySelector('.jp-sheet')!.parentElement!;
    el.setAttribute('inert','');stop(err);await new Promise(resolve=>setTimeout(resolve,60));
    el.removeAttribute('inert');
    expect(f.openLibrary).toHaveBeenCalledTimes(1);expect(f.writes).toEqual([]);
});
it('requires an explicit result choice for a Goodreads-derived Google title', async () => {
    const f=fixture(true);
    f.requestUrl.mockResolvedValue({text:'<title>Zebra by Fixture Author | Goodreads</title>'});f.google.mockResolvedValue([googleBook('G','Zebra')]);
    await pasteBook(f,'https://www.goodreads.com/book/show/314159');await vi.waitFor(()=>expect(pasteRows()).toHaveLength(1));
    expect(pasteRows()[0].getAttribute('aria-selected')).toBe('false');expect(f.googleVolume).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);expect(f.openLibrary).not.toHaveBeenCalled();
});
it('lets the user try Open Library for an empty Google title derived from Goodreads, not automatically', async()=>{
    const f=fixture(true);
    f.requestUrl.mockResolvedValue({text:'<title>Zero matches by Author | Goodreads</title>'});
    f.openLibrary.mockResolvedValue({docs:[{key:'/works/OL11W',title:'Possible match'}]});
    await pasteBook(f,'https://www.goodreads.com/book/show/314161');
    await vi.waitFor(()=>expect(f.button('Search Open Library')).toBeTruthy());
    expect(f.openLibrary).not.toHaveBeenCalled();
    f.button('Search Open Library')!.click();
    await vi.waitFor(()=>expect(pasteRows().map(row=>row.textContent).join(' ')).toContain('Possible match'),{timeout:2500});
    expect(pasteRows()[0].getAttribute('aria-selected')).toBe('false');expect(f.writes).toEqual([]);
});
it('selects a locally pinned Google link without any Google key and refuses a stale cached owner before moving it', async()=>{
    const f=fixture(), fm={Type:'book',Title:'Saved volume',Status:'Index','Google Books ID':'Saved'};
    const path=books+'/Saved volume.md',content='---\nType: book\nTitle: Saved volume\nStatus: Index\nGoogle Books ID: Saved\n---\nHuman note.';
    const local=f.addFile(path,content);
    vi.spyOn(f.app.metadataCache,'getFileCache').mockImplementation(file=>file===local?{frontmatter:fm} as never:null);
    await pasteBook(f,'https://books.google.com/books?id=Saved');
    await vi.waitFor(()=>expect(pasteRows()[0]?.getAttribute('aria-selected')).toBe('true'));
    const changed=content.replace('Google Books ID: Saved','Google Books ID: Other');
    f.texts.set(path,changed);pastePrimary().click();
    await vi.waitFor(()=>expect(document.body.textContent).toMatch(/no longer identifies|matched book changed/u));
    expect(f.writes).toEqual([]);expect(f.texts.get(path)).toBe(changed);
    expect(f.configured).not.toHaveBeenCalled();expect(f.googleVolume).not.toHaveBeenCalled();
});
