import {describe, expect, it} from 'vitest';
import {parse} from 'yaml';
import {renderTvSeason, renderTvShow, type TvRenderMeta, type TvRenderShow} from '../src/tv-render';

const show: TvRenderShow = {id: 42, name: 'A Show (2026)', poster: 'https://image.tmdb.org/t/p/w342/poster.jpg', backdrop: '', overview: 'A story.', collectionLinks: ['[[Collection]]']};
const meta: TvRenderMeta = {firstAired: '2026-01-01', lastAired: '', network: 'Network', creators: ['Creator'], genres: ['Comedy'], totalSeasons: 2, totalEpisodes: 3, airingStatus: 'Returning Series'};
const frontmatter = (text: string): Record<string, unknown> => parse(text.match(/^---\n([\s\S]*?)\n---/u)![1]) as Record<string, unknown>;

describe('typed TV renderer: legacy properties, row 109 body', () => {
    it('keeps show spellings, YAML types, completion facts and body sections', () => {
        const text = renderTvShow({show, meta, status: 'Completed', today: '2026-10-15', completed: {date: '2026-10-14', rating: 'A-'}, seasonSummaries: [], remoteStatus: '## Remote Status\nREMOTE'});
        expect(frontmatter(text)).toMatchObject({Title: 'A Show', Type: 'tv', Series: true, 'TV Schema Version': 1, Status: 'Completed', Progress: 100, Rating: 'A-', 'Date Completed': '2026-10-14', 'Last Aired': null, Network: 'Network', 'Created By': 'Creator', Genres: ['Comedy'], Collections: ['[[Collection]]'], tmdb_id: 42});
        expect(text).not.toMatch(/INPUT\[|note-toolbar|meta-bind|\$=|\*\*Overall Rating\*\*|\*\*\*Notes\*\*\*/u);
        expect(text.slice(text.indexOf('---\n', 4) + 4)).toMatch(/^\n> \[!quick-note\] Quick note\n\n> \[!summary\]\n> A story\.\n\n## Remote Status\nREMOTE\n## Seasons\n/u);
        expect(text).not.toMatch(/^## (?:Series Review|Review|Notes)$/mu);
        for (const heading of ['## Seasons', '## Credits', '### Cast', '### Production', '## Supporting Material']) expect(text).toContain(heading);
        expect(text).toContain('## Remote Status\nREMOTE');
    });
    it('preserves Queue Position as number only when passed, with empty rating/date elsewhere', () => {
        const queued = renderTvShow({show, meta, status: 'Queue', today: '2026-10-15', queuePosition: 8, seasonSummaries: [], releasePhase: 'Released'});
        expect(frontmatter(queued)).toMatchObject({'Queue Position': 8, Rating: '', 'Date Completed': null, 'Release Phase': 'Released', Favorite: false});
        expect(queued).not.toMatch(/^(?:tags|download_status|plex_\w+|arr_\w+|sonarr_id):/mu);
        expect(frontmatter(renderTvShow({show, meta, status: 'Index', today: '2026-10-15', seasonSummaries: []}))).not.toHaveProperty('Queue Position');
    });
    it('renders specials ratio, legacy completion status and bounded provider images', () => {
        const text = renderTvSeason({show, showNoteLinkPath: 'Library/TV/A Show/A Show', season: {season_number: 0, poster_path: '/season.jpg', air_date: '2026-01-01'}, seasonDetails: {season_number: 0, episodes: [{episode_number: 1, name: 'Special', air_date: '2026-01-01', runtime: 25, still_path: '/still.jpg', overview: 'Summary.'}]}, totalSeasons: 2, meta, targetStatus: 'Completed'});
        expect(frontmatter(text)).toMatchObject({Type: 'tv-season', Season: '0/2', Episodes: 1, Status: 'Finished', Show: '[[Library/TV/A Show/A Show|A Show (2026)]]', Cover: 'https://image.tmdb.org/t/p/w342/season.jpg'});
        expect(text).toContain('https://image.tmdb.org/t/p/w780/still.jpg');
        expect(text).not.toContain('/t/p/original/');
        expect(text).toContain('### Episode 1: Special');
        expect(text).not.toMatch(/INPUT\[|note-toolbar|meta-bind|^\| !\[\]/mu);
        expect(text).toMatch(/---\n\n> \[!quick-note\] Quick note\n\n## Episodes\n/u);
        expect(text).not.toMatch(/^## (?:Season Review|Review|Notes)$/mu);
        expect(text.endsWith('\n## Supporting Material\n')).toBe(true);
    });
    it('keeps absent-data fallbacks without adding a Plex fence', () => {
        const text = renderTvSeason({show, showNoteLinkPath: 'Show', season: {season_number: 1}, totalSeasons: 2, meta, targetStatus: 'Abandoned'});
        expect(frontmatter(text).Status).toBe('Dropped');
        expect(text).not.toContain('view media-plex');
        expect(text).toContain('## Episodes\n_No episode data available yet._\n\n## Supporting Material');
    });
    it('only links valid provider person IDs', () => {
        const details = {credits: {cast: [{name: 'Cast member'}, {id: 7, name: 'Actor'}],
            crew: [{name: 'Editor', id: 0}, {name: 'Producer', id: 1.5}]}};
        const text = renderTvShow({show, meta, details, status: 'Index', today: '2026-10-15', seasonSummaries: []});
        expect(text).toContain('**Cast**: Cast member');
        expect(text).toContain('[Actor](https://www.themoviedb.org/person/7)');
        expect(text).toContain('**Crew:** Editor');
        expect(text).toContain('**Crew:** Producer');
        expect(text.match(/themoviedb\.org\/person\//gu)).toHaveLength(1);
    });
    it('links each season from the show, with no toolbar', () => {
        const text = renderTvShow({show, meta, status: 'Index', today: '2026-10-15', seasonSummaries: [{number: 1, linkPath: 'Library/TV/A Show/A Show (Season 1)/A Show (Season 1)', poster: '', year: '2026', episodes: 3, overview: 'First.'}]});
        expect(text).toContain('### Season 1\n\n> [!todo]- **[[Library/TV/A Show/A Show (Season 1)/A Show (Season 1)|Season 1]]**\n');
        expect(text.endsWith('\n## Supporting Material\n')).toBe(true);
        expect(text).not.toContain('Library/Articles');
    });
});
