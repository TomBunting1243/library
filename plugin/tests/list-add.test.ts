import {expect, it, vi} from 'vitest';
import type {MediaRow} from '../src/lens-index';
import {libraryMatch, listLines, matchLine, parseBulkLines, resolveList, type ListCandidate} from '../src/list-add';
import {ListProviders} from '../src/list-add-providers';
import type {Providers} from '../src/providers';
const candidate = (title = 'Example', year = '1995', id = '949'): ListCandidate => ({id, title, year, fact: 'Example Director', cover: ''});
const entry = (text: string) => parseBulkLines(text)[0];
const row = {file: {path: 'Library/Movies/Example (1995).md'}, title: 'Example', year: 1995, status: 'Backlog', frontmatter: {Type: 'movie', tmdb_id: 949, Status: 'Backlog'}} as unknown as MediaRow;
it('requires a verified edition to auto-check an ISBN and rechecks the edition at save', async () => {
    const pasted = entry('9780140328721');
    const edition = {key: '/books/OL1M', title: 'Sample'};
    const source = new ListProviders({openLibrary: {
        isbn: vi.fn().mockResolvedValueOnce({...edition, identifiers: {isbn_13: ['9780306406157']}})
            .mockResolvedValueOnce({...edition, identifiers: {isbn_13: [pasted.line]}}),
        document: async () => ({...edition, isbn_13: ['9780306406157']}),
    }} as unknown as Providers, 'book');
    expect(await source.lookup(pasted)).toEqual([]);
    const match = matchLine(pasted, await source.lookup(pasted));
    expect(match.state).toBe('match');
    await expect(source.details(match.candidates[0], 'Index', '2026-12-20')).rejects.toThrow('details');
});

it('preserves the entire Open Library page for ambiguous works and unrelated searches', async () => {
    const items = Array.from({length: 10}, (_, i) => ({key: '/works/OL' + i + 'W', title: i === 6 || i === 8 ? 'Wanted' : 'Near ' + i}));
    const source = new ListProviders({openLibrary: {search: async () => ({docs: items})}} as unknown as Providers, 'book');
    const lines = listLines(parseBulkLines('Wanted\nUnrelated\nNear 3'));
    await resolveList(lines, [], input => source.lookup(input));
    expect(lines.map(line => line.entry.title)).toEqual(['Wanted', 'Unrelated', 'Near 3']);
    for (const line of lines.slice(0, 2)) {
        expect(line.state).toBe('ambiguous');
        expect(line.ticked).toBe(false);
        expect(line.candidates.map(item => item.id)).toEqual(items.map(item => item.key));
    }
    expect(lines[2]).toMatchObject({state: 'match', ticked: true, candidate: {id: '/works/OL3W'}});
});

it('recognizes equivalent ISBNs and exact saved links locally and blocks conflicting records', async () => {
    const saved = {...row, frontmatter: {'ISBN 10': '0-14-032872-6', 'Open Library URL': 'https://openlibrary.org/books/OL8M/Sample',
        'Google Books URL': 'https://books.google.com/books?hl=en&id=legacy'}};
    for (const input of ['9780140328721', 'https://openlibrary.org/books/OL8M', 'https://books.google.com/books?id=legacy']) {
        expect(libraryMatch(entry(input), [saved], true)).toBe(saved);
    }
    expect(libraryMatch(entry('https://openlibrary.org/books/OL2M'), [saved], true)).toBeNull();
    const lines = listLines(parseBulkLines('https://openlibrary.org/books/OL2M'));
    await resolveList(lines, [saved], async () => [{...candidate('Sample', '', '/books/OL2M'), bookKind: 'Edition', isbn13: '9780140328721'}], undefined, undefined, true);
    expect(lines[0]).toMatchObject({state: 'conflict', ticked: false});
});

it.each([
    [['/works/OL8W'], 'library'],
    [[], 'conflict'],
    [['/works/OL99W'], 'conflict'],
    [['/works/OL8W', '/works/OL99W'], 'conflict'],
] as const)('requires the exact edition document to corroborate a saved work and ISBN %j', async (parents, state) => {
    const local = {...row, frontmatter: {'ISBN 10': '0140328726', 'Open Library Key': '/works/OL8W'}};
    const edition = {key: '/books/OL2M', title: 'Sample', isbn_13: ['9780140328721'], works: parents.map(key => ({key}))};
    const source = new ListProviders({openLibrary: {document: async () => edition}} as unknown as Providers, 'book');
    const lines = listLines(parseBulkLines('https://openlibrary.org/books/OL2M'));
    await resolveList(lines, [local], e => source.lookup(e), undefined, undefined, true);
    expect(lines[0].state).toBe(state);
    expect(lines[0].library).toBe(state === 'library' ? local : undefined);
});

it.each(['missing both', 'author supplied', 'cover supplied', 'complete', 'wrong key', 'wrong ISBN', 'wrong title', 'no detail', 'offline', 'placeholder'])('fills direct edition gaps only from a corroborated ISBN (%s)', async scenario => {
    const named = scenario === 'author supplied' || scenario === 'complete';
    const covered = scenario === 'cover supplied' || scenario === 'complete';
    const document = vi.fn(async () => ({key: '/books/OL22M', title: 'Sample', isbn_10: ['0140328726'], publishers: ['Press'], number_of_pages: 88,
        authors: named ? [{name: 'Writer'}] : [{key: '/authors/OL1A'}], covers: covered ? [42] : []}));
    const isbn = vi.fn(async () => {
        if (scenario === 'offline') throw new Error('offline');
        if (scenario === 'no detail') return null;
        return {key: scenario === 'wrong key' ? '/books/OL12M' : '/books/OL22M', title: scenario === 'wrong title' ? 'Other' : 'Sample',
            identifiers: {isbn_13: [scenario === 'wrong ISBN' ? '9780306406157' : '9780140328721']},
            authors: [{name: scenario === 'placeholder' ? 'Unknown Author' : 'Writer'}, {name: 'Contributor'}],
            cover: {medium: 'https://covers.openlibrary.org/b/id/9-M.jpg'}, number_of_pages: 123, publishers: [{name: 'Other'}]};
    });
    const source = new ListProviders({openLibrary: {document, isbn}} as unknown as Providers, 'book');
    const [choice] = await source.lookup(entry('https://openlibrary.org/books/OL22M'));
    const {metadata} = await source.details(choice, 'Queue', '2026-12-20');
    const valid = !scenario.startsWith('wrong') && !['no detail','offline'].includes(scenario);
    const authors = named ? ['Writer'] : !valid ? [] : scenario === 'placeholder' ? ['Contributor'] : ['Writer', 'Contributor'];
    const cover = covered ? 'https://covers.openlibrary.org/b/id/42-M.jpg' : valid ? 'https://covers.openlibrary.org/b/id/9-M.jpg' : '';
    expect(choice.cover).toBe(cover);
    expect(metadata).toMatchObject({id: '/books/OL22M', authors, pages: 88, publisher: 'Press'});
    expect(isbn).toHaveBeenCalledTimes(scenario === 'complete' ? 0 : 1);
    expect(document).toHaveBeenCalledTimes(2);
});

it.each([{identifiers: []}, {identifiers: ['9780140328721', '9780306406157']}, {identifiers: ['9780140328720']}])('never supplements an unverified or absent edition ISBN %j', async ({identifiers}) => {
    const isbn = vi.fn();
    const document = async () => ({key: '/books/OL22M', title: 'Sample', isbn_13: identifiers});
    const source = new ListProviders({openLibrary: {document, isbn}} as unknown as Providers, 'book');
    const choices = await source.lookup(entry('https://openlibrary.org/books/OL22M'));
    expect(choices).toHaveLength(identifiers.length ? 0 : 1);
    expect(isbn).not.toHaveBeenCalled();
});

it('keeps validated ISBN equivalence separate from malformed and raw values', async () => {
    const {bookProviderIdentities, comparableBookId} = await import('../src/book-provider-identities');
    const isbn = comparableBookId('isbn:9780140328721');
    expect(comparableBookId('isbn:0-14-032872-6')).toBe(isbn);
    expect(comparableBookId(isbn)).toBe(isbn);
    const alias = {...row, frontmatter: {'ISBN 10': '0-14-032872-6', ISBN13: '978-0-14-032872-1'}};
    expect(libraryMatch(entry('9780140328721'), [alias], true)).toBe(alias);
    expect(libraryMatch(entry('9780140328721'), [{...row, frontmatter: {'ISBN 13': '0140328726'}}], true)).toBeNull();
    for (const raw of ['978014032872', 'abc9780140328721', '9780140328721abc', '9780140328720', '9780140328721.', 'equivalent:978014032872']) {
        const ids = bookProviderIdentities({'ISBN 13': raw});
        expect(ids.flatMap(id => [id, comparableBookId(id)])).not.toContain(isbn);
    }
});

it.each(['978014032872', 'abc9780140328721', '9780140328720'])('never silently matches a local malformed ISBN %s, even with a valid alias', async invalid => {
    const local = {...row, frontmatter: {'ISBN 13': invalid}};
    const pasted = entry('9780140328721');
    expect(libraryMatch(pasted, [local], true)).toBeNull();
    const mixed = {...local, frontmatter: {...local.frontmatter, 'ISBN 10': '0140328726'}};
    expect(libraryMatch(pasted, [mixed], true)).toBeNull();
    const lines = listLines([pasted]);
    await resolveList(lines, [mixed], async () => [{...candidate('Sample', '', '/books/OL2M'), bookKind: 'Edition', isbn13: pasted.line, verifiedIsbn: pasted.line}], undefined, undefined, true);
    expect(lines[0]).toMatchObject({state: 'conflict', ticked: false});
});

it.each(['title', 'work link', 'edition link', 'isbn'])('retains readable genres through %s review and save', async scenario => {
    const work = {key: '/works/OL42W', title: 'Sample'}, edition = {key: '/books/OL12M', title: 'Sample', isbn_13: ['9780140328721']};
    const source = new ListProviders({openLibrary: {
        search: async () => ({docs: [{...work, subject: ['Fiction', 'form:large print', 'Fiction']}]}),
        details: async () => scenario === 'title' ? work : {...work, subjects: ['Fiction', 'nyt:hidden']},
        document: async (key: string) => key === work.key ? work : scenario === 'isbn' ? edition : {...edition, subjects: ['Fiction', 'genre:internal']},
        isbn: async () => ({...edition, identifiers: {isbn_13: edition.isbn_13}, subjects: [{name: 'Fiction'}, {name: 'form:large print'}]}),
    }} as unknown as Providers, 'book');
    const query = scenario === 'title' ? work.title : scenario === 'isbn' ? edition.isbn_13[0] : 'https://openlibrary.org' + (scenario === 'work link' ? work.key : edition.key);
    const [choice] = await source.lookup(entry(query));
    expect((await source.details(choice, 'Queue', '2026-12-20')).metadata).toMatchObject({categories: ['Fiction']});
});

it('keeps prior successes and only retries unchecked list rows after Open Library pressure',async()=>{
    const lines = listLines(parseBulkLines('Alpha\nBeta'));
    const lookup = vi.fn(async (line: typeof lines[number]['entry']) => {
        if (line.title==='Beta') throw {provider:'openLibrary', code:'rate-limit', status:429, retryAfterMs:60000};
        return [candidate(line.title)];
    });
    expect(await resolveList(lines,[],lookup)).toBe(true);
    expect(lines[0]).toMatchObject({state:'match',ticked:true});
    expect(lines[1]).toMatchObject({state:'unchecked',ticked:false,lookupPressure:'Open Library is rate limiting requests. Try again in 1 minute.'});
    const retry=vi.fn(async (line: typeof lines[number]['entry'])=>[candidate(line.title,'2000','789')]);
    expect(await resolveList(lines,[],retry)).toBe(false);
    expect(retry.mock.calls.map(([entry])=>entry.title)).toEqual(['Beta']);
    expect(lines.map(line=>line.state)).toEqual(['match','match']);
    expect(lines[1].lookupPressure).toBeUndefined();
});
