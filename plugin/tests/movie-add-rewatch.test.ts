import {bindDocumentDefaults} from '../src/document-defaults';
import {bindTestProviders} from './add-provider-fixture';
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import moment from 'moment';
import {registerLibraryMediaCommands} from '../src/library-media-commands';
import {MediaCommandController} from '../src/media-commands';
import type {MediaFolderRevision} from '../src/media-folders';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {parseHistory} from '../src/movie-rewatch';
import {planMovieAddRewatch} from '../src/movie-add-watch';
import {movieTitleHistory} from '../src/movie-title-history';
import {resolveFrontmatter} from '../src/props';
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
const first = '2026-02-08', later = '2026-03-10', title = 'Blue Kite';
const venue = theaters + '/Small Cinema.md', link = '[[' + theaters + '/Small Cinema|Small Cinema]]';
const originalPlace = '[[' + theaters + '/Old Cinema|Old Cinema]]';
const originalNote = 'Balcony in the afternoon.', newNote = 'Front row for the late show.';
const originalReview = 'Original **review** with [[My reference]].\n\n**Notes:** A personal observation.', extraReview = 'On reflection, the ending works.';
const tail = '## Notes\n\nKeep café and [[My reference]].  \n\n## Sources\n\nHandwritten list.\n';
// Distinguish the personal grade (A) from both the original (A-) and new (B+) event grades.
const originalRow = '| ' + first + ' | A- | ' + originalPlace.replace('|', '\\|') + ' | ' + originalNote + ' |';
const initial = {date: first, label: 'Watched', detail: 'A- · Old Cinema', note: originalNote};
const cleanup: Array<() => void> = [];
afterEach(() => {
    document.querySelector<HTMLButtonElement>('.modal-close-button')?.click();
    while (cleanup.length) cleanup.pop()!();
    clearRecentChanges();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

function readHistory(bytes: string) {
    const {fm, body} = splitMediaFrontmatter(bytes);
    return movieTitleHistory(resolveFrontmatter(fm), body);
}

function movieBytes(completed: boolean) {
    const fields = completed ? {
        Status: 'Completed', 'Date Completed': first, Rating: 'A', Theater: [originalPlace],
        'Viewing-Notes': originalNote, TimesCompleted: 1, Rewatches: [first],
    } : {Status: 'Queue', 'Queue Position': 2};
    const fm = obsidian.stringifyYaml({Type: 'movie', Title: title, 'Quick Note': 'Recommended by Jo.', Custom: 23, ...fields});
    // A history table nested inside Review is intentionally treated as personal prose.
    const history = completed ? '## Completion History\n| Date | Grade | Theater | Notes |\n' +
        '| ---- | ----- | ------- | ----- |\n' + originalRow + '\n\n' : '';
    return '---\n' + fm + '---\n## Review\n\n' + originalReview + '\n\n' + history + tail;
}

async function open(root: string, completed: boolean, input = movieBytes(completed)) {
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
    const add = (path: string, bytes: string) => {
        const file = m.addFile(path, bytes);
        file.parent!.children.push(file);
        return file;
    };
    const cinema = (path: string, count: number) => add(path,
        '---\nType: Movie Theater\nViewing Count: ' + count + '\nMovie Count: ' + count +
        '\nnotetoolbar: Movie Theater\n---\nVenue prose.  \n');
    cinema(theaters + '/Old Cinema.md', 1);
    cinema(venue, 0);
    cinema(theaters + '/Other Cinema.md', 8);
    add(theaters + '/Notes/Archive.md', '---\nType: note\n---\nArchive content.\n');
    add('My reference.md', 'Unrelated linked prose.\n');
    const file = add(root + '/Local alias.md', input);
    add((root === standard ? chosen : standard) + '/Local alias.md',
        '---\n' + obsidian.stringifyYaml({Type: 'movie', Title: title, Status: 'Completed', Theater: [link]}) + '---\nOutside.\n');
    const before = new Map(m.texts);
    const forbidden = vi.fn(() => {throw new Error('Unexpected service or unscoped write');});
    Object.assign(vault, {
        configDir: '.obsidian',
        create: forbidden, createFolder: forbidden, modify: forbidden,
        getFolderByPath: (path: string) => m.files.get(path) instanceof TFolder ? m.files.get(path) : null,
        readBinary: async (file: TFile) => new TextEncoder().encode(await vault.adapter.read(file.path)).buffer,
    });
    Object.assign(vault.adapter, {stat: async (path: string) => {
        const file = m.files.get(path);
        return file instanceof TFile ? {type: 'file', ...file.stat} : null;
    }});
    Object.assign(m.raw.fileManager, {processFrontMatter: forbidden, trashFile: forbidden});
    Object.assign(m.raw.metadataCache, {
        on: vault.on, offref: vault.offref, getFileCache: (item: TFile) => ({
            frontmatter: m.texts.get(item.path)?.startsWith('---') ? splitMediaFrontmatter(m.texts.get(item.path)!).fm : undefined,
        }),
    });
    // The legacy generator resolves provider configuration at construction.
    // This host has no credentials or external backing store.
    vi.stubGlobal('fetch', forbidden);
    vi.stubGlobal('requestUrl', forbidden);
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
    const getSecret = vi.fn(() => null), providerConfig = vi.fn();
    Object.assign(m.raw, {secretStorage: {getSecret, setSecret: forbidden},
        plugins: {getPlugin: (id: string) => id === 'jack-library' ? plugin : null}});
    const compat = new TemplaterCompat(m.app, {...obsidian, requestUrl: forbidden},
        moment as MomentFactory, read, read, read, read);
    bindTestProviders(compat, () => ({tmdb:{request: forbidden, details: forbidden}}));
    const create = compat.create.bind(compat);
    vi.spyOn(compat, 'create').mockImplementation(async (...args) => {
        const tp = await create(...args);
        tp.user.ProviderConfig = providerConfig;
        return tp;
    });
    const controller = new MediaCommandController({app: m.app, compat, ready: async () => true});
    cleanup.push(() => {controller.dispose(); compat.disposeAddMedia(); plugin.unload();});
    const failed = vi.fn();
    registerLibraryMediaCommands(plugin, () => controller, () => true, async () => {}, failed);
    expect(run(true)).toBe(true);
    expect(run(false)).toBe(true);
    await vi.waitFor(() => expect(controller.canRun('add-movie')).toBe(true), {timeout: 4000});
    expect(failed).not.toHaveBeenCalled();
    return {...m, file, before, forbidden, providerConfig, getSecret};
}

const button = (selector: string, label: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>(selector)).find(el => el.textContent === label);
function fill(selector: string, value: string) {
    const el = document.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(selector)!;
    el.value = value;
    expect(el.value, selector).toBe(value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', {bubbles: true}));
}
const choose = (name: string, value: string) => fill('.jp-step [data-field="' + name + '"] select', value);
const submit = () => document.querySelector<HTMLButtonElement>('.jp-step .mod-cta')!;

type Place = 'Theater' | 'Plex' | 'Service or format';
type Journey = {completed: boolean; date: string; where: Place; review: string};

async function submitViewing(root: string, {completed, date, where, review}: Journey, plain = false, input?: string) {
    const f = await open(root, completed, input), path = f.file.path;
    if (plain) bindDocumentDefaults(f.app, () => undefined, () => true, () => true);
    expect(readHistory(f.before.get(path)!)).toEqual(completed ? [initial] : []);
    button('button', 'Library')!.click();
    document.querySelector<HTMLButtonElement>('.jp-actions .jp-seg button[data-value=Completed]')!.click();
    const row = () => document.querySelector<HTMLButtonElement>('.jp-results button[role=option]');
    await vi.waitFor(() => expect(row()?.textContent).toContain(title));
    expect(document.querySelectorAll('.jp-results button[role=option]')).toHaveLength(1);
    row()!.click();
    document.querySelector<HTMLButtonElement>('.jp-actions .mod-cta')!.click();
    await vi.waitFor(() => expect(document.querySelector('.jp-step h2')?.textContent)
        .toBe(completed ? 'Log rewatch' : 'Log watch'));
    const fields = () => Array.from(document.querySelectorAll<HTMLElement>('.jp-step [data-field]'), el => el.dataset.field);
    const names = ['Watched', 'Watched on'];
    const prose = ['Grade', 'Favourite', 'Review', 'Viewing notes', 'Review later'];
    expect(fields()).toEqual([...names, ...prose]);
    choose('Grade', 'B+');
    fill('.jp-step input[type=date]', date);
    expect(submit().disabled).toBe(false);
    expect(f.writes).toEqual([]);
    choose('Watched on', where === 'Theater' ? where : 'Service or format');
    const extra = where === 'Theater' ? ['Theater'] : ['Name'];
    expect(fields()).toEqual([...names, ...extra, ...prose]);
    if (where === 'Theater') choose('Theater', link);
    if (where !== 'Theater') fill('.jp-step [data-field=Name] input', where === 'Plex' ? 'Plex' : 'Hulu');
    if (review) fill('.jp-step [data-field="Review"] textarea', review);
    fill('.jp-step [data-field="Viewing notes"] textarea', newNote);
    expect(submit().textContent).toBe(completed ? 'Log rewatch' : 'Log watch');
    expect(submit().disabled).toBe(false);
    expect(f.writes).toEqual([]);
    submit().click();

    const undo = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.jp-toast button'))
        .filter(el => el.textContent === 'Undo');
    await vi.waitFor(() => expect(undo(), document.body.textContent ?? '').toHaveLength(1), {timeout: 4000});
    expect(undo()[0].closest('.jp-foot > .jp-receipts > .jp-message')).not.toBeNull();
    expect(document.querySelector('.notice')).toBeNull();
    expect(document.querySelector('.jp-summary .jp-link')?.textContent).toBe(completed ? '1 rewatch' : '1 change');
    const receipt = undo()[0].closest('.jp-toast')?.textContent;
    const saved = await f.raw.vault.read(f.file);
    const after = new Map(f.texts);
    const forward = f.writes.map(write => [write.operation, write.path]);
    // Exercise the actual receipt before checking history, even on the failing parent.
    undo()[0].click();
    await vi.waitFor(() => expect(document.querySelector('.jp-toast')?.textContent).toContain('Undid ' + title));
    expect(f.texts).toEqual(f.before);
    expect(f.files.get(path)).toBe(f.file);
    expect(receipt).toContain(f.file.basename);
    expect(receipt).toContain(completed ? 'Rewatch logged' : 'Watched');
    expect(f.forbidden).not.toHaveBeenCalled();
    expect([f.providerConfig.mock.calls.length, f.getSecret.mock.calls.length]).toEqual([0, 0]);
    expect(f.opened).toEqual([]);

    const allowed = [['process', path]];
    const expected = new Map(f.before);
    expected.set(path, saved);
    expect(after).toEqual(expected);
    expect(forward).toEqual(allowed);
    expect(f.writes.slice(forward.length).map(write => [write.operation, write.path])).toEqual([...allowed].reverse());
    return saved;
}

function checkAuthored(bytes: string, review: string) {
    const {fm, body} = splitMediaFrontmatter(bytes);
    expect(fm).toMatchObject({Type: 'movie', Title: title, Status: 'Completed', 'Quick Note': 'Recommended by Jo.', Custom: 23});
    const prose = body.split(/^## Review[ \t]*$/mu);
    expect(prose).toHaveLength(2);
    expect(prose[1].split(/^#{2,3} /mu)[0].trim()).toEqual(review ? originalReview + '\n\n' + review : originalReview);
    expect(body.endsWith(tail)).toBe(true);
    return {fm, body};
}

describe.each([standard, chosen])('registered Add movie → Library → Completed in %s', root => {
    it.each([
        {where: 'Theater', date: later, review: extraReview, place: 'Small Cinema'},
        {where: 'Plex', date: first, review: '', place: 'Plex'},
        {where: 'Service or format', date: later, review: '', place: 'Hulu'},
    ] as const)('Log rewatch at $where on $date keeps both watches through reread and exact Undo', async scenario => {
        const saved = await submitViewing(root, {...scenario, completed: true});
        const {date, review, place} = scenario;
        const {fm, body} = checkAuthored(saved, review);
        expect(body).toContain(originalRow);
        const rows = parseHistory(body)?.rows;
        expect({
            titleGrade: fm.Rating, date: fm['Date Completed'], dates: fm.Rewatches, count: fm.TimesCompleted,
            notes: rows?.map(row => row.notes), history: readHistory(saved),
        }).toEqual({
            titleGrade: 'A', date, dates: [date, first], count: 2, notes: [newNote, originalNote],
            history: [{date, label: 'Rewatched', detail: 'B+ · ' + place, note: newNote}, initial],
        });
        expect(saved.split(newNote)).toHaveLength(2);
        if (scenario.where !== 'Theater') expect(rows?.[0].theater).toBe(place);
    });

    it('Log watch records a first watch for a queued Movie and restores it exactly', async () => {
        const saved = await submitViewing(root, {completed: false, where: 'Service or format', date: later, review: ''});
        const {fm} = checkAuthored(saved, '');
        expect(fm).not.toHaveProperty('Queue Position');
        expect(fm).toMatchObject({'Date Completed': later, Rating: 'B+', Theater: ['Hulu']});
        expect(readHistory(saved)).toEqual([{date: later, label: 'Watched', detail: 'B+ · Hulu', note: newNote}]);
    });
});

it.each([false,true])('writes a first-watch title grade but never substitutes the rewatch event grade (rewatch: %s)', async completed => {
    const saved = await submitViewing(chosen, {completed, date:later, where:'Plex', review:''}, true);
    const {fm, body} = checkAuthored(saved, '');
    expect(fm.Rating).toBe(completed ? 'A' : 'B+');
    if (completed) expect(body).not.toContain('library-grade:v1');
    else expect(body).toContain('**B+** <!-- library-grade:v1 -->');
});

it('a registered rewatch relocates a generated EOF table before Details, and receipt Undo restores the original bytes', async () => {
    const history = '## Rewatches\n| Date | Grade | Theater | Notes |\n| ---- | ----- | ------- | ----- |\n' + originalRow + '\n';
    const input = movieBytes(true).replace('---\n## Review','---\n> [!quick-note] Quick note\n> On my list.\n\n## Review')
        .replace(/^## Completion History\n(?:\|[^\n]*\n)+\n/mu,'').replace('## Sources','## Details') + '\n## Connections\n\n\x60\x60\x60library\nview media-stacks\n\x60\x60\x60\n\n' + history;
    // The shared journey checks all writes, the actual Undo receipt and exact original bytes.
    const saved = await submitViewing(chosen, {completed:true,date:later,where:'Plex',review:''}, true, input);
    expect(saved.indexOf('## Rewatches')).toBeLessThan(saved.indexOf('## Details'));
    expect(saved).toContain(originalRow);
    expect(readHistory(saved)).toEqual([{date:later,label:'Rewatched',detail:'B+ · Plex',note:newNote},initial]);
});

describe('Watch dates in registered Movie Add', () => {
    const cases = [
        ['cleared', '', false],
        ['future', '2099-01-01', false],
        ['a previous day', '2026-03-10', true],
        ['today', '2026-05-07', true],
    ] as const;
    for (const mode of ['wide', 'step']) for (const completed of [true, false]) {
        it.each(cases)(mode + (completed ? ' rewatch' : ' first watch') + ' on %s', async (_label, date, valid) => {
            const f = await open(chosen, completed);
            button('button', 'Library')!.click();
            const list = () => document.querySelector<HTMLButtonElement>('.jp-results button[role=option]')!;
            await vi.waitFor(() => expect(list()?.textContent).toContain(title));
            const pane = document.querySelector<HTMLElement>('.jp-aside')!;
            if (mode === 'wide') Object.defineProperty(pane, 'offsetWidth', {get: () => 445, configurable: true});
            document.querySelector<HTMLButtonElement>('.jp-actions .jp-seg button[data-value=Completed]')!.click();
            list().click();
            const sheet = mode === 'wide' ? '.jp-aside' : '.jp-step';
            const primary = () => mode === 'wide'
                ? document.querySelector<HTMLButtonElement>('.jp:not(.jp-step) .jp-foot .mod-cta')! : submit();
            if (mode === 'step') document.querySelector<HTMLButtonElement>('.jp-actions .mod-cta')!.click();
            const select = (name: string, value: string) => fill(sheet + ' [data-field="' + name + '"] select', value);
            const watch = () => document.querySelector<HTMLInputElement>(sheet + ' input[type=date]')!;
            await vi.waitFor(() => expect(watch()).toBeTruthy());
            const input = watch(), where = document.querySelector<HTMLSelectElement>(sheet + ' [data-field="Watched on"] select')!;
            select('Grade', 'B+');
            select('Watched on', '');
            fill(sheet + ' input[type=date]', date);
            expect(primary().disabled).toBe(!valid);
            where.focus();
            select('Watched on', 'Service or format');
            expect(document.activeElement).toBe(where);
            expect(watch()).toBe(input);
            expect(input.value).toBe(date);
            expect(input.getAttribute('aria-invalid')).toBe(String(!valid));
            expect(primary().disabled).toBe(true);
            fill(sheet + ' [data-field=Name] input', 'Hulu');
            expect(primary().disabled).toBe(!valid);
            select('Watched on', '');
            expect(input.value).toBe(date);
            const undo = () => button('.jp-toast button', 'Undo');
            expect(undo()).toBeUndefined();
            primary().click();
            if (valid) {
                await vi.waitFor(() => expect(undo()).toBeDefined());
                expect(readHistory(await f.raw.vault.read(f.file))[0].date).toBe(date);
                const original = undo()!;
                expect(original.closest('.jp-receipts')).toBeTruthy();
                if (mode === 'wide') {
                    document.querySelector<HTMLButtonElement>('.modal-close-button')!.click();
                    const active = document.querySelectorAll('.notice .jp-toast button');
                    expect([...active].map(button => button.textContent)).toEqual(['Open', 'Undo']);
                    expect(undo()!.closest('.notice')).toBeTruthy();
                    const count = f.writes.length;
                    original.click();
                    await Promise.resolve();
                    expect(f.writes).toHaveLength(count);
                }
                undo()!.click();
                await vi.waitFor(() => expect(f.texts).toEqual(f.before));
            } else {
                // Even a stale host enabling the CTA cannot promote this draft to a write.
                primary().disabled = false;
                primary().click();
                await new Promise(resolve => setTimeout(resolve, 30));
                expect(f.texts).toEqual(f.before);
                expect(f.writes).toHaveLength(0);
                expect(undo()).toBeUndefined();
                expect(watch().value).toBe(date);
            }
            expect(f.forbidden).not.toHaveBeenCalled();
            expect([f.providerConfig.mock.calls.length, f.getSecret.mock.calls.length]).toEqual([0, 0]);
        });
    }

    it.each(['', '0000-04-22', '2026-02-29', '2026-05-08'])('guards a first viewing at the write boundary for %s', date => {
        const before = '---\nType: movie\nTitle: A\nStatus: Queue\n---\n';
        expect(() => planMovieAddRewatch(before, 'Cinema/A.md', {dateCompleted: date, theater: ['Plex']}, '2026-05-07'))
            .toThrow(/date/iu);
    });
});

describe.each(['wide', 'step'] as const)('scoped Movie Add with a queued title in %s mode', mode => {
    type Fields = Record<string, unknown>;
    const panel = mode === 'wide' ? '.jp-aside' : '.jp-step';
    const primary = () => document.querySelector<HTMLButtonElement>('.jp:not(.jp-step) .jp-foot .mod-cta')!;
    const action = () => mode === 'wide' ? primary() : submit();
    const field = (name: string, control: string) => panel + ' [data-field="' + name + '"] ' + control;
    const undo = () => button('.jp-toast button', 'Undo');
    const receipt = () => document.querySelector('.jp-toast')?.textContent;

    async function begin(history: Fields, rewatch: boolean) {
        const before = movieBytes(false).replace('---\n', () => '---\n' + obsidian.stringifyYaml(history).trimEnd() + '\n');
        const f = await open(chosen, false, before);
        expect(splitMediaFrontmatter(before).fm).toMatchObject({Status: 'Queue', 'Queue Position': 2, ...history});
        button('button', 'Library')!.click();
        const rows = () => [...document.querySelectorAll<HTMLButtonElement>('.jp-results button[role=option]')];
        await vi.waitFor(() => expect(rows()[0]?.textContent).toContain(title));
        expect(rows()).toHaveLength(1);
        if (mode === 'wide') Object.defineProperty(document.querySelector('.jp-aside')!, 'offsetWidth', {
            get: () => 445, configurable: true,
        });
        document.querySelector<HTMLButtonElement>('.jp-actions .jp-seg button[data-value=Completed]')!.click();
        rows()[0].click();
        const label = rewatch ? 'Log rewatch' : 'Log watch';
        if (mode === 'step') {
            expect.soft(primary().textContent).toBe(rewatch ? 'Log rewatch…' : 'Log watch…');
            primary().click();
        }
        const watch = () => document.querySelector<HTMLInputElement>(panel + ' input[type=date]');
        await vi.waitFor(() => expect(watch()).toBeTruthy());
        if (mode === 'step') expect.soft(document.querySelector('.jp-step h2')?.textContent)
            .toBe(rewatch ? 'Log rewatch' : 'Log watch');
        expect.soft(watch()!.closest<HTMLElement>('[data-field]')?.dataset.field).toBe('Watched');
        expect.soft(watch()!.getAttribute('aria-label')).toBe('Watched');
        expect.soft(action().textContent).toBe(label);
        // A previous grade, date, venue or note is not a default for a new event.
        expect(watch()!.value).toBe('2026-05-07');
        for (const name of ['Grade', 'Watched on']) {
            expect(document.querySelector<HTMLSelectElement>(field(name, 'select'))!.value).toBe('');
        }
        for (const name of ['Viewing notes', 'Review']) {
            expect(document.querySelector<HTMLTextAreaElement>(field(name, 'textarea'))!.value).toBe('');
        }
        expect(action().disabled).toBe(false);
        fill(field('Grade', 'select'), 'B+');
        fill(panel + ' input[type=date]', later);
        expect(action().disabled).toBe(false);
        fill(field('Watched on', 'select'), 'Service or format');
        fill(field('Name', 'input'), 'Plex');
        fill(field('Viewing notes', 'textarea'), newNote);
        expect.soft(action().textContent).toBe(label);
        expect(action().disabled).toBe(false);
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(f.before);
        expect(undo()).toBeUndefined();
        action().click();
        return f;
    }

    function unchanged(f: Awaited<ReturnType<typeof begin>>) {
        expect(f.texts).toEqual(f.before);
        expect(f.files.get(f.file.path)).toBe(f.file);
        expect(f.forbidden).not.toHaveBeenCalled();
        expect(f.providerConfig).not.toHaveBeenCalled();
        expect(f.getSecret).not.toHaveBeenCalled();
        expect(f.opened).toEqual([]);
    }

    const dated: Array<[string, Fields]> = [
        ['Date Completed alone', {'Date Completed': first}],
        ['Rewatches alone', {Rewatches: [first]}],
    ];
    it.each(dated)('labels, logs and Undoes a requeued watch with %s', async (_name, history) => {
        const f = await begin({...history, Rating: 'A', Theater: [originalPlace], 'Viewing-Notes': originalNote}, true);
        await vi.waitFor(() => expect(undo()).toBeDefined(), {timeout: 4000});
        expect.soft(receipt()).toContain('Local alias · Rewatch logged');
        expect.soft(document.querySelector('.jp-summary .jp-link')?.textContent).toBe('1 rewatch');
        const saved = await f.raw.vault.read(f.file);
        expect(f.texts).toEqual(new Map(f.before).set(f.file.path, saved));
        const {fm, body} = splitMediaFrontmatter(saved);
        expect(fm).toMatchObject({Status: 'Completed', Rating: 'A', TimesCompleted: 2, Rewatches: [later, first],
            'Date Completed': later, 'Quick Note': 'Recommended by Jo.', Custom: 23});
        expect(fm).not.toHaveProperty('Queue Position');
        expect(body).toContain(originalReview);
        expect(body).toContain(tail);
        expect(readHistory(saved)).toEqual([
            {date: later, label: 'Rewatched', detail: 'B+ · Plex', note: newNote},
            {date: first, label: 'Watched', detail: 'A · Old Cinema', note: originalNote},
        ]);
        undo()!.click();
        await vi.waitFor(() => expect(receipt()).toContain('Undid ' + title));
        expect(f.writes.map(w => [w.operation, w.path])).toEqual([['process', f.file.path], ['process', f.file.path]]);
        unchanged(f);
    });

    const counts: Array<[string, Fields]> = [
        ['positive Plex string', {plex_play_count: '2'}],
        ['local count', {TimesCompleted: 1}],
    ];
    it.each(counts)('names a rewatch but refuses to invent missing dates for %s', async (_name, history) => {
        const f = await begin(history, true);
        await vi.waitFor(() => expect(receipt()).toContain('Movie watch history needs review before logging.'), {timeout: 4000});
        expect(receipt()).not.toContain('Rewatch logged');
        expect(undo()).toBeUndefined();
        expect(f.writes).toEqual([]);
        unchanged(f);
    });

    it.each([false, true])('logs a downloaded zero-play title as a first watch and Undoes it (local zero: %s)', async localZero => {
        const f = await begin({download_status: 'Downloaded', plex_in_library: true, plex_play_count: '0',
            ...(localZero ? {TimesCompleted: 0} : {})}, false);
        await vi.waitFor(() => expect(undo()).toBeDefined(), {timeout: 4000});
        expect(receipt()).toContain('Local alias → Watched');
        expect(document.querySelector('.jp-summary .jp-link')?.textContent).toBe('1 change');
        const saved = await f.raw.vault.read(f.file);
        undo()!.click();
        await vi.waitFor(() => expect(receipt()).toContain('Undid ' + title));
        expect(f.writes.map(w => w.path)).toEqual([f.file.path, f.file.path]);
        unchanged(f);
        expect.soft(readHistory(saved)).toEqual([{date: later, label: 'Watched', detail: 'B+ · Plex', note: newNote}]);
        if (localZero) expect.soft(splitMediaFrontmatter(saved).fm.TimesCompleted).toBe(1);
        const next = planMovieAddRewatch(saved, f.file.path, {dateCompleted: '2026-05-07', theater: ['Plex']}, '2026-05-07');
        expect(next).toBeDefined();
    });
});

describe.each([standard, chosen])('registered first watch with undated Movie properties in %s', root => {
    type Fields = Record<string, unknown>;
    const undo = () => button('.jp-toast button', 'Undo');
    const receipt = () => document.querySelector('.jp-toast')?.textContent;

    async function log(fields: Fields, note: string, lowerOnly = false) {
        const source = lowerOnly ? movieBytes(false).replace(/^Status:/mu, 'status:') : movieBytes(false);
        const before = source.replace('---\n', () => '---\n' + obsidian.stringifyYaml(fields).trimEnd() + '\n');
        const f = await open(root, false, before);
        if (lowerOnly) {
            const {fm} = splitMediaFrontmatter(before);
            expect(fm).toMatchObject({status: 'Queue', ...fields});
            expect(fm).not.toHaveProperty('Status');
        } else expect(splitMediaFrontmatter(before).fm).toMatchObject({Status: 'Queue', ...fields});
        button('button', 'Library')!.click();
        document.querySelector<HTMLButtonElement>('.jp-actions .jp-seg button[data-value=Completed]')!.click();
        const rows = () => document.querySelectorAll<HTMLButtonElement>('.jp-results button[role=option]');
        await vi.waitFor(() => expect(rows()[0]?.textContent).toContain(title));
        expect(rows()).toHaveLength(1);
        rows()[0].click();
        document.querySelector<HTMLButtonElement>('.jp-actions .mod-cta')!.click();
        await vi.waitFor(() => expect(document.querySelector('.jp-step h2')?.textContent).toBe('Log watch'));
        choose('Grade', 'B+');
        fill('.jp-step input[type=date]', first);
        choose('Watched on', 'Service or format');
        fill('.jp-step [data-field=Name] input', 'Plex');
        const selector = '.jp-step [data-field="Viewing notes"] textarea';
        expect(document.querySelector<HTMLTextAreaElement>(selector)!.value).toBe('');
        if (note) fill(selector, note);
        expect(submit().textContent).toBe('Log watch');
        expect(submit().disabled).toBe(false);
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(f.before);
        submit().click();
        return f;
    }

    function intact(f: Awaited<ReturnType<typeof log>>) {
        expect(f.texts).toEqual(f.before);
        expect(f.files.get(f.file.path)).toBe(f.file);
        expect(f.opened).toEqual([]);
        expect(f.forbidden).not.toHaveBeenCalled();
        expect(f.providerConfig).not.toHaveBeenCalled();
        expect(f.getSecret).not.toHaveBeenCalled();
    }

    const empty = {TimesCompleted: 0, Rewatches: []};
    const accepted: Array<[string, Fields, string, boolean]> = [
        ['personal grade alone', {Rating: 'A'}, newNote, false],
        ['personal viewing note and untouched empty draft', {'Viewing-Notes': originalNote}, '', false],
        ['both personal values and a new note', {Rating: 'A', 'Viewing-Notes': originalNote}, newNote, true],
        ['alternate spellings and untouched empty draft', {rating: 'A', 'Viewing Notes': originalNote}, '', true],
        ['empty counts without personal values', {}, newNote, true],
    ];
    it.each(accepted)('keeps %s through reread, Undo and a second plan', async (_name, personal, note, counters) => {
        const f = await log({...personal, ...(counters ? empty : {})}, note);
        const path = f.file.path, before = f.before.get(path)!;
        await vi.waitFor(() => expect(undo()).toBeDefined(), {timeout: 4000});
        expect(receipt()).toContain('Local alias → Watched');
        const saved = await f.raw.vault.read(f.file);
        expect(f.texts).toEqual(new Map(f.before).set(path, saved));
        undo()!.click();
        await vi.waitFor(() => expect(receipt()).toContain('Undid ' + title));
        expect(f.writes.map(w => [w.operation, w.path])).toEqual([['process', path], ['process', path]]);
        intact(f);

        const authored = Object.keys(personal).length > 0;
        function retained(bytes: string) {
            const {fm, body} = splitMediaFrontmatter(bytes);
            expect(fm).toMatchObject({Type: 'movie', Title: title, Status: 'Completed', Custom: 23,
                'Quick Note': 'Recommended by Jo.', ...personal});
            expect(fm).not.toHaveProperty('Queue Position');
            expect(body).toContain(splitMediaFrontmatter(before).body);
            for (const key of Object.keys(personal)) {
                const line = before.split('\n').find(text => text.startsWith(key + ':'));
                expect(line).toBeDefined();
                expect(bytes.split('\n')).toContain(line);
            }
            for (const [a, b] of [['Rating', 'rating'], ['Viewing Notes', 'Viewing-Notes']]) {
                if (Object.hasOwn(personal, a)) expect(fm).not.toHaveProperty(b);
                if (Object.hasOwn(personal, b)) expect(fm).not.toHaveProperty(a);
            }
            return fm;
        }
        const fm = retained(saved);
        expect(fm['Date Completed']).toBe(first);
        if (counters) expect(fm).toMatchObject({TimesCompleted: 1, Rewatches: [first]});
        const row = {date: first, rating: 'B+', theater: 'Plex', notes: note};
        const watch = {date: first, label: 'Watched', detail: 'B+ · Plex', ...(note ? {note} : {})};
        if (authored) expect(parseHistory(saved)?.rows).toEqual([row]);
        expect(readHistory(saved)).toEqual([watch]);

        // Only the first save and Undo exercise the UI. Replan from the captured persisted bytes.
        const next = planMovieAddRewatch(saved, path, {
            dateCompleted: later, rating: 'A-', theater: ['Hulu'], viewingNotes: 'Second showing.',
        }, '2026-05-07');
        expect(next).toBeDefined();
        next!.verify(next!.content);
        expect(retained(next!.content)).toMatchObject({TimesCompleted: 2, Rewatches: [later, first]});
        expect(parseHistory(next!.content)?.rows).toEqual([
            {date: later, rating: 'A-', theater: 'Hulu', notes: 'Second showing.'}, row,
        ]);
        expect(readHistory(next!.content)).toEqual([
            {date: later, label: 'Rewatched', detail: 'A- · Hulu', note: 'Second showing.'}, watch,
        ]);
    });

    const spellingCases: Array<[string, Fields, boolean]> = [
        ['empty personal rating', {rating: ''}, false],
        ['empty viewing note', {'Viewing Notes': ''}, false],
        ['lowercase status only with zero count', {TimesCompleted: 0}, true],
        ['mirrored status with zero count', {status: 'Queue', TimesCompleted: 0}, false],
        ['lowercase status and both empty fields', {rating: '', 'Viewing Notes': '', TimesCompleted: 0}, true],
        ['mirrored status and both empty fields', {status: 'Queue', rating: '', 'Viewing Notes': '', TimesCompleted: 0}, false],
    ];
    it.each(spellingCases)('logs %s without stale aliases, then Undoes exactly', async (_name, fields, lowerOnly) => {
        const f = await log(fields, newNote, lowerOnly);
        const path = f.file.path, before = f.before.get(path)!;
        const initial = splitMediaFrontmatter(before);
        expect(initial.fm).not.toHaveProperty('Rewatches');
        await vi.waitFor(() => expect(undo()).toBeDefined(), {timeout: 4000});
        expect(receipt()).toContain('Local alias → Watched');
        const saved = await f.raw.vault.read(f.file);
        expect(f.texts).toEqual(new Map(f.before).set(path, saved));
        undo()!.click();
        await vi.waitFor(() => expect(receipt()).toContain('Undid ' + title));
        expect(f.writes.map(w => [w.operation, w.path])).toEqual([['process', path], ['process', path]]);
        intact(f);

        function consistent(bytes: string, count: number) {
            const {fm, body} = splitMediaFrontmatter(bytes);
            expect(fm).toMatchObject({Type: 'movie', Title: title, 'Quick Note': 'Recommended by Jo.', Custom: 23});
            expect(body).toContain(initial.body);
            expect(fm).not.toHaveProperty('Queue Position');
            for (const key of ['Status', 'status']) {
                if (Object.hasOwn(initial.fm, key) || Object.hasOwn(fm, key)) expect(fm[key]).toBe('Completed');
            }
            if (Array.isArray(fm.tags)) expect(fm.tags).not.toContain('Status/Queue');
            for (const [own, alternate] of [['rating', 'Rating'], ['Viewing Notes', 'Viewing-Notes']]) {
                if (Object.hasOwn(fields, own)) {
                    expect(fm).toHaveProperty(own);
                    expect(fm).not.toHaveProperty(alternate);
                }
            }
            if (Object.hasOwn(fields, 'TimesCompleted') || count === 2) expect(fm.TimesCompleted).toBe(count);
            if (Object.hasOwn(fm, 'Rewatches') || count === 2) expect(fm.Rewatches).toEqual(count === 1 ? [first] : [later, first]);
            expect(fm['Date Completed']).toBe(count === 1 ? first : later);
        }
        consistent(saved, 1);
        const watch = {date: first, label: 'Watched', detail: 'B+ · Plex', note: newNote};
        expect(readHistory(saved)).toEqual([watch]);
        const next = planMovieAddRewatch(saved, path, {
            dateCompleted: later, rating: 'A-', theater: ['Hulu'], viewingNotes: 'Second showing.',
        }, '2026-05-07');
        expect(next).toBeDefined();
        next!.verify(next!.content);
        consistent(next!.content, 2);
        expect(readHistory(next!.content)).toEqual([
            {date: later, label: 'Rewatched', detail: 'A- · Hulu', note: 'Second showing.'}, watch,
        ]);
    });

    it('refuses contradictory status spellings before publishing a first watch', async () => {
        const f = await log({status: 'Backlog', TimesCompleted: 0}, newNote);
        await vi.waitFor(() => expect(receipt()).toContain('choose a Movie note with unambiguous properties.'), {timeout: 4000});
        expect(undo()).toBeUndefined();
        expect(f.writes).toEqual([]);
        intact(f);
    });

    const refused: Array<[string, Fields]> = [
        ['undated venue', {Theater: [originalPlace]}],
        ['conflicting grades', {Rating: 'A', rating: 'C'}],
        ['conflicting viewing notes', {'Viewing-Notes': originalNote, 'Viewing Notes': 'Different note.'}],
    ];
    it.each(refused)('refuses %s without touching the Movie or venues', async (_name, fields) => {
        const f = await log(fields, '');
        await vi.waitFor(() => expect(receipt()).toContain('Movie watch history needs review before logging.'), {timeout: 4000});
        expect(undo()).toBeUndefined();
        expect(f.writes).toEqual([]);
        intact(f);
    });
});
