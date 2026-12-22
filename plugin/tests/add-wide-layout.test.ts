import {afterEach, expect, it, vi} from 'vitest';
import JackPicker from '../vendor/add-media/JackPicker.js';
import {identity, describe as describePreview} from '../vendor/add-media/add-details.js';
import {JackLens, defineSchema} from '../src/lens';
import {installObsidianDom, setIcon} from './obsidian-mock';

afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

it('adds only the remaining film facts to the existing poster caption without fetching a preview', () => {
    installObsidianDom();
    vi.stubGlobal('localStorage', {getItem: () => null, setItem: vi.fn()});
    const rows = [
        {title: 'Daylight', year: '1997', metaShort: 'Kenji Arata', meta: 'Kenji Arata · 1h 44m · Drama', badge: 'Index', badgeTone: 'purple'},
        {title: 'Daylight', year: '2001', metaShort: 'Drama', meta: 'Drama, Mystery · TMDB 7.6'},
        {title: 'Night', year: '2027', metaShort: '47m', meta: '47m'},
    ];
    const onPick = vi.fn();
    const picker = JackPicker().mount(document.body, {
        obsidian: {setIcon}, Lens: JackLens, schema: defineSchema({text: ['title']}),
        id: 'movie-add:test', mediaKind: 'movie', title: 'Add movie', view: 'grid', rows, onPick,
        item: (row: typeof rows[number]) => ({...row, film: {coming: row.title === 'Night' ? '1 Feb 2027' : ''}}),
    });
    try {
        const cards = [...document.querySelectorAll<HTMLButtonElement>('.jp-card')];
        expect(cards).toHaveLength(3);
        expect(cards[0]?.querySelector('.jp-meta')?.firstChild?.textContent).toBe('1997 · Kenji Arata');
        expect(cards[0]?.querySelector('.jp-movie-extra')?.textContent).toBe('1h 44m · Drama');
        expect(cards[0]?.querySelector<HTMLElement>('.jp-badge')?.dataset.tone).toBe('purple');
        expect(cards[1]?.querySelector('.jp-meta')?.textContent).toBe('2001 · Drama, Mystery · TMDB 7.6');
        expect(cards[2]?.querySelector('.jp-meta')?.textContent).toBe('1 Feb 2027 · 47m');
        expect(cards[2]?.querySelector('.jp-movie-extra')).toBeNull();
        expect(onPick).not.toHaveBeenCalled();
        cards[0]?.querySelector<HTMLElement>('.jp-movie-extra')?.click();
        expect(onPick).toHaveBeenCalledExactlyOnceWith(rows[0]);
    } finally {
        picker.destroy();
    }
});

it.each([
    ['book', 'Published', '2014-03-01', '1 Mar 2014'],
    ['book', 'Published', '2014-03', 'Mar 2014'],
    ['book', 'Published', '2014', '2014'],
    ['game', 'Released', '2024-02-29', '29 Feb 2024'],
    ['game', 'Released', '2023-02-29', '2023-02-29'],
])('retains the precision of a %s %s date of %s through hydration', (kind, label, raw, display) => {
    installObsidianDom();
    const titles = document.createElement('div');
    const item = {title: 'Paper', year: '1997'};
    identity(titles, item, kind, null, vi.fn());
    const caption = titles.firstElementChild;
    identity(titles, item, kind, {facts: [[label, raw]]}, vi.fn());
    expect(titles.firstElementChild).toBe(caption);
    expect(titles.querySelector('.jp-peek-sub')?.textContent).toBe(display);
});

it.each([
    ['book', [['Author', 'A. Reader'], ['First published', '1980'], ['Pages', 420], ['Publisher', 'Press, Inc.'], ['ISBN', '01234']], ['History'],
        'By A. Reader420 pages · First published 1980', ['PublisherPress, Inc.', 'SubjectsHistory'], 'ISBN01234'],
    ['book', [['Author', 'A. Reader'], ['Published', '1980-02']], ['History', 'Travel', 'Roads', 'Maps'],
        'By A. ReaderPublished Feb 1980', ['SubjectsHistory, Travel, Roads'], 'More subjectsMaps'],
    ['movie', [['Written by', 'Jo Bell'], ['Studio', 'One, Two']], ['A', 'B', 'C', 'D', 'E'],
        '', ['CastA, B, C, D', 'Written byJo Bell', 'StudioOne, Two'], 'More castE'],
] as const)('keeps the first three %s rows distinct from the remaining details', (kind, facts, people, header, key, rest) => {
    installObsidianDom();
    const titles = document.createElement('div');
    const body = document.createElement('div');
    const item = {title: 'Paper'};
    const details = {facts, people};
    const value = (el: HTMLElement, text: unknown) => el.append(Array.isArray(text) ? text.join(', ') : String(text));
    const extra = identity(titles, item, kind, details, value, true);
    describePreview(body, details, item, kind, extra, value, window)();
    expect(titles.textContent).toBe('Paper' + header);
    expect([...body.querySelectorAll(':scope > .jp-peek-facts > div')].map(el => el.textContent)).toEqual(key);
    expect(body.querySelector('details')?.textContent).toBe('More details' + rest);
});

function widePreview(kind: string, details: Record<string, unknown>, title = 'Paper') {
    installObsidianDom();
    const root = document.createElement('div');
    const titles = root.createDiv();
    const body = root.createDiv();
    const item = {title};
    const value = (el: HTMLElement, text: unknown) => el.append(Array.isArray(text) ? text.join(', ') : String(text));
    const extra = identity(titles, item, kind, details, value, true);
    describePreview(body, details, item, kind, extra, value, window)();
    return root;
}

it('separates series counts and Ended from the saved viewing state and ignores stale next dates', () => {
    const series = {seasons: 1, episodes: '1', airing: 'Ended', network: 'NBC', last: '2020-01-30', next: '2099-05-09'};
    const ended = widePreview('tv', {series, facts: [['Status', 'Finished']]});
    expect([...ended.querySelectorAll('.jp-highlight span')].map(el => el.textContent)).toEqual(['1 season', '1 episode', 'Ended']);
    expect(ended.querySelector('.jp-record')?.textContent).toBe('In library · Finished');
    expect(ended.querySelector('.jp-peek-fact')?.textContent).toBe('Last aired30 Jan 2020');
    const airing = widePreview('tv', {series: {...series, airing: 'Returning Series', episodes: -1, seasons: 0}});
    expect(airing.querySelector('.jp-highlight')?.textContent).toBe('Returning');
    expect(airing.querySelector('.jp-peek-fact')?.textContent).toBe('Next episode9 May 2099');
    expect(widePreview('tv', {series: {airing: 'Unknown', next: '2020-01-01', network: 'Unknown'}}).textContent).toBe('Paper');
});

it('keeps subject and publication data distinct from aggregate edition fields and duplicate warnings', () => {
    const work = widePreview('book', {book: {work: true}, subtitle: 'Paper', people: ['History', 'Music', 'Sport', 'Books'],
        facts: [['Author', 'Unknown Author'], ['First published', '2020'], ['Pages', 500], ['Publisher', 'Aggregate'],
            ['ISBN', '9780306406157'], ['In library', 'Possible duplicate']]});
    expect(work.textContent).toBe('PaperFirst published 2020Possible duplicateSubjectsHistory, Music, SportMore detailsMore subjectsBooks');
    const edition = widePreview('book', {book: {saved: true, page: 134, progress: 42}, subtitle: 'Collected essays',
        facts: [['Author', 'A. Reader'], ['Published', '2021'], ['Pages', 320], ['Status', 'Reading'], ['Publisher', 'Beacon'], ['ISBN', '9780306406157']]});
    expect(edition.querySelector('.jp-highlight')?.textContent).toBe('320 pages · Published 2021');
    expect(edition.querySelector('.jp-record')?.textContent).toBe('In library · Reading · 42%');
    expect(edition.querySelector('details')?.textContent).toBe('More detailsISBN9780306406157');
    expect(widePreview('book', {facts: [['In library', 'In library']]}).textContent).toBe('PaperIn library');
});

it('bounds platforms and modes, keeps saved playtime once, and avoids duplicate game categories', () => {
    const game = {saved: true, status: 'In Progress', type: 'Expansion', primary: 'Windows', hours: 8,
        platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'Switch', 'PS4', 'PS5', 'Xbox One'],
        modes: ['Single player', 'Multiplayer', 'Multiplayer', 'Co-op']};
    const root = widePreview('game', {game, facts: [['Status', 'In progress'], ['Played', '8 hours'], ['Genres', 'Adventure']]});
    expect(root.querySelector('.jp-highlight')?.textContent).toBe('Expansion · Single player · Multiplayer');
    expect(root.querySelector('.jp-record')?.textContent).toBe('In library · In progress · 8 h played');
    expect(root.querySelector('.jp-peek-fact')?.textContent).toBe('PlatformsWindows, Mac, Linux, Switch, PS4, PS5 +1 more');
    expect(root.querySelector('details')?.textContent).toBe('More detailsMore modesCo-opMore platformsXbox One');
    expect(widePreview('game', {game}, 'Paper Expansion').querySelector('.jp-highlight')?.textContent).toBe('Single player · Multiplayer');
    for (const type of ['Main game', 'Unknown', '']) {
        expect(widePreview('game', {game: {saved: true, type}, facts: [['Status', 'Index']]}).textContent).toBe('PaperIn library');
    }
});
