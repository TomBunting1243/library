import {describe, expect, it, vi} from 'vitest';
import {currentPosterUrl, downloadCurrentPoster} from '../src/current-poster';

const movie = 'https://image.tmdb.org/t/p/w342/sample.jpg', game = 'https://images.igdb.com/igdb/image/upload/t_cover_big/co123.jpg';
const book = 'https://covers.openlibrary.org/b/id/123-M.jpg';
describe('current poster admission', () => {
    it.each([['movie', movie], ['tv-show', movie], ['book', book], ['game', game]])('accepts its own provider for %s', (kind, url) => {
        expect(currentPosterUrl(kind, {Cover: url})).toBe(url);
    });
    it.each([['movie', {display_cover: 'Artwork/custom.jpg', Cover: movie}], ['movie', {Cover: [movie]}],
        ['movie', {Cover: movie, poster_url: game}], ['movie', {Cover: game}], ['tv-season', {Cover: movie}],
        ['movie', {Cover: movie.replace('https:', 'http:')}], ['movie', {Cover: movie + '?token=abc'}],
        ['book', {Cover: book.replace('/b/', '/a/')}], ['movie', {Cover: movie.replace('.jpg', '.svg')}],
        ['movie', {Cover: movie.replace('image.tmdb.org', 'image.tmdb.org:8443')}], ['movie', {Image: movie}],
    ] as const)('refuses ambiguous, local, inherited or unsupported fields: %s %o', (kind, fm) => {
        expect(currentPosterUrl(kind, fm)).toBeNull();
    });
});
const getter = (response: Response) => vi.fn<typeof fetch>(async () => response);
it('rejects unapproved destinations before issuing a request', async () => {
    const get = vi.fn<typeof fetch>();
    await expect(downloadCurrentPoster('book', movie, get)).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
});
it('enforces response status, redirect, length and JPEG bytes without a vault', async () => {
    const body = Uint8Array.of(255,216,255,192,0,8,8,255,255,255,255,1,255,217);
    const redirected = new Response(body); Object.defineProperty(redirected, 'redirected', {value: true});
    for (const response of [new Response(body, {status: 404}), new Response(body, {headers: {'content-length': '8388609'}}),
        new Response(new Uint8Array(8388609)), new Response('<html>'), new Response(body), new Response(null),
        redirected]) {
        const get = getter(response);
        await expect(downloadCurrentPoster('movie', movie, get)).rejects.toThrow();
        expect(get.mock.calls[0][1]).toMatchObject({redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer'});
    }
});

const jpegFrame = Uint8Array.of(255,216,255,192,0,8,8,0,1,0,1,1,255,217);
const coverId = 'https://covers.openlibrary.org/b/id/10226290-L.jpg';
const archiveFile = 'https://archive.org/download/l_covers_0010/l_covers_0010_22.zip/0010226290-L.jpg';
const archiveView = 'https://ia800404.us.archive.org/view_archive.php?archive=/33/items/l_covers_0010/l_covers_0010_22.zip&file=0010226290-L.jpg';
it.each([archiveFile, archiveView])('accepts only the exact Open Library Archive cover member: %s', async url => {
    const response = new Response(jpegFrame);
    Object.defineProperties(response, {url: {value:url}, redirected: {value:true}});
    const get = getter(response);
    expect(new Uint8Array(await downloadCurrentPoster('book',coverId,get))).toEqual(jpegFrame);
    expect(get.mock.calls[0][1]).toMatchObject({credentials:'omit',referrerPolicy:'no-referrer',redirect:'follow'});
});
it.each([
    archiveFile.replace('l_covers_0010_22.zip','l_covers_0010_23.zip'), archiveFile.replace('-L.jpg','-M.jpg'),
    archiveFile.replace('0010226290-L','0010226291-L'), archiveFile+'?other', archiveFile.replace('/download/','/details/'),
    archiveView.replace('ia800404.us.archive.org','ia800404.us.archive.org.example'), archiveView.replace('https','http'),
    archiveView.replace('/items/','/private/'), archiveView.replace('ia800404.us','example'), archiveView+'&file=other.jpg',
    archiveView.replace('https://','https://user@'), archiveView.replace('.org/', '.org:8080/'), archiveView+'#fragment',
    archiveView.replace('/l_covers_0010_22.zip','/other.zip'), archiveView.replace('0010226290-L','0010226291-L'),
])('rejects changed origins, cover IDs, bucket, parameters or size in final response: %s',async url=>{
    const response=new Response(jpegFrame);
    Object.defineProperties(response,{url:{value:url},redirected:{value:true}});
    await expect(downloadCurrentPoster('book',coverId,getter(response))).rejects.toThrow();
});
it.each([['book', 'https://covers.openlibrary.org/b/isbn/9781234567890-L.jpg'],['game',game],['movie',movie]])(
    'never follows an unprovable redirect for %s',async(kind,url)=>{
        const response=new Response(jpegFrame);Object.defineProperties(response,{url:{value:archiveView},redirected:{value:true}});
        const get=getter(response);await expect(downloadCurrentPoster(kind,url,get)).rejects.toThrow();
        expect(get.mock.calls[0][1]?.redirect).toBe('error');
    });
it.each([{'Google Books ID':'abc123'},{google_books_id:123},{'Google Books URL':'malformed'},{URL:'https://books.google.com/books?id=abc'},
    {book_source:'google-books'},{release_date_source:'Google Books'},{Source:{name:'unknown'}}, {Poster:'Local/Artwork/a.jpg'}])(
    'refuses local download when the Book or displayed image has conflicting provenance: %o', fm=>{
        expect(currentPosterUrl('book',{Cover:book,...fm})).toBeNull();
    });
