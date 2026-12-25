import {describe, expect, it, vi} from 'vitest';
import {bookUpdatePatch, searchQuery} from '../src/book-update';
import {bookFacts, bookIdentity, bookUpdateError, bookMatches, matchWorkEdition, resolveBook, type BookRecord, type BookSource} from '../src/book-update-source';

const edition: BookRecord = {key: '/books/OL102M', title: 'Sample', authors: ['Sample Writer'], pages: 245,
    publisher: 'Example, Sample Press', published: '2020', isbn13: '9781234567132'};
const work = '/works/OL101W';
function source(): BookSource {
    return {isbn: vi.fn(async () => ({key: edition.key, title: edition.title, identifiers: {isbn_13: ['9781234567132']}})),
        document: vi.fn(async () => ({key: edition.key, title: edition.title, works: [{key: work}], isbn_13: ['9781234567132']})),
        search: vi.fn(async () => ({numFound: 1, start: 0, docs: [{key: work, title: edition.title, author_name: edition.authors,
            first_publish_year: 2020, publisher: ['Other publisher'], number_of_pages_median: 300, isbn: ['9781234567132']}]})),
        details: vi.fn(async () => ({key: work, title: edition.title}))};
}

describe('Open Library record ownership', () => {
    it.each(['ol101w', '/WORKS/ol101w/', 'https://www.openlibrary.org/works/OL101W/Sample?x=1#top'])(
        'normalizes %s for lookup only', async spelling => {
            const provider = source(), fm = {'Open Library Key': spelling, release_date_source: spelling};
            const record = await resolveBook(provider, bookIdentity(fm));
            expect(provider.details).toHaveBeenCalledWith(work);
            const {patch} = bookUpdatePatch(fm, {...record, published: '2020'});
            expect(patch).not.toHaveProperty('Open Library Key');
            expect(patch).not.toHaveProperty('release_date_source');
        });
    it('requires a real edition-to-work relationship for mixed saved identifiers', async () => {
        const provider = source();
        const fm = {open_library_key: 'OL102M', URL: 'https://openlibrary.org/works/OL101W/Sample'};
        const identity = bookIdentity(fm);
        expect(identity).toEqual({work, edition: edition.key, isbn: ''});
        await expect(resolveBook(provider, identity)).resolves.toMatchObject({key: edition.key});
        expect(provider.document).toHaveBeenCalledWith(edition.key);
        expect(provider.search).not.toHaveBeenCalled();
        for (const works of [undefined, [], [{key: '/works/OL2W'}], [{key: work}, {key: '/works/OL2W'}]]) {
            vi.mocked(provider.document).mockResolvedValueOnce({key: edition.key, title: edition.title, works});
            await expect(resolveBook(provider, identity)).rejects.toThrow(/couldn’t verify|don’t match/u);
        }
    });
    it.each([{'Open Library Key': '/works/OL1M'}, {'Open Library URL': 'https://openlibrary.org.fake/books/OL1M'},
        {URL:'https://openlibrary.org/books/OL1W'}, {release_date_source: '/works/OL1W/slug/extra'},
        {open_library_key:'OL1M', 'Open Library Key':'OL2M'}])('fails closed for malformed or contradictory keys %j', fm => {
        expect(() => bookIdentity(fm)).toThrow(/don’t match/u);
    });
    it('a single work search hit never claims an edition, even when it has ISBNs', async () => {
        const provider = source(), [picked] = await bookMatches(provider, 'Sample');
        expect(bookFacts(picked, true)).toBe('Sample Writer · Work · First published 2020');
        const record = await resolveBook(provider, bookIdentity({}), picked);
        expect(provider.document).not.toHaveBeenCalled();
        expect(provider.isbn).not.toHaveBeenCalled();
        const {patch} = bookUpdatePatch({}, record);
        expect(patch).toMatchObject({'Open Library Key': work, 'Release Date': '2020', Author: ['[[Sample Writer]]'], release_date_type: 'First published'});
        for (const key of ['Pages','ISBN 13','ISBN 10','Publisher']) expect(patch).not.toHaveProperty(key);
    });
    it('uses saved work alone without a search and retains edition metadata', async () => {
        const provider = source(), fm = {open_library_key: work, 'Release Date': '2024', release_date_type: 'Publication date (edition)'};
        const record = await resolveBook(provider, bookIdentity(fm));
        expect(provider.details).toHaveBeenCalledWith(work);
        expect(provider.search).not.toHaveBeenCalled();
        expect(bookUpdatePatch(fm, {...record, published: '2020'}).changes).toEqual([]);
    });
    it('verifies ISBN equivalents and the work relationship without replacing the work', async () => {
        const provider = source(), fm = {'Open Library Key': work, ISBN10: '1-23456-713-X', 'ISBN 13': 9781234567132, 'Release Date': '1950'};
        const record = await resolveBook(provider, bookIdentity(fm));
        expect(provider.isbn).toHaveBeenCalledWith('9781234567132');
        expect(provider.document).toHaveBeenCalledWith(edition.key);
        expect(bookUpdatePatch(fm, {...record, published: '2020'}).changes).toEqual([]);
        vi.mocked(provider.document).mockResolvedValueOnce({key: edition.key, title: edition.title, works: [{key: '/works/OL2W'}], isbn_13: ['9781234567132']});
        await expect(resolveBook(provider, bookIdentity(fm))).rejects.toThrow(/don’t match/u);
    });
    it.each([{ISBN: '9781234567133'}, {ISBN13: '9781234567132', ISBN: '0306406152'},
        {'Open Library Key': work, open_library_key: '/works/OL2W'}])('refuses conflicting or invalid saved identifiers %j', fm => {
        expect(() => bookIdentity(fm)).toThrow(/don’t match/u);
    });
    it('refuses unverified, mismatched or ambiguous ISBN hits', async () => {
        const provider = source(), saved = bookIdentity({ISBN: '9781234567132'});
        for (const result of [null, {key: work, title: 'Sample'}, {key: edition.key, title: 'Sample'}]) {
            vi.mocked(provider.isbn).mockResolvedValueOnce(result);
            await expect(resolveBook(provider, saved)).rejects.toThrow(/couldn’t verify/u);
        }
        for (const isbn_13 of [['9780306406157'], ['9780306406157','9781234567132']]) {
            vi.mocked(provider.isbn).mockResolvedValueOnce({key: edition.key, title: edition.title, identifiers: {isbn_13}});
            await expect(resolveBook(provider, saved)).rejects.toThrow(/don’t match/u);
        }
        await expect(resolveBook(provider, bookIdentity({'Open Library Key':edition.key, ISBN:'0306406152'}))).rejects.toThrow(/don’t match/u);
    });
    it('refuses unverifiable or unrelated editions and keeps an explicit ISBN without a page count', async () => {
        const provider = source();
        const match = () => matchWorkEdition(provider, work, '1-23456-713-x', () => true);
        vi.mocked(provider.isbn).mockResolvedValueOnce(null);
        await expect(match()).rejects.toThrow('Open Library couldn’t verify this edition. Check the ISBN.');
        for (const works of [[], [{key:work},{key:work}]]) {
            vi.mocked(provider.document).mockResolvedValueOnce({key:edition.key, title:edition.title, works, isbn_13:[edition.isbn13!]});
            await expect(match()).rejects.toThrow('Open Library couldn’t verify this edition. Check the ISBN.');
        }
        vi.mocked(provider.document).mockResolvedValueOnce({key:edition.key, title:edition.title, works:[{key:'/works/OL2W'}], isbn_13:[edition.isbn13!]});
        await expect(match()).rejects.toThrow('This edition doesn’t match the saved work. Check the ISBN.');
        const record = await match();
        expect(bookFacts(record)).toContain('Page count unavailable · ISBN 123456713X');
        const {patch} = bookUpdatePatch({'Open Library Key':work, 'Current Page': 49}, record);
        expect(patch).toEqual({'ISBN 10':'123456713X','ISBN 13':'9781234567132'});
    });
    it('uses ISBN then title and author as search hints without transmitting Google identifiers', async () => {
        expect(searchQuery({'ISBN 13': 9781234567132})).toBe('9781234567132');
        expect(searchQuery({Title: 'Story', Author: ['[[People/Writer|Writer]]', 'Other'], 'Google Books ID': 'secret'})).toBe('Story Writer');
        const provider = source();
        expect((await bookMatches(provider, '9781234567132'))[0].key).toBe(edition.key);
        expect(provider.search).not.toHaveBeenCalled();
        expect(bookFacts(edition, true)).toBe('Sample Writer · Edition · Example, Sample Press · 2020 · 245 pages · ISBN 9781234567132');
    });
});

describe('book facts patch', () => {
    it.each([
        {'Release Date': '2022', 'Publish Year': 2022},
        {'Release Date': '2022-04-15', 'Publish Year': '2022', release_date_precision: 'day'},
        {'Publish Year': 2022},
    ])('never treats a newly saved work key as provenance for legacy dates %j', dates => {
        const legacy = {'Google Books ID': 'legacy', ...dates};
        const record = {key: work, title: 'Book', published: '1950'};
        const first = bookUpdatePatch(legacy, record).patch;
        expect(first).toEqual({'Open Library Key': work});
        const saved = {...legacy, ...first};
        expect(bookUpdatePatch(saved, record).changes).toEqual([]);
        expect(bookUpdatePatch(saved, {...record, published:'1950-02-01'}).changes).toEqual([]);
    });
    it('protects a legacy untyped date when matching an edition as well', () => {
        const fm = {'Google Books ID':'legacy', 'Release Date':'2022', 'Publish Year':2022};
        const saved = {...fm, ...bookUpdatePatch(fm, edition).patch};
        expect(saved).toMatchObject(fm);
        expect(saved).not.toHaveProperty('release_date_type');
        expect(bookUpdatePatch(saved, edition).changes).toEqual([]);
    });
    it('fills empty work dates and refines verified first publication without decreasing precision', () => {
        const record = {key:work, title:'Book', published:'1950'};
        const empty = {'Open Library Key':work, 'Release Date':'', 'Publish Year':''};
        const dated = {...empty, ...bookUpdatePatch(empty, record).patch};
        expect(dated).toMatchObject({'Release Date':'1950', 'Publish Year':'1950', release_date_type:'First published',
            release_date_precision:'year', release_date_source:'https://openlibrary.org' + work});
        for (const fm of [dated, {...dated, release_date_type:undefined}]) {
            const refined = {...fm, ...bookUpdatePatch(fm, {...record, published:'1950-04-06'}).patch};
            expect(refined).toMatchObject({'Release Date':'1950-04-06', release_date_precision:'day', release_date_type:'First published'});
            expect(bookUpdatePatch(refined, record).changes).toEqual([]);
        }
    });
    it('keeps stored types, precise release dates and personal fields through repeated checks', () => {
        const fm = {Title: 'Mine', Author: ['[[Mine]]'], Pages: '289', release_date_type: 'Publication date (edition)', 'Publish Year': '2013', 'Release Date': '2020-05-13', Rating: 'A',
            Favorite: true, Cover: 'local.jpg', 'Google Books ID': 'keep', 'Google Books URL': 'keep', URL: 'keep'};
        const {patch, changes} = bookUpdatePatch(fm, edition);
        expect(patch).toMatchObject({Pages: '245', 'Publish Year': '2020'});
        for (const key of Object.keys(fm).filter(k => !['Pages','Publish Year'].includes(k))) expect(patch).not.toHaveProperty(key);
        expect(changes).toHaveLength(Object.keys(patch).length);
        expect(bookUpdatePatch({...fm,...patch}, edition).changes).toEqual([]);
    });
    it.each(['First published', 'Original release'])('retains %s when refreshing an edition', release_date_type => {
        const fm = {release_date_type, 'Release Date': '1950', 'Publish Year': 1950};
        expect({...fm,...bookUpdatePatch(fm, edition).patch}).toMatchObject(fm);
    });
    it.each(['2019', '2020-02-30', '2020-13-01'])('keeps a precise edition and matching year when offered %s', published => {
        const fm = {release_date_type: 'Publication date (edition)', release_date_precision: 'day', release_date_source: 'old', 'Release Date': '2014-01-01', 'Publish Year': 2014};
        expect({...fm, ...bookUpdatePatch(fm, {...edition, published}).patch}).toMatchObject(fm);
    });
    it('never blanks stored facts and keeps leading zeroes on new ISBNs', () => {
        const fm = {Publisher: 'Keep', Pages: '100', Subtitle: 'Keep', 'Open Library Key': edition.key};
        expect(bookUpdatePatch(fm, {key: edition.key, title: 'Ignored', subtitle: '', pages: 0, isbn10: '0306406152'}).patch).toEqual({'ISBN 10':'0306406152'});
    });
});

it('distinguishes book-update admission pressure, remote cooldown and unrelated failures',()=>{
    expect(bookUpdateError({provider:'openLibrary',code:'busy'})).toBe('Book lookup is busy. Try again in a moment.');
    expect(bookUpdateError({provider:'openLibrary',code:'rate-limit',status:429,retryAfterMs:2000}))
        .toBe('Open Library is rate limiting requests. Try again in 2 seconds.');
    expect(bookUpdateError({provider:'openLibrary',code:'network'})).toBe('Couldn’t reach Open Library. Try again.');
});
