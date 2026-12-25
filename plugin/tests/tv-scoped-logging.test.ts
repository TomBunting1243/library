import * as feedback from '../src/save-feedback';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {Component, type TFile} from 'obsidian';
import {createMockApp, installObsidianDom, TFolder, type TFile as MockFile} from './obsidian-mock';
import {mountTvEpisodeReview} from '../src/tv-episode-review-view';
import {TvProductionBridge} from '../src/production-bridge-tv';
import {ProductionEdits} from '../src/production-edits';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {clearRecentChanges} from '../src/undo-toast';
import type {MediaFolderRevision} from '../src/media-folders';
import {episodeActions, seasonActions} from '../src/plugin-deps';
import {episodeRow, mountSeasonGrid} from '../src/tv-page-widgets';
import {mountPageHeader} from '../src/page-header';
import {createTvModel, seasonCoversEpisode} from '../src/tv-model';
import type LibraryPlugin from '../src/main';

vi.mock('obsidian', async original => {
    const base = await original<object>();
    const {ButtonComponent, DropdownComponent, TextComponent, TextAreaComponent, ToggleComponent} = await import('./obsidian-controls');
    class Setting {
        settingEl: HTMLElement;
        controlEl: HTMLElement;
        constructor(parent: HTMLElement) {this.settingEl = parent.createDiv({cls: 'setting-item'}); this.controlEl = this.settingEl.createDiv();}
        setName(name: string) {this.settingEl.createDiv({text: name}); return this;}
        setClass(name: string) {this.settingEl.addClass(name); return this;}
        addToggle(run: (control: InstanceType<typeof ToggleComponent>) => void) {run(new ToggleComponent(this.controlEl)); return this;}
        addTextArea(run: (control: InstanceType<typeof TextAreaComponent>) => void) {run(new TextAreaComponent(this.controlEl)); return this;}
        addDropdown(run: (control: InstanceType<typeof DropdownComponent>) => void) {run(new DropdownComponent(this.controlEl)); return this;}
        addText(run: (control: InstanceType<typeof TextComponent>) => void) {
            const input = new TextComponent(this.controlEl);
            Object.assign(input, {onChanged: () => input.inputEl.dispatchEvent(new Event('input'))});
            run(input);
            return this;
        }
    }
    class SettingGroup {
        constructor(private readonly parent: HTMLElement) {}
        addSetting(run: (setting: Setting) => void) {run(new Setting(this.parent)); return this;}
    }
    class Notice {
        containerEl = document.body.createDiv();
        messageEl = this.containerEl.createDiv();
        constructor(message?: string) { if (typeof message === 'string') this.messageEl.setText(message); }
        hide() {this.containerEl.remove();}
    }
    class Menu {
        private readonly items: Array<{title: string; run: () => void}> = [];
        addItem(build: (item: unknown) => void) {
            const entry = {title: '', run: () => {}};
            const item = {setTitle: (title: string) => {entry.title = title; return item;}, setChecked: () => item,
                setIcon: () => item, onClick: (run: () => void) => {entry.run = run; return item;}};
            build(item);
            this.items.push(entry);
        }
        addSeparator() {}
        showAtPosition() {
            document.querySelector('.fixture-menu')?.remove();
            const menu = document.body.createDiv({cls: 'fixture-menu'});
            for (const item of this.items) menu.createEl('button', {text: item.title}).onclick = () => {
                menu.remove(); item.run();
            };
        }
    }
    return {...base, ButtonComponent, Setting, SettingGroup, Notice, Menu};
});
vi.mock('../src/mobile-sheet', () => {
    class Modal {
        modalEl = document.createElement('div');
        contentEl = this.modalEl.createDiv();
        scope = {register() {}};
        setTitle() {}
        open() {document.body.append(this.modalEl); this.onOpen();}
        close() {this.onClose(); this.modalEl.remove();}
        onOpen() {}
        onClose() {}
    }
    class Picker extends Modal {
        setPlaceholder(text: string) {
            this.modalEl.dataset.prompt = text;
            this.modalEl.addEventListener('keydown', e => {if (e.key === 'Escape') this.close();});
        }
        getItems(): unknown[] { return []; }
        getItemText(_item: unknown) { return ''; }
        onChooseItem(_item: unknown) {}
        onOpen() {
            for (const item of this.getItems()) this.contentEl.createEl('button', {text:this.getItemText(item)})
                .addEventListener('click', () => {this.close();this.onChooseItem(item);});
        }
    }
    class Suggest extends Picker {
        getSuggestions(_query: string): {label: string}[] {return [];}
        onChooseSuggestion(_item: unknown) {}
        getItems() {return this.getSuggestions('');}
        getItemText(item: {label: string}) {return item.label;}
        onChooseItem(item: unknown) {this.onChooseSuggestion(item);}
    }
    return {bindOwnedRoot: () => undefined, MobileModal: Modal, MobileSuggestModal: Suggest, MobileFuzzySuggestModal: Picker, enableMenuSwipe: () => {}};
});

const root = 'Series/テレビ', other = 'Series/Other';
const originalAppend = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'appendText');
const body = [
    '', '# Guide', 'My authored review.', '', '### Episode 1: First', '> *2026-01-02 • 42 min*',
    '', '### Episode 2: Second', '> *2026-01-09 • 44 min*',
    '', '### Episode 3: Later', '> *2099-01-16 • 43 min*', '',
].join('\r\n');

function fixture(enabled = true, useDefault = false, legacyGrade = false, flat = false) {
    installObsidianDom();
    const f = createMockApp(), vault = f.raw.vault;
    function folder(path: string, parent?: TFolder) {
        const instance = Object.assign(new TFolder(path), {parent});
        f.files.set(path, instance);
        parent?.children.push(instance);
        return instance;
    }
    function note(parent: TFolder, name: string, yaml: string, text = '\r\nMy authored prose.\r\n') {
        const file = f.addFile(`${parent.path}/${name}.md`, '\uFEFF---\r\n' + yaml.replace(/\n/gu, '\r\n') + '\r\n---\r\n' + text);
        parent.children.push(file);
        return file;
    }
    const collection = useDefault ? 'Library/TV' : root;
    const chosen = folder(collection), seriesFolder = folder(collection + '/Fixture', chosen), seasonFolder = folder(seriesFolder.path + '/Season 1', seriesFolder);
    folder(other);
    const legacy = folder(useDefault ? 'Decoy/TV' : 'Library/TV'), legacyFolder = folder(legacy.path + '/Fixture', legacy);
    const decoy = note(legacyFolder, 'Fixture', 'Series: true\nTitle: Wrong collection');
    const show = note(flat ? chosen : seriesFolder, 'Fixture', 'Series: true\nTitle: Scoped show\nStartedWatching: 2026-01-02 # keep alias\nDate Finished: 2026-01-11');
    const seasonBody = legacyGrade ? body.replace('### Episode 3:', '#### Review\r\n- **Rating:** B+\r\n- **Date Watched:** 2026-01-10\r\n\r\nMy review prose.\r\n\r\n### Episode 3:') : body;
    const season = note(seasonFolder, 'Fixture (Season 1)', 'Show: "[[Fixture]]"\nSeason: 1\nStatus: Watching\nstatus: Watching\nRating: B # authored' + (legacyGrade ? '\nep-2-rating: C' : ''), seasonBody);
    const first = note(seasonFolder, 'Fixture - S01E01', 'Show: "[[Fixture]]"\nCode: S01E01\nStatus: Watching\nRating: "" # keep');
    const airedLater = note(seasonFolder, 'Fixture - S01E03', 'Show: "[[Fixture]]"\nCode: S01E03\nStatus: Index');
    if (flat) {
        for (const file of [season, first, airedLater]) {
            const key = file === season ? 'Show' : 'Series';
            f.texts.set(file.path, f.texts.get(file.path)!.replace('Show: "[[Fixture]]"', `${key}: "[[${root}/Fixture|Scoped show]]"`));
        }
    }
    const original = new Map(f.texts);
    const readBinary = vi.fn(async (record: MockFile) => {
        const text = f.texts.get(record.path);
        if (text === undefined) throw new Error('Missing fixture note');
        return new TextEncoder().encode(text).buffer;
    });
    Object.assign(vault, {
        configDir: '.obsidian', readBinary,
        getFolderByPath: (path: string) => {
            const file = f.files.get(path);
            return file instanceof TFolder ? file : null;
        },
    });
    Object.assign(f.raw.metadataCache, {
        getFileCache: (file: TFile) => ({frontmatter: splitMediaFrontmatter(original.get(file.path)!).fm}),
        getFirstLinkpathDest: () => decoy,
    });
    let revision: MediaFolderRevision = {selection: useDefault ? undefined : {version: 1, paths: {tv: root}}, revision: 1};
    const edits = new ProductionEdits(f.app);
    const currentGuide = async () => {
        const guide = season as unknown as TFile;
        const episodes = await model.episodesOf(guide);
        const watched = episodes.filter(entry => entry.watched).length, total = episodes.length;
        const next = episodes.find(ep => !ep.watched && model.isAired(ep));
        return {seasons: [{season: guide, watched, total, episodes, done: total === watched}],
            watched, total, next: next ? {...next, season: guide} : null};
    };
    const siblings = [season];
    const bridge = new TvProductionBridge({
        app: f.app, edits, ...(enabled ? {scopedLogging: {readSelection: () => revision, active: () => true}} : {}),
        kindOf: file => file.path.includes('S01E') ? 'tv-episode' : file.path === season.path ? 'tv-season' : 'tv-show',
        seasonOfEpisode: () => season as unknown as TFile,
        showOf: () => decoy as unknown as TFile, seasonsOf: () => siblings as unknown as TFile[], seasonNumber: () => 1,
        episodesOf: async file => legacyGrade ? model.episodesOf(file)
            : [{n: 1, aired: '2026-01-02', note: first as unknown as TFile}, {n: 2, aired: '2026-01-09'}],
        showProgress: currentGuide, isAired: entry => model.isAired(entry as Parameters<typeof model.isAired>[0]),
        guidePlan: async () => ({documents: [], changes: [], label: ''}),
    });
    const actions = bridge.actions({} as never, season as unknown as TFile);
    const open = async () => {
        const closed = actions.tv('season-mark', season as unknown as TFile);
        await vi.waitFor(() => expect(document.querySelector('.library-tv-native')).toBeTruthy());
        return {closed};
    };
    const submit = () => {
        const modal = document.querySelector('.library-tv-native')!;
        const grade = modal.querySelector('select')!;
        grade.value = 'A-';
        grade.dispatchEvent(new Event('change'));
        const [started, finished] = modal.querySelectorAll('input[type=date]');
        for (const [input, date] of [[started, '2026-01-03'], [finished, '2026-01-12']] as const) {
            (input as HTMLInputElement).value = date;
            input.dispatchEvent(new Event('input'));
        }
        modal.querySelector<HTMLButtonElement>('.mod-cta')!.click();
    };
    const error = (message: string) => vi.waitFor(() => expect(document.querySelector('.library-finish-error')?.textContent).toContain(message));
    const model = createTvModel(f.app);
    const plugin = {runtimeReady: true, settings: {productionHeader: true}, tvLoggingBridge: bridge,
        headerDeps: () => ({actions: {}}), index: {episodesOf: model.episodesOf}} as unknown as LibraryPlugin;
    const openDates = (file: MockFile) => {
        const target = file as unknown as TFile;
        return file === show ? bridge.actions({} as never, target).tv('dates', target)
            : seasonActions(plugin, target)?.dates?.(target);
    };
    const row = async (n: number) => {
        const target = season as unknown as TFile, ep = (await model.episodesOf(target)).find(item => item.n === n)!;
        return episodeRow(document.body.createDiv(), f.app, ep, '2026-10-01', episodeActions(plugin, ep.note ?? target), false, target);
    };
    const drawHeader = async (record: MockFile, kind: string, styled = false) => {
        Object.defineProperty(HTMLElement.prototype, 'appendText', {
            configurable: true, value(this: HTMLElement, text: string) { this.append(text); },
        });
        vi.stubGlobal('createSvg', () => {
            const svg = document.createElement('svg');
            Object.assign(svg, {createSvg: () => document.createElement('path')});
            return svg;
        });
        Object.assign(f.app.workspace, {getLeavesOfType: () => []});
        const file = record as unknown as TFile, header = document.body.createDiv();
        const fmOf = (target: TFile) => splitMediaFrontmatter((styled ? f.texts : original).get(target.path)!).fm;
        if (styled) Object.assign(f.raw.metadataCache, {getFileCache: (target: TFile) => ({frontmatter: fmOf(target)})});
        await mountPageHeader(header, file, new Component(), {
            bindAppearance: styled ? el => { el.dataset.folioAppearance = 'apple'; return () => {delete el.dataset.folioAppearance;}; } : undefined,
            app: f.app, allowDelete: false, images: {display: () => null}, actions: bridge.actions({} as never, file),
            pages: async () => ({
                kindOf: () => kind, sourceOf: () => file, previewIndex: () => new Map(), isPreview: () => false, fmOf,
                seasonOfEpisode: () => styled ? season as unknown as TFile : null,
                showOf: () => styled ? show as unknown as TFile : null, episodeNumberOf: () => 1, year: () => '',
                seasonsOf: () => [], showProgress: styled ? currentGuide : async () => ({seasons: [], total: 0, watched: 0, next: null}),
                coverCandidates: () => [], names: () => [], runtimeText: () => '', seasonNumber: () => 1,
                episodesOf: model.episodesOf, isAired: (ep: Parameters<typeof model.isAired>[0]) => !styled || model.isAired(ep), clean: String, open: () => {}, formatDate: String,
            }),
        });
        return header;
    };
    const drawSeasonGrid = async () => {
        const grid = document.body.createDiv(), target = season as unknown as TFile;
        const episodes = await model.episodesOf(target);
        await mountSeasonGrid(grid, show as unknown as TFile, {
            app: f.app, seasons: file => seasonActions(plugin, file),
            progress: async () => ({seasons: [{season: target, episodes, watched: 0, total: episodes.length, done: false}],
                next: null, watched: 0, total: episodes.length}),
            episodes: model.episodesOf, cover: () => '', isMobile: () => false,
        }, 0);
        return grid;
    };
    return {...f, plugin, original, show, season, first, airedLater, decoy, readBinary, bridge, actions, open, submit, error, openDates, row, drawHeader, drawSeasonGrid,
        flatSecond: () => {
            const link = 'Show: "[[' + root + '/Fixture|Scoped show]]"\n';
            const guide = note(seasonFolder, 'Fixture (season 2)', link+'tags: [TV/Season]\nStatus: Watching', body);
            const opening = note(seasonFolder, 'Fixture - S02E01', link+'Code: S02E01\nStatus: Watching');
            for (const file of [guide, opening]) original.set(file.path, f.texts.get(file.path)!);
            return {guide, opening};
        },
        duplicateSeason: () => {
            const copy = folder(seriesFolder.path + '/Other guide', seriesFolder);
            siblings.push(note(copy, 'Also Fixture (Season 1)', 'Show: "[[Fixture]]"\nSeason: 1\nStatus: Watching', body));
        },
        replaceRoot: () => f.files.set(collection, new TFolder(collection)),
        reassign: () => {revision = {selection: {version: 1, paths: {tv: other}}, revision: 2};},
    };
}

afterEach(() => {
    clearRecentChanges(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    if (originalAppend) Object.defineProperty(HTMLElement.prototype, 'appendText', originalAppend);
    else Reflect.deleteProperty(HTMLElement.prototype,'appendText');
});

describe('Season card actions are bound to the displayed season', () => {
    function card(f: ReturnType<typeof fixture>) {
        const target = f.season as unknown as TFile;
        return {target, controls: seasonActions(f.plugin, target)!};
    }
    for (const canonical of [true, false]) {
        it('rates and favourites just the season with exact Undo in ' + (canonical ? 'default' : 'selected') + ' TV', async () => {
            const f = fixture(true, canonical), {controls, target} = card(f);
            const list = vi.spyOn(f.app.vault, 'getMarkdownFiles');
            expect(controls.watched).toBeTypeOf('function');
            expect(controls.favorite).toBeTypeOf('function');
            expect(controls.rate).toBeTypeOf('function');
            expect(controls.reviewEpisode).toBeTypeOf('function');
            const favUndo = await controls.favorite!(target, true) as () => Promise<void>;
            const liked = f.texts.get(f.season.path)!;
            expect(liked).toContain('Favorite: true');
            expect(liked.endsWith(body)).toBe(true);
            const rateUndo = await controls.rate!(target, 'A-', 'B') as () => Promise<void>;
            expect(f.texts.get(f.season.path)).toBe(liked.replace('Rating: B', 'Rating: A-'));
            expect(list).not.toHaveBeenCalled();
            expect([...new Set(f.readBinary.mock.calls.map(([file]) => file.path))]).toEqual([f.season.path]);
            f.reassign();
            await rateUndo();
            expect(f.texts.get(f.season.path)).toBe(liked);
            // A later receipt retires the first, even after restoring identical bytes.
            await expect(favUndo()).rejects.toThrow(/changed/u);
            expect(f.texts.get(f.season.path)).toBe(liked);
        });
    }
    it('undoes a favourite on just the original season after folder reassignment', async () => {
        const f = fixture(), {controls, target} = card(f);
        await controls.favorite!(target, true);
        expect(f.texts.get(f.season.path)).toContain('Favorite: true');
        f.reassign();
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });
    it('respects spellings without duplicating personal fields or clearing a guide grade', async () => {
        const f = fixture(), path = f.season.path;
        const prior = f.original.get(path)!.replace('Rating: B', 'favorite: false\r\nep-2-rating: C\r\nrating: A−');
        f.original.set(path, prior); f.texts.set(path, prior);
        const {controls, target} = card(f);
        await controls.favorite!(target, true);
        const undo = await controls.rate!(target, undefined, 'A-') as () => Promise<void>;
        expect(f.texts.get(path)).toContain('ep-2-rating: C');
        expect(f.texts.get(path)).not.toMatch(/^rating:/imu);
        await undo();
        expect(f.texts.get(path)).toBe(prior.replace('favorite: false', 'favorite: true'));
    });
    it.each(['collection', 'replacement', 'newer grade', 'conflicting alias', 'different season number', 'different target'])(
        'refuses publication after a %s', async reason => {
            const f = fixture(), path = f.season.path, {target, controls} = card(f);
            expect(controls.rate).toBeTypeOf('function');
            if (reason === 'collection') f.reassign();
            if (reason === 'replacement') f.addFile(path, f.original.get(path)!);
            if (reason === 'newer grade') f.texts.set(path, f.original.get(path)!.replace('Rating: B', 'Rating: C'));
            if (reason === 'conflicting alias') f.texts.set(path, f.original.get(path)!.replace('Rating: B', 'rating: C\r\nRating: B'));
            if (reason === 'different season number') f.texts.set(path, f.original.get(path)!.replace('Season: 1', 'Season: 2'));
            const before = new Map(f.texts), write = vi.spyOn(f.app.vault, 'process');
            await expect(controls.rate!(reason === 'different target' ? f.first as unknown as TFile : target, 'A', 'B')).rejects.toThrow();
            expect(write).not.toHaveBeenCalled();
            expect(f.texts).toEqual(before);
        });
    it('refuses a delayed Review episode click after the season leaves the current collection', async () => {
        const f = fixture(true, true), {controls, target} = card(f);
        expect(controls.reviewEpisode).toBeTypeOf('function');
        f.reassign();
        await expect(controls.reviewEpisode!(target)).rejects.toThrow(/changed|selected|folder|collection/iu);
        expect(f.readBinary).not.toHaveBeenCalled();
        expect(f.texts).toEqual(f.original);
    });
    it('does not offer another series or a missing collection actions for a retired season', () => {
        const f = fixture(true, true);
        f.reassign();
        expect(seasonActions(f.plugin, f.season as unknown as TFile)).toBeNull();
        expect(seasonActions(f.plugin, f.first as unknown as TFile)).toBeNull();
    });
});

describe('selected TV episode reviews from the actual controls', () => {
    const draft = 'Belongs to this episode.\n\n*My second paragraph.*';
    async function open(f: ReturnType<typeof fixture>, n: number) {
        const card = await f.row(n);
        const review = card.querySelector<HTMLButtonElement>('.library-ep-review');
        expect(review).toBeTruthy();
        review!.click();
        return form();
    }
    async function form() {
        await vi.waitFor(() => expect(document.querySelector('.library-tv-review textarea')).toBeTruthy());
        const sheet = document.querySelector<HTMLElement>('.library-tv-native')!;
        const prose = sheet.querySelector('textarea')!;
        const grade = sheet.querySelector('select')!;
        const date = sheet.querySelector<HTMLInputElement>('input[type=date]')!;
        const save = (words = draft) => {
            grade.value = 'A-'; grade.dispatchEvent(new Event('change'));
            date.value = '2026-01-18'; date.dispatchEvent(new Event('input'));
            prose.value = words; prose.dispatchEvent(new Event('input'));
            sheet.querySelector<HTMLButtonElement>('.mod-cta')!.click();
        };
        return {sheet, prose, save};
    }
    it.each([false, true])('binds the generated review block to the selected season (reassigned = %s)', async reassigned => {
        const pulse = vi.spyOn(feedback, 'pulseSavedReceipt');
        const f = fixture(), file = f.season as unknown as TFile, el = document.body.createDiv();
        const text = f.original.get(file.path)!.replace('# Guide', '## Essay\r\nHandwritten.  \r\n\r\n## Episodes')
            + '\r\n## Notes\r\nAfter the guide.\r\n';
        f.texts.set(file.path,text);
        f.original.set(file.path,text);
        f.setActive(f.season);
        const pages = createTvModel(f.app);
        mountTvEpisodeReview(el,file,new Component(),{episodeNumber:2},{
            app:f.app,api:{pages},runtimeReady:true,disposed:false,productionBridge:f.bridge,
        } as unknown as LibraryPlugin);
        const control = el.querySelector('button');
        expect(control?.textContent).toBe('Rate & review');
        if (reassigned) f.reassign();
        control!.click();
        if (reassigned) {
            await vi.waitFor(() => expect(control!.disabled).toBe(false));
            expect(document.querySelector('.library-tv-review')).toBeNull();
            expect(f.writes).toEqual([]);
            return;
        }
        const {sheet,save} = await form();
        save();
        await vi.waitFor(() => expect(sheet.isConnected).toBe(false));
        const after = f.texts.get(file.path)!;
        expect(pulse.mock.calls.map(([target, kind]) => [target.ownerDocument, kind])).toEqual([[document, 'log']]); // The first review also logged this previously unwatched episode.
        expect(after).toContain('Belongs to this episode.');
        expect(after).toContain('Handwritten.  \r\n');
        expect(after).toContain('## Notes\r\nAfter the guide.');
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    describe('header watch receipt', () => {
        it.each([' > ~~~text', '   > ```md'])('ignores a quoted example opened with %s', async start => {
            const f = fixture(), meta = '> *2026-01-02 • 42 min*';
            const example = [start, meta, start.includes('~') ? '> ~~~' : '> ```'].join('\r\n');
            f.texts.set(f.season.path, f.texts.get(f.season.path)!.replace(meta, example));
            const header = await f.drawHeader(f.show, 'tv-show', true);
            expect(header.querySelector('.library-header-primary')?.textContent).not.toMatch(/^Mark S1 E1 watched/u);
            expect(f.writes).toEqual([]);
        });
        it('keeps the guide date below a quoted fence inside a comment', async () => {
            const f = fixture(), meta = '> *2026-01-02 • 42 min*';
            f.texts.set(f.season.path, f.texts.get(f.season.path)!.replace(meta, '<!--\r\n> ~~~text\r\n-->\r\n'+meta));
            await top(f,'show');
            expect(f.writes).toEqual([]);
        });
        it.each(['fence','review','comment'] as const)('never takes an air date from the %s inside a guide', async source => {
            const f = fixture(), meta = '> *2026-01-02 • 42 min*';
            const bad = source === 'fence' ? '~~~text\r\n'+meta+'\r\n~~~' :
                source === 'review' ? '#### Review\r\n'+meta : '<!--\r\n'+meta+'\r\n-->';
            f.texts.set(f.season.path, f.texts.get(f.season.path)!.replace(meta,bad));
            const root = await f.drawHeader(f.show,'tv-show',true);
            expect(root.querySelector('.library-header-primary')?.textContent).not.toMatch(/^Mark S1 E1 watched/u);
            expect(f.writes).toEqual([]);
        });
        it.each(['title', 'IMDBId'] as const)('protects the displayed %s even when only that alias changes', async key => {
            const f = fixture();
            f.texts.set(f.show.path, f.texts.get(f.show.path)!.replace('Title: Scoped show',key+': original'));
            const {primary} = await top(f,'show');
            f.texts.set(f.show.path, f.texts.get(f.show.path)!.replace(key+': original',key+': changed'));
            primary.click();
            await vi.waitFor(() => expect(f.writes.length > 0 || /changed|reopen|available/iu.test(document.body.textContent ?? '')).toBe(true));
            expect(f.writes).toEqual([]);
        });
        it('selects the linked S02 guide by verified number in a shared series folder', async () => {
            const f = fixture(true, false, false, true), {guide, opening} = f.flatSecond();
            const model = createTvModel(f.app, {libraryRoot: () => root,
                frontmatter: file => splitMediaFrontmatter(f.texts.get(file.path)!).fm});
            const episode = opening as unknown as TFile, sibling = guide as unknown as TFile;
            expect(model.seasonOfEpisode(episode)?.path).toBe(guide.path);
            expect(model.showOf(episode)?.path).toBe(f.show.path);
            expect(model.seasonNumber(sibling)).toBe(2);
            expect((await model.episodesOf(sibling))[0]).toMatchObject({code:'S02E01', note:episode});
            expect(f.writes).toEqual([]);
        });
        type Fixture = ReturnType<typeof fixture>;
        async function top(f: Fixture, from: 'show'|'season'|'first', episode = 1) {
            const header = await f.drawHeader(f[from], from === 'first' ? 'tv-episode' : 'tv-' + from, true);
            const primary = header.querySelector<HTMLButtonElement>('.library-header-primary');
            expect(primary?.textContent, header.textContent ?? '').toBe('Mark S1 E'+episode+' watched');
            return {header, primary:primary!};
        }
        const follow = async (n = 1) => vi.waitFor(() => {
            const buttons = [...document.querySelectorAll<HTMLButtonElement>('.library-toast-action')];
            expect(buttons.map(b => b.textContent)).toEqual(['Undo', 'Review S1 E'+n]);
            return buttons[1];
        });
        it.each(['show','season','first'] as const)('offers the just-watched episode even after a %s redraw', async from => {
            const pulse = vi.spyOn(feedback, 'pulseSavedReceipt');
            const f = fixture(), {primary,header} = await top(f,from);
            primary.click();
            primary.click();
            const review = await follow();
            expect(document.querySelector('.library-tv-review')).toBeNull();
            expect(f.writes.map(w => w.path)).toEqual([f.first.path]);
            const watched = new Map(f.texts);
            const fm = splitMediaFrontmatter(watched.get(f.first.path)!).fm;
            expect(fm.Completed).toBe(true);
            expect(watched.get(f.first.path)).toContain('My authored prose.');
            header.remove();
            await top(f, 'show', 2);
            review.click(); review.click();
            const {sheet,save} = await form();
            expect(document.querySelectorAll('.library-tv-review')).toHaveLength(1);
            expect(sheet.querySelector('h3')?.textContent).toContain('First');
            expect(sheet.querySelector<HTMLInputElement>('input[type=date]')?.value).toBe(fm['Date Watched']);
            expect(f.texts).toEqual(watched);
            save();
            await vi.waitFor(() => expect(sheet.isConnected).toBe(false));
            expect(f.texts.get(f.first.path)?.replace(/\r\n/gu,'\n')).toContain(draft);
            expect(f.texts.get(f.first.path)).toContain('My authored prose.');
            expect(f.texts.get(f.season.path)).toBe(f.original.get(f.season.path));
            expect(f.writes.map(w => w.path)).toEqual([f.first.path,f.first.path]);
            await clickUndo();
            await vi.waitFor(() => expect(f.texts).toEqual(watched));
            expect(pulse.mock.calls.map(([target, kind]) => [target.ownerDocument, kind])).toEqual([[document, 'log']]); // The later review and its Undo are not new watches.
        });
        it.each([true,false])('targets a guide-only episode and keeps watch and review separate (default %s)', async useDefault => {
            const f = fixture(true, useDefault);
            f.texts.set(f.first.path,f.texts.get(f.first.path)!.replace('Code:', 'Completed: true\r\nCode:'));
            const {primary} = await top(f, 'season', 2);
            primary.click();
            const review = await follow(2), watched = new Map(f.texts);
            expect(f.writes.map(w => w.path)).toEqual([f.season.path]);
            expect(watched.get(f.season.path)).toContain('ep-2-watched:');
            review.click();
            const {sheet,save} = await form();
            expect(sheet.querySelector('h3')?.textContent).toContain('Second');
            save();
            await vi.waitFor(() => expect(sheet.isConnected).toBe(false));
            expect(f.texts.get(f.season.path)?.replace(/\r\n/gu,'\n')).toContain(draft);
            expect(f.texts.get(f.season.path)).toContain('My authored review.');
            await clickUndo();
            await vi.waitFor(() => expect(f.texts).toEqual(watched));
        });
        it('can skip review, undo once and never launch a detached action', async () => {
            const pulse = vi.spyOn(feedback, 'pulseSavedReceipt');
            const f = fixture(), {primary} = await top(f, 'show');
            primary.click();
            const review = await follow();
            f.reassign();
            await clickUndo();
            await vi.waitFor(() => expect(f.texts).toEqual(f.original));
            review.click();
            await new Promise(resolve => setTimeout(resolve,0));
            expect(document.querySelector('.library-tv-review')).toBeNull();
            expect(f.writes).toHaveLength(2);
            expect(pulse.mock.calls.map(([target, kind]) => [target.ownerDocument, kind])).toEqual([[document, 'log']]);
        });
        it.each(['reassigned','replaced','authored edit','renumbered'] as const)('refuses a stale Review action after %s', async change => {
            const f = fixture(), {primary} = await top(f, 'season');
            primary.click();
            const review = await follow();
            if(change==='reassigned')f.reassign();
            if(change==='replaced')f.files.set(f.first.path, Object.assign(Object.create(Object.getPrototypeOf(f.first)),f.first));
            if(change==='authored edit')f.texts.set(f.first.path,f.texts.get(f.first.path)!+'Authored after watch.');
            if(change==='renumbered')f.texts.set(f.season.path,f.texts.get(f.season.path)!.replace('Episode 1: First','Episode 1: Another'));
            const saved = new Map(f.texts);
            review.click();
            await vi.waitFor(() => expect(document.body.textContent).toMatch(/changed|reopen|no longer|moved|available|collection|folder/iu));
            expect(document.querySelector('.library-tv-review')).toBeNull();
            expect(f.texts).toEqual(saved);
            expect(f.writes).toHaveLength(1);
        });
        it('refuses a changed target before watch, without offering Review', async () => {
            const f = fixture(), {primary} = await top(f,'show');
            f.texts.set(f.season.path,f.texts.get(f.season.path)!.replace('Episode 1: First','Episode 1: A replacement'));
            primary.click();
            await vi.waitFor(() => expect(document.body.textContent).toMatch(/changed|reopen|could not be identified/iu));
            expect(f.writes).toEqual([]);
            expect(document.querySelector('.library-toast-action')).toBeNull();
        });
        it.each(['unknown', 'future', 'conflicting', 'invalid date', 'duplicate', 'duplicate season'] as const)('omits a one-click header watch for %s evidence', async reason => {
            const f = fixture();
            const guide = f.texts.get(f.season.path)!;
            if (reason === 'unknown') f.texts.set(f.season.path, guide.replace(body, 'No guide.\r\n').replace('Season: 1', 'Season: 1\r\nEpisodes: 3'));
            if (reason === 'conflicting' || reason === 'future' || reason === 'invalid date') {
                const when = reason === 'future' ? '2099-11-03' : reason === 'conflicting' ? '2026-01-03' : '2026-02-31';
                f.texts.set(f.first.path, f.texts.get(f.first.path)!.replace('Code:', 'Date Aired: ' + when + '\r\nCode:'));
            }
            if (reason === 'duplicate') f.texts.set(f.season.path, guide + '\r\n### Episode 1: Other First\r\n> *2026-01-02 • 42 min*\r\n');
            if (reason === 'duplicate season') f.duplicateSeason();
            const snapshot = new Map(f.texts);
            for (const from of ['show', 'season', 'first'] as const) {
                const root = await f.drawHeader(f[from], from === 'first' ? 'tv-episode' : 'tv-' + from, true);
                expect(root.querySelector('.library-header-primary')?.textContent ?? '', from).not.toMatch(/^Mark (?:S1 E1 )?watched/u);
                root.remove();
            }
            expect(f.texts).toEqual(snapshot);
            expect(f.writes).toEqual([]);
        });
        it.each(['Rating: A', 'plex_play_count: 1', 'ep-1-watched: 2026-02-01'])('honors %s in the Episode header before offering a watch', async evidence => {
            const f = fixture(), file = evidence.startsWith('ep-') ? f.season : f.first;
            f.texts.set(file.path, f.texts.get(file.path)!.replace(/Rating: .*?(\r?\n)/u, evidence + '$1'));
            const root = await f.drawHeader(f.first, 'tv-episode', true);
            expect(root.querySelector('.library-header-primary')?.textContent).toMatch(/^Review/u);
            expect(f.writes).toEqual([]);
        });
        it.each(['note', 'season', 'show', 'new sibling', 'raw date'] as const)('rejects an in-place %s change after the Show is rendered', async change => {
            const f = fixture();
            const {primary} = await top(f,'show');
            const file = change === 'show' ? f.show : change === 'season' ? f.season : f.first;
            if (change === 'new sibling') f.duplicateSeason();
            else f.texts.set(file.path, f.texts.get(file.path)!.replace('---\r\n', '---\r\n'
                + (change === 'raw date' ? 'Date Aired: 2099-12-31' : 'tmdb_id: 12345' + (change === 'note' ? '\r\nTitle: Another first' : '')) + '\r\n'));
            const snapshot = new Map(f.texts);
            primary.click();
            await vi.waitFor(() => expect(f.writes.length > 0 || /changed|reopen|available/iu.test(document.body.textContent ?? '')).toBe(true));
            expect(f.texts).toEqual(snapshot);
            expect(f.writes).toEqual([]);
            expect(document.querySelector('.library-toast-action')).toBeNull();
        });
        it('refuses a second identical episode heading inserted behind the open header', async () => {
            const f = fixture(), {primary} = await top(f, 'show');
            f.texts.set(f.season.path, f.texts.get(f.season.path)! + '\r\n### Episode 1: First\r\n> *2026-01-02 • 42 min*\r\n');
            const snapshot = new Map(f.texts);
            primary.click();
            await vi.waitFor(() => expect(document.body.textContent).toMatch(/changed|reopen|available/iu));
            expect(f.texts).toEqual(snapshot);
            expect(f.writes).toEqual([]);
            expect(document.querySelector('.library-toast-action')).toBeNull();
        });
        it('rechecks the unique season inside the watch publication callback', async () => {
            const f = fixture(), process = f.raw.vault.process, {primary} = await top(f, 'first');
            vi.spyOn(f.raw.vault,'process').mockImplementation(async (file, transform) => {
                f.duplicateSeason();
                return process(file, transform);
            });
            primary.click();
            await vi.waitFor(() => expect(document.body.textContent).toMatch(/closed|changed|reopen/iu));
            expect(f.writes).toEqual([]);
            expect(document.querySelector('.library-toast-action')).toBeNull();
        });
        it('cancels a header watch if the originating view retires just before publication', async () => {
            const f = fixture(), process = f.raw.vault.process, {header,primary} = await top(f,'season');
            vi.spyOn(f.raw.vault,'process').mockImplementation(async (file, transform) => {
                header.remove();
                return process(file,transform);
            });
            primary.click();
            await vi.waitFor(() => expect(document.body.textContent).toMatch(/closed|changed|reopen/iu));
            expect(f.texts).toEqual(f.original);
            expect(f.writes).toEqual([]);
            expect(document.querySelector('.library-toast-action')).toBeNull();
        });
        it('does not claim a review or Undo after a lost watch acknowledgement', async () => {
            const pulse = vi.spyOn(feedback, 'pulseSavedReceipt');
            const f = fixture(), process = f.raw.vault.process, {primary} = await top(f,'first');
            vi.spyOn(f.raw.vault,'process').mockImplementation(async (file, transform) => {
                await process(file,transform);
                throw new Error('Lost acknowledgement');
            });
            primary.click();
            await vi.waitFor(() => expect(document.body.textContent).toContain('could not verify the TV write'));
            expect(f.writes.map(w=>w.path)).toEqual([f.first.path]);
            expect(document.querySelector('.library-toast-action')).toBeNull();
            expect(pulse).not.toHaveBeenCalled();
        });
        it('honors a page refresh caused by a successful write', async () => {
            const f=fixture(), process=f.raw.vault.process, {primary,header}=await top(f,'first');
            vi.spyOn(f.raw.vault,'process').mockImplementation(async (file,transform) => {
                const saved = await process(file,transform);
                header.remove();
                return saved;
            });
            primary.click();
            const review = await follow();
            expect(f.writes.map(w=>w.path)).toEqual([f.first.path]);
            review.click();
            const {sheet} = await form();
            expect(sheet.querySelector('h3')?.textContent).toContain('First');
            expect(f.writes).toHaveLength(1);
        });
        it('keeps a fresh watch without offering to review after a row unwatch or a whole-season watch', async () => {
            const f=fixture();
            const {closed}=await f.open();
            f.submit(); await closed;
            expect([...document.querySelectorAll('.library-toast-action')].map(b=>b.textContent)).toEqual(['Undo']);
            await f.bridge.actions({} as never,f.first as unknown as TFile).tv('unwatched',f.first as unknown as TFile);
            expect([...document.querySelectorAll('.library-toast-action')].map(b=>b.textContent)).toEqual(['Undo']);
        });
    });
    describe('transferring a season’s only authored review into an existing Episode', () => {
        const words = ['The harbour at dusk.  ', 'A hard break.', '', '~~~md', '#### Review',
            'This example belongs to my review.', '~~~', '', 'I kept the [[original link|printed title]].'].join('\r\n');
        const shown = words.replaceAll('\r\n', '\n');
        async function inherited(useDefault = false) {
            const f = fixture(true, useDefault);
            const path = f.season.path, before = f.original.get(path)!;
            const block = '#### Review\r\n- **Rating:** B+\r\n- **Date Watched:** 2026-01-04\r\n\r\n' + words + '\r\n\r\n';
            const prior = before.replace('### Episode 2:', block + '### Episode 2:');
            f.original.set(path, prior);
            f.texts.set(path, prior);
            expect([...f.texts.values()].filter(text => text.includes(words))).toEqual([prior]);
            expect(f.original.get(f.first.path)).not.toContain('## Review');
            const editor = await open(f, 1);
            expect(editor.prose.value).toBe(shown);
            expect(f.writes).toEqual([]);
            const paths = () => f.writes.map(w => w.path);
            const failure = async () => {
                const error = editor.sheet.querySelector<HTMLElement>('.library-finish-error')!;
                await vi.waitFor(() => expect(error.textContent).toBeTruthy());
                expect(editor.sheet.isConnected).toBe(true);
                expect(editor.prose.value).toBe(shown);
                return error.textContent!;
            };
            return {...f, ...editor, paths, failure, retired: before};
        }

        async function interrupted(mode: 'lost' | 'unreadable' | 'wrong reply') {
            const f = await inherited(mode === 'unreadable'), process = f.raw.vault.process;
            const read = f.readBinary.getMockImplementation()!;
            let blocked = false, interruptedOnce = false;
            let published: Map<string, string> | undefined;
            f.readBinary.mockImplementation(async item => {
                if (blocked && item === f.season) throw Error('Season temporarily unreadable');
                return read(item);
            });
            vi.spyOn(f.raw.vault, 'process').mockImplementation(async (file, transform) => {
                const saved = await process(file, transform);
                if (file !== f.season || interruptedOnce) return saved;
                interruptedOnce = true;
                published = new Map(f.texts);
                blocked = mode === 'unreadable';
                if (mode === 'wrong reply') return f.original.get(file.path)!;
                throw Error('Season acknowledgement lost');
            });
            f.save(shown);
            const message = await f.failure();
            expect(published?.get(f.season.path)).toBe(f.retired);
            expect(published?.get(f.first.path)).toContain('## Review\r\n' + words + '\r\n');
            // Neither the unacknowledged Season nor the only remaining prose may be overwritten automatically.
            expect(f.paths()).toEqual([f.first.path, f.season.path]);
            expect(f.texts).toEqual(published);
            expect(message).toContain(f.season.path);
            const actions = [...document.querySelectorAll<HTMLButtonElement>('.library-toast-action')];
            expect(actions.map(button => button.textContent)).toEqual(['Retry recovery']);
            return {...f, retry: actions[0], readable: () => {blocked = false;}};
        }

        it('rereads the Episode before retiring prose if a competing save erased it before acknowledgement', async () => {
            const f = await inherited(), process = f.raw.vault.process;
            let erased = false;
            f.raw.vault.process = async (file, transform) => {
                const saved = await process(file, transform);
                if (file === f.first && !erased) {
                    // Valid receipt, same handle and unchanged stamp. Only a raw read can see this intervening save.
                    erased = true;
                    f.texts.set(file.path, f.original.get(file.path)!);
                }
                return saved;
            };
            f.save(shown);
            await f.failure();
            expect(erased).toBe(true);
            expect(f.writes[0].content).toContain(words);
            expect(f.paths()).toEqual([f.first.path]);
            expect(f.texts).toEqual(f.original);
        });

        it.each(['mtime', 'size', 'ctime', 'resaved', 'replacement'] as const)(
            'keeps the guide and never reverses an Episode changed at the Season callback (%s)', async change => {
                const f = await inherited(), process = f.raw.vault.process;
                let intervening: Map<string, string> | undefined;
                f.raw.vault.process = async (file, transform) => process(file, current => {
                    if (file === f.season && !intervening) {
                        const peer = f.first, text = f.texts.get(peer.path)!;
                        if (change === 'replacement') f.addFile(peer.path, text);
                        else if (change === 'resaved') peer.stat.mtime++; // Another save of identical bytes.
                        else {
                            // Change only one field in place. The mtime and ctime cases keep the byte count too.
                            const changed = change === 'size' ? text + '!' : text.replace('harbour', 'village');
                            f.texts.set(peer.path, changed);
                            peer.stat[change]++;
                        }
                        intervening = new Map(f.texts);
                    }
                    return transform(current);
                });
                f.save(shown);
                await vi.waitFor(() => expect(!f.sheet.isConnected || f.sheet.querySelector('.library-finish-error')?.textContent).toBeTruthy());
                expect(intervening?.get(f.first.path)).toContain('## Review');
                expect(f.paths()).toEqual([f.first.path]);
                expect(f.texts).toEqual(intervening);
                expect(f.texts.get(f.season.path)).toBe(f.original.get(f.season.path));
                await f.failure();
            },
        );

        it('accepts fresh file stamps produced by Library’s own acknowledged writes in either direction', async () => {
            const f = await inherited(), process = f.raw.vault.process;
            f.raw.vault.process = async (file, transform) => {
                const saved = await process(file, transform);
                file.stat.mtime++;
                file.stat.size = new TextEncoder().encode(saved).length;
                return saved;
            };
            f.save(shown);
            await vi.waitFor(() => expect(f.sheet.isConnected).toBe(false));
            expect(f.texts.get(f.first.path)).toContain(words);
            expect(f.texts.get(f.season.path)).toBe(f.retired);
            await clickUndo();
            await vi.waitFor(() => expect(f.texts).toEqual(f.original));
            expect(f.paths()).toEqual([f.first.path, f.season.path, f.season.path, f.first.path]);
        });

        async function readyToReverse(action: 'Undo' | 'Retry recovery') {
            if (action === 'Retry recovery') {
                const f = await interrupted('lost');
                return {...f, run: () => f.retry.click()};
            }
            const f = await inherited();
            f.save(shown);
            await vi.waitFor(() => expect(f.sheet.isConnected).toBe(false));
            expect(f.paths()).toEqual([f.first.path, f.season.path]);
            return {...f, run: clickUndo};
        }

        it.each(['Undo', 'Retry recovery'] as const)(
            '%s retains the Episode if the restored Season loses the prose at the Episode callback', async action => {
                const f = await readyToReverse(action), process = f.raw.vault.process;
                let intervening: Map<string, string> | undefined;
                f.raw.vault.process = async (file, transform) => process(file, current => {
                    if (file === f.first && !intervening) {
                        f.texts.set(f.season.path, f.retired);
                        f.season.stat.mtime++;
                        intervening = new Map(f.texts);
                    }
                    return transform(current);
                });
                await f.run();
                await vi.waitFor(() => expect(f.writes.length > 3 || document.querySelector('.library-toast.is-failed')).toBeTruthy());
                expect(f.writes[2].content).toBe(f.original.get(f.season.path));
                expect(intervening?.get(f.first.path)).toContain(words);
                expect(f.paths()).toEqual([f.first.path, f.season.path, f.season.path]);
                expect(f.texts).toEqual(intervening);
                expect(document.querySelector('.library-toast.is-failed')).toBeTruthy();
            },
        );

        it.each(['Undo', 'Retry recovery'] as const)(
            '%s completes after a lost Season restoration reply when raw bytes verify the offered preimage', async action => {
                const f = await readyToReverse(action), process = f.raw.vault.process;
                let lost = false;
                f.raw.vault.process = async (file, transform) => {
                    const saved = await process(file, transform);
                    if (file === f.season && !lost) {
                        lost = true;
                        throw Error('Season restoration reply lost');
                    }
                    return saved;
                };
                await f.run();
                await vi.waitFor(() => expect(f.writes.length > 3 || document.querySelector('.library-toast.is-failed')).toBeTruthy());
                expect(lost).toBe(true);
                expect(f.writes[2].content).toBe(f.original.get(f.season.path));
                expect(f.paths()).toEqual([f.first.path, f.season.path, f.season.path, f.first.path]);
                expect(f.texts).toEqual(f.original);
            },
        );

        it.each(['Undo', 'Retry recovery'] as const)(
            '%s keeps both copies and a retry while the lost Season restoration reply cannot be verified', async action => {
                const f = await readyToReverse(action), process = f.raw.vault.process;
                const read = f.readBinary.getMockImplementation()!;
                let blocked = false;
                f.readBinary.mockImplementation(async file => {
                    if (blocked && file === f.season) throw Error('Season restoration unreadable');
                    return read(file);
                });
                f.raw.vault.process = async (file, transform) => {
                    const saved = await process(file, transform);
                    if (file === f.season) {
                        blocked = true;
                        throw Error('Season restoration reply lost');
                    }
                    return saved;
                };
                await f.run();
                await vi.waitFor(() => expect(document.querySelector('.library-toast.is-failed')).toBeTruthy());
                expect(blocked).toBe(true);
                expect(f.paths()).toEqual([f.first.path, f.season.path, f.season.path]);
                expect(f.texts.get(f.season.path)).toBe(f.original.get(f.season.path));
                expect(f.texts.get(f.first.path)).toContain(words);
                const retry = document.querySelector<HTMLButtonElement>('.library-toast-action')!;
                expect(retry.textContent).toBe(action);
                blocked = false;
                retry.click();
                await vi.waitFor(() => expect(f.texts).toEqual(f.original));
                expect(f.paths()).toEqual([f.first.path, f.season.path, f.season.path, f.first.path]);
            },
        );


        it('moves exactly the inherited prose once and Undoes the complete group in safe order', async () => {
            const f = await inherited();
            f.save(shown);
            await vi.waitFor(() => expect(f.sheet.isConnected).toBe(false));
            expect(f.paths()).toEqual([f.first.path, f.season.path]);
            expect(f.texts.get(f.season.path)).toBe(f.retired);
            expect(f.texts.get(f.first.path)).toContain('## Review\r\n' + words + '\r\n');
            expect([...f.texts.values()].filter(text => text.includes(words))).toHaveLength(1);
            await clickUndo();
            await vi.waitFor(() => expect(f.texts).toEqual(f.original));
            expect(f.paths()).toEqual([f.first.path, f.season.path, f.season.path, f.first.path]);
        });

        it.each(['lost', 'unreadable', 'wrong reply'] as const)('retains the sole copy after a %s Season reply until explicit recovery', async mode => {
            const f = await interrupted(mode);
            f.readable();
            f.retry.click();
            await vi.waitFor(() => expect(f.texts).toEqual(f.original));
            expect(f.paths()).toEqual([f.first.path, f.season.path, f.season.path, f.first.path]);
            expect(f.writes[2].content).toBe(f.original.get(f.season.path));
            expect(f.writes[3].content).toBe(f.original.get(f.first.path));
        });

        it.each(['first', 'season'] as const)('checks both images before recovery if the %s note was edited', async owner => {
            const f = await interrupted('lost'), file = f[owner];
            f.texts.set(file.path, f.texts.get(file.path)! + '\r\nA later edit.\r\n');
            const current = new Map(f.texts);
            f.retry.click();
            await vi.waitFor(() => expect(document.querySelector('.library-toast.is-failed')).toBeTruthy());
            expect(f.paths()).toEqual([f.first.path, f.season.path]);
            expect(f.texts).toEqual(current);
            expect(f.texts.get(f.first.path)).toContain(words);
        });

        it.each(['first', 'season'] as const)('refuses a byte-identical %s replacement at explicit recovery', async owner => {
            const f = await interrupted('lost'), file = f[owner], current = new Map(f.texts);
            f.addFile(file.path, current.get(file.path)!);
            f.retry.click();
            await vi.waitFor(() => expect(document.querySelector('.library-toast.is-failed')).toBeTruthy());
            expect(f.paths()).toEqual([f.first.path, f.season.path]);
            expect(f.texts).toEqual(current);
        });

        it('retains the Episode when the Season stays unreadable during an explicit retry', async () => {
            const f = await interrupted('unreadable'), current = new Map(f.texts);
            f.retry.click();
            await vi.waitFor(() => expect(document.querySelector('.library-toast.is-failed')).toBeTruthy());
            expect(f.paths()).toEqual([f.first.path, f.season.path]);
            expect(f.texts).toEqual(current);
            f.readable();
            const retry = document.querySelector<HTMLButtonElement>('.library-toast-action')!;
            expect(retry.textContent).toBe('Retry recovery');
            retry.click();
            await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        });

        it('rolls back the acknowledged Episode when refusal leaves all original Season bytes in place', async () => {
            const f = await inherited(), process = f.raw.vault.process;
            vi.spyOn(f.raw.vault, 'process').mockImplementation(async (file, transform) => {
                if (file !== f.season) return process(file, transform);
                const proposed = transform(f.texts.get(file.path)!);
                if (proposed !== f.retired) throw Error('Unexpected Season proposal');
                throw Error('Season refused before committing');
            });
            f.save(shown);
            expect(await f.failure()).toContain('Season refused before committing');
            expect(f.paths()).toEqual([f.first.path, f.first.path]);
            expect(f.writes[0].content).toContain(words);
            expect(f.texts).toEqual(f.original);
            expect(document.querySelector('.library-toast-action')).toBeNull();
        });

        it.each(['first', 'season'] as const)('refuses the transfer if the %s owner changes while the sheet is open', async owner => {
            const f = await inherited(), file = f[owner];
            f.texts.set(file.path, f.texts.get(file.path)! + '\r\nEdited while open.\r\n');
            const current = new Map(f.texts);
            f.save(shown);
            await f.failure();
            expect(f.writes).toEqual([]);
            expect(f.texts).toEqual(current);
            expect(document.querySelector('.library-toast-action')).toBeNull();
        });
    });


    describe('Review ownership and personal Markdown', () => {
        it.each(['picker','row'])('does not save an inline review after a new episode acquires it through the default %s', async source => {
            const f = fixture(true, true);
            if (source === 'picker') {
                const grid = await f.drawSeasonGrid();
                grid.querySelector<HTMLButtonElement>('.library-season-review')!.click();
                await vi.waitFor(() => expect(document.querySelector('.library-tv-episode-picker')).toBeTruthy());
                const rows = [...document.querySelectorAll<HTMLButtonElement>('.library-tv-episode-picker button')];
                rows.find(el => /Second|Episode 2/u.test(el.textContent ?? ''))!.click();
            } else await open(f, 2);
            const {sheet,prose,save} = await form();
            const path = f.first.path.replace('S01E01','S01E02');
            const replacement = f.addFile(path, f.original.get(f.first.path)!.replace('S01E01','S01E02'));
            (f.files.get(path.slice(0,path.lastIndexOf('/'))) as TFolder).children.push(replacement);
            const before = new Map(f.texts);
            save();
            await vi.waitFor(() => expect(sheet.querySelector('.library-finish-error')?.textContent || f.writes.length).toBeTruthy());
            expect(f.writes).toEqual([]);
            expect(f.texts).toEqual(before);
            expect(sheet.isConnected).toBe(true);
            expect(prose.value).toBe(draft);
        });
        it.each([' <!-- personal -->', ' (my own viewing)', '\r\n- **Date Watched:** 2026-01-11'])('protects authored or conflicting dates %j', async suffix => {
            const f = fixture(true,false,true);
            const text = f.original.get(f.season.path)!.replace('2026-01-10','2026-01-10'+suffix);
            f.texts.set(f.season.path,text);
            (await f.row(2)).querySelector<HTMLButtonElement>('.library-ep-review')!.click();
            await vi.waitFor(() => expect(document.querySelector('.library-tv-review') || document.body.textContent?.match(/needs review|check the note/iu)).toBeTruthy());
            expect(document.querySelector('.library-tv-review')).toBeNull();
            expect(f.texts.get(f.season.path)).toBe(text);
            expect(f.writes).toEqual([]);
        });
        it('refuses contradictory nested filename and episode identity', async () => {
            const f = fixture();
            const text = f.original.get(f.first.path)!.replace('Code: S01E01','Code: S01E02\r\nEpisode Number: 2');
            f.original.set(f.first.path,text); f.texts.set(f.first.path,text);
            const target = f.first as unknown as TFile;
            await expect(f.bridge.actions({} as never, target).tv('review',target)).rejects.toThrow(/changed|collection|episode/iu);
            expect(document.querySelector('.library-tv-review')).toBeNull();
            expect(f.writes).toEqual([]);
        });
        it('keeps an existing lowercase grade with a typographic minus through a prose-only save', async () => {
            const f = fixture(), path = f.first.path;
            const text = f.original.get(path)!.replace('Rating: ""','rating: A−');
            f.original.set(path,text); f.texts.set(path,text);
            const {sheet,prose} = await open(f,1);
            expect(sheet.querySelector('select')!.value).toBe('A-');
            prose.value = draft; prose.dispatchEvent(new Event('input'));
            sheet.querySelector<HTMLButtonElement>('.mod-cta')!.click();
            await vi.waitFor(() => expect(sheet.isConnected).toBe(false));
            expect(f.texts.get(path)).toContain('rating: A− # keep');
            expect(f.texts.get(path)).toContain('My second paragraph.');
            await clickUndo();
            await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        });
        it.each([1,2])('retains the exact indentation and hard breaks of an unchanged review for episode %i', async n => {
            const f = fixture(true,false,true), path = n === 1 ? f.first.path : f.season.path;
            const own = '    My code block  \r\n    Another line.\r\n\r\nA hard break.  ';
            const prior = f.original.get(path)!;
            const content = n === 1 ? prior + '## Review\r\n\r\n'+own+'\r\n\r\n## End\r\nKeep.\r\n'
                : prior.replace('My review prose.',own);
            f.original.set(path,content); f.texts.set(path,content);
            const {sheet} = await open(f,n);
            const input = sheet.querySelector<HTMLInputElement>('input[type=date]')!;
            input.value = '2026-02-14'; input.dispatchEvent(new Event('input'));
            sheet.querySelector<HTMLButtonElement>('.mod-cta')!.click();
            await vi.waitFor(() => expect(sheet.isConnected).toBe(false));
            expect(f.texts.get(path)).toContain(own);
            expect(f.texts.get(path)).toContain('2026-02-14');
            await clickUndo();
            await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        });
        it('conserves Markdown after a generated date, including examples of the placeholder', async () => {
            const f = fixture(true, true, true);
            const path = f.season.path, prior = 'Authored.\r\n\r\n_No written review yet._\r\n\r\nI wrote this sentence myself.';
            const body = f.original.get(path)!.replace('My review prose.',prior);
            f.original.set(path,body); f.texts.set(path,body);
            const {sheet,prose} = await open(f,2);
            expect(prose.value).toBe(prior.replaceAll('\r\n','\n'));
            const input = sheet.querySelector<HTMLInputElement>('input[type=date]')!;
            input.value = '2026-02-14'; input.dispatchEvent(new Event('input'));
            sheet.querySelector<HTMLButtonElement>('.mod-cta')!.click();
            await vi.waitFor(() => expect(sheet.isConnected).toBe(false));
            expect(f.texts.get(path)).toContain(prior);
            expect(f.texts.get(path)).toContain('2026-02-14');
            await clickUndo();
            await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        });
        it.each([1,2])('opens only one review on repeated clicks for episode %i', async n => {
            const f = fixture(), row = await f.row(n);
            const review = row.querySelector<HTMLButtonElement>('.library-ep-review')!;
            review.click(); review.click();
            await form();
            expect(document.querySelectorAll('.library-tv-review')).toHaveLength(1);
        });
        it.each(['note','guide','season'])('does not open from a retired %s control', async kind => {
            const f = fixture();
            const root = kind === 'season' ? await f.drawSeasonGrid() : await f.row(kind === 'note' ? 1 : 2);
            const control = root.querySelector<HTMLButtonElement>('.library-ep-review,.library-season-review')!;
            control.click(); root.remove();
            await new Promise(resolve => setTimeout(resolve, 25));
            expect(document.querySelector('.library-tv-review,.library-tv-episode-picker')).toBeNull();
            expect(f.writes).toEqual([]);
        });
        it('limits the extra Show Review action to folders that allow an unbound next episode', () => {
            const f = fixture(), target = f.show as unknown as TFile;
            const actions = f.bridge.actions({} as never, target);
            expect(actions.supports?.('tv:review-next','tv-show')).toBe(false);
            expect(actions.supports?.('tv:review-next','tv-show',true)).toBe(true);
            expect(actions.supports?.('tv:continue','tv-show')).toBe(true);
        });
    });
    for (const [route, enabled, useDefault] of [['selected', true, false], ['default', true, true], ['legacy', false, true]] as const) {
        it.each([1, 2])(route + ' episode %i keeps the grade in properties until a real review, with exact Undo', async n => {
            const f = fixture(enabled, useDefault), path = n === 1 ? f.first.path : f.season.path;
            const first = await open(f, n);
            expect(f.writes).toHaveLength(0);
            first.save('   ');
            await vi.waitFor(() => expect(first.sheet.isConnected).toBe(false));
            const graded = new Map(f.texts), {fm, body} = splitMediaFrontmatter(graded.get(path)!);
            expect(body).toBe(splitMediaFrontmatter(f.original.get(path)!).body);
            expect(fm).toMatchObject(n === 1 ? {Rating: 'A-', 'Date Watched': '2026-01-18'}
                : {'ep-2-rating': 'A-', 'ep-2-watched': '2026-01-18'});
            expect(f.writes.map(w => w.path)).toEqual([path]);
            const next = await open(f, n);
            expect(next.prose.value).toBe('');
            next.save();
            await vi.waitFor(() => expect(next.sheet.isConnected).toBe(false));
            const after = f.texts.get(path)!;
            expect(after.match(/^#{2,4} Review$/gmu)).toEqual([n === 1 ? '## Review' : '#### Review']);
            expect(after).not.toContain('## Notes');
            expect(after).not.toMatch(/(?<!\r)\n/u);
            expect(f.writes.map(w => w.path)).toEqual([path, path]);
            expect((await open(f, n)).prose.value).toBe(draft);
            await clickUndo();
            await vi.waitFor(() => expect(f.texts).toEqual(graded));
        });
    }
    it.each([1, 2])('edits episode %i, reloads its own full review and undoes only that note', async n => {
        const f = fixture(), path = n === 1 ? f.first.path : f.season.path;
        const {sheet, save} = await open(f, n);
        expect(sheet.querySelector('h3')?.textContent).toContain(n === 1 ? 'First' : 'Second');
        expect(sheet.textContent).toContain('Scoped show');
        expect(sheet.textContent).not.toContain('Wrong collection');
        save();
        await vi.waitFor(() => expect(sheet.isConnected).toBe(false));
        const after = f.texts.get(path)!;
        expect(after).toContain(draft.replaceAll('\n','\r\n'));
        expect(after).toContain('2026-01-18');
        expect(after).toContain(n === 1 ? 'My authored prose.' : 'My authored review.');
        expect(after.startsWith('\uFEFF---\r\n')).toBe(true);
        expect([...f.texts.keys()].filter(k => f.texts.get(k) !== f.original.get(k))).toEqual([path]);
        const reopened = await open(f,n);
        expect(reopened.prose.value).toBe(draft);
        f.reassign();
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });
    it('lets a Season card choose an episode without completing the season', async () => {
        const f = fixture(), grid = await f.drawSeasonGrid();
        const button = grid.querySelector<HTMLButtonElement>('.library-season-review');
        expect(button).toBeTruthy();
        button!.click();
        await vi.waitFor(() => expect(document.querySelector('.library-tv-episode-picker')).toBeTruthy());
        const rows = [...document.querySelectorAll<HTMLButtonElement>('.library-tv-episode-picker button')];
        const item = rows.find(el => el.textContent?.includes('Second'));
        expect(item).toBeTruthy();
        item!.click();
        const {sheet,save}=await form();
        expect(sheet.querySelector('h3')?.textContent).toContain('Second');
        save();
        await vi.waitFor(() => expect(sheet.isConnected).toBe(false));
        expect(f.texts.get(f.season.path)).toContain('Status: Watching');
        expect(f.texts.get(f.season.path)).toContain('Belongs to this episode.');
        expect(f.texts.get(f.first.path)).toBe(f.original.get(f.first.path));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });
    it.each(['guide','episode','root','changed selection','replacement'])('keeps the open draft when the %s changes', async reason => {
        const f = fixture(), {sheet,prose,save}=await open(f,1);
        if (reason === 'root') f.replaceRoot();
        if (reason === 'changed selection') f.reassign();
        if (reason === 'replacement') f.addFile(f.first.path, f.original.get(f.first.path)!);
        if (reason === 'guide' || reason === 'episode') {
            const path = reason === 'guide' ? f.season.path : f.first.path;
            f.texts.set(path, f.texts.get(path)! + 'Newer prose');
        }
        const saved = new Map(f.texts);
        save();
        await vi.waitFor(() => expect(sheet.querySelector('.library-finish-error')?.textContent).toBeTruthy());
        expect(prose.value).toBe(draft);
        expect(sheet.isConnected).toBe(true);
        expect(f.texts).toEqual(saved);
        expect(f.writes).toEqual([]);
    });
    it('refuses an old episode row when another title takes the same number', async () => {
        const f = fixture(), row = await f.row(2);
        f.texts.set(f.season.path, f.original.get(f.season.path)!.replace('Episode 2: Second','Episode 2: Replacement'));
        row.querySelector<HTMLButtonElement>('.library-ep-review')!.click();
        await vi.waitFor(() => expect(document.body.textContent).toMatch(/changed|reopen|could not be identified/iu));
        expect(document.querySelector('.library-tv-review')).toBeNull();
        expect(f.writes).toEqual([]);
    });
    it('uses the current spellings on Review and restores comments and aliases on Undo', async () => {
        const f = fixture(), path = f.first.path;
        const original = f.original.get(path)!.replace('Rating: ""','favorite: true # mine\r\nrating: B');
        f.original.set(path, original); f.texts.set(path, original);
        const {sheet,save} = await open(f,1);
        save();
        await vi.waitFor(() => expect(sheet.isConnected).toBe(false));
        const after = f.texts.get(path)!;
        expect(after).toContain('favorite: true # mine');
        expect(after).toContain('rating: A- # keep');
        expect(after).not.toMatch(/^(?:Rating|Favorite):/mu);
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });
    it('binds the named Review smart button to the original next aired episode', async () => {
        const f = fixture(), header = await f.drawHeader(f.season, 'tv-season');
        const primary = header.querySelector<HTMLButtonElement>('.library-header-primary');
        expect(primary?.textContent).toContain('Review S1 E1');
        primary!.click();
        const {sheet} = await form();
        expect(sheet.querySelector('h3')?.textContent).toContain('First');
        expect(f.writes).toEqual([]);
    });
});

describe('scoped TV logging', () => {
    it('saves and Undoes the aired episodes of a flat series using both supported parent fields', async () => {
        const f = fixture(true, false, false, true);
        const series = `[[${root}/Fixture.md|A printed alias]]`;
        f.texts.set(f.first.path, f.texts.get(f.first.path)!.replace('Code:', `Show: "${series}"\r\nSeason: 1\r\nCode:`));
        const original = new Map(f.texts);
        const all = vi.spyOn(f.raw.vault, 'getMarkdownFiles');
        const {closed} = await f.open();
        f.submit();
        const undo = await closed as () => Promise<void>;
        expect(f.writes.map(write => write.path)).toEqual([f.season.path, f.first.path]);
        expect(splitMediaFrontmatter(f.texts.get(f.first.path)!).fm).toMatchObject({Completed: true, Show: series});
        expect(f.texts.get(f.airedLater.path)).toBe(original.get(f.airedLater.path));
        expect(all).not.toHaveBeenCalled();
        f.reassign();
        await undo();
        expect(f.texts).toEqual(original);
    });

    it.each([
        ['no link', ''],
        ['two links', `Series: ["[[${root}/Fixture]]", "[[Other]]"]`],
        ['unresolved short', 'Series: "[[Fixture]]"'],
        ['disagreement', `Show: "[[${root}/Fixture]]"\nSeries: "[[Other]]"`],
        ['invalid season', `Series: "[[${root}/Fixture]]"\nSeason: "[[Other]]"`],
        ['different season and guide code', `Series: "[[${root}/Fixture]]"\nSeason: 2`],
        ['different episode and guide code', `Series: "[[${root}/Fixture]]"\nEpisode Number: 2`],
        ['malformed link', `Show: "[[${root}/Fixture"`],
    ])('refuses flat episode evidence with %s on current bytes, despite the old cached series', async (_, fields) => {
        const f = fixture(true, false, false, true);
        f.texts.set(f.first.path, f.original.get(f.first.path)!.replace(/^Series: .+$/mu, fields));
        await expect(f.actions.tv('season-watched', f.season as unknown as TFile)).rejects.toThrow(/TV/u);
        expect(f.writes).toEqual([]);
        expect(document.querySelector('.library-tv-native')).toBeNull();
    });

    it('checks an episode’s Series on the direct watch and inherited-grade paths', async () => {
        const f = fixture(true, false, true, true);
        f.texts.set(f.first.path, f.original.get(f.first.path)!.replace(root + '/Fixture|', root + '/Other|'));
        f.texts.set(f.season.path, f.original.get(f.season.path)!.replace('ep-2-rating:', 'ep-1-rating:'));
        const file = f.first as unknown as TFile;
        const actions = f.bridge.actions({} as never, file);
        await expect(actions.tv('watched', file)).rejects.toThrow(/TV/u);
        await expect(actions.rate(file, undefined)).rejects.toThrow(/TV/u);
        expect(f.writes).toEqual([]);
    });

    it('refuses stale flat episode controls after its Series changes but its code stays the same', async () => {
        const f = fixture(true, false, false, true), file = f.first as unknown as TFile;
        const actions = f.bridge.actions({} as never, file);
        f.texts.set(f.first.path, f.original.get(f.first.path)!.replace('/Fixture|', '/Other|'));
        await expect(actions.favorite(file, true)).rejects.toThrow(/TV/u);
        await expect(actions.rate(file, 'A')).rejects.toThrow(/TV/u);
        expect(f.writes).toEqual([]);
    });

    it.each(['episode', 'season', 'series'] as const)('checks the flat %s again at rendered confirmation', async changed => {
        const f = fixture(true, false, false, true);
        await f.open();
        const target = changed === 'episode' ? f.first : changed === 'season' ? f.season : f.show;
        f.texts.set(target.path, f.original.get(target.path)!.replace('Series: true', 'Type: book').replace('/Fixture|', '/Other|'));
        const current = new Map(f.texts);
        f.submit();
        await f.error(target.path);
        expect(f.texts).toEqual(current);
        expect(f.writes).toEqual([]);
    });

    it('does not let an aired guide row authorize another series through a stale cache', async () => {
        const f = fixture(true, false, false, true);
        const wrong = f.original.get(f.first.path)!.replace(root + '/Fixture|', root + '/Other|');
        f.texts.set(f.first.path, wrong);
        const before = new Map(f.texts);
        const result = f.actions.tv('season-mark', f.season as unknown as TFile).catch((error: unknown) => error);
        let refused = false;
        void result.then(value => {refused = value instanceof Error;});
        await vi.waitFor(() => expect(refused || !!document.querySelector('.library-tv-native')).toBe(true));
        if (!refused) f.submit();
        const outcome = await result;
        expect.soft(f.writes.map(write => write.path)).toEqual([]);
        expect.soft(f.texts.get(f.first.path)).toBe(wrong);
        expect(outcome).toBeInstanceOf(Error);
        expect(f.texts).toEqual(before);
        expect(document.querySelector('.library-toast-action')).toBeNull();
    });

    it.each(['More', 'header', 'card'])('opens one cancellable season sheet from %s without a write', async route => {
        const f = fixture(true, true);
        if (route === 'card') {
            const grid = await f.drawSeasonGrid();
            grid.querySelector<HTMLButtonElement>('.library-season-check')!.click();
        } else {
            if (route === 'header') {
                const text = f.texts.get(f.season.path)!.replaceAll('Watching', 'Abandoned');
                f.original.set(f.season.path, text);
                f.texts.set(f.season.path, text);
            }
            const header = await f.drawHeader(f.season, 'tv-season');
            if (route === 'More') header.querySelector<HTMLButtonElement>('.library-header-more')!.click();
            const control = route === 'header' ? header.querySelector<HTMLButtonElement>('.library-header-primary')
                : [...document.querySelectorAll<HTMLButtonElement>('.fixture-menu button')].find(b => b.textContent === 'Mark season watched…');
            expect(control?.textContent).toBe('Mark season watched…');
            control!.click();
        }
        await vi.waitFor(() => expect(document.querySelectorAll('.library-tv-native')).toHaveLength(1));
        expect(document.body.textContent).toContain('2 remaining episodes');
        expect(f.writes).toEqual([]);
        [...document.querySelectorAll<HTMLButtonElement>('.library-tv-native button')].find(b => b.textContent === 'Cancel')!.click();
        await vi.waitFor(() => expect(document.querySelector('.library-tv-native')).toBeNull());
        expect(f.texts).toEqual(f.original);
    });

    it('keeps a changed season draft on Cancel until explicit discard', async () => {
        const f = fixture();
        const {closed} = await f.open();
        const grade = document.querySelector<HTMLSelectElement>('.library-tv-native select')!;
        grade.value = 'A-';
        grade.dispatchEvent(new Event('change'));
        const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent === label)!;
        button('Cancel').click();
        button('Keep editing').click();
        await Promise.resolve();
        expect(grade.isConnected && grade.value).toBe('A-');
        expect(f.writes).toEqual([]);
        button('Cancel').click();
        button('Discard changes').click();
        await closed;
        expect(f.texts).toEqual(f.original);
    });

    it.each(['season-mark', 'season-watched'])('requires confirmation for %s and rejects an early or future finish', async route => {
        const f = fixture();
        const closed = f.actions.tv(route, f.season as unknown as TFile);
        await vi.waitFor(() => expect(document.querySelector('.library-tv-native')).toBeTruthy());
        const dialog = document.querySelector('.library-tv-native')!;
        expect(dialog.textContent).toContain('2 remaining episodes');
        const [start, finish] = dialog.querySelectorAll<HTMLInputElement>('input[type=date]');
        expect([start.value, finish.value]).toEqual(['2026-01-02', '2026-01-09']);
        expect(dialog.querySelector('select')!.value).toBe('B');
        const error = dialog.querySelector('.library-finish-error[role="status"]')!;
        for (const [value, message] of [
            ['2026-01-01', 'Finished can’t be before Started'],
            ['2026-01-03', 'Choose 9 Jan 2026 or later to include all remaining aired episodes.'],
            ['2099-01-03', 'Choose today or an earlier finish date.'],
        ]) {
            finish.value = value;
            finish.dispatchEvent(new Event('input'));
            expect(error.textContent).toBe(message);
            const save = dialog.querySelector<HTMLButtonElement>('.mod-cta')!;
            expect(save.disabled).toBe(true);
            save.click();
            expect(f.writes).toEqual([]);
        }
        finish.value = '2026-01-09';
        finish.dispatchEvent(new Event('input'));
        [...dialog.querySelectorAll('button')].find(b => b.textContent === 'Cancel')!.click();
        await closed;
        expect(f.texts).toEqual(f.original);
    });

    it.each(['Started: 2026-01-01\r\nseason-started: 2026-01-02', 'FinishedWatching: 2026-01-12\r\nDate Completed: 2026-01-13'])('rejects conflicting unchanged date aliases %s', async fields => {
        const f = fixture();
        f.texts.set(f.season.path, f.original.get(f.season.path)!.replace('Rating: B', fields + '\r\nRating: B'));
        const before = new Map(f.texts);
        await f.open();
        document.querySelector<HTMLButtonElement>('.library-tv-native .mod-cta')!.click();
        await vi.waitFor(() => expect(document.body.textContent).toContain('conflicting TV dates'));
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(before);
    });

    it.each([false, true])('keeps watched episode evidence and established finish spellings (mirrored %s)', async mirrored => {
        const f = fixture();
        const extra = mirrored ? 'Date Completed: 2026-01-10\r\n' : '';
        f.texts.set(f.season.path, f.original.get(f.season.path)!.replace('Rating: B', extra + 'FinishedWatching: 2026-01-10\r\nRating: B'));
        f.texts.set(f.first.path, f.original.get(f.first.path)!.replace('Rating: ""', 'Date Watched: 2026-01-04\r\nRating: A') + '\r\n## Review\r\nKeep these words.');
        const before = new Map(f.texts);
        const {closed} = await f.open();
        expect(document.body.textContent).toContain('1 remaining episode');
        f.submit();
        const undo = await closed as () => Promise<void>;
        const {fm} = splitMediaFrontmatter(f.texts.get(f.season.path)!);
        expect(fm.FinishedWatching).toBe('2026-01-12');
        expect(fm['Date Completed']).toBe(mirrored ? '2026-01-12' : undefined);
        expect(fm['ep-2-watched']).toBe('2026-01-12');
        expect(f.texts.get(f.first.path)).toBe(before.get(f.first.path));
        expect(f.texts.get(f.airedLater.path)).toBe(before.get(f.airedLater.path));
        await undo();
        expect(f.texts).toEqual(before);
    });

    it('renders the scoped season, writes aired episodes and reverses the exact group after reassignment', async () => {
        const f = fixture();
        const {closed} = await f.open();
        expect(document.querySelector('.library-tv-native')?.textContent).toContain('Scoped show');
        expect(document.body.textContent).not.toContain('Wrong collection');
        expect(f.writes).toEqual([]);
        f.submit();
        await closed;
        const {fm, body: savedBody} = splitMediaFrontmatter(f.texts.get(f.season.path)!);
        expect(fm).toMatchObject({Status: 'Completed', status: 'Completed', Rating: 'A-', 'Date Completed': '2026-01-12',
            'season-started': '2026-01-03', 'ep-2-watched': '2026-01-12'});
        expect(fm['ep-3-watched']).toBeUndefined();
        expect(savedBody).toBe(splitMediaFrontmatter(f.original.get(f.season.path)!).body);
        expect(splitMediaFrontmatter(f.texts.get(f.first.path)!).fm).toMatchObject({Completed: true, 'Date Watched': '2026-01-12'});
        expect(f.texts.get(f.airedLater.path)).toBe(f.original.get(f.airedLater.path));
        expect(f.texts.get(f.decoy.path)).toBe(f.original.get(f.decoy.path));
        expect(f.readBinary.mock.calls.every(([file]) => file.path.startsWith(root + '/'))).toBe(true);
        f.reassign();
        document.querySelector<HTMLButtonElement>('.library-toast-action')!.click();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it.each(['settings', 'episode bytes', 'retyped episode', 'replaced episode'] as const)('blocks the rendered confirmation after %s change', async change => {
        const f = fixture();
        await f.open();
        if (change === 'settings') f.reassign();
        else if (change === 'episode bytes') f.texts.set(f.first.path, f.original.get(f.first.path)! + 'Later notes');
        else if (change === 'retyped episode') f.texts.set(f.first.path, f.original.get(f.first.path)!.replace('Code: S01E01', 'Type: book\r\nCode: S01E01'));
        else f.addFile(f.first.path, f.original.get(f.first.path)!);
        const current = new Map(f.texts);
        f.submit();
        await f.error(change === 'settings' ? 'folder settings changed' : f.first.path);
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(current);
        expect(document.querySelector('.library-toast-action')).toBeNull();
    });

    it('logs a real episode directly and a note-less episode on its original season', async () => {
        const f = fixture(), episode = f.first as unknown as TFile, season = f.season as unknown as TFile;
        const actions = f.bridge.actions({} as never, episode);
        const undo = await actions.tv('watched', episode) as () => Promise<void>;
        expect(splitMediaFrontmatter(f.texts.get(f.first.path)!).fm.Completed).toBe(true);
        await undo();
        const undoSeason = await f.bridge.seasonEpisode(season, 2, {watched: true}) as () => Promise<void>;
        expect(splitMediaFrontmatter(f.texts.get(f.season.path)!).fm['ep-2-watched']).toBeTruthy();
        f.reassign();
        await undoSeason();
        expect(f.texts).toEqual(f.original);
    });

    it('refuses an explicit season link outside the selected folder even with a matching local title', async () => {
        const f = fixture();
        f.texts.set(f.season.path, f.original.get(f.season.path)!.replace('[[Fixture]]', '[[Library/TV/Fixture/Fixture]]'));
        await expect(f.actions.tv('season-mark', f.season as unknown as TFile)).rejects.toThrow('TV series could not be identified');
        expect(f.writes).toEqual([]);
        expect(f.readBinary.mock.calls.every(([file]) => file.path.startsWith(root + '/'))).toBe(true);
    });

    it('keeps a foreign matching episode edit after rejection and rolls back only the acknowledged season', async () => {
        const f = fixture(), process = f.raw.vault.process;
        let foreign: string | undefined;
        vi.spyOn(f.raw.vault, 'process').mockImplementation(async (file, transform) => {
            if (file !== f.first) return process(file, transform);
            if (foreign === undefined) {
                foreign = transform(f.texts.get(file.path)!);
                await process(file, () => foreign!);
                throw new Error('Publication rejected');
            }
            return process(file, transform);
        });
        await f.open();
        f.submit();
        await f.error('could not verify the TV write');
        expect(f.texts.get(f.season.path)).toBe(f.original.get(f.season.path));
        expect(foreign).toBeDefined();
        expect(f.texts.get(f.first.path)).toBe(foreign);
        expect(document.querySelector('.library-toast-action')).toBeNull();
    });

    it('checks the exact episode bytes inside publication and reverses the acknowledged season on a race', async () => {
        const f = fixture(), process = f.raw.vault.process;
        const newer = f.original.get(f.first.path)! + 'Sync changed these bytes';
        vi.spyOn(f.raw.vault, 'process').mockImplementation(async (file, transform) => {
            if (file === f.first) f.texts.set(file.path, newer);
            return process(file, transform);
        });
        await f.open();
        f.submit();
        await f.error(f.first.path);
        expect(f.texts.get(f.season.path)).toBe(f.original.get(f.season.path));
        expect(f.texts.get(f.first.path)).toBe(newer);
    });

    it('exposes recovery for an acknowledged season when automatic rollback temporarily fails', async () => {
        const f = fixture(), process = f.raw.vault.process;
        let attempts = 0;
        vi.spyOn(f.raw.vault, 'process').mockImplementation(async (file, transform) => {
            if (file === f.first) throw new Error('Episode write refused');
            if (file === f.season && ++attempts === 2) throw new Error('Temporarily unavailable');
            return process(file, transform);
        });
        await f.open();
        f.submit();
        await f.error(f.season.path);
        expect(f.texts.get(f.first.path)).toBe(f.original.get(f.first.path));
        expect(f.texts.get(f.season.path)).toContain('Status: Completed');
        const retry = document.querySelector<HTMLButtonElement>('.library-toast-action')!;
        expect(retry.textContent).toBe('Retry recovery');
        f.reassign();
        retry.click();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it('keeps the outside-Library writer unavailable when the opt-in is omitted', async () => {
        const f = fixture(false);
        expect(f.bridge.coversScopedLogging('tv-season', f.season.path)).toBe(false);
        await expect(f.actions.tv('watched', f.first as unknown as TFile)).rejects.toThrow('not a Library media note');
        expect(f.writes).toEqual([]);
    });
});

it('renders watched and personal fields while retaining the stale watched guard', async () => {
    const f = fixture(), episode = f.first as unknown as TFile;
    const host = {runtimeReady: true, settings: {productionHeader: true}, tvLoggingBridge: f.bridge,
        headerDeps: () => ({actions: {}})} as unknown as LibraryPlugin;
    const staleActions = episodeActions(host, episode);
    const episodeData = {n: 1, title: 'First', still: '', aired: '2026-01-02', runtime: '', summary: '',
        note: episode, grade: 'B', reviewText: '', favorite: true, watched: false, watchedDate: '', plays: 0, code: 'S01E01'};
    const root = document.body.createDiv();
    const row = episodeRow(root, f.app, episodeData, '2026-01-12', staleActions);
    const control = row.querySelector<HTMLButtonElement>('button.library-ep-check')!;
    expect(control).toBeTruthy();
    expect(row.querySelectorAll('button.library-ep-action')).toHaveLength(4);
    expect(row.querySelector('.library-ep-review')).toBeTruthy();
    f.reassign();
    control.click();
    await vi.waitFor(() => expect(row.isConnected).toBe(false));
    expect(f.writes).toEqual([]);
    expect(f.texts).toEqual(f.original);
});


function changeDates(started: string, finished: string) {
    const modal = document.querySelector('.library-tv-native');
    expect(modal).not.toBeNull();
    const inputs = [...modal!.querySelectorAll<HTMLInputElement>('input[type=date]')];
    inputs.forEach((input, index) => {
        input.value = index === 0 ? started : finished;
        input.dispatchEvent(new Event('input'));
    });
    modal!.querySelector<HTMLButtonElement>('.mod-cta')!.click();
}

async function clickUndo() {
    const button = await vi.waitFor(() => {
        const undo = document.querySelector<HTMLButtonElement>('.library-toast-action');
        expect(undo?.textContent).toBe('Undo');
        return undo!;
    });
    button.click();
}

function chooseMenuItem(title: string) {
    const choice = [...document.querySelectorAll<HTMLButtonElement>('.fixture-menu button')].find(button => button.textContent === title);
    expect(choice).toBeDefined();
    choice!.click();
}

function chooseGrade(row: HTMLElement, title: string) {
    const button = row.querySelector<HTMLButtonElement>('button.library-ep-grade');
    expect(button).not.toBeNull();
    button!.click();
    chooseMenuItem(title);
}

describe('scoped TV dates and episode fields', () => {
    it('opens the existing series dates sheet, keeps date aliases and Undoes after folder reassignment', async () => {
        const f = fixture();
        const header = await f.drawHeader(f.show, 'tv-show');
        header.querySelector<HTMLButtonElement>('.library-header-more')!.click();
        chooseMenuItem('Edit dates…');
        await vi.waitFor(() => expect(document.querySelector('.library-tv-native')).toBeTruthy());
        const inputs = [...document.querySelectorAll<HTMLInputElement>('.library-tv-native input[type=date]')];
        expect(inputs.map(input => input.value)).toEqual(['2026-01-02', '2026-01-11']);
        changeDates('2026-01-05', '2026-01-19');
        await vi.waitFor(() => expect(f.texts.get(f.show.path)).toContain('StartedWatching: 2026-01-05 # keep alias'));
        expect(splitMediaFrontmatter(f.texts.get(f.show.path)!).fm).toMatchObject({'Date Finished': '2026-01-19'});
        expect(f.texts.get(f.show.path)).not.toContain('SeriesFinished:');
        f.reassign();
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it('opens season-card dates with the scoped show and restores the season exactly', async () => {
        const f = fixture();
        const grid = await f.drawSeasonGrid();
        grid.querySelector<HTMLButtonElement>('.library-card-more')!.click();
        chooseMenuItem('Edit dates…');
        await vi.waitFor(() => expect(document.querySelector('.library-tv-native')?.textContent).toContain('Scoped show'));
        expect(document.body.textContent).not.toContain('Wrong collection');
        changeDates('2026-01-04', '2026-01-11');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toContain('season-started: 2026-01-04'));
        expect(f.texts.get(f.season.path)).not.toContain('ep-2-watched');
        f.reassign();
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it.each(['settings', 'newer note bytes', 'replaced note', 'replaced folder'] as const)('refuses the rendered dates save after %s change', async change => {
        const f = fixture();
        await f.openDates(f.season);
        if (change === 'settings') f.reassign();
        if (change === 'replaced folder') f.replaceRoot();
        if (change === 'replaced note') f.addFile(f.season.path, f.original.get(f.season.path)!);
        if (change === 'newer note bytes') f.texts.set(f.season.path, f.original.get(f.season.path)! + 'An edit after opening.');
        const current = new Map(f.texts);
        changeDates('2026-01-04', '2026-01-11');
        await f.error(change === 'settings' ? 'folder settings changed' : change === 'replaced folder' ? 'folder moved or was replaced'
            : change === 'replaced note' ? 'TV note changed' : f.season.path);
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(current);
    });

    it('uses rendered Grade and Favourite independently of the selected-folder Review sheet', async () => {
        const f = fixture();
        const row = await f.row(1);
        expect(row.querySelector('.library-ep-review')).toBeTruthy();
        chooseGrade(row, 'A');
        await vi.waitFor(() => expect(f.texts.get(f.first.path)).toContain('Rating: A # keep'));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        const favorite = row.querySelector<HTMLButtonElement>('.library-ep-favorite')!;
        favorite.click();
        await vi.waitFor(() => expect(splitMediaFrontmatter(f.texts.get(f.first.path)!).fm.Favorite).toBe(true));
        expect(favorite.getAttribute('aria-pressed')).toBe('true');
        f.reassign();
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it('uses the scoped episode header Favourite chip and Undoes on the original note', async () => {
        const f = fixture(), header = await f.drawHeader(f.first, 'tv-episode');
        const button = header.querySelector<HTMLButtonElement>('.is-favorite')!;
        expect(button.disabled).toBe(false);
        button.click();
        await vi.waitFor(() => expect(splitMediaFrontmatter(f.texts.get(f.first.path)!).fm.Favorite).toBe(true));
        f.reassign();
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it('writes note-less Grade and Favourite fields on the season', async () => {
        const f = fixture(), row = await f.row(2);
        chooseGrade(row, 'B+');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toContain('ep-2-rating: B+'));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        row.querySelector<HTMLButtonElement>('.library-ep-favorite')!.click();
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toContain('ep-2-favorite: true'));
        f.reassign();
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        expect(f.texts.has(f.first.path)).toBe(true);
    });

    it('changes and clears only the note-less legacy grade line and its stale alias', async () => {
        const f = fixture(true, false, true), row = await f.row(2);
        const original = splitMediaFrontmatter(f.original.get(f.season.path)!).body;
        chooseGrade(row, 'A');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toContain('- **Rating:** A'));
        const updated = splitMediaFrontmatter(f.texts.get(f.season.path)!);
        expect(updated.fm['ep-2-rating']).toBeUndefined();
        expect(updated.body).toBe(original.replace('- **Rating:** B+', '- **Rating:** A'));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        chooseGrade(await f.row(2), 'Clear grade');
        await vi.waitFor(() => expect(splitMediaFrontmatter(f.texts.get(f.season.path)!).body).toBe(original.replace('- **Rating:** B+\r\n', '')));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it('keeps fenced examples omitted from the row excerpt on a legacy grade change and Undo', async () => {
        const f = fixture(false, true, true);
        const before = f.original.get(f.season.path)!.replace('My review prose.',
            'My review prose.  \r\n\r\n~~~md\r\n#### Review\r\nOnly an example.\r\n~~~');
        f.texts.set(f.season.path, before);
        chooseGrade(await f.row(2), 'A');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toContain('- **Rating:** A\r\n'));
        const updated = splitMediaFrontmatter(f.texts.get(f.season.path)!);
        expect(updated.fm['ep-2-rating']).toBeUndefined();
        expect(updated.body).toBe(splitMediaFrontmatter(before).body.replace('- **Rating:** B+', '- **Rating:** A'));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(before));
    });

    it('keeps a prose-only legacy review as the existing grade owner', async () => {
        const f = fixture(true, false, true);
        const before = f.original.get(f.season.path)!.replace('- **Rating:** B+\r\n', '');
        f.texts.set(f.season.path, before);
        chooseGrade(await f.row(2), 'A');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toContain('- **Rating:** A\r\n'));
        const after = splitMediaFrontmatter(f.texts.get(f.season.path)!);
        expect(after.body).toBe(splitMediaFrontmatter(before).body.replace('#### Review\r\n', '#### Review\r\n- **Rating:** A\r\n'));
        expect(after.fm['ep-2-rating']).toBeUndefined();
        await clickUndo();
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(before));
    });

    it.each(['newer grade', 'different episode'] as const)('refuses a note-less grade after a %s appears behind the menu', async change => {
        const f = fixture(), row = await f.row(2);
        const before = f.original.get(f.season.path)!;
        const newer = change === 'newer grade' ? before.replace('Rating: B # authored', 'Rating: B # authored\r\nep-2-rating: C')
            : before.replace('### Episode 2: Second', '### Episode 2: Different');
        f.texts.set(f.season.path, newer);
        chooseGrade(row, 'A');
        await vi.waitFor(() => expect(row.isConnected).toBe(false));
        expect(f.texts.get(f.season.path)).toBe(newer);
        expect(f.writes).toEqual([]);
    });

    it.each(['settings', 'episode replacement', 'season replacement'] as const)('refuses Grade from a menu after %s change', async change => {
        const f = fixture();
        const row = await f.row(change === 'season replacement' ? 2 : 1);
        row.querySelector<HTMLButtonElement>('.library-ep-grade')!.click();
        if (change === 'settings') f.reassign();
        if (change === 'episode replacement') f.addFile(f.first.path, f.original.get(f.first.path)!);
        if (change === 'season replacement') f.addFile(f.season.path, f.original.get(f.season.path)!);
        const grade = [...document.querySelectorAll<HTMLButtonElement>('.fixture-menu button')].find(button => button.textContent === 'A')!;
        grade.click();
        await vi.waitFor(() => expect(row.isConnected).toBe(false));
        expect(f.writes).toEqual([]);
        expect(document.querySelector('.library-toast-action')).toBeNull();
    });

    it('rejects a newer grade left behind the rendered menu and keeps the newer bytes', async () => {
        const f = fixture(), row = await f.row(1);
        row.querySelector<HTMLButtonElement>('.library-ep-grade')!.click();
        const newer = f.original.get(f.first.path)!.replace('Rating: ""', 'Rating: B');
        f.texts.set(f.first.path, newer);
        const grade = [...document.querySelectorAll<HTMLButtonElement>('.fixture-menu button')].find(button => button.textContent === 'A')!;
        grade.click();
        await vi.waitFor(() => expect(row.isConnected).toBe(false));
        expect(f.texts.get(f.first.path)).toBe(newer);
        expect(f.writes).toEqual([]);
    });

    it('refuses Undo when an episode has newer bytes after an acknowledged change', async () => {
        const f = fixture(), row = await f.row(1);
        row.querySelector<HTMLButtonElement>('.library-ep-favorite')!.click();
        await vi.waitFor(() => expect(splitMediaFrontmatter(f.texts.get(f.first.path)!).fm.Favorite).toBe(true));
        const newer = f.texts.get(f.first.path)! + 'Another edit.';
        f.texts.set(f.first.path, newer);
        f.reassign();
        await clickUndo();
        await vi.waitFor(() => expect(document.body.textContent).toMatch(/can’t undo|changed/u));
        expect(f.texts.get(f.first.path)).toBe(newer);
        expect(f.writes).toHaveLength(1);
    });

    it.each([true, false])('keeps default Library/TV and Review available with the scoped reader %s', async enabled => {
        const f = fixture(enabled, true), row = await f.row(1);
        expect(row.querySelector('.library-ep-review')).toBeTruthy();
        chooseGrade(row, 'A');
        await vi.waitFor(() => expect(f.texts.get(f.first.path)).toContain('Rating: A # keep'));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        await f.openDates(f.season);
        changeDates('2026-01-04', '2026-01-11');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toContain('season-started: 2026-01-04'));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });
});

describe('scoped TV dates and marks review regressions', () => {
    const note = (file: MockFile) => file as unknown as TFile;
    const fm = (f: ReturnType<typeof fixture>, file: MockFile) => splitMediaFrontmatter(f.texts.get(file.path)!).fm;
    function seed(f: ReturnType<typeof fixture>, file: MockFile, edit: (before: string) => string) {
        const value = edit(f.texts.get(file.path)!);
        f.texts.set(file.path, value);
        f.original.set(file.path, value);
    }

    it('sets Grade only under the exact Review heading and leaves Review notes byte-exact', async () => {
        const f = fixture(true, false, true);
        const prose = '#### Review notes\r\n- **Rating:** F\r\n\r\nMy review notes.\r\n\r\n';
        seed(f, f.season, before => before.replace('#### Review\r\n', prose + '#### Review\r\n'));
        const before = f.original.get(f.season.path)!;
        chooseGrade(await f.row(2), 'A');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toContain('#### Review\r\n- **Rating:** A'));
        expect(f.texts.get(f.season.path)).toContain(prose);
        await clickUndo();
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(before));
    });

    it('refuses to guess between duplicate exact Review headings', async () => {
        const f = fixture(true, false, true);
        seed(f, f.season, before => before.replace('#### Review\r\n', '#### Review\r\n- **Rating:** C\r\n\r\n#### Review\r\n'));
        const row = await f.row(2);
        chooseGrade(row, 'A');
        await vi.waitFor(() => expect(row.isConnected).toBe(false));
        expect(f.writes).toEqual([]);
    });

    it('refuses to edit an exact Review heading inside a fenced example', async () => {
        const f = fixture(true, false, true);
        const fence = String.fromCharCode(96).repeat(3);
        seed(f, f.season, before => before.replace('#### Review\r\n', fence + 'md\r\n#### Review\r\n')
            .replace('### Episode 3:', fence + '\r\n### Episode 3:'));
        const row = await f.row(2);
        chooseGrade(row, 'A');
        await vi.waitFor(() => expect(row.isConnected).toBe(false));
        expect(f.writes).toEqual([]);
    });

    describe.each([
        {layout: 'CRLF with backticks', nl: '\r\n', heading: '#### Review', fence: String.fromCharCode(96).repeat(4)},
        {layout: 'LF with tildes and ATX spacing', nl: '\n', heading: '  ####\tReview ###  ', fence: '~~~~'},
    ])('fenced rating examples in $layout', ({nl, heading, fence}) => {
        const example = [
            fence + 'markdown', '- **Rating:** B', fence.slice(1), '#### Review notes',
            '### Episode 9: Example only', '- **Rating:** F', fence + fence[0] + '  ', '',
        ].join(nl);
        const parts = (f: ReturnType<typeof fixture>, realGrade = '') => {
            seed(f, f.season, before => before.replace(/\r\n/gu, '\n')
                .replace('### Episode 3:', [heading, example.replace(/\r\n/gu, '\n'), realGrade ? realGrade + '\n' : '',
                    'My review prose.\n\n### Episode 3:'].join('\n')).replace(/\n/gu, nl));
            return f.original.get(f.season.path)!;
        };
        const readGrade = async (f: ReturnType<typeof fixture>) => {
            const model = createTvModel(f.app, {frontmatter: file => splitMediaFrontmatter(f.texts.get(file.path)!).fm});
            const episodes = await model.episodesOf(note(f.season));
            expect(episodes.map(episode => episode.n)).toEqual([1, 2, 3]);
            return episodes[1]?.grade;
        };

        it('reads and changes only the real grade, then clears it with exact Undo', async () => {
            const f = fixture();
            const realGrade = ' - **Rating:** C+  ';
            const before = parts(f, realGrade);
            expect(await readGrade(f)).toBe('C+');
            const row = await f.row(2);
            chooseGrade(row, 'A');
            const set = before.replace(realGrade + nl, ' - **Rating:** A  ' + nl);
            await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(set));
            expect(await readGrade(f)).toBe('A');
            chooseGrade(await f.row(2), 'Clear grade');
            await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(before.replace(realGrade + nl, '')));
            expect(await readGrade(f)).toBe('');
            await clickUndo();
            await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(set));
        });

        it('does not read a grade from an example and inserts a separate real grade', async () => {
            const f = fixture(), before = parts(f);
            expect(await readGrade(f)).toBe('');
            chooseGrade(await f.row(2), 'A');
            const set = before.replace(heading + nl, heading + nl + '- **Rating:** A' + nl);
            await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(set));
            expect(await readGrade(f)).toBe('A');
            f.reassign();
            await clickUndo();
            await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(before));
        });
    });

    it.each([
        ['HTML comment', '<!--\n- **Rating:** B\n-->'],
        ['raw HTML', '<pre class="example">\n\n- **Rating:** B\n</pre>'],
        ['Obsidian comment', '%%\n- **Rating:** B\n%%'],
        ['display math', '$$\n- **Rating:** B\n$$'],
        ['single-dollar block', '$\n- **Rating:** B\n$'],
        ['indented code', '    - **Rating:** B'],
        ['list fence', '- ~~~md\n  - **Rating:** B\n  ~~~'],
    ])('keeps a grade in a %s example out of the row and saves Grade in the season field', async (_kind, example) => {
        const f = fixture();
        // A string replacement would turn each $$ into a single $ and never exercise display math.
        const literal = example.replace(/\n/gu, '\r\n');
        seed(f, f.season, before => before.replace('### Episode 3:', () => '#### Review\r\n' + literal + '\r\n\r\n### Episode 3:'));
        const original = splitMediaFrontmatter(f.original.get(f.season.path)!);
        expect(original.body).toContain('#### Review\r\n' + literal + '\r\n');
        const read = async () => (await createTvModel(f.app, {frontmatter: file => splitMediaFrontmatter(f.texts.get(file.path)!).fm})
            .episodesOf(note(f.season)))[1];
        expect.soft(await read()).toMatchObject({grade: '', watched: false});
        chooseGrade(await f.row(2), 'A');
        await vi.waitFor(() => expect(f.writes).toHaveLength(1));
        const saved = splitMediaFrontmatter(f.texts.get(f.season.path)!);
        expect.soft(saved.body).toBe(original.body);
        expect.soft(saved.fm).toEqual({...original.fm, 'ep-2-rating': 'A'});
        expect.soft(f.texts.get(f.season.path)).toBe(f.original.get(f.season.path)!.replace('Rating: B # authored\r\n', 'Rating: B # authored\r\nep-2-rating: A\r\n'));
        expect((await read()).grade).toBe('A');
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it.each([
        ['custom disclosure', '<details>\n<summary>Example</summary>\n\n- **Rating:** B\n- **Date Watched:** 2001-01-01\n\n</details>'],
        ['nested list', '- Example:\n  - **Rating:** B\n  - **Date Watched:** 2001-01-01'],
    ])('never uses an authored %s as watch evidence and exactly undoes a real Grade', async (format, example) => {
        const f = fixture();
        const authored = example.replaceAll('\n', '\r\n');
        seed(f, f.season, before => before.replace('### Episode 3:', () => '#### Review\r\n' + authored + '\r\n\r\n### Episode 3:'));
        const before = f.original.get(f.season.path)!;
        const read = async () => (await createTvModel(f.app, {frontmatter: file => splitMediaFrontmatter(f.texts.get(file.path)!).fm})
            .episodesOf(note(f.season)))[1];
        expect(await read()).toMatchObject({grade: '', watched: false, watchedDate: ''});
        chooseGrade(await f.row(2), 'A');
        const expected = format === 'nested list' ? before.replace('#### Review\r\n', '#### Review\r\n- **Rating:** A\r\n')
            : before.replace('Rating: B # authored\r\n', 'Rating: B # authored\r\nep-2-rating: A\r\n');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(expected));
        expect(await read()).toMatchObject({grade: 'A', watched: true, watchedDate: ''});
        // The host refreshes frontmatter metadata after publication.
        Object.assign(f.raw.metadataCache, {getFileCache: (file: TFile) => ({frontmatter: splitMediaFrontmatter(f.texts.get(file.path)!).fm})});
        chooseGrade(await f.row(2), 'Clear grade');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(before));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(expected));
    });

    it.each(['$', '$$'])('changes and clears a real grade after a literal %s example, preserving currency and prose', async delimiter => {
        const f = fixture();
        const example = ['#### Review', 'The ticket cost $12. Escaped: \\$.', delimiter, '- **Rating:** F',
            '- **Date Watched:** 2001-01-01', delimiter, '- **Rating:** B+', 'Real prose.  ', '', '### Episode 3:'].join('\n');
        seed(f, f.season, before => before.replace(/\r\n/gu, '\n').replace('### Episode 3:', () => example));
        const before = f.original.get(f.season.path)!;
        const read = async () => (await createTvModel(f.app).episodesOf(note(f.season)))[1];
        expect(await read()).toMatchObject({grade: 'B+', watchedDate: '', reviewText: 'The ticket cost $12. Escaped: \\$.\n\nReal prose.'});
        const after = before.replace('- **Rating:** B+', '- **Rating:** A');
        chooseGrade(await f.row(2), 'A');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(after));
        chooseGrade(await f.row(2), 'Clear grade');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(before.replace('- **Rating:** B+\n', '')));
        expect(await read()).toMatchObject({grade: '', watched: false});
        await clickUndo();
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(after));
    });

    it.each(['$', '$$'])('refuses to guess at a grade inside an unfinished %s example', async delimiter => {
        const f = fixture();
        seed(f, f.season, before => before.replace('### Episode 3:', () => '#### Review\r\n' + delimiter + '\r\n- **Rating:** B\r\n### Episode 3:'));
        const row = await f.row(2);
        chooseGrade(row, 'A');
        await vi.waitFor(() => expect(row.isConnected).toBe(false));
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(f.original);
    });

    it('does not grade a display-only row inferred from the count after declining an unverified wrapper', async () => {
        const f = fixture();
        seed(f, f.season, before => before.replace('Season: 1', 'Season: 1\r\nEpisodes: 4').replace(body,
            '## Episodes\r\n<details>\r\n### Episode 4: Authored example\r\n\r\n#### Review\r\n- **Rating:** B\r\n</details>\r\n'));
        const displayed = (await createTvModel(f.app).episodesOf(note(f.season))).find(ep => ep.n === 4);
        expect(displayed).toMatchObject({title: 'Episode 4', grade: '', watched: false});
        await expect(f.bridge.seasonEpisode(note(f.season), 4, {grade: 'A'})).rejects.toThrow(/guide needs review/u);
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(f.original);
    });

    it('rejects a stale Grade menu when a quoted example becomes a real field', async () => {
        const f = fixture();
        const example = '$\r\n- **Rating:** B\r\n$';
        seed(f, f.season, before => before.replace('### Episode 3:', () => '#### Review\r\n' + example + '\r\n### Episode 3:'));
        const row = await f.row(2);
        row.querySelector<HTMLButtonElement>('.library-ep-grade')!.click();
        const newer = f.original.get(f.season.path)!.replace(example, '- **Rating:** B');
        f.texts.set(f.season.path, newer);
        chooseMenuItem('A');
        await vi.waitFor(() => expect(row.isConnected).toBe(false));
        expect(f.texts.get(f.season.path)).toBe(newer);
        expect(f.writes).toEqual([]);
    });

    it('does not mistake a fenced dollar or an inline formula for an example boundary', async () => {
        const f = fixture();
        const example = '#### Review\r\n~~~\r\n$\r\n~~~\r\n$x=1$\r\n- **Rating:** B+\r\n';
        seed(f, f.season, before => before.replace('### Episode 3:', () => example + '### Episode 3:'));
        const before = f.original.get(f.season.path)!;
        chooseGrade(await f.row(2), 'A');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(before.replace('Rating:** B+', 'Rating:** A')));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it.each(['', '- **Rating:** C+\r\n'])('edits only the inline grade beside protected examples and real prose (%#)', async grade => {
        const f = fixture();
        const example = '<!--\r\n- **Rating:** B\r\n-->\r\n<pre>\r\n- **Rating:** F\r\n</pre>\r\n';
        seed(f, f.season, before => before.replace('### Episode 3:', '#### Review\r\n' + grade + 'My prose.  \r\n' + example + '### Episode 3:'));
        const before = f.original.get(f.season.path)!;
        chooseGrade(await f.row(2), 'A');
        const changed = before.replace('#### Review\r\n' + grade, '#### Review\r\n- **Rating:** A\r\n');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(changed));
        chooseGrade(await f.row(2), 'Clear grade');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(before.replace(grade, '')));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toBe(changed));
    });

    it('sets a grade beside a simple fenced example and preserves its bytes', async () => {
        const f = fixture();
        const example = '~~~md\r\n- **Rating:** B\r\n~~~\r\n';
        seed(f, f.season, before => before.replace('### Episode 3:', '#### Review\r\n' + example + '### Episode 3:'));
        const before = f.original.get(f.season.path)!;
        chooseGrade(await f.row(2), 'A');
        await vi.waitFor(() => expect(fm(f, f.season)['ep-2-rating']).toBe('A'));
        expect(splitMediaFrontmatter(f.texts.get(f.season.path)!).body).toBe(splitMediaFrontmatter(before).body);
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it('clears an episode note grade and both inherited grade sources in one exact Undo', async () => {
        const f = fixture();
        seed(f, f.first, before => before.replace('Rating: ""', 'Rating: A'));
        seed(f, f.season, before => before.replace('Rating: B # authored', 'Rating: B # authored\r\nep-1-rating: B')
            .replace('### Episode 2:', '#### Review\r\n~~~md\r\n- **Rating:** F\r\n~~~\r\n- **Rating:** C\r\n- **Date Watched:** 2026-01-02\r\n\r\nAuthored review.\r\n\r\n### Episode 2:'));
        chooseGrade(await f.row(1), 'Clear grade');
        await vi.waitFor(() => expect(fm(f, f.first).Rating).toBeUndefined());
        expect(fm(f, f.season)['ep-1-rating']).toBeUndefined();
        expect(splitMediaFrontmatter(f.texts.get(f.season.path)!).body).toBe(
            splitMediaFrontmatter(f.original.get(f.season.path)!).body.replace('- **Rating:** C\r\n', ''),
        );
        const saved = createTvModel(f.app, {frontmatter: file => splitMediaFrontmatter(f.texts.get(file.path)!).fm});
        expect((await saved.episodesOf(note(f.season)))[0]?.grade).toBe('');
        f.reassign();
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it('clears the displayed season-owned grade even when there is no own grade', async () => {
        const f = fixture();
        seed(f, f.season, before => before.replace('Rating: B # authored', 'Rating: B # authored\r\nep-1-rating: B'));
        chooseGrade(await f.row(1), 'Clear grade');
        await vi.waitFor(() => expect(fm(f, f.season)['ep-1-rating']).toBeUndefined());
        expect(f.texts.get(f.first.path)).toBe(f.original.get(f.first.path));
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it('holds a newly changed inherited grade behind the old Grade menu', async () => {
        const f = fixture();
        seed(f, f.season, before => before.replace('Rating: B # authored', 'Rating: B # authored\r\nep-1-rating: B'));
        const row = await f.row(1);
        f.texts.set(f.season.path, f.original.get(f.season.path)!.replace('ep-1-rating: B', 'ep-1-rating: C'));
        chooseGrade(row, 'Clear grade');
        await vi.waitFor(() => expect(row.isConnected).toBe(false));
        expect(fm(f, f.season)['ep-1-rating']).toBe('C');
        expect(f.writes).toEqual([]);
    });

    it('keeps the uncertain season postimage and restores only the acknowledged episode on a failed grouped clear', async () => {
        const f = fixture(), process = f.raw.vault.process;
        seed(f, f.first, before => before.replace('Rating: ""', 'Rating: A'));
        seed(f, f.season, before => before.replace('Rating: B # authored', 'Rating: B # authored\r\nep-1-rating: B'));
        let foreign: string | undefined;
        vi.spyOn(f.raw.vault, 'process').mockImplementation(async (file, transform) => {
            if (file !== f.season) return process(file, transform);
            foreign = transform(f.texts.get(file.path)!);
            await process(file, () => foreign!);
            throw new Error('Season acknowledgement lost');
        });
        const actions = f.bridge.actions({} as never, note(f.first));
        await expect(actions.rate(note(f.first), undefined, 'A')).rejects.toMatchObject({uncertainPaths: [f.season.path]});
        expect(f.texts.get(f.first.path)).toBe(f.original.get(f.first.path));
        expect(f.texts.get(f.season.path)).toBe(foreign);
        expect(document.querySelector('.library-toast-action')).toBeNull();
    });

    it('edits the existing lowercase rating and favourite slots', async () => {
        const f = fixture();
        seed(f, f.first, before => before.replace('Rating: "" # keep', 'rating: B # keep\r\nfavorite: true # keep'));
        const row = await f.row(1);
        expect(row.querySelector('.library-ep-grade')?.textContent).toContain('B');
        const heart = row.querySelector<HTMLButtonElement>('.library-ep-favorite')!;
        expect(heart.getAttribute('aria-pressed')).toBe('true');
        chooseGrade(row, 'A');
        await vi.waitFor(() => expect(f.texts.get(f.first.path)).toContain('rating: A # keep'));
        expect(fm(f, f.first).Rating).toBeUndefined();
        heart.click();
        await vi.waitFor(() => expect(f.texts.get(f.first.path)).toContain('favorite: false # keep'));
        expect(fm(f, f.first).Favorite).toBeUndefined();
        expect(fm(f, f.first).rating).toBe('A');
    });

    it('refuses a retained episode grade when the spelling changed after opening', async () => {
        const f = fixture();
        seed(f, f.first, before => before.replace('Rating: "" # keep', 'rating: B # keep'));
        const actions = f.bridge.actions({} as never, note(f.first));
        await expect(actions.rate(note(f.first), undefined, 'B', {Rating:'B',rating:undefined,kind:'tv-episode'})).rejects.toThrow(/grade changed/iu);
        expect(f.writes).toEqual([]);
    });

    it('keeps a show grade bound to the original folder through a retained picker', async () => {
        const f = fixture(true, true), target = note(f.show);
        const actions = f.bridge.actions({} as never, target);
        f.reassign();
        await expect(actions.rate(target, 'A')).rejects.toThrow();
        expect(f.writes).toEqual([]);
    });

    it('refuses opposing personal-field aliases', async () => {
        const f = fixture();
        seed(f, f.first, before => before.replace('Rating: "" # keep', 'Rating: A\r\nrating: B\r\nFavorite: true\r\nfavorite: false'));
        const actions = f.bridge.actions({} as never, note(f.first));
        await expect(actions.rate(note(f.first), 'C')).rejects.toThrow(/rating/i);
        await expect(actions.favorite(note(f.first), false)).rejects.toThrow(/favorite/i);
        expect(f.writes).toEqual([]);
    });

    it('sets and clears an identifiable standalone episode without a season', async () => {
        const f = fixture();
        f.files.delete(f.season.path);
        f.season.parent!.children = f.season.parent!.children.filter(child => child !== f.season);
        const actions = f.bridge.actions({} as never, note(f.first));
        await actions.rate(note(f.first), 'A');
        await actions.favorite(note(f.first), true);
        expect(fm(f, f.first)).toMatchObject({Rating: 'A', Favorite: true});
        const undo = await actions.rate(note(f.first), undefined) as () => Promise<void>;
        expect(fm(f, f.first).Rating).toBeUndefined();
        await undo();
        expect(fm(f, f.first).Rating).toBe('A');
    });

    it('uses the episode number on a standalone note without a season number', async () => {
        const f = fixture();
        const file = f.addFile(root + '/Independent.md', '---\nType: tv-episode\nEpisode Number: 5\nrating: B\n---\n');
        file.parent!.children.push(file);
        f.original.set(file.path, f.texts.get(file.path)!);
        const actions = f.bridge.actions({} as never, note(file));
        await actions.rate(note(file), 'A');
        await actions.favorite(note(file), true);
        expect(fm(f, file)).toMatchObject({rating: 'A', Favorite: true});
        const undo = await actions.rate(note(file), undefined) as () => Promise<void>;
        expect(fm(f, file).rating).toBeUndefined();
        await undo();
        expect(fm(f, file).rating).toBe('A');
    });

    it('opens and saves an identifiable standalone season without a show', async () => {
        const f = fixture();
        f.files.delete(f.show.path);
        f.show.parent!.children = f.show.parent!.children.filter(child => child !== f.show);
        await f.openDates(f.season);
        changeDates('2026-01-04', '2026-01-11');
        await vi.waitFor(() => expect(fm(f, f.season)['season-started']).toBe('2026-01-04'));
        expect(document.body.textContent).not.toContain('Wrong collection');
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it('refuses date publication when the containing folder is replaced after rendering', async () => {
        const f = fixture();
        await f.openDates(f.show);
        f.files.set(f.show.parent!.path, new TFolder(f.show.parent!.path));
        changeDates('2026-01-04', '2026-01-11');
        await f.error('changed');
        expect(f.writes).toEqual([]);
    });

    it('refuses Undo when the containing folder is replaced and the original file handle remains', async () => {
        const f = fixture();
        await f.openDates(f.show);
        changeDates('2026-01-04', '2026-01-11');
        await vi.waitFor(() => expect(fm(f, f.show).StartedWatching).toBe('2026-01-04'));
        f.files.set(f.show.parent!.path, new TFolder(f.show.parent!.path));
        await clickUndo();
        await vi.waitFor(() => expect(document.body.textContent).toMatch(/can’t undo|changed/u));
        expect(fm(f, f.show).StartedWatching).toBe('2026-01-04');
        expect(f.writes).toHaveLength(1);
    });

    it('refuses replacing different finished-date aliases with a single inferred date', async () => {
        const f = fixture();
        seed(f, f.show, before => before.replace('Date Finished:', 'SeriesFinished: 2026-01-12\r\nDate Finished:'));
        await f.openDates(f.show);
        changeDates('2026-01-02', '2026-02-11');
        await f.error('conflicting TV dates');
        expect(f.writes).toEqual([]);
    });

    it('clears all populated finished-date aliases without exposing a hidden date', async () => {
        const f = fixture();
        seed(f, f.show, before => before.replace('Date Finished:', 'SeriesFinished: 2026-01-12\r\nDate Finished:'));
        await f.openDates(f.show);
        changeDates('2026-01-02', '');
        await vi.waitFor(() => expect(fm(f, f.show).SeriesFinished).toBeUndefined());
        expect(fm(f, f.show)['Date Finished']).toBeUndefined();
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });
});

describe('Season episode action picker', () => {
    const pick = async (label: string) => {
        const item = await vi.waitFor(() => {
            const button = [...document.querySelectorAll<HTMLButtonElement>('[data-prompt] button')].find(b => b.textContent === label);
            expect(button).toBeTruthy();
            return button!;
        });
        item.click();
    };
    async function open(f: ReturnType<typeof fixture>, current = () => true) {
        expect(f.actions.supports?.('tv:episode-actions', 'tv-season')).toBe(true);
        await f.actions.tv('episode-actions', f.season as unknown as TFile, current);
        expect(document.querySelector('[data-prompt="Choose an episode"]')).toBeTruthy();
    }
    it.each([
        ['Mark watched', 'ep-2-watched: '], ['Grade…', 'ep-2-rating: A'], ['Add to favourites', 'ep-2-favorite: true'],
    ])('targets the selected guide row and restores exact bytes for %s', async (action, field) => {
        const f = fixture();
        await open(f);
        await pick('S1 E2 Second');
        await pick(action);
        if (action === 'Grade…') await pick('A');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toContain(field));
        expect(f.texts.get(f.season.path)).toContain('Rating: B # authored');
        expect(f.texts.get(f.first.path)).toBe(f.original.get(f.first.path));
        expect(f.texts.size).toBe(f.original.size);
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });
    it.each([['Grade…', 'Rating: A'], ['Add to favourites', 'Favorite: true'], ['Mark watched', 'Completed: true']])(
        'targets only the owning episode note for %s', async (action, field) => {
            const f = fixture();
            await open(f);
            await pick('S1 E1 First');
            await pick(action);
            if (action === 'Grade…') await pick('A');
            await vi.waitFor(() => expect(f.texts.get(f.first.path)).toContain(field));
            expect(f.texts.get(f.season.path)).toBe(f.original.get(f.season.path));
            await clickUndo();
            await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        });
    it('cancels the second picker without writing', async () => {
        const f = fixture();
        await open(f);
        await pick('S1 E2 Second');
        await vi.waitFor(() => expect(document.querySelector('.library-note-picker')).toBeTruthy());
        document.querySelector('.library-note-picker')!.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}));
        expect(document.querySelector('.library-note-picker')).toBeNull();
        expect(f.texts).toEqual(f.original);
    });
    it('opens the selected episode review without changes', async () => {
        const f = fixture();
        await open(f);
        await pick('S1 E2 Second');
        await pick('Review…');
        await vi.waitFor(() => expect(document.querySelector('.library-finish-identity')?.textContent).toContain('Second'));
        expect(f.texts).toEqual(f.original);
    });
    it('reopens with the stored grade and can clear it without changing the season grade', async () => {
        const f = fixture();
        await open(f);
        await pick('S1 E2 Second');
        await pick('Grade…');
        await pick('B');
        await vi.waitFor(() => expect(f.texts.get(f.season.path)).toContain('ep-2-rating: B'));
        await open(f);
        await pick('S1 E2 Second');
        await pick('Grade…');
        await pick('Clear grade');
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });
    it('retains the legacy date refusal on Mark unwatched', async () => {
        const f = fixture(true, false, true);
        await open(f);
        await pick('S1 E2 Second');
        await pick('Mark unwatched');
        await vi.waitFor(() => expect(document.body.textContent).toContain('review date'));
        expect(f.texts).toEqual(f.original);
    });
    it('refuses a changed guide between opening Grade and committing it', async () => {
        const f = fixture();
        await open(f);
        await pick('S1 E2 Second');
        await pick('Grade…');
        await vi.waitFor(() => expect(document.querySelector('[data-prompt="Grade S1 E2 · Second"]')).toBeTruthy());
        f.texts.set(f.season.path, f.original.get(f.season.path)!.replace('Second', 'Replacement'));
        const changed = new Map(f.texts);
        await pick('A');
        await vi.waitFor(() => expect(document.body.textContent).toContain('changed'));
        expect(f.texts).toEqual(changed);
    });
    it('omits watch for future episodes and refuses a retired view', async () => {
        const f = fixture();
        let active = true;
        await open(f, () => active);
        await pick('S1 E3 Later');
        await vi.waitFor(() => expect(document.querySelector('[data-prompt="S1 E3 · Later"]')).toBeTruthy());
        expect(document.body.textContent).not.toContain('Mark watched');
        expect(document.body.textContent).not.toContain('Review…');
        active = false;
        await pick('Add to favourites');
        await vi.waitFor(() => expect(document.body.textContent).toContain('changed'));
        expect(f.texts).toEqual(f.original);
    });
});

describe('nested TV family boundaries', () => {
    function setup() {
        const f = fixture(), second = f.flatSecond();
        for (const file of [second.guide, second.opening]) {
            const text = f.texts.get(file.path)!.replace(root + '/Fixture|Scoped show', root + '/Fixture/Fixture');
            f.texts.set(file.path, text);
            f.original.set(file.path, text);
        }
        const model = createTvModel(f.app, {libraryRoot: () => root});
        return {...f, second, model, target: f.season as unknown as TFile};
    }

    it('binds a rendered S01E01 heart to its own note, including Undo', async () => {
        const f = setup();
        const ep = (await f.model.episodesOf(f.target))[0];
        const row = episodeRow(document.body.createDiv(), f.app, ep, '2026-12-20',
            episodeActions(f.plugin, ep.note ?? f.target), false, f.target);
        expect(row.textContent).toContain('First');
        row.querySelector<HTMLButtonElement>('.library-ep-favorite')!.click();
        await vi.waitFor(() => expect([...f.texts].filter(([key, text]) => f.original.get(key) !== text).map(([key]) => key)).toEqual([f.first.path]));
        expect(splitMediaFrontmatter(f.texts.get(f.first.path)!).fm.Favorite).toBe(true);
        await clickUndo();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });

    it('never adds a watch when the calendar advances past a skipped premiere', async () => {
        const f = fixture(), {closed} = await f.open();
        f.submit();
        await closed;
        const saved = new Map(f.texts);
        Object.assign(f.raw.metadataCache, {getFileCache: (file: TFile) => ({frontmatter: splitMediaFrontmatter(f.texts.get(file.path)!).fm})});
        vi.useFakeTimers({toFake: ['Date']});
        try {
            vi.setSystemTime(new Date('2099-01-20'));
            const model = createTvModel(f.app, {libraryRoot: () => root});
            const progress = await model.showProgress(f.show as unknown as TFile);
            expect(progress.watched).toBe(2);
            expect(progress.next?.code).toBe('S01E03');
            expect(f.texts).toEqual(saved);
        } finally {vi.useRealTimers();}
    });
});

describe('proof before editing individual episodes', () => {
    it.each(['duplicate note', 'duplicate guide', 'contradictory Series', 'replaced file', 'changed code'])(
        'refuses a rendered Favourite after %s', async reason => {
            const f = fixture(), row = await f.row(1);
            if (reason === 'duplicate note') {
                const copy = f.addFile(f.first.parent!.path + '/Other - S01E01.md', f.original.get(f.first.path)!);
                f.first.parent!.children.push(copy);
                f.original.set(copy.path, f.texts.get(copy.path)!);
            }
            if (reason === 'duplicate guide') {
                f.duplicateSeason();
                for (const [path, text] of f.texts) f.original.set(path, text);
            }
            if (reason === 'contradictory Series') f.texts.set(f.first.path, f.original.get(f.first.path)!.replace('Code:', 'Series: "[[Other]]"\r\nCode:'));
            if (reason === 'replaced file') f.addFile(f.first.path, f.original.get(f.first.path)!);
            if (reason === 'changed code') f.texts.set(f.first.path, f.original.get(f.first.path)!.replace('S01E01', 'S02E01'));
            const before = new Map(f.texts);
            row.querySelector<HTMLButtonElement>('.library-ep-favorite')!.click();
            await vi.waitFor(() => expect(document.body.textContent).toMatch(/changed|reopen|could not be identified/iu));
            expect(f.texts).toEqual(before);
            expect(f.writes).toHaveLength(0);
        });

    it('does not treat a forthcoming episode as gradable through its row', async () => {
        const f = fixture(), row = await f.row(3);
        expect(row.querySelector('button.library-ep-grade')).toBeNull();
        expect(row.querySelector('button.library-ep-favorite')).toBeTruthy();
    });

    it('resets the completed status mirror with an unwatch and restores the exact watch on Undo', async () => {
        const f = fixture(), file = f.first as unknown as TFile, actions = f.bridge.actions({} as never, file);
        await actions.tv('watched', file);
        const watched = new Map(f.texts);
        const undo = await actions.tv('unwatched', file) as () => Promise<void>;
        const fm = splitMediaFrontmatter(f.texts.get(file.path)!).fm;
        expect(fm).toMatchObject({Completed: false, Status: 'Unwatched'});
        expect(fm['Date Watched']).toBeUndefined();
        await undo();
        expect(f.texts).toEqual(watched);
    });

    it('keeps sparse numbers and does not favourite an unowned episode', async () => {
        const f = fixture(), season = f.season as unknown as TFile;
        f.season.parent!.children = [f.season];
        const text = f.original.get(season.path)!.replace('Episode 3:', 'Episode 5:');
        f.texts.set(season.path, text);
        expect((await createTvModel(f.app).episodesOf(season)).map(ep => ep.n)).toEqual([1, 2, 5]);
        for (const candidate of [text.replace('Season: 1', 'Season: 1\r\nEpisodes: 6'), text + '\r\n### Episode 2: Other\r\n']) {
            f.texts.set(season.path, candidate);
            await expect(f.bridge.seasonEpisode(season, candidate.includes('Episodes: 6') ? 6 : 2, {favorite: true})).rejects.toThrow();
            expect(f.texts.get(season.path)).toBe(candidate);
        }
    });
});

it('only infers season watches through a recorded, consistent finish', () => {
    for (const field of ['FinishedWatching', 'Date Completed', 'Date Finished', 'Finished']) {
        const fm = {Status: 'Finished', [field]: '2023-01-15'};
        expect(seasonCoversEpisode(fm, '2023-01-15')).toBe(true);
        expect(seasonCoversEpisode(fm, '2023-01-16')).toBe(false);
        expect(seasonCoversEpisode(fm, '')).toBe(false);
        expect(seasonCoversEpisode(fm, '2023-01-15', '2023-01-16')).toBe(false);
    }
    expect(seasonCoversEpisode({Status: 'Finished'}, '2023-01-15')).toBe(false);
    expect(seasonCoversEpisode({Status: 'Finished', Finished: '2023-02-01', 'Date Completed': '2023-02-02'}, '2023-01-15')).toBe(false);
});
