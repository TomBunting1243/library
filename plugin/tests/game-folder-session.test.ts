import {bindWishlist} from '../src/wishlist';
import {bindFinishDateDefault} from '../src/finish-date-default';
import {discardDraft} from './discard-draft';
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import moment from 'moment';
import {finishSheet} from '../src/finish-sheet';
import {openGameSheet} from '../src/game-sheets';
import {applyLibraryGameEdit} from '../src/game-library-edits';
import {gameHistoryTable, parseGameRuns} from '../src/game-edits-core';
import {keepBom, withoutBom} from '../src/note-bom';
import {GameProductionBridge, type GameBridgeDeps} from '../src/production-bridge-game';
import {captureGameCreationScope, LEGACY_MEDIA_FOLDERS, type MediaFolderRevision} from '../src/media-folders';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {TemplaterCompat, type MomentFactory} from '../src/templater-compat';
import {registerLibraryMediaCommands} from '../src/library-media-commands';
import {MediaCommandController} from '../src/media-commands';
import {clearRecentChanges, recentChanges, undoRecent} from '../src/undo-toast';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

// Keep the production picker, MobileModal, game sheets, Finish rows and Undo.
// Only native Obsidian controls/lifecycle and the vault are synthetic.
vi.mock('obsidian', async load => {
    const api = await load<typeof import('obsidian')>();
    class Modal {
        containerEl = document.createElement('div');
        modalEl = this.containerEl.createDiv({cls: 'modal'});
        contentEl = this.modalEl.createDiv({cls: 'modal-content'});
        constructor(public app: obsidian.App) {
            this.modalEl.createEl('button', {cls: 'modal-close-button'}).onclick = () => this.close();
        }
        setTitle(title: string) {this.modalEl.createDiv({cls: 'modal-title', text: title});}
        open() {document.body.append(this.containerEl); this.onOpen();}
        close() {this.onClose(); this.containerEl.remove();}
        onOpen() {}
        onClose() {}
    }
    class SuggestModal extends Modal {
        scope = new api.Scope();
        inputEl = this.contentEl.createEl('input');
        results = this.contentEl.createDiv();
        setPlaceholder(text: string) {this.inputEl.placeholder = text;}
        setInstructions() {}
        getSuggestions(_query: string): unknown[] {return [];}
        renderSuggestion(_value: unknown, _element: HTMLElement) {}
        onChooseSuggestion(_value: unknown, _event: MouseEvent) {}
        selectSuggestion(value: unknown, event: MouseEvent) {this.onChooseSuggestion(value, event); this.close();}
        override onOpen() {
            const render = () => {
                this.results.empty();
                for (const value of this.getSuggestions(this.inputEl.value)) {
                    const row = this.results.createEl('button', {cls: 'suggestion-item'});
                    this.renderSuggestion(value, row);
                    row.onclick = event => this.selectSuggestion(value, event);
                }
            };
            this.inputEl.addEventListener('input', render);
            render();
        }
    }
    class SettingGroup {
        constructor(private readonly host: HTMLElement) {}
        addSetting(build: (row: obsidian.Setting) => void) {
            const settingEl = this.host.createDiv();
            const components: unknown[] = [];
            Object.assign(settingEl, {toggle: (on: boolean) => {settingEl.hidden = !on;}});
            build({
                settingEl, components,
                setName(name: string) {settingEl.dataset.field = name; return this;},
                setClass(cls: string) {settingEl.addClass(cls); return this;},
                addText(make: (field: obsidian.TextComponent) => void) {
                    const field = new api.TextComponent(settingEl);
                    // Obsidian's onChanged notifies the same listener after a quick date sets the value.
                    make(Object.assign(field, {onChanged: () => field.inputEl.dispatchEvent(new Event('input'))}));
                    return this;
                },
                addTextArea(make: (field: obsidian.TextAreaComponent) => void) {make(new api.TextAreaComponent(settingEl)); return this;},
                addDropdown(make: (field: obsidian.DropdownComponent) => void) {
                    const dropdown = new api.DropdownComponent(settingEl);
                    components.push(dropdown);
                    make(dropdown);
                    return this;
                },
            } as unknown as obsidian.Setting);
        }
    }
    class Notice {
        containerEl = document.body.createDiv({cls: 'notice'});
        messageEl = this.containerEl.createDiv();
        constructor(text?: string | DocumentFragment) {if (text) this.messageEl.append(text);}
        hide() {this.containerEl.remove();}
    }
    return {...api, Modal, SuggestModal, SettingGroup, Notice};
});

const root = 'Collection/Games', other = 'Archive/Games', legacy = LEGACY_MEDIA_FOLDERS.game;
const path = root + '/Signal.md', today = '2026-12-11', started = '2026-11-25';
const personal = '## Review\r\nA personal review.  \r\n\r\n## Notes\r\nKeep [[references]].\r\n';
const fresh = (status = 'Backlog') => '\uFEFF---\r\nType: game\r\nTitle: "Signal" # mine\r\nStatus: ' + status
    + '\r\nstatus: ' + status + '\r\ntags: [Status/' + status + ', personal]\r\n' + (status === 'Queue' ? 'Queue Position: 8\r\n' : '')
    + 'Platforms: [PC, Switch]\r\nPrimary Platform: PC\r\nIn Progress Started: ""\r\nRating: A-\r\n'
    + 'Completion Percentage: 38 # leave this alone\r\nPersonal: |\r\n  Keep me.\r\n---\r\n'
    + personal + '\r\n## Playthroughs\r\n\r\n' + gameHistoryTable([], '\r\n') + '\r\n\r\n## Details\r\nTail bytes.';
const startedBytes = (text = fresh()) => keepBom(text, applyLibraryGameEdit(withoutBom(text),
    {mode: 'start', date: started, platform: 'Switch', notes: 'Day one'}, today));
const sessionBytes = (text = startedBytes()) => keepBom(text, applyLibraryGameEdit(withoutBom(text),
    {mode: 'session', date: today, hours: '1.25', notes: 'A session'}, today));
const selection = (game = root, revision = 1): MediaFolderRevision => ({revision, selection: {version: 1, paths: {game}}});
const cleanups: (() => void)[] = [];
afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
    clearRecentChanges();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function fixture() {
    installObsidianDom();
    const m = createMockApp();
    for (const folder of [root, other, legacy, root + '/Nested']) m.files.set(folder, new TFolder(folder));
    const state = {alive: true, current: selection()};
    const revision = () => state.current;
    const scope = () => captureGameCreationScope(m.app.vault, revision);
    const read = vi.fn(async (file: obsidian.TFile) =>
        new TextEncoder().encode(await m.raw.vault.adapter.read(file.path)).buffer);
    const create = m.raw.vault.create;
    Object.assign(m.raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (name: string) => m.files.get(name) instanceof TFolder ? m.files.get(name) : null,
        readBinary: read,
        create: async (name: string, bytes: string) => {
            const file = await create(name, bytes);
            file.parent!.children.push(file);
            return file;
        },
    });
    Object.assign(m.raw.metadataCache, {
        on: m.raw.vault.on, offref: m.raw.vault.offref,
        getFileCache: () => ({frontmatter: {Type: 'book', Title: 'Wrong cached title', Status: 'Completed'}}),
    });
    const forbidden = vi.fn(() => {throw new Error('Unexpected service, legacy command or fallback');});
    const plugin = {api: {pageModel: {}}, modules: {chunk: async () => ({openGameSheet})}, disposed: false};
    const getPlugin = vi.fn((id: string) => id === 'jack-library' ? plugin : null);
    Object.assign(m.raw, {
        plugins: {getPlugin},
        secretStorage: {getSecret: forbidden}, commands: {executeCommandById: forbidden},
    });
    vi.stubGlobal('JackLibrary', {api: {v1: {get providers() {return forbidden();}}}});
    vi.stubGlobal('fetch', forbidden);
    vi.stubGlobal('moment', () => moment(today));
    vi.stubGlobal('app', m.app);
    const playSheet = vi.fn<GameBridgeDeps['playSheet']>((file, mode, context, checkBeforeOpen) => {
        checkBeforeOpen?.();
        return openGameSheet(m.app, finishSheet, {}, file, mode, today, context);
    });
    const bridge = () => new GameProductionBridge({
        app: m.app, kindOf: forbidden, edits: {edit: forbidden, replace: forbidden} as never,
        playSheet, alive: () => state.alive, today: () => today,
    });
    const addFile = (content: string, name = path) => m.addFile(name, content) as unknown as obsidian.TFile;

    const addAndStart = async () => {
        const prior = Object.getOwnPropertyDescriptor(DocumentFragment.prototype, 'createDiv');
        Object.defineProperty(DocumentFragment.prototype, 'createDiv', {value: HTMLElement.prototype.createDiv, configurable: true});
        cleanups.push(() => {
            if (prior) Object.defineProperty(DocumentFragment.prototype, 'createDiv', prior);
            else Reflect.deleteProperty(DocumentFragment.prototype, 'createDiv');
        });
        const compat = new TemplaterCompat(m.app, {...obsidian, requestUrl: forbidden} as unknown as typeof obsidian,
            moment as MomentFactory, undefined, undefined, revision);
        compat.bindAddProviders(forbidden);
        const controller = new MediaCommandController({app: m.app, compat, ready: async () => true, preview: forbidden});
        cleanups.push(() => {controller.dispose(); compat.disposeAddMedia(); document.getElementById('jack-picker')?.remove();});
        const commands = new Map<string, obsidian.Command>();
        const host = {addCommand: (command: obsidian.Command) => commands.set(command.id, command)};
        const failed = vi.fn();
        registerLibraryMediaCommands(host as unknown as obsidian.Plugin, () => controller, () => true, forbidden, failed);
        const registered = commands.get('add-game')!.checkCallback!;
        expect(registered(true)).toBe(true);
        expect(registered(false)).toBe(true);
        await vi.waitFor(() => expect(controller.canRun('add-game')).toBe(true), {timeout: 4000});
        expect(failed).not.toHaveBeenCalled();
        const press = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.jp-sheet button')]
            .find(el => !el.closest('[hidden]') && el.textContent === name)!.click();
        press('Add without lookup');
        press('In progress');
        type('.jp-step input[aria-label="Title"]', 'Signal');
        expect(document.querySelector('.jp-step [role="status"]')?.textContent).toBe(path);
        press('Add and start…');
        await shown('Start playing');
        const backlog = m.texts.get(path)!;
        expect(splitMediaFrontmatter(backlog).fm.Status).toBe('Backlog');
        type('input[type=date]', started);
        type('textarea', 'First boot');
        primary().click();
        await vi.waitFor(() => expect(recentChanges()).toHaveLength(1));
        const file = m.app.vault.getFileByPath(path)!;
        expect(m.opened.map(entry => entry.file)).toEqual([file]);
        expect(m.writes.map(write => write.operation)).toEqual(['create', 'process']);
        return {file, backlog};
    };
    return {...m, state, revision, scope, read, playSheet, bridge, forbidden, getPlugin, addFile, addAndStart};
}

const shown = (name: string) => vi.waitFor(() =>
    expect(document.querySelector('.library-finish-modal .modal-title')?.textContent).toBe(name), {timeout: 4000});
const primary = () => document.querySelector<HTMLButtonElement>('.library-finish-actions .mod-cta')!;
const type = (selector: string, value: string) => {
    const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', {bubbles: true}));
};
const log = async (date: string, hours: string, notes: string) => {
    await shown('Log session');
    expect(primary().disabled).toBe(true);
    type('input[type=date]', date);
    type('input[type=number]', hours);
    type('textarea', notes);
    const save = primary();
    expect(save.disabled).toBe(false);
    save.click();
    save.click();
};

describe('Game sessions in a configured folder', () => {
    it('reopens the real Add and Start handoff for two sessions, then undoes them byte for byte', async () => {
        const f = fixture();
        const {file, backlog} = await f.addAndStart();
        f.getPlugin.mockClear();
        const first = f.texts.get(path)!;
        expect(first).toContain('| 1 | In Progress | 2026-11-25 | — | 0 | 0 | — |');
        const run = () => f.bridge().playInFolder(file, f.scope(), 'session');
        const pending = run();
        await log('2026-11-26', '1.5', 'Map and compass');
        expect(await pending).toBeTypeOf('function');
        const once = f.texts.get(path)!;
        expect(once).toContain('#### Playthrough 1 · 2026-11-26 · Session · 1.5 h');
        expect(once).toContain('Map and compass');
        const second = run();
        await log('2026-11-27', '0.75', 'Crossed the river');
        await second;
        const twice = f.texts.get(path)!;
        const {fm, body} = splitMediaFrontmatter(twice);
        expect(fm).toMatchObject({Title: 'Signal', Status: 'In Progress', 'Date Started': started,
            'Time Played': 2.25, 'Played On': ['2026-11-26', '2026-11-27'], 'Last Session Date': '2026-11-27'});
        expect(fm).not.toHaveProperty('IGDB ID');
        expect(body).toContain('| 1 | In Progress | 2026-11-25 | — | 2 | 2.25 | — |');
        expect(body).toContain('#### Playthrough 1 · 2026-11-27 · Session · 0.75 h');
        for (const note of ['First boot', 'Map and compass', 'Crossed the river']) expect(body).toContain(note);
        expect(f.writes).toHaveLength(4);
        expect(f.forbidden).not.toHaveBeenCalled();
        expect(f.getPlugin).not.toHaveBeenCalled();
        expect(recentChanges().map(change => change.label)).toEqual(['Signal · Session logged', 'Signal · Session logged', 'Signal · Playing']);
        const actions = document.querySelectorAll<HTMLButtonElement>('.library-toast-action');
        expect(actions).toHaveLength(1);
        expect(actions[0].textContent).toBe('Undo');
        actions[0].click();
        await vi.waitFor(() => expect(recentChanges()).toHaveLength(2));
        expect(f.texts.get(path)).toBe(once);
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(first);
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(backlog);
    });
});

const modes = ['start', 'session'] as const;
const original = (mode: typeof modes[number]) => mode === 'start' ? fresh() : startedBytes();
const submit = async (mode: typeof modes[number] | 'finish') => {
    if (mode === 'finish') {await chooseFinish(); primary().click(); return;}
    if (mode === 'session') return log(today, '1.25', 'A session');
    await shown('Start playing');
    type('input[type=date]', started);
    type('select', 'Switch');
    type('textarea', 'Day one');
    primary().click();
};
function gate() {
    let release!: () => void;
    const done = new Promise<void>(resolve => {release = resolve;});
    return {done, release};
}

const actionSelector = '.library-finish-modal [data-field="Action"] select';
async function chooseFinish() {
    await shown('Log session');
    const action = document.querySelector<HTMLSelectElement>(actionSelector);
    expect(action, 'A scoped session must offer the explicit Finish choice').not.toBeNull();
    expect([...action!.options].map(option => option.textContent)).toEqual(['Log session', 'Finish this playthrough']);
    expect(action!.value).toBe('session');
    expect(primary().textContent).toBe('Save');
    expect(primary().disabled).toBe(true);
    type(actionSelector, 'finish');
    expect(primary().textContent).toBe('Finish playthrough');
    return action!;
}

describe('Finish this playthrough within the scoped Game session sheet', () => {
    it('leaves Finish out of ordinary session sheets and a conflicting scoped note', async () => {
        const f = fixture(), before = startedBytes().replace('Status: In Progress', 'Status: In Progress\r\nQueue Position: 3');
        const file = f.addFile(before);
        const legacySheet = openGameSheet(f.app, finishSheet, {}, file, 'session', today, {started, playthrough: 1});
        await shown('Log session');
        expect(document.querySelector(actionSelector)).toBeNull();
        document.querySelector<HTMLButtonElement>('.modal-close-button')!.click();
        expect(await legacySheet).toBeNull();
        const scoped = f.bridge().playInFolder(file, f.scope(), 'session');
        await shown('Log session');
        expect(document.querySelector(actionSelector)).toBeNull();
        await log(today, '1.25', 'A session');
        await scoped;
        expect(f.texts.get(path)).toBe(sessionBytes(before));
        expect(recentChanges()[0].label).toBe('Signal · Session logged');
    });

    it('cancels after an explicit switch and never saves from a detached confirmation', async () => {
        const f = fixture(), before = sessionBytes(), file = f.addFile(before);
        const pending = f.bridge().playInFolder(file, f.scope(), 'session');
        await chooseFinish();
        const detached = primary();
        expect(document.querySelector<HTMLElement>('.library-finish-group.is-review')?.hidden).toBe(true);
        document.querySelector<HTMLButtonElement>('.modal-close-button')!.click();
        discardDraft();
        expect(await pending).toBeUndefined();
        detached.click();
        expect(f.writes).toEqual([]);
        expect(f.texts.get(path)).toBe(before);
        expect(recentChanges()).toEqual([]);
    });

    it('rereads the original after confirmation and refuses changed bytes before requesting a write', async () => {
        const f = fixture(), before = sessionBytes(), file = f.addFile(before);
        const process = vi.spyOn(f.raw.vault, 'process');
        const pending = f.bridge().playInFolder(file, f.scope(), 'session');
        await chooseFinish();
        const changed = before.replace('A session', 'A more recent thought');
        f.texts.set(path, changed);
        primary().click();
        await expect(pending).rejects.toThrow(/Game changed/u);
        expect(f.read.mock.calls.map(([target]) => target)).toEqual([file, file]);
        expect(process).not.toHaveBeenCalled();
        expect(f.texts.get(path)).toBe(changed);
        expect(recentChanges()).toEqual([]);
    });

    it.each(['revision', 'unload', 'replacement', 'stamp'])('rechecks %s after a delayed Finish reread', async change => {
        const f = fixture(), before = sessionBytes(), file = f.addFile(before);
        const process = vi.spyOn(f.raw.vault, 'process');
        const pending = f.bridge().playInFolder(file, f.scope(), 'session');
        await chooseFinish();
        const entered = gate(), wait = gate();
        f.read.mockImplementationOnce(async () => {
            entered.release();
            await wait.done;
            return new TextEncoder().encode(before).buffer;
        });
        primary().click();
        await entered.done;
        if (change === 'revision') f.state.current = selection(root, 2);
        if (change === 'unload') f.state.alive = false;
        if (change === 'replacement') f.addFile(before);
        if (change === 'stamp') file.stat.mtime++;
        wait.release();
        await expect(pending).rejects.toThrow();
        expect(process).not.toHaveBeenCalled();
        expect(f.texts.get(path)).toBe(before);
        expect(recentChanges()).toEqual([]);
    });

    async function sessionHost() {
        const {default: LibraryPlugin} = await import('../src/main');
        vi.spyOn(await import('../src/runtime-proof'), 'verifyRuntime').mockResolvedValue(true);
        vi.useFakeTimers({toFake: ['Date'], now: new Date(today + 'T12:00:00')});
        cleanups.push(() => vi.useRealTimers());
        async function activate(bytes: string) {
            const f = fixture(), commands = new Map<string, obsidian.Command>();
            const file = f.addFile(bytes);
            file.parent!.children.push(file);
            Object.assign(f.raw.metadataCache, {getFileCache: (target: obsidian.TFile) =>
                ({frontmatter: splitMediaFrontmatter(f.texts.get(target.path)!).fm})});
            Object.assign(f.raw.workspace, {getActiveViewOfType: () => null});
            const plugin = new LibraryPlugin(f.app, {id: 'jack-library', name: 'Library', version: '0.8.0',
                description: 'Synthetic', author: 'Test', minAppVersion: '1.11.4'});
            cleanups.push(() => plugin.unload());
            Object.assign(f.raw, {plugins: {getPlugin: (id: string) => id === 'jack-library' ? plugin : null}});
            Object.assign(plugin, {loadData: async () => ({mediaFolders: selection().selection}),
                addCommand: (command: obsidian.Command) => commands.set(command.id, command),
                addSettingTab: vi.fn(), registerMarkdownCodeBlockProcessor: vi.fn()});
            plugin.load();
            expect(await plugin.readyPromise).toBe(true);
            await plugin.index.ready;
            const command = (id: string) => {
                const action = commands.get(id)!;
                if (action.checkCallback) {
                    expect(action.checkCallback(true)).toBe(true);
                    expect(action.checkCallback(false)).toBe(true);
                } else action.callback!();
            };
            const choose = async () => {
                command('log-anything');
                await vi.waitFor(() => expect(document.querySelector('.library-search input')).toBeTruthy());
                const dialog = document.querySelector<HTMLElement>('.library-search')!;
                expect(dialog.hasAttribute('aria-label')).toBe(false);
                expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Log a title');
                const input = dialog.querySelector('input')!;
                expect(input.style.getPropertyValue('--no-tooltip')).toBe('true');
                expect(input.getAttribute('aria-label')).toBe('Find a title to log');
                type('.library-search input', 'Signal');
                const rows = document.querySelectorAll<HTMLButtonElement>('.library-search .suggestion-item');
                expect(rows).toHaveLength(1);
                expect(rows[0].style.getPropertyValue('--no-tooltip')).toBe('true');
                expect(rows[0].getAttribute('aria-label')).toContain('Signal');
                rows[0].click();
            };
            return {...f, command, plugin, choose, file};
        }
        return activate;
    }

    it('uses registered Log and Undo, then reloads the finished bytes in a fresh Library index', async () => {
        const activate = await sessionHost();
        const before = sessionBytes(), first = await activate(before);
        const finish = async () => {
            await first.choose();
            await chooseFinish();
            primary().click();
            await vi.waitFor(() => expect(recentChanges()).toHaveLength(1));
            return first.texts.get(path)!;
        };
        const after = await finish();
        expect(splitMediaFrontmatter(after).fm.Status).toBe('Completed');
        first.command('undo-last-change');
        await vi.waitFor(() => expect(first.texts.get(path)).toBe(before));
        expect(await finish()).toBe(after);
        first.plugin.unload();
        expect(first.writes.map(w => w.path)).toEqual([path, path, path]);
        const next = await activate(after);
        expect(next.plugin.index.rows('game').map(row => [row.file.path, row.frontmatter.Status])).toEqual([[path, 'Completed']]);
        expect(recentChanges()).toHaveLength(0);
        await next.choose();
        await vi.waitFor(() => expect(next.opened.map(item => item.file.path)).toEqual([path]));
        expect(document.querySelector('.library-finish-modal')).toBeNull();
        expect(next.texts.get(path)).toBe(after);
        expect(next.writes).toEqual([]);
        expect(first.forbidden).not.toHaveBeenCalled();
        expect(next.forbidden).not.toHaveBeenCalled();
    });

    it.each([
        ['a note heading', '0.25', '### Boss fight', 'Boss fight', 1.25, '0.25'],
        ['a half hundredth', '0.005', 'Another try', 'Another try', 1.01, '0.01'],
    ] as const)('retains earlier play after %s through registered Log, reload, Finish and exact Undo', async (_case, hours, notes, thought, total, caption) => {
        const activate = await sessionHost();
        const first = await activate(startedBytes());
        const write = async (value: string, note: string, count: number) => {
            await first.choose();
            await log(today, value, note);
            await vi.waitFor(() => expect(recentChanges()).toHaveLength(count));
            return first.texts.get(path)!;
        };
        const once = await write('1', 'The first camp', 1);
        const before = await write(hours, notes, 2);
        expect(before).toContain('Session · ' + caption + ' h\r\n\r\n' + notes);
        expect(splitMediaFrontmatter(before).fm['Time Played']).toBe(total);
        expect(before).toContain('| 1 | In Progress | ' + started + ' | — | 16 | ' + total + ' | — |');
        first.command('undo-last-change');
        await vi.waitFor(() => expect(first.texts.get(path)).toBe(once));
        expect(await write(hours, notes, 2)).toBe(before);
        first.plugin.unload();
        const next = await activate(before);
        const history = async () => {
            next.command('view-title-history');
            await vi.waitFor(() => expect(document.querySelector('.library-history-picker input')).toBeTruthy());
            type('.library-history-picker input', 'Signal');
            document.querySelector<HTMLButtonElement>('.library-history-picker .suggestion-item')!.click();
            await vi.waitFor(() => expect(document.querySelector('.library-title-history .history-events')).toBeTruthy());
            const rows = [...document.querySelectorAll('.history-events > li')].map(row => [
                row.querySelector('.history-label')?.textContent, row.querySelector('.history-detail')?.textContent,
                row.querySelector('.history-note')?.textContent,
            ]);
            document.querySelector<HTMLButtonElement>('.library-title-history .modal-close-button')!.click();
            return rows;
        };
        const sessions = [
            ['Played', 'Playthrough 1 · ' + caption + ' h', thought],
            ['Played', 'Playthrough 1 · 1 h', 'The first camp'],
            ['Started playing', 'Playthrough 1', 'Day one'],
        ];
        expect(await history()).toEqual(sessions);
        await next.choose();
        await chooseFinish();
        primary().click();
        await vi.waitFor(() => expect(recentChanges()).toHaveLength(1));
        expect(await history()).toEqual([['Finished playing', 'Playthrough 1', undefined], ...sessions]);
        next.command('undo-last-change');
        await vi.waitFor(() => expect(next.texts.get(path)).toBe(before));
        expect(await history()).toEqual(sessions);
        expect(next.writes.map(write => write.path)).toEqual([path, path]);
        expect(next.forbidden).not.toHaveBeenCalled();
    });

    it.each([true, false])('explains conflicting session captions before dismissal and retains the draft (Finish available %s)', async canFinish => {
        const f = fixture(), before = canFinish ? sessionBytes() : sessionBytes().replace('Status: In Progress', 'Status: In Progress\r\nQueue Position: 3');
        const file = f.addFile(before);
        const pending = f.bridge().playInFolder(file, f.scope(), 'session');
        await shown('Log session');
        expect(Boolean(document.querySelector(actionSelector))).toBe(canFinish);
        type('input[type=date]', today);
        type('input[type=number]', '1.25');
        const notes = document.querySelector<HTMLTextAreaElement>('textarea')!;
        const fake = 'My line\n\n#### Playthrough 1 · ' + today + ' · Session · 2 h\n\nFake';
        type('textarea', fake);
        expect(primary().disabled).toBe(true);
        primary().dispatchEvent(new MouseEvent('click', {bubbles: true}));
        expect(document.querySelector('.library-finish-error')?.textContent).toMatch(/playthrough heading/iu);
        expect(document.querySelector('textarea')).toBe(notes);
        expect(notes.value).toBe(fake);
        expect(document.querySelector<HTMLInputElement>('input[type=number]')!.value).toBe('1.25');
        expect(document.querySelector<HTMLInputElement>('input[type=date]')!.value).toBe(today);
        expect(f.writes).toEqual([]);
        type('textarea', 'My line\n\n### Boss fight');
        expect(primary().disabled).toBe(false);
        type('input[type=number]', '0.004');
        expect(primary().disabled).toBe(true);
        expect(document.querySelector('.library-finish-error')?.textContent).toContain('0.005');
        expect(notes.value).toBe('My line\n\n### Boss fight');
        type('input[type=number]', '1.25');
        expect(document.querySelector('.library-finish-error')?.textContent).toBe('');
        primary().click();
        await pending;
        expect(f.texts.get(path)).toContain('My line\r\n\r\n### Boss fight');
    });

    it('reopens the real Add, Start and Log bytes, finishes only on confirmation and offers one exact Undo', async () => {
        const f = fixture();
        const {file} = await f.addAndStart();
        const run = () => f.bridge().playInFolder(file, f.scope(), 'session');
        const session = run();
        await log('2026-11-28', '1.25', 'Scattered keys');
        await session;
        const backdated = run();
        await log('2026-11-26', '0.75', 'An earlier visit');
        await backdated;
        const before = f.texts.get(path)!;
        const changes = recentChanges().length, writes = f.writes.length;
        const pending = run();
        const action = await chooseFinish();
        expect(action.getAttribute('aria-label')).toBe('Action');
        const date = document.querySelector<HTMLInputElement>('[data-field="Finished"] input[type=date]')!;
        expect(date.min).toBe('2026-11-28');
        for (const name of ['Hours', 'Notes']) expect(document.querySelector('[data-field="' + name + '"]')!.closest('[hidden]')).not.toBeNull();
        expect(document.querySelector('[data-field="Review"], [data-field="Grade"]')).toBeNull();
        expect(f.writes).toHaveLength(writes);
        const save = primary();
        for (const invalid of ['', '2026-11-24', '2026-11-27', '2026-12-12']) {
            type('input[type=date]', invalid);
            expect(save.disabled).toBe(true);
            save.dispatchEvent(new MouseEvent('click', {bubbles: true}));
            expect(primary()).toBe(save);
            expect(document.querySelector('.library-finish-error')?.textContent).not.toBe('');
            expect(f.texts.get(path)).toBe(before);
        }
        type('input[type=date]', '2026-11-28');
        expect(save.disabled).toBe(false);
        save.click();
        save.click();
        expect(await pending).toBeTypeOf('function');
        expect(f.writes).toHaveLength(writes + 1);
        expect(recentChanges()).toHaveLength(changes + 1);
        expect(recentChanges()[0].label).toBe('Signal · Playthrough finished');
        const completed = f.texts.get(path)!;
        const {fm, body} = splitMediaFrontmatter(completed);
        expect(fm).toMatchObject({Status: 'Completed', 'Date Completed': '2026-11-28', 'Completion Percentage': 100,
            'Time Played': 2, 'Last Session Date': '2026-11-26', 'Played On': ['2026-11-26', '2026-11-28']});
        expect(fm).not.toHaveProperty('Rating');
        expect(body).toBe(splitMediaFrontmatter(before).body.replace(
            '| 1 | In Progress | 2026-11-25 | — | 1 | 2 | — |', '| 1 | Completed | 2026-11-25 | 2026-11-28 | 3 | 2 | — |'));
        expect(parseGameRuns(body, fm)).toMatchObject([{id: 1, status: 'Completed', ended: '2026-11-28', hours: 2, grade: ''}]);
        await expect(run()).rejects.toThrow(/status/u);
        f.state.current = selection(other, 2);
        document.querySelector<HTMLButtonElement>('.library-toast-action')!.click();
        await vi.waitFor(() => expect(f.texts.get(path)).toBe(before));
        expect(f.forbidden).not.toHaveBeenCalled();
    });

    it('requires a deliberate draft decision and keeps the ordinary session controls and values', async () => {
        const f = fixture(), before = startedBytes(), file = f.addFile(before);
        const run = f.bridge().playInFolder(file, f.scope(), 'session');
        const action = await chooseFinish();
        type('input[type=date]', started);
        type(actionSelector, 'session');
        const hours = document.querySelector<HTMLInputElement>('input[type=number]')!;
        const notes = document.querySelector<HTMLTextAreaElement>('textarea')!;
        const date = document.querySelector<HTMLInputElement>('[data-field="Played"] input')!;
        expect(date.min).toBe(started);
        expect(date.value).toBe(started);
        for (const [time, thought] of [['', 'Do not lose this'], ['1.25', ''], ['1.25', 'More thoughts']]) {
            type('input[type=number]', time);
            type('textarea', thought);
            type(actionSelector, 'finish');
            expect(action.value).toBe('session');
            expect(document.querySelector('.library-finish-error')?.textContent).toMatch(/save.*session.*clear/iu);
            expect(hours.value).toBe(time);
            expect(notes.value).toBe(thought);
            expect(hours.closest('[hidden]')).toBeNull();
            expect(notes.closest('[hidden]')).toBeNull();
            expect(primary().textContent).toBe('Save');
            expect(f.writes).toEqual([]);
        }
        primary().click();
        await run;
        expect(f.texts.get(path)).toContain('#### Playthrough 1 · 2026-11-25 · Session · 1.25 h\r\n\r\nMore thoughts');
        expect(recentChanges()[0].label).toBe('Signal · Session logged');
    });

    it('protects unreported input and allows Finish only after an explicit clear', async () => {
        const f = fixture(), before = startedBytes(), file = f.addFile(before);
        const pending = f.bridge().playInFolder(file, f.scope(), 'session');
        await shown('Log session');
        const notes = document.querySelector<HTMLTextAreaElement>('textarea')!;
        const action = document.querySelector<HTMLSelectElement>(actionSelector)!;
        // The DOM can change before the component has reported the new value.
        notes.value = 'Thought in progress';
        type(actionSelector, 'finish');
        expect(action.value).toBe('session');
        expect(notes.value).toBe('Thought in progress');
        type('textarea', '');
        type('input[type=number]', '1');
        type(actionSelector, 'finish');
        expect(action.value).toBe('session');
        type('input[type=number]', '');
        await chooseFinish();
        expect(document.querySelector('.library-finish-error')?.textContent).toBe('');
        expect(f.writes).toEqual([]);
        primary().click();
        await pending;
        const {fm} = splitMediaFrontmatter(f.texts.get(path)!);
        expect(fm.Status).toBe('Completed');
        expect(fm).not.toHaveProperty('Time Played');
    });

    it('finishes on the start day without inventing hours or copying a title grade, then undoes exactly', async () => {
        const f = fixture(), before = startedBytes(), file = f.addFile(before);
        const decoy = f.addFile(before, other + '/Signal.md');
        const pending = f.bridge().playInFolder(file, f.scope(), 'session');
        await chooseFinish();
        type('input[type=date]', started);
        expect(f.writes).toEqual([]);
        primary().click();
        const undo = await pending as () => Promise<void>;
        const completed = f.texts.get(path)!;
        const {fm, body} = splitMediaFrontmatter(completed);
        expect(fm).toMatchObject({Status: 'Completed', status: 'Completed', tags: ['Status/Completed', 'personal'],
            Rating: 'A-', 'In Progress Started': started, 'In Progress Count': 1, 'Date Completed': started});
        expect(fm).not.toHaveProperty('Time Played');
        expect(fm).not.toHaveProperty('Last Session Date');
        expect(fm).not.toHaveProperty('Played On');
        expect(body).toBe(splitMediaFrontmatter(before).body.replace('| In Progress | ' + started + ' | — |', '| Completed | ' + started + ' | ' + started + ' |'));
        expect(completed.startsWith('\uFEFF---\r\n')).toBe(true);
        expect(completed).not.toMatch(/[^\r]\n/u);
        expect(completed).toContain('Title: "Signal" # mine');
        expect(f.texts.get(decoy.path)).toBe(before);
        await undo();
        expect(f.texts.get(path)).toBe(before);
        expect(f.writes.map(item => item.path)).toEqual([path, path]);
        expect(f.read.mock.calls.every(([target]) => target === file)).toBe(true);
    });
});

describe('commit checks on the original Game', () => {
    it.each(modes)('checks the opening stamp even for unchanged bytes inside a queued %s', async mode => {
        const f = fixture(), before = original(mode), file = f.addFile(before);
        const process = f.raw.vault.process;
        vi.spyOn(f.raw.vault, 'process').mockImplementationOnce((target, transform) => {
            target.stat.mtime++;
            return process(target, transform);
        });
        const pending = f.bridge().playInFolder(file, f.scope(), mode);
        await submit(mode);
        await expect(pending).rejects.toThrow(/Game changed/u);
        expect(f.writes).toEqual([]);
        expect(f.texts.get(path)).toBe(before);
        expect(recentChanges()).toEqual([]);
    });
});

describe('production Start and session controls in a custom folder', () => {
    it('refuses an authored Queue Position before admitting Start or offering any edit', async () => {
        const f = fixture(), before = fresh('Queue').replace('Queue Position: 8', 'Queue Position: {reason: "Play with Sam"}');
        const file = f.addFile(before);
        // A regression in admission would continue straight through to the writer.
        f.playSheet.mockResolvedValueOnce({mode: 'start', date: started});
        await expect(f.bridge().playInFolder(file, f.scope(), 'start')).rejects.toThrow(/Queue Position/u);
        expect(f.texts.get(path)).toBe(before);
        expect(f.read).toHaveBeenCalledExactlyOnceWith(file);
        expect(f.playSheet).not.toHaveBeenCalled();
        expect(f.forbidden).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toEqual([]);
    });

    it('keeps the session draft open before the start date and saves the corrected day once', async () => {
        vi.useFakeTimers({toFake: ['Date'], now: new Date(today + 'T12:00:00')});
        cleanups.push(() => vi.useRealTimers());
        const f = fixture(), before = startedBytes(), file = f.addFile(before);
        const pending = f.bridge().playInFolder(file, f.scope(), 'session');
        void pending.catch(() => undefined);
        await shown('Log session');
        const date = document.querySelector<HTMLInputElement>('input[type=date]')!;
        const hours = document.querySelector<HTMLInputElement>('input[type=number]')!;
        const notes = document.querySelector<HTMLTextAreaElement>('textarea')!;
        const error = document.querySelector<HTMLElement>('.library-finish-error[role=status]')!;
        const save = primary();
        type('input[type=number]', '1.25');
        type('textarea', 'A session');
        expect(save.disabled).toBe(false);
        type('input[type=date]', '2026-11-24');
        save.click();
        expect(save.isConnected).toBe(true);
        expect(save.disabled).toBe(true);
        expect(date.min).toBe(started);
        expect(error.textContent).toContain(started);
        // A synthetic activation bypasses the browser's disabled-button check.
        save.dispatchEvent(new MouseEvent('click', {bubbles: true}));
        expect(primary()).toBe(save);
        expect(error.textContent).toContain(started);
        expect(document.querySelector('input[type=number]')).toBe(hours);
        expect(hours.value).toBe('1.25');
        expect(document.querySelector('textarea')).toBe(notes);
        expect(notes.value).toBe('A session');
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toEqual([]);
        type('input[type=date]', started);
        expect(error.textContent).toBe('');
        expect(save.disabled).toBe(false);
        document.querySelector<HTMLButtonElement>('.is-day-earlier')!.click();
        expect(date.value).toBe('2026-11-24');
        expect(save.disabled).toBe(true);
        expect(error.textContent).toContain(started);
        document.querySelector<HTMLButtonElement>('.is-day-later')!.click();
        expect(date.value).toBe(started);
        expect(error.textContent).toBe('');
        expect(save.disabled).toBe(false);
        save.click();
        const undo = await pending as () => Promise<void>;
        expect(f.playSheet).toHaveBeenCalledOnce();
        expect(f.writes).toHaveLength(1);
        const {fm, body} = splitMediaFrontmatter(f.texts.get(path)!);
        expect(fm).toMatchObject({'Last Session Date': started, 'Played On': [started], 'Time Played': 1.25});
        expect(body).toContain('#### Playthrough 1 · 2026-11-25 · Session · 1.25 h\r\n\r\nA session\r\n');
        expect(recentChanges()).toHaveLength(1);
        await undo();
        expect(f.texts.get(path)).toBe(before);
        expect(f.forbidden).not.toHaveBeenCalled();
    });

    it('still rejects a session before the start date if a sheet returns an invalid draft', async () => {
        const f = fixture(), before = startedBytes(), file = f.addFile(before);
        f.playSheet.mockResolvedValueOnce({mode: 'session', date: '2026-11-24', hours: '1.25', notes: 'A session'});
        await expect(f.bridge().playInFolder(file, f.scope(), 'session')).rejects.toThrow(/before this playthrough started/u);
        expect(f.texts.get(path)).toBe(before);
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toEqual([]);
    });

    it.each([false, true])('offers only current discard choices and rechecks on save (Wishlist %s)', async enabled => {
        const f = fixture(), file = f.addFile(startedBytes());
        const preference = {enabled};
        cleanups.push(bindWishlist(f.app, () => preference.enabled));
        const pending = openGameSheet(f.app, finishSheet, {}, file, 'discard', today, {playthrough: 1});
        const select = document.querySelector<HTMLSelectElement>('[data-field="Then"] select')!;
        expect([...select.options].map(item => item.value)).toEqual(enabled
            ? ['Queue', 'Backlog', 'Wishlist', 'Index'] : ['Queue', 'Backlog', 'Index']);
        expect(select.value).toBe('Backlog');
        const submit = document.querySelector<HTMLButtonElement>('.library-finish-actions button.mod-warning')!;
        if (enabled) {
            select.value = 'Wishlist';
            select.dispatchEvent(new Event('change'));
            preference.enabled = false;
            submit.click();
            expect(document.body.textContent).toContain('Wishlist is off.');
        }
        select.value = 'Index';
        select.dispatchEvent(new Event('change'));
        submit.click();
        expect(await pending).toMatchObject({mode: 'discard', nextStatus: 'Index'});
    });

    it.each(['Backlog', 'Queue', 'Wishlist', 'Index'])('starts the %s file and reopens with fresh fields despite stale cache and same-title decoys', async status => {
        const f = fixture(), before = fresh(status), file = f.addFile(before);
        const decoys = [other + '/Signal.md', legacy + '/Signal.md', root + '/Another.md'];
        for (const name of decoys) f.addFile(before, name);
        const saved = new Map(f.texts);
        const spy = vi.spyOn(f.raw.vault, 'read');
        const cached = vi.spyOn(f.raw.vault, 'cachedRead');
        const listing = vi.spyOn(f.raw.vault, 'getMarkdownFiles');
        const pending = f.bridge().playInFolder(file, f.scope(), 'start');
        await shown('Start playing');
        expect(document.querySelector('.library-finish-identity h3')?.textContent).toBe('Signal');
        expect(document.querySelector<HTMLSelectElement>('select')!.value).toBe('PC');
        expect(document.querySelectorAll('textarea')).toHaveLength(1);
        expect(f.writes).toEqual([]);
        await submit('start');
        const undoStart = await pending as () => Promise<void>;
        const playing = f.texts.get(path)!;
        expect(playing).toBe(startedBytes(before));
        expect(playing).toContain(personal);
        expect(playing).not.toContain('Queue Position:');
        expect(splitMediaFrontmatter(playing).fm).toMatchObject({Status: 'In Progress', status: 'In Progress',
            'Primary Platform': 'Switch', 'In Progress Started': started,
            'Completion Percentage': 38, 'In Progress Count': 1, Rating: 'A-'});
        expect(recentChanges().map(row => row.label)).toEqual(['Signal · Playing']);
        const session = f.bridge().playInFolder(file, f.scope(), 'session');
        await shown('Log session');
        expect(f.playSheet).toHaveBeenLastCalledWith(file, 'session', expect.objectContaining({
            started, playthrough: 1, frontmatter: expect.objectContaining({Title: 'Signal', Status: 'In Progress'}),
        }), expect.any(Function));
        const choices = document.querySelectorAll<HTMLSelectElement>('select');
        expect(choices).toHaveLength(1);
        expect(choices[0]).toBe(document.querySelector(actionSelector));
        expect(choices[0].value).toBe('session');
        expect([...choices[0].options].map(option => option.value)).toEqual(['session', 'finish']);
        expect(document.querySelector('[data-field="Grade"],[data-field="Platform"]')).toBeNull();
        expect(document.querySelectorAll('textarea')).toHaveLength(1);
        await submit('session');
        const undoSession = await session as () => Promise<void>;
        const logged = f.texts.get(path)!;
        expect(logged).toBe(sessionBytes(playing));
        expect(logged).toContain(personal);
        expect(logged).toContain('Completion Percentage: 38 # leave this alone\r\nPersonal: |\r\n  Keep me.');
        expect(logged).toContain('Title: "Signal" # mine');
        expect(logged).not.toMatch(/[^\r]\n/u);
        expect(recentChanges()).toHaveLength(2);
        expect(f.writes.map(row => row.operation)).toEqual(['process', 'process']);
        f.state.current = selection(other, 2);
        await undoSession();
        expect(f.texts.get(path)).toBe(playing);
        await expect(undoSession()).rejects.toThrow(/no longer available/u);
        await undoStart();
        expect(f.texts).toEqual(saved);
        expect(f.read.mock.calls.every(([target]) => target === file)).toBe(true);
        expect(f.writes.every(write => write.path === path)).toBe(true);
        for (const call of [spy, cached, listing, f.forbidden, f.getPlugin]) expect(call).not.toHaveBeenCalled();
    });

    it.each(modes)('cancels %s, suppresses repeat opens and ignores retired submit controls', async mode => {
        const f = fixture(), before = original(mode), file = f.addFile(before);
        const first = f.bridge().playInFolder(file, f.scope(), mode);
        const second = f.bridge().playInFolder(file, f.scope(), mode);
        await shown(mode === 'start' ? 'Start playing' : 'Log session');
        expect(f.playSheet).toHaveBeenCalledOnce();
        expect(await second).toBeUndefined();
        if (mode === 'session') type('input[type=number]', '2');
        const detached = primary();
        document.querySelector<HTMLButtonElement>('.modal-close-button')!.click();
        if (mode === 'session') {
            expect(document.querySelector('.library-confirm-sheet p')?.textContent).toBe('This session has unsaved changes.');
            discardDraft();
        }
        expect(await first).toBeUndefined();
        detached.click();
        expect(f.texts.get(path)).toBe(before);
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toEqual([]);
        const next = f.bridge().playInFolder(file, f.scope(), mode);
        await submit(mode);
        await next;
        expect(f.writes).toHaveLength(1);
        expect(recentChanges()).toHaveLength(1);
    });

    it('validates the session controls, keeps same-day entries separate and never edits Review or platform', async () => {
        const f = fixture(), before = sessionBytes(), file = f.addFile(before);
        const pending = f.bridge().playInFolder(file, f.scope(), 'session');
        await shown('Log session');
        for (const invalid of ['0', '-1', '']) {
            type('input[type=number]', invalid);
            expect(primary().disabled).toBe(true);
        }
        type('input[type=number]', '0.25');
        type('input[type=date]', '2030-01-01');
        expect(primary().disabled).toBe(true);
        expect(f.writes).toEqual([]);
        type('input[type=date]', today);
        type('textarea', 'Return to [[the ridge]]\nA second line');
        primary().click();
        await pending;
        const {fm, body} = splitMediaFrontmatter(f.texts.get(path)!);
        expect(fm).toMatchObject({'Time Played': 1.5, 'Played On': [today], 'Last Session Date': today,
            'Primary Platform': 'Switch', 'Completion Percentage': 38});
        expect(body).toContain(personal);
        expect(body).toContain('Return to [[the ridge]]\r\nA second line');
        expect(body).toContain('A session');
        expect(body.match(/#### Playthrough 1 · 2026-12-11 · Session/gu)).toHaveLength(2);
    });
});

describe('Game folder authority', () => {
    it.each(['other folder', 'nested', 'legacy folder', 'stale revision', 'forged scope', 'replaced file', 'unsupported mode'])(
        'rejects %s before reading, opening or delegating', async scenario => {
            const f = fixture();
            if (scenario === 'legacy folder') f.state.current = selection(legacy);
            const folder = scenario === 'legacy folder' ? legacy : scenario === 'other folder' ? other : scenario === 'nested' ? root + '/Nested' : root;
            const file = f.addFile(startedBytes(), folder + '/Signal.md');
            const scope = f.scope();
            if (scenario === 'replaced file') f.addFile(startedBytes());
            if (scenario === 'stale revision') f.state.current = selection(root, 2);
            await expect(f.bridge().playInFolder(file, scenario === 'forged scope' ? {...scope} : scope,
                scenario === 'unsupported mode' ? 'finish' as never : 'session')).rejects.toThrow();
            expect(f.read).not.toHaveBeenCalled();
            expect(f.playSheet).not.toHaveBeenCalled();
            expect(f.forbidden).not.toHaveBeenCalled();
            expect(f.writes).toEqual([]);
        });

    it.each([
        ['start', startedBytes()], ['session', fresh()], ['session', startedBytes().replace('Type: game', 'Type: book')],
        ['start', fresh().replace('## Playthroughs', '## Review')], ['session', startedBytes().replace('## Playthroughs', '~~~\r\n## Playthroughs')],
        ['session', startedBytes() + '\r\n> [!warning] Playthrough 2'], ['start', fresh().replace('Title: "Signal"', 'Title: [bad')],
    ] as const)('refuses mismatched or ambiguous bytes before showing %s', async (mode, before) => {
        const f = fixture(), file = f.addFile(before);
        await expect(f.bridge().playInFolder(file, f.scope(), mode)).rejects.toThrow();
        expect(f.read).toHaveBeenCalledExactlyOnceWith(file);
        expect(f.playSheet).not.toHaveBeenCalled();
        expect(f.getPlugin).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
    });

    it.each(modes)('does not show a stale %s sheet after an unresolved read', async mode => {
        const f = fixture(), before = original(mode), file = f.addFile(before);
        const entered = gate(), wait = gate();
        f.read.mockImplementationOnce(async () => {
            entered.release();
            await wait.done;
            return new TextEncoder().encode(before).buffer;
        });
        const pending = f.bridge().playInFolder(file, f.scope(), mode);
        await entered.done;
        f.state.current = selection(other, 2);
        wait.release();
        await expect(pending).rejects.toThrow(/folder settings changed/u);
        expect(f.playSheet).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
    });

    it.each(modes)('rechecks the original %s entry after a cold sheet load, before opening', async mode => {
        const f = fixture(), file = f.addFile(original(mode));
        const entered = gate(), wait = gate(), open = vi.fn();
        f.playSheet.mockImplementationOnce(async (_file, _mode, _context, checkBeforeOpen) => {
            entered.release();
            await wait.done;
            checkBeforeOpen?.();
            open();
            return null;
        });
        const pending = f.bridge().playInFolder(file, f.scope(), mode);
        await entered.done;
        f.state.current = selection(root, 2);
        wait.release();
        await expect(pending).rejects.toThrow(/folder settings changed/u);
        expect(open).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toEqual([]);
    });

    it.each(modes)('refuses a %s sheet resolving another mode, with no fallback', async mode => {
        const f = fixture(), file = f.addFile(original(mode));
        f.playSheet.mockResolvedValueOnce({mode: 'complete', date: today, review: 'Unrelated'});
        await expect(f.bridge().playInFolder(file, f.scope(), mode)).rejects.toThrow(/reopen/u);
        expect(f.forbidden).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
    });
});

describe.each([...modes, 'finish'] as const)('%s publication and exact recovery', action => {
    const mode = action === 'finish' ? 'session' : action;
    const before = action === 'finish' ? sessionBytes() : original(mode);
    const after = action === 'finish'
        ? keepBom(before, applyLibraryGameEdit(withoutBom(before), {mode: 'finish', date: today}, today))
        : mode === 'start' ? startedBytes() : sessionBytes();
    it.each(['changed Review', 'BOM removed', 'changed type', 'replaced file', 'replaced folder', 'swapped selection', 'host unloaded'])(
        'refuses %s inside the process callback', async scenario => {
            const f = fixture(), file = f.addFile(before);
            const initial = new Map(f.texts);
            const process = f.raw.vault.process;
            vi.spyOn(f.raw.vault, 'process').mockImplementationOnce((target, transform) => {
                if (scenario === 'changed Review') initial.set(path, before.replace('A personal review.', 'Subsequent edit.'));
                if (scenario === 'BOM removed') initial.set(path, withoutBom(before));
                if (scenario === 'changed type') initial.set(path, before.replace('Type: game', 'Type: movie'));
                if (scenario === 'replaced file') f.addFile(before);
                if (scenario === 'replaced folder') f.files.set(root, new TFolder(root));
                if (scenario === 'swapped selection') f.state.current = selection(other, 2);
                if (scenario === 'host unloaded') f.state.alive = false;
                f.texts.set(path, initial.get(path)!);
                return process(target, transform);
            });
            const pending = f.bridge().playInFolder(file, f.scope(), mode);
            await submit(action);
            await expect(pending).rejects.toThrow();
            expect(f.texts).toEqual(initial);
            expect(f.writes).toEqual([]);
            expect(recentChanges()).toEqual([]);
        });

    it.each(['revision', 'unload', 'file', 'folder', 'changed bytes', 'moved'])('rechecks %s after a real sheet wait', async scenario => {
        const f = fixture(), file = f.addFile(before);
        const pending = f.bridge().playInFolder(file, f.scope(), mode);
        await shown(mode === 'start' ? 'Start playing' : 'Log session');
        if (scenario === 'revision') f.state.current = selection(root, 3);
        if (scenario === 'unload') f.state.alive = false;
        if (scenario === 'file') f.addFile(before);
        if (scenario === 'folder') f.files.set(root, new TFolder(root));
        if (scenario === 'changed bytes') f.texts.set(path, before + '\r\nHandwritten edit');
        if (scenario === 'moved') file.path = root + '/Renamed.md';
        const expected = new Map(f.texts);
        await submit(action);
        await expect(pending).rejects.toThrow();
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(expected);
        expect(recentChanges()).toEqual([]);
    });

    it.each(['current', 'unload', 'revision', 'newer edit', 'replaced folder', 'replaced file', 'lost acknowledgement'])(
        'does not claim or overwrite an uncertain save while acknowledgement stalls (%s)', async scenario => {
            const f = fixture(), file = f.addFile(before);
            const process = f.raw.vault.process, entered = gate(), wait = gate();
            vi.spyOn(f.raw.vault, 'process').mockImplementationOnce(async (target, transform) => {
                const next = await process(target, transform);
                entered.release();
                await wait.done;
                if (scenario === 'lost acknowledgement') throw new Error('Save not confirmed');
                return next;
            });
            const pending = f.bridge().playInFolder(file, f.scope(), mode);
            await submit(action);
            await entered.done;
            expect(f.texts.get(path)).toBe(after);
            expect(f.writes).toHaveLength(1);
            expect(recentChanges()).toEqual([]);
            expect(document.querySelector('.library-toast')).toBeNull();
            expect(await f.bridge().playInFolder(file, f.scope(), mode)).toBeUndefined();
            expect(f.playSheet).toHaveBeenCalledOnce();
            if (scenario === 'unload') f.state.alive = false;
            if (scenario === 'revision') f.state.current = selection(other, 2);
            if (scenario === 'newer edit') f.texts.set(path, after + ' External edit');
            if (scenario === 'replaced folder') f.files.set(root, new TFolder(root));
            if (scenario === 'replaced file') f.addFile(after);
            wait.release();
            if (scenario === 'current') {
                expect(await pending).toBeTypeOf('function');
                expect(recentChanges()).toHaveLength(1);
                expect(f.writes).toHaveLength(1);
                return;
            }
            if (scenario === 'revision' || scenario === 'unload') {
                await expect(pending).rejects.toThrow();
                expect(f.texts.get(path)).toBe(before);
                expect(f.writes.map(write => write.content)).toEqual([after, before]);
            } else {
                await expect(pending).rejects.toMatchObject({hasPartialWrites: true});
                expect(f.writes).toHaveLength(1);
                expect(f.texts.get(path)).toBe(scenario === 'newer edit' ? after + ' External edit' : after);
            }
            expect(recentChanges()).toEqual([]);
            expect(document.querySelector('.library-toast')).toBeNull();
        });

    it('never overwrites a newer edit at rollback and reports partial publication', async () => {
        const f = fixture(), file = f.addFile(before), process = f.raw.vault.process;
        vi.spyOn(f.raw.vault, 'process').mockImplementationOnce(async (target, transform) => {
            const result = await process(target, transform);
            f.state.current = selection(other, 2);
            return result;
        }).mockImplementationOnce((target, transform) => {
            f.texts.set(path, after + ' Handwritten');
            return process(target, transform);
        });
        const pending = f.bridge().playInFolder(file, f.scope(), mode);
        await submit(action);
        await expect(pending).rejects.toMatchObject({hasPartialWrites: true});
        expect(f.writes.map(write => write.content)).toEqual([after]);
        expect(f.texts.get(path)).toBe(after + ' Handwritten');
        expect(recentChanges()).toEqual([]);
    });

    it('does not even ask the vault to process a file that moved out of scope before Undo', async () => {
        const f = fixture(), file = f.addFile(before);
        const pending = f.bridge().playInFolder(file, f.scope(), mode);
        await submit(action);
        const undo = await pending as () => Promise<void>;
        const process = vi.spyOn(f.raw.vault, 'process');
        file.path = other + '/Signal.md';
        f.texts.set(file.path, after);
        await expect(undo()).rejects.toThrow(/moved or was replaced/u);
        expect(process).not.toHaveBeenCalled();
        expect(f.texts.get(file.path)).toBe(after);
    });

    if (action !== 'finish') it('can retry Undo after a newer sheet is dismissed', async () => {
        const f = fixture(), file = f.addFile(before);
        const pending = f.bridge().playInFolder(file, f.scope(), mode);
        await submit(mode);
        const undo = await pending as () => Promise<void>;
        const second = f.bridge().playInFolder(file, f.scope(), 'session');
        await shown('Log session');
        await expect(undo()).rejects.toMatchObject({retryableUndo: true});
        expect(f.writes).toHaveLength(1);
        document.querySelector<HTMLButtonElement>('.modal-close-button')!.click();
        expect(await second).toBeUndefined();
        await undo();
        expect(f.texts.get(path)).toBe(before);
    });

    it.each(['new edit', 'same bytes different file', 'folder replaced', 'unload', 'unconfirmed restore'])(
        'guards the exact Undo at mutation (%s)', async scenario => {
            const f = fixture(), file = f.addFile(before), process = f.raw.vault.process;
            const pending = f.bridge().playInFolder(file, f.scope(), mode);
            await submit(action);
            const undo = await pending as () => Promise<void>;
            vi.spyOn(f.raw.vault, 'process').mockImplementationOnce(async (target, transform) => {
                if (scenario === 'new edit') f.texts.set(path, after + ' Changed');
                if (scenario === 'same bytes different file') f.addFile(after);
                if (scenario === 'folder replaced') f.files.set(root, new TFolder(root));
                if (scenario === 'unload') f.state.alive = false;
                const result = await process(target, transform);
                if (scenario === 'unconfirmed restore') throw new Error('Restore not confirmed');
                return result;
            });
            if (scenario === 'unconfirmed restore') {
                await expect(undo()).rejects.toMatchObject({hasPartialWrites: true});
                f.texts.set(path, after);
                await expect(undo()).rejects.toThrow(/no longer available/u);
                expect(f.writes).toHaveLength(2);
            } else {
                await expect(undo()).rejects.toThrow();
                expect(f.writes).toHaveLength(1);
            }
            expect(f.texts.get(path)).toBe(scenario === 'new edit' ? after + ' Changed' : after);
        });
});

describe('first Game completion date preference', () => {
    const release = '2026-11-26';
    const preset = () => [...document.querySelectorAll<HTMLButtonElement>('.library-quick-date')].find(button => button.textContent === 'On release');
    it('offers an eligible release independently of the default and saves the chosen day', async () => {
        const f = fixture(), file = f.addFile(fresh());
        const pending = openGameSheet(f.app, finishSheet, {}, file, 'complete', today,
            {frontmatter: {'Original Release': release, release_date_precision: 'day'}});
        expect(document.querySelector<HTMLInputElement>('input[type=date]')!.value).toBe(today);
        preset()!.click();
        primary().click();
        expect(await pending).toMatchObject({mode: 'complete', date: release});
    });
    it.each([
        {mode: 'complete', fields: {}, expected: release},
        {mode: 'finish', fields: {}, expected: release},
        {mode: 'finish', fields: {'Played On': ['2026-11-29', started], 'Last Session Date': started}, expected: today},
        {mode: 'finish', fields: {'Release Date': '2016-01-01'}, expected: today},
        {mode: 'complete', fields: {'Release Date': '2016'}, expected: today},
        {mode: 'finish', fields: {'Original Release': '2026-11-27'}, expected: today},
        {mode: 'finish', fields: {'Release Date': '2026-12-12'}, expected: today},
        {mode: 'complete', fields: {release_date_precision: 'year'}, expected: today},
        {mode: 'complete', fields: {'Date Completed': '2026-11-27'}, expected: today},
        {mode: 'finish', fields: {'In Progress Count': 2}, expected: today},
        {mode: 'start', fields: {}, expected: today},
        {mode: 'dates', fields: {}, expected: started},
    ] as const)('seeds $mode with $fields and preserves an edit', async ({mode, fields, expected}) => {
        const f = fixture(), file = f.addFile(fresh());
        cleanups.push(bindFinishDateDefault(f.app, () => 'release'));
        const pending = openGameSheet(f.app, finishSheet, {}, file, mode, today,
            {started, frontmatter: {Title: 'Signal', 'Release Date': release, ...fields}});
        expect(document.querySelector<HTMLInputElement>('input[type=date]')!.value).toBe(expected);
        expect(Boolean(preset())).toBe(expected === release);
        expect(f.writes).toEqual([]);
        type('input[type=date]', '2026-11-30');
        primary().click();
        expect(await pending).toMatchObject({mode, date: '2026-11-30'});
        expect(f.writes).toEqual([]);
    });
    it('refreshes the date when a finish default already has a preset', async () => {
        const f = fixture(), file = f.addFile(fresh());
        cleanups.push(bindFinishDateDefault(f.app, () => 'release'));
        const yesterday = '2026-12-10';
        const pending = openGameSheet(f.app, finishSheet, {}, file, 'session', today,
            {started, finishFrom: started, frontmatter: {'Release Date': yesterday}});
        await chooseFinish();
        expect(preset()).toBeUndefined();
        expect(document.querySelector('.library-quick-date-face time')!.getAttribute('datetime')).toBe(yesterday);
        expect(document.querySelector('.library-quick-date.is-on')?.textContent).toBe('Yesterday');
        expect(document.querySelector<HTMLButtonElement>('.is-week-later')!.disabled).toBe(false);
        primary().click();
        expect(await pending).toEqual({mode: 'finish', date: yesterday});
    });
    it('seeds only an explicit Finish in the scoped session and keeps an edited date', async () => {
        const f = fixture(), before = startedBytes(fresh().replace('Type: game', 'Type: game\r\nRelease Date: "' + release + '"'));
        const file = f.addFile(before);
        cleanups.push(bindFinishDateDefault(f.app, () => 'release'));
        const pending = f.bridge().playInFolder(file, f.scope(), 'session');
        await shown('Log session');
        const date = document.querySelector<HTMLInputElement>('input[type=date]')!;
        const check = (value: string) => {
            expect(date.value).toBe(value);
            expect(document.querySelector('.library-quick-date-face time')!.getAttribute('datetime')).toBe(value);
            expect(document.querySelector('.library-quick-date.is-on')?.textContent).toBe(value === today ? 'Today' : 'On release');
            expect(document.querySelector<HTMLButtonElement>('.is-day-later')!.disabled).toBe(value === today);
            expect(Boolean(preset())).toBe(value === release);
        };
        check(today);
        await chooseFinish();
        check(release);
        type(actionSelector, 'session');
        check(today);
        type('input[type=date]', '2026-11-29');
        type(actionSelector, 'finish');
        expect(date.value).toBe('2026-11-29');
        expect(f.texts.get(path)).toBe(before);
        primary().click();
        await pending;
        expect(splitMediaFrontmatter(f.texts.get(path)!).fm['Date Completed']).toBe('2026-11-29');
    });
});

it.each(['finish', 'complete'] as const)('keeps a %s Review editable when it contains an old Game callout', async mode => {
    const f = fixture(), file = f.addFile(fresh());
    const pending = openGameSheet(f.app, finishSheet, {}, file, mode, today, {started, frontmatter: {Title: 'Signal'}});
    const selector = 'textarea[aria-label="Review"]';
    const marker = '> [!warning|no-icon] Playthrough 7';
    for (const value of [marker, '~~~md\n' + marker + '\n~~~']) {
        type(selector, value);
        expect(primary().disabled).toBe(true);
        primary().click();
        expect(document.body.textContent).toContain('playthrough callout from Review');
        expect(document.querySelector<HTMLTextAreaElement>(selector)!.value).toBe(value);
    }
    type(selector, '> Playthrough 7 was terrific.');
    expect(primary().disabled).toBe(false);
    primary().click();
    expect(await pending).toMatchObject({mode, review: '> Playthrough 7 was terrific.'});
});
