import {describe, expect, it} from 'vitest';
import {normalizeTvLink, tvEpisodeCode, tvIdentity, tvNoteKind} from '../src/tv-schema';

describe('legacy TV schema and identity', () => {
    it('distinguishes season and episode before broad TV show markers', () => {
        expect(tvNoteKind({Type: 'tv', Series: true, Code: 'S00E01'})).toBe('tv-episode');
        expect(tvNoteKind({Type: 'tv', Show: ['[[Show]]'], Season: '0/2'})).toBe('tv-season');
        expect(tvNoteKind({Series: 'true'})).toBe('tv-show');
        expect(tvNoteKind({tags: 'Subject/TV Show'})).toBeNull();
    });
    it('reads preview filenames and keeps specials zero', () => {
        expect(tvIdentity({Show: ['[[Library/TV/Show/Show.md|Show]]'], Season: '0/2'}, 'Show (Season 0) (Folio).md')).toMatchObject({kind: 'tv-season', seasonNumber: 0, showLink: 'Library/TV/Show/Show', episodeNumber: null});
        expect(tvIdentity({}, 'Show - S00E101 - Title (Folio).md')).toMatchObject({kind: 'tv-episode', seasonNumber: 0, episodeNumber: 101, code: 'S00E101'});
    });
    it('prefers explicit fields while preserving source objects and original types', () => {
        const fm = {Code: 'S02E03', Season: 0, 'Episode Number': 8, tmdb_id: '00123', Status: 'Completed'};
        const before = structuredClone(fm);
        expect(tvIdentity(fm)).toMatchObject({seasonNumber: 0, episodeNumber: 8, tmdbId: '123', code: 'S00E08'});
        expect(fm).toEqual(before);
    });
    it('rejects malformed identity numbers instead of coercing booleans or nulls', () => {
        expect(tvIdentity({Series: true, tmdb_id: true, TMDBId: null}).tmdbId).toBeNull();
        expect(tvIdentity({'Episode Number': -1, Season: 'not a season'})).toMatchObject({seasonNumber: null, episodeNumber: null, code: null});
        for (const n of [-1, NaN, Infinity, 1.5]) expect(() => tvEpisodeCode(n, 1)).toThrow();
    });
    it('normalizes link wrappers only for read identity', () => {
        expect(normalizeTvLink(['![[Folder/Show.md#Review|Alias]]'])).toBe('Folder/Show');
        expect(normalizeTvLink({})).toBe('');
        expect(tvEpisodeCode(2, 3)).toBe('S02E03');
    });
});
