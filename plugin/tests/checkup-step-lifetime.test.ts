import {afterEach, expect, it, vi} from 'vitest';
import type {App, TFile} from 'obsidian';
const seen = vi.hoisted(() => ({sheets: [] as unknown[], undoToast: vi.fn(), showToast: vi.fn()}));
vi.mock('../src/mobile-sheet', () => ({MobileModal: class {
    modalEl = document.createElement('div'); titleEl = document.createElement('h2'); contentEl = document.createElement('div');
    constructor(public app: unknown) {
        seen.sheets.push(this);
        this.modalEl.classList.add('modal');
        this.modalEl.addClasses = classes => this.modalEl.classList.add(...classes);
        this.modalEl.append(this.titleEl, this.contentEl);
    }
    setTitle(text: string) {this.titleEl.textContent = text;} open() {document.body.append(this.modalEl); this.onOpen();} close() {this.onClose(); this.modalEl.remove();} onOpen() {} onClose() {}
}}));
vi.mock('../src/undo-toast', () => ({undoToast: seen.undoToast, showToast: seen.showToast}));
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {openOneAtATime, type SheetStep} from '../src/one-at-a-time';
import {CheckupLedger} from '../src/checkup-view';
import type {ArtSources} from '../src/art-chooser';
import {ProductionEdits} from '../src/production-edits';
import {HiddenStore} from '../src/hidden-store';
import type {MediaFolderRevision} from '../src/media-folders';
installObsidianDom();
const flush = async () => {for (let n = 0; n < 40; n++) await Promise.resolve();};
const deferred = <T>() => {let resolve!: (v: T) => void, reject!: (e: unknown) => void; const promise = new Promise<T>((yes, no) => {resolve = yes; reject = no;}); return {promise, resolve, reject};};
afterEach(() => {for (const sheet of seen.sheets) (sheet as {close(): void}).close(); seen.sheets.length = 0; seen.undoToast.mockReset(); seen.showToast.mockReset(); document.body.replaceChildren();});
it('unlocked generic attempts preserve navigation but late completion cannot replace a newer title footer', async () => {
    const pending = deferred<void>(); let old!: SheetStep;
    openOneAtATime({} as App, {heading: 'Queue', items: ['first', 'second'], key: item => item, identity: title => ({title, icon: 'film'}), doneText: 'Done', render: (item, _body, step) => {
        if (item === 'first') {old = step; step.footer([{text: 'Wait', run: () => step.attempt('Old', async () => {await pending.promise; step.footer([{text: 'Stale', run: () => {}}]); throw Error('old failed');})}, {text: 'Skip', run: () => step.skip()}]);}
        else step.footer([{text: 'New title', run: () => {}}]);
    }});
    const sheet = seen.sheets.at(-1) as {contentEl: HTMLElement}; old.attempt('Old', async () => {await pending.promise; old.footer([{text: 'Stale', run: () => {}}]); throw Error('old failed');}); old.skip();
    pending.resolve(); await flush(); expect(sheet.contentEl.querySelector('.library-finish-actions')?.textContent).toBe('New title'); expect(sheet.contentEl.querySelector('.library-finish-error')?.textContent).toBe('');
});

function openMovieCheckup(root = 'Catalog/Movies', old = 'Library/Movies', artSources: ArtSources = {load: async () => [], fetch: async () => new ArrayBuffer(0)},
    kind: 'movie' | 'book' = 'movie', fields: Record<string, string | number> = {}) {
    const f = createMockApp();
    f.files.set(root, new TFolder(root)); f.files.set(old, new TFolder(old));
    f.files.set(root + '/.hidden', new TFolder(root + '/.hidden'));
    const fm = {Type: kind === 'book' ? 'Book' : 'Movie', Title: 'Example', tmdb_id: 42, Rating: 8, ...fields};
    const text = '---\n' + Object.entries(fm).map(([key, value]) => `${key}: ${value}`).join('\n') + '\n---\n';
    const files = [root + '/A.md', root + '/B.md', root + '/.hidden/Copy.md', old + '/A.md']
        .map(path => f.addFile(path, text) as unknown as TFile);
    Object.assign(f.app.vault, {
        configDir: '.obsidian',
        getFolderByPath: (path: string) => f.files.get(path) instanceof TFolder ? f.files.get(path) : null,
        readBinary: async (file: TFile) => new TextEncoder().encode(f.texts.get(file.path)).buffer,
    });
    Object.assign(f.app.metadataCache, {on: f.raw.vault.on, offref: f.raw.vault.offref, resolvedLinks: {}, getFileCache: () => ({frontmatter: fm})});
    let selection: MediaFolderRevision = {revision: 1, selection: {version: 1, paths: {[kind]: root}}};
    const select = (path?: string) => {selection = {revision: selection.revision + 1, selection: path === undefined ? undefined : {version: 1, paths: {[kind]: path}}};};
    ProductionEdits.beginSession(f.app, {scopedBooks: true, readMediaFolders: () => selection});
    let marks: Record<string, string[]> = {}, refreshing = false;
    const sorted = new HiddenStore({read: () => marks, write: async next => {marks = next;}});
    const listeners = new Set<() => void>();
    const refresh = (pending: boolean) => {
        refreshing = pending;
        for (const listener of listeners) listener();
        if (pending) sorted.changed(); // Full settings reload publishes marks before confirming the folder revision.
    };
    const ledger = new CheckupLedger(f.app, {
        bookFolder: {readSelection: () => {
            if (refreshing) throw Error('Folders unconfirmed');
            return selection;
        }, alive: () => true},
        watchMediaFolders: listener => {listeners.add(listener); return () => {listeners.delete(listener);};},
        notes: admit => files.filter(file => kind === 'book' ? file.path.startsWith(root + '/') : admit(file, fm, kind)).map(file => ({
            path: file.path, kind, title: 'Example', year: '', fm, hub: false,
        })),
        sorted,
        cover: () => '', artSources,
    });
    ledger.open();
    const openGroup = () => ledger.contentEl.querySelector<HTMLElement>('[data-rule=duplicate]')!.click();
    const cards = () => [...document.querySelectorAll<HTMLElement>('.library-checkup-card')];
    const openRule = (rule: string) => ledger.contentEl.querySelector<HTMLElement>(`[data-rule=${rule}]`)!.click();
    return {...f, ledger, listeners, refresh, sorted, root, old, entries: files, select, openGroup, cards, openRule};
}

it('offers only active collection duplicates, excluding old-root and hidden decoys', async () => {
    const f = openMovieCheckup();
    f.openGroup();
    await flush();
    expect(f.cards().map(card => card.dataset.path)).toEqual(f.entries.slice(0, 2).map(file => file.path));
    expect(f.cards().map(card => card.querySelector('button:last-child')?.textContent)).toEqual(['Keep this note…', 'Keep this note…']);
});

const action = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.library-finish-actions button')].find(button => button.textContent === text);

it('keeps the last dismissed pair reviewable after a settings refresh and restores both notes', async () => {
    const f = openMovieCheckup();
    const before = new Map(f.texts);
    const review = () => f.ledger.contentEl.querySelector<HTMLButtonElement>('.library-checkup-quiet button');
    f.openGroup(); await flush();
    action('Not a problem')!.click(); await flush();
    action('Done')!.click(); await flush();
    expect(review()?.textContent).toBe('Review');
    f.refresh(true); await flush();
    expect(review()).toBeNull();
    expect(f.ledger.contentEl.textContent).not.toContain('All clear');
    f.refresh(false); await flush();
    expect(review()?.textContent).toBe('Review');
    expect(f.ledger.contentEl.querySelector('[data-rule=no-poster]')).not.toBeNull();
    expect(f.ledger.contentEl.textContent).toContain('1 marked not a problem');
    review()!.click(); await flush();
    action('Bring back')!.click(); await flush();
    action('Done')!.click(); await flush();
    expect(review()).toBeNull();
    expect(f.ledger.contentEl.querySelector('[data-rule=duplicate]')).not.toBeNull();
    for (const file of f.entries.slice(0, 2)) expect(f.sorted.keys(file.path).size).toBe(0);
    expect(f.texts).toEqual(before);
    f.select('Catalog/Other');
    f.refresh(false); await flush();
    expect(f.ledger.contentEl.textContent).toContain('Couldn’t check Catalog/Other');
    f.ledger.close();
    expect(f.listeners.size).toBe(0);
});

it.each(['movie', 'book'] as const)('does not clear an unseen %s rating when the card still shows 8', async kind => {
    const base = kind === 'book' ? 'Library/Books' : 'Library/Movies';
    const f = openMovieCheckup(base + '/Selected', base, undefined, kind);
    const file = f.entries[0];
    f.openRule('number-grade');
    expect(document.body.textContent).toContain('Current rating · 8');
    const newer = f.texts.get(file.path)!.replace('Rating: 8', 'Rating: 9');
    f.texts.set(file.path, newer);
    action('Clear rating')!.click();
    await flush();
    expect(f.texts.get(file.path)).toBe(newer);
    expect(f.writes).toEqual([]);
});

it.each(['movie', 'book'] as const)('keeps unrelated %s edits and restores the exact current preimage on Undo', async kind => {
    const base = kind === 'book' ? 'Library/Books' : 'Library/Movies';
    const f = openMovieCheckup(base + '/Selected', base, undefined, kind);
    const file = f.entries[0];
    f.openRule('number-grade');
    const newer = '\uFEFF' + f.texts.get(file.path)!.replace(/\n/gu, '\r\n') + 'New personal words.\r\n';
    f.texts.set(file.path, newer);
    action('Clear rating')!.click();
    await flush();
    expect(f.texts.get(file.path)).toBe(newer.replace('Rating: 8\r\n', ''));
    expect(seen.undoToast).toHaveBeenCalledOnce();
    await (seen.undoToast.mock.calls[0][1] as () => Promise<void>)();
    expect(f.texts.get(file.path)).toBe(newer);
});

it('does not finish a movie whose still-eligible status changed from the card', async () => {
    const f = openMovieCheckup('Library/Movies/Selected', 'Library/Movies', undefined, 'movie',
        {Rating: 'A', Status: 'Queue', 'Date Completed': '2020-01-01'});
    const file = f.entries[0];
    f.openRule('graded-unfinished');
    const newer = f.texts.get(file.path)!.replace('Status: Queue', 'Status: Backlog');
    f.texts.set(file.path, newer);
    action('Mark finished')!.click();
    await flush();
    expect(f.texts.get(file.path)).toBe(newer);
    expect(f.writes).toEqual([]);
});

it.each([
    ['Google Books ID', 'Edition_1', 'doesn’t download covers for Google Books volumes'],
    ['URL', 'books.google.com/books?id=Edition_1', 'invalid or conflicting'],
])('keeps Checkup Find poster read-only for Google or ambiguous %s', async (key, value, message) => {
    const load=vi.fn(async () => []), fetch=vi.fn(async () => new ArrayBuffer(0));
    const f=openMovieCheckup('Catalog/Books','Library/Books',{load,fetch},'book',{[key]:value});
    const before=new Map(f.texts);
    f.openRule('no-poster'); action('Find poster…')!.click();
    await vi.waitFor(()=>expect(document.querySelector('.library-art-modal')?.textContent).toContain(message));
    expect(load).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLButtonElement>('.library-art-modal button.mod-cta')?.disabled).toBe(true);
    expect(f.writes).toEqual([]); expect(f.texts).toEqual(before);
    document.querySelector<HTMLButtonElement>('.library-art-modal .modal-button-container button:not(.mod-cta)')!.click();
});

it('does not ask for poster options when the raw provider ID changed from the card', async () => {
    const load = vi.fn(async () => []), f = openMovieCheckup('Library/Movies/Selected', 'Library/Movies',
        {load, fetch: async () => new ArrayBuffer(0)});
    const file = f.entries[0];
    f.openRule('no-poster');
    f.texts.set(file.path, f.texts.get(file.path)!.replace('tmdb_id: 42', 'tmdb_id: 99'));
    action('Find poster…')!.click();
    await flush();
    expect(load).not.toHaveBeenCalled();
    expect(document.querySelector('.library-art-modal')).toBeNull();
});

it('does not show Keep choices for a Book retyped on disk while the cache still calls it a Book', async () => {
    const f = openMovieCheckup('Library/Books/Selected', 'Library/Books', undefined, 'book');
    const file = f.entries[1];
    f.texts.set(file.path, f.texts.get(file.path)!.replace('Type: Book', 'Type: Movie'));
    f.openGroup();
    await flush();
    expect(f.cards()).toEqual([]);
    expect(f.writes).toEqual([]);
});

it('does not offer a stale grade action for a same-path replacement', async () => {
    const f = openMovieCheckup('Library/Movies/Selected', 'Library/Movies');
    const original = f.entries[0], replacement = f.addFile(original.path, f.texts.get(original.path)!);
    f.openRule('number-grade');
    await flush();
    expect(action('Clear rating')).toBeUndefined();
    expect(f.files.get(original.path)).toBe(replacement);
    expect(f.writes).toEqual([]);
});

it('does not show duplicate actions when fresh title and provider identity differ from the inventory', async () => {
    const f = openMovieCheckup();
    f.texts.set(f.entries[1].path, '---\nType: Movie\nTitle: Another title\ntmdb_id: 99\n---\n');
    f.openGroup();
    await flush();
    expect(f.cards()).toEqual([]);
    expect(document.querySelector('.library-finish-error')?.textContent).toBe('The notes in this group changed. Reopen Checkup to compare them again.');
});

it('rechecks a retained grade action at the forward transform after a folder round trip', async () => {
    const f = openMovieCheckup('Library/Movies/Selected', 'Library/Movies');
    const file = f.entries[0], before = f.texts.get(file.path), process = f.app.vault.process.bind(f.app.vault);
    f.openRule('number-grade');
    vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (target, transform) => {
        f.select(f.old); f.select(f.root);
        return process(target, transform);
    });
    action('Clear rating')!.click();
    await flush();
    expect(f.texts.get(file.path)).toBe(before);
    expect(f.writes).toEqual([]);
});

it('refuses a grade save when the raw Movie role changed with the cache still stale', async () => {
    const f = openMovieCheckup('Library/Movies/Selected', 'Library/Movies');
    const file = f.entries[0], changed = f.texts.get(file.path)!.replace('Type: Movie', 'Type: Game');
    f.openRule('number-grade');
    f.texts.set(file.path, changed);
    action('Clear rating')!.click();
    await flush();
    expect(f.texts.get(file.path)).toBe(changed);
    expect(f.writes).toEqual([]);
});

it.each([
    ['movie', 'save and Undo'], ['book', 'save and Undo'],
    ['movie', 'image replaced in callback'], ['book', 'image replaced in callback'],
] as const)('protects the scoped %s Checkup poster, photo and Review during %s', async (kind, scenario) => {
    const base = kind === 'book' ? 'Library/Books' : 'Library/Movies';
    const f = openMovieCheckup(kind === 'book' ? 'Catalog/Books' : base + '/Selected', base, {
        load: async () => [{id: 'fixture', thumb: 'https://image.tmdb.org/t/p/w342/fixture.jpg', full: 'https://image.tmdb.org/t/p/w342/fixture.jpg', group: ''}],
        fetch: async () => new TextEncoder().encode('fixture').buffer,
    }, kind, kind === 'book' ? {'Open Library Key': '/books/OL1M'} : {});
    const target = f.entries[0], ART_FOLDER = target.parent!.path + '/Artwork', folder = new TFolder(ART_FOLDER);
    f.files.set(folder.path, folder);
    const before = '\uFEFF' + f.texts.get(target.path)!.replaceAll('\n', '\r\n') + '## Review\r\nMine.  \r\n![[photo.jpg]]\r\n';
    f.texts.set(target.path, before);
    const original = new Map(f.texts);
    const createBinary = vi.fn(async (path: string, bytes: ArrayBuffer) => {
        const image = f.addFile(path, new TextDecoder().decode(bytes));
        folder.children.push(image);
        return image;
    });
    const trashFile = vi.fn(async (image: TFile) => {
        f.files.delete(image.path); f.texts.delete(image.path);
        folder.children = folder.children.filter(child => child.path !== image.path);
    });
    Object.assign(f.app.vault, {createBinary}); Object.assign(f.app.fileManager, {trashFile});
    if (scenario === 'image replaced in callback') {
        const process = f.raw.vault.process;
        f.raw.vault.process = (file, transform) => {
            const [image] = folder.children;
            folder.children[0] = f.addFile(image.path, 'replacement');
            return process(file, transform);
        };
    }
    vi.stubGlobal('Image', class {naturalWidth = 2; naturalHeight = 1; decode = async () => {};});
    vi.stubGlobal('URL', class extends URL {static createObjectURL = () => 'blob:test'; static revokeObjectURL = vi.fn();});
    try {
        f.openRule('no-poster');
        action('Find poster…')!.click();
        await vi.waitFor(() => expect(document.querySelector('.library-art-modal button[data-id=fixture]')).toBeTruthy());
        document.querySelector<HTMLButtonElement>('.library-art-modal button[data-id=fixture]')!.click();
        const save = document.querySelector<HTMLButtonElement>('.library-art-modal button.mod-cta')!;
        save.click();
        if (scenario === 'image replaced in callback') {
            const warning = () => document.querySelector('.library-art-error')?.textContent;
            await vi.waitFor(() => expect(warning()).toContain(target.path));
            const [replacement] = folder.children;
            expect(warning()).toContain(replacement.path);
            expect(f.texts.get(target.path)).toBe(before);
            expect(f.texts.get(replacement.path)).toBe('replacement');
            expect(save.disabled).toBe(true);
            expect(f.writes).toEqual([]); expect(trashFile).not.toHaveBeenCalled();
            expect(seen.undoToast).not.toHaveBeenCalled();
            return;
        }
        await vi.waitFor(() => expect(seen.undoToast).toHaveBeenCalledOnce());
        expect(createBinary).toHaveBeenCalledOnce();
        const [image] = folder.children;
        expect(f.texts.get(target.path)).toContain(image.path);
        expect(f.texts.get(target.path)).toContain('## Review\r\nMine.  \r\n![[photo.jpg]]\r\n');
        f.select(f.old);
        await (seen.undoToast.mock.calls[0][1] as () => Promise<void>)();
        expect(trashFile).toHaveBeenCalledExactlyOnceWith(image);
        expect(f.texts).toEqual(original);
    } finally {vi.unstubAllGlobals();}
});

it.each(['movie', 'book'] as const)('locks the prepared %s art controls after a collection round trip before Save', async kind => {
    const base = kind === 'book' ? 'Library/Books' : 'Library/Movies', fetch = vi.fn(async () => new ArrayBuffer(1));
    const f = openMovieCheckup(kind === 'book' ? 'Catalog/Selected' : base + '/Selected', base, {
        load: async () => [{id: 'fixture', thumb: 'https://image.tmdb.org/t/p/w342/fixture.jpg', full: 'https://image.tmdb.org/t/p/w342/fixture.jpg', group: ''}], fetch,
    }, kind, kind === 'book' ? {'Open Library Key': '/books/OL1M'} : {});
    const before = new Map(f.texts), createBinary = vi.fn();
    Object.assign(f.app.vault, {createBinary});
    f.openRule('no-poster');
    action('Find poster…')!.click();
    const tile = () => document.querySelector<HTMLButtonElement>('.library-art-modal button[data-id=fixture]')!;
    await vi.waitFor(() => expect(tile()).toBeTruthy());
    tile().click();
    const save = document.querySelector<HTMLButtonElement>('.library-art-modal button.mod-cta')!;
    expect(save.disabled).toBe(false);
    f.select(f.old); f.select(f.root);
    save.click();
    await flush();
    const error = document.querySelector('.library-art-error')!;
    expect.soft(save.disabled).toBe(true);
    expect.soft(tile().disabled).toBe(true);
    expect(error.textContent).toMatch(/reopen/iu);
    const text = error.textContent;
    tile().dispatchEvent(new MouseEvent('click', {bubbles: true}));
    save.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    await flush();
    expect(error.textContent).toBe(text);
    expect(fetch).not.toHaveBeenCalled();
    expect(createBinary).not.toHaveBeenCalled();
    expect(f.texts).toEqual(before);
    expect(f.writes).toEqual([]);
    expect(seen.undoToast).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>('.library-art-modal .modal-button-container button:not(.mod-cta)')!.click();
    expect(document.querySelector('.library-art-modal')).toBeNull();
});

it.each(['resolve', 'reject'])('locks a stale art chooser after a collection round trip during fetch (%s)', async outcome => {
    const fetched = deferred<ArrayBuffer>(), fetch = vi.fn(async () => fetched.promise);
    const f = openMovieCheckup('Library/Movies/Selected', 'Library/Movies', {
        load: async () => [{id: 'fixture', thumb: 'https://image.tmdb.org/t/p/w342/fixture.jpg', full: 'https://image.tmdb.org/t/p/w342/fixture.jpg', group: ''}], fetch,
    });
    const ART_FOLDER = 'Library/Movies/Selected/Artwork';
    f.files.set(ART_FOLDER, new TFolder(ART_FOLDER));
    const createBinary = vi.fn();
    Object.assign(f.app.vault, {createBinary});
    const before = new Map(f.texts);
    f.openRule('no-poster');
    action('Find poster…')!.click();
    await flush();
    document.querySelector<HTMLButtonElement>('.library-art-modal button[data-id=fixture]')!.click();
    document.querySelector<HTMLButtonElement>('.library-art-modal button.mod-cta')!.click();
    await flush();
    expect(fetch).toHaveBeenCalledOnce();
    f.select(f.old); f.select(f.root);
    if (outcome === 'resolve') fetched.resolve(new ArrayBuffer(1));
    else fetched.reject(Error('offline'));
    await flush();
    expect(createBinary).not.toHaveBeenCalled();
    expect(f.texts).toEqual(before);
    expect(document.querySelector('.library-art-error')?.textContent).toContain('Couldn’t save');
    expect(document.querySelector('.library-art-error')?.textContent).not.toMatch(/try again/iu);
    expect(document.querySelector<HTMLButtonElement>('.library-art-modal button.mod-cta')!.disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('.library-art-modal button[data-id=fixture]')!.disabled).toBe(true);
});

it('withholds duplicate actions when the collection switches away and back while comparison is loading', async () => {
    const f = openMovieCheckup(), read = f.app.vault.readBinary.bind(f.app.vault), pending = deferred<void>();
    vi.spyOn(f.app.vault, 'readBinary').mockImplementation(async file => {await pending.promise; return read(file);});
    f.openGroup();
    f.select(f.old); f.select(f.root);
    pending.resolve();
    await flush();
    expect(f.cards()).toEqual([]);
    expect(document.querySelector('.library-finish-error')?.textContent).toBe('The notes in this group changed. Reopen Checkup to compare them again.');
});

it('only offers to keep the copy with unclassified personal writing', async () => {
    const f = openMovieCheckup();
    const path = f.entries[1].path;
    f.texts.set(path, f.texts.get(path)! + '## My journal\nMy only copy');
    f.openGroup();
    await flush();
    expect(f.cards().map(card => card.textContent?.includes('Keep this note…'))).toEqual([false, true]);
    expect(f.cards()[0].textContent).toContain('Open the notes to merge them manually.');
});

it('reports all findings for a custom movie and offers a manual repair without writing', async () => {
    const f = openMovieCheckup();
    expect([...f.ledger.contentEl.querySelectorAll<HTMLElement>('[data-rule]')].map(row => row.dataset.rule))
        .toEqual(['number-grade', 'duplicate', 'no-poster', 'no-banner']);
    const open = vi.fn();
    Object.assign(f.app.workspace, {openLinkText: open});
    f.openRule('number-grade');
    expect(action('Clear rating')).toBeUndefined();
    expect(document.body.textContent).toContain('Open the note to fix this issue manually.');
    action('Open note')!.click();
    expect(open).toHaveBeenCalledWith(f.entries[0].path, '', 'tab');
    action('Skip')!.click();
    await flush();
    expect(f.writes).toEqual([]);
});

it('distinguishes empty selected folders from a clean check', async () => {
    const f = openMovieCheckup();
    f.files.set('Empty', new TFolder('Empty'));
    f.select('Empty');
    f.refresh(false);
    await flush();
    expect(f.ledger.contentEl.textContent).toContain('No titles to check');
    expect(f.ledger.contentEl.textContent).not.toContain('All clear');
});

it('shows the retained, removed and linking paths before any write, even with a sibling folder', async () => {
    const f = openMovieCheckup(), [kept, removed] = f.entries;
    f.files.set(kept.path.slice(0, -3), new TFolder(kept.path.slice(0, -3)));
    const link = '[[' + removed.path.slice(0, -3) + ']]', before = f.texts.get(kept.path)!;
    f.texts.set(kept.path, before + link);
    const cache = f.app.metadataCache.getFileCache.bind(f.app.metadataCache);
    Object.assign(f.app.metadataCache, {
        resolvedLinks: {[kept.path]: {[removed.path]: 1}},
        getFileCache: (file: TFile) => file === kept ? {...cache(file), links: [{original: link, link: removed.path.slice(0, -3),
            position: {start: {offset: before.length}, end: {offset: before.length + link.length}}}]} : cache(file),
    });
    f.openGroup();
    await flush();
    f.cards()[0].querySelector<HTMLButtonElement>('.library-checkup-keep')!.click();
    await vi.waitFor(() => expect(document.querySelector('.library-checkup-trash-confirm')).not.toBeNull());
    const prompt = document.querySelector<HTMLElement>('.library-checkup-trash-confirm')!;
    expect(prompt.textContent).toContain('Keep ' + kept.path);
    expect(prompt.textContent).toContain('Move ' + removed.path + ' to Trash');
    expect(prompt.textContent).toContain('Update links in ' + kept.path);
    prompt.querySelector('button')!.click();
    await flush();
    expect(f.writes).toEqual([]);
    expect(f.files.get(removed.path)).toBe(removed);
});

it('checks existing legacy roots without warning about absent implicit folders', async () => {
    const f = openMovieCheckup();
    f.select();
    f.refresh(false);
    await flush();
    expect(f.ledger.contentEl.querySelector('[data-rule=number-grade]')).not.toBeNull();
    expect(f.ledger.contentEl.textContent).not.toContain('Couldn’t check');
    f.files.delete(f.old);
    f.refresh(false);
    await flush();
    expect(f.ledger.contentEl.textContent).toContain('No titles to check');
    expect(f.ledger.contentEl.textContent).not.toContain('Couldn’t check');
    f.select(f.old);
    f.refresh(false);
    await flush();
    expect(f.ledger.contentEl.textContent).toContain('Couldn’t check Library/Movies');
    expect(f.ledger.contentEl.textContent).not.toContain('All clear');
});

it('keeps unexpected folder errors private when opening a Checkup item', async () => {
    const f = openMovieCheckup('Catalog/Books', 'Library/Books', undefined, 'book');
    vi.spyOn(f.app.vault, 'getFolderByPath').mockImplementation(() => {throw Error('Library: private folder error /example/home');});
    f.openRule('number-grade');
    await flush();
    expect(document.querySelector('.library-finish-error')?.textContent).toBe('Couldn’t check this note. Reopen Checkup.');
    expect(document.body.textContent).not.toContain('/example/home');
    expect(action('Clear rating')).toBeUndefined();
    expect(action('Skip')).toBeDefined();
    expect(f.writes).toEqual([]);
});

it.each([
    ['Library: private parsing details /example/home', 'Couldn’t compare these notes. Check that you can open them, then reopen Checkup.'],
    ['Library: the note has newer editor changes', 'An open note has newer edits. Save them, then reopen Checkup.'],
    ['Media frontmatter needs review', 'Check the properties in these notes, then reopen Checkup.'],
])('explains a comparison failure without displaying the exception %s', async (detail, expected) => {
    const f = openMovieCheckup();
    vi.spyOn(f.app.vault, 'readBinary').mockRejectedValueOnce(Error(detail));
    f.openGroup();
    await flush();
    expect(document.querySelector('.library-finish-error')?.textContent).toBe(expected);
    expect(document.body.textContent).not.toContain(detail);
    expect(f.cards()).toEqual([]);
    expect(f.writes).toEqual([]);
});

it('names the linking note that needs manual attention without offering Trash', async () => {
    const f = openMovieCheckup(), [, removed] = f.entries;
    const outside = f.addFile('Journal/Friday.md', '[[B]]');
    Object.assign(f.app.metadataCache, {resolvedLinks: {[outside.path]: {[removed.path]: 1}}});
    f.openGroup();
    await flush();
    f.cards()[0].querySelector<HTMLButtonElement>('.library-checkup-keep')!.click();
    await vi.waitFor(() => expect(document.querySelector('.library-finish-error')?.textContent)
        .toBe('Other notes link to this title. Update those links before removing the duplicate. Journal/Friday.md'));
    expect(document.querySelector('.library-checkup-trash-confirm')).toBeNull();
    expect(f.writes).toEqual([]);
});

it('does not present an adapter message disguised as a Checkup path', async () => {
    const f = openMovieCheckup();
    f.openGroup();
    await flush();
    vi.spyOn(f.app.vault, 'readBinary').mockRejectedValueOnce(Error('Other notes link to this title. Update those links before removing the duplicate. /example/home'));
    f.cards()[0].querySelector<HTMLButtonElement>('.library-checkup-keep')!.click();
    await vi.waitFor(() => expect(document.querySelector('.library-finish-error')?.textContent).toBeTruthy());
    expect(document.body.textContent).not.toContain('/example/home');
    expect(document.querySelector('.library-checkup-trash-confirm')).toBeNull();
    expect(f.writes).toEqual([]);
});
