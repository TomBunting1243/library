import {bindDocumentDefaults} from '../src/document-defaults';
import {Component, type TFile} from 'obsidian';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import type {MediaFolderRevision} from '../src/media-folders';
import {ModuleLoader} from '../src/module-loader';
import {createPageCore} from '../src/page-core';
import {mountPageHeader, type HeaderActions, type HeaderDeps} from '../src/page-header';
import {createPageModel} from '../src/page-model';
import {BookProductionBridge} from '../src/production-bridge-book';
import {ProductionEdits} from '../src/production-edits';
import {clearRecentChanges, recentChanges, undoRecent} from '../src/undo-toast';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

// Only the host menu and notification need a clickable DOM in the desktop mock.
vi.mock('obsidian', async importOriginal => {
    class MenuItem {
        button = document.createElement('button');
        setTitle(text: string) {this.button.textContent = text; return this;}
        setChecked(value: boolean) {this.button.setAttribute('aria-checked', String(value)); return this;}
        onClick(fn: () => void) {this.button.addEventListener('click', fn); return this;}
    }
    class Menu {
        container = document.createElement('menu');
        addItem(build: (item: MenuItem) => void) {
            const item = new MenuItem();
            build(item);
            this.container.append(item.button);
            item.button.addEventListener('click', () => this.container.remove());
        }
        addSeparator() {}
        showAtPosition() {document.body.append(this.container);}
    }
    class Notice {
        containerEl = document.body.appendChild(document.createElement('div'));
        messageEl = this.containerEl.appendChild(document.createElement('div'));
        hide() {this.containerEl.remove();}
    }
    return {...await importOriginal<typeof import('./obsidian-mock')>(), Menu, Notice};
});

const legacy = 'Library/Books', chosen = 'Reading shelf/Books';
const before = (...grades: string[]) => [
    '\uFEFF---', 'Type: Book', 'Title: Tide tables', 'Status: Completed', ...grades,
    'Favorite: true', 'custom: "kept" # exact', 'source:', '  rating: 4', 'Date Started: 2026-03-04',
    'Date Completed: 2026-04-15', 'TimesCompleted: 2', 'Rereads: [2026-04-15, 2025-03-15]', '---',
    '## Review', '', 'My words.  ', '', '### Rereads', '| Date | Grade | Notes |', '| --- | --- | --- |',
    '| 2026-04-15 | A | Left \\| right |', '| 2025-03-15 | B | First read |', '', '## Notes', 'rating: mine', '',
].join('\r\n');
const scopes: Component[] = [];
beforeEach(() => {
    installObsidianDom();
    vi.stubGlobal('createSvg', () => Object.assign(document.createElement('svg'), {createSvg: () => document.createElement('path')}));
});
afterEach(() => {
    for (const scope of scopes.splice(0)) scope.unload();
    clearRecentChanges();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

function setup(root: string, initial: string) {
    const h = createMockApp();
    for (const folder of [legacy, chosen]) h.files.set(folder, new TFolder(folder));
    const target = h.addFile(root + '/Tide tables.md', initial);
    const decoy = h.addFile((root === legacy ? chosen : legacy) + '/Tide tables.md', initial);
    h.setActive(target);
    Object.assign(h.raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (name: string) => {
            const entry = h.files.get(name);
            return entry instanceof TFolder ? entry : null;
        },
        readBinary: async (file: TFile) => new TextEncoder().encode(await h.raw.vault.adapter.read(file.path)).buffer,
    });
    h.raw.metadataCache.getFileCache = file => ({frontmatter: splitMediaFrontmatter(h.texts.get(file.path)!).fm});
    let revision = 1;
    const readSelection = (): MediaFolderRevision => ({selection: root === legacy ? undefined : {version: 1, paths: {book: root}}, revision});
    const {app} = h, file = app.vault.getFileByPath(target.path)!;
    const bridge = new BookProductionBridge({
        app, edits: new ProductionEdits(app), kindOf: () => 'book', typed: () => true,
        bookFolder: {readSelection, alive: () => true}, openLibrary: {search: vi.fn(), details: vi.fn(), document: vi.fn(), isbn: vi.fn()},
        finishSheet: vi.fn(), progressSheet: vi.fn(),
    });
    const actions = bridge.actions({} as HeaderActions, file);
    const bytes = () => h.texts.get(target.path)!;
    const header = async () => {
        const rootEl = document.body.createDiv(), scope = new Component();
        scope.load(); scopes.push(scope);
        const core = createPageCore(app, new ModuleLoader(app), () => true);
        const pages = createPageModel(app, core);
        await mountPageHeader(rootEl, file, scope, {app, pages: async () => pages, actions,
            images: {display: () => null}} as unknown as HeaderDeps);
        return rootEl.querySelector<HTMLButtonElement>('.library-header-chip.is-grade')!;
    };
    const choose = async (label: string) => {
        const chip = await header();
        expect(chip.hidden).toBe(false);
        chip.click();
        const option = [...document.querySelectorAll<HTMLButtonElement>('menu button')].find(b => b.textContent === label);
        expect(option).toBeDefined();
        expect(h.writes).toHaveLength(0);
        option!.click();
        await vi.waitFor(() => expect(chip.dataset.busy).toBeUndefined());
        return chip;
    };
    const undo = async () => {
        expect(h.writes.map(w => w.path)).toEqual([file.path]);
        expect(recentChanges()).toHaveLength(1);
        const button = document.querySelector<HTMLButtonElement>('.library-toast-action')!;
        expect(button.textContent).toBe('Undo');
        button.click();
        await vi.waitFor(() => expect(recentChanges()).toHaveLength(0));
        expect(bytes()).toBe(initial);
        expect(h.texts.get(decoy.path)).toBe(initial);
    };
    return {...h, file, actions, bytes, header, choose, undo, changeFolder: () => {revision++;}};
}

describe.each([legacy, chosen])('Book header grade in %s', root => {
    it('saves a portable grade on the selected Book without changing the older reread log or same-name Book', async () => {
        const f = setup(root, before('rating: B'));
        bindDocumentDefaults(f.app, () => undefined, () => true);
        await f.actions.rate(f.file, 'C+');
        expect(f.bytes()).toBe(before('rating: C+').replace('## Review', '## Grade\r\n\r\n**C+** <!-- library-grade:v1 -->\r\n\r\n## Review'));
        await f.undo();
    });
    it.each([
        ['canonical', ['Rating: "B+"'], 'B+'],
        ['lowercase', ['rating: "B+"'], 'B+'],
        ['shadowed', ['Rating: "B+"', 'rating: C'], 'B+'],
    ] as const)('clears a %s title grade through the menu and restores exact bytes on Undo', async (_name, fields, prior) => {
        const f = setup(root, before(...fields));
        const chip = await f.choose('Clear grade');
        expect(chip.textContent).toBe('Grade');
        // The optimistic label alone can hide a surviving alias until reload.
        const reloaded = setup(root, f.bytes());
        expect((await reloaded.header()).textContent).toBe('Grade');
        expect(f.bytes()).toBe(before());
        await f.undo();
        expect((await f.header()).textContent).toBe(prior);
    });

    it('rejects a changed lowercase grade after the actual menu opened', async () => {
        const f = setup(root, before('rating: B'));
        const chip = await f.header();
        chip.click();
        const clear = [...document.querySelectorAll<HTMLButtonElement>('menu button')].find(button => button.textContent === 'Clear grade')!;
        const later = before('rating: A');
        f.texts.set(f.file.path, later);
        clear.click();
        await vi.waitFor(() => expect(chip.dataset.busy).toBeUndefined());
        expect(f.bytes()).toBe(later);
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toHaveLength(0);
    });
    it('sets a nonblank grade through the same menu and preserves unrelated bytes', async () => {
        const f = setup(root, before('Rating: "B+"', 'rating: C'));
        await f.choose('A');
        expect(f.bytes()).toBe(before('Rating: A', 'rating: C'));
        expect((await f.header()).textContent).toBe('A');
        await f.undo();
    });
});

it.each(['file', 'bytes', 'folder'])('refuses a stale %s during Clear grade', async stale => {
    const original = before('Rating: B', 'rating: C'), f = setup(chosen, original);
    const process = f.app.vault.process.bind(f.app.vault);
    vi.spyOn(f.app.vault, 'process').mockImplementationOnce((file, edit) => {
        if (stale === 'file') f.addFile(file.path, original);
        if (stale === 'bytes') f.texts.set(file.path, original + 'Later note.\r\n');
        if (stale === 'folder') f.changeFolder();
        return process(file, edit);
    });
    await expect(f.actions.rate(f.file, undefined)).rejects.toThrow(/changed|replaced/u);
    expect(f.bytes()).toBe(stale === 'bytes' ? original + 'Later note.\r\n' : original);
    expect(f.writes).toHaveLength(0);
    expect(recentChanges()).toHaveLength(0);
});

it('does not overwrite later work when Undo is stale', async () => {
    const f = setup(chosen, before('Rating: B', 'rating: C'));
    await f.choose('Clear grade');
    const newer = f.bytes() + 'Later note.\r\n';
    f.texts.set(f.file.path, newer);
    await undoRecent(recentChanges()[0].id);
    expect(f.bytes()).toBe(newer);
    expect(f.writes).toHaveLength(1);
});
