// Stage in plugin/tests. The host setup follows movie-add-theater-identity.test.ts.
// Resolve the selection by the visible label before asserting its underlying link.
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import moment from 'moment';
import {registerLibraryMediaCommands} from '../src/library-media-commands';
import {MediaCommandController} from '../src/media-commands';
import type {MediaFolderRevision} from '../src/media-folders';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {TemplaterCompat, type MomentFactory} from '../src/templater-compat';
import {clearRecentChanges} from '../src/undo-toast';
import {createMockApp, installObsidianDom, TFile, TFolder} from './obsidian-mock';

// Supply Obsidian host controls only. Leave the registered command, picker,
// vendor scripts, scopes, write queue and receipt actions wired together.
vi.mock('obsidian', async importOriginal => {
    const host = await importOriginal<typeof import('./obsidian-mock')>();
    class Setting {
        settingEl: HTMLElement;
        constructor(parent: HTMLElement) {this.settingEl = parent.createDiv();}
        setName(name: string) {this.settingEl.dataset.field = name; return this;}
        setClass(cls: string) {this.settingEl.addClass(cls); return this;}
        addDropdown(build: (c: InstanceType<typeof host.DropdownComponent>) => void) {build(new host.DropdownComponent(this.settingEl)); return this;}
        addTextArea(build: (c: InstanceType<typeof host.TextAreaComponent>) => void) {build(new host.TextAreaComponent(this.settingEl)); return this;}
        addText(build: (c: InstanceType<typeof host.TextComponent>) => void) {build(new host.TextComponent(this.settingEl)); return this;}
        addToggle(build: (c: InstanceType<typeof host.ToggleComponent>) => void) {build(new host.ToggleComponent(this.settingEl)); return this;}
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
        open() {
            document.body.append(this.containerEl);
            this.modalEl.createEl('button', {cls: 'modal-close-button', text: 'Close'}).onclick = () => this.close();
            this.onOpen();
        }
        close() {this.onClose(); this.containerEl.remove();}
        onOpen() {}
        onClose() {}
    }
    class Notice {
        containerEl = document.body.createDiv('notice');
        messageEl = this.containerEl.createDiv('notice-message');
        constructor(content: string | DocumentFragment) {this.messageEl.append(content);}
        hide() {this.containerEl.remove();}
    }
    return {...host, Modal, Notice, Setting, SettingGroup};
});

const standard = 'Library/Movies', chosen = 'Cinema/Features';
const theaters = 'Areas/Places/Movie Theaters';
const venue = theaters + '/Pier Cinema.md', link = '[[' + theaters + '/Pier Cinema|Pier Cinema]]';
const nested = theaters + '/Archive/Pier Cinema.md', other = theaters + '/Other Cinema.md';
const archiveLink = '[[' + theaters + '/Archive/Pier Cinema|Pier Cinema]]';
const title = 'Blue Kite';
const cleanup: Array<() => void> = [];
afterEach(() => {
    document.querySelector<HTMLButtonElement>('.modal-close-button')?.click();
    while (cleanup.length) cleanup.pop()!();
    clearRecentChanges();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

const button = (selector: string, label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>(selector)].find(el => el.textContent === label);
const dropdown = (name: string) => {
    const active = document.querySelector('.jp-step') ?? document.querySelector('.jp-aside')!;
    return active.querySelector<HTMLSelectElement>('[data-field="' + name + '"] select')!;
};
function choose(name: string, value: string) {
    const field = dropdown(name);
    field.value = value;
    expect(field.value, name).toBe(value);
    field.dispatchEvent(new Event('change', {bubbles: true}));
}
const submit = () => document.querySelector<HTMLButtonElement>('.jp-step .mod-cta')
    ?? document.querySelector<HTMLButtonElement>('.jp-actions .mod-cta')!;
const undo = () => button('.jp-toast button', 'Undo');
async function save() {
    expect(submit().disabled).toBe(false);
    submit().click();
    await vi.waitFor(() => expect(document.querySelector('.jp-toast')).not.toBeNull());
    return document.querySelector('.jp-toast')!.textContent;
}

async function open(root: string, pane: boolean) {
    installObsidianDom();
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
    const m = createMockApp(), vault = m.raw.vault;
    for (const folder of [root, theaters, theaters + '/Archive']) m.files.set(folder, new TFolder(folder));
    function put(path: string, text: string) {
        const previous = m.files.get(path);
        const file = m.addFile(path, text);
        const parent = file.parent!;
        parent.children = parent.children.filter(item => item !== previous);
        parent.children.push(file);
        return file;
    }
    const movie = root + '/Local alias.md';
    put(movie, '---\nType: movie\nTitle: Blue Kite\nStatus: Queue\nQueue Position: 7\ntmdb_id: 802\n---\nOriginal notes.  \n');
    const counts = 'Viewing Count: 0 # keep\nMovie Count: 0\n---\nTheater prose.  \r\n';
    const typed = '---\nType: Movie Theater\n' + counts;
    put(venue, typed);
    put(nested, typed.replace('Movie Count: 0', 'Movie Count: 11'));
    put(other, typed);
    put(theaters + '/Plans.md', '---\nType: Project\n---\nPrivate');
    const before = new Map(m.texts);
    const fm = (path: string) => splitMediaFrontmatter(m.texts.get(path)!).fm;
    const reads = vi.spyOn(vault.adapter, 'read');
    Object.assign(vault, {
        configDir: '.obsidian',
        getFolderByPath: (path: string) => m.files.get(path) instanceof TFolder ? m.files.get(path) : null,
        readBinary: async (file: TFile) => new TextEncoder().encode(await vault.adapter.read(file.path)).buffer,
    });
    Object.assign(m.raw.metadataCache, {
        on: vault.on, offref: vault.offref, getFileCache: (file: TFile) => ({frontmatter: fm(file.path)}),
    });
    const network = vi.fn(() => {throw new Error('No network in this test');});
    const getSecret = vi.fn(() => null);
    vi.stubGlobal('JackLibrary', {api: {v1: {providers: {tmdb: {request: network, details: network}}}}});
    vi.stubGlobal('fetch', network);
    vi.stubGlobal('requestUrl', network);
    vi.stubGlobal('app', m.app);
    vi.stubGlobal('moment', () => moment('2026-05-07'));
    const read = (): MediaFolderRevision => root === standard ? {revision: 0, selection: undefined}
        : {revision: 1, selection: {version: 1, paths: {movie: root}}};
    let run!: NonNullable<obsidian.Command['checkCallback']>;
    class Host extends obsidian.Plugin {
        addCommand(command: obsidian.Command) {
            if (command.id === 'add-movie') run = command.checkCallback!;
            return command;
        }
    }
    const plugin = new Host(m.app, {} as never);
    Object.assign(m.raw, {secretStorage: {getSecret}, plugins: {getPlugin: (id: string) => id === 'jack-library' ? plugin : null}});
    const compat = new TemplaterCompat(m.app, {...obsidian, requestUrl: network},
        moment as MomentFactory, read, read, read, read);
    const controller = new MediaCommandController({app: m.app, compat, ready: async () => true});
    cleanup.push(() => {controller.dispose(); compat.disposeAddMedia(); plugin.unload();});
    const failed = vi.fn();
    registerLibraryMediaCommands(plugin, () => controller, () => true, async () => {}, failed);
    expect(run(true)).toBe(true);
    expect(run(false)).toBe(true);
    await vi.waitFor(() => expect(controller.canRun('add-movie')).toBe(true), {timeout: 4000});
    expect(failed).not.toHaveBeenCalled();
    button('button', 'Library')!.click();
    if (pane) Object.defineProperty(document.querySelector('.jp-aside')!, 'offsetWidth', {value: 440, configurable: true});
    document.querySelector<HTMLButtonElement>('.jp-actions .jp-seg button[data-value=Completed]')!.click();
    const row = () => [...document.querySelectorAll<HTMLButtonElement>('.jp-results button[role=option]')]
        .find(candidate => candidate.textContent?.includes(title));
    await vi.waitFor(() => expect(row()).toBeDefined());
    row()!.click();
    if (pane) {
        await vi.waitFor(() => expect(dropdown('Viewing grade')).not.toBeNull());
    } else {
        document.querySelector<HTMLButtonElement>('.jp-actions .mod-cta')!.click();
        await vi.waitFor(() => expect(document.querySelector('.jp-step h2')?.textContent).toBe('Rate and log'));
    }
    choose('Viewing grade', 'A-');
    choose('Watched on', 'Theater');
    expect(m.writes).toEqual([]);
    const paths = () => m.writes.map(write => write.path);
    const theaterReads = () => [...new Set(reads.mock.calls.map(([path]) => path).filter(path => path.startsWith(theaters + '/')))];
    return {m, before, paths, theaterReads, network, movie, fm};
}

function pickByDisplayedName(label: string) {
    const select = dropdown('Theater');
    const choices = [...select.options].filter(option => option.label === label && !option.disabled && !option.hidden);
    expect(choices.map(option => option.value), 'Exactly one visible ' + label).toHaveLength(1);
    select.selectedIndex = choices[0].index;
    select.dispatchEvent(new Event('change', {bubbles: true}));
    return select.value;
}

describe.each([standard, chosen])('existing Movie Add theater labels under %s', root => {
    it.each([false, true])('distinguishes the archive and links the direct venue without modifying it (desktop pane=%s)', async pane => {
        const f = await open(root, pane);
        const choices = () => Object.fromEntries([...dropdown('Theater').options]
            .filter(option => option.value).map(option => [option.value, option.label]));
        const expected = {
            [link]: venue.slice(0, -3),
            [archiveLink]: nested.slice(0, -3),
            ['[[' + theaters + '/Other Cinema|Other Cinema]]']: 'Other Cinema',
        };
        expect(choices()).toEqual(expected);
        expect(pickByDisplayedName(venue.slice(0, -3))).toBe(link);
        choose('Watched on', '');
        choose('Watched on', 'Theater');
        expect(choices()).toEqual(expected);
        expect(dropdown('Theater').value).toBe(link);
        expect(f.m.writes).toEqual([]);
        const message = await save();
        expect(f.paths(), message ?? '').toEqual([f.movie]);
        expect(f.theaterReads()).toEqual([venue]);
        expect(f.fm(f.movie)).toMatchObject({Status: 'Completed', Rating: 'A-', Theater: [link]});
        expect(f.m.texts.get(venue)).toBe(f.before.get(venue)!);
        expect(f.m.texts.get(nested)).toBe(f.before.get(nested));
        expect(f.m.texts.get(other)).toBe(f.before.get(other));
        undo()!.click();
        await vi.waitFor(() => expect(document.querySelector('.jp-toast')?.textContent).toContain('Undid '));
        expect(f.paths()).toEqual([f.movie, f.movie]);
        expect(f.m.texts).toEqual(f.before);
        expect(f.network).not.toHaveBeenCalled();
    });

    it('links a typed archived venue without any paired write', async () => {
        const f = await open(root, false);
        expect(pickByDisplayedName(nested.slice(0, -3))).toBe(archiveLink);
        const message = await save();
        expect(f.paths(), message ?? '').toEqual([f.movie]);
        expect(f.theaterReads()).toEqual([nested]);
        expect(f.fm(f.movie).Theater).toEqual([archiveLink]);
        expect(f.m.texts.get(nested)).toBe(f.before.get(nested));
        undo()!.click();
        await vi.waitFor(() => expect(f.m.texts).toEqual(f.before));
        expect(f.network).not.toHaveBeenCalled();
    });
});
