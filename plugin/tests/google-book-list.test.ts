import {describe, expect, it, vi} from 'vitest';
import {ListProviders} from '../src/list-add-providers';
import {lookupBookCatalogues, reviewCatalogueBook, type BookLookupInfo} from '../src/list-add-books';
import {candidateLibrary, listLines, parseBulkLines, resolveList} from '../src/list-add';
import {parseMediaLink} from '../src/media-lens-schemas';
import {ProviderError, type Providers, type GoogleVolume, type GoogleVolumeInfo} from '../src/providers';
import type {MediaRow} from '../src/lens-index';
import {bookSheetVisible, paintGoogleSource} from '../src/google-list-display';
import {installObsidianDom} from './obsidian-mock';
installObsidianDom();

const isbn10 = {type: 'ISBN_10' as const, identifier: '0140328726'};
const isbn13 = {type: 'ISBN_13' as const, identifier: '9780140328721'};
const volume = (id = 'volA', facts: Partial<GoogleVolumeInfo> = {}): GoogleVolume => ({
    source: 'googleBooks', id, sourceUrl: 'https://books.google.com/books?id=' + id,
    volumeInfo: {title: 'Test title', authors: ['Fixture author'], publishedDate: '2001-02', publisher: 'Fixture', pageCount: 12,
        description: 'Provider display only', imageLinks: {thumbnail: 'https://books.google.com/books/content?id=' + id},
        industryIdentifiers: [isbn10, isbn13], ...facts},
});
function fixture() {
    const google = {configured: vi.fn(async () => true), search: vi.fn(async (_q: string) => [volume()]), volume: vi.fn(async (id: string) => volume(id))};
    const open = {search: vi.fn(async () => ({docs: [{key: '/works/OL1W', title: 'Open title'}]})), document: vi.fn(), isbn: vi.fn()};
    const p = {googleBooks: google, openLibrary: open} as unknown as Providers;
    return {p, g: google, ol: open};
}
const query = (str: string) => parseBulkLines(str)[0];

describe('Google Books list discovery and scoped review', () => {
    it('preserves ranked records, canonical source, reviewed facts and no provider cover or description at creation', async () => {
        const {p, g, ol} = fixture();
        g.search.mockResolvedValueOnce([volume('b', {title: 'Other'}), volume()]);
        const api = new ListProviders(p, 'book'), choices = await api.lookup(query('Test title'));
        expect(choices.map(x => [x.id, x.rank, x.bookKind])).toEqual([['b', 1, 'Google edition'], ['volA', 2, 'Google edition']]);
        const request = await api.details(choices[1], 'Index', '2001-01-01');
        expect(g.volume).toHaveBeenCalledExactlyOnceWith('volA');
        expect(request.metadata).toMatchObject({id: 'volA', googleBooksId: 'volA', url: volume().sourceUrl, isbn10: isbn10.identifier, isbn13: isbn13.identifier, published: '2001-02', firstPublished: false});
        for (const key of ['description', 'cover', 'openLibrary', 'reviewedGoogle']) expect(request.metadata).not.toHaveProperty(key);
        expect(ol.search).not.toHaveBeenCalled();
    });
    it.each([
        [[isbn10], [isbn10, isbn13]], [[isbn13], [isbn10, isbn13]], [[isbn10, isbn13], [isbn13]], [[isbn13], [isbn10]], [[], [isbn13]],
    ])('rejects every late change in exact reviewed ISBN fields', async (before, after) => {
        const {p, g} = fixture(), api = new ListProviders(p, 'book');
        g.search.mockResolvedValueOnce([volume('volA', {industryIdentifiers: before})]);
        g.volume.mockResolvedValueOnce(volume('volA', {industryIdentifiers: after}));
        const [row] = await api.lookup(query('Test title'));
        await expect(api.details(row, 'Index', '2001-01-01')).rejects.toThrow(/changed/);
    });
    it.each([{title: 'Another'}, {authors: []}, {publisher: 'Changed'}, {publishedDate: '2001'}, {pageCount: 45}])('rejects drift in remaining reviewed facts %j', async facts => {
        const {p,g} = fixture();
        const [seed] = await lookupBookCatalogues(p, 'title', null);
        g.volume.mockResolvedValueOnce(volume('volA', facts));
        await expect(reviewCatalogueBook(p, seed)).rejects.toThrow(/changed/);
    });
    it('never substitutes a title or another provider for a pinned Google ID or an Open Library edition', async () => {
        const {p,g,ol} = fixture(); g.volume.mockResolvedValueOnce(volume('different'));
        await expect(lookupBookCatalogues(p, '', parseMediaLink(volume().sourceUrl))).rejects.toThrow(/identity/);
        expect(g.search).not.toHaveBeenCalled(); expect(ol.search).not.toHaveBeenCalled();
        ol.document.mockResolvedValueOnce({key: '/books/OL1M', title: 'Local', authors: []});
        await lookupBookCatalogues(p, '', parseMediaLink('https://openlibrary.org/books/OL1M'));
        expect(ol.document).toHaveBeenCalledWith('/books/OL1M'); expect(g.volume).toHaveBeenCalledTimes(1);
    });
    it('only accepts checksum-confirmed matches for ISBN, does not accept a mismatched Google volume', async () => {
        const {p,g,ol} = fixture();
        g.search.mockResolvedValueOnce([volume('a',{industryIdentifiers: []}),volume('b',{industryIdentifiers:[isbn10]})]);
        expect((await lookupBookCatalogues(p,'',parseMediaLink(isbn13.identifier))).map(x=>x.id)).toEqual(['b']);
        expect(g.search).toHaveBeenCalledWith('isbn:' + isbn13.identifier, {limit:10}); expect(ol.isbn).not.toHaveBeenCalled();
    });
    it('uses OL if no key, never resolves a Google pin there', async () => {
        const {p,g,ol}=fixture(); g.configured.mockResolvedValue(false);
        await lookupBookCatalogues(p,'title',null);
        expect(ol.search).toHaveBeenCalledTimes(1); expect(g.search).not.toHaveBeenCalled();
        const info:BookLookupInfo={}; expect(await lookupBookCatalogues(p,'',parseMediaLink(volume().sourceUrl),undefined,false,info)).toEqual([]);
        expect(info.note).toMatch(/Configure Google/); expect(ol.search).toHaveBeenCalledTimes(1);
    });
    it.each([new ProviderError('googleBooks','rate-limit',429),new ProviderError('googleBooks','http',503)])('falls back once only on transient Google outages', async err => {
        const {p,g,ol}=fixture(); g.search.mockRejectedValueOnce(err); const info:BookLookupInfo={};
        const [row]=await lookupBookCatalogues(p,'title',null,undefined,false,info);
        expect(row.id).toBe('/works/OL1W'); expect(ol.search).toHaveBeenCalledTimes(1);expect(info.note).toMatch(/Using Open Library/);
    });
    it('retains typed fallback errors rather than wrapping them', async () => {
        const {p,g,ol}=fixture(), busy=new ProviderError('openLibrary','rate-limit',429,1200);
        g.search.mockRejectedValueOnce(new ProviderError('googleBooks','network')); ol.search.mockRejectedValueOnce(busy);
        await expect(lookupBookCatalogues(p,'title',null)).rejects.toBe(busy);
    });
    it.each(['empty','invalid'])('only offers manual OL for %s', async mode => {
        const {p,g,ol}=fixture(); const info:BookLookupInfo={};
        if (mode==='empty') {g.search.mockResolvedValueOnce([]); expect(await lookupBookCatalogues(p,'title',null,undefined,false,info)).toEqual([]);}
        else {g.search.mockRejectedValueOnce(new ProviderError('googleBooks','credentials')); await expect(lookupBookCatalogues(p,'title',null,undefined,false,info)).rejects.toThrow();}
        expect(info.allowOpenLibrary).toBe(true); expect(ol.search).not.toHaveBeenCalled();
        await lookupBookCatalogues(p,'title',null,undefined,false,{},true); expect(ol.search).toHaveBeenCalledOnce();
    });
    it.each(['configured','failure'])('does not start fallback after a hidden/closed %s await', async at => {
        const {p,g,ol}=fixture(); let active=true;
        if (at==='configured') g.configured.mockImplementationOnce(async()=>{active=false; return false;});
        else g.search.mockImplementationOnce(async()=>{active=false; throw new ProviderError('googleBooks','network');});
        await expect(lookupBookCatalogues(p,'title',null,()=>active)).rejects.toThrow(/no longer active/);
        expect(ol.search).not.toHaveBeenCalled();
    });
    it('keeps every conflicting result inspectable, unticked and in provider order', async () => {
        const {p,g}=fixture(); g.search.mockResolvedValueOnce([volume('a'),volume('b')]);
        const api=new ListProviders(p,'book'), lines=listLines([query('test title')]);
        const saved={file:{path:'Library/Books/Existing.md'},frontmatter:{'Google Books ID':'other','ISBN 10':isbn10.identifier},title:'Different local title',year:''} as unknown as MediaRow;
        await resolveList(lines,[saved],e=>api.lookup(e),undefined,undefined,true);
        expect(lines[0]).toMatchObject({state:'conflict',ticked:false,chooseAgain:true});
        expect(lines[0].candidates.map(x=>[x.id,x.rank,x.conflict])).toEqual([['a',1,true],['b',2,true]]);
    });

    it.each([
        'books.google.com/books?id=volA',
        '//books.google.com/books?id=volA',
        '[Test title](https://books.google.com/books?id=volA)',
        '[[https://books.google.com/books?id=volA|Test title]]',
        '<https://books.google.com/books?id=volA>',
        'https://www.googleapis.com/books/v1/volumes/volA',
        'books.googleapis.com/books/v1/volumes/volA',
        'https://books.google.com/other/../books?id=volA',
        'https://books.google.com/other/%2e%2e/books?id=volA',
        'https://books.google.com/books?id=volA&id=volB',
        'ISBN: https://books.google.com/books?id=volA',
        'https://books%2Egoogle.com/books?id=volA',
        '[[https://books%2Egoogle.com/books?id=volA|Test title]]',
        '[[//books%2egoogle.com/books?id=volA|Test title]]',
        '[[%62ooks.google.com/books?id=volA|Test title]]',
        '[Test title](https://www%2Egoogleapis.com/books/v1/volumes/volA)',
        '[[https://books%2Egoogleapis.com/books/v1/volumes/volA|Test title]]',
        '[[https://www.googleapis.com/other/../books/v1/volumes/volA|Test title]]',
    ])('rejects malformed Google input before local-title substitution or any catalogue lookup: %s', async raw => {
        const {p,g,ol}=fixture(), input=query(raw), api=new ListProviders(p,'book');
        const local={file:{path:'Library/Books/Test title.md'},frontmatter:{'Google Books ID':'volA'},title:'Test title',year:''} as unknown as MediaRow;
        expect(input.link).toBeNull();
        const lookup=vi.fn(e=>api.lookup(e)), lines=listLines([input]);
        await resolveList(lines,[local],lookup,undefined,undefined,true);
        expect(lines[0]).toMatchObject({state:'none',ticked:false,sourceNote:'Invalid Google Books volume link.'});
        expect(lines[0].library).toBeUndefined(); expect(lookup).not.toHaveBeenCalled();
        expect(await api.lookup(input)).toEqual([]); // facade also rejects direct callers
        expect(g.configured).not.toHaveBeenCalled(); expect(g.search).not.toHaveBeenCalled(); expect(g.volume).not.toHaveBeenCalled();
        expect(ol.search).not.toHaveBeenCalled(); expect(ol.document).not.toHaveBeenCalled(); expect(ol.isbn).not.toHaveBeenCalled();
    });

    it('does not suppress ordinary non-Google wiki alias title lookup', async () => {
        const {p,g}=fixture(), api=new ListProviders(p,'book');
        const input=query('[[https://example.com/notes/1|Test title]]');
        expect(input.link).toBeNull(); expect(input.title).toBe('Test title');
        expect(await api.lookup(input)).toHaveLength(1);
        expect(g.search).toHaveBeenCalledExactlyOnceWith('Test title',{limit:10});
    });

    it.each(['', '- ', '2. ', '- [x] '])('preserves exact scalar Google URL after list decoration %s', async decoration => {
        const {p,g,ol}=fixture(), api=new ListProviders(p,'book'), input=query(decoration+volume().sourceUrl);
        expect(input.link).toEqual({source:'googlebooks',medium:'book',id:'volA'});
        const lines=listLines([input]);
        await resolveList(lines,[],e=>api.lookup(e),undefined,undefined,true);
        expect(lines[0]).toMatchObject({state:'match',ticked:true,candidate:{id:'volA'}});
        expect(g.volume).toHaveBeenCalledExactlyOnceWith('volA');
        expect(g.search).not.toHaveBeenCalled(); expect(ol.search).not.toHaveBeenCalled();
    });

    it.each([
        {'Google Books ID':'volA','Google Books URL':'[Fixture](https://books.google.com/books?id=volA)'},
        {'Google Books ID':'volA','Open Library Key':'/books/OL2M'},
        {'ISBN 13':isbn13.identifier,'Open Library Key':'/books/OL2M'},
    ])('raw claims block duplicates but never authorize a Google association: %j', async frontmatter => {
        const {p,g,ol}=fixture(), api=new ListProviders(p,'book');
        const existing={file:{path:'Library/Books/Existing.md'},frontmatter,title:'Different local title',year:''} as unknown as MediaRow;
        const lines=listLines([query(volume().sourceUrl)]);
        await resolveList(lines,[existing],e=>api.lookup(e),undefined,undefined,true);
        expect(lines[0]).toMatchObject({state:'conflict',ticked:false});
        expect(lines[0].library).toBeUndefined(); expect(lines[0].candidate).toBeUndefined();
        expect(lines[0].candidates[0].conflict).toBe(true);
        expect(candidateLibrary(lines[0].candidates[0],[existing],true)).toBeNull();
        expect(g.search).not.toHaveBeenCalled(); expect(ol.search).not.toHaveBeenCalled();
    });

    it('uses an exact positive Google pin and leaves explicit Open Library ownership functional', async () => {
        const {p,g,ol}=fixture(), api=new ListProviders(p,'book');
        const pinned={file:{path:'Library/Books/Google.md'},frontmatter:{URL:volume().sourceUrl},title:'Google',year:''} as unknown as MediaRow;
        const retired={file:{path:'Library/Books/OL.md'},frontmatter:{'Google Books ID':'old','Open Library Key':'/books/OL2M'},title:'Old',year:''} as unknown as MediaRow;
        const lines=listLines([query(volume().sourceUrl),query('https://openlibrary.org/books/OL2M')]);
        await resolveList(lines,[pinned,retired],e=>api.lookup(e),undefined,undefined,true);
        expect(lines.map(l=>l.library)).toEqual([pinned,retired]); expect(g.volume).not.toHaveBeenCalled(); expect(ol.document).not.toHaveBeenCalled();
    });

    it('renders a canonical, independent Google source link and rejects hidden/inert ancestors', () => {
        const ancestor=document.body.createDiv(), modal=ancestor.createDiv();
        paintGoogleSource(modal,'volA',2);
        expect(modal.querySelector<HTMLImageElement>('img[alt="Powered by Google"]')?.src).toMatch(/^data:image\/png/); expect(modal.querySelector('a')?.href).toBe(volume().sourceUrl);
        const click=vi.fn(); modal.addEventListener('click',click); modal.querySelector('a')?.dispatchEvent(new Event('click',{bubbles:true})); expect(click).not.toHaveBeenCalled();
        expect(bookSheetVisible(modal)).toBe(true);
        ancestor.hidden=true; expect(bookSheetVisible(modal)).toBe(false); ancestor.hidden=false;
        ancestor.setAttribute('inert',''); expect(bookSheetVisible(modal)).toBe(false); ancestor.remove();
        expect(bookSheetVisible(modal)).toBe(false);
    });
});
