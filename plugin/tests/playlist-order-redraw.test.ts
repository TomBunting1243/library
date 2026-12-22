import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Component, type TFile} from 'obsidian';
import {createMockApp, installObsidianDom, Notice, parseYaml, TFolder} from './obsidian-mock';
import {mountPageHeader, type HeaderDeps} from '../src/page-header';
import {withPlaylistItemsLock} from '../src/playlist-page';
import {ProductionEdits} from '../src/production-edits';
import {clearRecentChanges, recentChanges} from '../src/undo-toast';
import type {MediaFolderRevision} from '../src/media-folders';

// Give Obsidian's native menu and notices DOM hosts. The header, row actions,
// persistence checks, Undo toast and recent changes all run their actual handlers.
vi.mock('obsidian', async original => {
    const obsidian = await original<typeof import('./obsidian-mock')>();
    class Item {
        button = document.createElement('button');
        setTitle(title: string) {this.button.textContent = title; return this;}
        setIcon() {return this;}
        setChecked() {return this;}
        setDisabled() {return this;}
        onClick(fn: () => void) {this.button.addEventListener('click', fn); return this;}
    }
    class Menu {
        el = document.createElement('menu');
        addItem(build: (item: Item) => void) {
            const item = new Item();
            build(item);
            this.el.append(item.button);
            return this;
        }
        addSeparator() {return this;}
        showAtPosition() {document.querySelector('menu')?.remove(); document.body.append(this.el);}
    }
    class Host extends obsidian.Notice {
        containerEl = document.body.createDiv();
        messageEl = this.containerEl.createDiv({text: this.message});
        hide() {this.containerEl.remove();}
    }
    return {...obsidian, Menu, Notice: Host};
});

const scopes: Component[] = [];
const appendText = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'appendText');
beforeEach(() => {
    installObsidianDom();
    vi.stubGlobal('matchMedia', () => ({matches: false}));
    Object.defineProperty(HTMLElement.prototype, 'appendText', {configurable: true, value(this: HTMLElement, text: string) {this.append(text);}});
});
afterEach(() => {
    for (const scope of scopes.splice(0)) scope.unload();
    clearRecentChanges();
    Notice.shown.length = 0;
    if (appendText) Object.defineProperty(HTMLElement.prototype, 'appendText', appendText);
    else Reflect.deleteProperty(HTMLElement.prototype, 'appendText');
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

type Medium = 'book' | 'game' | 'movie';
const toast = () => document.querySelector<HTMLButtonElement>('.library-toast-action');
const messages = () => Notice.shown.map(entry => entry.message);
async function render(medium: Medium, selected = true) {
    const m = createMockApp(), {app, texts} = m;
    const library = 'Library/' + ({book: 'Books', game: 'Video Games', movie: 'Movies'})[medium];
    const directory = library + '/Playlists';
    const root = selected && medium !== 'movie' ? 'My ' + medium + 's' : library;
    for (const path of new Set([library, directory, root])) m.files.set(path, new TFolder(path));
    const folder = (path: string) => m.files.get(path) instanceof TFolder ? m.files.get(path) : null;
    const parent = folder(library) as TFolder, lists = folder(directory) as TFolder;
    Object.assign(lists, {parent});
    parent.children.push(lists);
    const add = (path: string, text: string) => {
        const file = m.addFile(path, text);
        file.parent!.children.push(file);
        return file as unknown as TFile;
    };
    const links = ['A#Part|Personal A', 'B#Keep|Hidden alias', 'C|My C'].map(name => '[[' + root + '/' + name + ']]');
    const order = (a: number, b: number, c: number) => [
        '\uFEFF---', 'Type: Playlist', 'Title: Work # keep my comment',
        ...(root === library ? [] : ['Media Type: ' + medium, 'Playlist Kind: Curated', 'Playlist Source Folder: ' + root]), '---', '## Items', '',
        '1. ' + links[a], '2. ' + links[b], '3. ' + links[c], '', '## Notes', 'Authored prose.  ', '',
    ].join('\r\n');
    const before = order(0, 1, 2), after = order(2, 1, 0);
    const list = add(directory + '/Work.md', before);
    const members = ['A', 'B', 'C'].map((name, i) => add(root + '/' + name + '.md', [
        '---', 'Type: ' + medium, 'Title: ' + ['Zulu', 'Middle', 'Alpha'][i], 'Status: Queue',
        'Playlists: ["[[Work|Custom]]", "[[Keep]]"]', '---', 'My ' + name + ' note.', '',
    ].join('\n')));
    const initial = new Map(texts);
    const fields = (file: TFile) => parseYaml(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/u.exec(texts.get(file.path)!)![1]) as Record<string, unknown>;
    const readBinary = vi.fn(async (file: TFile) => new TextEncoder().encode(texts.get(file.path)!).buffer);
    Object.assign(m.raw.vault, {configDir: '.obsidian', getFolderByPath: folder, readBinary});
    Object.assign(m.raw.metadataCache, {
        on: m.raw.vault.on, offref: m.raw.vault.offref,
        resolvedLinks: Object.fromEntries(members.map(file => [file.path, {[list.path]: 1}])),
        getFileCache: (file: TFile) => {
            const frontmatter = fields(file);
            if (file !== list) return {frontmatter};
            const lines = texts.get(list.path)!.split(/\r?\n/u), start = lines.indexOf('## Items');
            const items = lines.flatMap((line, i) => {
                const link = /^\d+\. \[\[([^|#\]]+)/u.exec(line)?.[1];
                return link ? [{link, position: {start: {line: i, offset: i * 100}}}] : [];
            });
            return {frontmatter, headings: [{level: 2, heading: 'Items', position: {start: {line: start}}}],
                sections: [{type: 'list', position: {start: {line: start + 2}, end: {line: start + 1 + items.length}}}], links: items};
        },
    });
    const runtime = {active: true, revision: 1};
    const read = (): MediaFolderRevision => ({revision: runtime.revision, selection: selected ? {version: 1, paths: {[medium]: root}} : undefined});
    let refresh!: () => void;
    const scope = new Component(), host = document.body.createDiv();
    scopes.push(scope); scope.load();
    await mountPageHeader(host, list, scope, {
        app, actions: {}, pages: async () => ({kindOf: () => 'playlist', fmOf: fields, sourceOf: () => list, coverCandidates: () => [], runtimeText: () => ''}),
        playlist: {active: () => runtime.active, register: () => {}, ready: () => {}, quickSheet: () => {},
            edits: new ProductionEdits(app), readBookFolders: read, readGameFolders: read, readMovieFolders: read,
            sorted: {keys: () => new Set(), subscribe: (fn: () => void) => {refresh = fn; return () => {};}}},
    } as unknown as HeaderDeps);
    const rows = () => [...host.querySelectorAll<HTMLElement>('.library-playlist-row')];
    const visible = () => rows().map(el => el.dataset.path);
    const dragUp = () => {
        const list = rows();
        expect(list).toHaveLength(2);
        list.forEach((row, index) => vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
            top: 40 + 80 * index, bottom: 120 + 80 * index, height: 80,
        } as DOMRect));
        const pointer = (host: EventTarget, type: string, y: number) => {
            const event = new Event(type, {bubbles: true, cancelable: true});
            Object.assign(event, {button: 0, pointerId: 5, pointerType: 'mouse', clientY: y, clientX: 10});
            host.dispatchEvent(event);
        };
        pointer(list[1].querySelector('.library-playlist-handle')!, 'pointerdown', 160);
        pointer(window, 'pointermove', 80);
        return () => pointer(window, 'pointerup', 80);
    };
    const choose = (label: string, file?: TFile) => {
        const button = file ? rows().find(el => el.dataset.path === file.path)?.querySelector<HTMLButtonElement>('.library-playlist-handle')
            : host.querySelector<HTMLButtonElement>('.library-header-more');
        expect(button, label).toBeTruthy();
        button!.click();
        const item = [...document.querySelectorAll<HTMLButtonElement>('menu button')].find(el => el.textContent === label);
        expect(item, label).toBeDefined();
        return item!;
    };
    const settle = async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
        await vi.waitFor(async () => expect(await withPlaylistItemsLock(app, list.path, async () => true)).toBe(true));
    };
    expect(visible()).toEqual(members.map(file => file.path));
    return {...m, scope, host, list, members, initial, before, after, links, refresh, choose, visible, dragUp, settle, readBinary, runtime};
}

describe.each(['book', 'game'] as const)('rendered %s playlist order', medium => {
    it('cancels on redraw before publication without a write, notice or Undo', async () => {
        const s = await render(medium), read = s.readBinary.getMockImplementation()!;
        s.readBinary.mockImplementationOnce(async file => {s.refresh(); return read(file);});
        s.choose('A to Z').click();
        await s.settle();
        expect(s.readBinary).toHaveBeenCalled();
        expect(s.writes).toEqual([]);
        expect(s.texts).toEqual(s.initial);
        expect(messages()).toEqual([]);
        expect(recentChanges()).toHaveLength(0);
    });

    it('stays silent and starts no new work if the runtime ends during confirmation', async () => {
        const s = await render(medium), read = s.readBinary.getMockImplementation()!;
        let confirmationReads = 0;
        s.readBinary.mockImplementation(async file => {
            if (s.writes.length) {
                confirmationReads++;
                s.runtime.active = false;
                s.scope.unload();
            }
            return read(file);
        });
        const adapter = vi.spyOn(s.app.vault.adapter, 'read');
        s.choose('A to Z').click();
        await s.settle();
        expect(confirmationReads).toBe(1);
        expect(adapter.mock.invocationCallOrder.every(index => index < s.readBinary.mock.invocationCallOrder.at(-1)!)).toBe(true);
        expect(s.writes.map(write => write.path)).toEqual([s.list.path]);
        expect(messages()).toEqual([]);
        expect(recentChanges()).toHaveLength(0);
    });

    it('restores only the acknowledged playlist if membership changes during a redraw', async () => {
        const s = await render(medium), c = s.members[2], read = s.readBinary.getMockImplementation()!;
        const edited = s.initial.get(c.path)!.replace('Playlists:', 'Reference:');
        s.readBinary.mockImplementation(async file => {
            if (s.writes.length && file === c) {
                s.texts.set(c.path, edited);
                s.refresh();
            }
            return read(file);
        });
        s.choose('A to Z').click();
        await s.settle();
        expect(s.writes.map(write => write.content)).toEqual([s.after, s.before]);
        expect(s.texts).toEqual(s.initial.set(c.path, edited));
        expect(recentChanges()).toHaveLength(0);
        expect(messages()).toEqual(["Couldn't reorder that · try again"]);
    });

    it('refuses to apply a retained move to changed bytes on the original file', async () => {
        const s = await render(medium);
        const action = s.choose('Move to top', s.members[2]);
        await s.settle();
        const foreign = s.before.replace('Personal A', 'New name A');
        s.texts.set(s.list.path, foreign);
        action.click();
        await s.settle();
        expect(s.texts.get(s.list.path)).toBe(foreign);
        expect(s.writes).toEqual([]);
        expect(recentChanges()).toHaveLength(0);
    });

    it('refuses a same-file prose edit inside the move writer', async () => {
        const s = await render(medium), original = s.app.vault.process.bind(s.app.vault);
        const foreign = s.before + 'Other writing.\r\n';
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce((file, update) => {
            s.texts.set(file.path, foreign);
            return original(file, update);
        });
        s.choose('Move to top', s.members[2]).click();
        await s.settle();
        expect(s.texts.get(s.list.path)).toBe(foreign);
        expect(s.writes).toEqual([]);
        expect(recentChanges()).toHaveLength(0);
    });

    it('rejects a changed hidden row during an in-progress drag', async () => {
        const s = await render(medium), b = s.members[1];
        s.texts.set(b.path, s.initial.get(b.path)!.replace('Playlists:', 'Reference:'));
        s.refresh();
        const release = s.dragUp();
        const foreign = s.before.replace('Hidden alias', 'Another name');
        s.texts.set(s.list.path, foreign);
        release();
        await s.settle();
        expect(s.texts.get(s.list.path)).toBe(foreign);
        expect(s.writes).toEqual([]);
        expect(messages()).toEqual(['The playlist changed. Reopen it and try again.']);
        expect(recentChanges()).toHaveLength(0);
    });

    it('keeps the hidden slot and all original formatting when dragging in the default folder', async () => {
        const s = await render(medium, false), [a, b, c] = s.members;
        s.texts.set(b.path, s.initial.get(b.path)!.replace('Playlists:', 'Reference:'));
        const authored = (text: string) => text.replace('2. ' + s.links[1], '02. ' + s.links[1] + '  ');
        s.texts.set(s.list.path, authored(s.before));
        s.refresh();
        const original = new Map(s.texts);
        s.dragUp()();
        await s.settle();
        expect(s.texts.get(s.list.path)).toBe(authored(s.after));
        s.refresh();
        expect(s.visible()).toEqual([c.path, a.path]);
        toast()!.click();
        await s.settle();
        expect(s.texts).toEqual(original);
    });

    it('moves an unlisted member into the first visible slot without moving a retained alias', async () => {
        const s = await render(medium), [a, b, c] = s.members;
        s.texts.set(b.path, s.initial.get(b.path)!.replace('Playlists:', 'Reference:'));
        s.texts.set(s.list.path, s.before.replace('3. ' + s.links[2] + '\r\n', ''));
        s.refresh();
        const original = new Map(s.texts);
        expect(s.visible()).toEqual([a.path, c.path]);
        s.choose('Move to top', c).click();
        await s.settle();
        expect(s.texts.get(s.list.path)).toBe(s.after.replace(s.links[2], '[[' + c.path.slice(0, -3) + '|C]]'));
        expect(s.writes.map(write => write.path)).toEqual([s.list.path]);
        s.refresh();
        expect(s.visible()).toEqual([c.path, a.path]);
        toast()!.click();
        await s.settle();
        expect(s.texts).toEqual(original);
    });

    it('does not recover through a same-path replacement after publication', async () => {
        const s = await render(medium), read = s.readBinary.getMockImplementation()!;
        s.readBinary.mockImplementation(async file => {
            if (s.writes.length) {
                s.addFile(s.list.path, s.after);
                s.refresh();
            }
            return read(file);
        });
        s.choose('A to Z').click();
        await s.settle();
        expect(s.app.vault.getFileByPath(s.list.path)).not.toBe(s.list);
        expect(s.texts.get(s.list.path)).toBe(s.after);
        expect(s.writes.map(write => write.path)).toEqual([s.list.path]);
        expect(recentChanges()).toHaveLength(0);
        expect(messages()).toEqual(['Library: could not confirm the save · check ' + s.list.path]);
    });

    it('sorts the latest process snapshot and keeps newer prose through Undo', async () => {
        const s = await render(medium), original = s.app.vault.process.bind(s.app.vault);
        const added = 'Other writing.\r\n';
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce((file, update) => {
            s.texts.set(file.path, s.before + added);
            return original(file, update);
        });
        s.choose('A to Z').click();
        await s.settle();
        expect(s.texts.get(s.list.path)).toBe(s.after + added);
        toast()!.click();
        await s.settle();
        expect(s.texts.get(s.list.path)).toBe(s.before + added);
    });

    it.each([false, true])('offers exact Undo after verification (redraw: %s)', async redraw => {
        const s = await render(medium), old = s.host.querySelector('.library-header-more')!;
        const read = s.readBinary.getMockImplementation()!;
        let verified = false;
        s.readBinary.mockImplementation(async file => {
            if (!verified && s.texts.get(s.list.path) === s.after) {
                verified = true;
                if (redraw) {
                    s.list.stat.mtime++;
                    s.emit('changed', s.list);
                    await vi.waitFor(() => expect(old.isConnected).toBe(false));
                    expect(toast()).toBeNull();
                }
            }
            return read(file);
        });
        s.choose('A to Z').click();
        await s.settle();
        expect(verified).toBe(true);
        expect(old.isConnected).toBe(!redraw);
        expect(s.texts.get(s.list.path)).toBe(s.after);
        expect(s.writes.map(write => write.path)).toEqual([s.list.path]);
        expect(toast()?.textContent).toBe('Undo');
        expect(recentChanges().map(change => change.label)).toEqual(['Work · A to Z']);
        s.runtime.revision++;
        toast()!.click();
        await vi.waitFor(() => expect(recentChanges()).toHaveLength(0));
        expect(s.texts).toEqual(s.initial);
    });

    it.each(['lost reply', 'newer prose'] as const)('reports an uncertain order after redraw · %s', async fault => {
        const s = await render(medium), original = s.app.vault.process.bind(s.app.vault);
        const foreign = s.after + 'Newer prose.\r\n';
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce(async (file, update) => {
            const result = await original(file, update);
            if (fault === 'lost reply') {s.refresh(); throw new Error('No acknowledgement');}
            return result;
        });
        const read = s.readBinary.getMockImplementation()!;
        s.readBinary.mockImplementation(async file => {
            if (fault === 'newer prose' && s.texts.get(s.list.path) === s.after) {
                s.texts.set(s.list.path, foreign);
                s.refresh();
            }
            return read(file);
        });
        const old = s.host.querySelector('.library-header-more')!;
        s.choose('A to Z').click();
        await s.settle();
        expect(old.isConnected).toBe(false);
        expect(s.texts.get(s.list.path)).toBe(fault === 'newer prose' ? foreign : s.after);
        expect(s.writes.map(write => write.path)).toEqual([s.list.path]);
        expect(toast()).toBeNull();
        expect(recentChanges()).toHaveLength(0);
        expect(messages()).toEqual(['Library: could not confirm the save · check ' + s.list.path]);
    });
});

it.each(['book', 'game', 'movie'] as const)('moves only visible %s members after a real Remove and undoes only the move', async medium => {
    const s = await render(medium), [a, b, c] = s.members;
    s.choose('Remove from playlist', b).click();
    await s.settle();
    expect(s.writes.map(write => write.path)).toEqual([b.path]);
    expect(s.texts.get(b.path)).not.toContain('[[Work|Custom]]');
    expect(s.texts.get(b.path)).toContain('[[Keep]]');
    expect(s.texts.get(s.list.path)).toBe(s.before);
    const removed = new Map(s.texts);
    s.refresh();
    expect(s.visible()).toEqual([a.path, c.path]);
    s.readBinary.mockClear();
    s.choose('Move up', c).click();
    await s.settle();
    expect(s.writes.map(write => write.path)).toEqual([b.path, s.list.path]);
    expect(s.texts.get(s.list.path)).toBe(s.after);
    expect(s.readBinary).not.toHaveBeenCalledWith(b);
    s.refresh();
    expect(s.visible()).toEqual([c.path, a.path]);
    expect(toast()?.textContent).toBe('Undo');
    toast()!.click();
    await s.settle();
    expect(s.texts).toEqual(removed);
    s.refresh();
    expect(s.visible()).toEqual([a.path, c.path]);
});
