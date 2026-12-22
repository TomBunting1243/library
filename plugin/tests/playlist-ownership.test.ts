import {describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp} from './obsidian-mock';
import {checkListItems} from '../src/list-add-playlists';
import {playlistCopyFiles, playlistOrderFromText, playlistState, withItemsOrder} from '../src/playlist-model';

function library() {
    const mock = createMockApp(), {app} = mock;
    const fields = new Map<TFile, Record<string, unknown>>(), resolvedLinks: Record<string, Record<string, number>> = {};
    function note(path: string, fm: Record<string, unknown>) {
        const file = mock.addFile(path, '') as unknown as TFile;
        fields.set(file, fm);
        return file;
    }
    const list = note('Library/Movies/Playlists/Plan.md', {Type: 'Playlist'});
    const listed = note('Library/Movies/Retained.md', {Type: 'movie'});
    const before = '---\nType: Playlist\n---\n## Items\n\n1. [[Retained|Keep this alias]]\n';
    const link = '[[Library/Movies/Playlists/Plan.md|On deck]]';
    function backlink(path: string, fm: Record<string, unknown>) {
        const file = note(path, fm);
        resolvedLinks[path] = {[list.path]: 1};
        return file;
    }
    const member = backlink('Library/Movies/Member.md', {Type: 'movie', Playlists: ['  [[Plan|Upcoming]]  ', '[[Other]]']});
    const getFileCache = vi.fn((file: TFile) => file !== list ? {frontmatter: fields.get(file)} : {
        frontmatter: fields.get(file),
        headings: [{level: 2, heading: 'Items', position: {start: {line: 3}}}],
        sections: [{type: 'list', position: {start: {line: 5}, end: {line: 5}}}],
        links: [{link: listed.path, position: {start: {line: 5, offset: 50}}}],
    });
    Object.assign(mock.raw.metadataCache, {resolvedLinks, getFileCache});
    return {app, list, listed, link, member, fields, before, backlink, note, getFileCache};
}

describe('playlist order requires intentional membership', () => {
    it('retains an Items-only alias but excludes prose, rank-only, wrong target, role and root backlinks', () => {
        const s = library();
        s.note('Other/Plan.md', {Type: 'Playlist'});
        s.backlink('Library/Movies/Prose.md', {Type: 'movie', 'Playlist Order - Plan': 1});
        s.backlink('Library/Movies/Wrong.md', {Type: 'movie', Playlists: '[[Other/Plan|Plan]]'});
        for (const [title, extra] of Object.entries({
            Conflict: {type: 'book'}, Preview: {jack_preview_of: 'Title'}, Season: {Show: '[[Show]]', Season: 2},
            Series: {Series: true}, List: {'Playlist Kind': 'Work'}, Retyped: {Type: 'book'}, Broken: {type: 1},
        })) s.backlink('Library/Movies/' + title + '.md', {Type: 'movie', Playlists: s.link, ...extra});
        const outside = s.backlink('Other/Member.md', {Type: 'movie', Playlists: s.link});
        s.backlink('Library/Movies/Sub/Member.md', {Type: 'movie', Playlists: s.link});
        const state = playlistState(s.app, s.list);
        expect(state.entries.map(row => row.file.path)).toEqual([s.member.path]);
        expect(playlistCopyFiles(s.app, state)).toEqual([s.member]);
        expect(playlistOrderFromText(s.app, state, s.before)).toEqual([s.listed, s.member]);
        expect(s.getFileCache).not.toHaveBeenCalledWith(outside);
    });

    it('requires a live affirmative member even for a perfectly resolving generated link', () => {
        const s = library();
        const valid = s.backlink('Library/Movies/Other.md', {Type: 'Movie', Playlists: s.link});
        const check = (file: TFile) => checkListItems(s.app, s.list, withItemsOrder('', [file]), [file]);
        expect(() => check(valid)).not.toThrow();
        for (const decoy of [
            s.backlink('Elsewhere/Other.md', {Type: 'movie', Playlists: s.link}),
            s.backlink('Library/Movies/Aside.md', {Type: 'movie'}),
            s.backlink('Library/Movies/Conflicted.md', {Type: 'movie', type: 'game', Playlists: s.link}),
        ]) expect(() => check(decoy)).toThrow(/Items|member/iu);
    });

    it('keeps intentionally mixed titles in their own roots and honors a declared medium', () => {
        const s = library();
        const book = s.backlink('Library/Books/Poetry/Anthology.md', {Type: 'Book', Playlists: s.link});
        const series = s.backlink('Library/TV/Show/Show.md', {Type: 'TV', Series: true, Playlists: s.link});
        const game = s.backlink('Library/Video Games/Game.md', {Type: 'Game', Playlists: s.link});
        const members = () => playlistState(s.app, s.list).entries.map(entry => entry.file);
        expect(members()).toEqual([book, game, s.member, series]);
        s.fields.get(s.list)!['Media Type'] = 'Movie';
        expect(members()).toEqual([s.member]);
        s.fields.set(s.member, {type: 'movie', Playlists: s.link});
        expect(members()).toEqual([s.member]);
    });

    it('does not promote an old cached entry after removal or replacement', () => {
        const s = library(), state = playlistState(s.app, s.list);
        expect(state.entries.map(entry => entry.file)).toEqual([s.member]);
        s.fields.get(s.member)!.Playlists = [];
        expect(playlistOrderFromText(s.app, state, s.before)).toEqual([s.listed]);
        expect(playlistCopyFiles(s.app, state)).toEqual([]);
        s.fields.get(s.member)!.Playlists = s.link;
        s.note(s.member.path, {Type: 'movie', Playlists: s.link});
        expect(playlistCopyFiles(s.app, state)).toEqual([]);
    });
});

describe('playlist title folders', () => {
    it.each(['implicit', 'selected', 'custom'])('recognizes eligible Games in the %s folder', async selection => {
        const s = library(), path = selection === 'custom' ? 'Games' : 'Library/Video Games';
        const folder = await s.app.vault.createFolder(path);
        Object.assign(s.app.vault, {getFolderByPath: (name: string) => name === path ? folder : null});
        const scope = selection === 'implicit' ? undefined : {medium: 'game' as const, path, folder};
        s.fields.get(s.list)!['Media Type'] = 'Game';
        const game = s.backlink(path + '/Game.md', {type: 'Video Game', status: 'Completed', Playlists: [s.link]});
        const inferred = s.backlink(path + '/Inferred.md', {Status: 'Queue', 'IGDB ID': 123, Playlists: s.link});
        for (const [name, fields] of Object.entries({
            StatusOnly: {}, InvalidId: {'IGDB ID': 0}, UnknownStatus: {'IGDB ID': 123, Status: 'Other'},
            Preview: {jack_preview_of: 'Elsewhere'}, Conflict: {Type: 'Video Game', type: 'Movie'},
            List: {'Playlist Kind': 'Explicit'}, Series: {Series: true}, Episode: {Episode: 2},
            Other: {Type: 'Article'}, Missing: {Type: 'Video Game', Status: undefined},
            'Folder/Nested': {Type: 'Video Game'}, Wrong: {Playlists: '[[Another]]'},
        })) s.backlink(path + '/' + name + '.md', {Status: 'Queue', Playlists: s.link, ...fields});
        const state = playlistState(s.app, s.list, scope);
        expect(state.entries.map(entry => entry.file)).toEqual(selection === 'custom' ? [game] : [game, inferred]);
        expect(state.done).toBe(1);
        expect(state.next).toBe(selection === 'custom' ? null : inferred);
        expect(playlistState(s.app, s.list, null).entries).toEqual([]);
    });

    it.each(['Library/TV', 'Shows'])('counts only linked shows under %s', async path => {
        const s = library(), folder = await s.app.vault.createFolder(path);
        const nested = await s.app.vault.createFolder(path + '/Series');
        Object.assign(s.app.vault, {getFolderByPath: (name: string) => [folder, nested].find(item => item.path === name) ?? null});
        s.fields.get(s.list)!['Media Type'] = 'TV';
        const show = s.backlink(nested.path + '/Show.md', {Type: 'TV', Playlists: [s.link]});
        for (const [name, fields] of Object.entries({
            'Show (Season 1)': {}, 'Show - S02E04 - Episode': {}, Season: {Season: 0}, Tagged: {tags: ['#TV/Season']},
            Episode: {'Episode Number': 1}, Code: {Code: 'S01E02'}, Other: {Type: 'Book', Series: true},
            Wrong: {Playlists: '[[Elsewhere]]'}, Legacy: {Playlists: [], Collections: [s.link]}, Prose: {Playlists: []},
        })) s.backlink(nested.path + '/' + name + '.md', {Type: 'TV', Playlists: [s.link], ...fields});
        s.backlink(path + '/Playlists/Hidden.md', {Type: 'TV', Playlists: [s.link]});
        const state = playlistState(s.app, s.list, {medium: 'tv', path, folder});
        expect(state.entries.map(entry => entry.file)).toEqual([show]);
        expect(playlistState(s.app, s.list).total).toBe(path === 'Library/TV' ? 1 : 0);
    });
});
