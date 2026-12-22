import {afterEach, describe, expect, it, vi} from 'vitest';
import type {App, Component, TFile} from 'obsidian';
import type {MediaFolderSelection} from '../src/media-folders';
import type {MediaRow} from '../src/lens-index';
import type {ShowProgress} from '../src/tv-model';
import {newOf, upcomingOf, type AiringEntry, type AiringStore} from '../src/tv-airing-model';
import {AIRING_STORE, TvAiring} from '../src/tv-airing';
const TODAY = new Date(2026, 9, 30, 12);
const entry = (over: Partial<AiringEntry> = {}): AiringEntry => ({status: 'Returning Series', next: null, last: {s: 1, e: 8, date: '2026-10-25'}, counts: {'1': 8}, seen: {s: 1, e: 2}, ...over});
const row = (id: unknown, fm: Record<string, unknown> = {}): MediaRow => ({file: {path: `Library/TV/${String(id)}.md`, basename: String(id)} as TFile, title: String(id), year: '', frontmatter: {tmdb_id: id, Status: 'Watching', 'Airing Status': 'Returning Series', ...fm}} as MediaRow);
const progress = (s = 1, n = 2): ShowProgress => ({seasons: [{season: {path: String(s)} as TFile, watched: 1, total: 8, done: false, episodes: [{n, watched: true}]}], watched: 1, total: 8, next: null} as ShowProgress);
function setup(rows = [row(1)], initial?: AiringStore, root = 'Library/TV', enabled = true) {
    let stored: unknown = initial;
    const changed: Array<(file: TFile) => void> = [], cleanups: Array<() => void> = [], intervals: number[] = [], layouts: Array<() => void> = [];
    const save = vi.fn((_key: string, value: unknown) => { stored = structuredClone(value); });
    const folder = {path: root};
    const settings: {selection: MediaFolderSelection | undefined; revision: number} = {selection: {version: 1, paths: {tv: root}}, revision: 0};
    const app = {vault: {configDir: '.obsidian', getFolderByPath: (path: string) => path === root ? folder : null}, loadLocalStorage: () => structuredClone(stored), saveLocalStorage: save, metadataCache: {on: (_event: string, fn: (file: TFile) => void) => { changed.push(fn); }}, workspace: {onLayoutReady: (fn: () => void) => layouts.push(fn)}} as unknown as App;
    const scope = {register: (fn: () => void) => cleanups.push(fn), registerEvent: vi.fn(), registerInterval: (id: number) => intervals.push(id)} as unknown as Component;
    const request = vi.fn(async () => ({id: 1, status: 'Returning Series', next_episode_to_air: {season_number: 2, episode_number: 1, air_date: '2027-01-12'}, last_episode_to_air: {season_number: 1, episode_number: 8, air_date: '2026-10-25'}, seasons: [{id: 0, name: 'Specials', season_number: 0, episode_count: 2}, {id: 1, name: 'Season 1', season_number: 1, episode_count: 8}]}));
    const showProgress = vi.fn(async (_file: TFile) => progress());
    const sleep = vi.fn(async (_ms: number) => undefined);
    const airing = new TvAiring({app, scope, readMediaFolders: () => settings, index: {ready: Promise.resolve(), rows: () => rows, mediaScopeRevision: 1, scopedFolderPath: () => root, isScopedMember: (_medium, file) => rows.some(r => r.file.path === file.path)}, tmdb: {request}, showProgress, seasonNumber: file => Number(file.path), now: () => TODAY, sleep});
    if (enabled) airing.setEnabled(true);
    return {airing, settings, request, showProgress, sleep, save, stored: () => stored as AiringStore, changed, layouts, cleanups, intervals};
}
afterEach(() => { vi.useRealTimers(); });
describe('airing calendar rules', () => {
    it('covers airing rules including a whole finished season', () => {
        expect(newOf(entry(), TODAY)).toEqual({kind: 'episodes', n: 6});
        expect(newOf(entry({last: null}), TODAY)).toBeNull();
        expect(newOf(entry({seen: null}), TODAY)).toBeNull();
        expect(newOf(entry({last: {s: 0, e: 8, date: '2026-10-25'}}), TODAY)).toBeNull();
        expect(newOf(entry({last: {s: 1, e: 8, date: '2026-07-31'}}), TODAY)).toBeNull();
        expect(newOf(entry({last: {s: 1, e: 8, date: '2026-08-01'}}), TODAY)).toEqual({kind: 'episodes', n: 6});
        expect(newOf(entry({seen: {s: 1, e: null}}), TODAY)).toBeNull();
        expect(newOf(entry({seen: {s: 1, e: 8}}), TODAY)).toBeNull();
        for (const e of [8, null]) expect(newOf(entry({seen: {s: 1, e}, last: {s: 2, e: 2, date: '2026-10-25'}}), TODAY)).toEqual({kind: 'season', season: 2});
        expect(newOf(entry({last: {s: 2, e: 1, date: '2026-10-25'}}), TODAY)).toBeNull();
        expect(newOf(entry({seen: {s: 14, e: null}, last: {s: 37, e: 1, date: '2026-10-28'}}), TODAY)).toBeNull();
        expect(newOf(entry({seen: {s: 2, e: 2}}), TODAY)).toBeNull();
    });
    it('Q2: 30-day episodes and 180-day premieres include their boundaries and exclude yesterday', () => {
        for (const [date, e, expected] of [['2026-10-29', 4, false], ['2026-10-30', 4, true], ['2026-11-29', 4, true], ['2026-11-30', 4, false], ['2027-04-28', 1, true], ['2027-04-29', 1, false]] as const) {
            const next = {s: 4, e, date}; expect(upcomingOf(entry({next}), TODAY)).toEqual(expected ? next : null);
        }
    });
});
describe('daily airing read and progress', () => {
    it('uses the selected TV tree for metadata, progress and requests even with stale index rows', async () => {
        vi.useFakeTimers();
        const show = row(2);
        show.file.path = 'Shows/Title/Title.md';
        const s = setup([row(1), show], {v: 1, day: '2026-10-30', checkedAt: 1, shows: {'2': entry()}}, 'Shows');
        s.airing.start();
        await vi.advanceTimersByTimeAsync(0);
        expect(s.showProgress).toHaveBeenCalledExactlyOnceWith(show.file);
        s.showProgress.mockClear();
        for (const path of ['Library/TV/A.md', 'Shows2/A.md', 'Shows/Playlists/A.md']) s.changed[0]({path} as TFile);
        await vi.advanceTimersByTimeAsync(600);
        expect(s.showProgress).not.toHaveBeenCalled();
        s.changed[0]({path: 'Shows/Title/Season/Episode.md'} as TFile);
        await vi.advanceTimersByTimeAsync(600);
        expect(s.showProgress).toHaveBeenCalledExactlyOnceWith(show.file);
        await s.airing.refresh();
        expect(s.request).toHaveBeenCalledExactlyOnceWith('tv/2', {language: 'en-US'});
        expect(s.airing.fresh([show], TODAY)).toHaveLength(1);
        const reloaded = setup([show], s.stored(), 'Shows');
        await reloaded.airing.load();
        await reloaded.airing.refresh();
        expect(reloaded.request).not.toHaveBeenCalled();
        expect(reloaded.airing.fresh([show], TODAY)).toHaveLength(1);
        s.settings.selection = {version: 1, paths: {}};
        expect(s.airing.fresh([show], TODAY)).toEqual([]);
        expect(s.airing.nextFact(show.file, TODAY)).toBe('');
        expect(s.airing.checkedDays(TODAY)).toBeNull();
        s.cleanups.forEach(fn => fn());
    });
    it.each([{}, {tv: 'Library/TV', movie: 'Library/TV/Movies'}])('fails closed for disabled or overlapping settings %j', async paths => {
        const s = setup();
        s.settings.selection = {version: 1, paths};
        await s.airing.load();
        await s.airing.refresh();
        expect(s.request).not.toHaveBeenCalled();
        expect(s.showProgress).not.toHaveBeenCalled();
        expect(s.save).not.toHaveBeenCalled();
    });
    it.each(['disposal', 'revision', 'move'])('drops stale responses and remaining requests on %s', async reason => {
        const rows = [row(1), row(2)];
        const s = setup(rows);
        s.airing.start();
        await s.airing.recount();
        s.save.mockClear();
        const request = s.request.getMockImplementation()!;
        s.request.mockImplementationOnce(async () => {
            if (reason === 'disposal') s.cleanups.forEach(fn => fn());
            if (reason === 'revision') s.settings.revision++;
            if (reason === 'move') rows[0].file.path = 'Outside/show.md';
            return request();
        });
        await s.airing.refresh();
        expect(s.request).toHaveBeenCalledOnce();
        expect(s.save).not.toHaveBeenCalled();
        expect(s.airing.checkedDays(TODAY)).toBeNull();
    });
    it('cancels before the next request if the folder changes during throttling', async () => {
        const s = setup([row(1), row(2)]);
        s.sleep.mockImplementationOnce(async () => { s.settings.revision++; });
        await s.airing.refresh();
        expect(s.request).toHaveBeenCalledOnce();
        expect(s.save).not.toHaveBeenCalled();
        await s.airing.refresh();
        expect(s.request).toHaveBeenCalledTimes(3);
    });
    it('discards the full recount when the last progress read invalidates the selection', async () => {
        const s = setup([row(1), row(2)]);
        s.showProgress.mockResolvedValueOnce(progress()).mockImplementationOnce(async () => {
            s.settings.revision++;
            return progress();
        });
        await s.airing.recount();
        expect(s.save).not.toHaveBeenCalled();
        await s.airing.recount();
        expect(s.stored().shows['1'].seen).toEqual({s: 1, e: 2});
    });
    it('Q3: targets only, TMDB-shaped parsing, specials excluded, 500ms apart, daily and Ended skip', async () => {
        const rows = [row(1), row(2, {Status: 'Completed', 'Airing Status': ''}), row(3, {Status: 'Index'}), row(4, {'Airing Status': 'Ended'}), row(0), row(1.5), row('no'), row(5, {'Airing Status': 'Planned', Status: 'Backlog'})];
        const s = setup(rows, {v: 1, day: '', checkedAt: 0, shows: {'2': entry({status: 'Ended'})}});
        await s.airing.load(); await s.airing.refresh();
        expect(s.request.mock.calls).toEqual([['tv/1', {language: 'en-US'}], ['tv/5', {language: 'en-US'}]]);
        expect(s.sleep).toHaveBeenCalledExactlyOnceWith(500);
        expect(s.stored().shows['1']).toEqual(entry({next: {s: 2, e: 1, date: '2027-01-12'}}));
        expect(s.stored().day).toBe('2026-10-30'); expect(s.stored().checkedAt).toBe(TODAY.getTime());
        await s.airing.refresh(); expect(s.request).toHaveBeenCalledTimes(2);
    });
    it('Q3: skips 404, stops on any other error, keeps the finished-pass stamp and last-known rows', async () => {
        const s = setup([row(1), row(2), row(3), row(4)], {v: 1, day: '2026-10-27', checkedAt: TODAY.getTime() - 3 * 864e5, shows: {'1': entry()}});
        s.request.mockRejectedValueOnce({status: 404}).mockRejectedValueOnce(new Error('network'));
        await s.airing.load(); await s.airing.refresh();
        expect(s.request).toHaveBeenCalledTimes(2); expect(s.stored().day).toBe('2026-10-27');
        expect(s.stored().checkedAt).toBe(TODAY.getTime() - 3 * 864e5);
        expect(s.airing.fresh([row(1)], TODAY)).toHaveLength(1); expect(s.airing.checkedDays(TODAY)).toBe(3);
    });
    it('Q8: recount uses episode progress only; onChange clears a caught-up row', async () => {
        const s = setup([row(1)], {v: 1, day: '2026-10-30', checkedAt: 0, shows: {'1': entry()}});
        await s.airing.load(); const listener = vi.fn(); const remove = s.airing.onChange(listener);
        expect(s.airing.fresh([row(1)], TODAY)[0].news).toEqual({kind: 'episodes', n: 6});
        s.showProgress.mockResolvedValue(progress(1, 8)); await s.airing.recount();
        expect(s.airing.fresh([row(1)], TODAY)).toEqual([]); expect(listener).toHaveBeenCalledOnce();
        await s.airing.recount(); expect(listener).toHaveBeenCalledOnce();
        remove(); s.showProgress.mockResolvedValue(progress()); await s.airing.recount(); expect(listener).toHaveBeenCalledOnce();
    });
    it('furthest watched season wins; Completed fallback and never-started exclude Plex totals', async () => {
        const rows = [row(1), row(2, {Status: 'Completed', 'Total Seasons': 2}), row(3, {Status: 'Backlog', plex_episode_watched: 99})];
        const s = setup(rows);
        s.showProgress.mockImplementation(async file => file.path.includes('/1.') ? {...progress(), seasons: [...progress(0, 9).seasons, ...progress(2, 4).seasons, ...progress(1, 8).seasons]} : {...progress(), seasons: []});
        await s.airing.load();
        expect(Object.values(s.stored().shows).map(e => e.seen)).toEqual([{s: 2, e: 4}, {s: 2, e: null}, null]);
        expect(s.airing.checkedDays(TODAY)).toBeNull();
    });
    it('Q5/Q7: following filters, suppression, newest first, header dates and no entry', async () => {
        const rows = [row(1), row(2, {'Suppress From Upcoming': true}), row(3, {Status: 'Index'}), row(4)];
        const s = setup(rows, {v: 1, day: '', checkedAt: 0, shows: {'1': entry({next: {s: 6, e: 4, date: '2026-11-02'}}), '2': entry(), '3': entry()}});
        await s.airing.load();
        expect(s.airing.fresh(rows, TODAY).map(e => e.row.title)).toEqual(['1', '2']);
        expect(s.airing.upcoming(rows, TODAY).map(e => e.row.title)).toEqual(['1']);
        expect(s.airing.nextFact(rows[0].file, TODAY)).toBe('Next: S6 E4 · Mon 2 Nov');
        expect(s.airing.nextFact(rows[3].file, TODAY)).toBe('');
        expect(s.airing.nextFact(rows[0].file, new Date(2026, 10, 3))).toBe('');
    });
    it('requires consent, cancels pending checks and stops a running batch on disable', async () => {
        vi.useFakeTimers();
        const s = setup([row(1), row(2)], undefined, 'Library/TV', false);
        s.airing.start();
        s.layouts[0]();
        await s.airing.refresh();
        await vi.advanceTimersByTimeAsync(3600000);
        expect(s.request).not.toHaveBeenCalled();
        s.airing.setEnabled(true);
        s.airing.setEnabled(false);
        await vi.advanceTimersByTimeAsync(20000);
        expect(s.request).not.toHaveBeenCalled();
        s.sleep.mockImplementationOnce(async () => { s.airing.setEnabled(false); });
        s.airing.setEnabled(true);
        await vi.advanceTimersByTimeAsync(3600000);
        expect(s.request).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
    it('defers launch 20 seconds, debounces TV metadata, retries hourly, and disposes', async () => {
        vi.useFakeTimers(); const s = setup(); s.airing.start(); s.airing.start();
        await vi.advanceTimersByTimeAsync(0); s.layouts[0]();
        await vi.advanceTimersByTimeAsync(19999); expect(s.request).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1); expect(s.request).toHaveBeenCalledOnce();
        s.showProgress.mockClear();
        s.changed[0]({path: 'Library/Books/A.md'} as TFile); await vi.advanceTimersByTimeAsync(600); expect(s.showProgress).not.toHaveBeenCalled();
        s.changed[0](row(1).file); await vi.advanceTimersByTimeAsync(300); s.changed[0](row(1).file);
        await vi.advanceTimersByTimeAsync(599); expect(s.showProgress).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(1); expect(s.showProgress).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(3600000); expect(s.request).toHaveBeenCalledOnce();
        s.cleanups.forEach(fn => fn()); s.intervals.forEach(id => window.clearInterval(id));
        await s.airing.refresh(); expect(s.request).toHaveBeenCalledOnce();
    });
    it('coalesces overlapping passes and emits no redraw when only TMDB data changes', async () => {
        const s = setup(); await s.airing.load(); const listener = vi.fn(); s.airing.onChange(listener);
        await Promise.all([s.airing.refresh(), s.airing.refresh()]);
        expect(s.request).toHaveBeenCalledOnce(); expect(listener).not.toHaveBeenCalled();
    });
});
