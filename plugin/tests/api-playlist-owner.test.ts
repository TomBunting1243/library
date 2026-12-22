import {expect, it} from 'vitest';
import {MOVIE_PREVIEW_ROOT} from '../src/movie-writer';
import {createApi} from '../src/api';
import type {LibraryIndex} from '../src/lens-index';
import {ModuleLoader} from '../src/module-loader';
import {DEFAULT_SETTINGS} from '../src/settings';
import type {TemplaterCompat} from '../src/templater-compat';
import {createMockApp} from './obsidian-mock';

async function setup(active = () => true) {
    const h = createMockApp();
    const bridge = createApi(h.app, new ModuleLoader(h.app), {on: () => () => {}} as unknown as LibraryIndex,
        {} as TemplaterCompat, () => DEFAULT_SETTINGS, undefined, {active, has: () => false, run: () => undefined});
    return {...h, ...bridge, helpers: bridge.api.pageHelpers};
}

it('opens the original playlist from an old preview only while ownership is current', async () => {
    let active = true;
    const {addFile, helpers, dispose, writes, opened, published} = await setup(() => active);
    const source = addFile('Library/Movies/Playlists/One.md', 'test');
    const from = addFile(MOVIE_PREVIEW_ROOT + '/Preview.md', 'preview');
    try {
        expect(published).not.toHaveProperty('require');
        expect(helpers).not.toHaveProperty('ensurePreview');
        await helpers.open(source as never, from as never, {guard: () => false});
        expect(opened).toEqual([]);
        await helpers.open(source as never, from as never);
        expect(opened.map(row => row.file.path)).toEqual([source.path]);
        active = false;
        await helpers.open(source as never, from as never);
        expect(opened).toHaveLength(1);
        expect(writes).toEqual([]);
    } finally {dispose();}
});
