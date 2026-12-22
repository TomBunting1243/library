import {playlistSourceIssue} from '../src/playlist-source';
import {describe, expect, it, vi} from 'vitest';
import {hubPlaylistPlan} from '../src/native-hub-actions';
import {captureLifecycleScope, reviewHubLifecycle, planLifecycle, syncHubLifecycle} from '../src/native-hub-lifecycle';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {parseYaml, type TFile, type App} from 'obsidian';
import {capturePlaylistDestination} from '../src/playlist-model';
import {scopedBaseFilters} from '../src/media-base-filters';

function parseBase(text: string) {
    return parseYaml(text.split('```base\n')[1].split('\n```')[0]) as {filters: {and: unknown[]}; views: {name: string}[]};
}

const movie = {kind: 'movie', root: 'Library/Movies'} as const;

describe('plugin-owned hub actions', () => {
    it.each([
        ['movie', 'Library/Movies/Playlists', 'Movie'],
        ['book', 'Library/Books/Playlists', 'Book'],
        ['tv', 'Library/TV/Playlists', 'TV'],
        ['game', 'Library/Video Games/Playlists', 'Game'],
    ] as const)('creates a native %s playlist at its established path', (medium, root, label) => {
        const plan = hubPlaylistPlan(medium, 'The Test List');
        expect(plan.text).not.toMatch(/^(?:tags|plex_.*):/mu);
        expect(plan.text).not.toContain('No linked items yet');
        expect(plan.path).toBe(`${root}/The Test List.md`);
        expect(splitMediaFrontmatter(plan.text).fm).toMatchObject({Type: 'Playlist', 'Media Type': label, 'Playlist Completed': false});
        const base = parseBase(plan.text);
        expect(base.filters.and).toContain('if(note.Playlists, list(note.Playlists).contains(this), false)');
        expect(base.filters.and).toContain('!file.hasProperty("Playlist Kind")');
        expect(base.filters.and).toContain('if(note.jack_preview_of, false, true)');
        expect(plan.text).not.toContain('file.hasLink(');
        if (medium === 'tv') expect(base.views.map(view => view.name)).toEqual(['All shows', 'Watching', 'Finished']);
        expect(base.views.map(view => view.name)).toContain(medium === 'tv' ? 'All shows' : medium === 'book' ? 'Read' : medium === 'movie' ? 'Watched' : 'Finished');
        expect(plan.text).not.toMatch(/templater|quickadd|dataviewjs/iu);
    });

    it.each(['movie', 'tv', 'book', 'game'] as const)('scopes every %s view to selected titles even in nested folders with quotes', medium => {
        const root = "Shelves/Pat's Friday nights";
        const parent = {path: root};
        const app = {vault: {getFolderByPath: (path: string) => path === root ? parent : null}} as unknown as App;
        const target = capturePlaylistDestination(app, medium, () => ({selection: {version: 1, paths: {[medium]: root}}, revision: 3}));
        expect(target.current()).toBe(true);
        const {text} = hubPlaylistPlan(medium, 'Weekend', target.directory, target.memberRoot);
        const {filters} = parseBase(text);
        expect(filters.and).toEqual(expect.arrayContaining(scopedBaseFilters(medium, root, 'playlist')));
        expect(filters.and).toContain(medium === 'book' || medium === 'tv'
            ? `file.path.startsWith("${root}/")` : `file.folder == "${root}"`);
        if (medium === 'tv') expect(filters.and).toContain(`!file.path.lower().startsWith("${root.toLowerCase()}/playlists/")`);
        expect(filters.and).toContain('!file.hasProperty("Season")');
        expect(filters.and).toContain('if(note.Playlists, list(note.Playlists).contains(this), false)');
    });

    it('escapes double quotes and YAML punctuation in a supplied folder without introducing a filter', () => {
        const root = 'Shelf/Film "A": short #1';
        const {text} = hubPlaylistPlan('movie', 'Weekend', root + '/Playlists');
        expect(parseBase(text).filters.and).toContain('file.folder == ' + JSON.stringify(root));
    });

    it('rejects names that would break a membership link', () => {
        expect(() => hubPlaylistPlan('movie', 'Link # fragment')).toThrow();
        expect(() => hubPlaylistPlan('book', 'List.md')).toThrow();
    });

    it('normalizes a previous lifecycle state while keeping unknown properties, comments and Markdown', () => {
        const path = 'Library/Movies/An Upcoming Movie.md';
        const before = '\uFEFF---\r\nType: movie\r\nStatus: "Upcoming" # status\r\nRelease Date: 2028-09-10\r\nUnknown: "keep"\r\ntags: [Subject/Movie, Status/Upcoming, Status/Personal, Status/Queue]\r\n---\r\n## Notes\r\nUser text | literal\r\n';
        const plan = planLifecycle(movie, path, before, '2026-12-20')!;
        expect(plan.after).toContain('Status: Backlog # status\r\n');
        expect(plan.after).toContain('Release Phase: Dated\r\n');
        expect(plan.after).toContain('Unknown: "keep"\r\n');
        expect(plan.after).toContain('## Notes\r\nUser text | literal\r\n');
        expect(splitMediaFrontmatter(plan.after).fm.tags).toEqual(['Subject/Movie', 'Status/Backlog', 'Status/Personal', 'Status/Queue']);
        expect(planLifecycle(movie, path, plan.after, '2026-12-20')).toBeUndefined();
    });

    it('keeps lower-case status spelling and refuses conflicting mirrors', () => {
        const path = 'Library/Movies/Example.md';
        const text = '---\nType: movie\nstatus: Upcoming\ntags: [Status/Personal]\n---\n';
        const plan = planLifecycle(movie, path, text, '2026-12-20')!;
        expect(splitMediaFrontmatter(plan.after).fm).toMatchObject({status: 'Backlog', tags: ['Status/Personal']});
        expect(splitMediaFrontmatter(plan.after).fm).not.toHaveProperty('Status');
        expect(plan.summary).toContain('status Upcoming → Backlog');
        expect(plan.summary).not.toContain('Status Upcoming');
        expect(plan.summary).not.toContain('Status/Personal');
        expect(planLifecycle(movie, path, text.replace('status:', 'Status: Queue\nstatus:'), '2026-12-20')).toBeUndefined();
    });

    it('excludes playlist notes, preview provenance and TV seasons', () => {
        const before = '---\nType: movie\nStatus: Upcoming\n---\n';
        expect(planLifecycle(movie, 'Library/Movies/Playlists/Some list.md', before, '2026-12-20')).toBeUndefined();
        expect(planLifecycle(movie, 'Library/Movies/A.md', before.replace('Status:', 'jack_preview_of: Fake\nStatus:'), '2026-12-20')).toBeUndefined();
        expect(planLifecycle({kind: 'tv', root: 'Library/TV'}, 'Library/TV/A/A (Season 1).md', before.replace('Type: movie', 'Type: tv-season'), '2026-12-20')).toBeUndefined();
    });

    it('does not apply a stale preview, and Undo preserves replacements', async () => {
        const path = 'Library/Movies/A.md', file = {path} as TFile;
        let current = file, bytes = 'edited';
        const process = vi.fn(async (_target: TFile, mutate: (before: string) => string) => {bytes = mutate(bytes);});
        const app = {vault: {getFileByPath: () => current, process}, workspace: {getLeavesOfType: () => []}} as unknown as App;
        const change = {file, path, before: 'old', after: 'new', summary: '', admitted: () => true}, live = () => true;
        expect(await syncHubLifecycle(app, [change], live, live)).toMatchObject({changed: 0, skipped: 1});
        expect(bytes).toBe('edited');
        bytes = 'old';
        const success = await syncHubLifecycle(app, [change], live, live);
        expect(success.changed).toBe(1);
        expect(bytes).toBe('new');
        current = {...file};
        await expect(success.undo()).rejects.toThrow();
        expect(bytes).toBe('new');
        current = file;
        await success.undo();
        expect(bytes).toBe('old');
    });
});

function films() {
    const [hub, title, ...excluded] = ['Home.md', 'Films/A.md', 'Films/Sub/B.md', 'Library/Movies/C.md',
        'Library/Books/D.md', 'Films/Preview.md', 'Films/RESUME_SESSION.md', 'Films/Unindexed.md'].map(path => ({path} as TFile));
    const files = [hub, title, ...excluded];
    const before = '---\nType: movie\nStatus: Upcoming\n---\nPrivate text';
    let bytes = before, folder = {path: 'Films'}, revision = 1, root = 'Films';
    const read = vi.fn(async () => bytes);
    const process = vi.fn(async (_file: TFile, callback: (text: string) => string) => {bytes = callback(bytes);});
    const app = {vault: {adapter: {read}, process, getFileByPath: (path: string) => files.find(file => file.path === path),
        getFolderByPath: (path: string) => path === folder.path ? folder : null},
        workspace: {getLeavesOfType: () => []}} as unknown as App;
    const rows = vi.fn(() => files.map(file => ({file, title: '', year: '', frontmatter: {}})));
    const index = {rows, mediaScopeRevision: 1, scopedFolderPath: () => root, isScopedMember: (_medium: string, file: TFile) => file.path !== 'Films/Unindexed.md'};
    const scope = captureLifecycleScope(app, 'movie', index, () => ({selection: {version: 1, paths: {movie: root}}, revision}),
        file => file.path === 'Films/Preview.md');
    const live = () => true;
    const review = () => reviewHubLifecycle(app, live, hub, hub.path, scope);
    return {read, rows, before, process, review, bytes: () => bytes, replace: () => {folder = {...folder};},
        switchFolder: (path: string) => {root = path; revision++;},
        apply: (changes: Awaited<ReturnType<typeof review>>['changes']) => syncHubLifecycle(app, changes, live, live)};
}

describe('release sync membership', () => {
    it('reads only selected Films titles and restores the reviewed preimage', async () => {
        const f = films(), {changes} = await f.review();
        expect(f.rows.mock.calls).toEqual([['movie']]);
        expect(f.read.mock.calls).toEqual([['Films/A.md']]);
        expect(changes.map(entry => entry.path)).toEqual(['Films/A.md']);
        const result = await f.apply(changes);
        expect(f.bytes()).toContain('Status: Backlog');
        await result.undo();
        expect(f.bytes()).toBe(f.before);
    });
    it('abandons a review when the folder changes during the read', async () => {
        const f = films(), pending = f.review();
        f.switchFolder('Other');
        await expect(pending).rejects.toThrow();
        expect(f.process).not.toHaveBeenCalled();
    });
    it('refuses an away-and-back revision before confirmation', async () => {
        const f = films(), {changes} = await f.review();
        f.switchFolder('Other');
        f.switchFolder('Films');
        expect(await f.apply(changes)).toMatchObject({changed: 0, skipped: 1});
        expect(f.process).not.toHaveBeenCalled();
    });
    it('rechecks folder identity inside process and Undo', async () => {
        const f = films(), {changes} = await f.review();
        f.process.mockImplementationOnce(async (_, mutate) => {f.replace(); mutate(f.before);});
        expect(await f.apply(changes)).toMatchObject({changed: 0, skipped: 1});
        const g = films(), saved = await g.apply((await g.review()).changes);
        g.replace();
        await expect(saved.undo()).rejects.toThrow();
        expect(g.bytes()).toContain('Status: Backlog');
    });
    it('accepts selected game and canonical TV notes while refusing nested titles and stale tracking metadata', () => {
        const plan = (kind: 'game' | 'tv' | 'movie', path: string, type: string) =>
            planLifecycle({kind, root: 'Custom'}, 'Custom/' + path, '---\nType: ' + type + '\nStatus: Upcoming\n---\n', '2026-12-20');
        expect(plan('game', 'A.md', 'game')).toBeDefined();
        expect(plan('game', 'Sub/A.md', 'game')).toBeUndefined();
        expect(plan('tv', 'A/A.md', 'tv')).toBeDefined();
        expect(plan('tv', 'Sub/A.md', 'tv')).toBeUndefined();
        expect(plan('movie', 'A.md', 'movie\ntype: podcast')).toBeUndefined();
    });
});

it('requires the current TV Base, source and direct playlist directory', () => {
    const root = 'Custom/Series', path = root + '/Playlists/Marathon.md';
    expect(() => hubPlaylistPlan('tv', 'Marathon', root + '/Collections')).toThrow();
    const {text} = hubPlaylistPlan('tv', 'Marathon', root + '/Playlists');
    expect(text).toContain('custom/series/playlists/');
    expect(text).not.toContain('custom/series/collections/');
    const issue = (text: string, location = path) => playlistSourceIssue({medium: 'tv', root, path: location, fm: {}, text});
    expect(issue(text)).toBeUndefined();
    expect(issue(text.replace('/playlists/', '/collections/'))).toBeTruthy();
    expect(issue(text.replace('Playlist Source Folder: Custom/Series', 'Playlist Source Folder: Different'))).toBeTruthy();
    expect(issue(text, root + '/Collections/Marathon.md')).toBeTruthy();
    expect(issue(text, root + '/Playlists/Nested/List.md')).toBeTruthy();
    expect(issue(text, 'Other/Playlists/List.md')).toBeTruthy();
});
