import {expect, it} from 'vitest';
import {renderBook, splitMedia, type BookSeed} from '../src/media-add-writer-core';
import {providerIdentities} from '../src/media-creation-core';
import {readBookAddPeerFrontmatter} from '../src/book-add-peer-frontmatter';

function render(metadata: Partial<BookSeed>) {
    return splitMedia(renderBook({id: 'local-identifier', title: 'Test', authors: [], published: '2002', ...metadata},
        'Index', {date: '2026-01-01', grade: ''}, '2026-01-01', []).content).fm;
}

it('keeps local IDs private and retains only explicit historical Google identifiers', () => {
    expect(render({})).not.toHaveProperty('Google Books ID');
    expect(render({googleBooksId: 'historic'})).toHaveProperty('Google Books ID', 'historic');
});

it.each([
    ['ol123w', '/works/OL123W', 'First published'],
    ['https://openlibrary.org/books/OL23M/Title?x=1', '/books/OL23M', 'Publication date (edition)'],
])('records canonical provenance for %s', (id, key, type) => {
    const fm = render({id, isbn10: '0306406152'});
    expect(fm).toMatchObject({'Open Library Key': key, URL: 'https://openlibrary.org' + key,
        release_date_source: 'https://openlibrary.org' + key, release_date_type: type});
    expect(fm).not.toHaveProperty('Google Books ID');
});

it.each([
    {id: '/books/OL123W'}, {openLibrary: 'https://foreign.example/works/OL1W'},
    {id: '/books/OL1M', openLibrary: '/books/OL2M'},
    {id: '/books/OL1M', url: 'https://openlibrary.org/books/OL2M'},
    {id: '/books/OL1M', isbn10: '0306406152', isbn13: '9780140328721'},
])('rejects malformed or conflicting book identities %#', metadata => {
    expect(() => render(metadata)).toThrow(/Book/u);
});

it('compares equivalent local identities without treating separate editions as a work', () => {
    const ids = (fm: Record<string, unknown>) => providerIdentities('book', fm);
    expect(ids({ISBN10: '0-306-40615-2'})).toEqual(ids({'ISBN 13': '9780306406157'}));
    expect(ids({open_library_key: 'OL1W'})).toEqual(ids({URL: 'https://openlibrary.org/works/OL1W/Title'}));
    expect(ids({open_library_key: 'OL1M'})).not.toEqual(ids({open_library_key: 'OL1W'}));
    const peer = readBookAddPeerFrontmatter('---\nType: book\nTitle: Test\nStatus: Index\nOpen Library Key: OL1W\nopen_library_key: https://openlibrary.org/works/OL1W\n---\nLiteral �');
    expect(peer['Open Library Key']).toBe('OL1W');
});

it.each([
    'Queue Position: 4', 'tags: [status/queue]', 'tags: [status/unknown]',
    'Status: null', 'Status: Unknown', 'status: ""',
    'Status: Queue', 'Status: Queue\nQueue Position: -1',
    'Status: Wishlist\nstatus: Queue', 'Status: Wishlist\ntags: [status/queue]',
    'Google Books ID: foo\ngoogle_books_id: bar', 'ISBN: not-an-isbn',
])('still rejects ambiguous rank, lifecycle or identity during a read-only Book scan: %s', fields => {
    const image = '---\nType: book\nTitle: Earlier book\n' + fields + '\n---\nA marked passage: \uFFFD.';
    expect(() => readBookAddPeerFrontmatter(image)).toThrow(/properties need review/u);
});
