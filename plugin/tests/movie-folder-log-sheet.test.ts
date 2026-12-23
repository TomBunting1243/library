import {readFileSync} from 'node:fs';
import {bindTestProviders} from './add-provider-fixture';
import {bindFinishDateDefault} from '../src/finish-date-default';
import {prepareCreationSync} from '../src/media-creation-core';
import {discardDraft} from './discard-draft';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import moment from 'moment';
import * as finishSheet from '../src/finish-sheet';
import {LibraryIndex} from '../src/lens-index';
import {registerLibraryMediaCommands} from '../src/library-media-commands';
import {MediaCommandController} from '../src/media-commands';
import {captureMovieCreationScope} from '../src/media-folders';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {GRADES} from '../src/media-lens-schemas';
import {openMovieFolderLog} from '../src/movie-folder-log';
import {openMovieFolderLogSheet} from '../src/movie-folder-log-sheet';
import type LibraryPlugin from '../src/main';
import {mountPageHeader, type HeaderDeps} from '../src/page-header';
import {ProductionEdits} from '../src/production-edits';
import {captureTitleDisplay, displayHeader} from '../src/scoped-title-display';
import {parseHistory} from '../src/movie-rewatch';
import {TemplaterCompat, type MomentFactory} from '../src/templater-compat';
import {clearRecentChanges, recentChanges} from '../src/undo-toast';
import {watchDates} from '../src/watch-dates';
import {createMockApp, installObsidianDom, TFile, TFolder} from './obsidian-mock';

// Only the Obsidian host is simulated. The picker, MobileModal, finishModal,
// quick dates, toast, scoped index and both Movie writers run their normal code.
const notices = vi.hoisted(() => vi.fn());
vi.mock('obsidian', async importOriginal => {
    const host = await importOriginal<typeof import('./obsidian-mock')>();
    class Text extends host.TextComponent {
        onChanged() {this.inputEl.dispatchEvent(new Event('input', {bubbles: true}));}
    }
    class Setting {
        settingEl: HTMLElement;
        controlEl: HTMLElement;
        constructor(parent: HTMLElement) {
            this.settingEl = parent.createDiv('setting-item');
            this.controlEl = this.settingEl.createDiv('setting-item-control');
        }
        setName(text: string) {this.settingEl.dataset.field = text; return this;}
        setClass(cls: string) {this.settingEl.addClass(cls); return this;}
        setDesc(text: string) {this.settingEl.createDiv({text}); return this;}
        addText(build: (t: Text) => void) {build(new Text(this.controlEl)); return this;}
        addDropdown(build: (d: InstanceType<typeof host.DropdownComponent>) => void) {build(new host.DropdownComponent(this.controlEl)); return this;}
        addTextArea(build: (a: InstanceType<typeof host.TextAreaComponent>) => void) {build(new host.TextAreaComponent(this.controlEl)); return this;}
        setDisabled(on: boolean) {
            for (const control of this.controlEl.querySelectorAll<HTMLInputElement>('input, textarea, select')) control.disabled = on;
            return this;
        }
    }
    class SettingGroup {
        constructor(readonly parent: HTMLElement) {}
        addSetting(build: (s: Setting) => void) {build(new Setting(this.parent)); return this;}
    }
    class Modal {
        containerEl = document.createElement('div');
        modalEl = this.containerEl.createDiv('modal');
        titleEl = this.modalEl.createDiv('modal-title');
        contentEl = this.modalEl.createDiv('modal-content');
        constructor(readonly app: obsidian.App) {}
        setTitle(text: string) {this.titleEl.setText(text); return this;}
        open() {
            document.body.append(this.containerEl);
            this.modalEl.createEl('button', {cls: 'modal-close-button', text: 'Close'}).onclick = () => this.close();
            this.modalEl.addEventListener('keydown', e => {if (e.key === 'Escape') this.close();});
            this.onOpen();
        }
        close() {this.onClose(); this.containerEl.remove();}
        onOpen() {}
        onClose() {}
    }
    class Notice {
        containerEl = document.body.createDiv('notice');
        messageEl = this.containerEl.createDiv('notice-message');
        constructor(content: string | DocumentFragment) {notices(content); this.messageEl.append(content);}
        hide() {this.containerEl.remove();}
    }
    return {...host, Modal, Notice, Setting, SettingGroup, TextComponent: Text};
});

const root = 'Cinema/Features', other = 'Cinema/Elsewhere', today = '2026-12-11';
const title = 'Who’s "There": A / B? #3', quick = 'Recommended by Jo.';
const authored = '\uFEFF---\r\nType: movie\r\nTitle: Harbour\r\nStatus: Queue\r\nQueue Position: 3\r\nQuick Note: Keep me\r\n' +
    'Custom: 9 # mine\r\n---\r\n## Review\r\n\r\nAuthored prose [[Never read]]\r\n\r\n## Notes\r\n\r\nKeep the ending.  ';
const cleanup: Array<() => void> = [];
const forbidden = vi.fn(() => {throw new Error('Unexpected provider, key or network access');});
beforeEach(() => {
    installObsidianDom();
    vi.useFakeTimers({toFake: ['Date']});
    vi.setSystemTime(new Date(2026, 11, 11, 23, 45));
    vi.stubGlobal('fetch', forbidden);
    vi.stubGlobal('requestUrl', forbidden);
    notices.mockClear();
    forbidden.mockClear();
});
afterEach(() => {
    clearRecentChanges();
    while (cleanup.length) cleanup.pop()!();
    document.body.classList.remove('is-mobile');
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    expect(forbidden).not.toHaveBeenCalled();
});

const get = <T extends HTMLElement = HTMLButtonElement>(selector: string) => {
    const result = document.querySelector<T>(selector);
    if (!result) throw new Error('Missing control ' + selector);
    return result;
};
const change = (control: HTMLTextAreaElement | HTMLInputElement | HTMLSelectElement, value: string) => {
    control.value = value;
    control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input', {bubbles: true}));
};
function vault() {
    const m = createMockApp();
    for (const folder of [root, other, 'Library/Movies']) m.files.set(folder, new TFolder(folder));
    const attach = (file: TFile) => {file.parent!.children.push(file); return file as unknown as obsidian.TFile;};
    const create = m.raw.vault.create;
    const read = vi.fn(async (file: obsidian.TFile) => new TextEncoder().encode(await m.raw.vault.adapter.read(file.path)).buffer);
    Object.assign(m.raw, {secretStorage: {getSecret: forbidden}});
    Object.assign(m.raw.vault, {
        configDir: '.obsidian', readBinary: read,
        getFolderByPath: (path: string) => m.files.get(path) instanceof TFolder ? m.files.get(path) : null,
        create: async (path: string, text: string) => attach(await create(path, text)),
    });
    Object.assign(m.raw.vault.adapter, {stat: async (path: string) => {
        const f = m.files.get(path);
        return f instanceof TFile ? {type: 'file', ...f.stat} : null;
    }});
    const metadata = vi.fn((file: obsidian.TFile) => ({frontmatter: splitMediaFrontmatter(m.texts.get(file.path)!).fm}));
    Object.assign(m.raw.metadataCache, {getFileCache: metadata, on: m.raw.vault.on, offref: m.raw.vault.offref});
    let revision = 1, movie = root, active = true;
    const selection = () => ({revision, selection: {version: 1 as const, paths: {movie}}});
    const scope = captureMovieCreationScope(m.app.vault, selection);
    const add = (path: string, source: string) => attach(m.addFile(path, source));
    return {...m, selection, scope, read, metadata, add, alive: () => active, unload() {active = false;},
        choose(path: string) {movie = path; revision++;}};
}
function fixture(source = authored, path = root + '/Harbour.md') {
    const m = vault(), file = m.add(path, source);
    for (const folder of [other, 'Library/Movies']) m.add(folder + '/' + file.name, authored);
    const index = async () => {
        const library = new LibraryIndex(m.app, {movieScope: m.scope});
        try {
            await library.ready;
            const rows = library.rows('movie');
            expect(rows.map(row => row.file)).toEqual([file]);
            expect(library.isScopedMovieMember(file)).toBe(true);
            return rows[0].frontmatter;
        } finally {library.dispose();}
    };
    return {...m, file, path, index, content: () => m.texts.get(path)!};
}

async function manualAdd() {
    const m = vault();
    for (const [prototype, key, value] of [
        [DocumentFragment.prototype, 'createDiv', HTMLElement.prototype.createDiv],
        [HTMLElement.prototype, 'appendText', function(this: HTMLElement, text: string) {this.append(text);}],
    ] as const) {
        const previous = Object.getOwnPropertyDescriptor(prototype, key);
        Object.defineProperty(prototype, key, {value, configurable: true});
        cleanup.push(() => {
            if (previous) Object.defineProperty(prototype, key, previous);
            else Reflect.deleteProperty(prototype, key);
        });
    }
    vi.stubGlobal('app', m.app);
    vi.stubGlobal('moment', () => moment(today));
    let run!: NonNullable<obsidian.Command['checkCallback']>;
    class AddPlugin extends obsidian.Plugin {
        addCommand(command: obsidian.Command) {
            if (command.id === 'add-movie') run = command.checkCallback!;
            return command;
        }
    }
    const plugin = new AddPlugin(m.app, {} as never);
    Object.assign(m.raw, {plugins: {getPlugin: (id: string) => id === 'jack-library' ? plugin : null}});
    const compat = new TemplaterCompat(m.app, {...obsidian, requestUrl: forbidden},
        moment as MomentFactory, m.selection);
    bindTestProviders(compat, forbidden);
    const controller = new MediaCommandController({app: m.app, compat, ready: async () => true});
    const failed = vi.fn();
    registerLibraryMediaCommands(plugin, () => controller, () => true, async () => {}, failed);
    try {
        expect(run(false)).toBe(true);
        await vi.waitFor(() => expect(document.querySelector('.jp-actions .jp-secondary')).toBeTruthy());
        expect(failed).not.toHaveBeenCalled();
        const manual = get('.jp-actions .jp-secondary');
        expect(manual.textContent).toBe('Add without lookup');
        manual.click();
        change(get<HTMLInputElement>('.jp-step input[aria-label="Title"]'), title);
        change(get<HTMLTextAreaElement>('.jp-step textarea'), quick);
        const path = get('.jp-step [role="status"]').textContent!;
        expect(path.startsWith(root + '/')).toBe(true);
        expect(m.writes).toEqual([]);
        get('.jp-step .mod-cta').click();
        await vi.waitFor(() => expect(document.querySelector('.jp-toast button')).toBeTruthy());
        const source = m.texts.get(path)!;
        expect(m.writes).toEqual([{operation: 'create', path, content: source}]);
        expect(splitMediaFrontmatter(source).fm).toMatchObject({Title: title, Status: 'Queue', 'Quick Note': quick});
        get('.modal-close-button').click();
        return {source, path};
    } finally {
        controller.dispose();
        compat.disposeAddMedia();
        plugin.unload();
        notices.mockClear();
    }
}

async function open(f: ReturnType<typeof fixture>) {
    const done = openMovieFolderLogSheet(f.app, f.file, f.scope, f.alive);
    await vi.waitFor(() => expect(document.querySelector('.library-finish-modal')).toBeTruthy());
    const modal = get<HTMLElement>('.library-finish-modal');
    return {done, modal, close: get('.library-finish-modal .modal-close-button'), save: get('.library-finish-actions .mod-cta'),
        grade: get<HTMLSelectElement>('.library-finish [data-field=Grade] select'), date: get<HTMLInputElement>('.library-finish input[type=date]'),
        notes: get<HTMLTextAreaElement>('.library-finish textarea'), error: get<HTMLElement>('.library-finish-error')};
}
async function undo() {
    const control = get('.library-toast-action');
    expect(control.textContent).toBe('Undo');
    control.click();
    await vi.waitFor(() => expect(get('.library-toast-label').textContent).toBe('Undone'));
}

describe('selected Movie log sheet', () => {
    it('uses the generated Movie release in the chosen folder and keeps Today as the upper bound', async () => {
        const before = prepareCreationSync({medium: 'movie', status: 'Queue', today,
            metadata: {id: 518, title: 'Harbour', release_date: '2018-07-09'}}, 'production').content;
        const f = fixture(before);
        bindFinishDateDefault(f.app, () => 'release');
        const sheet = await open(f);
        expect(sheet.date.value).toBe('2018-07-09');
        expect(sheet.date.max).toBe(today);
        const preset = (label: string) => [...sheet.modal.querySelectorAll<HTMLButtonElement>('.library-quick-date-presets button')]
            .find(control => control.textContent === label)!;
        expect(preset('On release').getAttribute('aria-pressed')).toBe('true');
        preset('Today').click();
        expect(sheet.date.value).toBe(today);
        preset('On release').click();
        expect(sheet.date.value).toBe('2018-07-09');
        expect(f.writes).toEqual([]);
        sheet.save.click();
        expect(await sheet.done).toBe(true);
        expect(splitMediaFrontmatter(f.content()).fm['Date Completed']).toBe('2018-07-09');
        await undo();
        expect(f.content()).toBe(before);
    });

    it.each(['preview', 'source'])('logs from the selected %s Movie header and undoes after it retires', async mode => {
        const f = fixture(), {app, file} = f;
        const index = new LibraryIndex(app, {movieScope: f.scope});
        cleanup.push(() => index.dispose());
        await index.ready;
        ProductionEdits.beginSession(app, {scopedBooks: true, readMediaFolders: f.selection});
        const plugin = {app, index, settings: {productionHeader: true}, runtimeReady: true,
            readMediaFolderRevision: f.selection, requiresScopedTitle: () => true} as unknown as LibraryPlugin;
        const containerEl = document.body.createDiv();
        const frame = containerEl.createDiv({cls: mode === 'preview' ? 'markdown-reading-view' : 'markdown-source-view is-live-preview'});
        const view = Object.assign(new obsidian.MarkdownView({} as obsidian.WorkspaceLeaf), {
            file, containerEl, getMode: () => mode, getState: () => ({source: false})
        });
        Object.assign(app.workspace, {getLeavesOfType: () => [{view}]});
        const pages = async () => ({fmOf: () => f.metadata(file).frontmatter, names: () => [], runtimeText: () => '', year: () => ''});
        const draw = async () => {
            const owner = new obsidian.Component();
            owner.load();
            cleanup.push(() => owner.unload());
            const header = frame.createDiv();
            const display = captureTitleDisplay(plugin, file);
            expect(display).toBeTruthy();
            await mountPageHeader(header, file, owner, displayHeader(file, display!, {app, pages} as unknown as HeaderDeps));
            return {owner, header, primary: header.querySelector<HTMLButtonElement>('.library-header-primary')!};
        };
        const first = await draw();
        expect(first.primary.textContent).toBe('Log watch…');
        expect(first.header.querySelector('button.is-favorite')).toBeTruthy();
        expect(first.header.querySelector('[data-tool="Note"]')).toBeTruthy();
        expect(first.header.querySelector('button.is-status, button.is-grade, [data-tool="Playlist"]')).toBeNull();
        first.primary.click();
        await vi.waitFor(() => expect(get('.modal-title').textContent).toBe('Log watch'));
        get('.library-finish-actions .mod-cta').click();
        await vi.waitFor(() => expect(document.querySelector('.library-toast-action')).toBeTruthy());
        first.owner.unload();
        first.header.remove();
        const again = await draw();
        expect(again.primary.textContent).toBe('Log rewatch…');
        again.owner.unload();
        again.primary.click();
        await vi.waitFor(() => expect(notices).toHaveBeenLastCalledWith(expect.stringContaining('Reopen')));
        expect(document.querySelector('.library-finish-modal')).toBeNull();
        await undo();
        expect(f.content()).toBe(authored);
        expect(f.writes.map(write => write.path)).toEqual([f.path, f.path]);
    });

    it('creates through manual Movie Add, reloads, logs a watch and a backdated rewatch and undoes the latter exactly', async () => {
        const {source, path} = await manualAdd();
        const f = fixture(source, path);
        expect(await f.index()).toMatchObject({Title: title, Type: 'movie', Status: 'Queue'});
        const first = await open(f);
        expect(get('.modal-title').textContent).toBe('Log watch');
        expect(get('.library-finish-identity h3').textContent).toBe(title);
        expect(first.date.value).toBe(today);
        expect(first.date.max).toBe(today);
        expect(first.grade.value).toBe('');
        expect([...first.grade.options].map(option => option.value)).toEqual(['', ...GRADES]);
        expect(first.notes.value).toBe('');
        expect(first.notes.hasAttribute('maxlength')).toBe(false);
        expect(first.notes.getAttribute('aria-label')).toBe('Viewing notes');
        expect(first.modal.textContent).not.toContain('One line of plain text');
        expect(first.notes.getAttribute('aria-invalid')).toBe('false');
        expect(first.save.textContent).toBe('Save');
        expect([...first.modal.querySelectorAll<HTMLElement>('[data-field]')].map(el => el.dataset.field))
            .toEqual(['Watched', 'Watched on', 'Name', 'Theater', 'Grade', 'Viewing notes']);
        change(first.grade, 'D+');
        change(first.notes, 'First watch');
        expect(f.writes).toEqual([]);
        first.save.click();
        expect(await first.done).toBe(true);
        expect(first.modal.isConnected).toBe(false);
        expect(notices).toHaveBeenCalledOnce();
        expect(recentChanges()).toHaveLength(1);
        const beforeRepeat = new Map(f.texts), fm = await f.index();
        expect(fm).toMatchObject({Status: 'Completed', Rating: 'D+', 'Date Completed': today, 'Viewing-Notes': 'First watch', 'Quick Note': quick});
        for (const key of ['Theater', 'Service', 'tmdb_id', 'imdb_id', 'Queue Position']) expect(fm).not.toHaveProperty(key);
        expect(splitMediaFrontmatter(f.content()).body).toBe(splitMediaFrontmatter(source).body);
        const repeat = await open(f);
        expect(get('.modal-title').textContent).toBe('Log rewatch');
        expect(repeat.notes.value).toBe('');
        expect(repeat.grade.value).toBe('');
        get('.is-day-earlier').click();
        expect(repeat.date.value).toBe('2026-12-10');
        change(repeat.grade, 'D-');
        change(repeat.notes, 'Earlier | matinee');
        repeat.save.click();
        expect(await repeat.done).toBe(true);
        expect(notices).toHaveBeenCalledTimes(2);
        expect(recentChanges()).toHaveLength(2);
        expect(document.querySelectorAll('.library-toast-action')).toHaveLength(1);
        const both = await f.index();
        expect(both).toMatchObject({Rating: 'D+', 'Date Completed': '2026-12-10', 'Quick Note': quick, TimesCompleted: 2});
        expect(watchDates(both)).toEqual([{date: '2026-12-10', rewatch: false}, {date: today, rewatch: true}]);
        expect(parseHistory(f.content())?.rows).toEqual([
            {date: today, rating: 'D+', theater: '-', notes: 'First watch'},
            {date: '2026-12-10', rating: 'D-', theater: '-', notes: 'Earlier | matinee'},
        ]);
        f.choose(other);
        await undo();
        expect(f.texts).toEqual(beforeRepeat);
        expect(f.writes.map(w => [w.operation, w.path])).toEqual(Array(3).fill(['process', path]));
    });

    it.each(['close', 'Escape', 'mobile close'])('makes %s final even for a retained Save control', async mode => {
        if (mode === 'mobile close') document.body.classList.add('is-mobile');
        const f = fixture(), sheet = await open(f);
        expect(sheet.modal.classList.contains('library-mobile-sheet')).toBe(mode === 'mobile close');
        if (mode === 'mobile close') expect(sheet.save.closest('.library-mobile-sheet-footer')).toBeTruthy();
        change(sheet.notes, 'Discard this');
        if (mode === 'Escape') sheet.modal.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
        else sheet.close.click();
        expect(document.querySelector('.library-confirm-sheet p')?.textContent).toBe('This entry has unsaved changes.');
        discardDraft();
        expect(await sheet.done).toBe(false);
        sheet.save.click();
        await Promise.resolve();
        expect(f.read).toHaveBeenCalledOnce();
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toEqual([]);
        expect(notices).not.toHaveBeenCalled();
    });

    it('keeps a failed draft, blocks duplicates during retry and restores every byte from the closed sheet’s Undo', async () => {
        document.body.classList.add('is-mobile');
        const f = fixture(), before = new Map(f.texts), sheet = await open(f);
        const process = f.app.vault.process.bind(f.app.vault);
        let release!: () => void;
        const hold = new Promise<void>(resolve => {release = resolve;});
        const publish = vi.spyOn(f.app.vault, 'process').mockRejectedValueOnce(new Error('Disk busy')).mockImplementationOnce(async (file, edit) => {
            await hold;
            return process(file, edit);
        });
        change(sheet.date, '2026-12-01');
        change(sheet.grade, 'A-');
        change(sheet.notes, 'With Sam');
        sheet.save.click();
        await vi.waitFor(() => expect(sheet.error.textContent).toBe('Couldn’t save this viewing.'));
        expect([sheet.date.value, sheet.grade.value, sheet.notes.value]).toEqual(['2026-12-01', 'A-', 'With Sam']);
        expect(sheet.save.disabled).toBe(false);
        expect(sheet.notes.disabled).toBe(false);
        expect(notices).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
        sheet.save.click();
        sheet.save.dispatchEvent(new MouseEvent('click'));
        sheet.close.click();
        expect(sheet.modal.isConnected).toBe(true);
        expect(sheet.save.disabled).toBe(true);
        expect(sheet.notes.disabled).toBe(true);
        await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
        release();
        expect(await sheet.done).toBe(true);
        sheet.save.dispatchEvent(new MouseEvent('click'));
        expect(notices).toHaveBeenCalledOnce();
        expect(get('.library-toast-label').textContent).toBe('Harbour watched · A−');
        expect(f.writes).toHaveLength(1);
        expect(splitMediaFrontmatter(f.content()).body).toBe(splitMediaFrontmatter(authored).body);
        expect(f.content()).toContain('Quick Note: Keep me\r\n');
        expect(f.content()).toContain('Custom: 9 # mine\r\n');
        await undo();
        expect(f.texts).toEqual(before);
        expect(f.read.mock.calls.every(([file]) => file === f.file)).toBe(true);
        expect(f.metadata.mock.calls.every(([file]) => file === f.file)).toBe(true);
    });

    it('guards the date and note limits and keeps plain-text validation with the real writer', async () => {
        const f = fixture(), sheet = await open(f);
        for (const day of ['', '2026-12-12', '2026-02-30']) {
            change(sheet.date, day);
            expect(sheet.save.disabled).toBe(true);
        }
        change(sheet.date, today);
        change(sheet.notes, 'x'.repeat(281));
        expect(sheet.error.textContent).toBe('Remove 1 character.');
        expect(sheet.notes.getAttribute('aria-invalid')).toBe('true');
        expect(sheet.save.disabled).toBe(true);
        change(sheet.notes, '[[Other note]]');
        sheet.save.click();
        await vi.waitFor(() => expect(sheet.error.textContent).toBe('Remove the link.'));
        expect(sheet.notes.value).toBe('[[Other note]]');
        expect(f.writes).toEqual([]);
        expect(notices).not.toHaveBeenCalled();
        change(sheet.notes, 'x'.repeat(280));
        expect(sheet.notes.getAttribute('aria-invalid')).toBe('false');
        expect(sheet.error.textContent).toBe('');
        sheet.save.click();
        expect(await sheet.done).toBe(true);
        const fm = splitMediaFrontmatter(f.content()).fm;
        expect(fm['Viewing-Notes']).toBe('x'.repeat(280));
        expect(fm).not.toHaveProperty('Rating');
        expect(fm).not.toHaveProperty('Theater');
    });

    it.each(['reselected folder', 'replaced folder', 'edited note'])('rejects a stale draft after a %s', async changeAt => {
        const f = fixture(), sheet = await open(f);
        change(sheet.notes, 'Retained');
        if (changeAt === 'edited note') f.texts.set(f.path, authored + 'Foreign');
        else if (changeAt === 'replaced folder') f.files.set(root, new TFolder(root));
        else {f.choose(other); f.choose(root);}
        const before = new Map(f.texts);
        sheet.save.click();
        await vi.waitFor(() => expect(sheet.error.textContent).toMatch(/changed|replaced/i));
        expect(sheet.notes.value).toBe('Retained');
        if (changeAt !== 'edited note') expect(sheet.save.disabled).toBe(true);
        sheet.close.click();
        discardDraft();
        expect(await sheet.done).toBe(false);
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(before);
        expect(notices).not.toHaveBeenCalled();
    });

    it('refuses a stale opening before mounting the controls', async () => {
        const f = fixture();
        f.choose(other);
        await expect(openMovieFolderLogSheet(f.app, f.file, f.scope, f.alive)).rejects.toThrow(/changed/);
        expect(document.querySelector('.library-finish-modal')).toBeNull();
        expect(f.read).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
    });

    it.each(['before Save', 'during Save', 'after Save'])('honours plugin shutdown %s', async at => {
        const f = fixture(), sheet = await open(f);
        if (at === 'before Save') f.unload();
        if (at === 'during Save') {
            const process = f.app.vault.process.bind(f.app.vault);
            vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
                const result = await process(file, edit);
                f.unload();
                return result;
            });
        }
        sheet.save.click();
        expect(await sheet.done).toBe(at === 'after Save');
        if (at === 'after Save') {
            f.unload();
            const reads = f.read.mock.calls.length;
            get('.library-toast-action').click();
            await Promise.resolve();
            expect(f.read).toHaveBeenCalledTimes(reads);
            expect(f.writes).toHaveLength(1);
        } else {
            expect(f.content()).toBe(authored);
            expect(f.writes).toHaveLength(at === 'during Save' ? 2 : 0);
            expect(notices).not.toHaveBeenCalled();
            expect(recentChanges()).toEqual([]);
        }
    });

    it('refuses another save or a success receipt after a lost acknowledgement', async () => {
        const f = fixture(), sheet = await open(f);
        const process = f.app.vault.process.bind(f.app.vault);
        vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            await process(file, edit);
            throw new Error('Lost reply');
        });
        sheet.save.click();
        await vi.waitFor(() => expect(sheet.error.textContent).toBe('Couldn’t confirm the save. Check the movie note before logging this viewing again.'));
        expect(sheet.save.disabled).toBe(true);
        sheet.save.dispatchEvent(new MouseEvent('click'));
        sheet.close.click();
        expect(await sheet.done).toBe(false);
        expect(f.writes).toHaveLength(1);
        expect(notices).not.toHaveBeenCalled();
        expect(recentChanges()).toEqual([]);
    });

    it('does not offer a second save if the host cannot show the receipt', async () => {
        const f = fixture(), sheet = await open(f);
        notices.mockImplementationOnce(() => {throw new Error('Notice unavailable');});
        sheet.save.click();
        await vi.waitFor(() => expect(sheet.error.textContent).toMatch(/saved.*Undo/i));
        expect(sheet.save.disabled).toBe(true);
        sheet.save.dispatchEvent(new MouseEvent('click'));
        sheet.close.click();
        expect(await sheet.done).toBe(true);
        expect(notices).toHaveBeenCalledOnce();
        expect(f.writes).toHaveLength(1);
        expect(splitMediaFrontmatter(f.content()).fm.Status).toBe('Completed');
    });

    it('never copies existing personal fields into a new draft, even while the cache still shows the old status', async () => {
        const personal = authored.replace('Status: Queue', 'Status: Queue\r\nRating: A\r\nViewing Notes: Earlier words\r\nTheater: ["[[Old place]]"]');
        const f = fixture(personal);
        f.metadata.mockImplementation(() => ({frontmatter: splitMediaFrontmatter(personal).fm}));
        const first = await open(f);
        expect([first.grade.value, first.notes.value]).toEqual(['', '']);
        change(first.grade, 'B-');
        change(first.notes, 'Only this viewing');
        first.save.click();
        expect(await first.done).toBe(true);
        expect(splitMediaFrontmatter(f.content()).fm).toMatchObject({Rating: 'A', 'Viewing Notes': 'Earlier words', Theater: ['[[Old place]]']});
        expect(parseHistory(f.content())?.rows).toEqual([{date: today, rating: 'B-', theater: '-', notes: 'Only this viewing'}]);
        const next = await open(f);
        expect(get('.modal-title').textContent).toBe('Log rewatch');
        expect([next.grade.value, next.notes.value]).toEqual(['', '']);
        next.close.click();
        expect(await next.done).toBe(false);
        await undo();
        expect(f.content()).toBe(personal);
    });

    it('never replaces a later edit through the toast', async () => {
        const f = fixture(), sheet = await open(f);
        sheet.save.click();
        expect(await sheet.done).toBe(true);
        const edited = f.content() + 'A later edit';
        f.texts.set(f.path, edited);
        get('.library-toast-action').click();
        await vi.waitFor(() => expect(get('.library-toast-label').textContent).toMatch(/changed/i));
        expect(f.content()).toBe(edited);
        expect(f.writes).toHaveLength(1);
    });
});

// Selected-folder Log uses a separate sheet from the standard title header.
// Reproduce the direct, otherwise unnamed host X before the real form renders.
// Keep the mock host's existing click path, including Sheet.close's saving guard.
async function raisedFolderSheet(f: ReturnType<typeof fixture>, ownerName?: 'wrapper' | 'labelledby') {
    const finish = finishSheet.finishModal, clicks = vi.fn();
    const render = vi.spyOn(finishSheet, 'finishModal').mockImplementation((owner, api, spec) => {
        const {containerEl, modalEl, titleEl} = owner as unknown as {
            containerEl: HTMLElement; modalEl: HTMLElement; titleEl: HTMLElement;
        };
        containerEl.classList.add('modal-container');
        if (ownerName === 'wrapper') {
            containerEl.setAttribute('role', 'dialog');
            containerEl.setAttribute('aria-label', 'Host movie dialog');
        } else if (ownerName === 'labelledby') {
            titleEl.id = 'host-movie-title';
            modalEl.setAttribute('role', 'dialog');
            modalEl.setAttribute('aria-labelledby', titleEl.id);
        }
        const native = modalEl.querySelector<HTMLButtonElement>(':scope > .modal-close-button')!;
        const close = modalEl.ownerDocument.createElement('div');
        close.className = 'modal-header-button mod-raised clickable-icon';
        const icon = modalEl.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
        icon.classList.add('lucide', 'lucide-x');
        close.append(icon);
        close.onclick = native.onclick;
        close.addEventListener('click', clicks);
        native.replaceWith(close);
        return finish(owner, api, spec);
    });
    const done = openMovieFolderLogSheet(f.app, f.file, f.scope, f.alive);
    await vi.waitFor(() => expect(document.querySelector('.library-finish-modal')).toBeTruthy());
    expect(render).toHaveBeenCalledOnce();
    render.mockRestore();
    const modal = get<HTMLElement>('.modal.library-finish-modal');
    const close = get<HTMLElement>('.library-finish-modal > div.modal-header-button.mod-raised.clickable-icon');
    const save = get('.library-finish-actions .mod-cta'), notes = get<HTMLTextAreaElement>('.library-finish textarea');
    const error = get<HTMLElement>('.library-finish-error');
    const dialog = ownerName === 'wrapper' ? modal.parentElement! : modal;
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    for (const control of [close, save, notes]) expect(control.closest('[role="dialog"]')).toBe(dialog);
    expect(close.querySelector('svg.lucide-x')).not.toBeNull();
    expect(close.getAttribute('role')).toBe('button');
    expect(close.getAttribute('aria-label')).toBe('Close');
    expect(close.tabIndex).toBe(0);
    const key = (value: string, repeat = false) => {
        close.focus();
        expect(document.activeElement).toBe(close);
        const event = new KeyboardEvent('keydown', {key: value, bubbles: true, cancelable: true, repeat});
        close.dispatchEvent(event);
        return event.defaultPrevented;
    };
    return {modal, dialog, close, save, notes, error, done, clicks, key};
}

describe.each(['desktop', 'mobile'] as const)('selected-folder Movie Log dialog on %s', device => {
    beforeEach(() => {document.body.classList.toggle('is-mobile', device === 'mobile');});
    it.each([
        {heading:'Log watch', key:'Enter'}, {heading:'Log watch', key:' '},
        {heading:'Log rewatch', key:'Enter'}, {heading:'Log rewatch', key:' '},
    ])('names $heading and closes once with "$key" without publishing a draft', async ({heading, key}) => {
        const f = fixture();
        if (heading === 'Log rewatch') {
            const first = await open(f);
            first.save.click();
            expect(await first.done).toBe(true);
            expect(f.writes).toHaveLength(1);
        }
        const before = new Map(f.texts), count = f.writes.length;
        const sheet = await raisedFolderSheet(f);
        expect(sheet.modal.classList.contains('library-mobile-sheet')).toBe(device === 'mobile');
        expect(get('.modal-title').textContent).toBe(heading);
        expect(sheet.notes.style.getPropertyValue('--no-tooltip')).toBe('true');
        expect(sheet.close.style.getPropertyValue('--no-tooltip')).toBe('');
        expect(sheet.dialog.hasAttribute('aria-label')).toBe(false);
        expect(document.getElementById(sheet.dialog.getAttribute('aria-labelledby')!)).toBe(get('.modal-title'));
        change(sheet.notes, 'Unsaved viewing');
        const remove = vi.spyOn(sheet.close, 'removeEventListener');
        expect(sheet.key(key, true)).toBe(false);
        const cover = document.body.createDiv('modal');
        expect(sheet.key(key)).toBe(false);
        cover.remove();
        expect(sheet.clicks).not.toHaveBeenCalled();
        expect(sheet.key(key)).toBe(true);
        discardDraft();
        expect(await sheet.done).toBe(false);
        expect(sheet.clicks).toHaveBeenCalledOnce();
        expect(sheet.modal.isConnected).toBe(false);
        expect(remove).toHaveBeenCalledWith('keydown', expect.any(Function));
        for (const attr of ['role','aria-label','tabindex']) expect(sheet.close.hasAttribute(attr)).toBe(false);
        sheet.save.dispatchEvent(new MouseEvent('click'));
        expect(f.writes).toHaveLength(count);
        expect(f.texts).toEqual(before);
        expect(notices).toHaveBeenCalledTimes(count);
        expect(recentChanges()).toHaveLength(count);
    });

    it('keeps Close under the saving guard and commits one watch with exact Undo', async () => {
        const f = fixture(), before = new Map(f.texts), sheet = await raisedFolderSheet(f);
        const process = f.app.vault.process.bind(f.app.vault);
        let release!: () => void;
        const hold = new Promise<void>(resolve => {release = resolve;});
        const publish = vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            await hold;
            return process(file, edit);
        });
        change(sheet.notes, 'One real save');
        sheet.save.click();
        try {
            await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
            expect(sheet.key('Enter')).toBe(true);
            expect(sheet.clicks).toHaveBeenCalledOnce();
            expect(sheet.modal.isConnected).toBe(true);
            expect(document.getElementById(sheet.dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Log watch');
            expect(sheet.save.disabled && sheet.notes.disabled).toBe(true);
            sheet.save.dispatchEvent(new MouseEvent('click'));
            expect(f.texts).toEqual(before);
            expect(notices).not.toHaveBeenCalled();
        } finally {release();}
        expect(await sheet.done).toBe(true);
        expect(sheet.modal.isConnected).toBe(false);
        expect(publish).toHaveBeenCalledOnce();
        expect(f.writes).toHaveLength(1);
        expect(f.content()).toContain('One real save');
        expect(notices).toHaveBeenCalledOnce();
        await undo();
        expect(f.texts).toEqual(before);
    });

    it.each(['stale selection','lost reply'])('permits keyboard dismissal only after %s blocks Save', async cause => {
        const f = fixture(), before = new Map(f.texts), sheet = await raisedFolderSheet(f);
        const process = f.app.vault.process.bind(f.app.vault);
        const publish = vi.spyOn(f.app.vault, 'process');
        if (cause === 'lost reply') publish.mockImplementationOnce(async (file, edit) => {
            await process(file, edit);
            throw new Error('Lost reply');
        });
        else {f.choose(other); f.choose(root);}
        change(sheet.notes, 'Keep this draft');
        sheet.save.click();
        if (cause === 'lost reply') await vi.waitFor(() => expect(sheet.error.textContent).toBe('Couldn’t confirm the save. Check the movie note before logging this viewing again.'));
        else await vi.waitFor(() => expect(sheet.error.textContent).toMatch(/changed|replaced/i));
        expect(document.getElementById(sheet.dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Log watch');
        expect(sheet.save.disabled && sheet.notes.disabled).toBe(true);
        expect(sheet.notes.value).toBe('Keep this draft');
        const locked = new Map(f.texts);
        if (cause === 'lost reply') expect(f.content()).toContain('Keep this draft');
        else expect(locked).toEqual(before);
        sheet.save.dispatchEvent(new MouseEvent('click'));
        expect(sheet.key(' ')).toBe(true);
        discardDraft();
        expect(await sheet.done).toBe(false);
        expect(sheet.clicks).toHaveBeenCalledOnce();
        expect(sheet.modal.isConnected).toBe(false);
        expect(publish).toHaveBeenCalledTimes(cause === 'lost reply' ? 1 : 0);
        expect(f.writes).toHaveLength(cause === 'lost reply' ? 1 : 0);
        expect(f.texts).toEqual(locked);
        expect(notices).not.toHaveBeenCalled();
        expect(recentChanges()).toEqual([]);
    });
});

it.each(['wrapper','labelledby'] as const)('keeps the host’s existing %s dialog name on selected-folder Log', async owner => {
    const f = fixture(), before = new Map(f.texts), sheet = await raisedFolderSheet(f, owner);
    expect(sheet.modal.hasAttribute('aria-label')).toBe(false);
    if (owner === 'wrapper') expect(sheet.dialog.getAttribute('aria-label')).toBe('Host movie dialog');
    else {
        expect(sheet.dialog.getAttribute('aria-labelledby')).toBe('host-movie-title');
        expect(document.getElementById('host-movie-title')?.textContent).toBe('Log watch');
    }
    expect(sheet.key('Enter')).toBe(true);
    expect(await sheet.done).toBe(false);
    expect(f.texts).toEqual(before);
    expect(f.writes).toEqual([]);
});

// jsdom keeps a disabled button focused and can ignore blur() once it is
// disabled. Model Chromium's focus loss on this one instance immediately
// before delegating to the native setter. Synthetic Enter does not perform
// default activation in jsdom, so click the same button with detail zero.
// This tests the real Save handler and focus handback, not trusted input.
function keyboardSave(save: HTMLButtonElement) {
    const doc = save.ownerDocument;
    const disabled = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, 'disabled')!;
    const prior = Object.getOwnPropertyDescriptor(save, 'disabled');
    save.closest('.modal')!.parentElement!.classList.add('modal-container');
    save.focus();
    expect(doc.activeElement).toBe(save);
    expect(save.disabled).toBe(false);
    const focus = vi.spyOn(save, 'focus');
    Object.defineProperty(save, 'disabled', {
        configurable: true,
        get: () => disabled.get!.call(save),
        set(value: boolean) {
            if (value && doc.activeElement === save) save.blur();
            disabled.set!.call(save, value);
        },
    });
    try {
        expect(save.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', bubbles: true, cancelable: true}))).toBe(true);
        save.click();
    } finally {
        if (prior) Object.defineProperty(save, 'disabled', prior);
        else Reflect.deleteProperty(save, 'disabled');
    }
    expect(save.disabled).toBe(true);
    expect(save.textContent).toBe('Saving…');
    expect(doc.activeElement).toBe(doc.body);
    expect(focus).not.toHaveBeenCalled();
    return focus;
}

describe.each(['desktop', 'mobile'] as const)('selected-folder keyboard Save on %s', device => {
    beforeEach(() => {document.body.classList.toggle('is-mobile', device === 'mobile');});

    it('keeps focus while correcting invalid plain text, saves corrected fields once and restores the prior bytes', async () => {
        const f = fixture(), before = new Map(f.texts), sheet = await open(f);
        const publish = vi.spyOn(f.app.vault, 'process');
        expect(sheet.modal.classList.contains('library-mobile-sheet')).toBe(device === 'mobile');
        const footer = sheet.save.closest('.library-finish-actions.library-movie-log-actions')!;
        expect(footer).not.toBeNull();
        expect(footer.firstElementChild).toBe(sheet.error);
        expect(sheet.error.getAttribute('role')).toBe('status');
        expect(sheet.modal.querySelectorAll('.library-finish-error')).toHaveLength(1);
        expect(footer.classList.contains('library-mobile-sheet-footer')).toBe(device === 'mobile');
        change(sheet.date, '2026-12-01');
        change(sheet.grade, 'A-');
        change(sheet.notes, '[[Other note]]');
        sheet.notes.focus();
        expect(sheet.notes.getAttribute('aria-invalid')).toBe('true');
        expect(sheet.error.textContent).toBe('Remove the link.');
        expect(sheet.save.disabled).toBe(true);
        expect(sheet.notes.disabled).toBe(false);
        expect(document.activeElement).toBe(sheet.notes);
        expect([sheet.date.value, sheet.grade.value, sheet.notes.value]).toEqual(['2026-12-01', 'A-', '[[Other note]]']);
        expect(publish).not.toHaveBeenCalled();
        expect(f.texts).toEqual(before);
        expect(f.writes).toEqual([]);
        expect(notices).not.toHaveBeenCalled();
        sheet.notes.focus();
        change(sheet.notes, 'One retry');
        expect(sheet.error.textContent).toBe('');
        const successFocus = keyboardSave(sheet.save);
        expect(await sheet.done).toBe(true);
        expect(successFocus).not.toHaveBeenCalled();
        expect(sheet.modal.isConnected).toBe(false);
        expect(publish).toHaveBeenCalledOnce();
        expect(f.writes).toHaveLength(1);
        expect(notices).toHaveBeenCalledOnce();
        expect(splitMediaFrontmatter(f.content()).fm).toMatchObject({
            'Date Completed':'2026-12-01', Rating:'A-', 'Viewing-Notes':'One retry',
        });
        await undo();
        expect(f.texts).toEqual(before);
    });

    it.each(['acknowledged rollback', 'newer save and undo'] as const)(
        'cannot retry an expired sheet after %s restores the same bytes', async cause => {
            const f = fixture(), before = new Map(f.texts), sheet = await open(f);
            const process = f.app.vault.process.bind(f.app.vault);
            const publish = vi.spyOn(f.app.vault, 'process');
            if (cause === 'acknowledged rollback') {
                publish.mockImplementationOnce(async (file, edit) => {
                    const applied = await process(file, edit);
                    // Fail just the verification read. Leave rollback and its own verification real.
                    f.read.mockRejectedValueOnce(new Error('Verification read refused'));
                    return applied;
                });
            } else {
                const peer = await openMovieFolderLog(f.app, f.file, f.scope, f.alive, today);
                const restore = await peer.save({date:today, rating:'B', viewingNotes:'A different viewing'});
                expect(f.content()).toContain('A different viewing');
                await restore();
                expect(f.texts).toEqual(before);
            }
            change(sheet.notes, 'Expired draft');
            const focus = keyboardSave(sheet.save);
            await vi.waitFor(() => expect(sheet.error.textContent).toContain(
                cause === 'acknowledged rollback' ? 'Couldn’t save this viewing.' : 'Movie changed'));
            expect(focus).not.toHaveBeenCalled();
            expect(sheet.notes.value).toBe('Expired draft');
            expect(sheet.save.disabled && sheet.notes.disabled).toBe(true);
            expect(sheet.modal.isConnected).toBe(true);
            expect(sheet.error.parentElement).toBe(sheet.save.parentElement);
            sheet.save.dispatchEvent(new MouseEvent('click'));
            sheet.close.click();
            discardDraft();
            expect(await sheet.done).toBe(false);
            expect(publish).toHaveBeenCalledTimes(2);
            expect(f.writes.map(w => w.path)).toEqual([f.path, f.path]);
            expect(f.writes[0].content).toContain(cause === 'acknowledged rollback' ? 'Expired draft' : 'A different viewing');
            expect(f.writes[1].content).toBe(authored);
            expect(f.texts).toEqual(before);
            expect(notices).not.toHaveBeenCalled();
            expect(recentChanges()).toEqual([]);
        });

    it.each(['ordinary refusal','focus moved','moved then blurred','pointer','Tab','window blur',
        'covered','suspended','scope changed','shutdown','lost reply'] as const)(
        'respects authority and focus ownership after a pending save with %s', async mode => {
            const f = fixture(), before = new Map(f.texts), sheet = await open(f);
            const process = f.app.vault.process.bind(f.app.vault);
            let release!: () => void;
            const pending = new Promise<void>(resolve => {release = resolve;});
            const publish = vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
                await pending;
                if (mode === 'lost reply') await process(file, edit);
                throw new Error('Disk busy');
            });
            change(sheet.grade, 'B+');
            change(sheet.notes, 'Keep the draft');
            const focus = keyboardSave(sheet.save);
            let child: HTMLElement | undefined;
            try {
                await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
                expect(sheet.notes.disabled).toBe(true);
                expect(f.writes).toEqual([]);
                sheet.save.dispatchEvent(new MouseEvent('click'));
                if (mode === 'focus moved' || mode === 'moved then blurred') {
                    sheet.close.focus();
                    expect(document.activeElement).toBe(sheet.close);
                    if (mode === 'moved then blurred') sheet.close.blur();
                }
                if (mode === 'pointer') sheet.notes.dispatchEvent(new MouseEvent('pointerdown', {bubbles:true}));
                if (mode === 'Tab') document.body.dispatchEvent(new KeyboardEvent('keydown', {key:'Tab', bubbles:true}));
                if (mode === 'window blur') window.dispatchEvent(new Event('blur'));
                if (mode === 'covered') {
                    child = document.body.createDiv('modal-container');
                    child.createDiv('modal').createEl('button', {text:'Child'});
                }
                if (mode === 'suspended') sheet.modal.parentElement!.classList.add('library-sheet-suspended');
                if (mode === 'scope changed') {f.choose(other); f.choose(root);}
                if (mode === 'shutdown') f.unload();
                expect(document.activeElement).toBe(mode === 'focus moved' ? sheet.close : document.body);
            } finally {release();}
            if (mode === 'shutdown') {
                expect(await sheet.done).toBe(false);
                expect(sheet.modal.isConnected).toBe(false);
                expect(focus).not.toHaveBeenCalled();
            } else {
                const blocked = mode === 'lost reply' || mode === 'scope changed';
                if (mode === 'lost reply') await vi.waitFor(() => expect(sheet.error.textContent).toBe('Couldn’t confirm the save. Check the movie note before logging this viewing again.'));
                else await vi.waitFor(() => expect(sheet.error.textContent).toBe('Couldn’t save this viewing.'));
                expect(sheet.save.disabled).toBe(blocked);
                expect(sheet.notes.disabled).toBe(blocked);
                expect(sheet.notes.value).toBe('Keep the draft');
                expect(sheet.grade.value).toBe('B+');
                if (mode === 'ordinary refusal') {
                    expect(focus).toHaveBeenCalledExactlyOnceWith({preventScroll:true});
                    expect(document.activeElement).toBe(sheet.save);
                } else {
                    expect(focus).not.toHaveBeenCalled();
                    expect(document.activeElement).toBe(mode === 'focus moved' ? sheet.close : document.body);
                }
                if (blocked) sheet.save.dispatchEvent(new MouseEvent('click'));
                child?.remove();
                sheet.modal.parentElement!.classList.remove('library-sheet-suspended');
                sheet.close.click();
                discardDraft();
                expect(await sheet.done).toBe(false);
            }
            expect(publish).toHaveBeenCalledOnce();
            expect(notices).not.toHaveBeenCalled();
            expect(recentChanges()).toEqual([]);
            if (mode === 'lost reply') {
                expect(f.writes).toHaveLength(1);
                expect(f.writes[0].path).toBe(f.path);
                expect(splitMediaFrontmatter(f.content()).fm['Viewing-Notes']).toBe('Keep the draft');
                expect(f.texts).toEqual(before.set(f.path, f.content()));
            } else {
                expect(f.writes).toEqual([]);
                expect(f.texts).toEqual(before);
            }
        });
});

it('releases pending focus listeners if the host tears down the folder dialog before refusal', async () => {
    const f = fixture(), before = new Map(f.texts);
    const render = vi.spyOn(finishSheet, 'finishModal');
    const sheet = await open(f);
    // MobileModal.whenClosed performs host cleanup even when Sheet.close()
    // rejects a user dismissal during submission.
    const owner = render.mock.calls[0][0] as unknown as {whenClosed(): Promise<void>};
    let refuse!: (error: Error) => void;
    const pending = new Promise<never>((_, reject) => {refuse = reject;});
    const publish = vi.spyOn(f.app.vault, 'process').mockImplementationOnce(() => pending);
    const attached = vi.spyOn(window, 'addEventListener'), detached = vi.spyOn(window, 'removeEventListener');
    const focus = keyboardSave(sheet.save);
    await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
    const onBlur = attached.mock.calls.find(([type]) => type === 'blur')?.[1];
    expect(onBlur).toBeTypeOf('function');
    await owner.whenClosed();
    expect(sheet.modal.isConnected).toBe(false);
    expect(detached).toHaveBeenCalledWith('blur', onBlur);
    const closed = expect(sheet.done).rejects.toThrow('Couldn’t save this viewing.');
    refuse(new Error('Disk busy'));
    await closed;
    expect(focus).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
    expect(f.texts).toEqual(before);
    expect(notices).not.toHaveBeenCalled();
});

it('stores a venue on a custom-folder movie and restores the personal note exactly after the venue is gone', async () => {
    const f = fixture();
    const venue = f.addFile('Areas/Places/Movie Theaters/Vista.md', '---\nType: Movie Theater\n---\nPersonal theater prose') as unknown as obsidian.TFile;
    const done = openMovieFolderLogSheet(f.app, f.file, f.scope, f.alive, undefined, venue);
    await vi.waitFor(() => expect(document.querySelector('.library-finish-modal')).toBeTruthy());
    change(get<HTMLTextAreaElement>('.library-finish textarea'), 'With friends');
    get('.library-finish-actions .mod-cta').click();
    expect(await done).toBe(true);
    const {fm, body} = splitMediaFrontmatter(f.content());
    expect(fm.Theater).toEqual(['[[Areas/Places/Movie Theaters/Vista|Vista]]']);
    expect(fm['Viewing-Notes']).toBe('With friends');
    expect(body).toBe(splitMediaFrontmatter(authored).body);
    expect(f.texts.get(venue.path)).toBe('---\nType: Movie Theater\n---\nPersonal theater prose');
    f.files.delete(venue.path);
    f.choose(other);
    await undo();
    expect(f.content()).toBe(authored);
});

it('leaves the source optional and remembers an editable suggestion only after a verified compact watch', async () => {
    const f = fixture(), store = vi.fn();
    Object.assign(f.app, {loadLocalStorage: () => ['DVD', 'Blu-ray'], saveLocalStorage: store});
    const sheet = await open(f);
    const mode = get<HTMLSelectElement>('select[aria-label="Watched on"]');
    expect([...mode.options].map(option => option.text)).toEqual(['Not recorded', 'Service or format', 'Theater']);
    expect(mode.value).toBe('');
    change(mode, 'Service or format');
    const input = get<HTMLInputElement>('input[aria-label="Name"]');
    expect(input.placeholder).toBe('Enter a name');
    expect(sheet.save.disabled).toBe(true);
    get('.library-watch-services button').click();
    expect(input.value).toBe('DVD');
    change(input, '[[Vista]]');
    expect(sheet.save.disabled).toBe(true);
    change(input, 'DVD rental');
    vi.spyOn(f.app.vault, 'process').mockRejectedValueOnce(Error('Busy'));
    sheet.save.click();
    await vi.waitFor(() => expect(sheet.save.disabled).toBe(false));
    expect(store).not.toHaveBeenCalled();
    expect(f.content()).toBe(authored);
    sheet.save.click();
    expect(await sheet.done).toBe(true);
    expect(store).toHaveBeenCalledExactlyOnceWith(expect.any(String), ['DVD rental','DVD','Blu-ray']);
    expect(splitMediaFrontmatter(f.content()).fm.Theater).toEqual(['DVD rental']);
    await undo();
    expect(f.content()).toBe(authored);
});

it('retains the compact draft on child cancellation, then selects a separately saved venue and undoes only the movie', async () => {
    const f = fixture(), path = root + '/Theaters/Vista.md', link = '[[' + root + '/Theaters/Vista|Vista]]';
    const venueText = '---\nType: Movie Theater\n---\nPersonal';
    const add = vi.fn(async () => ({created: true, file: f.add(path, venueText), link}) as import('../src/theater-create').TheaterReceipt | null);
    add.mockResolvedValueOnce(null);
    const done = openMovieFolderLogSheet(f.app, f.file, f.scope, f.alive, undefined, undefined, add);
    await vi.waitFor(() => expect(document.querySelector('.library-finish-modal')).toBeTruthy());
    change(get<HTMLTextAreaElement>('textarea'), 'Keep my note');
    change(get<HTMLSelectElement>('select[aria-label="Watched on"]'), 'Theater');
    const select = get<HTMLSelectElement>('select[aria-label="Theater"]');
    expect(select.hidden).toBe(true);
    expect(select.parentElement?.classList.contains('library-watch-theater-controls')).toBe(true);
    const styles = document.createElement('style');
    styles.textContent = readFileSync('src/theater.css', 'utf8');
    document.head.append(styles);
    cleanup.push(() => styles.remove());
    expect(getComputedStyle(select.parentElement!).flexWrap).toBe('wrap');
    expect(getComputedStyle(select).display).toBe('none');
    expect(select.parentElement?.textContent).toContain('No saved theaters yet.');
    const button = select.parentElement!.querySelector('button')!;
    expect(button.textContent).toBe('Add theater…');
    expect(getComputedStyle(button).minHeight).toBe('44px');
    button.click();
    await vi.waitFor(() => expect(document.activeElement).toBe(button));
    expect(get<HTMLTextAreaElement>('textarea').value).toBe('Keep my note');
    expect(f.writes).toEqual([]);
    button.click();
    await vi.waitFor(() => expect(document.activeElement).toBe(select));
    expect(select.value).toBe(link);
    expect(select.hidden).toBe(false);
    expect(getComputedStyle(select).textOverflow).toBe('ellipsis');
    get('.library-finish-actions .mod-cta').click();
    expect(await done).toBe(true);
    expect(splitMediaFrontmatter(f.content()).fm.Theater).toEqual([link]);
    await undo();
    expect(f.content()).toBe(authored);
    expect(f.texts.get(path)).toBe(venueText);
});
