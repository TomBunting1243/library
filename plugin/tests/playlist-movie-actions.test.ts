import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Component, type TFile} from 'obsidian';
import {createMockApp, installObsidianDom, Notice, parseYaml, TFolder} from './obsidian-mock';
import {mountPageHeader, type HeaderDeps} from '../src/page-header';
import {isSelectedWorkPage} from '../src/playlist-model';
import {ProductionEdits} from '../src/production-edits';
import {recoveryJournal} from '../src/queue-journal';
import type {MediaFolderRevision} from '../src/media-folders';
import {undoToast} from '../src/undo-toast';

const hides = vi.hoisted(() => vi.fn());
const menu = vi.hoisted(() => new Map<string, () => void>());
vi.mock('obsidian', async importOriginal => {
    class Item {
        title = '';
        setTitle(value: string) {this.title = value; return this;}
        setIcon() {return this;}
        setChecked() {return this;}
        setDisabled() {return this;}
        onClick(fn: () => void) {menu.set(this.title, fn); return this;}
    }
    class Menu {
        constructor() {menu.clear();}
        private closed?: () => void;
        onHide(callback: () => void) {this.closed = callback;}
        hide() {hides(); this.closed?.();}
        addItem(fn: (item: Item) => void) {fn(new Item()); return this;}
        addSeparator() {return this;}
        showAtPosition() {}
    }
    // Simulate only the host's suggestion container. The header, picker rows,
    // selection callback and both writers use the production implementations.
    abstract class SuggestModal<T> {
        modalEl = document.createElement('div');
        inputEl = document.createElement('input');
        abstract getSuggestions(query: string): T[];
        abstract renderSuggestion(value: T, el: HTMLElement): void;
        abstract onChooseSuggestion(value: T, event: MouseEvent): void;
        setPlaceholder(text: string) {this.inputEl.placeholder = text;}
        open() {
            document.body.append(this.modalEl);
            this.modalEl.append(this.inputEl);
            for (const value of this.getSuggestions('')) {
                const button = this.modalEl.createEl('button', {cls: 'suggestion-item'});
                this.renderSuggestion(value, button);
                button.onclick = event => this.selectSuggestion(value, event);
            }
        }
        selectSuggestion(value: T, event: MouseEvent) {this.close(); this.onChooseSuggestion(value, event);}
        close() {this.modalEl.remove();}
    }
    return {...await importOriginal<typeof import('obsidian')>(), Menu, SuggestModal, prepareFuzzySearch: () => () => null};
});
vi.mock('../src/undo-toast', () => ({undoToast: vi.fn(), showToast: vi.fn()}));

const root = 'Library/Movies', folder = root + '/Playlists', other = 'Cinema/Films';
const work = '\uFEFF---\r\nType: Playlist\r\nTitle: Archive\r\n---\r\n## Items\r\n\r\n1. [[Library/Movies/Zulu|First]]\r\n2. [[Library/Movies/Alpha|Last]]\r\n\r\n## Notes\r\nUser prose.\r\n';
// Alpha is a linked member without a row under Items.
const implicit = work.replace('2. [[Library/Movies/Alpha|Last]]\r\n', '');
const title = (name: string, year: number) => '\uFEFF---\r\nType: Movie\r\nTitle: ' + name + '\r\nYear: ' + year
    + '\r\nPlaylists:\r\n  - "[[Library/Movies/Playlists/Archive|Archive]]"\r\n  - "[[Keep this link]]"\r\n---\r\nUser Movie prose.\r\n';
const current = (path?: string, revision = 1): MediaFolderRevision =>
    ({selection: path ? {version: 1, paths: {movie: path}} : undefined, revision});
const settled = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const scopes: Component[] = [];

async function paint(selected?: string, count = 2, playlist = work, custom = false) {
    const s = createMockApp(), folders = [root, folder, other].map(path => new TFolder(path));
    for (const item of folders) s.files.set(item.path, item);
    Object.assign(folders[1], {parent: folders[0]});
    folders[0].children.push(folders[1]);
    Object.assign(s.raw.vault, {
        getFolderByPath: (path: string) => s.files.get(path) instanceof TFolder ? s.files.get(path) : null,
    });
    const add = (path: string, text: string) => {
        const file = s.addFile(path, text);
        file.parent?.children.push(file);
        return file as unknown as TFile;
    };
    Object.assign(s.raw.vault, {readBinary: async (file: TFile) => new TextEncoder().encode(s.texts.get(file.path)).buffer});
    const location = custom ? other : root;
    if (custom) {
        const lists = new TFolder(other + '/Playlists');
        Object.assign(lists, {parent: folders[2]});
        s.files.set(lists.path, lists);
    }
    const list = add(location + '/Playlists/Archive.md', playlist.replaceAll(root, location));
    const first = add(location + '/Zulu.md', title('Zulu', 2001).replaceAll(root, location)), last = add(location + '/Alpha.md', title('Alpha', 2002).replaceAll(root, location));
    const initial = new Map(s.texts);
    // Hold the original cache throughout every test. Only actual bytes can reveal a later retype.
    const fields = (file: TFile) => parseYaml(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/u.exec(initial.get(file.path) ?? '')?.[1] ?? '') ?? {};
    Object.assign(s.raw.metadataCache, {
        on: s.raw.vault.on, offref: s.raw.vault.offref,
        resolvedLinks: Object.fromEntries([first, last].slice(0, count).map(file => [file.path, {[list.path]: 1}])),
        getFileCache: (file: TFile) => ({frontmatter: fields(file)}),
    });
    const selection = {value: current(selected)}, quickSheet = vi.fn(), noteControls = vi.fn();
    const follow = vi.fn(async () => () => {});
    const deps = {
        app: s.app,
        pages: async () => ({kindOf: () => 'playlist', sourceOf: () => list, fmOf: fields, coverCandidates: () => [], runtimeText: () => ''}),
        actions: {supports: () => true, noteControls},
        playlist: {active: ProductionEdits.sessionGuard(s.app), register: () => {}, ready: () => {}, quickSheet,
            readMovieFolders: () => selection.value, edits: new ProductionEdits(s.app),
            sorted: {set: follow, keys: () => new Set(), subscribe: () => () => {}},
        }
    } as unknown as HeaderDeps;
    const host = document.body.createDiv(), scope = new Component();
    scopes.push(scope); scope.load();
    const read = vi.spyOn(s.app.vault.adapter, 'read');
    await mountPageHeader(host, list, scope, deps);
    const more = () => host.querySelector<HTMLButtonElement>('.library-header-more')!.click();
    const handles = [...host.querySelectorAll<HTMLButtonElement>('.library-playlist-handle')];
    const open = (action: string) => {
        if (action === 'Move down' || action === 'Remove from playlist') handles[0].click();
        else more();
        const run = menu.get(action);
        expect(run, 'missing ' + action).toBeDefined();
        return run!;
    };
    const awayAndBack = () => {selection.value = current(other, 2); selection.value = current(selected, 3);};
    return {...s, add, first, last, list, initial, follow, deps, scope, selection, awayAndBack, more, handles, open, host, quickSheet, noteControls, read};
}

beforeEach(() => {
    installObsidianDom();
    Object.defineProperty(HTMLElement.prototype, 'appendText', {configurable: true, value(this: HTMLElement, text: string) {this.append(text);}});
});
afterEach(() => {
    for (const scope of scopes.splice(0)) scope.unload();
    vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals();
    menu.clear(); Notice.shown.length = 0; document.body.replaceChildren();
});

const actions = ['Mark playlist complete', 'A to Z', 'Move down', 'Remove from playlist'] as const;

describe('Movie playlist actions through the rendered header', () => {
    it.each(['removed membership', 'foreign order', 'title notification', 'order notification', 'changed stamp',
        'remapped Item', 'peer during readback', 'unload', 'unchanged'] as const)(
        'checks the written pair through the final implicit read in Add titles · %s', async change => {
            const pulse = vi.fn();
            vi.mocked(undoToast).mockReturnValue({host: {}, hide: vi.fn(), done: vi.fn(), fail: vi.fn(), pulseSaved: pulse});
            const s = await paint(root, 2, implicit);
            const original = title('Cedar', 2003).replace('  - "[[Library/Movies/Playlists/Archive|Archive]]"\r\n', '');
            const added = s.add(root + '/Cedar.md', original);
            s.initial.set(added.path, original);
            const beforeListeners = s.listeners.get('modify')?.size ?? 0;
            let reached = false, foreign = '', notified = false;
            const afterUnload: string[] = [];
            s.read.mockImplementation(async path => {
                if (change === 'unload' && reached) afterUnload.push(path);
                const text = s.texts.get(path)!;
                if (change === 'peer during readback' && reached && !notified && path === added.path) {
                    notified = true;
                    s.emit('modify', s.last);
                }
                if (path === s.last.path && !reached && s.writes.length === 2) {
                    reached = true;
                    // Both writes have returned. The cache stays frozen throughout.
                    await Promise.resolve();
                    if (change === 'removed membership') s.texts.set(added.path, original);
                    if (change === 'foreign order') {
                        foreign = s.texts.get(s.list.path)! + 'Newer playlist prose.\r\n';
                        s.texts.set(s.list.path, foreign);
                    }
                    if (change === 'title notification') s.emit('modify', added);
                    if (change === 'order notification') s.emit('modify', s.list);
                    if (change === 'changed stamp') added.stat.mtime++;
                    if (change === 'remapped Item') s.addFile(s.first.path, s.initial.get(s.first.path)!);
                    if (change === 'unload') ProductionEdits.dispose(s.app);
                }
                return text;
            });
            s.host.querySelector<HTMLButtonElement>('.is-add-titles')!.click();
            const row = () => document.querySelector<HTMLButtonElement>('.library-playlist-add .suggestion-item');
            await vi.waitFor(() => expect(row()?.textContent).toBe('Cedar'));
            row()!.click();
            await vi.waitFor(() => expect(reached && (s.listeners.get('modify')?.size ?? 0) === beforeListeners).toBe(true));
            await settled();
            expect(reached).toBe(true);
            expect(s.listeners.get('modify')?.size ?? 0).toBe(beforeListeners);
            expect(notified).toBe(change === 'peer during readback');
            if (change === 'unchanged') expect(pulse).toHaveBeenCalledExactlyOnceWith('add', document);
            else expect(pulse).not.toHaveBeenCalled();
            const published = [added.path, s.list.path];
            if (change === 'unload') {
                expect(s.writes.map(w => w.path)).toEqual(published);
                expect(afterUnload).toEqual([]);
                expect(undoToast).not.toHaveBeenCalled();
                expect(Notice.shown).toEqual([]);
                return;
            }
            if (change === 'unchanged') {
                expect(s.writes.map(w => w.path)).toEqual(published);
                expect(undoToast).toHaveBeenCalledExactlyOnceWith('Cedar → Archive', expect.any(Function));
                await vi.mocked(undoToast).mock.calls[0][1]!();
                expect(s.texts).toEqual(s.initial);
                return;
            }
            expect(undoToast).not.toHaveBeenCalled();
            expect(Notice.shown.at(-1)?.message).toContain("Couldn't change");
            if (change === 'foreign order') {
                expect(s.writes.map(w => w.path)).toEqual(published);
                expect(s.texts.get(s.list.path)).toBe(foreign);
                expect(s.texts.get(added.path)).toBe(s.writes[0].content);
            } else {
                expect(s.writes.map(w => w.path)).toEqual([...published, s.list.path, ...(change === 'removed membership' ? [] : [added.path])]);
                expect(s.texts).toEqual(s.initial);
            }
        });

    it.each(['cache gap', 'implicit member and cache gap', 'conflicting cache', 'late stamp drift', 'late byte drift'] as const)(
        'confirms an acknowledged pair only when the post-write evidence agrees · %s', async fault => {
            const hasImplicitMember = fault === 'implicit member and cache gap';
            const expectConfirmation = fault === 'cache gap' || hasImplicitMember;
            const beforeOrder = hasImplicitMember ? implicit : work;
            const s = await paint(root, 2, beforeOrder);
            const original = title('Cedar', 2003).replace('  - "[[Library/Movies/Playlists/Archive|Archive]]"\r\n', '');
            const added = s.add(root + '/Cedar.md', original);
            s.initial.set(added.path, original);
            const process = s.app.vault.process.bind(s.app.vault);
            const replies: Array<{path: string; text: string}> = [];
            vi.spyOn(s.app.vault, 'process').mockImplementation(async (file, update, options) => {
                const text = await process(file, update, options);
                replies.push({path: file.path, text});
                return text;
            });

            let interrupted = false, gapReads = 0, foreignOrder: string | undefined;
            const cache = s.app.metadataCache.getFileCache.bind(s.app.metadataCache);
            vi.spyOn(s.app.metadataCache, 'getFileCache').mockImplementation(file => {
                const cached = cache(file);
                if (!interrupted || file !== s.list) return cached;
                gapReads++;
                if (fault === 'conflicting cache')
                    return {...cached, frontmatter: {...cached!.frontmatter!, Type: 'Article'}};
                return cached && {...cached, frontmatter: undefined};
            });

            const readback: Array<{path: string; text: string}> = [];
            const peerReadback: string[] = [];
            s.read.mockImplementation(async path => {
                if (!interrupted && replies.length === 2 && path === s.list.path) {
                    // Keep the injected cache state from the first exact pair read
                    // through any subsequent verification of the implicit member.
                    interrupted = true;
                    if (fault === 'late stamp drift') added.stat.mtime++;
                    if (fault === 'late byte drift') {
                        foreignOrder = s.texts.get(path)! + 'Newer playlist prose.\r\n';
                        s.texts.set(path, foreignOrder);
                    }
                }
                const text = s.texts.get(path)!;
                if (interrupted && replies.length === 2) {
                    if (path === s.list.path || path === added.path) readback.push({path, text});
                    if (path === s.last.path) peerReadback.push(text);
                }
                return text;
            });

            s.host.querySelector<HTMLButtonElement>('.is-add-titles')!.click();
            const row = () => document.querySelector<HTMLButtonElement>('.library-playlist-add .suggestion-item');
            await vi.waitFor(() => expect(row()?.textContent).toBe('Cedar'));
            row()!.click();
            if (expectConfirmation) {
                await vi.waitFor(() => expect(undoToast).toHaveBeenCalledExactlyOnceWith('Cedar → Archive', expect.any(Function)));
            } else {
                await vi.waitFor(() => expect(Notice.shown.at(-1)?.message).toContain("Couldn't change"));
            }
            const pair = [added.path, s.list.path];
            expect(interrupted).toBe(true);
            expect(replies.slice(0, 2).map(reply => reply.path)).toEqual(pair);
            if (fault !== 'late byte drift') {
                expect(readback.slice(0, 2)).toEqual([replies[1], replies[0]]);
            } else {
                expect(readback[0]).toEqual({path: s.list.path, text: foreignOrder});
            }

            if (expectConfirmation) {
                expect(gapReads).toBeGreaterThan(0);
                expect(s.writes.map(write => write.path)).toEqual(pair);
                const alphaAlias = hasImplicitMember ? 'Alpha' : 'Last';
                expect(s.texts.get(s.list.path)).toBe(work.replace(
                    '2. [[Library/Movies/Alpha|Last]]\r\n',
                    '2. [[Library/Movies/Alpha|' + alphaAlias + ']]\r\n3. [[Library/Movies/Cedar|Cedar]]\r\n',
                ));
                if (hasImplicitMember) {
                    expect(peerReadback.length).toBeGreaterThan(0);
                    expect(peerReadback.every(text => text === s.initial.get(s.last.path))).toBe(true);
                } else expect(peerReadback).toEqual([]);
                expect(parseYaml(s.texts.get(added.path)!.split('---')[1]).Playlists).toEqual([
                    '[[Keep this link]]', '[[Library/Movies/Playlists/Archive|Archive]]',
                ]);
                expect(Notice.shown).toEqual([]);
                await vi.mocked(undoToast).mock.calls[0][1]!();
                expect(s.writes.map(write => write.path)).toEqual([...pair, s.list.path, added.path]);
                expect(s.texts).toEqual(s.initial);
            } else {
                expect(vi.mocked(undoToast).mock.calls.map(([label]) => label)).not.toContain('Cedar → Archive');
                if (fault === 'conflicting cache') expect(gapReads).toBeGreaterThan(0);
                if (fault === 'late byte drift') {
                    // The foreign Items owner still lists Cedar. Preserve its bytes
                    // and the matching membership until an exact recovery is safe.
                    expect(s.writes.map(write => write.path)).toEqual(pair);
                    expect(s.texts.get(s.list.path)).toBe(foreignOrder);
                    expect(s.texts.get(added.path)).toBe(replies[0].text);
                } else {
                    expect(s.writes.map(write => write.path)).toEqual([...pair, s.list.path, added.path]);
                    expect(s.texts).toEqual(s.initial);
                }
            }
        });

    it('keeps the exact More trigger through identical post-Undo metadata and resolve events, then saves A to Z', async () => {
        const s = await paint(other, 2, work, true);
        s.handles[1].click();
        menu.get('Move to top')!();
        await vi.waitFor(() => expect(undoToast).toHaveBeenCalledOnce());
        await vi.mocked(undoToast).mock.calls[0][1]!();
        expect(s.texts).toEqual(s.initial);
        const source = await s.app.vault.read(s.list);
        const trigger = s.host.querySelector<HTMLButtonElement>('.library-header-more')!;
        trigger.focus();
        trigger.click();
        const pick = menu.get('A to Z')!;
        hides.mockClear();
        vi.useFakeTimers();
        try {
            s.emit('changed', s.list, source);
            s.emit('resolve', s.list);
            vi.advanceTimersByTime(201);
            expect(trigger.isConnected).toBe(true);
            expect(document.activeElement).toBe(trigger);
            expect(hides).not.toHaveBeenCalled();
        } finally {vi.useRealTimers();}
        pick();
        await vi.waitFor(() => expect(undoToast).toHaveBeenCalledTimes(2));
        expect(s.texts.get(s.list.path)).toContain('1. [[Cinema/Films/Alpha|Last]]');
        expect(Notice.shown).toEqual([]);
    });

    it.each(['A to Z', 'Move down', 'Remove from playlist'])('retires an open %s on a competing edit without replaying the selection', async action => {
        const s = await paint(other, 2, work, true);
        s.setActive(s.files.get(s.list.path) as Parameters<typeof s.setActive>[0]);
        const pick = s.open(action);
        const newer = s.texts.get(s.list.path)! + 'Other edit.';
        s.texts.set(s.list.path, newer);
        s.emit('changed', s.list, newer);
        expect(hides).toHaveBeenCalledOnce();
        expect(Notice.shown).toEqual([]);
        pick();
        await settled();
        expect(Notice.shown.map(n => n.message)).toEqual(['The playlist changed. Reopen it and try again.']);
        expect(s.writes).toHaveLength(0);
        expect(s.texts.get(s.list.path)).toBe(newer);
    });

    it.each(['same pane', 'navigated'] as const)('cancels a pending sort when the playlist changes · %s', async where => {
        const s = await paint(other, 2, work, true);
        s.setActive(s.files.get(s.list.path) as Parameters<typeof s.setActive>[0]);
        let release!: () => void;
        const pending = new Promise<void>(resolve => {release = resolve;});
        s.read.mockImplementationOnce(async path => {
            const before = s.texts.get(path)!;
            await pending;
            return before;
        });
        s.open('A to Z')();
        expect(s.read).toHaveBeenCalledWith(s.list.path);
        if (where === 'navigated') s.setActive(null);
        const newer = s.texts.get(s.list.path)! + 'Other edit.';
        s.texts.set(s.list.path, newer);
        s.emit('changed', s.list, newer);
        release();
        await settled();
        expect(Notice.shown.map(n => n.message)).toEqual(where === 'same pane' ? ['The playlist changed. Reopen it and try again.'] : []);
        expect(s.writes).toHaveLength(0);
        expect(s.texts.get(s.list.path)).toBe(newer);
    });

    it.each(['sort key','revision','identity','stamp'] as const)('retires More when the list source is unchanged but its %s changes',async change=>{
        const s = await paint(other, 2, work, true);
        s.more();
        if (change === 'sort key') {
            const get = s.app.metadataCache.getFileCache.bind(s.app.metadataCache);
            vi.spyOn(s.app.metadataCache,'getFileCache').mockImplementation(file=>file===s.first
                ? {frontmatter:{...get(file)?.frontmatter, Year: 2026}} : get(file));
        }
        if (change === 'revision') s.awayAndBack();
        if (change === 'identity') s.add(s.first.path,s.texts.get(s.first.path)!);
        if (change === 'stamp') s.first.stat.mtime++;
        vi.useFakeTimers();
        try {
            s.emit('resolve',s.list);
            vi.advanceTimersByTime(201);
            expect(hides).toHaveBeenCalledOnce();
            expect(Notice.shown).toEqual([]);
        } finally {vi.useRealTimers();}
    });

    it('keeps More for an empty custom page and omits sorting', async () => {
        const s = await paint(other, 0, work, true);
        s.more();
        expect([...menu.keys()]).toEqual(['Note', 'Mark playlist complete']);
        menu.get('Mark playlist complete')!();
        await vi.waitFor(() => expect(undoToast).toHaveBeenCalledOnce());
        expect(s.texts.get(s.list.path)).toContain('Playlist Completed: true');
        await vi.mocked(undoToast).mock.calls[0][1]!();
        expect(s.texts).toEqual(s.initial);
    });
    it('removes the only Movie from a custom page and refuses Undo over newer writing', async () => {
        const s = await paint(other, 1, work, true);
        expect(s.handles).toHaveLength(1);
        const run = s.open('Remove from playlist');
        expect([...menu.keys()]).toEqual(['Remove from playlist']);
        run();
        await vi.waitFor(() => expect(undoToast).toHaveBeenCalledOnce());
        expect(s.texts.get(s.first.path)).not.toContain('Playlists/Archive');
        const newer = s.texts.get(s.first.path) + 'New prose.';
        s.texts.set(s.first.path, newer);
        await expect(vi.mocked(undoToast).mock.calls[0][1]!()).rejects.toThrow();
        expect(s.texts.get(s.first.path)).toBe(newer);
    });
    it.each(actions)('supports custom Movie %s, exact Undo and no unrelated writes', async action => {
        const s = await paint(other, 2, work, true);
        s.open(action)();
        await vi.waitFor(() => expect(undoToast).toHaveBeenCalledOnce());
        const remove = action === 'Remove from playlist', path = remove ? s.first.path : s.list.path;
        expect(s.writes.map(write => write.path)).toEqual([path]);
        const text = s.texts.get(path)!;
        if (remove) {
            expect(text).not.toContain('Playlists/Archive');
            expect(text).toContain('[[Keep this link]]');
            expect(text).toContain('User Movie prose.');
        } else if (action === 'Mark playlist complete') expect(text).toContain('Playlist Completed: true');
        else expect(text).toContain('1. [[Cinema/Films/Alpha|Last]]\r\n2. [[Cinema/Films/Zulu|First]]');
        expect(s.texts.get(s.list.path)).toContain('## Notes\r\nUser prose.\r\n');
        s.selection.value = current(root, 5);
        await vi.mocked(undoToast).mock.calls[0][1]!();
        expect(s.texts).toEqual(s.initial);
    });
    it.each(actions)('refuses stale custom Movie %s after switching back', async action => {
        const s = await paint(other, 2, work, true), run = s.open(action);
        await settled();
        s.selection.value = current(root, 2);
        s.selection.value = current(other, 3);
        run();
        await settled();
        expect(s.writes).toEqual([]);
        expect(s.texts).toEqual(s.initial);
    });

    it('reopens a selected custom Work page with the complete action set', async () => {
        const s = await paint(other, 2, work, true);
        const eligible = () => isSelectedWorkPage(s.app, s.list, () => s.selection.value);
        expect(eligible()).toBe(true);
        s.scope.unload();
        s.host.empty();
        const reopened = new Component();
        scopes.push(reopened);
        reopened.load();
        await mountPageHeader(s.host, s.list, reopened, s.deps);
        expect(s.host.querySelectorAll('.library-playlist-handle')).toHaveLength(2);
        s.more();
        expect([...menu.keys()]).toEqual(expect.arrayContaining(['A to Z', 'Mark playlist complete', 'Note', 'Copy as list', 'Copy with grades']));
        s.host.querySelector<HTMLButtonElement>('.is-following')!.click();
        expect(s.follow).toHaveBeenCalledWith(s.list.path, 'following', true);
        const added = s.add(other + '/Cedar.md', '---\nType: Movie\nTitle: Cedar\n---\n');
        s.initial.set(added.path, s.texts.get(added.path)!);
        s.host.querySelector<HTMLButtonElement>('.is-add-titles')!.click();
        const row = () => document.querySelector<HTMLButtonElement>('.library-playlist-add .suggestion-item');
        await vi.waitFor(() => expect(row()?.textContent).toBe('Cedar'));
        row()!.click();
        await vi.waitFor(() => expect(s.writes.map(w => w.path)).toEqual([added.path, s.list.path]));
        s.selection.value = current(root, 2);
        expect(eligible()).toBe(false);
    });

    it('refuses a pre-write Work playlist cache gap after the rendered Add picker opens', async () => {
        const s = await paint(root);
        const original = title('Cedar', 2003).replace('  - "[[Library/Movies/Playlists/Archive|Archive]]"\r\n', '');
        const added = s.add(root + '/Cedar.md', original);
        s.initial.set(added.path, original);
        const process = vi.spyOn(s.app.vault, 'process');
        s.host.querySelector<HTMLButtonElement>('.is-add-titles')!.click();
        const row = () => document.querySelector<HTMLButtonElement>('.library-playlist-add .suggestion-item');
        await vi.waitFor(() => expect(row()?.textContent).toBe('Cedar'));

        const cache = s.app.metadataCache.getFileCache.bind(s.app.metadataCache);
        const missingCache = vi.spyOn(s.app.metadataCache, 'getFileCache').mockImplementation(file =>
            file === s.list ? null : cache(file));
        row()!.click();
        await vi.waitFor(() => expect(Notice.shown.at(-1)?.message).toBe('The collection changed. Reopen the playlist and try again.'));
        expect(missingCache).toHaveBeenCalledWith(s.list);
        expect(process).not.toHaveBeenCalled();
        expect(s.writes).toEqual([]);
        expect(s.texts).toEqual(s.initial);
        expect(undoToast).not.toHaveBeenCalled();
        missingCache.mockRestore();
        s.emit('changed', s.list);
        await vi.waitFor(() => expect(s.host.querySelector('.is-add-titles')).toBeTruthy());
        s.host.querySelector<HTMLButtonElement>('.is-add-titles')!.click();
        await vi.waitFor(() => expect(row()?.textContent).toBe('Cedar'));
        row()!.click();
        await vi.waitFor(() => expect(s.writes.map(write => write.path)).toEqual([added.path, s.list.path]));
    });

    it.each([other, 'Missing'])('restores navigation and Copy only after reconnecting from %s', async path => {
        const writeText = vi.fn(async () => {});
        const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
        Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
        try {
            const owned = work.replace('Type: Playlist', 'Type: Playlist\r\nPlaylist Kind: Curated\r\nMedia Type: movie\r\nPlaylist Source Folder: Library/Movies');
            const s = await paint(path, 2, owned);
            expect(s.host.querySelector('[role=status]')?.textContent).toContain('Select Library/Movies');
            expect(s.host.querySelector('.library-header-more,.library-header-primary,.library-playlist-link,.library-header-facts,.is-add-titles')).toBeNull();
            expect(s.handles).toHaveLength(0);
            expect(s.read).not.toHaveBeenCalled();
            s.selection.value = current(root, 2);
            s.emit('changed', s.list);
            await vi.waitFor(() => expect(s.host.querySelector('.is-add-titles')).toBeTruthy());
            expect(s.host.querySelector('[role=status]')).toBeNull();
            s.more();
            expect([...menu.keys()]).toEqual(expect.arrayContaining(['Copy as list', 'Copy with grades']));
            s.host.querySelector<HTMLAnchorElement>('.library-playlist-link')!.click();
            expect(s.opened[0].file).toBe(s.first);
            s.host.querySelector<HTMLButtonElement>('.library-header-primary')!.click();
            expect(s.quickSheet).toHaveBeenCalledWith(s.first);
            menu.get('Copy as list')!();
            expect(writeText).toHaveBeenCalledExactlyOnceWith('Zulu (2001)\nAlpha (2002)');
            expect(s.writes).toEqual([]);
        } finally {
            if (previous) Object.defineProperty(navigator, 'clipboard', previous);
            else Reflect.deleteProperty(navigator, 'clipboard');
        }
    });
    it('omits an empty More menu on a displaced empty playlist', async () => {
        const s = await paint(other, 0);
        expect(s.host.querySelector('.library-header-more')).toBeNull();
        expect(s.host.querySelector('.library-header-primary')).toBeNull();
    });
    for (const selected of [undefined, root]) it.each(actions)('allows %s and exact Undo with ' + (selected ?? 'defaults'), async action => {
        const s = await paint(selected);
        const replace = vi.spyOn(ProductionEdits.prototype, 'replace');
        expect(s.read).not.toHaveBeenCalled();
        s.open(action)();
        await vi.waitFor(() => expect(undoToast).toHaveBeenCalledOnce());
        expect(replace).toHaveBeenCalledOnce();
        const options = replace.mock.calls[0][3];
        if (action === 'A to Z' || action === 'Move down') expect(options?.verifyPublished).toBeTypeOf('function');
        else expect(options).not.toHaveProperty('verifyPublished');
        const remove = action === 'Remove from playlist', path = remove ? s.first.path : s.list.path;
        expect(s.writes.map(write => write.path)).toEqual([path]);
        const text = s.texts.get(path)!;
        if (remove) {
            expect(text).not.toContain('Playlists/Archive');
            expect(text).toContain('[[Keep this link]]');
            expect(text).toContain('User Movie prose.');
            expect(s.texts.get(s.list.path)).toBe(work);
        } else if (action === 'Mark playlist complete') expect(text).toContain('Playlist Completed: true');
        else expect(text).toContain('1. [[Library/Movies/Alpha|Last]]\r\n2. [[Library/Movies/Zulu|First]]');
        expect(s.texts.get(s.list.path)).toContain('## Notes\r\nUser prose.\r\n');
        s.selection.value = current(other, 5);
        await vi.mocked(undoToast).mock.calls[0][1]!();
        expect(s.texts).toEqual(s.initial);
    });
    for (const change of ['switch away and back', 'replace root', 'replace playlist folder', 'replace playlist', 'change prose', 'retype', 'conflict', 'preview'] as const) {
        it.each(actions)('refuses a retained %s after an invisible playlist change · ' + change, async action => {
            const s = await paint(), run = s.open(action);
            await settled();
            if (change === 'switch away and back') s.awayAndBack();
            if (change === 'replace root') s.files.set(root, new TFolder(root));
            if (change === 'replace playlist folder') s.files.set(folder, new TFolder(folder));
            if (change === 'replace playlist') s.addFile(s.list.path, work);
            if (change === 'change prose') s.texts.set(s.list.path, work + 'Newer prose.\r\n');
            if (change === 'retype') s.texts.set(s.list.path, work.replace('Type: Playlist', 'Type: Article'));
            if (change === 'conflict') s.texts.set(s.list.path, work.replace('Type: Playlist', 'Type: Playlist\r\ntype: movie'));
            if (change === 'preview') s.texts.set(s.list.path, work.replace('Type: Playlist', 'Type: Playlist\r\njack_preview_of: Private'));
            const before = new Map(s.texts);
            run();
            await settled();
            expect(s.texts).toEqual(before);
            expect(s.writes).toEqual([]);
            expect(undoToast).not.toHaveBeenCalled();
        });
    }
    it.each(['removed', 'conflict', 'detached parent'] as const)('refuses stale members in the rendered A to Z action · %s', async change => {
        const s = await paint(root), path = s.first.path;
        if (change === 'detached parent') Object.assign(s.first, {parent: new TFolder(root)});
        if (change === 'removed') s.texts.set(path, s.initial.get(path)!.replace('Playlists:', 'Reference:'));
        if (change === 'conflict') s.texts.set(path, s.initial.get(path)!.replace('Type: Movie', 'Type: Movie\r\ntype: game'));
        const before = new Map(s.texts);
        s.open('A to Z')();
        await settled();
        expect(s.texts).toEqual(before);
        expect(s.writes).toEqual([]);
        expect(undoToast).not.toHaveBeenCalled();
    });
    it('restores A to Z without a receipt after a silent title change inside the Movie order process', async () => {
        const s = await paint(root, 2, implicit), process = s.app.vault.process.bind(s.app.vault);
        const actual = s.initial.get(s.last.path)!.replace('Playlists:', 'Reference:');
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce((file, update) => {
            s.texts.set(s.last.path, actual);
            return process(file, update);
        });
        s.open('A to Z')();
        await settled();
        expect(s.texts.get(s.last.path)).toBe(actual);
        expect(s.writes.map(write => write.path)).toEqual([s.list.path, s.list.path]);
        expect(s.writes[0].content).toContain('1. [[Library/Movies/Alpha|Alpha]]');
        expect(s.texts.get(s.list.path)).toBe(implicit);
        expect(s.texts.get(s.first.path)).toBe(s.initial.get(s.first.path));
        expect(undoToast).not.toHaveBeenCalled();
        expect(Notice.shown.at(-1)?.message).toContain(s.list.path);
    });
    it.each(['changed playlist', 'lost reply'] as const)('keeps foreign or unacknowledged A to Z bytes after a silent member change · %s', async interruption => {
        const s = await paint(root, 2, implicit), process = s.app.vault.process.bind(s.app.vault);
        const retain = vi.spyOn(recoveryJournal(s.app), 'retainRollback');
        const actual = s.initial.get(s.last.path)!.replace('Playlists:', 'Reference:');
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce(async (file, update) => {
            const written = await process(file, update);
            s.texts.set(s.last.path, actual);
            if (interruption === 'lost reply') throw new Error('Lost the reply');
            s.texts.set(s.list.path, written + 'Newer prose.');
            return written;
        });
        s.open('A to Z')();
        await settled();
        expect(s.writes.map(write => write.path)).toEqual([s.list.path]);
        expect(s.texts.get(s.last.path)).toBe(actual);
        expect(s.texts.get(s.list.path)).toBe(s.writes[0].content + (interruption === 'lost reply' ? '' : 'Newer prose.'));
        expect(vi.mocked(undoToast).mock.calls.map(([label]) => label)).toEqual(interruption === 'lost reply' ? []
            : ['Library: newer edits prevent Undo · ' + s.list.path]);
        if (interruption === 'lost reply') expect(retain).not.toHaveBeenCalled();
        else expect(retain).toHaveBeenCalledExactlyOnceWith([{file: s.list, path: s.list.path, exactText: true,
            before: implicit, after: s.writes[0].content}]);
        expect(Notice.shown.at(-1)?.message).toContain(s.list.path);
    });
    it.each(['during save', 'during verification'] as const)('stays silent after plugin unload %s with an acknowledged order', async timing => {
        const s = await paint(root, 2, implicit), process = s.app.vault.process.bind(s.app.vault);
        const retain = vi.spyOn(recoveryJournal(s.app), 'retainRollback');
        let unloaded = false;
        const unload = () => {unloaded = true; ProductionEdits.dispose(s.app);};
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce(async (file, update) => {
            const result = await process(file, update);
            if (timing === 'during save') unload();
            return result;
        });
        const afterUnload: string[] = [];
        s.read.mockImplementation(async path => {
            if (unloaded) afterUnload.push(path);
            if (s.writes.length && timing === 'during verification' && !unloaded) {
                unload();
                throw new Error('Late read failure');
            }
            return s.texts.get(path)!;
        });
        s.open('A to Z')();
        await settled();
        expect(unloaded).toBe(true);
        expect(afterUnload).toEqual([]);
        expect(retain).not.toHaveBeenCalled();
        expect(s.writes.map(write => write.path)).toEqual([s.list.path]);
        expect(s.texts.get(s.list.path)).toBe(s.writes[0].content);
        expect(undoToast).not.toHaveBeenCalled();
        expect(Notice.shown).toEqual([]);
    });
    it('rolls back the acknowledged order if the Movie selection changes and returns during review', async () => {
        const s = await paint(root, 2, implicit);
        let switched = false;
        s.read.mockImplementation(async path => {
            if (s.writes.length && path === s.last.path) {s.awayAndBack(); switched = true;}
            return s.texts.get(path)!;
        });
        s.open('A to Z')();
        await settled();
        expect(switched).toBe(true);
        expect(s.writes.map(write => write.path)).toEqual([s.list.path, s.list.path]);
        expect(s.texts).toEqual(s.initial);
        expect(undoToast).not.toHaveBeenCalled();
    });
    it('waits for the last A to Z review, tolerates its own redraw, and never repeats review on Undo', async () => {
        const s = await paint(root, 2, implicit), process = s.app.vault.process.bind(s.app.vault);
        let resume: (() => void) | undefined;
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce(async (file, update) => {
            const result = await process(file, update);
            file.stat.mtime++;
            file.stat.size = result.length;
            s.scope.unload();
            return result;
        });
        s.read.mockImplementation(async path => {
            if (path === s.last.path && s.writes.length && !resume) await new Promise<void>(resolve => {resume = resolve;});
            return s.texts.get(path)!;
        });
        s.open('A to Z')();
        await settled();
        expect(resume).toBeDefined();
        expect(undoToast).not.toHaveBeenCalled();
        resume!();
        await vi.waitFor(() => expect(undoToast).toHaveBeenCalledOnce());
        expect(s.writes.map(write => write.path)).toEqual([s.list.path]);
        s.selection.value = current(other, 3);
        const edited = s.initial.get(s.last.path)! + 'Newer Movie prose.';
        s.texts.set(s.last.path, edited);
        s.read.mockClear();
        await vi.mocked(undoToast).mock.calls[0][1]!();
        expect(s.read.mock.calls.every(([path]) => path === s.list.path)).toBe(true);
        expect(s.texts.get(s.list.path)).toBe(implicit);
        expect(s.texts.get(s.last.path)).toBe(edited);
        expect(undoToast).toHaveBeenCalledOnce();
    });
    it.each(actions)('rechecks the selected revision inside the %s mutation', async action => {
        const s = await paint(root), process = s.app.vault.process.bind(s.app.vault);
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            s.awayAndBack();
            return process(file, edit);
        });
        s.open(action)();
        await settled();
        expect(s.texts).toEqual(s.initial);
        expect(s.writes).toEqual([]);
        expect(undoToast).not.toHaveBeenCalled();
    });
    it.each(['retyped', 'alias', 'identity', 'replaced', 'new prose'] as const)('preserves a changed Movie on Remove · %s', async change => {
        const s = await paint(), run = s.open('Remove from playlist');
        await settled();
        const path = s.first.path;
        if (change === 'replaced') s.addFile(path, s.initial.get(path)!);
        if (change === 'retyped') s.texts.set(path, title('Zulu', 2001).replace('Type: Movie', 'Type: Article'));
        if (change === 'alias') s.texts.set(path, title('Zulu', 2001).replace('Type: Movie', 'Type: Movie\r\ntype: podcast'));
        if (change === 'identity') s.first.stat.mtime++;
        if (change === 'new prose') s.texts.set(path, title('Zulu', 2001) + 'Later.');
        const before = new Map(s.texts);
        run();
        await settled();
        expect(s.texts).toEqual(before);
        expect(s.writes).toEqual([]);
        expect(undoToast).not.toHaveBeenCalled();
    });
});

describe('retained playlist actions and receipts', () => {
    it.each(['unchanged', 'folder', 'retyped'] as const)('rechecks the Note handoff · %s', async mode => {
        const s = await paint();
        const more = s.host.querySelector<HTMLButtonElement>('button.library-header-more');
        expect(more).toBeInstanceOf(HTMLButtonElement);
        vi.stubGlobal('activeWindow', window);
        vi.stubGlobal('activeDocument', document);
        const note = s.open('Note');
        await settled();
        if (mode === 'folder') s.awayAndBack();
        if (mode === 'retyped') s.texts.set(s.list.path, work.replace('Type: Playlist', 'Type: Article'));
        note();
        await settled();
        if (mode === 'unchanged') expect(s.noteControls).toHaveBeenCalledExactlyOnceWith(s.list, 'note', more);
        else expect(s.noteControls).not.toHaveBeenCalled();
    });
    it.each(['valid', 'retained', 'raw', 'refresh'] as const)('holds the drag opening through pointer release · %s', async mode => {
        const s = await paint(root);
        vi.stubGlobal('matchMedia', () => ({matches: true}));
        const rows = [...s.host.querySelectorAll<HTMLElement>('.library-playlist-row')];
        rows.forEach((row, index) => {
            row.setCssProps = props => {for (const [key, value] of Object.entries(props)) row.style.setProperty(key, value);};
            vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({top: index * 60, bottom: (index + 1) * 60, height: 60} as DOMRect);
        });
        const pointer = (target: EventTarget, type: string, y: number) => {
            const event = new Event(type, {bubbles: true, cancelable: true});
            Object.assign(event, {pointerId: 1, pointerType: 'mouse', button: 0, clientX: 10, clientY: y});
            target.dispatchEvent(event);
        };
        pointer(s.handles[0], 'pointerdown', 30);
        pointer(window, 'pointermove', 90);
        await settled();
        if (mode === 'retained') s.awayAndBack();
        if (mode === 'raw') s.texts.set(s.list.path, work + 'Another owner.');
        if (mode === 'refresh') s.list.stat.mtime++;
        const before = new Map(s.texts);
        pointer(window, 'pointerup', 90);
        await settled();
        if (mode === 'valid') {
            expect(s.texts.get(s.list.path)).toContain('1. [[Library/Movies/Alpha|Last]]');
            expect(undoToast).toHaveBeenCalledOnce();
            await vi.mocked(undoToast).mock.calls[0][1]!();
        } else expect(s.writes).toEqual([]);
        expect(s.texts).toEqual(before);
    });
    it.each(['A to Z', 'Move down'])('does not retarget %s to a replacement at a listed path', async action => {
        const s = await paint(), run = s.open(action);
        s.addFile(s.last.path, s.texts.get(s.last.path)!);
        run();
        await settled();
        expect(s.writes).toEqual([]);
    });
    it.each(actions)('never claims a lost %s reply or recommends a blind retry', async action => {
        const s = await paint(), process = s.app.vault.process.bind(s.app.vault);
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            await process(file, edit);
            throw Error('reply lost');
        });
        s.open(action)();
        await settled();
        expect(s.writes).toHaveLength(1);
        expect(undoToast).not.toHaveBeenCalled();
        expect(Notice.shown.at(-1)?.message).toContain(s.writes[0].path);
        expect(Notice.shown.at(-1)?.message).not.toMatch(/try again/iu);
    });
    it.each(actions)('preserves later writing on %s Undo', async action => {
        const s = await paint();
        s.open(action)();
        await vi.waitFor(() => expect(undoToast).toHaveBeenCalledOnce());
        const path = s.writes[0].path, changed = s.texts.get(path) + 'Newer writing.';
        s.texts.set(path, changed);
        const undo = vi.mocked(undoToast).mock.calls[0][1]!;
        await expect(Promise.resolve(undo())).rejects.toThrow();
        expect(s.texts.get(path)).toBe(changed);
        expect(s.writes).toHaveLength(1);
    });
    it('rechecks the playlist during the exact Movie removal', async () => {
        const s = await paint(), process = s.app.vault.process.bind(s.app.vault);
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            s.emit('modify', s.list);
            return process(file, edit);
        });
        s.open('Remove from playlist')();
        await settled();
        expect(s.writes).toEqual([]);
        expect(s.texts).toEqual(s.initial);
    });
});

describe('authored Playlists on the Movie Remove route', () => {
    it.each(['{source: keep}', '["[[Other]]"]', '42', 'false', 'null'])(
        'rejects an additional %s entry despite a valid cached membership', async entry => {
            const s = await paint(), path = s.first.path;
            const original = s.texts.get(path)!.replace('  - "[[Keep this link]]"', '  - ' + entry);
            s.texts.set(path, original);
            s.open('Remove from playlist')();
            await settled();
            expect(s.texts.get(path)).toBe(original);
            expect(s.writes).toEqual([]);
            expect(undoToast).not.toHaveBeenCalled();
        });
    it('removes only matching destinations and restores exact bytes on Undo', async () => {
        const s = await paint(), path = s.first.path, keep = ['  [[Unresolved|Archive]]  ', '[[Other|Archive]]', '', '  ', '[[Other|Archive]]'];
        const authored = s.texts.get(path)!.replace('  - "[[Keep this link]]"', [
            '  - "  [[Library/Movies/Playlists/Archive|Another alias]]  "',
            ...keep.map(link => '  - ' + JSON.stringify(link)), 'aliases: ["My alias"] # unchanged',
        ].join('\r\n'));
        s.texts.set(path, authored);
        s.open('Remove from playlist')();
        await vi.waitFor(() => expect(undoToast).toHaveBeenCalledOnce());
        const text = s.texts.get(path)!;
        expect(parseYaml(text.split('---')[1]).Playlists).toEqual(keep);
        expect(text).toContain('aliases: ["My alias"] # unchanged\r\n');
        await vi.mocked(undoToast).mock.calls[0][1]!();
        expect(s.texts.get(path)).toBe(authored);
        expect(s.texts.get(s.list.path)).toBe(work);
    });
});
