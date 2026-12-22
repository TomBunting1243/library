import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Component, MarkdownView, stringifyYaml, type TFile, type WorkspaceLeaf} from 'obsidian';
import {MediaNoteBodies} from '../src/media-note-bodies';
import {createMockApp, installObsidianDom} from './obsidian-mock';
import {mountTvNoteBody} from '../src/tv-note-body';
import {createTvModel, type Episode, type ShowProgress} from '../src/tv-model';
import {openEpisodeDetail} from '../src/episode-detail';
import type {TvNoteOptions} from '../src/tv-note-body-model';

vi.mock('../src/episode-detail', () => ({openEpisodeDetail: vi.fn()}));
beforeEach(() => {installObsidianDom(); vi.clearAllMocks();});
afterEach(() => {document.body.empty(); vi.restoreAllMocks();});

type Fields = Record<string, unknown>;
function fixture(kind = 'tv-episode', prefix = 'My selected TV') {
    const m = createMockApp(), root = document.body.createDiv(), scope = new Component();
    root.dataset.folioAppearance = 'apple';
    const cache = new Map<TFile, Fields>();
    const add = (tail: string, fields: Fields) => {
        const note = m.addFile(prefix + '/' + tail + '.md', '') as unknown as TFile;
        cache.set(note, fields);
        return note;
    };
    const fields = (f: TFile) => cache.get(f)!;
    m.raw.metadataCache.getFileCache = file => ({frontmatter: fields(file as unknown as TFile)});
    const show = add('Crossing', {Series: true, title: 'Crossing', genres: ['Drama'], Network: ['[[Networks/One|One]]'],
        first_air_date: '2022-02-18', 'Last Aired': '2022-03-02', 'Airing Status': 'Ended', Starring: ['Series only'],
        'Created By': 'Creator only', Review: 'Series secrets'});
    const link = '[[' + show.path.slice(0, -3) + '|Crossing]]';
    const season = add('One/Crossing (Season 1)', {Season: '1/2', Show: [link], Episodes: 3, 'ep-3-watched': '2022-03-12',
        Started: '2022-02-20', Finished: '2022-03-13', Review: 'Season secrets'});
    const prev = add('One/Crossing - S01E01 - One', {Series: link, Season: 1, Episode: 1, Director: ['First person']});
    const episode = add('One/Crossing - S01E02 - Two', {Title: 'Two', Season: 1, Episode: 2, Director: ['First person', 'First person'],
        Writer: ['[[People/Second|Second person]]', 'A third person'], Summary: 'Plot secret'});
    const rows: Episode[] = [prev, episode, null].map((note, i) => ({
        n: i + 1, title: ['One', 'Two', 'Three'][i], code: 'S01E0' + (i + 1), aired: i < 2 ? '2022-02-18' : '2022-03-02',
        grade: i === 0 ? 'A-' : '', note, runtime: '49m', watched: i === 0, watchedDate: i === 0 ? '2022-02-20' : '',
        summary: 'Guide plot secret', reviewText: 'Sibling writing', favorite: false, plays: 0, still: 'https://invalid.example/secret.jpg'
    }));
    const progress = (): ShowProgress => ({seasons: [{season, watched: 1, total: rows.length, done: false, episodes: rows}],
        watched: 1, total: rows.length, next: {...rows[1], season}});
    const file = kind === 'tv-episode' ? episode : kind === 'tv-season' ? season : show;
    const options: TvNoteOptions = {
        app: m.app, file, kind, fm: fields(file), scope, current: () => true,
        text: kind === 'tv-episode' ? '---\r\nTitle: Two\r\n---\r\n> [!summary]\r\n> Plot secret'
            : kind === 'tv-season' ? '## Episodes\n### Episode 1: One\n> Text' : '## Seasons\n### Season 1\nText',
        showOf: () => show, seasonOfEpisode: f => f === episode || f === prev ? season : null,
        tv: {app: m.app, episodes: vi.fn(async () => rows), progress: vi.fn(async () => progress()),
            actions: vi.fn(), seasons: vi.fn(), isMobile: () => false, cover: vi.fn(() => '')}
    };
    const run = () => mountTvNoteBody(root, options);
    const section = (name: string) => [...root.querySelectorAll('section')].find(s => s.querySelector('h2')?.textContent === name);
    const click = (name: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.includes(name))!.click();
    return {m, root, options, scope, run, rows, fields, episode, season, show, prev, section, click};
}

describe('generated TV note body', () => {
    it('suppresses the TV fallback while its opening Summary is hidden', async () => {
        for (const marker of ['> [!summary|folio-hidden]\n> Plot', '> [!summary|folio-hidden-auto]', '']) {
            const {options, run, section} = fixture();
            options.text = marker;
            await run();
            expect(Boolean(section('Summary'))).toBe(!marker);
        }
    });
    it('keeps a virtualized footer on the owning pane and follows only the correct guide and note handles', async () => {
        const {m, fields, options, episode, season, rows} = fixture();
        const containerEl = document.body.createDiv(), reading = containerEl.createDiv({cls: 'markdown-reading-view'});
        const main = reading.createDiv({cls: 'markdown-preview-sizer'});
        const nested = main.createDiv({cls: 'internal-embed'}).createDiv({cls: 'markdown-preview-sizer'}).createDiv({cls: 'mod-footer'});
        const footer = main.createDiv({cls: 'mod-footer'});
        const source = '---\n' + stringifyYaml(fields(episode)) + '---\n\n> [!summary]\n> Secret';
        const view = Object.assign(new MarkdownView({} as WorkspaceLeaf), {file: episode, containerEl,
            getMode: () => 'preview', getViewData: () => source});
        const subscribe = m.raw.vault.on;
        Object.assign(m.raw.workspace, {on: subscribe, getLeavesOfType: () => [{view}]});
        Object.assign(m.raw.metadataCache, {on: subscribe});
        const release = vi.fn();
        const owner = new MediaNoteBodies({app: m.app, kind: () => 'tv-episode', tv: () => options.tv,
            seasonOfEpisode: options.seasonOfEpisode!, showOf: options.showOf!, bind: () => release});
        owner.load();
        try {
            await vi.waitFor(() => expect(document.querySelector('.library-tv-body')).toBeTruthy());
            expect(nested.children).toHaveLength(0);
            expect(footer.querySelector('.library-tv-body')).toBeTruthy();
            const before = footer.firstElementChild;
            const other = m.addFile('Unrelated.md', '');
            m.emit('changed', other);
            await Promise.resolve();
            expect(options.tv!.episodes).toHaveBeenCalledTimes(1);
            expect(release).not.toHaveBeenCalled();
            footer.remove();
            rows[1].watched = true;
            rows[1].watchedDate = '2022-02-23';
            m.emit('changed', season);
            await Promise.resolve();
            const next = main.createDiv({cls: 'mod-footer'});
            await vi.waitFor(() => expect(next.querySelector('time[datetime="2022-02-23"]')).toBeTruthy());
            expect(next.firstElementChild).toBe(before);
            expect(options.tv!.episodes).toHaveBeenCalledTimes(2);
            const replacement = m.addFile(episode.path, '');
            m.emit('changed', replacement);
            await vi.waitFor(() => expect(next.querySelector('.library-tv-body')).toBeNull());
            expect(m.writes).toHaveLength(0);
        } finally {owner.unload();}
        expect(release).toHaveBeenCalledTimes(2);
        expect(document.querySelector('.library-note-body')).toBeNull();
    });

    it.each(['Library/TV', 'My selected TV'])('enriches a synopsis-only note in %s from the exact current guide', async prefix => {
        const f = fixture('tv-episode', prefix), {root, m, options, section, click} = f;
        const getFiles = vi.spyOn(m.app.vault, 'getFiles'), getMarkdown = vi.spyOn(m.app.vault, 'getMarkdownFiles');
        const read = vi.spyOn(m.app.vault, 'cachedRead');
        const original = JSON.stringify(options.fm);
        await f.run();
        expect(section('Details')?.textContent).toContain('Season 1 · Episode 2 of 3');
        expect(section('Details')?.textContent).toContain('18 Feb 2022');
        expect(section('Details')?.textContent).toContain('49 min');
        expect(section('Details')?.textContent).toContain('Drama');
        expect(section('Credits')?.textContent).toBe('CreditsDirectorFirst personWriterSecond personWriterA third person');
        expect(section('Air dates')?.querySelectorAll('time')).toHaveLength(1);
        expect(section('Air dates')?.querySelectorAll('.fd-row')).toHaveLength(2);
        expect(section('Air dates')?.textContent).toContain('Up next');
        expect(section('History')).toBeUndefined();
        expect(root.innerHTML).not.toMatch(/secret|Series only|Sibling writing|time left|invalid\.example/iu);
        click('Previous');
        click('Season 1 · 3 episodes');
        expect(m.opened.map(e => e.file)).toEqual([f.prev, f.season]);
        click('Next');
        expect(openEpisodeDetail).toHaveBeenCalledWith(m.app, f.season, f.rows[2], expect.any(HTMLElement), expect.any(String));
        root.querySelector<HTMLButtonElement>('[aria-label^="Next month"]')!.click();
        expect(section('Air dates')?.textContent).toContain('March 2022');
        expect(document.activeElement?.textContent).toBe('March 2022');
        expect(section('Air dates')?.textContent).toContain('Three');
        root.querySelector<HTMLButtonElement>('[aria-label^="Previous month"]')!.click();
        expect(section('Air dates')?.textContent).toContain('February 2022');
        expect(JSON.stringify(options.fm)).toBe(original);
        for (const spy of [getFiles, getMarkdown, read, options.tv!.actions, options.tv!.seasons, options.tv!.cover]) expect(spy).not.toHaveBeenCalled();
        expect(m.writes).toEqual([]);
    });

    it('uses the repository TV model for true guide-only dates, runtime and dated inline marks', async () => {
        const f = fixture('tv-season');
        f.m.texts.set(f.season.path, [1, 2, 3].map(n => '### Episode ' + n + ': Episode title ' + n +
            '\n\n> [!success] Title\n> *2022-03-0' + n + ' • 42m*\n> Guide plot').join('\n\n'));
        const model = createTvModel(f.m.app, {admit: () => true});
        f.options.tv!.episodes = model.episodesOf;
        await f.run();
        expect(f.section('Details')?.textContent).toContain('1 Mar 2022 – 3 Mar 2022');
        expect(f.section('History')?.textContent).toContain('12 Mar 2022');
        expect(f.section('History')?.textContent).toContain('Episode title 3');
        expect(f.section('Air dates')?.textContent).toContain('42 min');
        expect(f.section('Episodes')).toBeUndefined();
        expect(f.m.writes).toEqual([]);
    });

    it('retains authored guides, history, facts and credits, ignoring examples and frontmatter', async () => {
        const f = fixture();
        f.options.text = '---\nReview: |\n  ## Details\n---\n~~~\n## Details\n~~~\n%%\n## Details\n%%\n' +
            '## In this season\nOriginal\n## **CREDITS** ###\nMy text\n## Synopsis\nText\nAir dates\n-------\n## History\nMy log\n## Review\nA thought';
        Object.assign(f.options.fm, {Review: 'Property review', 'Date Watched': '2022-02-20'});
        await f.run();
        expect([...f.root.querySelectorAll('h2')].map(h => h.textContent)).toEqual(['Details']);
        expect(f.root.textContent).not.toContain('Property review');
        expect(f.options.text).toContain('My text');
    });

    it('groups exact season credits and logs only dated watches, newest first', async () => {
        const f = fixture('tv-season');
        f.rows[1].watched = true;
        Object.assign(f.rows[2], {watched: true, watchedDate: '2022-04-02'});
        await f.run();
        expect(f.section('Credits')?.textContent).toContain('First personE 1, 2');
        expect(f.section('Credits')?.textContent).not.toContain('Series only');
        expect(f.section('Episodes')).toBeUndefined();
        expect(f.section('Details')?.textContent).toContain('Started20 Feb 2022Finished13 Mar 2022');
        expect([...f.section('History')!.querySelectorAll('time')].map(el => el.dateTime)).toEqual(['2022-04-02', '2022-02-20']);
        expect(f.section('History')?.textContent).toContain('A−');
        expect(f.root.textContent).not.toMatch(/secret|Sibling writing/iu);
    });

    it('preserves Show controls, renders series-only facts and navigates from a dated watch', async () => {
        const f = fixture('tv-show');
        await f.run();
        expect(f.section('Seasons')).toBeUndefined();
        expect(f.section('Details')?.textContent).toContain('First aired18 Feb 2022');
        expect(f.section('Details')?.textContent).toContain('1 season · 3 episodes');
        expect(f.section('Credits')?.textContent).toContain('Series only');
        expect(f.section('Credits')?.textContent).not.toContain('First person');
        f.click('S1 E1 · One');
        expect(f.m.opened[0].file).toBe(f.prev);
        f.options.text += '\n## Credits\n### Production\nCreator only';
        await f.run();
        expect(f.section('Credits')).toBeUndefined();
        expect(f.root.querySelectorAll('.library-tv-body')).toHaveLength(1);
    });

    it.each(['Planning', 'Watching', 'Completed'])('shows the saved season overview without a control when %s', async Status => {
        const f = fixture('tv-season');
        Object.assign(f.options.fm, {Summary: 'A season by the sea.', Status});
        f.options.text = '';
        await f.run();
        expect(f.section('Season overview')?.textContent).toContain('A season by the sea.');
        expect(f.section('Season overview')?.querySelector('button')).toBeNull();
        expect(f.root.textContent).not.toMatch(/Show summary|Hidden until/iu);
    });

    it('works without the TV index, with an immediately readable property synopsis, only the episode review, and real credit links', async () => {
        const f = fixture();
        const person = f.m.addFile('People/Second.md', 'Person');
        f.options.tv = null;
        f.options.text = '';
        Object.assign(f.options.fm, {Review: 'Own opinion', 'Date Aired': '2022-02-19', Runtime: 47, rating: 'B+'});
        await f.run();
        expect(f.section('In this season')).toBeUndefined();
        expect(f.section('Details')?.textContent).toContain('47 min');
        expect(f.section('Review')?.textContent).toContain('Own opinion');
        expect(f.section('Summary')?.textContent).toContain('Plot secret');
        expect(f.section('Summary')?.querySelector('button')).toBeNull();
        f.click('Second person');
        expect(f.m.opened[0].file).toBe(person);
        Object.assign(f.options.fm, {'Date Watched': '2022-02-25'});
        await f.run();
        expect(f.section('History')?.textContent).toContain('25 Feb 2022S1 E2 · TwoB+');
        expect(f.root.textContent).not.toMatch(/Series secrets|Season secrets/u);
    });

    it.each(['wrong row', 'series', 'season', 'ambiguous guide', 'duplicate row', 'number', 'missing guide', 'failed read'])('refuses unsafe joins for %s while keeping own credits', async reason => {
        const f = fixture();
        if (reason === 'wrong row') f.rows[1].note = f.prev;
        if (reason === 'series') f.options.fm.Series = '[[Other/Crossing|Crossing]]';
        if (reason === 'season') f.fields(f.season).Show = '[[Other/Crossing|Crossing]]';
        if (reason === 'ambiguous guide') f.rows[0].ambiguousGuide = true;
        if (reason === 'duplicate row') f.rows.push({...f.rows[0]});
        if (reason === 'number') f.options.fm['Episode Number'] = 3;
        if (reason === 'missing guide') f.options.seasonOfEpisode = () => null;
        if (reason === 'failed read') f.options.tv!.episodes = () => Promise.reject(new Error('Unavailable'));
        await f.run();
        expect(f.section('Credits')?.textContent).toContain('Second person');
        expect(f.section('In this season')).toBeUndefined();
        expect(f.section('Air dates')).toBeUndefined();
        expect(f.root.textContent).not.toMatch(/49 min|Drama|secret/iu);
    });

    it('never promotes grades, completion, play counts, invalid days or future dates into watch events', async () => {
        const f = fixture('tv-season');
        f.rows.forEach((e, i) => Object.assign(e, {watched: true, grade: 'A', plays: 2, watchedDate: ['', '2023-02-29', '2999-09-12'][i]}));
        await f.run();
        expect(f.section('History')).toBeUndefined();
        expect(f.section('Air dates')?.textContent).not.toContain('Up next');
    });

    it('drops stale joins on unload, replacement, invalidation and a second mount', async () => {
        for (const reason of ['unload', 'replace', 'invalidate', 'remount']) {
            const f = fixture();
            let finish!: (episodes: Episode[]) => void;
            f.options.tv!.episodes = () => new Promise(resolve => {finish = resolve;});
            const mounting = f.run();
            if (reason === 'unload') f.scope.unload();
            if (reason === 'replace') f.m.addFile(f.episode.path, '');
            if (reason === 'invalidate') f.options.current = () => false;
            if (reason === 'remount') await mountTvNoteBody(f.root, {...f.options, tv: null, fm: {}, file: f.show, kind: 'tv-show'});
            finish(f.rows);
            await mounting;
            expect(f.root.childElementCount).toBe(0);
        }
    });

    it('refuses retained navigation to a replaced note, moved guide or a disposed host', async () => {
        const f = fixture();
        await f.run();
        const previous = f.root.querySelector<HTMLButtonElement>('.tvb-adjacent')!;
        f.m.addFile(f.prev.path, '');
        previous.click();
        f.m.addFile(f.season.path, '');
        f.click('Next');
        f.scope.unload();
        previous.click();
        expect(f.m.opened).toEqual([]);
        expect(openEpisodeDetail).not.toHaveBeenCalled();
        expect(f.root.childElementCount).toBe(0);
    });

    it('only describes a complete, aired season run and never repeats an authored overview', async () => {
        const f = fixture('tv-season');
        await f.run();
        expect(f.section('Season overview')?.textContent).toContain('Two episodes premiered together on 18 Feb 2022.');
        f.rows[2].aired = '2999-02-03';
        await f.run();
        expect(f.section('Season overview')).toBeUndefined();
        f.rows[2].aired = '2022-02-26';
        f.options.text = '> [!summary] Premise\n> Do not repeat\n## Episodes';
        await f.run();
        expect(f.section('Season overview')).toBeUndefined();
    });

    it('shows the property synopsis when playback data alone provides a history event', async () => {
        const f = fixture();
        f.options.text = '';
        f.options.fm.plex_last_watched = '2022-03-20T12:00:00Z';
        await f.run();
        expect(f.section('History')?.textContent).toContain('20 Mar 2022');
        expect(f.section('Summary')?.textContent).toContain('Plot secret');
        expect(f.section('Summary')?.querySelector('button')).toBeNull();
    });

    it('rejects a foreign guide before requesting rows and discards a guide changed during lookup', async () => {
        const f = fixture();
        f.fields(f.season).Show = '[[Other/Show]]';
        await f.run();
        expect(f.options.tv!.episodes).not.toHaveBeenCalled();
        const g = fixture();
        g.options.tv!.episodes = async () => {g.season.stat.mtime++; return g.rows;};
        await g.run();
        expect(g.section('In this season')).toBeUndefined();
        expect(g.section('Credits')?.textContent).toContain('First person');
    });

    it('honours canonical empty values, explicit unwatch and the current episode’s own runtime', async () => {
        const f = fixture();
        Object.assign(f.options.fm, {Completed: false, Runtime: 56, Rating: '', rating: 'B+', Genres: null, genres: ['Adventure']});
        Object.assign(f.rows[1], {watched: true, watchedDate: '2024-01-18', grade: 'A'});
        await f.run();
        expect(f.section('History')).toBeUndefined();
        expect(f.section('Details')?.textContent).toContain('56 min');
        expect(f.section('Details')?.textContent).not.toMatch(/Drama|Adventure/u);
    });

    it('filters count-only filler and conflicting siblings, preserving the exact episode', async () => {
        const f = fixture();
        f.fields(f.prev).Series = '[[Other/Crossing]]';
        Object.assign(f.rows[2], {title: 'Episode 3', aired: '', runtime: '', summary: ''});
        await f.run();
        expect(f.section('In this season')?.textContent).toContain('Season 1 · 3 episodes');
        expect(f.root.querySelectorAll('.tvb-adjacent')).toHaveLength(0);
        expect(f.section('Air dates')?.querySelectorAll('.fd-row')).toHaveLength(1);
    });

    it('omits unsupported or empty sections without placeholder content or counterfeit targets', async () => {
        const f = fixture();
        f.options.tv = null;
        f.options.file = f.m.addFile('Sparse.md', '') as unknown as TFile;
        f.options.fm = {Director: [null, {}, ''], Writer: 'N/A', 'Date Watched': 'bad', Runtime: -1};
        await f.run();
        expect(f.root.childElementCount).toBe(0);
    });
});
