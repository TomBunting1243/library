import {createRequire} from 'node:module';
import {describe, it, expect, vi} from 'vitest';

const books = createRequire(import.meta.url)('../vendor/add-media/bookSearchProvider.js');

describe('book provider bridge', () => {
    it('projects a single work without borrowing edition metadata', async () => {
        const requestUrl = vi.fn();
        const search = vi.fn(async () => ({docs: [{
            key: '/works/OL1W', title: 'Book', author_name: ['Author'], subject: ['History'],
            isbn: ['9780140328721'], publisher: ['Publisher'], number_of_pages_median: 400,
        }]}));
        const provider = books({}, {user: {}, obsidian: {requestUrl}}, {providers: {openLibrary: {search}}});
        const response = await provider.search('Book', {limit: 60});
        expect(response.items).toHaveLength(1);
        expect(response.warnings).toEqual([]);
        expect(search).toHaveBeenCalledExactlyOnceWith('Book', {limit: 60});
        expect(requestUrl).not.toHaveBeenCalled();
        expect(response.items[0].providerIds).toEqual({openLibrary: '/works/OL1W'});
        expect(provider.toPlaylistItem(response.items[0])).toMatchObject({
            source: 'openLibrary', key: '/works/OL1W', title: 'Book', author: 'Author',
            categories: ['History'], pages: 0, publisher: '', isbn: '',
        });
    });

    it('refuses a missing client without a direct request', async () => {
        const requestUrl = vi.fn();
        const provider = books({}, {user: {}, obsidian: {requestUrl}});
        await expect(provider.search('Book')).rejects.toThrow('OpenLibrary search failed');
        expect(requestUrl).not.toHaveBeenCalled();
    });
});
