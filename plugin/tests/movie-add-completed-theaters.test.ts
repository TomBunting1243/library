import {bindFinishDateDefault} from '../src/finish-date-default';
import {bindTestProviders} from './add-provider-fixture';
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import moment from 'moment';
import {bundledAddScripts} from '../src/bundled-add-media';
import {registerLibraryMediaCommands} from '../src/library-media-commands';
import {MediaCommandController} from '../src/media-commands';
import {MediaCreationWriter} from '../src/media-creation';
import type {MediaFolderRevision} from '../src/media-folders';
import {editMediaFrontmatter, splitMediaFrontmatter} from '../src/media-frontmatter';
import {TemplaterCompat, type MomentFactory} from '../src/templater-compat';
import {clearRecentChanges} from '../src/undo-toast';
import {createMockApp, installObsidianDom, TFile, TFolder} from './obsidian-mock';

// Supply Obsidian host controls only. Leave the registered command, picker,
// vendor scripts, scopes, write queue and receipt actions wired together.
vi.mock('obsidian', async importOriginal => {
    const host = await importOriginal<typeof import('./obsidian-mock')>();
    class Text extends host.TextComponent {
        onChanged() {this.inputEl.dispatchEvent(new Event('input', {bubbles: true}));}
    }
    class Setting {
        settingEl: HTMLElement;
        constructor(parent: HTMLElement) {this.settingEl = parent.createDiv('setting-item');}
        setName(name: string) {this.settingEl.dataset.field = name; return this;}
        setClass(cls: string) {this.settingEl.addClass(cls); return this;}
        addDropdown(build: (c: InstanceType<typeof host.DropdownComponent>) => void) {build(new host.DropdownComponent(this.settingEl)); return this;}
        addTextArea(build: (c: InstanceType<typeof host.TextAreaComponent>) => void) {build(new host.TextAreaComponent(this.settingEl)); return this;}
        addText(build: (c: Text) => void) {build(new Text(this.settingEl)); return this;}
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
    return {...host, Modal, Notice, Setting, SettingGroup, TextComponent: Text};
});

const standard = 'Library/Movies', chosen = 'Cinema/Features';
const theaters = 'Areas/Places/Movie Theaters';
const venue = theaters + '/Small Cinema.md', link = '[[' + theaters + '/Small Cinema|Small Cinema]]';
const archive = theaters + '/Notes/Archive.md', nested = theaters + '/Notes/Old Cinema.md';
const unrelated = theaters + '/Other Cinema.md';
const title = 'Blue Kite', result = {id: 802, title, release_date: '2026-01-15'};
const catalogMovie = {
    ...result,
    runtime: 104,
    overview: 'A courier follows a kite to the coast.',
    genres: [{name: 'Drama'}],
    credits: {
        crew: [{job: 'Director', name: 'Kenji Arata'}, {job: 'Writer', name: 'Jo Bell'}],
        cast: [{name: 'Kit Walsh'}],
    },
    external_ids: {imdb_id: 'tt1234567'},
};
const cleanup: Array<() => void> = [];
afterEach(() => {
    document.querySelector<HTMLButtonElement>('.modal-close-button')?.click();
    while (cleanup.length) cleanup.pop()!();
    clearRecentChanges();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

function observeWriters() {
    type Method = (...args: unknown[]) => Promise<unknown>;
    type Theater = {syncMovieTheaterCounts: Method; planMovieTheaterCounts: Method};
    type Library = {replaceExistingMovie(file: TFile, payload: unknown, options: {
        scopedExisting?: {file: TFile; path: string};
    }): Promise<unknown>};
    const scripts = bundledAddScripts as unknown as {
        MovieTheaterUtils: (...args: unknown[]) => Theater;
        MovieLibraryUtils: (...args: unknown[]) => Library;
    };
    const factory = scripts.MovieTheaterUtils;
    const library = scripts.MovieLibraryUtils;
    const sync = vi.fn(), plan = vi.fn(), scopes: Array<string | undefined> = [];
    // Trap any attempt to call the retired venue writers during a title-only action.
    const constructed = vi.spyOn(scripts, 'MovieTheaterUtils').mockImplementation((...args) => {
        const utils = factory(...args);
        utils.syncMovieTheaterCounts = sync;
        utils.planMovieTheaterCounts = plan;
        return utils;
    });
    vi.spyOn(scripts, 'MovieLibraryUtils').mockImplementation((...args) => {
        const utils = library(...args), replace = utils.replaceExistingMovie;
        utils.replaceExistingMovie = (file, payload, options) => {
            const scope = options?.scopedExisting;
            scopes.push(scope?.file === file ? scope.path : undefined);
            return replace(file, payload, options);
        };
        return utils;
    });
    return {constructed, sync, plan, scopes, creation: vi.spyOn(MediaCreationWriter.prototype, 'commit')};
}

type HistoryProof = 'rewatches' | 'requeued' | 'unknown event' | 'ambiguous place' | 'dates alone' | 'service' | 'explicit place';
async function open(root: string, existing: boolean, generated: boolean, history?: HistoryProof, watch?: {
    playlist?: boolean;
    release?: Promise<{id: number; title: string; release_date: string}>;
}) {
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
    for (const folder of [standard, chosen, theaters, theaters + '/Notes']) m.files.set(folder, new TFolder(folder));
    const add = (path: string, fm: Record<string, unknown>) => {
        const file = m.addFile(path, '---\n' + obsidian.stringifyYaml(fm) + '---\nKeep this [[link]].  \r\n');
        file.parent!.children.push(file);
    };
    const identity = generated ? {Type:'Movie Theater','Official Name': 'Small Cinema', notetoolbar: 'Movie Theater'} : {Type: 'Movie Theater'};
    const prior = generated ? 1 : 0;
    add(venue, {...identity, ...(history && {'Official Name': history === 'service' ? 'Hulu' : 'Small Cinema'}), 'Viewing Count': prior, 'Movie Count': prior});
    add(archive, {Type: 'note', 'Viewing Count': 87, 'Movie Count': 43, notetoolbar: 'Archive'});
    add(nested, {Type: 'Movie Theater', 'Viewing Count': 6, 'Movie Count': 5});
    // A valid but unselected peer with stale counts exposes a broad recount
    // even if a repair only filters nested files or checks the note type.
    add(unrelated, {Type: 'Movie Theater', 'Viewing Count': 9, 'Movie Count': 7, notetoolbar: 'Movie Theater',
        ...(history === 'ambiguous place' && {'Official Name': 'Small Cinema'})});
    // Only a prior viewing inside this collection contributes to the pair.
    const completed = {Type: 'movie', Status: 'Completed', 'Date Completed': '2025-10-07', Theater: [link]};
    if (prior) add(root + '/Earlier.md', {...completed, Title: 'Earlier'});
    if (history) {
        const name = root + '/Prior watch.md';
        const theater = history === 'ambiguous place' ? 'Small Cinema' : history === 'service' ? 'Hulu'
            : history === 'rewatches' ? 'Elsewhere' : link;
        const rewatches = history === 'rewatches' || history === 'requeued';
        const table = rewatches || history === 'unknown event';
        const multiples = table || history === 'dates alone';
        add(name, {...completed, ...(history === 'requeued' && {Status: 'Queue'}), Title: 'Prior watch', Theater: [theater],
            ...(multiples && {Rewatches: ['2025-10-07', '2025-10-07', '2025-09-16'], TimesCompleted: 3})});
        if (table) {
            const heading = rewatches ? '## Rewatches' : '### Completion History\r\n';
            const place = rewatches ? link.replace('|', '\\|') : '-';
            m.texts.set(name, m.texts.get(name)! + ['','', heading, '| Date | Grade | Theater | Notes |',
                '| ---- | ----- | ------- | ----- |', '| 2025-10-07 | A | ' + place + ' | First \\| note |',
                '| 2025-10-07 | B | ' + place + ' | Second |', '| 2025-09-16 | C | Elsewhere | Earlier |', '',
            ].join('\r\n'));
        }
    }
    add((root === standard ? chosen : standard) + '/Outside.md', {...completed, Title: 'Outside'});
    const alias = root + '/Local alias.md';
    if (existing) add(alias, {Type: 'movie', Title: title, Status: 'Queue', 'Queue Position': 4, tmdb_id: result.id});
    if (watch?.playlist) {
        const folder = Object.assign(new TFolder(root + '/Playlists'), {parent: m.files.get(root) as TFolder});
        folder.parent.children.push(folder);
        m.files.set(folder.path, folder);
        add(folder.path + '/Saturday Films.md', {Type: 'Playlist', 'Media Type': 'Movie'});
    }
    const before = new Map(m.texts);
    const fm = (path: string) => splitMediaFrontmatter(m.texts.get(path)!).fm;
    const create = vault.create;
    Object.assign(vault, {
        configDir: '.obsidian',
        async create(path: string, source: string) {const file = await create(path, source); file.parent!.children.push(file); return file;},
        getFolderByPath: (path: string) => m.files.get(path) instanceof TFolder ? m.files.get(path) : null,
        readBinary: async (file: TFile) => new TextEncoder().encode(await vault.adapter.read(file.path)).buffer,
    });
    Object.assign(vault.adapter, {stat: async (path: string) => {
        const file = m.files.get(path);
        return file instanceof TFile ? {type: 'file', ...file.stat} : null;
    }});
    const processFrontMatter = vi.fn(async (file: TFile, edit: (data: Record<string, unknown>) => void) => {
        await vault.process(file, bytes => editMediaFrontmatter(bytes, edit));
    });
    const trash = vi.fn(async (file: TFile) => {
        file.parent!.children = file.parent!.children.filter(item => item !== file);
        m.files.delete(file.path);
        m.texts.delete(file.path);
    });
    Object.assign(m.raw.fileManager, {processFrontMatter, trashFile: trash});
    Object.assign(m.raw.metadataCache, {
        on: vault.on, offref: vault.offref, getFileCache: (file: TFile) => ({frontmatter: fm(file.path)}),
    });
    const network = vi.fn(() => {throw new Error('No network in this test');});
    const getSecret = vi.fn(() => null);
    const request = vi.fn(async (path: string) => path.startsWith('genre/') ? {genres: []}
        : path === 'movie/' + result.id
            ? watch?.release ?? {...catalogMovie, release_dates: {results: [{iso_3166_1: 'US', release_dates: [{release_date: result.release_date, type: 3}]}]}}
            : {results: path === 'search/movie' ? [result] : []});
    const details = vi.fn(async () => catalogMovie);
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
    const observed = observeWriters();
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
    return {...m, ...observed, alias, prior, before, fm, trash, processFrontMatter, network, getSecret, request, details};
}

const button = (selector: string, label: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>(selector)).find(el => el.textContent === label);
function fill(selector: string, value: string) {
    const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    el.value = value;
    expect(el.value, selector).toBe(value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', {bubbles: true}));
}
const choose = (name: string, value: string) => fill('.jp-step [data-field="' + name + '"] select', value);
const submit = () => document.querySelector<HTMLButtonElement>('.jp-step .mod-cta')!;

describe.each([standard, chosen])('registered Add Movie → Completed in %s', root => {
    it.each([
        'rewatches', 'requeued', 'unknown event', 'ambiguous place', 'dates alone', 'service', 'explicit place',
    ] as const)('keeps venue notes untouched with %s and undoes the exact title', async history => {
        const f = await open(root, true, false, history);
        button('button', 'Library')!.click();
        document.querySelector<HTMLButtonElement>('.jp-actions .jp-seg button[data-value=Completed]')!.click();
        const row = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.jp-results button[role=option]'))
            .find(candidate => candidate.textContent?.includes(title));
        await vi.waitFor(() => expect(row()).toBeDefined());
        row()!.click();
        document.querySelector<HTMLButtonElement>('.jp-actions .mod-cta')!.click();
        await vi.waitFor(() => expect(document.querySelector('.jp-step h2')?.textContent).toBe('Log watch'));
        choose('Grade', 'A-');
        choose('Watched on', 'Theater');
        choose('Theater', link);
        fill('.jp-step input[type=date]', '2026-03-10');
        submit().click();
        const undo = () => button('.jp-toast button', 'Undo');
        await vi.waitFor(() => expect(undo(), document.body.textContent ?? '').toBeDefined());
        const counts = f.fm(venue);
        expect(f.writes.map(w => w.path)).toEqual([f.alias]);
        undo()!.click();
        await vi.waitFor(() => expect(f.texts).toEqual(f.before));
        expect(counts).toMatchObject({'Viewing Count': f.prior, 'Movie Count': f.prior});
    });

    it.each([
        {source: 'manual', existing: false, where: 'Theater', schema: 'typed'},
        {source: 'TMDB', existing: false, where: 'Theater', schema: 'generated'},
        {source: 'Library', existing: true, where: 'Theater', schema: 'typed'},
        {source: 'TMDB', existing: true, where: 'Theater', schema: 'generated'},
        {source: 'Library', existing: true, where: 'Service or format', schema: 'generated'},
        {source: 'Library', existing: true, where: 'Plex', schema: 'typed'},
    ])('$source, existing=$existing, $where, $schema venue limits count writes and undoes exactly',
        async ({source, existing, where, schema}) => {
            const f = await open(root, existing, schema === 'generated');
            const path = existing ? f.alias : root + '/' + title + (source === 'manual' ? '' : ' (2026)') + '.md';
            if (source === 'manual') {
                button('.jp-actions button', 'Add without lookup')!.click();
                fill('.jp-step input[aria-label="Title"]', title);
                button('.jp-step [role=radio]', 'Watched')!.click();
                submit().click();
            } else {
                if (source === 'Library') button('button', 'Library')!.click();
                document.querySelector<HTMLButtonElement>('.jp-actions .jp-seg button[data-value=Completed]')!.click();
                if (source === 'TMDB') fill('.jp:not(.jp-step) .jp-input', title);
                const row = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.jp-results button[role=option]'))
                    .find(candidate => candidate.textContent?.includes(title));
                await vi.waitFor(() => expect(row(), document.querySelector('.jp-results')?.textContent).toBeDefined());
                row()!.click();
                document.querySelector<HTMLButtonElement>('.jp-actions .mod-cta')!.click();
            }
            await vi.waitFor(() => expect(document.querySelector('.jp-step h2')?.textContent).toBe('Log watch'));
            const grade = source === 'manual' ? 'D+' : 'D-';
            choose('Grade', grade);
            expect(document.querySelector<HTMLSelectElement>('.jp-step select[aria-label="Grade"]')?.selectedOptions[0].textContent)
                .toBe(grade === 'D+' ? 'D+' : 'D−');
            choose('Watched on', where === 'Theater' ? where : 'Service or format');
            if (where === 'Theater') choose('Theater', link);
            if (where !== 'Theater') fill('.jp-step [data-field=Name] input', where === 'Plex' ? 'Plex' : 'Hulu');
            fill('.jp-step input[type=date]', '2026-03-10');
            expect(f.writes).toEqual([]);
            expect(submit().disabled).toBe(false);
            submit().click();
            const undo = () => button('.jp-toast button', 'Undo');
            await vi.waitFor(() => expect(undo(), document.body.textContent ?? '').toBeDefined(), {timeout: 4000});
            expect(Array.from(document.querySelectorAll('.jp-toast button')).filter(el => el.textContent === 'Undo')).toHaveLength(1);
            const saved = new Map(f.texts);
            const writes = f.writes.map(({operation, path}) => [operation, path]);
            const movie = f.fm(path), counts = f.fm(venue);
            undo()!.click();
            await vi.waitFor(() => expect(document.querySelector('.jp-toast')?.textContent).toContain('Undid '));
            expect(f.texts).toEqual(f.before);
            expect(f.network).not.toHaveBeenCalled();
            expect(f.sync).not.toHaveBeenCalled();
            expect(f.processFrontMatter).not.toHaveBeenCalled();
            expect(f.creation).toHaveBeenCalledTimes(existing ? 0 : 1);
            expect(f.scopes).toEqual(existing ? [path] : []);
            expect(f.trash).toHaveBeenCalledTimes(existing ? 0 : 1);
            if (existing) expect(f.constructed).toHaveBeenCalled();
            else {
                expect(f.creation.mock.contexts[0]).toMatchObject({medium: 'movie', target: 'production'});
                expect(f.plan).not.toHaveBeenCalled();
            }
            if (source === 'manual') expect(f.getSecret).not.toHaveBeenCalled();
            if (source === 'TMDB') expect(f.request.mock.calls.map(([endpoint]) => endpoint)).toContain('search/movie');
            else expect(f.request).not.toHaveBeenCalled();
            expect(f.details).toHaveBeenCalledTimes(source === 'TMDB' && !existing ? 1 : 0);
            expect(movie).toMatchObject({Status: 'Completed', Rating: grade, 'Date Completed': '2026-03-10',
                Theater: [where === 'Theater' ? link : where === 'Service or format' ? 'Hulu' : 'Plex']});

            // Undo can conceal a transient overreach. Check both write sets
            // and the saved bytes only after exercising the receipt.
            const count = f.prior;
            expect(f.plan).not.toHaveBeenCalled();
            expect(counts).toMatchObject({'Viewing Count': count, 'Movie Count': count});
            const allowed = [[existing ? 'process' : 'create', path]];
            const changed = [...f.before].filter(([key, bytes]) => key !== path
                && saved.get(key) !== bytes).map(([key]) => key);
            const reversed = f.writes.slice(writes.length).map(({operation, path}) => [operation, path]);
            expect({changed, writes, reversed}, 'Count planner calls: ' + f.plan.mock.calls.length).toEqual({
                changed: [], writes: allowed, reversed: existing ? [...allowed].reverse() : [],
            });
        });
});

describe('registered Movie Add watch controls', () => {
    const today = '2026-05-07';
    const watch = () => document.querySelector<HTMLInputElement>('.jp-step input[type=date]')!;
    const fieldNames = () => [...document.querySelectorAll<HTMLElement>('.jp-step [data-field]')]
        .map(field => field.dataset.field);
    const dateButton = (label: string) => button('.jp-step .library-quick-dates button', label);
    const pick = (label: string, day: string) => {
        const control = dateButton(label);
        expect(control, label).toBeDefined();
        expect(control?.disabled, label).toBe(false);
        control!.click();
        expect(watch().value, label).toBe(day);
        expect(watch().parentElement?.querySelector('time')?.getAttribute('datetime')).toBe(day);
    };

    it('refreshes the wide Log watch footer after a pending release default', async () => {
        let finish!: (movie: typeof catalogMovie) => void;
        const release = new Promise<typeof catalogMovie>(resolve => {finish = resolve;});
        const fixture = await open(standard, false, false, undefined, {release});
        cleanup.push(bindFinishDateDefault(fixture.app, () => 'release'));
        const pane = document.querySelector<HTMLElement>('.jp-aside')!;
        Object.defineProperty(pane, 'offsetWidth', {value: 445, configurable: true});
        document.querySelector<HTMLButtonElement>('.jp-actions .jp-seg button[data-value=Completed]')!.click();
        fill('.jp:not(.jp-step) .jp-input', title);
        const row = () => document.querySelector<HTMLButtonElement>('.jp-results button[role=option]')!;
        await vi.waitFor(() => expect(row()?.textContent).toContain(title));
        row().click();
        const action = document.querySelector<HTMLButtonElement>('.jp-actions .mod-cta')!;
        await vi.waitFor(() => expect(pane.textContent).toContain('Checking release date'));
        expect(action.disabled).toBe(true);
        finish(catalogMovie);
        await vi.waitFor(() => expect(pane.querySelector<HTMLInputElement>('input[type=date]')?.value).toBe(result.release_date));
        expect(action.disabled).toBe(false);
        expect(row().getAttribute('aria-selected')).toBe('true');
        expect(fixture.writes).toEqual([]);
    });

    it.each([false, true])('keeps the manual watch draft through Back (compact=%s)', async compact => {
        if (compact) vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), {
            matches: query === '(max-width: 600px)',
        }));
        const f = await open(chosen, false, false, undefined, {playlist: true});
        const manual = document.querySelector<HTMLButtonElement>('.jp-head button[aria-label="Add without lookup"]')!;
        expect(manual.textContent).toBe(compact ? 'Manual' : 'Add without lookup');
        manual.click();
        const titleInput = '.jp-step input[aria-label="Title"]';
        const path = chosen + '/' + title + '.md';
        fill(titleInput, title);
        button('.jp-step [role=radio]', 'Watched')!.click();
        expect(document.querySelector('.jp-step [role=status]')?.textContent).toBe(path);
        submit().click();

        expect(document.querySelector('.jp-step h2')?.textContent).toBe('Log watch');
        expect(document.querySelector('.jp-step')?.classList.contains('is-compact')).toBe(compact);
        expect(document.querySelector('.jp-step [role=status]')?.textContent).toBe(path);
        expect(watch().max).toBe(today);
        expect(watch().value).toBe(today);
        expect(dateButton('On release')).toBeUndefined();
        pick('Yesterday', '2026-05-06');
        pick('A week earlier', '2026-04-29');
        pick('A day earlier', '2026-04-28');
        pick('A day later', '2026-04-29');
        pick('A week later', '2026-05-06');
        pick('A week later', today);
        expect(dateButton('A day later')?.disabled).toBe(true);
        expect(dateButton('A week later')?.disabled).toBe(true);
        pick('Last week', '2026-04-30');
        expect(dateButton('Last week')?.getAttribute('aria-pressed')).toBe('true');
        pick('Today', today);
        expect(dateButton('Today')?.getAttribute('aria-pressed')).toBe('true');
        fill('.jp-step input[type=date]', '2026-05-08');
        expect(submit().disabled).toBe(true);
        fill('.jp-step input[type=date]', '2026-04-19');

        const flagsAndWriting = ['Grade', 'Favourite', 'Review', 'Viewing notes'];
        expect(fieldNames()).toEqual(['Watched', 'Watched on', ...flagsAndWriting]);
        const watchGroup = watch().closest('.library-finish-group');
        expect([...watchGroup!.querySelectorAll<HTMLElement>('[data-field]')].map(field => field.dataset.field))
            .toEqual(['Watched', 'Watched on', 'Grade', 'Favourite']);
        const review = document.querySelector('.jp-step textarea[aria-label="Review"]')!;
        expect(review.getAttribute('placeholder') ?? '').toBe('');
        const reviewGroup = review.closest('.library-finish-group');
        expect(reviewGroup).not.toBe(watchGroup);
        expect([...reviewGroup!.querySelectorAll<HTMLElement>('[data-field]')].map(field => field.dataset.field))
            .toEqual(['Review', 'Viewing notes']);
        const playlist = () => document.querySelector<HTMLInputElement>('.jp-step .library-ep-row input[type=checkbox]');
        expect(reviewGroup!.compareDocumentPosition(playlist()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(playlist()?.parentElement?.textContent).toBe('Saturday Films');
        playlist()!.click();
        const date = watch();
        const where = document.querySelector<HTMLSelectElement>('.jp-step select[aria-label="Watched on"]')!;
        where.focus();
        choose('Watched on', 'Theater');
        expect(fieldNames()).toEqual(['Watched', 'Watched on', 'Theater', ...flagsAndWriting]);
        choose('Theater', link);
        choose('Watched on', 'Service or format');
        expect(fieldNames()).toEqual(['Watched', 'Watched on', 'Name', ...flagsAndWriting]);
        expect(watch()).toBe(date);
        expect(document.activeElement).toBe(where);
        fill('.jp-step input[aria-label="Name"]', 'Plex');
        choose('Grade', 'A-');
        document.querySelector<HTMLElement>('.jp-step [aria-label="Favourite"]')!.click();
        fill('.jp-step textarea[aria-label="Review"]', 'The closing scene works.');
        fill('.jp-step textarea[aria-label="Viewing notes"]', 'Second row.');
        expect(submit().disabled).toBe(false);
        expect(f.writes).toEqual([]);

        document.querySelector<HTMLButtonElement>('.jp-step .jp-back')!.click();
        expect(document.querySelector<HTMLInputElement>(titleInput)?.value).toBe(title);
        expect(document.querySelector('.jp-step [role=status]')?.textContent).toBe(path);
        submit().click();
        expect(watch().value).toBe('2026-04-19');
        expect(document.querySelector<HTMLInputElement>('.jp-step input[aria-label="Name"]')?.value).toBe('Plex');
        expect(document.querySelector<HTMLSelectElement>('.jp-step select[aria-label="Grade"]')?.value).toBe('A-');
        expect(document.querySelector('.jp-step [aria-label="Favourite"]')?.classList.contains('is-enabled')).toBe(true);
        expect(document.querySelector<HTMLTextAreaElement>('.jp-step textarea[aria-label="Review"]')?.value)
            .toBe('The closing scene works.');
        expect(document.querySelector<HTMLTextAreaElement>('.jp-step textarea[aria-label="Viewing notes"]')?.value).toBe('Second row.');
        expect(playlist()?.checked).toBe(true);
        expect(f.texts).toEqual(f.before);
        expect(f.request).not.toHaveBeenCalled();
        expect(f.details).not.toHaveBeenCalled();
        expect(f.getSecret).not.toHaveBeenCalled();
        expect(f.network).not.toHaveBeenCalled();
    });

    it.each([
        {day: '2026-01-16', offered: true},
        {day: '2026-05-07', offered: false},
        {day: '2026-05-06', offered: false},
        {day: '2026-04-30', offered: false},
        {day: '2026-05-08', offered: false},
        {day: '2026-01', offered: false},
    ])('checks late catalog release $day without replacing the entered watch date', async ({day, offered}) => {
        let resolveRelease!: (data: typeof result) => void;
        const release = new Promise<typeof result>(resolve => {resolveRelease = resolve;});
        const f = await open(chosen, false, false, undefined, {release});
        document.querySelector<HTMLButtonElement>('.jp-actions .jp-seg button[data-value=Completed]')!.click();
        fill('.jp:not(.jp-step) .jp-input', title);
        const row = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.jp-results button[role=option]'))
            .find(candidate => candidate.textContent?.includes(title));
        await vi.waitFor(() => expect(row()).toBeDefined());
        row()!.click();
        document.querySelector<HTMLButtonElement>('.jp-actions .mod-cta')!.click();
        await vi.waitFor(() => expect(watch()?.value).toBe(today));
        await vi.waitFor(() => expect(f.request.mock.calls.some(([endpoint]) => endpoint === 'movie/' + result.id)).toBe(true));
        expect(dateButton('On release')).toBeUndefined();
        const input = watch();
        fill('.jp-step input[type=date]', '2026-03-03');
        input.focus();
        resolveRelease({...result, release_date: day});
        // Drain the request and its promise continuations before checking absence.
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(watch()).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe('2026-03-03');
        if (offered) {
            pick('On release', day);
            expect(dateButton('On release')?.getAttribute('aria-pressed')).toBe('true');
        } else {
            expect(dateButton('On release')).toBeUndefined();
            pick('Yesterday', '2026-05-06');
        }
        expect(submit().disabled).toBe(false);
        expect(f.texts).toEqual(f.before);
        expect(f.network).not.toHaveBeenCalled();
    });
});

describe('registered compact Movie Add Details action', () => {
    const preview = () => document.querySelector<HTMLElement>('.jp-step .jp-step-preview');
    const detailsTitle = () => preview()?.querySelector('.jp-peek-title')?.textContent;
    const quickNote = '.jp-step textarea[aria-label="Quick note"]';
    const back = () => document.querySelector<HTMLButtonElement>('.jp-step .jp-back')!.click();

    async function openPicker(existing: boolean, destination: string, pickerText: string, release?: Promise<typeof result>) {
        vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), {
            matches: query === '(max-width: 600px)',
        }));
        const fixture = await open(standard, existing, false, undefined, {release});
        const picker = '.jp-modal.is-compact .jp:not(.jp-step)';
        expect(document.querySelector(picker)).toBeTruthy();
        if (existing) {
            button(picker + ' .jp-seg-source button', 'Library')!.click();
        } else {
            fill(picker + ' .jp-input', title);
        }
        fill(picker + ' select.jp-destination', destination);

        const titleRow = () => Array.from(document.querySelectorAll<HTMLButtonElement>(picker + ' .jp-results button[role=option]'))
            .find(row => row.querySelector('.jp-name')?.textContent?.includes(title));
        await vi.waitFor(() => expect(titleRow()).toBeDefined());
        titleRow()!.click();
        expect(titleRow()!.getAttribute('aria-selected')).toBe('true');
        const primary = document.querySelector<HTMLButtonElement>(picker + ' .jp-actions .mod-cta');
        expect(primary?.disabled).toBe(false);
        expect(primary?.textContent).toBe(pickerText);

        const details = () => {
            const action = button(picker + ' .jp-secondary', 'Details…');
            expect(action).toBeDefined();
            action!.click();
            expect(document.querySelector('.jp-step.is-compact h2')?.textContent).toBe('Details');
            const body = document.querySelector('.jp-step .library-add-movie-details');
            expect(body).toBeTruthy();
            expect(body?.querySelector('.library-finish-item h3, .jp-count')).toBeNull();
            expect(detailsTitle()).toBe(title);
            expect(preview()?.querySelectorAll('.jp-peek-title')).toHaveLength(1);
            expect(preview()!.compareDocumentPosition(document.querySelector(quickNote)!) & Node.DOCUMENT_POSITION_FOLLOWING)
                .toBeTruthy();
            expect(fixture.writes).toEqual([]);
        };
        const detailCalls = () => fixture.request.mock.calls.filter(([endpoint]) => endpoint === 'movie/' + result.id).length;
        expect(detailCalls()).toBe(0);
        return {...fixture, openDetails: details, primary, titleRow, detailCalls};
    }

    it.each(['verified', 'failed', 'back'] as const)('handles a pending release default on direct Log watch (%s)', async outcome => {
        let finish!: (movie: typeof catalogMovie) => void, fail!: (reason: Error) => void;
        const release = new Promise<typeof catalogMovie>((resolve, reject) => {finish = resolve; fail = reject;});
        const fixture = await openPicker(false, 'Completed', 'Log watch…', release);
        cleanup.push(bindFinishDateDefault(fixture.app, () => 'release'));
        fixture.primary!.click();
        const action = submit();
        expect(action.textContent).toBe('Log watch');
        expect(action.disabled).toBe(true);
        await vi.waitFor(() => expect(fixture.detailCalls()).toBe(1));
        if (outcome === 'back') back();
        if (outcome === 'failed') fail(new Error('Offline'));
        else finish(catalogMovie);
        if (outcome === 'back') {
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(action.isConnected).toBe(false);
            expect(action.disabled).toBe(true);
            expect(document.querySelector('.jp-step')).toBeNull();
            expect(fixture.titleRow()?.getAttribute('aria-selected')).toBe('true');
            expect(fixture.writes).toEqual([]);
            return;
        }
        const date = outcome === 'verified' ? result.release_date : '2026-05-07';
        await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>('.jp-step input[type=date]')?.value).toBe(date));
        expect(action.disabled).toBe(false);
        action.click();
        const undo = () => button('.jp-toast button', 'Undo');
        await vi.waitFor(() => expect(undo()).toBeDefined());
        expect(fixture.fm(standard + '/' + title + ' (2026).md')['Date Completed']).toBe(date);
        undo()!.click();
        await vi.waitFor(() => expect(fixture.texts).toEqual(fixture.before));
    });

    it.each([
        {existing: true, destination: 'Queue', label: 'Update'},
        {existing: true, destination: 'Backlog', label: 'Move to backlog'},
        {existing: false, destination: 'Queue', label: 'Add to queue'},
    ])('labels and performs $label from Details', async ({existing, destination, label}) => {
        const fixture = await openPicker(existing, destination, label);
        fixture.openDetails();
        if (!existing) await vi.waitFor(() => expect(preview()?.textContent).toContain('Kenji Arata'));
        expect(submit().textContent).toBe(label);
        expect(submit().disabled).toBe(false);
        const draft = 'Compact Details note.';
        fill(quickNote, draft);
        expect(fixture.detailCalls()).toBe(existing ? 0 : 1);
        back();
        expect(fixture.titleRow()?.getAttribute('aria-selected')).toBe('true');
        expect(fixture.primary?.textContent).toBe(label);
        // Returning to the search and checked row does not load catalog data.
        await Promise.resolve();
        expect(fixture.detailCalls()).toBe(existing ? 0 : 1);
        fixture.openDetails();
        expect(document.querySelector<HTMLTextAreaElement>(quickNote)?.value).toBe(draft);
        if (!existing) await vi.waitFor(() => expect(preview()?.textContent).toContain('Kenji Arata'));
        else expect(fixture.request).not.toHaveBeenCalled();
        expect(fixture.writes).toEqual([]);
        submit().click();

        const undo = () => button('.jp-toast button', 'Undo');
        await vi.waitFor(() => expect(undo(), document.body.textContent ?? '').toBeDefined(), {timeout: 4000});
        const savedPath = existing ? fixture.alias : standard + '/' + title + ' (2026).md';
        expect(fixture.writes.map(({operation, path}) => [operation, path])).toEqual([
            [existing ? 'process' : 'create', savedPath],
        ]);
        expect(fixture.fm(savedPath).Status).toBe(destination);
        expect(fixture.fm(savedPath)['Quick Note']).toBe(draft);
        expect(fixture.creation).toHaveBeenCalledTimes(existing ? 0 : 1);
        expect(fixture.network).not.toHaveBeenCalled();
        undo()!.click();
        await vi.waitFor(() => expect(fixture.texts).toEqual(fixture.before));
    });

    it('shares a pending checked movie lookup with reopened Details and leaves the retired view alone', async () => {
        let finish!: (movie: typeof catalogMovie) => void;
        const release = new Promise<typeof catalogMovie>(resolve => {finish = resolve;});
        const fixture = await openPicker(false, 'Queue', 'Add to queue', release);
        fixture.openDetails();
        await vi.waitFor(() => expect(fixture.detailCalls()).toBe(1));
        const retired = preview()!;
        const note = 'Draft while loading.';
        fill(quickNote, note);
        back();
        expect(retired.isConnected).toBe(false);
        expect(fixture.titleRow()?.getAttribute('aria-selected')).toBe('true');

        fixture.openDetails();
        const input = document.querySelector<HTMLTextAreaElement>(quickNote)!;
        expect(input.value).toBe(note);
        input.focus();
        input.setSelectionRange(1, 5);
        finish(catalogMovie);
        await vi.waitFor(() => expect(preview()?.textContent).toContain('Kenji Arata'));
        expect(fixture.detailCalls()).toBe(1);
        expect(retired.textContent).not.toContain('Kenji Arata');
        expect(preview()?.textContent).toContain('Jo Bell');
        expect(preview()?.textContent).toContain('Kit Walsh');
        expect(preview()?.textContent).toContain('1h 44m');
        expect(document.activeElement).toBe(input);
        const plot = preview()!.querySelector<HTMLButtonElement>('.jp-plot-toggle')!;
        plot.click();
        expect(preview()?.querySelector('.jp-peek-overview')?.textContent).toBe(catalogMovie.overview);
        const sources = [...preview()!.querySelectorAll<HTMLAnchorElement>('.jp-source-group a')];
        expect(sources.find(anchor => anchor.textContent === 'TMDB')?.href).toBe('https://www.themoviedb.org/movie/802');
        expect(sources.find(anchor => anchor.textContent === 'IMDb')?.href).toBe('https://www.imdb.com/title/tt1234567/');
        expect(sources.find(anchor => anchor.textContent === 'Wikipedia')?.getAttribute('aria-label')).toBe('Search Wikipedia');
        expect(sources.every(anchor => anchor.protocol === 'https:')).toBe(true);
        expect(document.querySelector(quickNote)).toBe(input);
        expect([input.value, input.selectionStart, input.selectionEnd]).toEqual([note, 1, 5]);
        expect(fixture.writes).toEqual([]);
        expect(fixture.network).not.toHaveBeenCalled();
    });

    it.each(['failed lookup', 'wrong title'] as const)('keeps Details editable after a %s', async method => {
        let finish!: (movie: typeof catalogMovie) => void, fail!: (reason: Error) => void;
        const release = new Promise<typeof catalogMovie>((resolve, reject) => {finish = resolve; fail = reject;});
        const fixture = await openPicker(false, 'Queue', 'Add to queue', release);
        fixture.openDetails();
        await vi.waitFor(() => expect(fixture.detailCalls()).toBe(1));
        if (method === 'failed lookup') fail(new Error('private provider failure'));
        else finish({...catalogMovie, title: 'A different movie', overview: 'Untrusted plot.'});
        // The interactive fields remain mounted after the provider chain settles.
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(detailsTitle()).toBe(title);
        expect(preview()?.textContent).not.toMatch(/private provider failure|A different movie|Untrusted plot/u);
        expect(preview()?.querySelector('a[href*="tt1234567"]')).toBeNull();
        fill(quickNote, 'Editable after failure.');
        expect(submit().disabled).toBe(false);
        back();
        expect(fixture.titleRow()?.getAttribute('aria-selected')).toBe('true');
        expect(fixture.detailCalls()).toBe(1);
        expect(fixture.writes).toEqual([]);
    });

    it.each(['main action', 'Details'] as const)('logs a first watch from the compact %s and undoes it', async entry => {
        const fixture = await openPicker(true, 'Completed', 'Log watch…');
        if (entry === 'Details') {
            fixture.openDetails();
            expect(submit().textContent).toBe('Continue');
            expect(submit().disabled).toBe(false);
            submit().click();
        } else {
            fixture.primary!.click();
        }
        expect(document.querySelector('.jp-step.is-compact h2')?.textContent).toBe('Log watch');
        expect(document.querySelector('.jp-step .library-add-watch .library-finish-item h3')?.textContent).toBe(title);
        expect(submit().textContent).toBe('Log watch');
        expect(fixture.writes).toEqual([]);
        expect(fixture.texts).toEqual(fixture.before);
        fill('.jp-step input[aria-label="Watched"]', '2026-04-19');
        submit().click();
        const undo = () => button('.jp-toast button', 'Undo');
        await vi.waitFor(() => expect(undo()?.closest('.jp-toast')?.textContent).toContain('Local alias → Watched'));
        expect(fixture.fm(fixture.alias)).toMatchObject({Status: 'Completed', 'Date Completed': '2026-04-19'});
        expect(fixture.request).not.toHaveBeenCalled();
        expect(fixture.details).not.toHaveBeenCalled();
        expect(fixture.network).not.toHaveBeenCalled();
        undo()!.click();
        await vi.waitFor(() => expect(fixture.texts).toEqual(fixture.before));
    });
});
