import {describe, expect, it} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp} from './obsidian-mock';
import {bindPlaylistPage, editablePlaylist, type PlaylistActionDeps} from '../src/playlist-movie-actions';
import type {MediaFolderRevision} from '../src/media-folders';

async function setup(path: string) {
    const mock = createMockApp(), {app} = mock;
    const folder = await app.vault.createFolder(path), directory = await app.vault.createFolder(path + '/Playlists');
    directory.parent = folder;
    const file = mock.addFile(directory.path + '/Shows.md', '') as unknown as TFile;
    const fm = {Type: 'Playlist', 'Media Type': 'TV', 'Playlist Kind': 'Explicit'};
    const selection: MediaFolderRevision = {revision: 1, selection: path === 'Library/TV' ? undefined : {version: 1, paths: {tv: path}}};
    let current = selection;
    Object.assign(app.vault, {getFolderByPath: (name: string) => [folder, directory].find(item => item.path === name) ?? null});
    Object.assign(app.metadataCache, {getFileCache: (target: TFile) => target === file ? {frontmatter: fm} : null});
    const deps = {app, readMovieFolders: () => current} as PlaylistActionDeps;
    return {file, fm, bind: () => bindPlaylistPage(file, deps), change: (next: MediaFolderRevision) => {current = next;}};
}

describe('TV playlist page binding', () => {
    it.each(['Library/TV', 'Series'])('pins the selected TV folder and revision for %s', async path => {
        const s = await setup(path), page = s.bind();
        expect(editablePlaylist(page, 'add')).toBe(true);
        expect(editablePlaylist(page)).toBe(true);
        expect(editablePlaylist(page, 'complete')).toBe(true);
        s.change({revision: 2, selection: {version: 1, paths: {tv: 'Elsewhere'}}});
        expect(editablePlaylist(page, 'add')).toBe(false);
        expect(editablePlaylist(page)).toBe(false);
        expect(editablePlaylist(s.bind())).toBe(false);
        s.change({revision: 3, selection: {version: 1, paths: {tv: path}}});
        expect(editablePlaylist(bindPlaylistPage(s.file, page))).toBe(false);
        expect(editablePlaylist(s.bind())).toBe(true);
    });

    it('rejects wrong roles, stale stamps and a changed file path', async () => {
        const s = await setup('Series');
        const page = s.bind();
        s.file.stat.mtime++;
        expect(editablePlaylist(page, 'add')).toBe(false);
        s.fm['Media Type'] = 'Movie';
        expect(editablePlaylist(s.bind())).toBe(false);
        s.fm['Media Type'] = 'TV';
        const rebound = s.bind();
        expect(editablePlaylist(rebound)).toBe(true);
        s.file.path = 'Series/Playlists/Moved.md';
        expect(editablePlaylist(rebound)).toBe(false);
    });
});
