import {ProductionEdits, productionTarget} from '../src/production-edits';
import {MarkdownView} from 'obsidian';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp, Notice, parseYaml, TFolder} from './obsidian-mock';
import {bindPlaylistPage, editablePlaylist} from '../src/playlist-movie-actions';
import {capturePlaylistWrite, isCustomPlaylist} from '../src/playlist-write-scope';
import {canCompletePlaylist, canAddPlaylistTitles, configuredGamePlaylistFolder, orderPlaylist, playlistPageIssue, setPlaylistCompleted, type PlaylistPageDeps} from '../src/playlist-page';
import {undoToast} from '../src/undo-toast';
import {playlistState} from '../src/playlist-model';
import {playlistSourceChanged} from '../src/playlist-source';
import type {MediaFolderRevision} from '../src/media-folders';

vi.mock('../src/undo-toast', () => ({undoToast: vi.fn()}));
afterEach(() => {Notice.shown.length = 0; vi.clearAllMocks();});

function fixture(medium: 'book' | 'game' | 'movie' | 'tv', root: string) {
    const m = createMockApp(), {app, texts} = m;
    const directory = root + '/Playlists', parent = new TFolder(root), lists = new TFolder(directory);
    Object.assign(lists, {parent});
    m.files.set(root, parent);
    m.files.set(directory, lists);
    m.files.set('Reconnected', new TFolder('Reconnected'));
    const before = ['---', 'Type: Playlist', 'Playlist Kind: Curated', 'Media Type: ' + medium,
        'Playlist Source Folder: ' + root, '---', '## Items', '', '1. [[' + root + '/Zulu|Zulu]]', '2. [[' + root + '/Alpha|Alpha]]', '', '## Notes', 'Keep this.', ''].join('\n');
    const list = m.addFile(directory + '/Test.md', before) as unknown as TFile;
    const members = ['Zulu', 'Alpha'].map(title => m.addFile(root + '/' + title + '.md',
        ['---', 'Type: ' + medium, 'Title: ' + title, 'Status: Queue', 'Year: ' + (title === 'Zulu' ? 1990 : 2000), 'Playlists: ["[[' + directory + '/Test|Test]]"]', '---', ''].join('\n')) as unknown as TFile);
    parent.children.push(lists);
    Object.assign(m.raw.vault, {configDir: '.obsidian', getFolderByPath: (path: string) => m.files.get(path) ?? null,
        readBinary: async (file: TFile) => new TextEncoder().encode(texts.get(file.path)!).buffer});
    Object.assign(m.raw.metadataCache, {
        getFileCache: (file: TFile) => ({frontmatter: parseYaml((file === list ? before : texts.get(file.path)!).split('---')[1])}),
        resolvedLinks: Object.fromEntries(members.map(member => [member.path, {[list.path]: 1}])),
    });
    let revision = 1, selected = root;
    const read = (): MediaFolderRevision => ({revision, selection: {version: 1, paths: {...(medium === 'movie' ? {book: 'Reading'} : {}), [medium]: selected}}});
    const replace = vi.fn();
    const deps = {app, active: () => true, readMovieFolders: read, readBookFolders: read, readGameFolders: read,
        edits: {replace}} as unknown as PlaylistPageDeps;
    const state = playlistState(app, list, configuredGamePlaylistFolder(list, deps));
    return {...m, list, state, members, deps, before, replace, select(path: string) {revision++; selected = path;}};
}

describe('playlist page source evidence', () => {
    it.each(['Library/Notes/Loose.md', 'Inbox/Loose.md', 'Inbox/Playlists/Loose.md'])('refuses a standalone Type playlist note at %s', async path => {
        const s = fixture('book', 'Reading');
        const bytes = '---\nType: Playlist\n---\n## Items\n';
        const note = s.addFile(path, bytes) as unknown as TFile;
        const state = playlistState(s.app, note, configuredGamePlaylistFolder(note, s.deps));
        const page = bindPlaylistPage(note, s.deps);
        expect(playlistPageIssue(note, s.deps, bytes)).toBeTruthy();
        expect(editablePlaylist(page)).toBe(false);
        expect(isCustomPlaylist(note, page)).toBe(true);
        expect(editablePlaylist(bindPlaylistPage(note, {...s.deps, readMovieFolders: undefined, readBookFolders: undefined, readGameFolders: undefined}))).toBe(false);
        expect(canAddPlaylistTitles(note, s.deps)).toBe(false);
        expect(canCompletePlaylist(state, page)).toBe(false);
        expect(() => capturePlaylistWrite(note, s.deps)).toThrow();
        await expect(setPlaylistCompleted(state, true, s.deps, () => true)).rejects.toThrow();
        await orderPlaylist(state, 'az', s.deps);
        expect(s.replace).not.toHaveBeenCalled();
        expect(s.writes).toEqual([]);
        expect(s.texts.get(path)).toBe(bytes);
    });
    it.each(['book', 'game'] as const)('disables a fixed %s playlist after its source is disconnected', async medium => {
        const s = fixture(medium, medium === 'book' ? 'Library/Books' : 'Library/Video Games');
        s.select('Reconnected');
        const page = bindPlaylistPage(s.list, s.deps);
        expect(canCompletePlaylist(s.state, page)).toBe(false);
        expect(canAddPlaylistTitles(s.list, s.deps)).toBe(false);
        await expect(setPlaylistCompleted(s.state, true, s.deps, () => true)).rejects.toThrow();
        await orderPlaylist(s.state, 'az', s.deps);
        expect(s.replace).not.toHaveBeenCalled();
        expect(s.writes).toEqual([]);
    });
    it.each([['book', 'Reading'], ['game', 'Playing'], ['tv', 'Shows'], ['book', 'Library/Movies'], ['movie', 'Library/Books']] as const)(
        'completes a selected %s list at %s and restores it exactly after reassignment', async (medium, root) => {
            const s = fixture(medium, root);
            ProductionEdits.beginSession(s.app, {scopedBooks: true, readMediaFolders: s.deps.readMovieFolders});
            s.deps.edits = new ProductionEdits(s.app);
            if (!root.startsWith('Library/')) expect(productionTarget(s.list)).toBe(false);
            await setPlaylistCompleted(s.state, true, s.deps, () => true);
            expect(s.writes.map(write => write.path)).toEqual([s.list.path]);
            expect(s.texts.get(s.list.path)).toContain('Playlist Completed: true');
            expect(s.texts.get(s.list.path)?.split('## Items')[1]).toBe(s.before.split('## Items')[1]);
            s.select('Reconnected');
            await vi.mocked(undoToast).mock.calls[0][1]!();
            expect(s.texts.get(s.list.path)).toBe(s.before);
        });
    it('reports the exact custom path after a lost acknowledgement and never assumes Undo ownership', async () => {
        const s = fixture('game', 'Playing');
        s.deps.edits = new ProductionEdits(s.app);
        const process = s.app.vault.process.bind(s.app.vault);
        vi.spyOn(s.app.vault, 'process').mockImplementationOnce(async (file, update) => {
            await process(file, update);
            throw Error('lost reply');
        });
        await expect(setPlaylistCompleted(s.state, true, s.deps, () => true)).rejects.toMatchObject({
            hasPartialWrites: true, message: expect.stringContaining(s.list.path),
        });
        expect(s.texts.get(s.list.path)).toContain('Playlist Completed: true');
        expect(s.writes).toHaveLength(1);
        expect(undoToast).not.toHaveBeenCalled();
    });
    it('refuses a dirty editor or replaced parent, and keeps generic edits outside the selected playlist route', async () => {
        const s = fixture('book', 'Reading');
        s.deps.edits = new ProductionEdits(s.app);
        const complete = () => setPlaylistCompleted(s.state, true, s.deps, () => true);
        await expect(s.deps.edits.replace([{file: s.list, before: s.before, after: 'unsafe'}], 'unsafe')).rejects.toThrow();
        const view = Object.assign(Object.create(MarkdownView.prototype), {file: s.list, getMode: () => 'source', editor: {getValue: () => 'typing'}});
        Object.assign(s.app.workspace, {getLeavesOfType: () => [{view}]});
        await expect(complete()).rejects.toThrow(/unsaved/u);
        Object.assign(s.app.workspace, {getLeavesOfType: () => []});
        s.files.set('Reading/Playlists', new TFolder('Reading/Playlists'));
        await expect(complete()).rejects.toThrow();
        expect(s.writes).toEqual([]);
    });
    it('uses the declared Movie collection at the old Books path', () => {
        const s = fixture('movie', 'Library/Books');
        expect(s.state.memberFolder?.medium).toBe('movie');
        expect(s.state.entries.map(row => row.file)).toEqual(expect.arrayContaining(s.members));
        expect(playlistPageIssue(s.list, s.deps, s.before)).toBeUndefined();
    });
    it.each(['book', 'game'] as const)('disables disconnected %s actions and recovers on reselection', async medium => {
        const s = fixture(medium, 'Reading');
        expect(canAddPlaylistTitles(s.list, s.deps)).toBe(true);
        s.select('Reconnected');
        expect(playlistPageIssue(s.list, s.deps, s.before)).toMatch(/Reading.*Reconnected/u);
        expect(canAddPlaylistTitles(s.list, s.deps)).toBe(false);
        await orderPlaylist(s.state, 'az', s.deps);
        expect(s.writes).toHaveLength(0);
        s.select('Reading');
        expect(playlistPageIssue(s.list, s.deps, s.before)).toBeUndefined();
        expect(canAddPlaylistTitles(s.list, s.deps)).toBe(true);
    });
    it.each(['book', 'game'] as const)('orders a selected custom %s playlist and restores the exact note', async medium => {
        const s = fixture(medium, 'Reading');
        expect(s.state.entries).toHaveLength(2);
        await orderPlaylist(s.state, 'az', s.deps);
        expect(s.texts.get(s.list.path)).toContain('1. [[Reading/Alpha|Alpha]]');
        expect(undoToast).toHaveBeenCalledOnce();
        await vi.mocked(undoToast).mock.calls[0][1]!();
        expect(s.texts.get(s.list.path)).toBe(s.before);
    });
    it('refuses a completion with stale cached source metadata or an old settings revision', async () => {
        const s = fixture('book', 'Library/Books');
        s.texts.set(s.list.path, s.before.replace('Library/Books', 'Other'));
        const complete = () => setPlaylistCompleted(s.state, true, s.deps, () => true);
        await expect(complete()).rejects.toThrow(playlistSourceChanged);
        s.texts.set(s.list.path, s.before);
        s.select('Reconnected');
        s.select('Library/Books');
        await expect(complete()).rejects.toThrow(playlistSourceChanged);
        expect(s.replace).not.toHaveBeenCalled();
    });
});

it.each([false, true])('keeps the new Google Book when undoing only standalone playlist membership (changed postimage %s)', async changed => {
    const {addNewPlaylistTitle}=await import('../src/playlist-add'), {captureBookFolderScope}=await import('../src/book-folder-scope');
    const s=fixture('book','Reading'); s.deps.register=()=>{};
    ProductionEdits.beginSession(s.app,{scopedBooks:true,readMediaFolders:s.deps.readBookFolders});
    s.deps.edits=new ProductionEdits(s.app);
    const original='---\nType: book\nTitle: Fixture\nStatus: Index\nGoogle Books ID: reviewedVolume\nURL: https://books.google.com/books?id=reviewedVolume\n---\nMy notes.\n';
    const created=s.addFile('Reading/Fixture.md',changed?original+'Changed after Add.\n':original) as unknown as TFile;
    const before=new Map(s.texts), scope=captureBookFolderScope(s.app.vault,s.deps.readBookFolders!);
    await addNewPlaylistTitle(created,s.list,s.deps,s.list.path,'Test',scope,undefined,{file:created,path:created.path,text:original});
    if(changed){expect(s.writes).toEqual([]);expect(s.texts).toEqual(before);return;}
    expect(s.texts.get(s.list.path)).toContain('Reading/Fixture');
    expect(s.texts.get(created.path)).toContain('Playlists:'); expect(s.texts.get(created.path)).toContain('My notes.');
    const undo=vi.mocked(undoToast).mock.calls.at(-1)?.[1];expect(undo).toBeTypeOf('function');await undo!();
    expect(s.texts).toEqual(before);expect(s.files.get(created.path)).toBe(created);
});
