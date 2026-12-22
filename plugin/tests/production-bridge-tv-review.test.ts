// DP6 §7: the review, picker and dates routes on real TV notes (sheets stubbed; their save callbacks driven directly).
import {describe, expect, it, vi, beforeEach} from 'vitest';
const sheets = vi.hoisted(() => ({review: [] as Array<{form: Record<string, unknown>; save: (v: Record<string, unknown>) => Promise<void>}>, dates: [] as Array<Record<string, unknown>>, picker: [] as Array<{items: unknown[]; choose: (e: unknown) => void}>}));
vi.mock('../src/tv-sheets', () => ({
    TvUpdateSheet: class {open() {}},
    TvReviewSheet: class {constructor(_app: unknown, form: Record<string, unknown>, save: (v: Record<string, unknown>) => Promise<void>) {sheets.review.push({form, save});} open() {}},
}));
vi.mock('../src/tv-season-sheets', () => ({
    TvDatesSheet: class {constructor(_app: unknown, options: Record<string, unknown>) {sheets.dates.push(options);} open() {} onClose() {}},
    EpisodePicker: class {constructor(_app: unknown, items: unknown[], _aired: unknown, choose: (e: unknown) => void) {sheets.picker.push({items, choose});} open() {}},
}));
import {TvProductionBridge, tvDateImage} from '../src/production-bridge-tv';

const file = (path: string) => ({path, basename: path.split('/').pop()!.replace(/\.md$/u, ''), extension: 'md'}) as never;
const SEASON = '---\nTitle: S (Season 2)\n---\n## Episodes\n### Episode 1: One\n> [!success] **One**\n> *2026-01-01 • 20m*\n> a\n\n### Episode 2: Two\n> [!success] **Two**\n> *2026-01-08 • 20m*\n> b\n\n#### Review\n- **Rating:** A\n- **Date Watched:** 2026-01-09\n\nOld words\n';
const EP = '---\nTitle: One\nStatus: Unwatched\n---\n## Notes\n';
const setup = (episodes: unknown[], fm: Record<string, unknown> = {}) => {
    const season = file('Library/TV/S/S (Season 2)/S (Season 2).md'), show = file('Library/TV/S/S.md');
    const texts = new Map<string, string>([[ (season as {path: string}).path, SEASON], ['Library/TV/S/S (Season 2)/S - S02E01 - One.md', EP]]);
    const replace = vi.fn(async () => async () => {}), edit = vi.fn(async () => async () => {});
    const app = {metadataCache: {getFileCache: () => ({frontmatter: fm})}, vault: {readBinary: async (f: {path: string}) => new TextEncoder().encode(texts.get(f.path) ?? '').buffer}, workspace: {getLeaf: () => ({openFile: async () => {}})}} as never;
    const bridge = new TvProductionBridge({app, edits: {edit, replace} as never, showProgress: async () => ({next: {n: 1, season}}), showOf: () => show, seasonOfEpisode: () => season, seasonsOf: () => [season], seasonNumber: () => 2,
        episodesOf: async () => episodes as never, guidePlan: async () => ({documents: [], changes: [], label: ''}), isAired: (e: {aired?: string}) => Boolean(e.aired && e.aired <= '2026-10-19'), kindOf: (f: {path: string}) => f.path.includes(' - S0') ? 'tv-episode' : f.path.includes('(Season') ? 'tv-season' : 'tv-show'});
    return {actions: bridge.actions({} as never), replace, edit, season, show, texts};
};
beforeEach(() => {sheets.review.length = 0; sheets.dates.length = 0; sheets.picker.length = 0;});

describe('TV reviews on real notes (DP6 §7)', () => {
    it('pins the original guide for the guarded replace when another editor changes a review', async () => {
        const s = setup([{n: 1, title: 'One', code: 'S02E01', aired: '2026-01-01', note: null}]);
        await s.actions.tv('review-next', s.season);
        s.texts.set((s.season as {path:string}).path, SEASON.replace('> a\n', '> a\n\n#### Review\nNew words from another pane.\n'));
        await sheets.review[0].save({grade: 'B+', date: '2026-10-19', review: 'Mine'});
        expect(s.replace).toHaveBeenCalledWith([expect.objectContaining({
            file:s.season, before:SEASON, expectedIdentity:{file:s.season,path:(s.season as {path:string}).path},
        })], 'S2 E1 reviewed', undefined, {exactText:true});
    });
    const ownPath = 'Library/TV/S/S (Season 2)/S - S02E01 - One.md';
    it('offers the current source with all authored blocks intact when the picker row is stale', async () => {
        const note = file(ownPath), s = setup([{n: 1, note, reviewText:'Shown earlier'}]);
        const words = 'Fresh words\n\n<!-- my annotation -->\n\n```md\n## Review\nSample\n```';
        const current = EP + '\n## Review\n' + words + '\n\n## To revisit\nMore\n';
        s.texts.set(ownPath, current);
        await s.actions.tv('review', note);
        expect(sheets.review[0].form.review).toBe(words);
        s.texts.set(ownPath, current.replace('Fresh', 'Later'));
        await sheets.review[0].save({...sheets.review[0].form, grade: 'A'});
        const [docs] = s.replace.mock.calls[0] as unknown as [Array<{file: unknown; before: string; after: string}>];
        expect(docs).toEqual([expect.objectContaining({
            before:current, expectedIdentity:{file:note, path:ownPath}, after:expect.stringContaining(words+'\n\n## To revisit\nMore\n')
        })]);
    });
    it('shows the personal Review property before moving it into the note body', async () => {
        const note = file(ownPath), s = setup([{n: 1, note, reviewText:''}]);
        s.texts.set(ownPath,EP.replace('Status:', 'Review: Keep my own words\nStatus:'));
        await s.actions.tv('review', note);
        expect(sheets.review[0].form.review).toBe('Keep my own words');
    });
    it.each(['property', 'inline'])('does not retire a distinct %s review while editing an episode', async source => {
        const note = file(ownPath), s = setup([{n: source === 'property' ? 1 : 2, note, reviewText:'Own'}]);
        s.texts.set(ownPath,(source === 'property' ? EP.replace('Status:', 'Review: Mine\nStatus:') : EP)+'\n## Review\nOwn\n');
        await expect(s.actions.tv('review', note)).rejects.toThrow(/review/i);
        expect(s.replace).not.toHaveBeenCalled();
        expect(sheets.review).toHaveLength(0);
    });
    it('Review S2 E1… from the season: a note-less episode is written to the season’s block, one Undo', async () => {
        const s = setup([{n: 1, title: 'One', code: 'S02E01', aired: '2026-01-01', note: null}, {n: 2, title: 'Two', code: 'S02E02', aired: '2026-01-08', note: null, watched: true}]);
        await s.actions.tv('review-next', s.season);
        expect(sheets.review[0].form).toMatchObject({code: 'S2 E1', title: 'One', show: 'S', grade: '', review: ''});
        await sheets.review[0].save({grade: 'B+', date: '2026-10-19', review: 'Good'});
        const [docs, label] = s.replace.mock.calls[0] as unknown as [Array<{file: unknown; before: string; after: string}>, string];
        expect(label).toBe('S2 E1 reviewed');
        expect(docs).toHaveLength(1);
        expect(docs[0].file).toBe(s.season);
        expect(docs[0].after).toContain('> a\n\n#### Review\n- **Rating:** B+\n- **Date Watched:** 2026-10-19\n\nGood\n\n### Episode 2');
    });
    it('an episode with its own note: the note is written and the season’s old copy retires, in one write', async () => {
        const note = file('Library/TV/S/S (Season 2)/S - S02E01 - One.md');
        const s = setup([{n: 2, title: 'Two', code: 'S02E02', aired: '2026-01-08', note, grade: 'A', watchedDate: '2026-01-09', reviewText: 'Old words', watched: true}]);
        await s.actions.tv('review', note);
        expect(sheets.review[0].form).toMatchObject({code: 'S2 E2', grade: 'A', date: '2026-01-09', review: 'Old words'});
        await sheets.review[0].save({grade: 'A', date: '2026-01-09', review: 'Old words'});
        const [docs] = s.replace.mock.calls[0] as unknown as [Array<{file: unknown; after: string}>];
        expect(docs.map(d => d.file)).toEqual([note, s.season]);
        expect(docs[0].after).toContain('Rating: A');
        expect(docs[0].after).toContain('## Review\nOld words');
        expect(docs[1].after).not.toContain('#### Review');
    });
    it('Review episode… lists the season’s episodes and reviews the one picked', async () => {
        const s = setup([{n: 1, title: 'One', code: 'S02E01', aired: '2026-01-01', note: null}, {n: 2, title: 'Two', code: 'S02E02', aired: '2026-01-08', note: null}]);
        await s.actions.tv('review-pick', s.season);
        expect(sheets.picker[0].items).toEqual([expect.objectContaining({n: 1, title: 'One'}), expect.objectContaining({n: 2, title: 'Two'})]);
        sheets.picker[0].choose({n: 2});
        await vi.waitFor(() => expect(sheets.review).toHaveLength(1));
        expect(sheets.review[0].form).toMatchObject({code: 'S2 E2', title: 'Two'});
    });
    it('Review next episode… on a show reviews the progress model’s next episode', async () => {
        const s = setup([{n: 1, title: 'One', code: 'S02E01', aired: '2026-01-01', note: null}]);
        await s.actions.tv('review-next', s.show);
        expect(sheets.review[0].form).toMatchObject({code: 'S2 E1'});
    });
    it('nothing left: a clear message, no sheet', async () => {
        const s = setup([{n: 1, aired: '2026-01-01', watched: true, note: null}]);
        await expect(s.actions.tv('review-next', s.season)).rejects.toThrow('No unwatched aired episodes');
        expect(sheets.review).toHaveLength(0);
    });
    it('Edit dates writes the keys the note keeps, as one field edit', async () => {
        const s = setup([], {'season-started': '2026-01-01'});
        await s.actions.tv('dates', s.season);
        expect(sheets.dates[0]).toMatchObject({itemTitle: 'Season 2', subtitle: 'S', value: {started: '2026-01-01', finished: ''}});
        await (sheets.dates[0].save as (v: unknown) => Promise<unknown>)({started: '2026-01-01', finished: '2026-02-01'});
        expect(s.edit).toHaveBeenCalledWith(s.season, {FinishedWatching: '2026-02-01'}, 'S (Season 2) · dates');
        await (sheets.dates[0].save as (v: unknown) => Promise<unknown>)({started: '2026-01-01', finished: ''});
        expect(s.edit).toHaveBeenCalledTimes(1);
    });
});

it('dates artwork accepts a season TMDB cover and falls back to show or a resolved vault file',()=>{
 const season={path:'Library/TV/S/Season.md'} as never,show={path:'Library/TV/S/S.md'} as never,asset={path:'Assets/cover.jpg'} as never;
 const values=new Map<unknown,Record<string,unknown>>([[season,{display_cover:'https://image.tmdb.org/t/p/w500/season.jpg'}],[show,{display_cover:'https://image.tmdb.org/t/p/original/show.jpg'}]]);
 const app={metadataCache:{getFileCache:(f:unknown)=>({frontmatter:values.get(f)}),getFirstLinkpathDest:()=>asset},vault:{getFileByPath:()=>null,getResourcePath:()=> 'capacitor://localhost/cover.jpg'}} as never;
 expect(tvDateImage(app,season,show)).toBe('https://image.tmdb.org/t/p/w500/season.jpg');values.set(season,{});expect(tvDateImage(app,season,show)).toBe('https://image.tmdb.org/t/p/original/show.jpg');values.set(season,{display_cover:'[[Assets/cover.jpg]]'});expect(tvDateImage(app,season,show)).toBe('capacitor://localhost/cover.jpg');
});
