import {bindTestProviders} from './add-provider-fixture';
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
const venue = theaters + '/Small Cinema.md', link = '[[' + theaters + '/Small Cinema|Small Cinema]]';
const nested = theaters + '/Notes/Small Cinema.md', other = theaters + '/Other Cinema.md';
const double = venue + '.md', doubleLink = '[[' + venue + '|Small Cinema.md]]';
const title = 'Blue Kite', result = {id: 802, title, release_date: '2026-01-15'};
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

async function open(root: string, options: {generated?: boolean; lowercase?: boolean; doubled?: boolean; provider?: boolean; pane?: boolean} = {}) {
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
    for (const folder of [root, theaters, theaters + '/Notes']) m.files.set(folder, new TFolder(folder));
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
    const generated = '---\nType: Movie Theater\nOfficial Name: Small Cinema\nnotetoolbar: Movie Theater\nOwner: Me\n' + counts;
    const original = put(venue, options.generated ? generated : options.lowercase ? typed.replace('Type: Movie Theater', 'type: movie-theater') : typed);
    put(nested, typed);
    put(other, generated);
    if (options.doubled) put(double, typed);
    const before = new Map(m.texts);
    const replace = () => put(venue, m.texts.get(venue)!);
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
    const request = vi.fn(async (path: string) => path.startsWith('genre/') ? {genres: []}
        : path === 'movie/' + result.id ? result : {results: path === 'search/movie' ? [result] : []});
    const details = vi.fn(async () => result);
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
    bindTestProviders(compat, () => ({tmdb:{request, details}}));
    const controller = new MediaCommandController({app: m.app, compat, ready: async () => true});
    cleanup.push(() => {controller.dispose(); compat.disposeAddMedia(); plugin.unload();});
    const failed = vi.fn();
    registerLibraryMediaCommands(plugin, () => controller, () => true, async () => {}, failed);
    expect(run(true)).toBe(true);
    expect(run(false)).toBe(true);
    await vi.waitFor(() => expect(controller.canRun('add-movie')).toBe(true), {timeout: 4000});
    expect(failed).not.toHaveBeenCalled();
    if (!options.provider) button('button', 'Library')!.click();
    if (options.pane) Object.defineProperty(document.querySelector('.jp-aside')!, 'offsetWidth', {value: 440, configurable: true});
    document.querySelector<HTMLButtonElement>('.jp-actions .jp-seg button[data-value=Completed]')!.click();
    if (options.provider) {
        const input = document.querySelector<HTMLInputElement>('.jp:not(.jp-step) .jp-input')!;
        input.value = title;
        input.dispatchEvent(new Event('input', {bubbles: true}));
    }
    const row = () => [...document.querySelectorAll<HTMLButtonElement>('.jp-results button[role=option]')]
        .find(candidate => candidate.textContent?.includes(title));
    await vi.waitFor(() => expect(row()).toBeDefined());
    row()!.click();
    if (options.pane) {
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
    const refuse = async (expectedWrites: string[] = []) => {
        const entered = new Map(m.texts);
        const message = await save();
        expect(paths(), message ?? '').toEqual(expectedWrites);
        expect(message).toContain("Couldn't add");
        expect(undo()).toBeUndefined();
        expect(m.texts).toEqual(entered);
    };
    const roundTrip = async (place = link) => {
        const target = place.startsWith('[[') ? place.split('|')[0].slice(2) + '.md' : undefined;
        const message = await save();
        const changes = [movie];
        expect(paths(), message ?? '').toEqual(changes);
        expect(theaterReads()).toEqual(target ? [target] : []);
        expect(fm(movie)).toMatchObject({Status: 'Completed', Rating: 'A-', Theater: [place]});
        expect(m.texts.get(movie)).not.toContain('selectedTheater');
        for (const [path, original] of before) {
            if (path === movie) continue;
            expect(m.texts.get(path)).toBe(original);
        }
        expect(document.querySelectorAll('.jp-toast')).toHaveLength(1);
        undo()!.click();
        await vi.waitFor(() => expect(document.querySelector('.jp-toast')?.textContent).toContain('Undid '));
        expect(paths()).toEqual([movie, movie]);
        expect(m.texts).toEqual(before);
        expect(network).not.toHaveBeenCalled();
        expect(details).not.toHaveBeenCalled();
        if (options.provider) expect(request.mock.calls.map(([path]) => path)).toContain('search/movie');
        else expect(request).not.toHaveBeenCalled();
    };
    return {...m, vault, movie, original, replace, paths, refuse, roundTrip, theaterReads};
}

describe.each([standard, chosen])('registered existing Movie theater selection in %s', root => {
    it.each([false, true])('preserves only the chosen venue across redraw and exact Undo (generated=%s)', async generated => {
        const f = await open(root, {generated, provider: generated});
        const retired = dropdown('Theater');
        const options = [...retired.options].filter(item => item.value);
        expect(options).toHaveLength(3);
        expect(Object.fromEntries(options.map(item => [item.value, item.label]))).toEqual({
            ['[[' + theaters + '/Other Cinema|Other Cinema]]']: 'Other Cinema',
            [link]: theaters + '/Small Cinema',
            ['[[' + theaters + '/Notes/Small Cinema|Small Cinema]]']: theaters + '/Notes/Small Cinema',
        });
        choose('Theater', link);
        choose('Watched on', '');
        choose('Watched on', 'Theater');
        expect(dropdown('Theater').value).toBe(link);
        expect(retired.isConnected).toBe(false);
        retired.value = '[[' + theaters + '/Other Cinema|Other Cinema]]';
        retired.dispatchEvent(new Event('change', {bubbles: true}));
        await f.roundTrip();
    });

    it('requires a new explicit choice when a redraw finds another handle at the same path', async () => {
        const f = await open(root);
        choose('Theater', link);
        f.replace();
        choose('Watched on', '');
        choose('Watched on', 'Theater');
        expect(dropdown('Theater').value).toBe('');
        expect(submit().disabled).toBe(true);
        expect(f.paths()).toEqual([]);
        choose('Theater', link);
        await f.roundTrip();
    });

    it.each(['Plex', 'Service or format'])('does not reuse or read a stale theater after switching to %s', async mode => {
        const f = await open(root);
        choose('Theater', link);
        f.replace();
        choose('Watched on', 'Service or format');
        {
            const service = document.querySelector<HTMLInputElement>('.jp-step [data-field=Name] input')!;
            service.value = mode === 'Plex' ? 'Plex' : 'Hulu';
            service.dispatchEvent(new Event('input', {bubbles:true}));
        }
        await f.roundTrip(mode === 'Service or format' ? 'Hulu' : 'Plex');
    });

    it('rejects an eligible same-path replacement after selection, even with identical bytes', async () => {
        const f = await open(root);
        choose('Theater', link);
        expect(f.replace()).not.toBe(f.original);
        await f.refuse();
        expect(f.theaterReads()).toEqual([]);
    });

    it('binds the original rendered choice even when replaced before change is delivered', async () => {
        const f = await open(root, {generated: true});
        f.replace();
        choose('Theater', link);
        await f.refuse();
    });

    it('never directs a .md.md selection to its .md sibling', async () => {
        const f = await open(root, {doubled: true});
        expect([...dropdown('Theater').options].map(o => o.value)).not.toContain(doubleLink);
        expect(f.paths()).toEqual([]);
        expect(f.theaterReads()).toEqual([]);
    });

    it('rechecks the selected handle inside the first Movie publication callback', async () => {
        const f = await open(root);
        choose('Theater', link);
        const process = f.vault.process;
        vi.spyOn(f.vault, 'process').mockImplementationOnce((file, edit) =>
            process(file, current => { f.replace(); return edit(current); }));
        await f.refuse();
    });

    it('restores the Movie if the venue changes immediately after movie publication', async () => {
        const f = await open(root);
        choose('Theater', link);
        const process = f.vault.process;
        vi.spyOn(f.vault, 'process').mockImplementation((file, edit) => process(file, current => {
            const result = edit(current);
            if (file.path === f.movie && f.files.get(venue) === f.original) f.replace();
            return result;
        }));
        await f.refuse([f.movie, f.movie]);
        expect(f.files.get(venue)).not.toBe(f.original);
    });
});

describe('theater choice ownership', () => {
    it('uses the same choice and exact Undo in the desktop pane with a lowercase movie-theater type', async () => {
        const f = await open(chosen, {pane: true, lowercase: true});
        choose('Theater', link);
        await f.roundTrip();
    });

    it('refuses a replacement for an existing title selected from provider results', async () => {
        const f = await open(chosen, {generated: true, provider: true});
        choose('Theater', link);
        f.replace();
        await f.refuse();
        expect(f.theaterReads()).toEqual([]);
    });

    it.each(['Theater', 'Watched on'])('a preview behind the active step cannot silently change %s', async name => {
        vi.useFakeTimers();
        const f = await open(chosen, {pane: true});
        choose('Theater', link);
        // Set the original field while its pane is visible. Narrow to the step
        // layout before sending a late event to that same covered control.
        const original = document.querySelector('.jp-aside [data-field="' + name + '"] select')!;
        expect(original).toBeTruthy();
        Object.defineProperty(document.querySelector('.jp-aside')!, 'offsetWidth', {value: 0});
        window.dispatchEvent(new Event('resize'));
        document.querySelector<HTMLButtonElement>('.jp-actions .mod-cta')!.click();
        await vi.advanceTimersByTimeAsync(200);
        expect(document.querySelector('.jp-step h2')?.textContent).toBe('Rate and log');
        const preview = document.querySelector<HTMLSelectElement>('.jp[hidden] .jp-aside [data-field="' + name + '"] select')!;
        expect(preview === original).toBe(true);
        if (name === 'Watched on') {
            choose('Watched on', 'Service or format');
            const service = document.querySelector<HTMLInputElement>('.jp-step [data-field=Name] input')!;
            service.value = 'Plex';
            service.dispatchEvent(new Event('input', {bubbles:true}));
        }
        preview.value = name === 'Watched on' ? 'Theater' : '[[' + theaters + '/Other Cinema|Other Cinema]]';
        preview.dispatchEvent(new Event('change', {bubbles: true}));
        const expected = name === 'Watched on' ? 'Plex' : link;
        expect(dropdown(name).value).toBe(name === 'Watched on' ? 'Service or format' : expected);
        await f.roundTrip(expected);
    });

    it('refuses a selected handle moved to another theater folder, even at the same path', async () => {
        const f = await open(chosen);
        choose('Theater', link);
        const replacement = new TFolder(theaters);
        f.files.set(theaters, replacement);
        f.original.parent = replacement;
        replacement.children.push(f.original);
        await f.refuse();
        expect(f.theaterReads()).toEqual([]);
    });

    it('links the exact typed nested duplicate without touching either venue', async () => {
        const f = await open(chosen);
        const value = '[[' + theaters + '/Notes/Small Cinema|Small Cinema]]';
        choose('Theater', value);
        await f.roundTrip(value);
    });

    it('does not complete against a handle whose fresh bytes no longer describe a theater', async () => {
        const f = await open(chosen);
        choose('Theater', link);
        f.texts.set(venue, f.texts.get(venue)!.replace('Type: Movie Theater', 'Type: diary'));
        await f.refuse();
        expect(f.paths()).toEqual([]);
    });

    it('a replacement after success stays untouched by the movie-only Undo', async () => {
        const f = await open(chosen);
        choose('Theater', link);
        await save();
        const copy = f.replace();
        undo()!.click();
        await vi.waitFor(() => expect(f.paths()).toEqual([f.movie, f.movie]));
        expect(f.files.get(venue)).toBe(copy);
        expect(f.texts.get(venue)).toContain('Count: 0');
    });
});
