import {afterEach, describe, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom, TFile} from './obsidian-mock';
import {bookProviderIdentities} from '../src/book-provider-identities';
import {PlaylistAddPicker, type PlaylistAddItem} from '../src/playlist-add-picker';
vi.mock('obsidian', async original => ({...await original<object>(), prepareFuzzySearch: (query: string) => (text: string) => text.toLowerCase().includes(query.toLowerCase()) ? {score: -text.length} : null}));
vi.mock('../src/mobile-sheet', () => ({MobileSuggestModal: class {
    modalEl = document.createElement('div'); inputEl = document.createElement('input'); limit = 0; emptyStateText = ''; selected = vi.fn();
    constructor(public app: unknown) {document.body.append(this.modalEl);}
    setPlaceholder() {} selectSuggestion(row: PlaylistAddItem) {this.selected(row);} close() {this.modalEl.remove();}
}}));
installObsidianDom();
afterEach(() => {vi.useRealTimers(); document.body.replaceChildren();});
function fixture(medium: 'movie' | 'book' | 'game' = 'movie') {
    vi.useFakeTimers(); const mock = createMockApp(), files = [new TFile('Library/Movies/Helm.md'), new TFile('Library/Movies/Helmsman.md')];
    mock.addFile('Library/Movies/Owned.md', '');
    Object.assign(mock.raw.metadataCache, {getFileCache: () => ({frontmatter: {tmdb_id: 7}})});
    const search = vi.fn(async () => ({results: [{id: 7, title: 'Owned'}, {id: 8, title: 'Helm new', release_date: '2026-01-01'}]}));
    const request = vi.fn(async () => [{id: 9, slug: 'game', name: 'Game', platforms: [{abbreviation: 'PC'}]}]);
    const books = vi.fn(async () => ({docs: [{key: '/works/OL1W', title: 'Book', author_name: ['Author'], first_publish_year: 2026}]}));
    const library = vi.fn(), catalogue = vi.fn();
    const modal = new PlaylistAddPicker(mock.app, files as never, medium, {tmdb: {search}, igdb: {request}, openLibrary: {search: books}} as never, 'Test', library, catalogue);
    const get = (q: string) => {modal.inputEl.value = q; return modal.getSuggestions(q);};
    return {modal, get, search, request, books, library, catalogue, files};
}
describe('playlist catalogue picker', () => {
    it('lists all library files on empty input, fuzzy matches on one character and never fetches below two', async () => {
        const f = fixture(); expect(f.get('')).toEqual(f.files.map(file => ({kind: 'library', file})));
        expect(f.get('h')).toHaveLength(2); await vi.advanceTimersByTimeAsync(300); expect(f.search).not.toHaveBeenCalled();
    });
    it('debounces, renders library first then status, dedupes, caches and makes inert rows unselectable', async () => {
        const f = fixture(), pending = f.get('helm');
        expect(pending.map(row => row.kind)).toEqual(['library', 'library', 'status']);
        expect(pending.at(-1)).toEqual({kind: 'status', text: 'Searching TMDB…'});
        f.modal.selectSuggestion(pending[2], new MouseEvent('click')); f.modal.selectSuggestion(pending[2], new KeyboardEvent('keydown'));
        expect((f.modal as unknown as {selected: ReturnType<typeof vi.fn>}).selected).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(259); expect(f.search).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(1);
        const rows = f.get('helm'); expect(rows.at(-1)).toMatchObject({kind: 'catalogue', title: 'Helm new', pick: {id: '8', source: 'tmdb', medium: 'movie'}});
        expect(rows).toHaveLength(3); f.get('other'); f.get('helm'); await vi.advanceTimersByTimeAsync(300); expect(f.search).toHaveBeenCalledOnce();
        f.modal.onChooseSuggestion(rows[0]); expect(f.library).toHaveBeenCalledWith(f.files[0]);
        f.modal.onChooseSuggestion(rows.at(-1)!); expect(f.catalogue).toHaveBeenCalledWith({id: '8', source: 'tmdb', medium: 'movie'});
    });
    it('keeps library rows working on empty and failed catalogue results', async () => {
        const f = fixture(); f.search.mockResolvedValueOnce({results: []}); f.get('he'); await vi.advanceTimersByTimeAsync(260);
        expect(f.get('he').at(-1)).toEqual({kind: 'status', text: 'No other matches on TMDB'});
        f.search.mockRejectedValueOnce(Error('offline')); f.get('helm'); await vi.advanceTimersByTimeAsync(260);
        const rows = f.get('helm'); expect(rows.at(-1)).toEqual({kind: 'status', text: "Can't search right now"});
        f.modal.onChooseSuggestion(rows[0]); expect(f.library).toHaveBeenCalledOnce();
    });
    it('serializes requests, drops obsolete responses, and renders only the current result', async () => {
        const f = fixture(); let resolve!: (value: {results: {id: number; title: string}[]}) => void;
        f.search.mockImplementationOnce(() => new Promise(done => {resolve = done;}));
        f.get('old'); await vi.advanceTimersByTimeAsync(260); f.get('new'); await vi.advanceTimersByTimeAsync(260); expect(f.search).toHaveBeenCalledOnce();
        resolve({results: [{id: 10, title: 'Obsolete'}]}); await vi.advanceTimersByTimeAsync(0);
        expect(f.search).toHaveBeenCalledTimes(2); expect(f.get('new').some(row => row.kind === 'catalogue' && row.title === 'Obsolete')).toBe(false);
        f.get('old'); expect(f.get('old').at(-1)).toEqual({kind: 'status', text: 'Searching TMDB…'});
    });
    it('does not re-render when closed with an outstanding request', async () => {
        const f = fixture(); let resolve!: (value: {results: never[]}) => void;
        f.search.mockImplementationOnce(() => new Promise(done => {resolve = done;})); const input = vi.fn(); f.modal.inputEl.addEventListener('input', input);
        f.get('helm'); await vi.advanceTimersByTimeAsync(260); f.modal.close(); resolve({results: []}); await vi.advanceTimersByTimeAsync(0); expect(input).not.toHaveBeenCalled();
    });
    it.each(['game', 'book'] as const)('searches only the %s provider and carries the right handoff identity', async medium => {
        const f = fixture(medium); f.get('a"b\\c'); await vi.advanceTimersByTimeAsync(260);
        expect(f.search).not.toHaveBeenCalled();
        if (medium === 'game') {
            expect(f.request).toHaveBeenCalledWith('games', 'search "a\\"b\\\\c"; fields id,name,slug,first_release_date,platforms.abbreviation,platforms.name; limit 20;');
            expect(f.books).not.toHaveBeenCalled();
            expect(f.get('a"b\\c').at(-1)).toMatchObject({note: 'PC', pick: {id: 'game', source: 'igdb'}});
        }
        else {expect(f.books).toHaveBeenCalledWith('a"b\\c', {limit: 10}); expect(f.request).not.toHaveBeenCalled(); expect(f.get('a"b\\c').at(-1)).toMatchObject({title: 'Book', note: 'Author · 2026 · Work', pick: {id: '/works/OL1W', source: 'openlibrary'}});}
    });
});

it.each([['book', 'Open Library'], ['movie', 'TMDB'], ['game', 'IGDB']] as const)(
    'attaches the static %s source to the first result without an extra keyboard step', async (medium, source) => {
        const {modal, catalogue, get} = fixture(medium);
        const pending = get('unmatched');
        expect(pending.map(row => row.kind)).toEqual(['status']);
        const selected = (modal as unknown as {selected: ReturnType<typeof vi.fn>}).selected;
        modal.selectSuggestion(pending[0], new KeyboardEvent('keydown', {key: 'Enter'}));
        await vi.advanceTimersByTimeAsync(260);
        const results = get('unmatched');
        expect(results.map(row => row.kind)).toEqual(['catalogue']);
        const content = document.body.createDiv(), first = results[0];
        modal.renderSuggestion(first, content);
        expect(content.querySelector('.suggestion-content')?.firstElementChild?.textContent).toBe('From ' + source);
        expect(content.querySelector('a, button')).toBeNull();
        expect(content.querySelector('.suggestion-title')?.textContent).toBe(first.kind === 'catalogue' && first.title);
        expect(selected).not.toHaveBeenCalled();
        expect(catalogue).not.toHaveBeenCalled();
        modal.selectSuggestion(first, new KeyboardEvent('keydown', {key: 'Enter'}));
        expect(selected).toHaveBeenCalledExactlyOnceWith(first);
        modal.onChooseSuggestion(first);
        expect(catalogue).toHaveBeenCalledExactlyOnceWith(first.kind === 'catalogue' && first.pick);
    });

it('keeps Open Library duplicates visible and routes only a unique offered local volume', async () => {
    vi.useFakeTimers();
    const {app} = createMockApp(), local = new TFile('Library/Books/Harbor.md'), member = new TFile('Library/Books/Member.md');
    const bookFiles = new Map([['openlibrary:OL1W', local], ['openlibrary:OL3W', member], ['openlibrary:OL4W', null]]);
    const titles = ['owned', 'new', 'member', 'multiple', 'other'];
    const search = vi.fn(async () => ({docs: titles.map((title, i) => ({key: '/works/OL' + (i + 1) + 'W', title}))}));
    const library = vi.fn(), catalogue = vi.fn();
    const modal = new PlaylistAddPicker(app, [local] as never, 'book', {openLibrary: {search}} as never, 'List', library, catalogue,
        undefined, {ids: new Set(bookFiles.keys()), active: () => true, bookFiles: bookFiles as never});
    modal.getSuggestions('harbor');
    await vi.advanceTimersByTimeAsync(260);
    expect(search).toHaveBeenCalledWith('harbor', {limit: 10});
    const rows = modal.getSuggestions('harbor');
    expect(rows.slice(0, 2).map(row => row.kind)).toEqual(['library', 'catalogue']);
    const results = rows.filter(row => row.kind === 'catalogue');
    expect(results.map(row => row.title)).toEqual(['owned', 'new', 'other', 'member', 'multiple']);
    expect(results.map(row => row.existing)).toEqual(['In Library', undefined, undefined, 'Already on this playlist', 'In Library']);
    for (const row of results) {
        const el = document.body.createDiv();
        modal.renderSuggestion(row, el);
        expect(el.querySelector('a')).toBeNull();
        if (row.existing && !row.local) expect(el.querySelector('.suggestion-aux')).toBeNull();
        modal.onChooseSuggestion(row);
    }
    expect(library).toHaveBeenCalledExactlyOnceWith(local);
    expect(catalogue.mock.calls.map(([pick]) => pick.id)).toEqual(['/works/OL2W', '/works/OL5W']);
});

it('keeps local matches usable through a failure and retries the same query after editing', async () => {
    const f = fixture('book');
    f.books.mockRejectedValueOnce(new Error('offline'));
    f.get('helm');
    await vi.advanceTimersByTimeAsync(260);
    const rows = f.get('helm');
    expect(rows.map(row => row.kind)).toEqual(['library', 'library', 'status']);
    expect(rows.at(-1)).toMatchObject({text: 'Couldn’t reach Open Library. Try again.'});
    f.modal.onChooseSuggestion(rows[0]);
    expect(f.library).toHaveBeenCalledOnce();
    f.get(''); f.get('helm');
    await vi.advanceTimersByTimeAsync(260);
    expect(f.get('helm').at(-1)).toMatchObject({kind: 'catalogue'});
});

it.each([false, true])('resolves only a unique ISBN equivalent with no conflicting edition (conflict %s)', async conflict => {
    vi.useFakeTimers();
    const {app} = createMockApp(), local = new TFile('Library/Books/Sample.md');
    const bookFiles = new Map([['isbn:0140328726', local]]);
    if (conflict) bookFiles.set('openlibrary:OL2M', local);
    const isbn = vi.fn(async () => ({key: '/books/OL1M', title: 'Sample', identifiers: {isbn_13: ['9780140328721']}}));
    const library = vi.fn(), catalogue = vi.fn();
    const modal = new PlaylistAddPicker(app, [local] as never, 'book', {openLibrary: {isbn}} as never, 'List', library, catalogue,
        undefined, {ids: new Set(bookFiles.keys()), active: () => true, bookFiles: bookFiles as never});
    modal.getSuggestions('9780140328721');
    await vi.advanceTimersByTimeAsync(260);
    const choice = modal.getSuggestions('9780140328721').at(-1)!;
    expect(choice).toMatchObject({note: 'Edition', existing: 'In Library'});
    modal.onChooseSuggestion(choice);
    expect(library).toHaveBeenCalledTimes(conflict ? 0 : 1);
    expect(catalogue).not.toHaveBeenCalled();
});

it('uses saved Google links without credentials and never queries another provider for a pin', async () => {
    vi.useFakeTimers();
    const {app} = createMockApp(), local = new TFile('Library/Books/Sample.md');
    const bookFiles = new Map([['google:legacy', local]]);
    const search = vi.fn(), library = vi.fn(), catalogue = vi.fn();
    const modal = new PlaylistAddPicker(app, [local] as never, 'book', {openLibrary: {search}} as never, 'List', library, catalogue,
        undefined, {ids: new Set(bookFiles.keys()), active: () => true, bookFiles: bookFiles as never, bookFrontmatter:new Map([[local,{'Google Books ID':'legacy'}]]) as never});
    expect(modal.getSuggestions('https://books.google.com/books?id=legacy')).toEqual([{kind: 'library', file: local}]);
    expect(modal.getSuggestions('https://books.google.com/books?id=other')).toEqual([{kind: 'status', text: 'Configure Google Books to look up this volume.'}]);
    await vi.advanceTimersByTimeAsync(300);
    expect(search).not.toHaveBeenCalled();
});

it.each(['verified', 'unrelated', 'different ISBN', 'missing parent', 'different edition'])('checks %s edition provenance before resolving an ISBN to a saved work', async scenario => {
    vi.useFakeTimers();
    const {app} = createMockApp(), local = new TFile('Library/Books/Sample.md');
    const bookFiles = new Map([['isbn:0140328726', local], ['openlibrary:OL8W', local]]);
    const isbn = vi.fn(async () => ({key: '/books/OL1M', title: 'Sample', identifiers: {isbn_13: ['9780140328721']}}));
    const document = vi.fn(async () => ({key: scenario === 'different edition' ? '/books/OL2M' : '/books/OL1M', title: 'Sample',
        works: scenario === 'missing parent' ? [] : [{key: scenario === 'unrelated' ? '/works/OL9W' : '/works/OL8W'}],
        isbn_13: [scenario === 'different ISBN' ? '9780306406157' : '9780140328721']}));
    const library = vi.fn(), catalogue = vi.fn();
    const modal = new PlaylistAddPicker(app, [local] as never, 'book', {openLibrary: {isbn, document}} as never, 'List', library, catalogue,
        undefined, {ids: new Set(bookFiles.keys()), active: () => true, bookFiles: bookFiles as never});
    modal.getSuggestions('9780140328721');
    await vi.advanceTimersByTimeAsync(260);
    expect(document).toHaveBeenCalledExactlyOnceWith('/books/OL1M');
    modal.onChooseSuggestion(modal.getSuggestions('9780140328721').at(-1)!);
    expect(library).toHaveBeenCalledTimes(scenario === 'verified' ? 1 : 0);
    expect(catalogue).not.toHaveBeenCalled();
});

it('passes verified author names and artwork for a direct edition link', async () => {
    vi.useFakeTimers();
    const {app} = createMockApp(), catalogue = vi.fn();
    const edition = {key: '/books/OL22M', title: 'Sample', isbn_13: ['9780140328721'], authors: [{key: '/authors/OL1A'}]};
    const url = 'https://openlibrary.org' + edition.key, cover = 'https://covers.openlibrary.org/b/id/9-M.jpg';
    const isbn = vi.fn(async () => ({key: edition.key, title: edition.title, identifiers: {isbn_10: ['0140328726']},
        authors: [{name: 'Writer'}], cover: {medium: cover}}));
    const modal = new PlaylistAddPicker(app, [], 'book', {openLibrary: {document: async () => edition, isbn}} as never, 'List', vi.fn(), catalogue);
    modal.getSuggestions(url);
    await vi.advanceTimersByTimeAsync(260);
    const row = modal.getSuggestions(url).at(-1)!;
    expect(row).toMatchObject({note: 'Writer · Edition'});
    modal.onChooseSuggestion(row);
    expect(catalogue).toHaveBeenCalledWith(expect.objectContaining({id: edition.key, authors: ['Writer'], cover}));
    expect(isbn).toHaveBeenCalledExactlyOnceWith('9780140328721');
});

it.each([false, true])('never routes a truncated ISBN to the wrong local file (mixed valid alias %s)', async mixed => {
    vi.useFakeTimers();
    const {app} = createMockApp(), local = new TFile('Library/Books/Unrelated.md');
    const bookFiles = new Map([['isbn:978014032872', local]]);
    if (mixed) bookFiles.set('isbn:0140328726', local);
    const isbn = vi.fn(async () => ({key: '/books/OL1M', title: 'Sample', identifiers: {isbn_13: ['9780140328721']}}));
    const library = vi.fn(), catalogue = vi.fn();
    const modal = new PlaylistAddPicker(app, [local] as never, 'book', {openLibrary: {isbn}} as never, 'List', library, catalogue,
        undefined, {ids: new Set(bookFiles.keys()), active: () => true, bookFiles: bookFiles as never});
    modal.getSuggestions('9780140328721');
    await vi.advanceTimersByTimeAsync(260);
    const choice = modal.getSuggestions('9780140328721').at(-1)!;
    modal.onChooseSuggestion(choice);
    expect(library).not.toHaveBeenCalled();
    expect(catalogue).toHaveBeenCalledTimes(mixed ? 0 : 1);
});

it('carries safe work artwork and readable subjects through playlist selection', async () => {
    const f = fixture('book');
    f.books.mockResolvedValueOnce({docs: [{key: '/works/OL1W', title: 'Book', author_name: ['Writer'], first_publish_year: 2020,
        ...{cover_i: 72, subject: ['Fiction', 'nyt:hidden']}}]});
    f.get('Book');
    await vi.advanceTimersByTimeAsync(260);
    f.modal.onChooseSuggestion(f.get('Book').at(-1)!);
    expect(f.catalogue).toHaveBeenCalledWith(expect.objectContaining({cover: 'https://covers.openlibrary.org/b/id/72-M.jpg', categories: ['Fiction']}));
});

it('keeps the first actionable match before an inert duplicate even when two files share a malformed claim', async () => {
    vi.useFakeTimers();
    const {app} = createMockApp(), first = new TFile('Library/Books/First.md'), other = new TFile('Library/Books/Second.md');
    const bookFiles = [['openlibrary:OL1W', first], ['isbn:978014032872', first], ['isbn:978014032872', other], ['isbn:0140328726', first]] as const;
    const search = vi.fn(async () => ({docs: [{key: '/works/OL1W', title: 'Blocked'}, {key: '/works/OL2W', title: 'Available'}]}));
    const library = vi.fn(), catalogue = vi.fn();
    const modal = new PlaylistAddPicker(app, [first, other] as never, 'book', {openLibrary: {search}} as never, 'List', library, catalogue,
        undefined, {ids: new Set(bookFiles.map(([id]) => id)), active: () => true, bookFiles: bookFiles as never});
    modal.getSuggestions('unmatched');
    await vi.advanceTimersByTimeAsync(260);
    const rows = modal.getSuggestions('unmatched');
    expect(rows).toMatchObject([{kind: 'catalogue', title: 'Available'}, {kind: 'catalogue', title: 'Blocked', existing: 'In Library'}]);
    const rendered = rows.map(row => {const el = document.body.createDiv(); modal.renderSuggestion(row, el); return el;});
    expect(rendered.filter(el => el.textContent?.includes('From Open Library'))).toEqual([rendered[0]]);
    expect(catalogue).not.toHaveBeenCalled();
    modal.onChooseSuggestion(rows[1]);
    expect(library).not.toHaveBeenCalled();
    expect(catalogue).not.toHaveBeenCalled();
});

describe('Google Books in the standalone playlist picker', () => {
    const edition = (id: string, title: string) => ({source:'googleBooks',id,sourceUrl:'https://books.google.com/books?id='+id,volumeInfo:{title,
        authors:['Fixture author'],industryIdentifiers:[{type:'ISBN_13',identifier:'9780140328721'}]}});
    function books() {
        vi.useFakeTimers();
        const {app}=createMockApp(), library=vi.fn(), catalogue=vi.fn(), search=vi.fn(async()=>[edition('a','First'),edition('b','Second')]);
        const configured=vi.fn(async()=>true), open=vi.fn(async()=>({docs:[]}));
        const modal=new PlaylistAddPicker(app,[],'book',{googleBooks:{search,configured},openLibrary:{search:open}} as never,'List',library,catalogue);
        return {modal,search,configured,open,library,catalogue,app};
    }
    it('renders the source at each ranked edition and passes the exact reviewed facts on selection',async()=>{
        const {modal,catalogue}=books();
        modal.getSuggestions('fixture'); await vi.advanceTimersByTimeAsync(260);
        const rows=modal.getSuggestions('fixture').filter(r=>r.kind==='catalogue');
        expect(rows.map(r=>r.pick.id)).toEqual(['a','b']);
        for (const [i,row] of rows.entries()) {
            const el=document.body.createDiv(); modal.renderSuggestion(row,el);
            expect(el.querySelector('img[alt="Powered by Google"]')).not.toBeNull(); expect(el.querySelector('a')?.href).toBe('https://books.google.com/books?id='+row.pick.id);
            expect(el.textContent).toContain('result '+(i+1));
        }
        modal.selectSuggestion(rows[1],new KeyboardEvent('keydown',{key:'Enter'})); modal.onChooseSuggestion(rows[1]);
        expect(catalogue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({source:'googlebooks',id:'b',isbn10:undefined,isbn13:'9780140328721',
            reviewedGoogle:expect.objectContaining({googleBooksId:'b',title:'Second',isbn13:'9780140328721',isbn10:''})}));
    });

    it.each([
        'books.google.com/books?id=a',
        '//books.google.com/books?id=a',
        '[Test](https://books.google.com/books?id=a)',
        '[[https://books.google.com/books?id=a|Test]]',
        '<https://books.google.com/books?id=a>',
        'https://www.googleapis.com/books/v1/volumes/a',
        'books.googleapis.com/books/v1/volumes/a',
        'https://books.google.com/other/../books?id=a',
        'https://books.google.com/other/%2e%2e/books?id=a',
        'https://books.google.com/books?id=a&id=b',
        'ISBN: https://books.google.com/books?id=a',
        'https://books%2Egoogle.com/books?id=a',
        '[[https://books%2Egoogle.com/books?id=a|Test]]',
        '[[//books%2egoogle.com/books?id=a|Test]]',
        '[[%62ooks.google.com/books?id=a|Test]]',
        '[Test](https://www%2Egoogleapis.com/books/v1/volumes/a)',
        '[[https://books%2Egoogleapis.com/books/v1/volumes/a|Test]]',
        '[[https://www.googleapis.com/other/../books/v1/volumes/a|Test]]',
    ])('does not send malformed input to either catalogue: %s',async raw=>{
        const {modal,search,configured,open,catalogue,library}=books();
        const rows=modal.getSuggestions(raw);
        expect(rows).toEqual([{kind:'status',text:'Invalid Google Books volume link.'}]);
        await vi.advanceTimersByTimeAsync(400);
        modal.selectSuggestion(rows[0],new KeyboardEvent('keydown',{key:'Enter'}));modal.onChooseSuggestion(rows[0]);
        expect(configured).not.toHaveBeenCalled();expect(search).not.toHaveBeenCalled();expect(open).not.toHaveBeenCalled();
        expect(catalogue).not.toHaveBeenCalled();expect(library).not.toHaveBeenCalled();
    });

    it('resolves an exact scalar remote volume without searching by title',async()=>{
        vi.useFakeTimers();
        const {app}=createMockApp(), library=vi.fn(), catalogue=vi.fn(), search=vi.fn(), open=vi.fn(), volume=vi.fn(async (id:string)=>edition(id,'First'));
        const modal=new PlaylistAddPicker(app,[],'book',{googleBooks:{search,volume,configured:async()=>true},openLibrary:{search:open}} as never,'List',library,catalogue);
        modal.getSuggestions('https://books.google.com/books?id=a');await vi.advanceTimersByTimeAsync(260);
        const row=modal.getSuggestions('https://books.google.com/books?id=a').find(r=>r.kind==='catalogue')!;
        modal.onChooseSuggestion(row);
        expect(catalogue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({source:'googlebooks',id:'a'}));
        expect(volume).toHaveBeenCalledExactlyOnceWith('a');expect(search).not.toHaveBeenCalled();expect(open).not.toHaveBeenCalled();
    });

    it.each([
        {'Google Books ID':'a','Google Books URL':'[Fixture](https://books.google.com/books?id=a)'},
        {'Google Books ID':'a','Open Library Key':'/books/OL2M'},
    ])('does not attach the wrong existing note for a malformed or retired claim: %j',async fm=>{
        vi.useFakeTimers();
        const {app}=createMockApp(), local=new TFile('Library/Books/Fixture.md'), library=vi.fn(), catalogue=vi.fn(), open=vi.fn();
        const search=vi.fn(async()=>[edition('a','First')]), volume=vi.fn(), ids=bookProviderIdentities(fm);
        const modal=new PlaylistAddPicker(app,[local] as never,'book',{googleBooks:{search,volume,configured:async()=>true},openLibrary:{search:open}} as never,'List',library,catalogue,
            undefined,{ids:new Set(ids),bookFiles:ids.map(id=>[id,local]) as never,bookFrontmatter:new Map([[local,fm]]) as never,active:()=>true});
        const pinned=modal.getSuggestions('https://books.google.com/books?id=a');
        expect(pinned).toEqual([{kind:'status',text:'Conflicting book identities in Library.'}]);
        await vi.advanceTimersByTimeAsync(260);modal.onChooseSuggestion(pinned[0]);expect(volume).not.toHaveBeenCalled();
        // Stale local suggestions from an earlier unfiltered query are not valid for this pin.
        const stale: PlaylistAddItem={kind:'library',file:local as never};
        modal.selectSuggestion(stale,new KeyboardEvent('keydown',{key:'Enter'}));modal.onChooseSuggestion(stale);
        modal.getSuggestions('other query');await vi.advanceTimersByTimeAsync(260);
        const row=modal.getSuggestions('other query').find(r=>r.kind==='catalogue')!;
        expect(row).toMatchObject({existing:'Conflicting identity'});
        modal.selectSuggestion(row,new KeyboardEvent('keydown',{key:'Enter'}));modal.onChooseSuggestion(row);
        expect(library).not.toHaveBeenCalled();expect(catalogue).not.toHaveBeenCalled();expect(open).not.toHaveBeenCalled();
    });

    it('refuses a forged Google edition on the same displayed row',async()=>{
        const {modal,catalogue}=books(); modal.getSuggestions('fixture'); await vi.advanceTimersByTimeAsync(260);
        const row=modal.getSuggestions('fixture').find(r=>r.kind==='catalogue')!;
        if(row.kind!=='catalogue')throw Error('missing row');
        row.pick.id='other'; row.pick.reviewedGoogle!.googleBooksId='other';
        modal.selectSuggestion(row,new KeyboardEvent('keydown',{key:'Enter'})); modal.onChooseSuggestion(row);
        expect(catalogue).not.toHaveBeenCalled();
    });
    it('keeps conflicting rows inspectable in original order and rejects both native selection callbacks',async()=>{
        const {app,search,configured,open,library,catalogue}=books(),local=new TFile('Custom/B.md');
        const ids = new Map([['isbn:9780140328721',local],['google:third',local]]);
        const modal=new PlaylistAddPicker(app,[],'book',{googleBooks:{search,configured},openLibrary:{search:open}} as never,'List',library,catalogue,undefined,{ids:new Set(ids.keys()),bookFiles:ids as never,active:()=>true});
        modal.getSuggestions('fixture'); await vi.advanceTimersByTimeAsync(260);
        const rows=modal.getSuggestions('fixture').filter(r=>r.kind==='catalogue');
        expect(rows.map(r=>r.pick.id)).toEqual(['a','b']);
        for (const row of rows) {
            const el=document.body.createDiv(); modal.renderSuggestion(row,el);
            expect(el.getAttribute('aria-disabled')).toBe('true'); expect(el.querySelector('a')).not.toBeNull();
            modal.selectSuggestion(row,new KeyboardEvent('keydown',{key:'Enter'})); modal.onChooseSuggestion(row);
        }
        expect(catalogue).not.toHaveBeenCalled(); expect(library).not.toHaveBeenCalled();
    });
    it('does not call Open Library for successful empty Google results until a deliberate current manual selection',async()=>{
        const {modal,search,open}=books();search.mockResolvedValue([]);
        modal.getSuggestions('fiction');await vi.advanceTimersByTimeAsync(260);
        const old=modal.getSuggestions('fiction').find(r=>r.kind==='status' && r.searchOpen)!;
        modal.getSuggestions('other');await vi.advanceTimersByTimeAsync(260);modal.onChooseSuggestion(old);expect(open).not.toHaveBeenCalled();
        const manual=modal.getSuggestions('other').find(r=>r.kind==='status' && r.searchOpen)!;
        modal.selectSuggestion(manual,new KeyboardEvent('keydown',{key:'Enter'})); await vi.advanceTimersByTimeAsync(0);
        expect(open).toHaveBeenCalledExactlyOnceWith('other',{limit:10});
    });
    it.each(['ancestor','modal','detached','closed'])('blocks post-key-check fallback on %s and never dispatches a stale selection',async mode=>{
        const {modal,configured,open,catalogue}=books();
        let resume!: (next:boolean)=>void;
        configured.mockImplementationOnce(()=>new Promise(resolve=>{resume=resolve;}));
        const parent=document.body.createDiv();parent.append(modal.modalEl);
        modal.getSuggestions('fixture'); await vi.advanceTimersByTimeAsync(260);
        if(mode==='ancestor')parent.setAttribute('inert','');
        if(mode==='modal')modal.modalEl.hidden=true;
        if(mode==='detached')modal.modalEl.remove();
        if(mode==='closed')modal.close();
        resume(false);await vi.advanceTimersByTimeAsync(1);
        expect(open).not.toHaveBeenCalled();expect(catalogue).not.toHaveBeenCalled();
        if(mode==='ancestor') {parent.removeAttribute('inert');modal.getSuggestions('fixture');await vi.advanceTimersByTimeAsync(260);
            expect(modal.getSuggestions('fixture').filter(row=>row.kind==='catalogue')).toHaveLength(2);}
    });
});
