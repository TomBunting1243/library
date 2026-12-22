import type {TFile} from 'obsidian';
import {describe, expect, it} from 'vitest';
import {createMockApp, Platform, TFolder} from './obsidian-mock';
import {playlistSourceMismatch} from '../src/playlist-source';
import {capturePlaylistDestination, followedPlaylistStates, isSelectedWorkPage, playlistFolderMedium, playlistState} from '../src/playlist-model';
import type {Medium} from '../src/media-lens-schemas';

function fixture(medium: Medium, path: string) {
    const h = createMockApp(), root = new TFolder(path);
    h.files.set(path, root);
    const folder = Object.assign(new TFolder(path + '/Playlists'), {parent: root});
    h.files.set(folder.path, folder);
    const list = h.addFile(folder.path + '/Weekend.md', '') as unknown as TFile;
    const title = h.addFile(path + '/One.md', '') as unknown as TFile;
    const fm = {Type: 'Playlist', 'Media Type': medium, 'Playlist Kind': 'Explicit', 'Playlist Source Folder': path};
    const fields = {Type: medium, Status: 'Queue', Playlists: ['[[' + list.path.slice(0, -3) + ']]']};
    const paths = {book: 'Reading', [medium]: path};
    const read = () => ({selection: {version: 1, paths}, revision: 1});
    Object.assign(h.raw.vault, {getFolderByPath: (key: string) => h.files.get(key) ?? null});
    Object.assign(h.raw.metadataCache, {
        getFileCache: (file: TFile) => ({frontmatter: file === list ? fm : fields}),
        resolvedLinks: {[title.path]: {[list.path]: 1}, 'Prose.md': {[list.path]: 1}},
    });
    return {...h, list, title, fm, root, folder, read, paths};
}

describe('playlist sources in display and destination capture', () => {
    it.each([['book', 'books'], ['game', 'games'], ['movie', 'movies'], ['tv', 'shows']] as const)('keeps the original %s source in the shorter phone notice', (medium, label) => {
        const phone = Platform.isPhone;
        try {
            Platform.isPhone = true;
            expect(playlistSourceMismatch(medium, 'Reading', 'Archive')).toBe(
                `This playlist uses ${label} from Reading. Select Reading again in Media folders to edit it.`);
            Platform.isPhone = false;
            expect(playlistSourceMismatch(medium, 'Reading', 'Archive')).toContain('now uses Archive. Select Reading in Settings');
        } finally {Platform.isPhone = phone;}
    });

    it('reserves the legacy awards directory for existing award pages', () => {
        const h = fixture('movie', 'Library/Movies/Playlists/Academy Awards');
        expect(() => capturePlaylistDestination(h.app, 'movie', h.read)).toThrow('unavailable playlist folder');
        expect(isSelectedWorkPage(h.app, h.list, h.read)).toBe(false);
    });

    it.each([['movie', 'Cinema/Academy Awards'], ['movie', 'Library/Books'], ['book', 'Reading'], ['game', 'Arcade'], ['tv', 'Shows']] as const)('binds %s to its selected directory and parent', (medium, path) => {
        const h = fixture(medium, path);
        const destination = capturePlaylistDestination(h.app, medium, h.read);
        expect(destination.directory).toBe(h.folder.path);
        expect(destination.parent).toBe(h.root);
        expect(destination.current()).toBe(true);
        expect(playlistFolderMedium(h.list.path, h.read, h.fm)).toBe(medium);
        expect(isSelectedWorkPage(h.app, h.list, h.read)).toBe(true);
        const state = followedPlaylistStates(h.app, [h.list.path], h.read)[0];
        expect(state.next).toBe(h.title);
        expect(playlistState(h.app, h.list, state.memberFolder).backlinkPaths).toEqual([h.title.path, 'Prose.md']);
        h.files.set(path, new TFolder(path));
        expect(destination.current()).toBe(false);
        expect(isSelectedWorkPage(h.app, h.list, h.read)).toBe(false);
    });

    it('keeps a disconnected header displayable without reassigning its members', () => {
        const h = fixture('book', 'Reading');
        h.paths.book = 'Reconnected';
        h.files.set('Reconnected', new TFolder('Reconnected'));
        expect(playlistFolderMedium(h.list.path, h.read, h.fm)).toBeUndefined();
        expect(isSelectedWorkPage(h.app, h.list, h.read)).toBe(true);
        expect(followedPlaylistStates(h.app, [h.list.path], h.read)[0].memberFolder).toBeNull();
        h.fm['Playlist Kind'] = 'Annual';
        expect(isSelectedWorkPage(h.app, h.list, h.read)).toBe(false);
    });
});
