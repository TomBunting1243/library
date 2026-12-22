import {readFileSync} from 'node:fs';
import type {TFile} from 'obsidian';
import {describe, expect, it} from 'vitest';
import {parseLibraryProtocol} from '../src/library-protocol';
import {withItemsOrder} from '../src/playlist-model';
import movieClasses from '../vendor/add-media/MovieGeneratorClasses.js';

describe('standalone playlist links', () => {
    it('still opens quick links in previously generated playlist rows', () => {
        const path = 'My Movies/東京 Café ++ #1 & 80% = %23 #2.md';
        const encoded = 'My%20Movies/東京%20Café%20%2B%2B%20%231%20%26%2080%25%20%3D%20%2523%20%232.md';
        expect(parseLibraryProtocol('obsidian://jack-library?do=quick&file=' + encoded, 'Alternate'))
            .toEqual({action: 'quick', path, prepareOnly: true});
    });
    it.each(['movie', 'series', 'game'])('refreshes %s links without altering personal writing or adding commands', mediaKind => {
        const title = 'Café + 東京 #2';
        const file = {path: 'Custom/' + mediaKind + '/' + title + '.md', basename: title} as TFile;
        const original = withItemsOrder('## Personal\nKeep me\n', [{path: 'Old.md', basename: 'Old'} as TFile]);
        const body = withItemsOrder(original, [file]);
        expect(body).not.toMatch(/templater-obsidian|note-toolbar|quickadd|vault=|\[\[Old/u);
        expect(body).toContain('## Personal\nKeep me\n');
        expect(body).toContain('[[Custom/' + mediaKind + '/' + title + '|' + title + ']]');
        const url = mediaKind === 'game' ? 'obsidian://jack-library?do=search&q=' + encodeURIComponent(title)
            : 'obsidian://jack-library?do=add&url=https://www.themoviedb.org/' + (mediaKind === 'series' ? 'tv' : 'movie') + '/321';
        expect(parseLibraryProtocol(url)).toMatchObject(mediaKind === 'game'
            ? {action: 'search', query: title}
            : {action: 'add', link: {medium: mediaKind === 'series' ? 'tv' : 'movie', id: '321'}});
    });
    it('keeps the selected viewing source and literal place without guessing from its name', async () => {
        const file = {path: 'Movies/Film.md'};
        const tp = {user: {MovieReviewUtils: () => ({}), MovieLibraryUtils: () => ({
            replaceExistingMovie: (_file: unknown, payload: unknown) => payload,
        })}, obsidian: {Modal: class {}}};
        const {writeExisting} = movieClasses({}, tp);
        for (const [viewingMode, place] of [
            ['Plex', 'Plex'], ['Plex', 'Example Streaming Service'], ['Plex', '[[Example Streaming Service]]'],
            ['Plex', '[[Private/Example Streaming Service|Plex]]'], ['Theater', 'Cinema Streaming Service'],
            ['Theater', '[[Cinema|Cinema]]'], ['Streaming', 'Netflix'],
        ]) {
            const finish = {viewingMode, theater: [place]};
            expect(await writeExisting({file}, 'Completed', finish, {playlistLinks: []}, {scopedExisting: {file}}, false))
                .toMatchObject(finish);
        }
    });
    it('keeps retired playlist writers and remote snapshot helpers out of the runtime registry', () => {
        const registry = readFileSync('vendor/add-media/index.js', 'utf8');
        expect(registry).not.toMatch(/MediaSyncUtils|EditorialGroupUtils/);
        expect(readFileSync('vendor/add-media/MovieGeneratorClasses.js', 'utf8'))
            .not.toMatch(/movie_actions|obsidian:\/\/|createNewMoviePlaylistNote/);
    });
});
