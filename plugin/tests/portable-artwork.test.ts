import {expect, it, vi} from 'vitest';
import {createImages} from '../src/images';
import {thumbSource} from '../src/thumbnails';
import {createMockApp} from './obsidian-mock';
import {createCovers, createCoverFiles} from '../src/dashboard-views';
import {lensWidgetCover} from '../src/dashboard-media';

it('never requests an unrecognized artwork origin, even as a thumbnail', () => {
 const images = createImages(createMockApp().app);
 for(const raw of ['https://example.com/photo.jpg','https://localhost/photo.jpg','http://192.168.0.1/photo.jpg','https://user@image.tmdb.org/t/p/w342/test.jpg','https://image.tmdb.org:8888/t/p/w342/movie.jpg','https://images.igdb.com.invalid/foo.jpg','https://image.tmdb.org/redirect']) {
  expect(images.display(raw)).toBe('');
  expect(thumbSource(null,raw,240)).toBeNull();
 }
});
it('uses only linked art on cards and retains the local asset for thumbnailing', () => {
 const f=createMockApp(), {app}=f, file=f.addFile('Catalog/A.md','') as never;
 const linked=f.addFile('Catalog/Photos/linked.jpg','');
 f.addFile('Archive/Movie Posters/A.jpg','');
 Object.assign(app.vault,{getResourcePath:vi.fn((asset:{path:string})=>'app://local/'+asset.path)});
 const fm={Cover:'[[Catalog/Photos/linked.jpg]]'};
 const api={pages:{sourceOf:()=>file,kindOf:()=>'movie'},props:{frontmatter:()=>fm},images:createImages(app)} as never;
 expect(createCovers(app,api)(file)).toBe('app://local/'+linked.path);
 expect(createCoverFiles(app,api)(file)).toBe(linked);
 expect(lensWidgetCover(app,{file,frontmatter:fm} as never,true)).toBe('app://local/'+linked.path);
 fm.Cover='https://localhost/private.png';
 expect(createCovers(app,api)(file)).toBe('');
 expect(createCoverFiles(app,api)(file)).toBeNull();
 expect(lensWidgetCover(app,{file,frontmatter:fm} as never,true)).toBe('');
});

it('does not load even an approved remote image for a tracking record', () => {
 const {app} = createMockApp(), images = createImages(app), url = 'https://image.tmdb.org/t/p/w342/a.jpg';
 Object.assign(app.metadataCache, {getCache: () => ({frontmatter: {type: 'article'}})});
 expect(images.display(url, 'card', 'Archive/Old.md')).toBe('');
 expect(images.display(url, 'card', 'Library/Articles/Old.md')).toBe('');
});
