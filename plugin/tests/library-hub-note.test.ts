import {afterEach, expect, it, vi} from 'vitest';
import {MarkdownView, type Plugin, type TFile, type WorkspaceLeaf} from 'obsidian';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {renderHome} from '../src/home-view';
import {hubMarkdown} from '../src/hub-markdown';
import {openLibrary, registerLibraryNav, MEDIA_LIBRARIES} from '../src/library-nav';
import {mountLibrarySetup} from '../src/library-setup';
import {clearRecentChanges} from '../src/undo-toast';

vi.mock('obsidian', async importOriginal => ({
    ...await importOriginal<typeof import('./obsidian-mock')>(),
    Modal: class {
        modalEl = document.createElement('div');
        titleEl = this.modalEl.createEl('h2');
        contentEl = this.modalEl.createDiv();
        setTitle(value: string) {this.titleEl.textContent = value;}
        open() {document.body.append(this.modalEl); this.onOpen();}
        close() {this.onClose(); this.modalEl.remove();}
        onOpen() {}
        onClose() {}
    },
    Notice: class {
        containerEl = document.body.createDiv();
        messageEl = this.containerEl.createDiv();
        constructor(message: string) {this.messageEl.textContent = message;}
        hide() {this.containerEl.remove();}
    },
}));

installObsidianDom();
Object.defineProperty(HTMLElement.prototype, 'appendText', {configurable: true, value(this: HTMLElement, value: string) {this.append(value);}});
afterEach(() => {clearRecentChanges(); document.body.replaceChildren();});

const HOME = 'Library/Library.md';
const BOOKS = 'Library/Books/Books.md';
const NOTES = [
    ['Library/Movies/Movies.md', 'Movies', 'movie'],
    ['Library/TV/TV.md', 'TV', 'tv'],
    [BOOKS, 'Books', 'book'],
    ['Library/Video Games/Video Games.md', 'Video Games', 'game'],
] as const;
const HUB_DESTINATIONS = {
    movie: [['Queue', 'Queue'], ['Backlog', 'Backlog'], ['Index', 'Index'], ['Watched', 'Completed']],
    tv: [['Watching', 'Watching'], ['Queue', 'Queue'], ['Backlog', 'Backlog'], ['Index', 'Index'], ['Finished', 'Completed']],
    book: [['Reading', 'Reading'], ['Queue', 'Queue'], ['Backlog', 'Backlog'], ['Index', 'Index'], ['Finished', 'Completed']],
    game: [['Playing', 'In Progress'], ['Queue', 'Queue'], ['Backlog', 'Backlog'], ['Index', 'Index'], ['Finished', 'Completed']],
};

function fixture(canCreate: (() => boolean) | null = () => true) {
    const f = createMockApp();
    const readBinary = vi.fn(async (file: {path: string}) => new TextEncoder().encode(f.texts.get(file.path)).buffer);
    const trash = vi.fn(async (file: {path: string}) => {f.files.delete(file.path); f.texts.delete(file.path);});
    const getLeaf = vi.fn(f.raw.workspace.getLeaf);
    const leaves: Array<{view: unknown}> = [];
    Object.assign(f.app.vault, {readBinary});
    Object.assign(f.app.fileManager, {trashFile: trash});
    Object.assign(f.app.workspace, {getLeaf, iterateAllLeaves: (callback: (leaf: WorkspaceLeaf) => unknown) => {
        for (const leaf of leaves) callback(leaf as WorkspaceLeaf);
    }});
    const callbacks = new Map<string, () => void>();
    const cleanup: Array<() => void> = [];
    registerLibraryNav({
        addCommand: ({id, callback}: {id: string; callback: () => void}) => callbacks.set(id, callback),
        registerEvent: vi.fn(),
        register: (fn: () => void) => cleanup.push(fn),
    } as unknown as Plugin, f.app, {isReady: false, rows: () => []}, canCreate ?? undefined);

    function drawHome() {
        const file = f.app.vault.getFileByPath(HOME)!;
        const root = document.body.createDiv();
        renderHome(root, file, {app: f.app, rows: () => ({movie: [], tv: [], book: [], game: []}),
            cover: () => '', runCommand: async () => {}, heldUntil: () => ''});
        return root;
    }

    return {...f, callbacks, cleanup, drawHome, readBinary, trash, getLeaf, leaves};
}

function button(label: string) {
    return vi.waitFor(() => {
        const element = [...document.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent === label);
        expect(element).toBeDefined();
        return element!;
    });
}

async function choose(label: string) {
    const element = await button(label);
    element.click();
    await vi.waitFor(() => expect(element.isConnected).toBe(false));
}

it('asks before writing, and offers the Home note again after Cancel', async () => {
    const f = fixture();
    const open = f.callbacks.get('open-library')!;
    open();
    await button('Create note');
    expect(document.querySelector('h2')?.textContent).toBe('Create Library note?');
    expect(document.querySelector('.library-confirm-sheet p')?.textContent).toContain(HOME);
    expect(f.writes).toEqual([]);
    await choose('Cancel');
    expect(f.writes).toEqual([]);
    expect(f.opened).toEqual([]);

    open();
    await choose('Create note');
    await vi.waitFor(() => expect(f.opened.map(entry => entry.file.path)).toEqual([HOME]));
    expect(f.writes.map(({operation, path}) => [operation, path])).toEqual([['folder', 'Library'], ['create', HOME]]);
    expect(f.texts.get(HOME)).toBe('# Library\n\n```library\nview library-home\n```\n');
    open();
    await vi.waitFor(() => expect(f.opened).toHaveLength(2));
    expect(f.writes).toHaveLength(2);
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
});

function setupPage(f: ReturnType<typeof fixture>, alive = () => true) {
    const proto = HTMLDialogElement.prototype;
    const methods = Object.getOwnPropertyDescriptors(proto);
    Object.defineProperties(proto, {
        showModal: {configurable: true, value(this: HTMLDialogElement) {this.open = true;}},
        close: {configurable: true, value(this: HTMLDialogElement) {this.open = false;}},
    });
    const release = vi.fn(), readMediaFolders = vi.fn(), saveMediaFolders = vi.fn();
    const dispose = mountLibrarySetup(document.body, {app: f.app, readMediaFolders, saveMediaFolders}, alive, release);
    const direct = [...document.querySelectorAll<HTMLButtonElement>('.library-setup .fd-row')].find(row => row.textContent?.startsWith('Home and collection pages'))!;
    direct.click();
    const offered = () => [...document.querySelectorAll<HTMLElement>('.library-page-row')];
    const close = () => {
        dispose();
        for (const key of ['showModal', 'close'] as const) {
            if (methods[key]) Object.defineProperty(proto, key, methods[key]!);
            else Reflect.deleteProperty(proto, key);
        }
    };
    return {offered, close, readMediaFolders, saveMediaFolders, release};
}

it.each([HOME, ...NOTES.map(note => note[0])])('offers %s from setup, asks first and creates only that page', async path => {
    const f = fixture(), entry = setupPage(f);
    try {
        await vi.waitFor(() => expect(entry.offered()).toHaveLength(5));
        expect(entry.offered().map(row => row.querySelector('strong + span')?.textContent)).toEqual([HOME, ...NOTES.map(note => note[0])]);
        const label = entry.offered().find(row => row.textContent?.includes(path))!;
        expect((await button('Create pages')).disabled).toBe(true);
        label.click();
        expect(f.writes).toEqual([]);
        const confirm = await button('Create 1 page');
        confirm.click();
        confirm.click();
        await vi.waitFor(() => expect(entry.offered().some(row => row.textContent?.includes('Created'))).toBe(true));
        expect(f.opened).toEqual([]);
        expect(entry.release).not.toHaveBeenCalled();
        expect(document.querySelector('.library-confirm-sheet')).toBeNull();
        expect(document.querySelector('.library-setup')?.textContent).toContain('Recent changes');
        await choose('Done');
        expect(entry.release).toHaveBeenCalledOnce();
        expect([...f.texts.keys()]).toEqual([path]);
        expect(entry.readMediaFolders).not.toHaveBeenCalled();
        expect(entry.saveMediaFolders).not.toHaveBeenCalled();
        await choose('Undo');
        await vi.waitFor(() => expect(f.texts.has(path)).toBe(false));
    } finally {entry.close();}
});

it('opens an authored page from setup without rewriting it or creating any other page', async () => {
    const f = fixture(), content = '# My own library\r\n\r\nKeep my notes exactly.\r\n' + hubMarkdown('Library', undefined, []);
    const file = f.addFile(HOME, content);
    const entry = setupPage(f);
    try {
        await vi.waitFor(() => expect(entry.offered()).toHaveLength(5));
        expect(entry.offered()[0].querySelector('input')).toBeNull();
        entry.offered()[0].querySelector('button')!.click();
        await vi.waitFor(() => expect(f.opened[0]?.file).toBe(file));
        expect(f.texts.get(HOME)).toBe(content);
        expect(document.querySelector('.library-confirm-sheet')).toBeNull();
        expect(f.writes).toEqual([]);
    } finally {entry.close();}
});

it('offers each missing hub from its rendered tile and opens the exact Markdown note', async () => {
    const f = fixture();
    f.callbacks.get('open-library')!();
    await choose('Create note');
    await vi.waitFor(() => expect(f.opened).toHaveLength(1));
    const home = f.drawHome();
    for (const [path, title, medium] of NOTES) {
        const tile = home.querySelector<HTMLAnchorElement>(`a.lhm-tile[data-href="${path}"]`)!;
        expect(tile).toBeTruthy();
        tile.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, ctrlKey: true}));
        await button('Create note');
        expect(f.files.has(path)).toBe(false);
        expect(document.querySelector('.library-confirm-sheet p')?.textContent).toContain(path);
        await choose('Create note');
        await vi.waitFor(() => expect(f.opened.at(-1)?.file.path).toBe(path));
        expect(f.getLeaf).toHaveBeenLastCalledWith(true);
        const content = f.texts.get(path)!;
        const destinations = HUB_DESTINATIONS[medium];
        expect(content.match(/^## .+$/gmu)).toEqual([...destinations.map(([heading]) => `## ${heading}`), '## Lenses']);
        const blocks = [...content.matchAll(/^```library\nview (\S+) (.*)\n```$/gmu)]
            .map(([, view, args]) => [view, JSON.parse(args)]);
        expect(blocks).toEqual([
            ['media-hub', {medium, shelf: medium === 'movie' ? 'off' : 'active'}],
            ...destinations.map(([, hubStatus]) => ['media-lens', {medium, hubStatus}]),
            ['media-library-lens', {medium}],
        ]);
        expect(content).toMatch(new RegExp(`^# ${title}\\n`, 'u'));
    }
    expect(f.writes.filter(write => write.operation === 'create').map(write => write.path)).toEqual([HOME, ...NOTES.map(([path]) => path)]);
});

it('offers Undo after the originating Home closes, trashing the original note only', async () => {
    const f = fixture();
    f.files.set('Library', new TFolder('Library'));
    f.addFile(HOME, 'Personal Home');
    const root = f.drawHome();
    root.querySelector<HTMLAnchorElement>(`a.lhm-tile[data-href="${BOOKS}"]`)!.click();
    await choose('Create note');
    await vi.waitFor(() => expect(f.opened.at(-1)?.file.path).toBe(BOOKS));
    root.remove();
    (await button('Undo')).click();
    await vi.waitFor(() => expect(f.trash).toHaveBeenCalledExactlyOnceWith(f.opened[0].file));
    expect(f.texts.get(HOME)).toBe('Personal Home');
    expect(f.files.has('Library/Books')).toBe(true);
});

it('names the page and Trash after an uncertain deletion without exposing the adapter error', async () => {
    const f = fixture();
    f.callbacks.get('open-library')!();
    await choose('Create note');
    f.trash.mockRejectedValueOnce(new Error('EIO /example/denied.md'));
    (await button('Undo')).click();
    await vi.waitFor(() => expect(document.querySelector('.library-toast-label')?.textContent)
        .toBe(`Couldn’t confirm Undo. Check ${HOME} and Trash before continuing.`));
    expect(f.trash).toHaveBeenCalledOnce();
    expect(document.querySelector('.library-toast-action')).toBeNull();
});

it.each(['changed bytes', 'replaced file', 'replaced folder'])('preserves the note when Undo sees %s', async change => {
    const f = fixture();
    f.callbacks.get('open-library')!();
    await choose('Create note');
    const undo = await button('Undo');
    if (change === 'changed bytes') f.texts.set(HOME, '\uFEFF' + f.texts.get(HOME)!);
    else if (change === 'replaced file') f.addFile(HOME, f.texts.get(HOME)!);
    else f.files.set('Library', new TFolder('Library'));
    undo.click();
    await vi.waitFor(() => expect(document.querySelector('.library-toast-label')?.textContent).toContain('changed'));
    expect(f.trash).not.toHaveBeenCalled();
    expect(f.files.has(HOME)).toBe(true);
});

it.each(['Library', HOME])('leaves an occupied path intact at %s', async path => {
    const f = fixture();
    const item = path === HOME ? new TFolder(path) : f.addFile(path, 'Personal data');
    if (path === HOME) f.files.set(path, item);
    f.callbacks.get('open-library')!();
    await vi.waitFor(() => expect(document.body.textContent).toContain(`${path} is occupied`));
    expect(f.files.get(path)).toBe(item);
    expect(f.writes).toEqual([]);
    expect(f.opened).toEqual([]);
});

it('refuses an unrelated note that arrives while the prompt is open, preserving its bytes', async () => {
    const f = fixture();
    f.callbacks.get('open-library')!();
    await button('Create note');
    f.addFile(HOME, 'Handwritten\n');
    await choose('Create note');
    await vi.waitFor(() => expect(document.body.textContent).toContain('Check the existing note'));
    expect(f.opened).toEqual([]);
    expect(f.texts.get(HOME)).toBe('Handwritten\n');
    expect(f.writes).toEqual([]);
    expect(document.querySelector('.library-toast-action')).toBeNull();
});

it('never writes from a confirmation that outlived the registered command', async () => {
    const f = fixture();
    f.callbacks.get('open-library')!();
    await button('Create note');
    f.cleanup.forEach(dispose => dispose());
    await choose('Create note');
    expect(f.writes).toEqual([]);
    expect(f.opened).toEqual([]);
});

it('reports the path and leaves bytes alone when create publishes and rejects', async () => {
    const f = fixture(), create = f.raw.vault.create;
    vi.spyOn(f.raw.vault, 'create').mockImplementationOnce(async (path, content) => {
        await create(path, content);
        throw Error('lost write acknowledgement');
    });
    f.callbacks.get('open-library')!();
    await choose('Create note');
    await vi.waitFor(() => expect(document.body.textContent).toContain(`Couldn’t confirm creation of ${HOME}`));
    expect(f.files.has(HOME)).toBe(true);
    expect(f.opened).toEqual([]);
    expect(document.querySelector('.library-toast-action')).toBeNull();
});

it('opens a hub added after Home was rendered without offering to create it', async () => {
    const f = fixture();
    f.addFile(HOME, 'Personal Home');
    const root = f.drawHome();
    const hub = f.addFile(BOOKS, hubMarkdown('Books', 'book', []));
    root.querySelector<HTMLAnchorElement>(`a.lhm-tile[data-href="${BOOKS}"]`)!.click();
    await vi.waitFor(() => expect(f.opened[0]?.file).toBe(hub));
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
    expect(f.writes).toEqual([]);
});

function markdownView(file: TFile, value: () => string, mode: 'source' | 'preview' = 'source') {
    return Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, {
        file, getMode: () => mode, getViewData: value, editor: {getValue: value},
    });
}

it.each(['already changed', 'changed during final read'])('preserves unsaved text in a second hidden editing leaf: %s', async timing => {
    const f = fixture();
    f.callbacks.get('open-library')!();
    await choose('Create note');
    const undo = await button('Undo');
    const file = f.app.vault.getFileByPath(HOME)!;
    const original = f.texts.get(HOME)!;
    let buffer = timing === 'already changed' ? original + 'Unsaved text' : original;
    f.leaves.push({view: markdownView(file, () => original)}, {view: markdownView(file, () => buffer)});
    if (timing === 'changed during final read') {
        let finishRead!: (bytes: ArrayBuffer) => void;
        f.readBinary.mockImplementationOnce(() => new Promise(resolve => {finishRead = resolve;}));
        undo.click();
        await vi.waitFor(() => expect(finishRead).toBeTypeOf('function'));
        buffer += 'Unsaved text';
        finishRead(new TextEncoder().encode(original).buffer);
    } else undo.click();
    await vi.waitFor(() => expect(document.querySelector('.library-toast-label')?.textContent).toContain('changed'));
    expect(f.trash).not.toHaveBeenCalled();
    expect(f.files.get(HOME)).toBe(file);
    expect(f.texts.get(HOME)).toBe(original);
    expect(buffer).toBe(original + 'Unsaved text');
});

it.each(['missing editor', 'unreadable editor', 'unreadable mode'])('refuses Undo with an unverifiable editing leaf: %s', async failure => {
    const f = fixture();
    f.callbacks.get('open-library')!();
    await choose('Create note');
    const undo = await button('Undo');
    const file = f.app.vault.getFileByPath(HOME)!;
    const original = f.texts.get(HOME)!;
    const view = markdownView(file, () => original);
    if (failure === 'missing editor') Object.assign(view, {editor: undefined});
    else if (failure === 'unreadable mode') view.getMode = () => {throw Error('mode unavailable');};
    else view.editor.getValue = () => {throw Error('buffer unavailable');};
    f.leaves.push({view});
    undo.click();
    await vi.waitFor(() => expect(document.querySelector('.library-toast-label')?.textContent).toContain('verified'));
    expect(f.trash).not.toHaveBeenCalled();
    expect(f.files.get(HOME)).toBe(file);
    expect(f.texts.get(HOME)).toBe(original);
});

it.each(['unchanged editors', 'Reading only', 'unrelated editor'])('retains created-note Undo with %s', async kind => {
    const f = fixture();
    f.callbacks.get('open-library')!();
    await choose('Create note');
    const undo = await button('Undo');
    const file = f.app.vault.getFileByPath(HOME)!;
    const original = f.texts.get(HOME)!;
    if (kind === 'unchanged editors') f.leaves.push({view: markdownView(file, () => original)}, {view: markdownView(file, () => original)});
    else if (kind === 'Reading only') f.leaves.push({view: markdownView(file, () => {throw Error('Reading view has no editing buffer');}, 'preview')});
    else {
        f.addFile('Other.md', 'Other');
        f.leaves.push({view: markdownView(f.app.vault.getFileByPath('Other.md')!, () => 'Unsaved unrelated text')});
    }
    undo.click();
    await vi.waitFor(() => expect(f.trash).toHaveBeenCalledExactlyOnceWith(file));
    expect(f.files.has(HOME)).toBe(false);
});


it.each(['stat', 'file', 'folder', 'path'])('rechecks the captured %s after walking editors, immediately before trash', async change => {
    const f = fixture();
    f.callbacks.get('open-library')!();
    await choose('Create note');
    const undo = await button('Undo');
    const file = f.app.vault.getFileByPath(HOME)!;
    const original = f.texts.get(HOME)!;
    const view = markdownView(file, () => original);
    view.editor.getValue = () => {
        if (change === 'stat') file.stat.mtime++;
        else if (change === 'file') f.addFile(HOME, original);
        else if (change === 'folder') f.files.set('Library', new TFolder('Library'));
        else file.path = 'Moved.md';
        return original;
    };
    f.leaves.push({view});
    undo.click();
    await vi.waitFor(() => expect(document.querySelector('.library-toast-label')?.textContent).toContain('changed'));
    expect(f.trash).not.toHaveBeenCalled();
    expect(f.texts.get(HOME)).toBe(original);
});

it('rechecks the binary stat witness after the verifyNote await handoff', async () => {
    const f = fixture();
    f.callbacks.get('open-library')!();
    await choose('Create note');
    const undo = await button('Undo');
    const file = f.app.vault.getFileByPath(HOME)!;
    const original = f.texts.get(HOME)!;
    f.readBinary.mockImplementationOnce(async () => {
        queueMicrotask(() => queueMicrotask(() => {file.stat.mtime++;}));
        return new TextEncoder().encode(original).buffer;
    });
    undo.click();
    await vi.waitFor(() => expect(document.querySelector('.library-toast-label')?.textContent).toContain('changed'));
    expect(f.trash).not.toHaveBeenCalled();
    expect(f.texts.get(HOME)).toBe(original);
});

// These are the five registered command callbacks. Keep the index unready in
// every case. Verification authority is independent of availability of counts.
const hubCommands = [
    {id:'open-library', path:HOME},
    {id:'open-movies', path:NOTES[0][0]},
    {id:'open-tv', path:NOTES[1][0]},
    {id:'open-books', path:BOOKS},
    {id:'open-games', path:NOTES[3][0]},
];
const notReady = 'Library isn’t ready to create a page. Check that its files have synced and try again.';

// A no-op navigation waits for the prior callback's asynchronous work, including
// its lazy import and any post-confirmation checks, without opening a leaf.
const settled = (f: ReturnType<typeof fixture>) => openLibrary(f.app, HOME, undefined, () => false);

it.each(hubCommands)('gates missing $id until verified and creates only on a fresh confirmation', async ({id, path}) => {
    let verified = false;
    const f = fixture(() => verified);
    const invoke = f.callbacks.get(id)!;
    invoke();
    await vi.waitFor(() => expect(document.body.textContent).toContain(notReady));
    await settled(f);
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
    expect(f.writes).toEqual([]);
    expect(f.opened).toEqual([]);
    verified = true;
    await settled(f);
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
    expect(f.writes).toEqual([]);
    invoke();
    await button('Create note');
    expect(document.querySelector('.library-confirm-sheet p')?.textContent).toContain(path);
    expect(f.writes).toEqual([]);
    await choose('Create note');
    await settled(f);
    expect(f.opened.map(entry => entry.file.path)).toEqual([path]);
    const folders = path === HOME ? ['Library'] : ['Library', path.slice(0, path.lastIndexOf('/'))];
    expect(f.writes.map(write => [write.operation, write.path])).toEqual([
        ...folders.map(folder => ['folder', folder]), ['create', path],
    ]);
    expect([...f.texts.keys()]).toEqual([path]);
    expect(f.readBinary).toHaveBeenCalledOnce();
});

it.each(hubCommands)('keeps authored $id readable after verification refusal but cannot recreate it', async ({id, path}) => {
    const f = fixture(() => false);
    const source = '\uFEFF# Authored hub\r\n\r\nKeep this text.  \r\n'
        + hubMarkdown('Library', MEDIA_LIBRARIES.find(item => item.path === path)!.medium, []);
    const original = f.addFile(path, source);
    const invoke = f.callbacks.get(id)!;
    invoke();
    await settled(f);
    expect(f.opened.map(entry => entry.file)).toEqual([original]);
    expect(f.texts.get(path)).toBe(source);
    expect(document.body.textContent).not.toContain(notReady);
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
    // Simulate removal by another actor. The same command must re-evaluate.
    f.files.delete(path);
    f.texts.delete(path);
    invoke();
    await vi.waitFor(() => expect(document.body.textContent).toContain(notReady));
    await settled(f);
    expect(f.files.has(path)).toBe(false);
    expect(f.texts.has(path)).toBe(false);
    expect(f.writes).toEqual([]);
    expect(f.trash).not.toHaveBeenCalled();
    expect(f.opened).toHaveLength(1);
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
});

it('fails closed without a creation predicate', async () => {
    const f = fixture(null);
    f.callbacks.get('open-library')!();
    await vi.waitFor(() => expect(document.body.textContent).toContain(notReady));
    await settled(f);
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
    expect(f.writes).toEqual([]);
    expect(f.opened).toEqual([]);
});

it.each(['verification revoked', 'unload'])('stops an open command prompt after %s', async reason => {
    let ready = true;
    const f = fixture(() => ready);
    f.callbacks.get('open-books')!();
    await button('Create note');
    if (reason === 'unload') f.cleanup.forEach(dispose => dispose());
    else ready = false;
    await choose('Create note');
    await settled(f);
    expect(f.writes).toEqual([]);
    expect(f.opened).toEqual([]);
    expect(f.files.has('Library')).toBe(false);
    expect(document.querySelector('.library-toast-action')).toBeNull();
});

it.each(['verification revoked', 'unload'])('rechecks command authority after %s during the final parent lookup', async reason => {
    let ready = true;
    const f = fixture(() => ready);
    f.callbacks.get('open-books')!();
    await button('Create note');
    const adapter = f.app.vault.adapter;
    const exists = adapter.exists.bind(adapter);
    let release!: () => void;
    const hold = new Promise<void>(resolve => {release = resolve;});
    const reached = vi.fn();
    const lookup = vi.spyOn(adapter, 'exists').mockImplementation(async path => {
        const found = await exists(path);
        if (path === 'Library') {
            reached();
            await hold;
        }
        return found;
    });
    try {
        await choose('Create note');
        await vi.waitFor(() => expect(reached).toHaveBeenCalledOnce());
        expect(f.writes).toEqual([]);
        if (reason === 'unload') f.cleanup.forEach(dispose => dispose());
        else ready = false;
    } finally {
        release();
        await settled(f);
        lookup.mockRestore();
    }
    expect(f.writes).toEqual([]);
    expect(f.opened).toEqual([]);
    expect(f.files.has('Library')).toBe(false);
    expect(f.files.has(BOOKS)).toBe(false);
    expect(document.querySelector('.library-toast-action')).toBeNull();
});

it('refuses creation alongside a case-equivalent existing title', async () => {
    const f = fixture(), path = 'Library/Books/BOOKS.md';
    f.addFile(path, '---\nType: book\n---\n');
    f.callbacks.get('open-books')!();
    await vi.waitFor(() => expect(document.body.textContent).toContain('occupied'));
    expect(f.opened).toEqual([]);
    expect(f.writes).toEqual([]);
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
});

it('does not open a title that syncs in during the creation prompt', async () => {
    const f = fixture();
    f.callbacks.get('open-books')!();
    await button('Create note');
    f.addFile(BOOKS, '---\nType: book\n---\n');
    await choose('Create note');
    await vi.waitFor(() => expect(document.body.textContent).toContain('Check the existing note'));
    expect(f.opened).toEqual([]);
    expect(f.writes).toEqual([]);
});

it('rejects a conflicting title from an existing Home tile, as from the palette', async () => {
    const f = fixture();
    f.addFile(HOME, '# Library');
    f.addFile(BOOKS, '---\nType: book\n---\n');
    f.drawHome().querySelector<HTMLAnchorElement>(`a.lhm-tile[data-href="${BOOKS}"]`)!.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Check the existing note'));
    expect(f.opened).toEqual([]);
    expect(f.writes).toEqual([]);
});
