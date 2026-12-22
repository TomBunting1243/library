import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {App, Plugin} from 'obsidian';
import {installObsidianDom, Notice, TFile} from './obsidian-mock';
import {LIBRARIES, MEDIA_LIBRARIES, libraryMenuModel, openLibrary, registerLibraryNav} from '../src/library-nav';
import {MEDIA} from '../src/dashboard-media';
import {applyNoteClasses} from '../src/early-cssclasses';
installObsidianDom();

const menus = vi.hoisted(() => [] as Array<{entries: Array<{title: string; icon: string; checked: boolean; click: () => void}>; position?: unknown; hide?: () => void}>);
vi.mock('obsidian', async importOriginal => ({...await importOriginal<typeof import('obsidian')>(), getIcon: vi.fn(() => null), Menu: class {
    record = {entries: [] as (typeof menus)[number]['entries'], position: undefined as unknown, hide: undefined as undefined | (() => void)};
    constructor() {menus.push(this.record);}
    addSeparator() {return this;}
    addItem(fn: (item: unknown) => void) {
        const entry = {title: '', icon: '', checked: false, click: () => {}};
        const item = {setTitle: (title: DocumentFragment) => {entry.title = title.textContent ?? ''; return item;}, setIcon: (icon: string) => {entry.icon = icon; return item;}, setChecked: (checked: boolean) => {entry.checked = checked; return item;}, onClick: (click: () => void) => {entry.click = click; return item;}};
        fn(item); this.record.entries.push(entry); return this;
    }
    onHide(fn: () => void) {this.record.hide = fn;}
    showAtPosition(position: unknown) {this.record.position = position;}
}}));
const counts = {isReady: true, rows: vi.fn(() => [{}, {}])} as unknown as Parameters<typeof libraryMenuModel>[1];
const file = new TFile('Library/TV/TV.md');
function setup(leaves: unknown[] = [], exists = true) {
    const current = {openFile: vi.fn(async () => {})};
    const app = {vault: {read: async (target: TFile) => hubText(target.path), getFileByPath: vi.fn(() => exists ? file : null)}, workspace: {
        getLeavesOfType: vi.fn(() => leaves), getActiveViewOfType: vi.fn(() => null), setActiveLeaf: vi.fn(), revealLeaf: vi.fn(async () => {}), getLeaf: vi.fn(() => current),
    }};
    return {app, current, typed: app as unknown as App};
}

function hubText(path: string) {
    const medium = MEDIA_LIBRARIES.find(item => item.path === path)?.medium;
    return '```library\nview ' + (medium ? 'media-hub ' + JSON.stringify({medium}) : 'library-home {}') + '\n```';
}

describe('Library jump', () => {
    beforeEach(() => {vi.clearAllMocks(); Notice.shown.length = 0;});
    it('does not reveal an occupied path or a hub replaced in an unsaved buffer', async () => {
        const view = {file, getViewData: () => '# Personal project'};
        const {typed, app} = setup([{view}]);
        await openLibrary(typed, file.path);
        expect(app.workspace.revealLeaf).not.toHaveBeenCalled();
        expect(app.workspace.setActiveLeaf).not.toHaveBeenCalled();
        const closed = setup();
        closed.app.vault.read = async () => '# TV';
        await openLibrary(closed.typed, file.path);
        expect(closed.app.workspace.getLeaf).not.toHaveBeenCalled();
    });
    it('reuses and reveals an existing markdown leaf without opening another', async () => {
        const leaf = {view: {file}}, {app, typed} = setup([leaf]);
        await openLibrary(typed, file.path);
        expect(app.workspace.setActiveLeaf).toHaveBeenCalledWith(leaf, {focus: true});
        expect(app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
        expect(app.workspace.getLeaf).not.toHaveBeenCalled();
    });
    it('opens in the current leaf when the destination is not open', async () => {
        const {app, current, typed} = setup([{view: {file: new TFile('Other.md')}}]);
        await openLibrary(typed, file.path);
        expect(app.workspace.getLeaf).toHaveBeenCalledWith(false);
        expect(current.openFile).toHaveBeenCalledWith(file);
    });
    it('waits for a previous native open to finish before opening the next destination', async () => {
        const {app, current, typed} = setup();
        const books = new TFile('Library/Books/Books.md');
        app.vault.getFileByPath.mockImplementation((path?: string) => path === books.path ? books : file);
        let finish!: () => void;
        current.openFile.mockImplementationOnce(() => new Promise<void>(resolve => {finish = resolve;}));
        const first = openLibrary(typed, file.path);
        await vi.waitFor(() => expect(current.openFile).toHaveBeenCalledTimes(1));
        const second = openLibrary(typed, 'Library/Books/Books.md');
        await Promise.resolve();
        expect(current.openFile).toHaveBeenCalledTimes(1);
        finish();
        await Promise.all([first, second]);
        expect(current.openFile).toHaveBeenCalledTimes(2);
        expect(app.vault.getFileByPath).toHaveBeenLastCalledWith('Library/Books/Books.md');
    });
    it('leaves the current page alone and gives the exact missing-note notice', async () => {
        const {app, typed} = setup([], false);
        await openLibrary(typed, file.path);
        expect(Notice.shown.at(-1)?.message).toBe('Couldn’t open TV · its note is missing');
        expect(app.workspace.getLeaf).not.toHaveBeenCalled();
        expect(app.workspace.setActiveLeaf).not.toHaveBeenCalled();
    });
    it('models Home and four media destinations in order, four counts and only the current check', () => {
        const model = libraryMenuModel(file.path, counts);
        expect(model.map(item => item.label)).toEqual(['Library', 'Movies', 'TV', 'Books', 'Games']);
        expect(model.map(item => item.count)).toEqual([undefined, 2, 2, 2, 2]);
        expect(model.filter(item => item.checked).map(item => item.label)).toEqual(['TV']);
        expect(counts.rows).toHaveBeenCalledTimes(4);
        for (const item of model.filter(item => item.medium)) expect(item).toMatchObject({path: MEDIA[item.medium!].hubNote, icon: MEDIA[item.medium!].icon, label: MEDIA[item.medium!].label});
    });
    it('never asks for rows or displays zero while the index is loading', () => {
        expect(libraryMenuModel(file.path, {...counts, isReady: false}).every(item => item.count === undefined)).toBe(true);
        expect(counts.rows).not.toHaveBeenCalled();
    });
    it('keeps a ready, empty media count as zero', () => {
        expect(libraryMenuModel(file.path, {...counts, rows: () => []}).filter(item => item.count === 0)).toHaveLength(4);
    });
    it('registers plain callbacks and synchronizes actions once per view, removing on navigation and unload', async () => {
        const el = document.createElement('button');
        Object.assign(el, {addClass: (name: string) => el.classList.add(name)});
        const view = {file, getViewData: () => hubText(file.path), containerEl: document.body, addAction: vi.fn(() => {document.body.append(el); return el;})};
        const {app, typed} = setup([{view}]);
        const events = new Map<string, () => void>(), cleanup: Array<() => void> = [];
        Object.assign(app.workspace, {on: (name: string, fn: () => void) => {events.set(name, fn); return {};}});
        const plugin = {addCommand: vi.fn(), registerEvent: vi.fn(), register: (fn: () => void) => cleanup.push(fn)};
        registerLibraryNav(plugin as unknown as Plugin, typed, counts);
        expect(plugin.addCommand.mock.calls.map(([command]) => command.id)).toEqual(['open-library', 'open-movies', 'open-tv', 'open-books', 'open-games']);
        for (const [command] of plugin.addCommand.mock.calls) {
            expect(command.checkCallback).toBeUndefined();
            app.vault.getFileByPath.mockReturnValue(new TFile(MEDIA_LIBRARIES.find(item => item.id === command.id)!.path));
            command.callback();
            await vi.waitFor(() => expect(app.vault.getFileByPath).toHaveBeenLastCalledWith(MEDIA_LIBRARIES.find(item => item.id === command.id)!.path));
        }
        events.get('layout-change')!();
        expect(view.addAction).toHaveBeenCalledTimes(1);
        expect(el.classList.contains('library-nav-action')).toBe(true);
        view.file = new TFile('Library/Movies/Heat (1995).md');
        events.get('file-open')!();
        expect(el.isConnected).toBe(false);
        view.file = file;
        events.get('file-open')!();
        expect(view.addAction).toHaveBeenCalledTimes(2);
        cleanup.forEach(fn => fn());
        expect(el.isConnected).toBe(false);
    });
});


describe('Hub title jump', () => {
    const cleanup: Array<() => void> = [];
    beforeEach(() => {document.body.replaceChildren(); document.body.className = 'show-inline-title'; menus.length = 0;});
    afterEach(() => {cleanup.splice(0).forEach(fn => fn()); document.body.replaceChildren();});
    function view(path = file.path, doc = document) {
        const root = doc.createElement('div'); doc.body.append(root);
        root.innerHTML = '<div class="markdown-preview-view"><div class="markdown-preview-sizer"><div class="mod-header"><div class="inline-title" contenteditable="true">TV</div></div></div></div><div class="markdown-source-view"><div class="cm-sizer"><div class="inline-title" contenteditable="true">TV</div></div></div><h1 class="fp-hub-title">TV</h1>';
        return {file: new TFile(path), getViewData: () => hubText(path), containerEl: root, addAction: vi.fn(() => {const el = doc.createElement('button'); root.append(el); return el;})};
    }
    function register(views: ReturnType<typeof view>[]) {
        const {app, typed, current} = setup(views.map(view => ({view})));
        const events = new Map<string, () => void>();
        Object.assign(app.workspace, {on: (name: string, fn: () => void) => {events.set(name, fn); return {};}});
        registerLibraryNav({addCommand: vi.fn(), registerEvent: vi.fn(), register: (fn: () => void) => cleanup.push(fn)} as unknown as Plugin, typed, counts);
        return {events, app, current};
    }
    function keyboardMenu(hideFirst = false) {
        if (hideFirst) window.addEventListener('keydown', () => menus.at(-1)!.hide?.(), {capture: true, once: true});
        const hub = view('Library/Video Games/Video Games.md'), {app, events} = register([hub]);
        const workspace = Object.assign(app.workspace, {activeLeaf: {view: hub}});
        Object.assign(workspace, {getActiveViewOfType: () => workspace.activeLeaf.view});
        const mode = vi.fn(() => 'source');
        Object.assign(hub, {leaf: workspace.activeLeaf, getMode: mode, getState: () => ({source: false})});
        const trigger = hub.containerEl.querySelector<HTMLButtonElement>('.cm-sizer button')!;
        const editor = hub.containerEl.querySelector('.cm-sizer')!.createDiv({cls: 'cm-contentContainer'}).createDiv({cls: 'cm-content'});
        editor.tabIndex = -1;
        const frames = new Map<number, FrameRequestCallback>();
        let next = 0;
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => {frames.set(++next, fn); return next;});
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => {frames.delete(id);});
        const tick = () => {for (const [id, fn] of frames) {frames.delete(id); fn(0);}};
        const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
        const visible = vi.fn(() => true);
        Object.assign(trigger, {checkVisibility: visible});
        trigger.focus();
        trigger.click();
        const key = (key: string) => trigger.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
        const dismiss = () => {menus.at(-1)!.hide?.(); editor.focus();};
        return {hub, trigger, editor, key, dismiss, tick, frames, workspace, mode, focused, visible, events};
    }
    it('lets Escape dismiss the switcher, then restores the original trigger without scrolling and reopens it', () => {
        const {trigger, editor, key, dismiss, tick} = keyboardMenu();
        const focus = vi.spyOn(trigger, 'focus');
        expect(key('Escape')).toBe(true);
        dismiss(); expect(document.activeElement).toBe(editor);
        tick(); expect(document.activeElement).toBe(trigger);
        expect(focus).toHaveBeenCalledExactlyOnceWith({preventScroll: true});
        trigger.click(); expect(menus).toHaveLength(2);
        menus.at(-1)!.entries[0].click(); dismiss(); tick();
        expect(document.activeElement).toBe(editor);
    });
    it('handles the host hiding the menu in an earlier window capture listener on the same Escape', () => {
        const {trigger, editor, key, tick} = keyboardMenu(true);
        expect(key('Escape')).toBe(true);
        editor.focus(); tick();
        expect(document.activeElement === trigger).toBe(true);
    });
    it('ignores Escape pressed after a programmatic dismissal before the next frame', () => {
        const {trigger, editor, dismiss, tick} = keyboardMenu();
        dismiss();
        const later = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true});
        Object.defineProperty(later, 'timeStamp', {value: later.timeStamp + 5});
        editor.dispatchEvent(later); tick();
        expect(document.activeElement).toBe(editor);
        expect(document.activeElement).not.toBe(trigger);
    });
    it('restores from the body when Escape leaves no focused control', () => {
        const {trigger, editor, key, dismiss, tick} = keyboardMenu();
        key('Escape'); dismiss(); editor.blur(); tick();
        expect(document.activeElement).toBe(trigger);
    });
    it.each(['pointer', 'selection', 'other key', 'focus target', 'pane', 'file', 'mode', 'window', 'hidden', 'unmount', 'menu', 'modal', 'later input', 'unload', 'already focused'])('does not reclaim focus after %s', reason => {
        const {trigger, editor, key, dismiss, tick, frames, workspace, mode, focused, visible, hub} = keyboardMenu();
        if (reason === 'pointer') trigger.dispatchEvent(new Event('pointerdown', {bubbles: true}));
        else key(reason === 'other key' ? 'Tab' : 'Escape');
        dismiss();
        if (reason === 'selection') menus.at(-1)!.entries[0].click();
        if (reason === 'pane') workspace.activeLeaf = {view: view()};
        if (reason === 'file') hub.file = new TFile(hub.file.path);
        if (reason === 'mode') mode.mockReturnValue('preview');
        if (reason === 'window') focused.mockReturnValue(false);
        if (reason === 'hidden') visible.mockReturnValue(false);
        if (reason === 'unmount') trigger.remove();
        if (reason === 'menu' || reason === 'modal') document.body.createDiv({cls: reason === 'menu' ? 'menu' : 'modal-container'});
        if (reason === 'later input') editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', bubbles: true}));
        if (reason === 'focus target') document.body.createEl('button').focus();
        if (reason === 'already focused') trigger.focus();
        if (reason === 'unload') {cleanup.splice(0).forEach(fn => fn()); expect(frames.size).toBe(0);}
        const focus = vi.spyOn(trigger, 'focus'), before = document.activeElement;
        tick(); expect(focus).not.toHaveBeenCalled(); expect(document.activeElement).toBe(before);
    });
    it('mounts once beside each Reading and Live Preview title on every hub and removes on unload', () => {
        const views = LIBRARIES.map(item => view(item.path)), {events} = register(views);
        events.get('layout-change')!(); events.get('active-leaf-change')!();
        for (const v of views) {
            expect(v.containerEl.querySelectorAll('.library-title-jump')).toHaveLength(2);
            for (const title of v.containerEl.querySelectorAll('.inline-title')) {
                const button = title.nextElementSibling!;
                expect(title.classList.contains('library-title-has-jump')).toBe(true);
                expect(button.matches('button.library-title-jump')).toBe(true);
                expect(button.getAttribute('aria-haspopup')).toBe('menu');
                expect(button.getAttribute('title')).toBeNull();
                expect(button.querySelector('.library-visually-hidden')?.textContent).toBe('Libraries');
            }
        }
        cleanup.splice(0).forEach(fn => fn());
        expect(document.querySelector('.library-title-jump, .library-title-has-jump')).toBeNull();
    });
    it('requires the current matching declaration, including after an unsaved edit', () => {
        const hub = view(), companion = view('Library/Articles/Articles.md');
        const {events} = register([hub, companion]);
        expect(companion.addAction).not.toHaveBeenCalled();
        for (const source of ['# My project', hubText('Library/Books/Books.md')]) {
            hub.getViewData = () => source;
            (events.get('editor-change') as unknown as (editor: unknown, info: typeof hub) => void)(null, hub);
            expect(hub.containerEl.querySelector('.library-title-jump,.library-nav-action')).toBeNull();
        }
        hub.getViewData = () => hubText(file.path);
        (events.get('editor-change') as unknown as (editor: unknown, info: typeof hub) => void)(null, hub);
        expect(hub.containerEl.querySelector('.library-title-jump')).not.toBeNull();
    });
    it('leaves non-hubs alone and removes buttons and classes when a view leaves a hub', () => {
        const hub = view(), other = view('Other.md'), {events} = register([hub, other]);
        expect(other.containerEl.querySelector('.library-title-jump')).toBeNull();
        hub.file = new TFile('Other.md'); events.get('file-open')!();
        expect(hub.containerEl.querySelector('.library-title-jump, .library-title-has-jump')).toBeNull();
    });
    it('moves the button inside the fallback title when inline titles are hidden', () => {
        const hub = view(), {events} = register([hub]);
        document.body.classList.remove('show-inline-title'); events.get('layout-change')!();
        expect(hub.containerEl.querySelectorAll('.library-title-jump')).toHaveLength(1);
        expect(hub.containerEl.querySelector('.fp-hub-title')?.lastElementChild?.matches('.library-title-jump')).toBe(true);
        document.body.classList.add('show-inline-title'); events.get('layout-change')!();
        expect(hub.containerEl.querySelector('.fp-hub-title .library-title-jump')).toBeNull();
        expect(hub.containerEl.querySelectorAll('.library-title-jump')).toHaveLength(2);
    });
    it('uses each pane path, stops title input propagation and preserves native title editing', async () => {
        const first = view(), second = view('Library/Movies/Movies.md'); const {app} = register([first, second]);
        for (const hub of [first, second]) {
            const title = hub.containerEl.querySelector<HTMLElement>('.inline-title')!, button = title.nextElementSibling as HTMLButtonElement;
            const parentInput = vi.fn(); title.parentElement!.addEventListener('mousedown', parentInput); title.parentElement!.addEventListener('pointerdown', parentInput);
            title.focus(); button.dispatchEvent(new Event('pointerdown', {bubbles: true})); button.dispatchEvent(new MouseEvent('mousedown', {bubbles: true})); button.focus(); button.click();
            expect(parentInput).not.toHaveBeenCalled(); expect(document.activeElement).toBe(button);
            expect(menus.at(-1)?.entries.filter(item => item.checked).map(item => item.title.trim())).toEqual([hub.file.path === file.path ? 'TV  2' : 'Movies  2']);
            expect(menus.at(-1)?.entries.map(item => item.title.trim())).toEqual(['Library', 'Movies  2', 'TV  2', 'Books  2', 'Games  2']);
            title.focus(); title.textContent = 'Renamed'; expect(document.activeElement).toBe(title); expect(title.nextElementSibling).toBe(button);
        }
    });
    it('retries a lazy mode title once, replaces detached titles and cancels pending work on unload', () => {
        const frames: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => frames.push(fn));
        const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
        const hub = view(); hub.containerEl.querySelector('.cm-sizer')!.replaceChildren();
        const {events} = register([hub]); expect(frames).toHaveLength(1);
        const title = document.createElement('div'); title.className = 'inline-title'; hub.containerEl.querySelector('.cm-sizer')!.append(title);
        frames[0](0); expect(title.nextElementSibling?.matches('.library-title-jump')).toBe(true);
        title.remove(); events.get('layout-change')!(); expect(title.classList.contains('library-title-has-jump')).toBe(false);
        cleanup.splice(0).forEach(fn => fn()); expect(cancel).toHaveBeenCalled();
        expect(document.querySelector('.library-title-jump')).toBeNull();
    });
    it('creates controls in the owning popout document', () => {
        const iframe = document.createElement('iframe'); document.body.append(iframe);
        const doc = iframe.contentDocument!; installObsidianDom(iframe.contentWindow as Window & typeof globalThis); doc.body.className = 'show-inline-title';
        const hub = view(file.path, doc); register([hub]);
        expect(hub.containerEl.querySelector('.library-title-jump')?.ownerDocument).toBe(doc);
    });
    it('creates controls in a second document without relying on its default window', () => {
        const doc = document.implementation.createHTMLDocument('Popout'); doc.body.className = 'show-inline-title';
        const hub = view(file.path, doc); register([hub]);
        const title = hub.containerEl.querySelector('.inline-title')!;
        expect(title.nextElementSibling?.ownerDocument).toBe(title.ownerDocument);
        expect(title.nextElementSibling?.matches('button.library-title-jump')).toBe(true);
    });
    it('retains one owned jump when the editor inserts another sibling', () => {
        const hub = view(), {events} = register([hub]);
        const title = hub.containerEl.querySelector('.cm-sizer .inline-title')!;
        const jump = title.nextElementSibling!;
        title.after(document.createElement('div'));
        events.get('layout-change')!();
        expect(hub.containerEl.querySelectorAll('.cm-sizer .library-title-jump')).toHaveLength(1);
        expect(jump.isConnected).toBe(true);
    });
    it('binds a redrawn fallback only while the pane still shows an index', async () => {
        const hub = view(), {events} = register([hub]);
        document.body.classList.remove('show-inline-title'); events.get('css-change')!();
        const redraw = () => {
            const title = document.createElement('div'); title.className = 'fp-hub-title';
            hub.containerEl.querySelector('.fp-hub-title')!.replaceWith(title);
            return title;
        };
        const title = redraw();
        await Promise.resolve();
        expect(title.querySelectorAll('.library-title-jump')).toHaveLength(1);
        hub.file = new TFile('Other.md'); events.get('file-open')!();
        redraw(); await Promise.resolve();
        expect(hub.containerEl.querySelector('.library-title-jump')).toBeNull();
    });
    it('repairs a detached button before mounting its replacement without stripping the title class', () => {
        const hub = view(), {events} = register([hub]);
        const title = hub.containerEl.querySelector('.inline-title')!, old = title.nextElementSibling!;
        old.remove(); events.get('layout-change')!();
        expect(title.nextElementSibling).not.toBe(old);
        expect(title.nextElementSibling?.matches('button.library-title-jump')).toBe(true);
        expect(title.classList.contains('library-title-has-jump')).toBe(true);
        expect(hub.containerEl.querySelectorAll('.library-title-jump')).toHaveLength(2);
    });
    it('keeps one sibling button through a held title and releases it without a clone', () => {
        const hub = view(); register([hub]);
        const host = hub.containerEl.querySelector<HTMLElement>('.markdown-preview-view')!, title = host.querySelector<HTMLElement>('.inline-title')!, sizer = title.closest('.markdown-preview-sizer')!;
        const header = document.createElement('div'); header.className = 'library-auto-header'; host.append(header);
        const observers: Array<{target?: Node; callback: (records: MutationRecord[]) => void}> = [];
        Object.defineProperty(title, 'win', {value: {MutationObserver: class {
            record: (typeof observers)[number]; constructor(callback: (records: MutationRecord[]) => void) {this.record = {callback}; observers.push(this.record);}
            observe(target: Node) {this.record.target = target;}
        }, ResizeObserver: class {observe() {}}, setTimeout: vi.fn(), clearTimeout: vi.fn(), getComputedStyle: window.getComputedStyle}});
        Object.defineProperty(title, 'doc', {value: document});
        applyNoteClasses(host, ['library-page-title']);
        expect(title.classList.contains('library-title-held')).toBe(true);
        expect(title.nextElementSibling?.matches('.library-title-jump')).toBe(true);
        const removed = document.createElement('div'); removed.className = 'el-p'; Object.assign(removed, {instanceOf: () => true});
        observers.find(item => item.target === sizer)!.callback([{removedNodes: [removed]} as unknown as MutationRecord]);
        expect(title.classList.contains('library-title-held')).toBe(false);
        expect(host.querySelectorAll('.library-title-jump')).toHaveLength(1);
    });
});
