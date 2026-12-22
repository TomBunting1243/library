import {bindTestProviders} from './add-provider-fixture';
import {afterEach, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import moment from 'moment';
import {MediaCommandController} from '../src/media-commands';
import {TemplaterCompat, type MomentFactory} from '../src/templater-compat';
import {searchProblem, addProblem} from '../vendor/add-media/JackMediaServices.js';
import {identity, matchedBookLinks, previewIndex, previewLinks, score100, tmdbScore} from '../vendor/add-media/add-details.js';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

vi.mock('obsidian', async load => {
    const api = await load<typeof import('obsidian')>();
    class Modal {
        containerEl = document.createElement('div');
        modalEl = this.containerEl.createDiv({cls: 'modal'});
        contentEl = this.modalEl.createDiv({cls: 'modal-content'});
        constructor(public app: obsidian.App) {}
        onOpen() {}
        onClose() {}
        open() {document.body.append(this.containerEl); this.onOpen();}
        close() {this.onClose(); this.containerEl.remove();}
    }
    class Text extends api.TextComponent {
        onChanged() {this.inputEl.dispatchEvent(new Event('input', {bubbles: true}));}
    }
    return {...api, Modal, TextComponent: Text};
});
class Fields {
    constructor(private parent: HTMLElement) {}
    addSetting(build: (field: unknown) => void) {
        const settingEl = this.parent.createDiv('setting-item');
        const controlEl = settingEl.createDiv('setting-item-control');
        build({
            settingEl, controlEl,
            setName() {return this;},
            setClass(className: string) {settingEl.addClass(className); return this;},
            addText(make: (input: obsidian.TextComponent) => void) {make(new obsidian.TextComponent(controlEl)); return this;},
            addTextArea(make: (input: obsidian.TextAreaComponent) => void) {make(new obsidian.TextAreaComponent(controlEl)); return this;},
            addToggle(make: (input: obsidian.ToggleComponent) => void) {make(new obsidian.ToggleComponent(controlEl)); return this;},
            addDropdown(make: (input: obsidian.DropdownComponent) => void) {make(new obsidian.DropdownComponent(controlEl)); return this;},
        });
    }
}

const cleanup: Array<() => void> = [];
afterEach(() => {
    while (cleanup.length) cleanup.pop()?.();
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const options = () => [...document.querySelectorAll<HTMLButtonElement>('.jp-results [role=option]')];
const header = () => document.querySelector('.jp-peek-head')!.textContent!;
const hover = (el: HTMLElement) => el.dispatchEvent(new MouseEvent('mousemove', {bubbles: true}));
const settle = () => vi.advanceTimersByTimeAsync(180);
const movie = {id: 13, title: 'Paper Moons', release_date: '1997-10-28', vote_average: 7.61, vote_count: 25};
const tv = {id: 14, name: 'Paper House', first_air_date: '2025-01-12', vote_average: 8, vote_count: 26};
const game = {id: 32, name: 'Paper City', game_type: 2, genres: [{name: 'Puzzle'}], total_rating_count: 5, total_rating: 83.7};
const cast = [{name: 'Kit Walsh'}, {name: 'Erin Moon'}, {name: 'Jon Park'}];

async function open(medium: 'movie' | 'tv' | 'game' | 'book', compact = false, library = false, releaseDate = movie.release_date) {
    installObsidianDom();
    vi.useFakeTimers();
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'appendText');
    Object.defineProperty(HTMLElement.prototype, 'appendText', {configurable: true, value: HTMLElement.prototype.append});
    cleanup.push(() => {
        if (original) Object.defineProperty(HTMLElement.prototype, 'appendText', original);
        else Reflect.deleteProperty(HTMLElement.prototype, 'appendText');
    });
    vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), {matches: compact && query.includes('max-width')}));
    const m = createMockApp();
    const paths = {movie: 'Shelf/Films', tv: 'Shelf/Shows', game: 'Shelf/Games', book: 'Shelf/Books'};
    for (const path of Object.values(paths)) m.files.set(path, new TFolder(path));
    const selection = () => ({revision: 1, selection: {version: 1 as const, paths}});
    Object.assign(m.raw.vault, {configDir: '.obsidian', getFolderByPath: (path: string) => m.files.get(path) ?? null});
    Object.assign(m.raw.metadataCache, {on: m.raw.vault.on, offref: m.raw.vault.offref,
        getFirstLinkpathDest: (name: string) => name === 'Kit Walsh' ? {path: 'People/Kit Walsh.md'} : null});
    if (library) {
        const file = m.addFile(paths.movie + '/Paper Moons.md', 'Private text');
        file.parent?.children.push(file);
        const frontmatter = {Title: movie.title, Type: 'movie', Year: 1997, Status: 'Completed', Rating: 'A-',
            tmdb_id: 13, Writer: ['Jo Bell'], Starring: ['Kit Walsh'], 'Release Date': movie.release_date,
            'Rotten Tomatoes': '91%', 'Quick Note': 'Secret text'};
        Object.assign(m.raw.metadataCache, {getFileCache: () => ({frontmatter})});
    }
    const denied = vi.fn(() => {throw Error('Unexpected transport');});
    const tmdb = vi.fn(async (endpoint: string) => {
        if (endpoint.startsWith('genre/')) return {genres: []};
        if (endpoint === 'search/movie') return {results: [movie, {id: 15, title: 'Paper Moon', vote_count: 24, vote_average: 9}]};
        if (endpoint === 'movie/13') return {id: 13, runtime: 104, overview: 'A paper lantern.', genres: [{name: 'Drama'}],
            release_date: releaseDate, release_dates: {results: [{iso_3166_1: 'US', release_dates: [{release_date: '1998-01-15', type: 3}]}]},
            production_countries: [{name: 'Ireland'}], spoken_languages: [{english_name: 'English'}],
            revenue: 26000000, budget: 2000000,
            credits: {cast, crew: [{job: 'Director', name: 'Kenji Arata'}, {job: 'Writer', name: 'Jo Bell'}]}};
        if (endpoint === 'search/tv') return {results: [tv]};
        if (endpoint === 'tv/14') return {id: 14, created_by: [{name: 'Robin Day'}], number_of_seasons: 2, number_of_episodes: 18,
            networks: [{name: 'North Pictures'}], status: 'Returning Series', credits: {cast}};
        return {};
    });
    const igdb = vi.fn(async (_endpoint: string, query: string) => query.includes('game_modes') ?
        [{id: 32, involved_companies: [{developer: true, company: {name: 'Windmill Games'}}],
            game_modes: [{name: 'Single player'}], platforms: [{name: 'Mac'}]}] : [game]);
    const books = vi.fn(async () => ({docs: [{key: '/works/OL12W', title: 'Paper', subtitle: 'A field guide',
        author_name: ['Nora Reed'], first_publish_year: 2014, isbn: ['9780123456786'],
        publisher: ['Beacon Press'], number_of_pages_median: 342}]}));
    const providers = {tmdb: {request: tmdb}, igdb: {request: igdb}, openLibrary: {search: books}};
    vi.stubGlobal('fetch', denied);
    vi.stubGlobal('app', m.app);
    vi.stubGlobal('moment', () => moment('2026-12-12'));
    const compat = new TemplaterCompat(m.app, {
        ...obsidian, SettingGroup: Fields, requestUrl: denied,
    } as unknown as typeof obsidian, moment as MomentFactory, selection, selection, selection, selection);
    bindTestProviders(compat, () => providers);
    const controller = new MediaCommandController({app: m.app, compat, ready: async () => true});
    cleanup.push(() => {
        controller.dispose();
        compat.disposeAddMedia();
        expect(denied).not.toHaveBeenCalled();
        expect(m.writes).toEqual([]);
    });
    await controller.run('add-' + medium);
    if (library) [...document.querySelectorAll('button')].find(button => button.textContent === 'Library')!.click();
    if (!compact) Object.defineProperty(document.querySelector('.jp-aside')!, 'offsetWidth', {value: 440});
    const input = document.querySelector<HTMLInputElement>('.jp-input')!;
    input.value = 'Paper';
    input.dispatchEvent(new Event('input', {bubbles: true}));
    await vi.advanceTimersByTimeAsync(1200);
    expect(options().length).toBeGreaterThan(0);
    return () => [tmdb, igdb, books].map(mock => mock.mock.calls.length);
}

it('keeps only the year when details lack a primary date despite a US opening and dated search result', async () => {
    await open('movie', false, false, '');
    expect(header()).toContain('1997');
    expect(header()).not.toMatch(/28 Oct 1997|15 Jan 1998/u);
    options()[0].click();
    await settle();
    expect(header()).toContain('1997');
    expect(header()).not.toMatch(/28 Oct 1997|15 Jan 1998/u);
});

it.each([
    ['movie', ['Directed by Kenji Arata', '28 Oct 1997', '1h 44m', 'Drama', 'TMDB 7.6/10', 'Kit Walsh', 'Erin Moon']],
    ['tv', ['Created by Robin Day', '12 Jan 2025', '2 seasons', '18 episodes', 'North Pictures', 'returning', 'TMDB 8.0/10', 'Kit Walsh']],
    ['book', ['A field guide', 'Nora Reed', '2014']],
    ['game', ['Windmill Games', 'Mac', 'Puzzle', 'Single player', 'IGDB 84/100']],
] as const)('shows %s facts before opening any disclosure, then keeps them when checked', async (medium, facts) => {
    const calls = await open(medium);
    expect(document.querySelector('.jp-peek-controls, [role=option][aria-selected=true]')).toBeNull();
    const before = calls();
    for (const fact of facts) expect.soft(header()).toContain(fact);
    for (let n = 0; n < 10; n++) hover(options()[0]);
    await settle();
    expect(calls()).toEqual(before);
    options()[0].click();
    await settle();
    for (const fact of facts) expect.soft(header()).toContain(fact);
    if (medium === 'book') {
        for (const editionFact of ['9780123456786', '342 pages', 'Beacon Press']) {
            expect(document.body.textContent).not.toContain(editionFact);
        }
    }
    if (medium === 'movie') {
        for (const fact of ['Jon Park', 'Jo Bell', 'Ireland', 'English', '$26M on $2M']) {
            expect(document.querySelector('details')?.textContent).toContain(fact);
        }
        expect(document.querySelector('details a.internal-link')?.textContent).toBe('Kit Walsh');
    }
});

it('uses only cached Library film facts and keeps a personal grade separate from reception', async () => {
    const calls = await open('movie', false, true);
    expect(header()).toContain('28 Oct 1997');
    expect(header()).toContain('Rotten Tomatoes 91%');
    expect(header()).toContain('With Kit Walsh');
    expect(document.querySelector('.jp-record')?.textContent).toBe('In library · Watched · A-');
    expect(document.querySelector('details')?.textContent).toContain('Jo Bell');
    expect(document.querySelector('.jp-aside')?.textContent).not.toMatch(/Private text|Secret text/u);
    expect(calls()).toEqual([0, 0, 0]);
});

it('debounces mouse movement, follows keyboard focus and keeps the checked film and draft', async () => {
    const calls = await open('movie');
    const before = calls();
    hover(options()[1]);
    hover(options()[0]);
    await settle();
    expect(calls()).toEqual(before);
    hover(options()[1]);
    await settle();
    expect(header()).toBe('Paper Moon');
    expect(document.querySelector('[role=option][aria-selected=true]')).toBeNull();
    const grid = document.querySelector<HTMLElement>('.jp-results [role=listbox]')!;
    grid.focus();
    grid.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true}));
    await settle();
    expect(header()).toContain('TMDB 7.6/10');
    expect(document.querySelector('[role=option][aria-selected=true]')).toBeNull();
    options()[0].click();
    await settle();
    const draft = document.querySelector<HTMLTextAreaElement>('.jp-peek-controls textarea')!;
    draft.value = 'Private draft';
    draft.focus();
    draft.setSelectionRange(1, 4);
    const checked = calls();
    hover(options()[1]);
    await settle();
    expect(calls()).toEqual(checked);
    expect(document.activeElement).toBe(draft);
    expect([draft.value, draft.selectionStart, draft.selectionEnd]).toEqual(['Private draft', 1, 4]);
    expect(header()).toContain('Kit Walsh');
    expect(header()).not.toContain('Private draft');
});

it.each([
    ['movie', 'TMDB 7.6/10', 'Search Wikipedia'],
    ['tv', 'Robin Day', 'Search Wikipedia'],
    ['book', 'Nora Reed', 'Search Goodreads'],
    ['game', 'Windmill Games', 'Search IGDB'],
] as const)('shares %s desktop facts and source links only after opening compact Preview', async (medium, fact, source) => {
    const calls = await open(medium, true);
    const before = calls();
    options()[0].click();
    expect(document.querySelector('.jp-peek-head')).toBeNull();
    expect(calls()).toEqual(before);
    document.querySelector<HTMLButtonElement>('.jp-show-detail')!.click();
    await settle();
    const dialog = document.querySelector('.jp-peek[role=dialog]')!;
    expect(dialog.querySelector('.jp-peek-card.has-key-facts')).not.toBeNull();
    expect(dialog.textContent).toContain(fact);
    const link = dialog.querySelector<HTMLAnchorElement>(`.jp-source-group a[aria-label="${source}"]`);
    expect(link?.protocol).toBe('https:');
    expect(dialog.querySelector('input,textarea,select')).toBeNull();
    if (medium === 'movie') {
        const more = dialog.querySelector<HTMLButtonElement>('.jp-plot-toggle')!;
        more.click();
        expect(more.getAttribute('aria-expanded')).toBe('true');
        expect(dialog.querySelector('.jp-peek-overview')?.textContent).toBe('A paper lantern.');
    }
});

it('keeps the regional date first, omits placeholder scores and retains the earlier release in details', () => {
    installObsidianDom();
    const titles = document.createElement('div');
    const item = {title: 'Moon', year: '2026', film: {coming: '4 Feb 2027', genres: []}};
    const rest = identity(titles, item, 'movie', {facts: [['Released', '3 Nov 2026']]}, vi.fn());
    expect(titles.querySelector('.jp-peek-sub')?.textContent).toBe('4 Feb 2027');
    expect(rest.facts.get('Released')).toBe('3 Nov 2026');
    expect(tmdbScore({vote_average: 9, vote_count: 24})).toBe('');
    expect(tmdbScore({vote_average: 11, vote_count: 50})).toBe('');
    expect(score100('IGDB', 101)).toBe('');
    expect(score100('Metacritic', 'N/A')).toBe('');
    expect(score100('Metacritic', '84')).toBe('Metacritic 84/100');
});

it('separates catalog access and offline errors from arbitrary transport failures', () => {
    vi.stubGlobal('navigator', {onLine: true});
    expect(searchProblem('TMDB', {code: 'credentials'})).toBe('Check your TMDB key in Library settings.');
    expect(searchProblem('IGDB', {code: 'credentials'})).toBe('Check your Twitch client ID and secret in Library settings.');
    expect(searchProblem('Open Library', Error('Unrecognized failure'))).toBe('Couldn’t search Open Library.');
    vi.stubGlobal('navigator', {onLine: false});
    expect(searchProblem('TMDB', Error('Unrecognized failure'))).toBe('TMDB is unavailable offline.');
});

it('retains recovery paths and Wishlist instructions while withholding raw provider errors', () => {
    const fallback = 'Check the movie note.';
    expect(addProblem('Movie Add: notes retained or restoration unverified · Films/West.md', fallback))
        .toBe('Some changes may remain. Check Films/West.md before continuing.');
    expect(addProblem('Library: tmdb http (HTTP 502)', fallback)).toBe(fallback);
    expect(addProblem(Error('Library: https://example.invalid/?token=test'), fallback)).toBe(fallback);
    const disabled = 'Wishlist is off. Choose another status or turn on Wishlist in Settings → Library.';
    expect(addProblem(Error(disabled), fallback)).toBe(disabled);
});

it('reflows the same checked movie and draft across tall, short and Watched layouts without fetching again', async () => {
    const calls = await open('movie');
    options()[0].click();
    await settle();
    const before = calls();
    const aside = document.querySelector<HTMLElement>('.jp-aside')!;
    const draft = aside.querySelector<HTMLTextAreaElement>('textarea')!;
    draft.value = 'A private draft';
    draft.dispatchEvent(new Event('input', {bubbles: true}));
    draft.focus();
    draft.setSelectionRange(2, 6);
    aside.style.setProperty('--detail-sources', '1');
    const size = (tall: boolean) => {
        aside.style.setProperty('--detail-key-facts', tall ? '1' : '0');
        window.dispatchEvent(new Event('resize'));
    };
    size(true);
    expect(header()).not.toContain('With ');
    expect(aside.querySelector('.jp-peek-body > .jp-peek-facts a.internal-link')?.textContent).toBe('Kit Walsh');
    expect(aside.querySelector('.jp-peek-body > .jp-peek-facts')?.textContent).toContain('Written byJo Bell');
    const source = aside.querySelector<HTMLAnchorElement>('.jp-peek-body > .jp-peek-links a')!;
    expect(source.textContent).toBe('TMDB');
    source.addEventListener('click', event => event.preventDefault(), {once: true});
    source.click();
    expect(aside.querySelector('textarea')).toBe(draft);
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(aside.querySelector('details summary')?.textContent).toBe('More details');
    expect(aside.querySelector('details')?.textContent).not.toMatch(/Jo Bell|Kit Walsh|TMDB/u);
    size(false);
    expect(header()).toContain('With Kit Walsh');
    expect(aside.querySelector('details summary')?.textContent).toBe('Cast and details');
    expect(document.activeElement).toBe(draft);
    expect([draft.value, draft.selectionStart, draft.selectionEnd]).toEqual(['A private draft', 2, 6]);
    size(true);
    const choose = (value: string) => document.querySelector<HTMLButtonElement>(`.jp-foot button[data-value="${value}"]`)!.click();
    choose('Completed');
    expect(header()).toContain('With Kit Walsh');
    expect(aside.classList.contains('has-key-facts')).toBe(false);
    expect(aside.querySelector('details .jp-peek-links a[aria-label="Search Wikipedia"]')?.textContent).toBe('Wikipedia');
    const watchDate = () => aside.querySelector<HTMLInputElement>('input[aria-label="Watched"]');
    const viewingNotes = () => aside.querySelector<HTMLTextAreaElement>('textarea[aria-label="Viewing notes"]');
    expect(watchDate()?.value).toBe('2026-12-12');
    const release = [...aside.querySelectorAll<HTMLButtonElement>('.library-quick-date-presets button')]
        .find(button => button.textContent === 'On release')!;
    expect(release.disabled).toBe(false);
    release.click();
    expect(watchDate()?.value).toBe(movie.release_date);
    viewingNotes()!.value = 'Watched at home';
    viewingNotes()!.dispatchEvent(new Event('input', {bubbles: true}));

    choose('Queue');
    expect(aside.classList.contains('has-key-facts')).toBe(true);
    expect(aside.querySelector('textarea')?.value).toBe('A private draft');
    expect(watchDate()).toBeNull();
    choose('Completed');
    expect(watchDate()?.value).toBe(movie.release_date);
    expect(viewingNotes()?.value).toBe('Watched at home');
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(calls()).toEqual(before);
});

it.each([
    ['tv', ['CastKit Walsh, Erin Moon, Jon Park']],
    ['game', ['PlatformsMac', 'GenresPuzzle']],
] as const)('promotes available %s facts only once and omits empty disclosures', async (kind, facts) => {
    await open(kind);
    const aside = document.querySelector<HTMLElement>('.jp-aside')!;
    aside.style.setProperty('--detail-key-facts', '1');
    window.dispatchEvent(new Event('resize'));
    expect([...aside.querySelectorAll('.jp-peek-fact')].map(el => el.textContent)).toEqual(facts);
    expect(aside.querySelector('details, .jp-peek-links')).toBeNull();
    expect(header()).not.toMatch(/With |Mac|Puzzle/u);
    expect(aside.querySelector('.jp-peek-cover')).toBeNull();
    if (kind === 'tv') {
        expect(aside.querySelector('.jp-highlight')?.textContent).toBe('2 seasons · 18 episodes · Returning');
        expect(aside.querySelector('.jp-peek-sub')?.textContent).toBe('12 Jan 2025 · North Pictures · TMDB 8.0/10');
    } else {
        expect(aside.querySelector('.jp-credit')?.textContent).toBe('Developed by Windmill Games');
        expect(aside.querySelector('.jp-highlight')?.textContent).toBe('Expansion · Single player');
    }
});

it.each([
    ['movie', ['TMDB', 'Letterboxd', 'Search Wikipedia', 'Search Rotten Tomatoes'], 'Paper Moons 1997 film'],
    ['tv', ['TMDB', 'Search Wikipedia', 'Search Rotten Tomatoes'], 'Paper House TV series'],
    ['book', ['Open Library', 'Search Goodreads', 'Search Wikipedia'], 'Paper book'],
    ['game', ['Search IGDB', 'Search Metacritic', 'Search Wikipedia'], 'Paper City video game'],
] as const)('groups exact and search links for %s only on split layouts', async (kind, labels, topic) => {
    const calls = await open(kind);
    const before = calls();
    const aside = document.querySelector<HTMLElement>('.jp-aside')!;
    const resize = () => window.dispatchEvent(new Event('resize'));
    aside.style.setProperty('--detail-sources', '1');
    resize();
    expect(aside.querySelector('details .jp-source-group')).not.toBeNull();
    aside.style.setProperty('--detail-key-facts', '1');
    resize();
    const links = [...aside.querySelectorAll<HTMLAnchorElement>('.jp-peek-body > .jp-peek-links .jp-source-group a')];
    expect(links.map(link => link.textContent)).toEqual(labels.map(label => label.replace(/^Search /u, '')));
    expect(links.map(link => link.getAttribute('aria-label') || link.textContent)).toEqual(labels);
    expect(links.map(link => link.title || link.textContent)).toEqual(labels);
    expect(new Set(links.map(link => link.href)).size).toBe(labels.length);
    expect(links.every(link => link.target === '_blank' && link.rel === 'noopener' && link.classList.contains('external-link'))).toBe(true);
    expect(new URL(links.find(link => link.textContent === 'Wikipedia')!.href).searchParams.get('search')).toBe(topic);
    if (kind === 'book') expect(links[0]?.href).toBe('https://openlibrary.org/works/OL12W');
    expect(aside.querySelector('details .jp-peek-links')).toBeNull();
    aside.style.removeProperty('--detail-sources');
    aside.style.removeProperty('--detail-key-facts');
    resize();
    expect(aside.querySelector('.jp-source-group')).toBeNull();
    expect(calls()).toEqual(before);
});

it('prefers trustworthy Library identities and searches by checked ISBN when available', () => {
    const local = (kind: string, frontmatter: Record<string, unknown>) =>
        previewLinks(kind, {file: {}, frontmatter}, {title: 'A & B'}, {}).map(link => link.url);
    expect(local('movie', {tmdb_id: 13, imdb_id: 'tt0022345', Wikipedia: 'https://en.wikipedia.org/wiki/A_B',
        'Rotten Tomatoes URL': 'https://www.rottentomatoes.com/m/a_b'})).toEqual([
        'https://www.themoviedb.org/movie/13', 'https://www.imdb.com/title/tt0022345/', 'https://letterboxd.com/tmdb/13/',
        'https://en.wikipedia.org/wiki/A_B', 'https://www.rottentomatoes.com/m/a_b']);
    expect(local('tv', {TMDBId: 14, IMDBId: 'tt1234', rt_url: 'https://www.rottentomatoes.com/tv/a_b'})).toEqual([
        'https://www.themoviedb.org/tv/14', 'https://www.imdb.com/title/tt1234/', 'https://www.rottentomatoes.com/tv/a_b',
        'https://en.wikipedia.org/w/index.php?search=A%20%26%20B%20TV%20series']);
    expect(local('game', {'IGDB Slug': 'one-two', metacritic_url: 'https://www.metacritic.com/game/one-two/'}).slice(0, 2)).toEqual([
        'https://www.igdb.com/games/one-two', 'https://www.metacritic.com/game/one-two/']);
    expect(local('book', {'ISBN 10': '0-306-40615-2'}).slice(0, 2)).toEqual([
        'https://openlibrary.org/isbn/0306406152', 'https://www.goodreads.com/search?q=0306406152']);
    expect(local('book', {'Open Library Key': 'OL123M', 'Goodreads URL': 'https://www.goodreads.com/book/show/123.Title'}).slice(0, 2)).toEqual([
        'https://openlibrary.org/books/OL123M', 'https://www.goodreads.com/book/show/123']);
});

it.each([
    ['movie', {tmdb_id: '2/../secret', imdb_id: 'tt34?token=secret', rt_url: 'https://www.rottentomatoes.com/tv/wrong'}],
    ['tv', {tmdb_id: 0, imdb_id: ['tt123'], rt_url: 'https://www.rottentomatoes.com/m/wrong'}],
    ['game', {'IGDB Slug': '../secret', metacritic_url: 'https://www.metacritic.com/game/title?key=secret'}],
    ['book', {'ISBN 13': '9780306406158', 'Open Library Key': 'https://openlibrary.org.evil/works/OL123W', 'Goodreads ID': '1#secret'}],
    ['book', {'Open Library Key': 'OL12W', 'Open Library URL': 'https://openlibrary.org/works/OL13W', ISBN: 'not an ISBN'}],
] as const)('rejects invalid, conflicting and cross-medium %s destinations', (kind, fields) => {
    const links = previewLinks(kind, {file: {}, frontmatter: {...fields, Wikipedia: 'https://secret@en.wikipedia.org/wiki/Title'}}, {title: 'A & B'}, {});
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
        expect(link.search).toBe(true);
        expect(link.text).not.toMatch(/^Search /u);
        expect(link.url).toContain('A%20%26%20B');
        expect(link.url).not.toMatch(/secret|evil|wrong/u);
    }
});

it('keeps provider movie IDs and drops inherited destinations on a conflicting detail response', () => {
    const frontmatter = {tmdb_id: 13, imdb_id: 'tt111', Wikipedia: 'https://en.wikipedia.org/wiki/Saved',
        rt_url: 'https://www.rottentomatoes.com/m/saved'};
    const result = (imdb: string) => previewLinks('movie', {id: 13, existingMatch: {frontmatter}}, movie, {imdb}).map(link => link.url);
    expect(result('tt222')).toEqual(['https://www.themoviedb.org/movie/13', 'https://www.imdb.com/title/tt222/',
        'https://letterboxd.com/tmdb/13/', 'https://en.wikipedia.org/w/index.php?search=Paper%20Moons%20film',
        'https://www.rottentomatoes.com/search?search=Paper%20Moons']);
    expect(result('tt111').slice(-2)).toEqual([frontmatter.Wikipedia, frontmatter.rt_url]);
});

it.each(['tv', 'game'])('keeps %s selection lookup but refuses links from duplicate provider IDs', kind => {
    const note = () => ({frontmatter: {tmdb_id: 14, 'IGDB ID': 14, 'IGDB Slug': 'saved',
        Wikipedia: 'https://en.wikipedia.org/wiki/Saved', rt_url: 'https://www.rottentomatoes.com/tv/saved',
        metacritic_url: 'https://www.metacritic.com/game/saved/'}});
    const last = note();
    const links = (entries: Array<ReturnType<typeof note>>, slug?: string) => {
        const ambiguous = new WeakSet();
        const saved = previewIndex(entries.map(row => ['14', row]), ambiguous).get('14');
        expect(saved).toBe(last);
        return previewLinks(kind, {id: 14, slug, existing: saved, localGame: saved}, {title: 'Paper'}, {ambiguousSource: ambiguous.has(saved)})
            .map(link => link.url);
    };
    expect(links([last])).toContain(last.frontmatter.Wikipedia);
    expect(links([note(), last]).join(' ')).not.toMatch(/saved/iu);
    if (kind === 'game') {
        expect(links([last], 'provider')[0]).toBe('https://www.igdb.com/games/provider');
        expect(links([note(), last], 'provider')[0]).toBe('https://www.igdb.com/games/provider');
    }
});

it('inherits only canonical book URLs from a unique work, edition or checked ISBN, never from a title match', () => {
    const urls = {Wikipedia: 'https://en.wikipedia.org/wiki/Saved', 'Goodreads URL': 'https://www.goodreads.com/book/show/123'};
    const frontmatter = {...urls, 'Open Library Key': '/works/OL12W', 'Open Library URL': 'https://openlibrary.org/books/OL3M',
        ISBN: '0306406152', Publisher: 'Private', secret: 'Private'};
    const record = {frontmatter, isbn: frontmatter.ISBN};
    const work = {key: '/works/OL12W', firstPublished: true};
    const match = {record, status: 'match', reason: 'Open Library Key'};
    const snapshot = matchedBookLinks(work, match, [record]);
    expect(snapshot).toEqual(urls);
    expect(previewLinks('book', work, {title: 'Paper'}, {matchedBookLinks: snapshot}).map(link => link.url))
        .toEqual(['https://openlibrary.org/works/OL12W', urls['Goodreads URL'], urls.Wikipedia]);
    expect(matchedBookLinks(work, {...match, reason: 'title and author'}, [record])).toBeUndefined();
    expect(matchedBookLinks(work, {...match, status: 'conflict'}, [record])).toBeUndefined();
    expect(matchedBookLinks({key: '/books/OL4M'}, match, [record])).toBeUndefined();
    const edition = {key: '/books/OL3M', isbn: '9780306406157'};
    const isbn = {...match, reason: 'ISBN'};
    expect(matchedBookLinks(edition, isbn, [record])).toEqual(urls);
    expect(matchedBookLinks(edition, isbn, [record, {isbn10: '0306406152'}])).toBeUndefined();
    expect(matchedBookLinks({...edition, isbn: '9780306406158'}, isbn, [record])).toBeUndefined();
});
