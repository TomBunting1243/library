import {afterEach, describe, expect, it, vi} from 'vitest';
import {Setting, TextComponent, type TFile} from 'obsidian';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {episodeActions} from '../src/plugin-deps';
import {TvProductionBridge} from '../src/production-bridge-tv';
import {ProductionEdits} from '../src/production-edits';
import {createTvModel, type Episode} from '../src/tv-model';
import {episodeRow} from '../src/tv-page-widgets';
import {tvToday} from '../src/tv-writer-core';
import {clearRecentChanges} from '../src/undo-toast';
import type LibraryPlugin from '../src/main';

vi.mock('obsidian', async original => {
    class Notice {
        containerEl = document.body.createDiv({cls: 'test-notice'});
        messageEl = this.containerEl.createDiv();
        constructor(message: string) {this.messageEl.setText(message);}
        hide() {this.containerEl.remove();}
    }
    return {...await original<object>(), Notice};
});

vi.mock('../src/mobile-sheet', async original => {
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
    return {...await original<object>(), MobileModal: Modal};
});

const day = '2021-03-04', future = '2099-11-03', meta = '> *' + day + ' • 48 min*';
const stamp = 'ep-2-watched: "2021-05-01"';
interface Options {
    legacy?: boolean;
    guide?: string;
    status?: string;
    seasonFields?: string[];
    episodeFields?: string[];
}
function fixture({legacy = false, guide = meta, status = 'Status: Watching', seasonFields = [], episodeFields}: Options = {}) {
    installObsidianDom();
    const f = createMockApp(), root = legacy ? 'Library/TV' : 'Screen/Series';
    function folder(path: string, parent?: TFolder) {
        const dir = Object.assign(new TFolder(path), {parent});
        f.files.set(path, dir);
        parent?.children.push(dir);
        return dir;
    }
    function note(dir: TFolder, name: string, fields: string[], body: string) {
        const bytes = ['\uFEFF---', ...fields, 'Keep: [one, two] # mine', '---', '', body, ''].join('\n').replace(/\n/gu, '\r\n');
        const file = f.addFile(dir.path + '/' + name + '.md', bytes);
        dir.children.push(file);
        return file as unknown as TFile;
    }
    const series = folder(root + '/Harbour', folder(root)), dir = folder(series.path + '/Season 1', series);
    const show = note(series, 'Harbour', ['Type: tv', 'Series: true', 'Title: Harbour'], 'Keep this.');
    const link = '"[[' + show.path.slice(0, -3) + '|Harbour]]"';
    const season = note(dir, 'Harbour (Season 1)', ['Type: tv', 'Show: ' + link, 'Season: 1', 'Episodes: 3', status, ...seasonFields],
        ['## Episodes', '### Episode 1: First', meta, '### Episode 2: Second', guide, '### Episode 3: Later',
            '> *' + future + ' • 40 min*', '## Notes', 'Keep the footer.  '].join('\n'));
    const selected = episodeFields ? note(dir, 'Harbour - S01E02 - Second', ['Title: Second', 'Series: ' + link,
        'Code: S01E02', 'Episode Number: 2', 'Season: 1', ...episodeFields], '## Review\nKeep this review.  ') : null;
    const original = new Map(f.texts);
    Object.assign(f.raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (path: string) => f.files.get(path) instanceof TFolder ? f.files.get(path) : null,
        readBinary: async (record: TFile) => new TextEncoder().encode(f.texts.get(record.path)!).buffer,
    });
    Object.assign(f.raw.metadataCache, {
        getFileCache: (record: TFile) => ({frontmatter: splitMediaFrontmatter(f.texts.get(record.path)!).fm}),
    });
    const model = createTvModel(f.app, {libraryRoot: () => root});
    const bridge = new TvProductionBridge({
        ...model, app: f.app, edits: new ProductionEdits(f.app),
        scopedLogging: {active: () => true, readSelection: () => ({
            revision: 1, selection: legacy ? undefined : {version: 1, paths: {tv: root}},
        })},
        isAired: ep => model.isAired(ep as Episode),
        guidePlan: async () => ({documents: [], changes: [], label: ''}),
    });
    const plugin = {runtimeReady: true, settings: {productionHeader: true}, tvLoggingBridge: bridge,
        headerDeps: () => ({actions: {}}), index: model} as unknown as LibraryPlugin;
    const bulk = () => bridge.actions({} as never, season).tv('season-watched', season);
    const episodes = () => model.episodesOf(season);
    async function unwatch() {
        const ep = (await episodes())[1];
        expect(ep.watched).toBe(true);
        expect(ep.note).toBe(selected);
        const row = episodeRow(document.body.createDiv(), f.app, ep, tvToday(), episodeActions(plugin, selected ?? season), false, season);
        const check = row.querySelector<HTMLButtonElement>('button.library-ep-check')!;
        expect(check.getAttribute('aria-pressed')).toBe('true');
        check.click();
    }
    return {...f, original, season, selected, bulk, episodes, unwatch};
}

afterEach(() => {vi.restoreAllMocks(); clearRecentChanges(); document.body.replaceChildren();});

describe.each([false, true])('whole season admission (default TV folder = %s)', legacy => {
    it.each([
        {why: 'conflicting own future date', episodeFields: ['Date Aired: "' + future + '"']},
        {why: 'conflicting own past date', episodeFields: ['Date Aired: "2021-03-05"']},
        {why: 'duplicate guide ownership', guide: meta + '\n### Episode 2: Another\n' + meta},
        {why: 'literal evidence only', guide: '<!--\n' + meta + '\n-->'},
        {why: 'missing evidence', guide: 'No date yet.'},
        {why: 'impossible calendar day', guide: '> *2021-02-30 • 39 min*'},
    ])('refuses the entire change for $why before marking even the first valid episode', async options => {
        const f = fixture({...options, legacy});
        expect((await f.episodes()).map(ep => ep.watched)).toEqual([false, false, false]);
        await expect(f.bulk()).rejects.toThrow(/air|changed|review|episode/iu);
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(f.original);
        expect(document.querySelector('.library-toast-action')).toBeNull();
    });
    it('marks valid selected and guide episodes together, skips the future and Undoes the group', async () => {
        const f = fixture({legacy, episodeFields: ['Date Aired: "' + day + '"', 'Completed: false']});
        vi.spyOn(Setting.prototype, 'addText').mockImplementation(function (this: Setting, build) {
            const text = new TextComponent(this.controlEl);
            Object.assign(text, {onChanged: () => text.inputEl.dispatchEvent(new Event('input'))});
            build(text as never); return this;
        });
        const result = f.bulk();
        await vi.waitFor(() => expect(document.querySelector('.library-tv-native')).toBeTruthy());
        expect(f.writes).toEqual([]);
        expect(document.body.textContent).toContain('2 remaining episodes');
        document.querySelector<HTMLButtonElement>('.library-tv-native .mod-cta')!.click();
        const undo = await result as () => Promise<void>;
        expect(f.writes.map(w => w.path)).toEqual([f.season.path, f.selected!.path]);
        expect((await f.episodes()).map(ep => ep.watched)).toEqual([true, true, false]);
        const {fm} = splitMediaFrontmatter(f.texts.get(f.season.path)!);
        expect(fm['ep-1-watched']).toBe(day);
        expect(fm['ep-2-watched']).toBeUndefined();
        expect(fm['ep-3-watched']).toBeUndefined();
        expect(splitMediaFrontmatter(f.texts.get(f.selected!.path)!).fm['Date Watched']).toBe(day);
        expect([...document.querySelectorAll('.library-toast-action')].map(el => el.textContent)).toEqual(['Undo']);
        await undo();
        expect(f.texts).toEqual(f.original);
    });
});

describe('guide unwatch preserves independent history', () => {
    it.each([
        {why: 'grade only', reason: 'The grade', seasonFields: ['ep-2-rating: B']},
        {why: 'a grade plus a watch date', reason: 'The grade', seasonFields: [stamp, 'ep-2-rating: B']},
        {why: 'play count', reason: 'The play count', seasonFields: [stamp, 'ep-2-plex-play-count: 2']},
        {why: 'completed season', reason: 'The season’s Finished status', status: 'Status: Completed', seasonFields: [stamp, 'Date Completed: "2021-05-01"']},
        {why: 'legacy finished season', reason: 'The season’s Finished status', status: 'status: Finished', seasonFields: ['FinishedWatching: "2021-05-01"']},
        {why: 'inline date', reason: 'The review date', guide: meta + '\n#### Review\n- **Date Watched:** 2021-05-01\nMy prose.', seasonFields: [stamp]},
        {why: 'inline grade', reason: 'The grade', guide: meta + '\n#### Review\n- **Rating:** A\nMy prose.'},
    ])('retains all bytes and restores the checked control with an explanation for $why', async options => {
        const f = fixture(options);
        await f.unwatch();
        await vi.waitFor(() => expect(document.querySelector('.test-notice')).toBeTruthy());
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(f.original);
        expect((await f.episodes())[1].watched).toBe(true);
        expect(document.querySelector('button.library-ep-check')?.getAttribute('aria-pressed')).toBe('true');
        expect(document.querySelector('.test-notice')?.textContent).toBe(
            options.reason + ' still marks this episode watched. Your history is unchanged. Check the season note.');
        expect(document.querySelector('.library-toast-action')).toBeNull();
    });
    // A status alone cannot establish which episodes had aired when the season ended.
    it('leaves a legacy Finished season without a finish date untouched and infers no watches', async () => {
        const f = fixture({status: 'status: Finished'});
        expect((await f.episodes()).map(ep => ep.watched)).toEqual([false, false, false]);
        expect(f.writes).toEqual([]);
        expect(f.texts).toEqual(f.original);
    });

    it.each([
        {why: 'no finish date', fields: []},
        {why: 'finish before the episode aired', fields: ['Date Completed: "2021-03-03"']},
    ])('removes only the explicit watch and restores it on Undo with $why', async ({fields}) => {
        const f = fixture({status: 'Status: Completed', seasonFields: [stamp, ...fields]});
        expect((await f.episodes()).map(ep => ep.watched)).toEqual([false, true, false]);
        await f.unwatch();
        await vi.waitFor(() => expect(document.querySelector('.library-toast-action')).toBeTruthy());
        expect(f.writes.map(write => write.path)).toEqual([f.season.path]);
        const expected = new Map(f.original);
        expected.set(f.season.path, expected.get(f.season.path)!.replace(stamp + '\r\n', ''));
        expect(f.texts).toEqual(expected);
        expect((await f.episodes()).map(ep => ep.watched)).toEqual([false, false, false]);
        document.querySelector<HTMLButtonElement>('.library-toast-action')!.click();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
        expect((await f.episodes()).map(ep => ep.watched)).toEqual([false, true, false]);
    });

    it.each([false, true])('permits a reversible unwatch when it really clears the displayed watch (own note = %s)', async own => {
        const f = fixture(own ? {episodeFields: ['Completed: true', 'Date Watched: "2021-05-01"', 'Rating: A']} : {seasonFields: [stamp]});
        await f.unwatch();
        await vi.waitFor(() => expect(document.querySelector('.library-toast-action')).toBeTruthy());
        expect(f.writes.map(w => w.path)).toEqual([(f.selected ?? f.season).path]);
        expect((await f.episodes())[1].watched).toBe(false);
        if (own) expect(splitMediaFrontmatter(f.texts.get(f.selected!.path)!).fm.Rating).toBe('A');
        document.querySelector<HTMLButtonElement>('.library-toast-action')!.click();
        await vi.waitFor(() => expect(f.texts).toEqual(f.original));
    });
});
