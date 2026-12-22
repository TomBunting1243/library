import {afterEach, expect, it, vi} from 'vitest';
import type {App, Component, TFile} from 'obsidian';
import type {MediaFolderRevision} from '../src/media-folders';
import type {TheaterDeps} from '../src/theater';
import {createMockApp, installObsidianDom, Notice, TFolder} from './obsidian-mock';

const scopedSheet = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../src/movie-folder-log-sheet', () => ({openMovieFolderLogSheet: scopedSheet}));
const observed = vi.hoisted(() => ({pickers: [] as Array<{onChooseSuggestion(file: TFile): void}>}));
vi.mock('../src/mobile-sheet', () => ({MobileSuggestModal: class {
    modalEl = document.createElement('div');
    inputEl = document.createElement('input');
    list = document.createElement('div');
    constructor(public app: App) {observed.pickers.push(this);}
    setPlaceholder(_text: string): void {}
    open(): void {this.modalEl.append(this.inputEl, this.list); document.body.append(this.modalEl); this.onOpen();}
    onOpen(): void {
        this.inputEl.addEventListener('input', () => {
            this.list.replaceChildren();
            for (const file of this.getSuggestions(this.inputEl.value)) {
                const row = this.list.createEl('button');
                this.renderSuggestion(file, row);
                row.addEventListener('click', () => this.onChooseSuggestion(file));
            }
        });
    }
    getSuggestions(_query: string): TFile[] {return [];}
    renderSuggestion(_file: TFile, _el: HTMLElement): void {}
    onChooseSuggestion(_file: TFile): void {}
}}));
import {mountTheaterHeader} from '../src/theater';
import {ProductionEdits} from '../src/production-edits';

afterEach(() => {document.body.replaceChildren(); observed.pickers.length = 0; Notice.shown.length = 0;});

async function theaterFixture(selected?: string) {
    installObsidianDom();
    const h = createMockApp(), active = selected ?? 'Library/Movies/Selected', old = 'Library/Movies';
    h.files.set(old, new TFolder(old)); h.files.set(active, new TFolder(active));
    const theater = h.addFile('Areas/Places/Movie Theaters/Vista.md', '') as unknown as TFile;
    const content = '---\nType: Movie\nDate Completed: 2020-10-22\nTheater: ["[[Vista]]"]\n---\n';
    const keep = h.addFile(active + '/Selected film.md', content) as unknown as TFile;
    const decoy = h.addFile(old + '/Old film.md', content) as unknown as TFile;
    if (selected) {
        h.addFile(active + '/Nested/Not direct.md', content);
        h.addFile(active + '-other/Neighbor.md', content);
    }
    const read = vi.spyOn(h.app.vault, 'cachedRead');
    Object.assign(h.app.vault, {configDir: '.obsidian', getFolderByPath: (path: string) => h.files.get(path)});
    Object.assign(h.app.metadataCache, {getFileCache: (file: TFile) => file === theater ? {frontmatter: {Type: 'Movie Theater'}} : {
        frontmatter: {Type: 'Movie', Title: file.basename, 'Date Completed': '2020-10-22', Theater: ['[[Vista]]']},
    }});
    let current: MediaFolderRevision = {revision: 1, selection: {version: 1, paths: {movie: active}}};
    const select = (movie: string) => {current = {revision: current.revision + 1, selection: {version: 1, paths: {movie}}};};
    const roundTrip = () => {select(old); select(active);};
    ProductionEdits.beginSession(h.app, {scopedBooks: true, readMediaFolders: () => current});
    const root = document.body.createDiv();
    const logWatch = vi.fn<TheaterDeps['logWatch']>(async () => {});
    const openTheater = vi.fn(async () => null);
    await mountTheaterHeader(root, theater, {} as Component, {app: h.app, openTheater, logWatch, readMediaFolders: selected ? () => current : undefined});
    const open = () => root.querySelector<HTMLButtonElement>('.library-theater-log')!.click();
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>('.library-theater-film-choice')];
    return {root, keep, decoy, read, logWatch, roundTrip, open, rows, theater, openTheater, app: h.app};
}

it('reads and offers only selected Library movies on a theater page', async () => {
    const h = await theaterFixture();
    expect(h.read).toHaveBeenCalledExactlyOnceWith(h.keep);
    expect(h.root.querySelector('.library-theater-shelf')?.textContent).toContain('Selected film');
    expect(h.root.querySelector('.library-theater-shelf')?.textContent).not.toContain('Old film');
    h.open();
    expect(h.rows()).toHaveLength(1);
    expect(h.rows()[0].textContent).toContain('Selected film');
    expect(h.read).not.toHaveBeenCalledWith(h.decoy);
});

it('a retained picker click refuses a switch-away-and-back before dispatch', async () => {
    const h = await theaterFixture();
    h.open();
    const row = h.rows()[0];
    h.roundTrip();
    row.click();
    expect(h.logWatch).not.toHaveBeenCalled();
    expect(Notice.shown.at(-1)?.message).toMatch(/folder or note changed/u);
});

it('a picker draft cannot reopen after its captured collection revision expires', async () => {
    const h = await theaterFixture();
    h.open();
    h.rows()[0].click();
    expect(h.logWatch).toHaveBeenCalledOnce();
    const back = h.logWatch.mock.calls[0][2]!;
    h.roundTrip();
    back({date: '2020-10-22', rating: '', viewingMode: 'Service or format', theater: ['Plex'], reviewText: 'Draft', viewingNotes: '', favorite: false});
    expect(observed.pickers).toHaveLength(1);
    expect(Notice.shown.at(-1)?.message).toMatch(/film changed/u);
});

it.each(['Cinema/Features', 'Library/Movies/Selected'])('projects direct movies from %s and passes the originating theater to scoped logging', async selected => {
    scopedSheet.mockClear();
    const h = await theaterFixture(selected);
    expect(h.read).toHaveBeenCalledExactlyOnceWith(h.keep);
    expect(h.root.querySelector('.library-theater-shelf')?.textContent).toContain('Selected film');
    h.open();
    expect(h.rows()).toHaveLength(1);
    h.rows()[0].click();
    await vi.waitFor(() => expect(scopedSheet).toHaveBeenCalledWith(h.app, h.keep,
        expect.objectContaining({path: selected}), expect.any(Function), expect.any(Function), h.theater, expect.any(Function)));
    const signal = new AbortController().signal;
    await (scopedSheet.mock.calls[0] as unknown as Array<(signal: AbortSignal)=>Promise<null>>)[6](signal);
    expect(h.openTheater).toHaveBeenCalledWith(h.keep, signal);
    expect(h.logWatch).not.toHaveBeenCalled();
});

it('rejects a retained custom-folder picker after a settings round trip', async () => {
    scopedSheet.mockClear();
    const h = await theaterFixture('Cinema/Features');
    h.open();
    const row = h.rows()[0];
    h.roundTrip();
    row.click();
    expect(scopedSheet).not.toHaveBeenCalled();
    expect(h.logWatch).not.toHaveBeenCalled();
    expect(Notice.shown.at(-1)?.message).toBe('The movie or its folder changed. Reopen the movie to log a viewing.');
});

it('leaves untyped legacy neighbors alone without reading movie bodies', async () => {
    const h = createMockApp();
    const file = h.addFile('Areas/Places/Movie Theaters/Plans.md', 'Personal') as unknown as TFile;
    const root = document.createElement('div');
    const scan = vi.spyOn(h.app.vault, 'getMarkdownFiles');
    await mountTheaterHeader(root, file, {} as Component, {app:h.app, logWatch:vi.fn()});
    expect(scan).not.toHaveBeenCalled();
    expect(root.childElementCount).toBe(0);
});

it.each(['fresh','pending','unsupported','legacy'])('uses the confirmed movie setting for theater reads · %s', async state => {
    installObsidianDom();
    const h = createMockApp(), movies = 'Library/Movies';
    const file = h.addFile('Places/Local Cinema.md', '---\nType: Movie Theater\n---') as unknown as TFile;
    h.files.set(movies, new TFolder(movies));
    const movie = h.addFile(movies + '/Movie.md', '---\nType: Movie\n---');
    Object.assign(h.raw.vault, {getFolderByPath: (path:string) => h.files.get(path)});
    Object.assign(h.raw.metadataCache, {getFileCache: (f:TFile) => ({frontmatter:{Type:f===file?'Movie Theater':'Movie'}})});
    const read = vi.spyOn(h.app.vault, 'cachedRead');
    const root = document.createElement('div');
    const readMediaFolders = (): MediaFolderRevision => {
        if (state === 'pending') throw Error('pending');
        return {selection:state === 'legacy' ? undefined : state === 'unsupported' ? {version:null,paths:{movie:movies}} : {version:1,paths:{}},revision:1};
    };
    await mountTheaterHeader(root, file, {} as Component, {app:h.app, logWatch:vi.fn(),readMediaFolders});
    expect(root.textContent).toContain('Local Cinema');
    if (state === 'legacy') expect(read).toHaveBeenCalledExactlyOnceWith(movie);
    else expect(read).not.toHaveBeenCalled();
});

it.each([
    [Error('Private adapter details'), 'Couldn’t open this movie.'],
    [Error('The theater changed. Choose it again. Private details'), 'Couldn’t open this movie.'],
    [Error('The theater changed. Choose it again.'), 'The theater changed. Choose it again.'],
    [Error('Library: Movie watch history needs review before logging.'), 'Movie watch history needs review before logging.'],
    [Error('Couldn’t save this viewing.', {cause: Error('Private adapter details')}), 'Couldn’t save this viewing.'],
    [Object.assign(Error('Private adapter details'), {hasPartialWrites: true}), 'Couldn’t confirm the save. Check the movie note before logging this viewing again.'],
] as const)('shows only safe guidance from a theater film choice (%#)', async (error, expected) => {
    const h = await theaterFixture('Cinema/Features');
    scopedSheet.mockClear().mockRejectedValueOnce(error);
    h.open();
    h.rows()[0].click();
    await vi.waitFor(() => expect(Notice.shown.map(notice => notice.message)).toEqual([expected]));
    expect(scopedSheet).toHaveBeenCalledOnce();
    expect(h.logWatch).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(h.root.querySelector('.library-theater-log'));
});
