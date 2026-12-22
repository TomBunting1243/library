import {expect, it, vi} from 'vitest';
import factory from '../vendor/add-media/bookSearchProvider.js';
import identity from '../vendor/add-media/bookIdentity.js';

it('sends only usable requests to Open Library and rejects unusable work identities', async () => {
    const search = vi.fn().mockResolvedValue({docs: [
        {title: 'Key missing'}, {key: '/works/OL4W', title: ' '}, {key: '/books/OL1M', title: 'Edition'},
        {key: '/works/OL2W', title: 'Work', isbn: ['0140328726'], number_of_pages_median: 290, publisher: ['Press']},
    ]});
    const google = vi.fn();
    const provider = factory({}, {user: {addProviders: () => ({openLibrary: {search}, googleBooks: {search: google}})}});
    expect((await provider.search('  ')).items).toEqual([]);
    expect(search).not.toHaveBeenCalled();
    const result = await provider.search('Work', {limit: 60});
    expect(search.mock.calls).toEqual([['Work', {limit: 60}]]);
    expect(google).not.toHaveBeenCalled();
    expect(result.providers).toEqual(['openLibrary']);
    expect(result.items).toHaveLength(1);
    const row = provider.toPlaylistItem(result.items[0]);
    expect(row).toMatchObject({key: '/works/OL2W', isbn: '', pages: 0, publisher: '', firstPublished: true});
    expect(identity().candidateFromSearchItem(result.items[0])).toMatchObject({googleBooksId: '', googleBooksUrl: ''});
});

it('binds an edition to the requested key and a single equivalent ISBN pair', () => {
    const key = '/books/OL4M';
    const data = {key, title: 'Edition', identifiers: {isbn_10: ['0140328726'], isbn_13: ['9780140328721']}};
    expect(factory.editionRow(data, key, '0-14-032872-6')).toMatchObject({key, isbn13: '9780140328721', firstPublished: false});
    expect(factory.editionRow(data, '/books/OL5M')).toBeNull();
    expect(factory.editionRow(data, key, '9780306406157')).toBeNull();
    expect(factory.editionRow({...data, identifiers: {isbn_13: ['9780140328721', '9780306406157']}}, key, '0140328726')).toBeNull();
    expect(factory.editionRow({...data, title: ' '}, key)).toBeNull();
});

it('retains old ID recognition without treating blank identities as matches', () => {
    const books = identity();
    const record = books.recordFromFile({basename: 'Archive'}, {google_books_id: 'google:prior-id'});
    expect(books.matchCandidate({title: 'Earlier title', googleBooksId: 'prior-id'}, [record])).toMatchObject({status: 'match'});
    expect(books.matchCandidate({title: 'Unrelated', googleBooksId: ''}, [record])).toMatchObject({status: 'none'});
});

it('keeps the first twelve readable subjects on work, edition document and ISBN results', async () => {
    const readable = Array.from({length: 14}, (_, i) => 'Subject ' + i);
    const labels = ['form:novel', ' genre:fantasy', 'NYT:combined-print-and-e-book-fiction=2020-10-04',
        '  Subject 0  ', '', ...readable];
    const key = '/books/OL9M';
    const provider = factory({}, {user: {addProviders: () => ({openLibrary: {
        search: async () => ({docs: [{title: 'Book', key: '/works/OL7W', subject: labels}]}),
    }})}});
    const result = await provider.search('Book');
    expect(provider.toPlaylistItem(result.items[0]).categories).toEqual(readable.slice(0, 12));
    for (const subjects of [labels, labels.map(name => ({name}))]) {
        expect(factory.editionRow({key, title: 'Book', subjects}, key)?.categories).toEqual(readable.slice(0, 12));
    }
});

it('enriches only a verified edition with missing names or artwork', async () => {
    const key = '/books/OL4M';
    const doc = {key, title: 'Edition', isbn_10: ['0140328726'], authors: [{key: '/authors/OL1A'}, {name: 'Unknown Author'}, '/authors/OL2A'], covers: [42]};
    const row = factory.editionRow(doc, key)!;
    expect(row.authors).toEqual([]);
    const detail = {key, title: doc.title, authors: [{name: 'A Writer'}], identifiers: {isbn_13: ['9780140328721']},
        cover: {medium: 'https://covers.openlibrary.org/b/id/99-M.jpg'}};
    const isbn = vi.fn().mockResolvedValue(detail);
    const enriched = await factory.enrichEdition(row, {isbn});
    expect(enriched).toEqual({...row, author: 'A Writer', authors: ['A Writer']});
    expect(isbn.mock.calls).toEqual([['0140328726']]);
    await factory.enrichEdition(enriched, {isbn});
    await factory.enrichEdition(factory.editionRow({...doc, isbn_10: []}, key), {isbn});
    expect(isbn).toHaveBeenCalledOnce();
    for (const other of [{key: '/books/OL5M'}, {title: 'Other'}, {identifiers: {isbn_13: ['9780306406157']}}]) {
        isbn.mockResolvedValue({...detail, ...other});
        expect(await factory.enrichEdition(row, {isbn})).toEqual(row);
    }
    isbn.mockRejectedValue(new Error('offline'));
    expect(await factory.enrichEdition(row, {isbn})).toEqual(row);
});

it('requires consistency across every declared edition ISBN, but accepts a header alone', () => {
    const key = '/books/OL1M', doc = {key, title: 'Edition'};
    expect(factory.editionRow(doc, key)).toMatchObject({key, isbn: ''});
    expect(factory.editionRow({...doc, isbn_13: ['9780140328721', '9780306406157']}, key)).toBeNull();
    expect(factory.editionRow({...doc, isbn_10: ['0140328726'], identifiers: {isbn_13: ['9780306406157']}}, key)).toBeNull();
    expect(factory.editionRow({...doc, isbn_13: ['broken9780140328721']}, key)).toBeNull();
});

it('never manufactures a matching ISBN from letters or a bad checksum', () => {
    const books = identity();
    const item = {title: 'Selected', isbn13: '9780140328721'};
    for (const bad of ['broken9780140328721', '9780140328721!', '9780140328720']) {
        const record = books.recordFromFile({basename: 'Unrelated'}, {'ISBN 13': bad});
        expect(books.matchCandidate(item, [record])).toMatchObject({status: 'none'});
        expect(books.normalizeIdentifier(bad)).toBe('');
    }
    expect(books.normalizeIdentifier('978-0-14-032872-1')).toBe('9780140328721');
});

it('rejects unrelated cover URLs and keeps valid edition artwork', () => {
    const key = '/books/OL4M', valid = 'https://covers.openlibrary.org/b/id/42-M.jpg';
    const data = {key, title: 'Edition', cover: {medium: 'https://covers.openlibrary.org/b/../redirect', large: valid}};
    expect(factory.editionRow(data, key)?.cover).toBe(valid);
    expect(factory.editionRow({...data, cover: {medium: 'https://localhost/test.jpg'}}, key)?.cover).toBe('');
});
