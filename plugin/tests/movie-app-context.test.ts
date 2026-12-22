import {afterEach, expect, it, vi} from 'vitest';
import {fixture, load} from './playlist-add-script-fixture';
import {installObsidianDom} from './obsidian-mock';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

function host(position: number) {
    const file = {path: 'Library/Movies/Test.md', extension: 'md', basename: 'Test'};
    const frontmatter = {Status: 'Queue', 'Queue Position': position, 'Quick Note': ''};
    const app = {
        vault: {getMarkdownFiles: () => [file]},
        metadataCache: {getFileCache: () => ({frontmatter})},
        fileManager: {processFrontMatter: vi.fn(async (_file: unknown, edit: (fm: typeof frontmatter) => void) => edit(frontmatter))},
    };
    return {app, file, frontmatter};
}

it.each([false, true])('keeps each movie helper and sheet on its own app (ambient conflict %s)', async conflict => {
    installObsidianDom();
    const f = fixture('movie', true);
    const other = host(101);
    vi.stubGlobal('app', conflict ? other.app : undefined);
    const factory = load('MovieLibraryUtils');
    const first = host(2), second = host(7);
    const a = factory(first.app, f.tp), b = factory(second.app, f.tp);
    expect(a.buildMovieLibraryIndex().entries[0].file).toBe(first.file);
    expect(b.getNextQueuePosition()).toBe(8);
    expect(a.assignQueuePosition({}, 'Queue')).toBe(3);
    await a.applyCapturedDetailsToExistingMovie(first.file, {quickNote: 'Test'});
    expect(first.frontmatter['Quick Note']).toBe('Test');
    expect(second.app.fileManager.processFrontMatter).not.toHaveBeenCalled();
    expect(other.app.fileManager.processFrontMatter).not.toHaveBeenCalled();
    const classes = vi.spyOn(f.tp.user, 'MovieGeneratorClasses');
    f.tp.user.MovieLibraryUtils = factory;
    await f.open();
    expect(classes.mock.calls[0]?.[0]).toBe(f.m.app);
});

it('refuses missing movie contexts even when an ambient app is available', async () => {
    const other = host(101);
    vi.stubGlobal('app', other.app);
    const factory = load('MovieLibraryUtils');
    expect(() => factory(undefined, {})).toThrow();
    expect(() => factory.getMovieLibraryFiles()).toThrow();
    expect(factory.isMovieDashboardPath('Library/Movies/Movies.md')).toBe(true);
    const open = vi.fn();
    expect(await load('movieAddLens')({}, {}, open)).toBeNull();
    expect(open).not.toHaveBeenCalled();
});

it('keeps the existing movie transaction on its original file and reviewed scope', async () => {
    const factory = load('MovieLibraryUtils');
    const {app, file} = host(2);
    const scopedExisting = factory.bindReplacement(app, () => true, {file, path: file.path});
    expect(Object.isFrozen(scopedExisting)).toBe(true);
    await expect(scopedExisting.replace({...file}, {}, {scopedExisting})).rejects.toThrow('invalid movie note');
    await expect(scopedExisting.replace(file, {}, {scopedExisting: {...scopedExisting}})).rejects.toThrow('invalid movie note');
});
