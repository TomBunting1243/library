import {afterEach, describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {LEGACY_MEDIA_FOLDERS} from '../src/media-folders';
import {TvProductionBridge, guideOnly} from '../src/production-bridge-tv';
import {ProductionEdits} from '../src/production-edits';
import {recoveryJournal} from '../src/queue-journal';
import {buildTvGuidePlan} from '../src/tv-guide-plan';
import {createTvModel} from '../src/tv-model';
import type {TmdbSeason} from '../src/providers/types';
import type {TvWritePlan} from '../src/tv-writer';

// Only Obsidian's host controls and vault are synthetic. Exercise the bridge's
// ordinary Update sheet, plan, Save handler and grouped ProductionEdits Undo.
vi.mock('obsidian', async original => {
    const base = await original<typeof import('obsidian')>();
    class Modal {
        modalEl = document.createElement('div');
        contentEl = this.modalEl.createDiv();
        setTitle(text: string) {this.modalEl.setAttribute('aria-label', text);}
        open() {document.body.append(this.modalEl); this.onOpen();}
        close() {this.onClose(); this.modalEl.remove();}
        onOpen() {}
        onClose() {}
    }
    class Setting {
        settingEl: HTMLElement;
        constructor(parent: HTMLElement) {this.settingEl = parent.createDiv({cls: 'setting-item'});}
        setName(text: string) {this.settingEl.createDiv({text}); return this;}
        setDesc(text: string) {this.settingEl.createDiv({text}); return this;}
        setHeading() {return this;}
        addButton(build: (button: InstanceType<typeof base.ButtonComponent>) => void) {
            build(new base.ButtonComponent(this.settingEl)); return this;
        }
    }
    return {...base, Modal, Setting};
});

afterEach(() => document.body.replaceChildren());
const facts = 'Title: Example\nStatus: Completed\nRating: A\nFavorite: true\nPhoto: "local.jpg"\nPersonal: kept # mine\n';
const choices = 'display_cover: Local.jpg\ndisplay_banner: MyBanner.jpg\n';
const prose = '## Review\nMy own words.\n![[local.jpg]]\n\n## Notes\nMore words.\n';
const review = '## Season Review\n### Episode 1: My personal heading\nMy review.\n![[local.jpg]]\n\n## Notes\nMy notes.\n';
const guide = '## Episodes\n### Episode 1: Pilot\n\n> [!success] **Pilot**\n> ![](local-photo.jpg)\n> *2026-01-01*\n> Synopsis.\n>\n\n#### Review\nMine.\n';
const first = {id: 11, season_number: 1, episode_number: 1, name: 'Provider title', overview: 'Guide.'};
const second = {...first, id: 12, episode_number: 2, name: 'Second', overview: 'Part two.', air_date: '2026-02-02'};
const note = (fm: string, body: string) => '---\n' + fm + '---\n' + body;

function fixture(body: string, episodes: TmdbSeason['episodes'] = [first], extra = '', newSeason = false) {
    installObsidianDom();
    const h = createMockApp(), folder = 'Library/TV/Example', sub = folder + '/Example (Season 1)';
    for (const path of [LEGACY_MEDIA_FOLDERS.tv, folder, sub]) h.files.set(path, new TFolder(path));
    Object.assign(h.raw.vault, {getFolderByPath: (path: string) => {
        const node = h.files.get(path);
        return node instanceof TFolder ? node : null;
    }});
    const show = h.addFile(folder + '/Example.md', note('Series: true\ntmdb_id: 5\n' + facts + choices, prose)) as unknown as TFile;
    const season = h.addFile(sub + '/Example (Season 1).md', note('Show: "[[Example]]"\nSeason: 1/1\n' + facts + extra, body)) as unknown as TFile;
    for (const file of h.raw.vault.getFiles()) file.parent!.children.push(file);
    const original = new Map(h.texts);
    const read = (file: {path: string}) => splitMediaFrontmatter(h.texts.get(file.path)!);
    h.raw.metadataCache.getFileCache = file => ({frontmatter: read(file).fm});
    const summary = {id: 7, name: 'Season 1', season_number: 1, episode_count: episodes.length};
    const seasons = newSeason ? [summary, {...summary, id: 8, season_number: 2, name: 'Season 2'}] : [summary];
    const tmdb = {
        details: async () => ({id: 5, name: 'Example', poster_path: '/p.jpg', backdrop_path: '/b.jpg',
            seasons, number_of_seasons: seasons.length, number_of_episodes: episodes.length}),
        season: async (_id: number, n: number) => ({
            ...(seasons.find(item => item.season_number === n) ?? summary), season_number: n, episodes: n === 1 ? episodes : [],
        }),
    };
    const model = {showOf: (_file: TFile | null): TFile | null => show, seasonsOf: (_show: TFile) => [season], seasonNumber: (_file: TFile) => 1};
    const plans: TvWritePlan[] = [];
    const host = {active: true, revision: 1, tv: LEGACY_MEDIA_FOLDERS.tv};
    const guidePlan = async (file: TFile, seasonOnly: boolean) => {
        const options = {library: true, active: () => host.active};
        const plan = await buildTvGuidePlan({app: h.app, model, tmdb}, file, seasonOnly, options);
        plans.push(plan);
        return plan;
    };
    const readSelection = () => ({selection: {version: 1, paths: {...LEGACY_MEDIA_FOLDERS, tv: host.tv}}, revision: host.revision});
    ProductionEdits.beginSession(h.app, {scopedBooks: true, readMediaFolders: readSelection});
    const notices: {label: string; undo?: () => unknown}[] = [];
    const edits = new ProductionEdits(h.app, (label, undo) => notices.push({label, undo}));
    const bridge = new TvProductionBridge({app: h.app, edits, guidePlan, ...model, seasonsOf: file => model.seasonsOf(file),
        seasonNumber: file => model.seasonNumber(file), showOf: file => model.showOf(file), scopedLogging: {readSelection, active: () => host.active},
        showProgress: async () => ({}),
        seasonOfEpisode: () => null, episodesOf: async () => [], isAired: () => true, kindOf: f => f === show ? 'tv-show' : 'tv-season'});
    const check = async (target: TFile) => {
        const actions = bridge.actions({} as never, target);
        await actions.tv!(target === show ? 'update-series' : 'update-season', target);
        const modal = document.querySelector<HTMLElement>('.library-update')!;
        await vi.waitFor(() => expect(modal.querySelector('[role=status]')?.textContent).not.toContain('Checking'), {interval: 5});
        return {modal, button: modal.querySelector<HTMLButtonElement>('button.mod-cta')!};
    };
    const open = async (target: TFile) => {
        const sheet = await check(target);
        expect(plans.length).toBeGreaterThan(0);
        return {...sheet, plan: plans.at(-1)!};
    };
    const save = async (target: TFile) => {
        const {button, modal, plan} = await open(target);
        expect(h.writes).toEqual([]);
        expect(button.disabled, modal.textContent ?? '').toBe(false);
        expect(button.textContent).toBe('Save');
        button.click();
        await vi.waitFor(() => expect(modal.isConnected, modal.textContent ?? '').toBe(false), {interval: 5});
        expect(notices).toHaveLength(1);
        return plan;
    };
    const undo = async () => {
        await notices[0].undo!();
        expect(h.texts).toEqual(original);
    };
    return {...h, show, season, original, read, guidePlan, tmdb, model, edits, notices, check, open, save, undo, host};
}

type Fixture = ReturnType<typeof fixture>;
async function refuseSave(h: Fixture, {button, modal}: Awaited<ReturnType<Fixture['open']>>) {
    const images = new Map(h.texts);
    expect(button.disabled).toBe(false);
    button.click();
    // Save and Mark checked consume their preview even when publication is refused.
    const status = modal.querySelector<HTMLElement>('[role=status]')!;
    await vi.waitFor(() => expect(status.textContent).toContain('Reopen the title to check before trying again.'), {interval: 5});
    expect(status.textContent).toMatch(/changed|replaced|unavailable/iu);
    expect(modal.isConnected).toBe(true);
    expect(document.activeElement).toBe(status);
    expect(button.disabled).toBe(true);
    expect(h.writes.map(write => write.path)).toEqual([]);
    expect(h.texts).toEqual(images);
    expect(h.notices).toEqual([]);
}

describe('Guide refresh checks provider identity before presenting changes', () => {
    // Season 0 has its own note and reuses Episode 1. Keep a valid second episode
    // before overriding just one parent field in a response.
    async function refresh(number: 0 | 1) {
        const h = fixture(guide, [first, second]), details = await h.tmdb.details();
        const summary = {id: 8, name: 'Specials', season_number: 0, episode_count: 2};
        let target = h.season;
        if (number === 0) {
            const source = h.original.get(h.season.path)!.replace('Season: 1/1', 'Season: 0/1');
            const special = h.addFile('Library/TV/Example/Example (Season 0).md', source) as unknown as TFile;
            special.parent!.children.push(special);
            h.original.set(special.path, source);
            h.model.seasonsOf = () => [special, h.season];
            h.model.seasonNumber = file => file === special ? 0 : 1;
            details.seasons.unshift(summary);
            target = special;
        }
        const regular = await h.tmdb.season(5, 1);
        const specials = {...summary, episodes: [first, second].map(e => ({
            ...e, id: e.id + 20, name: 'Special ' + e.episode_number, season_number: 0,
        }))};
        // Clone response metadata independently of the series summaries.
        const reply = number === 0 ? specials : {...regular, episodes: regular.episodes.map(e => ({...e}))};
        const metadata = details.seasons.find(s => s.season_number === number)!;
        h.tmdb.details = async () => details;
        h.tmdb.season = async (_id, n) => n === number ? reply : regular;
        return {h, target, metadata, reply, episode: reply.episodes[1], regular, specials};
    }

    async function rejected(h: Fixture, target: TFile) {
        const before = new Map(h.texts), details = vi.spyOn(h.tmdb, 'details');
        await expect(h.guidePlan(target, target !== h.show)).rejects.toThrow(/guide/iu);
        expect(details).toHaveBeenCalledOnce();
        const {button, modal} = await h.check(target);
        expect(details).toHaveBeenCalledTimes(2);
        expect(button.disabled).toBe(true);
        expect(modal.querySelector('[role=status]')?.textContent?.trim()).toBeTruthy();
        expect(h.texts).toEqual(before);
        expect(h.writes).toEqual([]);
        expect(h.notices).toEqual([]);
    }

    for (const number of [1, 0] as const) {
        it.each(['season ID', 'absent season ID', 'zero summary ID', 'malformed summary ID',
            'null summary ID', 'null season ID', 'duplicate episode ID',
            'summary show', 'season show', 'episode show', 'episode season ID', 'episode season number'] as const)(
            'refuses ' + (number ? 'Season 1' : 'Specials') + ' with conflicting %s', async conflict => {
                const {h, target, metadata, reply, episode} = await refresh(number);
                switch (conflict) {
                    case 'season ID': reply.id += 100; break;
                    case 'absent season ID': Reflect.deleteProperty(reply, 'id'); break;
                    case 'zero summary ID': metadata.id = 0; break;
                    case 'malformed summary ID': Object.assign(metadata, {id: 'bogus'}); break;
                    case 'null summary ID': Object.assign(metadata, {id: null}); break;
                    case 'null season ID': Object.assign(reply, {id: null}); break;
                    case 'duplicate episode ID': episode.id = reply.episodes[0].id; break;
                    case 'summary show': Object.assign(metadata, {show_id: 6}); break;
                    case 'season show': Object.assign(reply, {show_id: 6}); break;
                    case 'episode show': Object.assign(episode, {show_id: 6}); break;
                    case 'episode season ID': Object.assign(episode, {season_id: metadata.id + 100}); break;
                    case 'episode season number': episode.season_number = number === 0 ? 1 : 0; break;
                }
                await rejected(h, target);
            });

        it.each(['matching', 'omitted', 'null', 'both season IDs absent'] as const)(
            'accepts ' + (number ? 'Season 1' : 'Specials') + ' with %s optional parent metadata', async mode => {
                const {h, target, metadata, reply, episode} = await refresh(number);
                if (mode === 'both season IDs absent') {
                    Reflect.deleteProperty(metadata, 'id');
                    Reflect.deleteProperty(reply, 'id');
                } else if (mode === 'omitted') Reflect.deleteProperty(episode, 'season_number');
                else {
                    for (const node of [metadata, reply, episode]) Object.assign(node, {show_id: mode === 'null' ? null : 5});
                    Object.assign(episode, {season_id: mode === 'null' ? null : metadata.id,
                        season_number: mode === 'null' ? null : number});
                }
                const plan = await h.save(target);
                expect(plan.documents.map(doc => doc.path)).toEqual([target.path]);
                expect(h.writes.map(write => write.path)).toEqual([target.path]);
                expect(h.read(target).body).toContain('### Episode 2: ' + (number ? 'Second' : 'Special 2'));
                expect(h.read(target).body).toContain('#### Review\nMine.');
                await h.undo();
            });
    }

    it('refuses requested Specials when the series summary omits Season 0', async () => {
        const {h, target} = await refresh(0);
        const details = await h.tmdb.details();
        details.seasons = details.seasons.filter(s => s.season_number !== 0);
        await rejected(h, target);
    });

    it('refuses a coherent Season 2 reply for requested Specials', async () => {
        const {h, target, reply} = await refresh(0);
        reply.season_number = 2;
        for (const episode of reply.episodes) episode.season_number = 2;
        await rejected(h, target);
    });

    it('refuses one season ID shared by Specials and Season 1 even when each reply matches its summary', async () => {
        const {h, metadata, reply, regular} = await refresh(0);
        metadata.id = regular.id;
        reply.id = regular.id;
        await rejected(h, h.show);
    });

    it('refuses the same provider episode ID for Episode 1 in Specials and Season 1', async () => {
        const {h, reply, regular} = await refresh(0);
        reply.episodes[0].id = regular.episodes[0].id;
        await rejected(h, h.show);
    });

    it('refuses the same provider episode ID across two regular seasons', async () => {
        const h = fixture(guide, [first], '', true), fetch = h.tmdb.season;
        h.tmdb.season = async (id, n) => n === 2
            ? {...await fetch(id, n), episodes: [{...first, season_number: 2}]}
            : fetch(id, n);
        await rejected(h, h.show);
    });

    it('rejects a series refresh when internally consistent Specials and Season 1 replies are swapped', async () => {
        const {h, regular, specials} = await refresh(0);
        h.tmdb.season = async (_id, n) => n === 1 ? specials : regular;
        await rejected(h, h.show);
    });
});

describe('TV guide request lifetime', () => {
    it('stops the production Update sheet between series details and the first season on plugin unload', async () => {
        const h = fixture(guide);
        const {default: LibraryPlugin} = await import('../src/main');
        const proof = vi.spyOn(await import('../src/runtime-proof'), 'verifyRuntime').mockResolvedValue(true);
        const network = vi.fn(async () => {throw Error('Unexpected network');});
        vi.stubGlobal('fetch', network);
        Object.assign(h.raw.metadataCache, {on: h.raw.vault.on, offref: h.raw.vault.offref});
        const plugin = new LibraryPlugin(h.app, {id: 'jack-library', name: 'Library', version: '0.7.0',
            description: 'Synthetic', author: 'Test', minAppVersion: '1.11.4'});
        Object.assign(plugin, {loadData: async () => ({mediaFolders: {version: 1, paths: LEGACY_MEDIA_FOLDERS}}),
            addCommand: vi.fn(), addSettingTab: vi.fn(), registerMarkdownCodeBlockProcessor: vi.fn()});
        let resume!: () => void;
        const pending = new Promise<void>(resolve => {resume = resolve;});
        const details = vi.fn(async () => {await pending; return h.tmdb.details();});
        const season = vi.fn(h.tmdb.season);
        try {
            plugin.load();
            expect(await plugin.readyPromise).toBe(true);
            await plugin.index.ready;
            Object.assign(plugin.api!.pages, h.model, {kindOf: (target: TFile) => target === h.show ? 'tv-show' : 'tv-season'});
            // The lazy provider is itself a proxy. Replace that port on this synthetic app.
            Object.assign(plugin.api!.providers, {tmdb: {details, season}});
            const actions = plugin.productionBridge!.actions({} as never, h.show);
            await actions.tv!('update-series', h.show);
            const modal = document.querySelector<HTMLElement>('.library-update')!;
            await vi.waitFor(() => expect(details).toHaveBeenCalledOnce(), {interval: 5});
            expect(modal.textContent).toContain('Checking TMDB');
            plugin.unload();
            resume();
            await vi.waitFor(() => expect(modal.isConnected).toBe(false), {interval: 5});
            expect(season).not.toHaveBeenCalled();
            expect(network).not.toHaveBeenCalled();
            expect(h.writes).toEqual([]);
        } finally {
            plugin.unload();
            resume();
            proof.mockRestore();
            vi.unstubAllGlobals();
        }
    });

    it.each(['initial', 'local read', 'season', 'specials', 'final result'] as const)(
        'starts no further request after losing the owner (%s)', async phase => {
            const h = fixture(guide, [first], '', phase === 'season');
            if (phase === 'specials') {
                const summary = await h.tmdb.details();
                summary.seasons.unshift({id: 8, name: 'Specials', season_number: 0, episode_count: 1});
                const special = h.addFile('Library/TV/Example/Example (Season 0).md',
                    h.original.get(h.season.path)!.replace('Season: 1/1', 'Season: 0/1')) as unknown as TFile;
                h.model.seasonsOf = () => [special, h.season];
                h.model.seasonNumber = file => file === special ? 0 : 1;
            }
            const read = h.raw.vault.adapter.read, fetch = h.tmdb.season;
            const reads = vi.spyOn(h.raw.vault.adapter, 'read').mockImplementation(async path => {
                if (phase === 'local read') h.host.active = false;
                return read(path);
            });
            const details = vi.spyOn(h.tmdb, 'details');
            const seasons = vi.spyOn(h.tmdb, 'season').mockImplementation(async (id, n) => {
                h.host.active = false;
                return fetch(id, n);
            });
            if (phase === 'initial') h.host.active = false;
            const plan = h.guidePlan(h.show, false);
            await plan.catch(() => undefined);
            if (phase === 'initial' || phase === 'local read') {
                expect(reads).toHaveBeenCalledTimes(phase === 'initial' ? 0 : 1);
                expect(details).not.toHaveBeenCalled();
                expect(seasons).not.toHaveBeenCalled();
            } else {
                expect(details).toHaveBeenCalledOnce();
                expect(seasons.mock.calls).toEqual([[5, 1]]);
            }
            await expect(plan).rejects.toThrow(/no longer active/iu);
            expect(h.writes).toEqual([]);
        });
});

describe('TV guide season ownership', () => {
    const originalLink = 'Show: "[[Example]]"';
    function family() {
        const h = fixture(guide);
        const parent = h.show.parent!, sub = h.season.parent!;
        Object.assign(sub, {parent});
        parent.children.push(sub);
        const real = createTvModel(h.app, {libraryRoot: () => h.host.tv, followPreviewSource: false});
        Object.assign(h.model, {showOf: real.showOf, seasonsOf: real.seasonsOf, seasonNumber: real.seasonNumber});
        const another = (name: string) => {
            const other = 'Library/TV/Other';
            h.files.set(other, new TFolder(other));
            return h.addFile(other + '/' + name + '.md', note('Title: Other\nSeries: true\ntmdb_id: 6\n', 'Other guide.'));
        };
        return {...h, another};
    }
    it.each([
        ['series', 'Show: "[[Library/TV/Other/Other|Example]]"'],
        ['season', 'Show: "[[Other]]"'],
        ['checked', 'Show: "[[Other]]"'],
        ['season', 'Show: ["[[Example]]", "[[Other]]"]'],
        ['series', originalLink + '\nSeries: "[[Other]]"'],
        ['season', 'Show: "[[Example]] [[Other]]"'],
        ['series', 'Show: "[[Library/TV/Other/Example]]"'],
        ['season', 'Show: "[[Missing]]"'],
        ['season', 'Show:'],
        ['series', '# Show link removed'],
        ['season', 'Show: "[[Example]]"\nShow: "[[Other]]"'],
    ] as const)('refuses a stale cached season before the first provider request (%s, %s)', async (mode, link) => {
        const h = family();
        h.another('Other');
        if (mode === 'checked') h.texts.set(h.season.path, (await h.guidePlan(h.season, true)).documents[0].content);
        const cached = h.read(h.season).fm;
        h.raw.metadataCache.getFileCache = file => ({frontmatter: file.path === h.season.path ? cached : h.read(file).fm});
        const raw = h.texts.get(h.season.path)!.replace(originalLink, link);
        expect(raw).toContain(link);
        h.texts.set(h.season.path, raw);
        const before = new Map(h.texts), details = vi.spyOn(h.tmdb, 'details'), request = vi.spyOn(h.tmdb, 'season');
        expect(h.model.showOf(h.season)).toBe(h.show);
        expect(h.model.seasonsOf(h.show)).toEqual([h.season]);
        const {modal, button} = await h.check(mode === 'series' ? h.show : h.season);
        // Exercise the actual primary control if the stale sheet offers one.
        if (!button.disabled) {
            button.click();
            await vi.waitFor(() => expect(!modal.isConnected || !button.disabled).toBe(true), {interval: 5});
        }
        expect(h.writes.map(write => write.path)).toEqual([]);
        expect(h.texts).toEqual(before);
        expect(h.notices).toEqual([]);
        expect(details).not.toHaveBeenCalled();
        expect(request).not.toHaveBeenCalled();
        expect(button.disabled).toBe(true);
        expect(modal.querySelector('[role=status]')?.textContent).toMatch(/show link/iu);
        expect(modal.textContent).not.toMatch(/TMDB|Try again/iu);
    });
    it('keeps the provider retry for a real failed request', async () => {
        const h = family(), details = vi.spyOn(h.tmdb, 'details').mockRejectedValueOnce(Error('Provider unavailable'));
        const {modal, button} = await h.check(h.season);
        expect(button.disabled).toBe(true);
        expect(modal.textContent).toContain('TMDB didn’t answer');
        [...modal.querySelectorAll('button')].find(control => control.textContent === 'Try again')!.click();
        await vi.waitFor(() => expect(button.disabled).toBe(false), {interval: 5});
        expect(button.textContent).toBe('Save');
        expect(details).toHaveBeenCalledTimes(2);
        expect(h.writes).toEqual([]);
    });
    it.each([
        'Show: "Example"',
        'Show:\n  - "[[Example|My show]]"\nSeries: true',
        'Show: "[[Library/TV/Example/Example.md#Overview|Alias]]"',
        'Show: "[[Example]]"\nSeries: "[[Library/TV/Example/Example]]"',
        'Show:',
        '',
    ])('retains legitimate season associations and exact Undo (%s)', async link => {
        const h = family();
        const source = '\uFEFF' + h.original.get(h.season.path)!.replace(originalLink, link).replace(/\n/gu, '\r\n');
        h.original.set(h.season.path, source);
        h.texts.set(h.season.path, source);
        if (link.includes('#Overview')) {
            const other = h.another('Example');
            h.original.set(other.path, h.texts.get(other.path)!);
        }
        const read = vi.spyOn(h.raw.vault.adapter, 'read');
        await h.save(h.season);
        expect(read.mock.calls.every(([path]) => path === h.season.path)).toBe(true);
        expect(h.writes.map(write => write.path)).toEqual([h.season.path]);
        const saved = h.texts.get(h.season.path)!;
        if (link) expect(saved).toContain(link.replace(/\n/gu, '\r\n'));
        expect(saved).toContain('### Episode 1: Provider title');
        await h.undo();
    });

    it.each(['Save', 'Mark checked'] as const)('rejects a short link that became ambiguous at %s', async action => {
        const h = family();
        if (action === 'Mark checked') h.texts.set(h.season.path, (await h.guidePlan(h.season, true)).documents[0].content);
        const sheet = await h.open(h.season);
        expect(sheet.button.textContent).toBe(action);
        h.another('Example');
        expect(h.model.showOf(h.season)).toBe(h.show);
        await refuseSave(h, sheet);
    });

    it('refuses a changed season link in the outgoing guide before either publication', async () => {
        const h = family();
        h.another('Other');
        const sheet = await h.open(h.show);
        const season = sheet.plan.documents.find(doc => doc.path === h.season.path)!;
        season.content = season.content.replace(originalLink, 'Show: "[[Other]]"');
        expect(season.content).toContain('[[Other]]');
        await refuseSave(h, sheet);
    });
    it('refuses a short link that no longer resolves to the pinned show inside the first publication', async () => {
        const h = family(), sheet = await h.open(h.show), process = h.raw.vault.process;
        const other = h.another('Other');
        vi.spyOn(h.raw.vault, 'process').mockImplementationOnce((file, change) => {
            h.raw.metadataCache.getFirstLinkpathDest = () => other;
            return process(file, change);
        });
        await refuseSave(h, sheet);
    });
    it('rejects a competing guide for the same season that appears while the season sheet is open', async () => {
        const h = family(), sheet = await h.open(h.season);
        const other = h.addFile(h.season.parent!.path + '/Other (Season 1).md', h.original.get(h.season.path)!);
        other.parent!.children.push(other);
        expect(h.model.seasonsOf(h.show)).toHaveLength(2);
        await refuseSave(h, sheet);
    });

    it.each(['series', 'season'] as const)('rechecks %s membership inside the actual publication callback', async mode => {
        const h = family(), sheet = await h.open(mode === 'series' ? h.show : h.season), process = h.raw.vault.process;
        vi.spyOn(h.raw.vault, 'process').mockImplementationOnce((file, change) => {
            h.model.seasonsOf = () => [];
            return process(file, change);
        });
        await refuseSave(h, sheet);
    });
});

describe('TV Update owns the reviewed selection and note handles', () => {
    it.each(['show', 'season'] as const)('never adopts an identical replacement %s at Save', async target => {
        const h = fixture(guide), sheet = await h.open(h.show);
        const {path} = h[target];
        expect(h.addFile(path, h.original.get(path)!)).not.toBe(h[target]);
        await refuseSave(h, sheet);
    });

    it.each(['provider wait', 'preview', 'first process'] as const)(
        'keeps the original folder handles through the %s', async phase => {
            const h = fixture(guide);
            const path = h.show.parent!.path;
            const swap = () => h.files.set(path, new TFolder(path));
            if (phase === 'provider wait') {
                const fetch = h.tmdb.season;
                vi.spyOn(h.tmdb, 'season').mockImplementation((id, n) => {swap(); return fetch(id, n);});
            }
            const sheet = await h.open(h.show);
            if (phase === 'preview') swap();
            if (phase === 'first process') {
                const process = h.raw.vault.process;
                vi.spyOn(h.raw.vault, 'process').mockImplementationOnce((target, change) => {swap(); return process(target, change);});
            }
            await refuseSave(h, sheet);
        });

    it.each(['revision', 'local edit', 'BOM', 'host stopped'] as const)(
        'preflights every target before attempting the first change (%s)', async variant => {
            const h = fixture(guide), sheet = await h.open(h.show);
            const process = vi.spyOn(h.raw.vault, 'process');
            if (variant === 'revision') h.host.revision += 2; // away and back to the same folder
            if (variant === 'local edit') h.texts.set(h.show.path, h.original.get(h.show.path) + 'Newer text.');
            if (variant === 'BOM') h.texts.set(h.show.path, '\uFEFF' + h.original.get(h.show.path));
            if (variant === 'host stopped') h.host.active = false;
            await refuseSave(h, sheet);
            expect(process).not.toHaveBeenCalled();
        });

    it('checks a reviewed but unchanged season before updating only the show', async () => {
        const h = fixture(guide);
        h.texts.set(h.season.path, (await h.guidePlan(h.season, true)).documents[0].content);
        const sheet = await h.open(h.show);
        expect(sheet.plan.documents.map(doc => doc.path)).toEqual([h.show.path]);
        h.texts.set(h.season.path, h.texts.get(h.season.path) + 'Later review.');
        await refuseSave(h, sheet);
    });

    it.each(['membership', 'series identity', 'provider ID'] as const)(
        'refuses a change to the reviewed series association (%s)', async variant => {
            const h = fixture(guide);
            const sheet = await h.open(variant === 'membership' ? h.show : h.season);
            if (variant === 'membership') h.model.seasonsOf = () => [];
            if (variant === 'series identity') h.addFile(h.show.path, h.original.get(h.show.path)!);
            if (variant === 'provider ID') h.texts.set(h.show.path, h.original.get(h.show.path)!.replace('tmdb_id: 5', 'tmdb_id: 6'));
            await refuseSave(h, sheet);
        });

    it('checks the second identity inside the first publication callback', async () => {
        const h = fixture(guide), sheet = await h.open(h.show);
        const process = h.raw.vault.process;
        vi.spyOn(h.raw.vault, 'process').mockImplementationOnce((target, change) => {
            expect(target.path).toBe(h.season.path);
            h.addFile(h.show.path, h.original.get(h.show.path)!);
            return process(target, change);
        });
        await refuseSave(h, sheet);
    });

    it('keeps a successful pair undoable after the TV selection changes', async () => {
        const h = fixture(guide), replace = vi.spyOn(h.edits, 'replace');
        await h.save(h.show);
        h.host.tv = 'Elsewhere';
        h.host.revision++;
        await h.undo();
        const [docs, , , options] = replace.mock.calls[0];
        expect(docs.map(doc => doc.expectedIdentity?.file)).toEqual([h.season, h.show]);
        for (const doc of docs) {
            expect(doc.expectedIdentity?.file).toBe(doc.file);
            expect(doc.expectedIdentity?.path).toBe(doc.file.path);
            expect(doc.validate).toBeTypeOf('function');
        }
        expect(options?.guard?.()).toBe(true);
        expect(options?.exactText).toBe(true);
    });

    it.each(['first acknowledgement', 'second process'] as const)(
        'can restore its first write even if reassigned during the %s', async phase => {
            const h = fixture(guide), {button, modal} = await h.open(h.show);
            const process = h.raw.vault.process;
            const reassign = () => {h.host.tv = 'Other/Shows'; h.host.revision++;};
            vi.spyOn(h.raw.vault, 'process').mockImplementation(async (target, change) => {
                if (phase === 'second process' && target.path === h.show.path) reassign();
                const result = await process(target, change);
                if (phase === 'first acknowledgement' && h.writes.length === 1) reassign();
                return result;
            });
            button.click();
            await vi.waitFor(() => expect(modal.querySelector('[role=status]')?.textContent).toMatch(/changed/iu), {interval: 5});
            expect(h.texts).toEqual(h.original);
            expect(h.writes.map(w => w.path)).toEqual([h.season.path, h.season.path]);
            expect(h.notices).toEqual([]);
        });

    it.each(['before', 'after'] as const)('stops on unload %s the first publication, without starting another', async phase => {
        const h = fixture(guide), {button} = await h.open(h.show);
        const journal = vi.spyOn(recoveryJournal(h.app), 'retainRollback');
        const process = h.raw.vault.process, replace = vi.spyOn(h.edits, 'replace');
        const unload = () => {h.host.active = false; ProductionEdits.dispose(h.app);};
        const attempt = vi.spyOn(h.raw.vault, 'process').mockImplementationOnce(async (target, change) => {
            if (phase === 'before') unload();
            const result = await process(target, change);
            if (phase === 'after') unload();
            return result;
        });
        button.click();
        await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce(), {interval: 5});
        await expect(replace.mock.results[0].value).rejects.toThrow(/disposed/u);
        expect(attempt).toHaveBeenCalledOnce();
        expect(h.texts.get(h.show.path)).toBe(h.original.get(h.show.path));
        expect(h.notices).toEqual([]);
        if (phase === 'before') {
            expect(h.writes).toEqual([]);
            expect(journal).not.toHaveBeenCalled();
        } else {
            // ProductionEdits cannot write a compensation after unload. It retains
            // its exact original receipt in the host journal, with no success toast.
            expect(h.writes.map(w => w.path)).toEqual([h.season.path]);
            expect(journal).toHaveBeenCalledWith([{file: h.season, path: h.season.path,
                before: h.original.get(h.season.path), after: h.writes[0].content, exactText: true}]);
        }
    });

    it.each(['before callback', 'after callback', 'lost acknowledgement', 'foreign note', 'replacement', 'changed BOM'] as const)(
        'keeps just the outstanding exact guide receipt on interrupted Undo (%s)', async mode => {
            const h = fixture(guide);
            await h.save(h.show);
            const saved = new Map(h.texts), undo = h.notices[0].undo!;
            const process = h.raw.vault.process.bind(h.raw.vault);
            vi.spyOn(h.raw.vault, 'process').mockImplementationOnce(process).mockImplementationOnce(async (file, change) => {
                expect(file).toBe(h.season);
                if (mode === 'lost acknowledgement') await process(file, change);
                if (mode === 'after callback') change(h.texts.get(file.path)!);
                throw Error('Interrupted season restore');
            });
            if (mode === 'lost acknowledgement') {
                await undo();
                expect(h.texts).toEqual(h.original);
                expect(h.writes).toHaveLength(4);
                return;
            }
            const error = await Promise.resolve(undo()).catch(reason => reason);
            expect(h.texts.get(h.show.path)).toBe(h.original.get(h.show.path));
            expect(h.texts.get(h.season.path)).toBe(saved.get(h.season.path));
            expect(error).toMatchObject({retryableUndo: true, message: expect.stringContaining(h.season.path)});
            expect(String(error)).not.toContain(h.show.path);
            expect(h.notices).toHaveLength(1);
            const authored = h.original.get(h.show.path) + 'A new Review.\n';
            h.texts.set(h.show.path, authored);
            h.host.revision++;
            h.host.tv = 'Moved/TV';
            if (mode === 'foreign note' || mode === 'changed BOM' || mode === 'replacement') {
                if (mode === 'replacement') h.addFile(h.season.path, saved.get(h.season.path)!);
                else h.texts.set(h.season.path, (mode === 'changed BOM' ? '\uFEFF' : 'Another owner\n') + saved.get(h.season.path)!);
                const snapshot = new Map(h.texts);
                await expect(undo()).rejects.toThrow(h.season.path);
                expect(h.texts).toEqual(snapshot);
                expect(h.writes).toHaveLength(3);
                return;
            }
            await undo();
            expect(h.texts.get(h.show.path)).toBe(authored);
            expect(h.texts.get(h.season.path)).toBe(h.original.get(h.season.path));
            expect(h.writes.map(w => w.path)).toEqual([h.season.path, h.show.path, h.show.path, h.season.path]);
            await expect(undo()).rejects.toThrow();
            expect(h.writes).toHaveLength(4);
        });

    it.each(['unreadable', 'stat drift', 'unload'] as const)('keeps an unverified guide restoration from advancing on %s', async failure => {
        const h = fixture(guide);
        await h.save(h.show);
        const saved = new Map(h.texts), undo = h.notices[0].undo!, {adapter} = h.raw.vault;
        const read = adapter.read.bind(adapter);
        let blocked = false;
        vi.spyOn(adapter, 'read').mockImplementation(async path => {
            const current = await read(path);
            if (path === h.show.path && h.writes.length === 3 && !blocked) {
                blocked = true;
                if (failure === 'unreadable') throw Error('Temporarily unavailable');
                if (failure === 'stat drift') h.show.stat.mtime++;
                if (failure === 'unload') {h.host.active = false; ProductionEdits.dispose(h.app);}
            }
            return current;
        });
        if (failure === 'unload') await undo();
        else await expect(undo()).rejects.toMatchObject({retryableUndo: true});
        expect(blocked).toBe(true);
        expect(h.texts.get(h.show.path)).toBe(h.original.get(h.show.path));
        expect(h.texts.get(h.season.path)).toBe(saved.get(h.season.path));
        if (failure === 'unload') {
            ProductionEdits.beginSession(h.app);
            await undo();
            expect(h.writes).toHaveLength(3);
        } else {
            await h.undo();
            expect(h.writes.map(w => w.path)).toEqual([h.season.path, h.show.path, h.show.path, h.season.path]);
        }
    });

    it('stops an old Undo after a new host activation', async () => {
        const h = fixture(guide);
        await h.save(h.show);
        const after = new Map(h.texts);
        ProductionEdits.beginSession(h.app);
        await h.notices[0].undo!();
        expect(h.texts).toEqual(after);
        expect(h.writes).toHaveLength(2);
        expect(h.notices).toHaveLength(1);
    });

    it('rejects even a BOM-only change before Undo without restoring the other note', async () => {
        const h = fixture(guide);
        await h.save(h.show);
        h.texts.set(h.season.path, '\uFEFF' + h.texts.get(h.season.path));
        const after = new Map(h.texts);
        await expect(h.notices[0].undo!()).rejects.toThrow('newer edits prevent Undo');
        expect(h.texts).toEqual(after);
    });

    it.each(['edited', 'reassigned', 'unchanged'] as const)('guards the no-diff Mark checked path (%s)', async variant => {
        const h = fixture(guide);
        const before = '\uFEFF' + (await h.guidePlan(h.season, true)).documents[0].content.replace(/\n/gu, '\r\n');
        h.texts.set(h.season.path, before);
        h.original.set(h.season.path, before);
        const sheet = await h.open(h.season);
        expect(sheet.button.textContent).toBe('Mark checked');
        if (variant === 'edited') h.texts.set(h.season.path, before + 'New thoughts.');
        if (variant === 'reassigned') h.host.revision += 2;
        if (variant !== 'unchanged') return refuseSave(h, sheet);
        sheet.button.click();
        await vi.waitFor(() => expect(h.notices).toHaveLength(1), {interval: 5});
        expect(h.writes.map(w => w.path)).toEqual([h.season.path]);
        expect(h.read(h.season).fm.Updated).toMatch(/^\d{4}-\d\d-\d\d$/u);
        expect(h.texts.get(h.season.path)!.replace(/^Updated: .+\r\n/mu, '')).toBe(before);
        h.host.revision++;
        await h.undo();
    });
});

describe('Library TV guide refresh through the reviewed Save', () => {
    it('leaves an Episode heading in Season Review untouched when the guide is absent', async () => {
        const h = fixture(review);
        const plan = await h.save(h.show);
        expect(h.read(h.season).body).toBe(review);
        expect(plan.changes.some(change => change.label === 'Episode 1 guide')).toBe(false);
        expect(h.read(h.show).body).toBe(prose);
        expect(h.read(h.season).fm).toMatchObject({Status: 'Completed', Rating: 'A', Favorite: true});
        await h.undo();
    });

    it('keeps the local Markdown photo in the still slot and the separate embeds and review', async () => {
        const h = fixture(prose + '\n' + guide);
        await h.save(h.season);
        const saved = h.read(h.season).body;
        expect(saved).toContain('> ![](local-photo.jpg)\n');
        expect(saved).toContain(prose);
        expect(saved).toContain('#### Review\nMine.\n');
        expect(h.texts.get(h.show.path)).toBe(h.original.get(h.show.path));
        await h.undo();
    });

    it('does not populate a competing Cover or Banner over the saved display choices', async () => {
        const h = fixture(review);
        const plan = await h.save(h.show);
        expect(h.read(h.show).fm).toMatchObject({display_cover: 'Local.jpg', display_banner: 'MyBanner.jpg', Photo: 'local.jpg'});
        expect(h.read(h.show).fm).not.toHaveProperty('Cover');
        expect(h.read(h.show).fm).not.toHaveProperty('Banner');
        for (const doc of plan.documents) expect(guideOnly(doc.before!, doc.content)).toEqual([]);
        await h.undo();
    });

    it('offers Save for a new episode inside an existing guide even when no other fields change', async () => {
        const h = fixture('## Episodes\n### Episode 1: Provider title\n\n> [!success] **Provider title**\n> *TBA*\n> Guide.\n>\n',
            [first, second], 'Cover: Local.jpg\nEpisodes: 2\nNetwork: Unknown\nCreated By: ""\nDate Aired:\n');
        const {modal, button, plan} = await h.open(h.season);
        expect(button.disabled, JSON.stringify({changes: plan.changes, preview: modal.textContent})).toBe(false);
        expect(plan.changes).toEqual([{group: 'Changed', label: expect.stringContaining('Episode 2 added')}]);
        expect(modal.textContent).not.toContain('not added');
        button.click();
        await vi.waitFor(() => expect(h.notices).toHaveLength(1), {interval: 5});
        expect(h.read(h.season).body).toContain('### Episode 2: Second');
        await h.undo();
    });

    it('saves the two reviewed existing notes once, reopens their bytes and undoes the pair exactly', async () => {
        const tracked = 'ep-1-rating: A-\nep-1-watched: 2026-03-03\nep-1-favorite: true\narr_state: "kept"\n';
        const updated = {...first, air_date: '2026-02-01', still_path: '/new.jpg', runtime: 32};
        const h = fixture(review + '\n' + guide, [updated, second], tracked + choices, true);
        const original = '\uFEFF' + h.original.get(h.season.path)!.replace(/\n/gu, '\r\n');
        h.texts.set(h.season.path, original);
        h.original.set(h.season.path, original);
        const {modal, button, plan} = await h.open(h.show);
        expect(h.writes).toEqual([]);
        expect(plan.documents.filter(doc => doc.before === undefined)).toHaveLength(1);
        expect(modal.textContent).toContain('Season 2) · not added');
        expect(plan.changes).toContainEqual({group: 'Changed', label: 'Episode 1 guide'});
        button.click();
        button.click();
        await vi.waitFor(() => expect(h.notices).toHaveLength(1), {interval: 5});
        expect(h.writes.map(w => w.path)).toEqual([h.season.path, h.show.path]);
        expect(h.texts.size).toBe(2);
        const saved = h.texts.get(h.season.path)!;
        expect(saved.startsWith('\uFEFF---\r\n')).toBe(true);
        expect(saved).toContain((facts + tracked + choices).replace(/\n/gu, '\r\n'));
        const reopened = splitMediaFrontmatter(await h.app.vault.read(h.season));
        expect(reopened.fm).toMatchObject({Episodes: 2, Favorite: true, Updated: expect.any(String), Status: 'Completed'});
        expect(reopened.fm).not.toHaveProperty('Cover');
        expect(reopened.body).toBe(plan.documents.find(doc => doc.path === h.season.path)!.content.split('\r\n---\r\n')[1]);
        expect(reopened.body).toContain(review.replace(/\n/gu, '\r\n'));
        expect(reopened.body).toContain('> [!success] **Provider title**\r\n> ![](local-photo.jpg)\r\n> *2026-02-01 • 32m*\r\n> Synopsis.\r\n>');
        expect(reopened.body).toContain('#### Review\r\nMine.\r\n\r\n### Episode 2: Second');
        expect((await h.guidePlan(h.show, false)).documents.filter(doc => doc.before !== undefined)).toEqual([]);
        await h.undo();
        expect(h.writes.slice(2).map(w => w.path)).toEqual([h.show.path, h.season.path]);
    });

    it('refuses a tampered personal field at the final guideOnly check before either write', async () => {
        const h = fixture(guide);
        const {button, modal, plan} = await h.open(h.show);
        const doc = plan.documents.find(item => item.path === h.show.path)!;
        doc.content = doc.content.replace('Status: Completed', 'Status: Abandoned');
        expect(guideOnly(doc.before!, doc.content)).toEqual(['Status']);
        button.click();
        await vi.waitFor(() => expect(modal.textContent).toContain('an update may not change Status'), {interval: 5});
        expect(h.writes).toEqual([]);
        expect(h.notices).toEqual([]);
    });

    it('uses the pre-request source when a local edit arrives during the provider wait', async () => {
        const h = fixture(guide), fetch = h.tmdb.season;
        const local = h.original.get(h.season.path)!.replaceAll('Pilot', 'My revised title');
        vi.spyOn(h.tmdb, 'season').mockImplementation((id, n) => {
            h.texts.set(h.season.path, local);
            return fetch(id, n);
        });
        const plan = await h.guidePlan(h.season, true);
        expect(plan.documents[0].before).toBe(h.original.get(h.season.path));
        expect(h.texts.get(h.season.path)).toBe(local);
        expect(h.writes).toEqual([]);
    });

    it('keeps specials separate from Season 1 when both use a ratio and Episode 1', async () => {
        const h = fixture(guide), details = await h.tmdb.details();
        const special = h.addFile('Library/TV/Example/Example (Season 0).md',
            h.original.get(h.season.path)!.replace('Season: 1/1', 'Season: 0/1')) as unknown as TFile;
        const summary = {id: 8, name: 'Specials', season_number: 0, episode_count: 1};
        h.model.seasonsOf = () => [special, h.season];
        h.model.seasonNumber = file => file === special ? 0 : 1;
        h.tmdb.details = async () => ({...details, seasons: [summary, ...details.seasons]});
        const fetch = h.tmdb.season;
        h.tmdb.season = async (id, n) => n === 0 ? {...summary, episodes: [{...first, id: 13, name: 'Special', season_number: 0}]} : fetch(id, n);
        const plan = await h.guidePlan(special, true);
        expect(plan.documents.map(doc => doc.path)).toEqual([special.path]);
        expect(plan.documents[0].content).toContain('### Episode 1: Special');
        expect(h.writes).toEqual([]);
    });

    it.each(['duplicate season', 'conflicting number', 'invalid number', 'conflicting provider', 'duplicate episode'])(
        'refuses ambiguous guide ownership before offering a write (%s)', async variant => {
            const h = fixture(guide, variant === 'duplicate episode' ? [first, first] : [first]);
            if (variant === 'duplicate season') {
                const other = h.addFile('Library/TV/Example/Other (Season 1).md', h.original.get(h.season.path)!) as unknown as TFile;
                h.model.seasonsOf = () => [h.season, other];
            } else if (variant === 'conflicting provider') {
                const details = await h.tmdb.details();
                h.tmdb.details = async () => ({...details, id: 6});
            } else if (variant !== 'duplicate episode') {
                const value = variant === 'conflicting number' ? '2/2' : '1 copy';
                h.texts.set(h.season.path, h.original.get(h.season.path)!.replace('Season: 1/1', 'Season: ' + value));
            }
            await expect(h.guidePlan(h.show, false)).rejects.toThrow(/guide/iu);
            expect(h.writes).toEqual([]);
        });

    it.each(['rejected', 'published then rejected', 'newer edit after publication'])(
        'preserves the original error and recovers only the owned bytes on the second write (%s)', async mode => {
            const h = fixture(guide);
            const failure = Error('Second note interrupted'), replace = vi.spyOn(h.edits, 'replace');
            const process = h.raw.vault.process.bind(h.raw.vault);
            let interrupted = false;
            vi.spyOn(h.raw.vault, 'process').mockImplementation(async (file, change) => {
                if (file.path !== h.show.path || interrupted) return process(file, change);
                interrupted = true;
                if (mode !== 'rejected') await process(file, change);
                if (mode === 'newer edit after publication') h.texts.set(file.path, h.texts.get(file.path) + 'Newer text.');
                throw failure;
            });
            const {button, modal} = await h.open(h.show);
            button.click();
            await vi.waitFor(() => expect(modal.textContent).toContain(failure.message), {interval: 5});
            await expect(replace.mock.results[0].value).rejects.toBe(failure);
            expect(h.notices).toEqual([]);
            expect(h.texts.get(h.season.path)).toBe(h.original.get(h.season.path));
            if (mode === 'newer edit after publication') expect(h.texts.get(h.show.path)).toBe(h.writes[1].content + 'Newer text.');
            else expect(h.texts).toEqual(h.original);
            expect(h.writes.filter(w => w.path === h.show.path)).toHaveLength(mode === 'rejected' ? 0 : mode === 'published then rejected' ? 2 : 1);
        });

    it('recovers the first write when a user edits the second note while Save is waiting', async () => {
        const h = fixture(guide), process = h.raw.vault.process.bind(h.raw.vault);
        let resume!: () => void;
        const pending = new Promise<void>(resolve => {resume = resolve;});
        vi.spyOn(h.raw.vault, 'process').mockImplementation(async (file, change) => {
            if (file.path === h.show.path) await pending;
            return process(file, change);
        });
        const {button, modal} = await h.open(h.show);
        button.click();
        await vi.waitFor(() => expect(h.writes.map(w => w.path)).toEqual([h.season.path]), {interval: 5});
        const local = h.original.get(h.show.path) + 'Authored during Save.';
        h.texts.set(h.show.path, local);
        resume();
        await vi.waitFor(() => expect(modal.textContent).toContain('note changed'), {interval: 5});
        expect(h.writes.map(w => w.path)).toEqual([h.season.path, h.season.path]);
        expect(h.texts.get(h.season.path)).toBe(h.original.get(h.season.path));
        expect(h.texts.get(h.show.path)).toBe(local);
        expect(h.notices).toEqual([]);
    });

    it('refuses a retained Save after unload and a grouped Undo after a newer edit', async () => {
        const stale = fixture(guide), {button, modal} = await stale.open(stale.show);
        ProductionEdits.dispose(stale.app);
        button.click();
        await vi.waitFor(() => expect(modal.textContent).toContain('note changed'), {interval: 5});
        expect(stale.writes).toEqual([]);
        expect(stale.notices).toEqual([]);
        document.body.replaceChildren();
        const h = fixture(guide);
        await h.save(h.show);
        h.texts.set(h.season.path, h.texts.get(h.season.path) + 'Mine.');
        const after = new Map(h.texts);
        await expect(h.notices[0].undo!()).rejects.toThrow('newer edits prevent Undo');
        expect(h.texts).toEqual(after);
    });
});
