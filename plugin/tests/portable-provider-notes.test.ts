import {createRequire} from 'node:module';
import {expect, it, vi} from 'vitest';
import {parse} from 'yaml';
import {TheaterCreator} from '../src/theater-create';
import {createMockApp, TFolder} from './obsidian-mock';

const load = createRequire(import.meta.url);
const theater = load('../vendor/add-media/MovieTheaterUtils.js');
const books = load('../vendor/add-media/bookSearchProvider.js');
const client = 'FolioLibrary/1.0 (Obsidian)';

it('creates a typed venue with reusable data and no external controls, then resolves it from saved bytes', async () => {
    const h = createMockApp();
    const seed = {noteName: 'City Cinema', officialName: 'City "Cinema"', addressLine: '1 Main Street', city: 'Town',
        latitude: '1.5', longitude: '-2', website: 'https://example.org'};
    const banner = 'Archive/Banners/City Cinema.jpg';
    h.addFile(banner, '');
    h.files.set('Films', new TFolder('Films'));
    Object.assign(h.raw.metadataCache, {getFileCache: () => null});
    const creator = new TheaterCreator(h.app, app => theater(app, {obsidian: {Modal: class {}}, user: {}}), undefined, () => 'Films');
    const {file} = await creator.create(seed);
    expect(file.path).toBe('Films/Theaters/City Cinema.md');
    expect(h.writes.map(write => write.path)).toEqual(['Films/Theaters', file.path]);
    const text = await h.app.vault.read(file);
    expect(text).not.toMatch(/notetoolbar|NoProps|Theater Map|Library\/Movies|\x60\x60\x60base/u);
    expect(parse(text.split('---')[1])).toMatchObject({Type: 'Movie Theater', 'Official Name': seed.officialName,
        Website: seed.website, Address: seed.addressLine, City: seed.city, coordinates: ['1.5', '-2'], location: '1.5,-2'});
    expect(text).not.toMatch(/Viewing Count|Movie Count/u);
    expect(text).not.toContain(banner);
    expect(await creator.inspect(seed)).toMatchObject({kind: 'existing', exact: true});
    await expect(creator.create(seed)).rejects.toThrow('explicitly');
    expect(await h.app.vault.read(file)).toBe(text);
});

it('uses a product identifier for locality and nearby theater lookups', async () => {
    const requestUrl = vi.fn(async ({url}: {url: string; headers?: Record<string, string>}) => ({
        status: 200, json: url.includes('nominatim') ? [{lat: '1', lon: '2', address: {city: 'Example'}}]
            : url.includes('overpass') ? {elements: [{lat: 1, lon: 2, tags: {name: 'Example Cinema'}}]} : {docs: [], items: []},
    }));
    const tp = {obsidian: {requestUrl, Modal: class {}}, user: {}};
    await theater({}, tp).searchTheaters('Example');
    for (const host of ['nominatim.openstreetmap.org', 'overpass-api.de']) {
        expect(requestUrl.mock.calls.find(([req]) => new URL(req.url).host === host)?.[0].headers?.['User-Agent']).toBe(client);
    }
});

it('never falls back to ambient configuration or direct requests for a missing Book provider', async () => {
    const requestUrl = vi.fn(), ProviderConfig = vi.fn(), staleSearch = vi.fn();
    const tp = {obsidian: {requestUrl}, user: {ProviderConfig, addProviders: () => undefined}};
    const adapter = books({}, tp, {providers: {openLibrary: {search: staleSearch}}});
    await expect(adapter.search('Example')).rejects.toThrow('OpenLibrary search failed');
    for (const spy of [ProviderConfig, requestUrl, staleSearch]) expect(spy).not.toHaveBeenCalled();
});

it('keeps Book work identity, release dates and HTTPS covers on the owner clients', async () => {
    const openLibrary = {search: vi.fn(async () => ({docs: [{key: '/works/OL12W', title: 'Example', first_publish_year: 1981, cover_i: 42}]}))};
    const adapter = books({}, {user: {addProviders: () => ({openLibrary})}});
    const result = await adapter.search('Example', {limit: 60});
    expect(result.items).toHaveLength(1);
    expect(adapter.toPlaylistItem(result.items[0])).toMatchObject({key: '/works/OL12W', firstPublished: true,
        publishedDate: '1981', cover: 'https://covers.openlibrary.org/b/id/42-M.jpg'});
    expect(openLibrary.search).toHaveBeenCalledWith('Example', {limit: 60});
});

it('requires the requested edition key before accepting edition dates and covers', () => {
    const edition = {key: '/books/OL13M', title: 'Example', publish_date: '2004-03-02', covers: [43]};
    expect(books.editionRow(edition, '/books/OL14M')).toBeNull();
    expect(books.editionRow(edition, edition.key)).toMatchObject({key: edition.key, firstPublished: false,
        publishedDate: '2004-03-02', cover: 'https://covers.openlibrary.org/b/id/43-M.jpg'});
});
