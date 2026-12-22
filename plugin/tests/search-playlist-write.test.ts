import {expect, it, vi} from 'vitest';
import {MarkdownView, type App, type TFile, type TFolder} from 'obsidian';
import {prepareSearchPlaylist, type SnapshotSource} from '../src/search-playlist-write';
import {currentItemsOrder, isPlaylistMember, playlistFolder} from '../src/playlist-model';
import {splitMediaFrontmatter} from '../src/media-frontmatter';

function fixture(medium: SnapshotSource['medium'] = 'movie') {
    const folder = {path: 'My Shelf', children: []} as unknown as TFolder;
    const folders = new Map([[folder.path, folder]]);
    const disk = new Map<TFile, string>(), leaves: {view: MarkdownView}[] = [];
    const get = (path: string) => [...disk.keys()].find(f => f.path === path);
    const add = (path: string, bytes: string) => {
        const name = path.split('/').pop()!, parent = folders.get(path.slice(0, path.lastIndexOf('/')))!;
        const file = {name, basename: name.slice(0, -3), path, parent, extension: 'md'} as TFile;
        disk.set(file, bytes);
        parent.children.push(file);
        return file;
    };
    const process = vi.fn((file: TFile, edit: (text: string) => string) => {
        const next = edit(disk.get(file)!);
        disk.set(file, next);
        return next;
    });
    const app = {
        vault: {
            getFileByPath: get, getAbstractFileByPath: get, getFolderByPath: (path: string) => folders.get(path),
            getMarkdownFiles: () => [...disk.keys()], process, create: add,
            createFolder(path: string) {
                const result = {path, children: [], parent: folder} as unknown as TFolder;
                folders.set(path, result);
                return result;
            },
            readBinary: (file: TFile) => new TextEncoder().encode(disk.get(file)).buffer,
        },
        fileManager: {trashFile(file: TFile) {
            file.parent!.children.splice(file.parent!.children.indexOf(file), 1);
            return disk.delete(file);
        }},
        workspace: {getLeavesOfType: () => leaves},
        metadataCache: {
            getFileCache: (file: TFile) => ({frontmatter: splitMediaFrontmatter(disk.get(file)!).fm}),
            getFirstLinkpathDest: (path: string) => get(path + '.md'),
        },
    } as unknown as App;
    const text = '\uFEFF---\r\nType: ' + medium + '\r\nStatus: Queue\r\nPlaylists: ["[[Lost]]", "[[Lost]]"] # old\r\nCustom: "leave" # here\r\n---\r\n## Notes\r\nMy draft';
    const files = ['Zulu', 'Alpha'].map(name => add(folder.path + '/' + name + '.md', text));
    const revision = {revision: 1, selection: {version: 1, paths: {[medium]: folder.path}}};
    const source: SnapshotSource = {app, files, medium, read: () => revision, current: () => true, active: () => true};
    return {disk, add, app, text, source, files, revision, process, leaves};
}

it.each(['movie', 'game', 'book', 'tv'] as const)('saves selected %s membership and order, then restores exact bytes', async medium => {
    const {app, source, disk, files, text} = fixture(medium);
    let current = true;
    source.current = () => current;
    const plan = await prepareSearchPlaylist(source);
    const folder = 'My Shelf/Playlists';
    expect(plan.destination('Weekend')).toBe(folder + '/Weekend.md');
    const progress = vi.fn();
    const {file, undo} = await plan.create('Weekend', progress);
    expect(progress.mock.calls).toEqual([[1, 2], [2, 2]]);
    const list = disk.get(file)!;
    expect(splitMediaFrontmatter(list).fm['Playlist Source Folder']).toBe('My Shelf');
    expect(currentItemsOrder(app, file, list).map(row => row.file)).toEqual(files);
    if (medium === 'tv') expect(splitMediaFrontmatter(list).fm).not.toHaveProperty('Shows Count');
    expect(Object.keys(splitMediaFrontmatter(list).fm).filter(key => key === 'tags' || key.startsWith('plex_'))).toEqual([]);
    for (const title of files) {
        const bytes = disk.get(title)!;
        expect(splitMediaFrontmatter(bytes).fm.Playlists).toEqual(['[[Lost]]', '[[Lost]]', '[[' + folder + '/Weekend|Weekend]]']);
        expect(bytes).toContain('# old');
        expect(bytes).toContain(text.slice(text.indexOf('Custom')));
        expect(bytes).not.toMatch(/(?<!\r)\n/u);
        expect(isPlaylistMember(app, file, title, playlistFolder(app, medium, source.read))).toBe(true);
    }
    current = false;
    await undo();
    expect([...disk.values()]).toEqual([text, text]);
});

it.each(['editor', 'disk', 'scope', 'identity', 'prior link', 'collision'] as const)('refuses stale %s before writing', async problem => {
    const {source, files, disk, revision, process, add, leaves} = fixture();
    const plan = await prepareSearchPlaylist(source);
    if (problem === 'scope') revision.revision++;
    if (problem === 'identity') files[1].path += '.md';
    if (problem === 'disk') disk.set(files[1], 'new');
    if (problem === 'editor') leaves.push({view: Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, {file: files[1], getMode: () => 'source', editor: {getValue: () => 'unsaved'}})});
    if (problem === 'prior link') add('My Shelf/Third.md', '---\nType: movie\nPlaylists: "[[Weekend]]"\n---\n');
    if (problem === 'collision') add('My Shelf/Weekend.md', 'other').path = plan.destination('Weekend');
    const before = [...disk];
    await expect(plan.create('Weekend')).rejects.toThrow();
    expect(process).not.toHaveBeenCalled();
    expect([...disk]).toEqual(before);
});

it('refuses malformed and private titles, unsafe names and out-of-scope roles', async () => {
    const {source, files, disk} = fixture();
    const plan = await prepareSearchPlaylist(source);
    for (const name of ['New/Name', 'RESUME_SESSION', 'Part#1', '../x']) expect(() => plan.destination(name)).toThrow();
    disk.set(files[1], '---\nType: game\n---\n');
    await expect(prepareSearchPlaylist(source)).rejects.toThrow();
    files[1].path = 'My Shelf/RESUME_SESSION.md';
    await expect(prepareSearchPlaylist(source)).rejects.toThrow();
});

it('compensates a failed second edit and leaves no playlist', async () => {
    const {source, process, disk, text} = fixture();
    const edit = process.getMockImplementation()!;
    process.mockImplementationOnce(edit).mockImplementationOnce(() => {throw Error('failure');});
    await expect((await prepareSearchPlaylist(source)).create('Weekend')).rejects.toThrow();
    expect([...disk.values()]).toEqual([text, text]);
});

it('does not discard a newer edit during recovery', async () => {
    const {source, disk, files} = fixture();
    let current = true;
    source.current = () => current;
    await expect((await prepareSearchPlaylist(source)).create('Weekend', () => {
        current = false;
        disk.set(files[0], 'newer');
    })).rejects.toMatchObject({hasPartialWrites: true});
    expect(disk.get(files[0])).toBe('newer');
    expect(disk.size).toBe(3);
});

it.each(['title', 'list', 'extra member'])('preflights every Undo participant before restoring any title (%s)', async change => {
    const {source, disk, files, process, add} = fixture();
    const {file, undo} = await (await prepareSearchPlaylist(source)).create('Weekend');
    if (change === 'extra member') add('My Shelf/Third.md', disk.get(files[1])!);
    else disk.set(change === 'title' ? files[1] : file, 'newer');
    await expect(undo()).rejects.toThrow();
    expect(process).toHaveBeenCalledTimes(2);
    expect(disk.has(file)).toBe(true);
});

it('keeps TV Collections and refuses links already pointing at the chosen collection', async () => {
    const {source, disk, files, text} = fixture('tv');
    const original = text.replace('Status:', 'Collections: ["[[Weekend]]"] # legacy\r\nStatus:');
    disk.set(files[0], original);
    const plan = await prepareSearchPlaylist(source);
    await expect(plan.create('Weekend')).rejects.toMatchObject({nameConflict: true});
    const {undo} = await plan.create('Other');
    expect(disk.get(files[0])).toContain('Collections: ["[[Weekend]]"] # legacy');
    await undo();
    expect(disk.get(files[0])).toEqual(original);
});

it('compensates acknowledged edits after cancellation and prevents concurrent submissions', async () => {
    const {source, disk, text} = fixture();
    let current = true;
    source.current = () => current;
    const plan = await prepareSearchPlaylist(source);
    const task = plan.create('Weekend', () => {current = false;});
    await expect(plan.create('Second')).rejects.toThrow();
    await expect(task).rejects.toThrow();
    expect([...disk.values()]).toEqual([text, text]);
});

it('restores the playlist memberships if Trash fails and allows retry', async () => {
    const {source, disk, app, text} = fixture();
    const {undo} = await (await prepareSearchPlaylist(source)).create('Weekend');
    const saved = [...disk.values()];
    vi.spyOn(app.fileManager, 'trashFile').mockRejectedValueOnce(Error('failure'));
    await expect(undo()).rejects.toThrow();
    expect([...disk.values()]).toEqual(saved);
    await undo();
    expect([...disk.values()]).toEqual([text, text]);
});

it('identifies the new playlist and only verified Books while metadata is pending across 45 edits', async () => {
    const {source, add, text, disk} = fixture('book');
    const files = Array.from({length: 45}, (_, i) => add('My Shelf/Harbor Stories ' + (45 - i) + '.md', text));
    const path = 'My Shelf/Playlists/Harbor stories.md';
    const seen = new Set<TFile>();
    const plan = await prepareSearchPlaylist({...source, files, current(writing, created, verified) {
        if (created) seen.add(created);
        const changed = files.filter(file => disk.get(file) !== text);
        if (Boolean(writing) !== Boolean(changed.length) || (verified?.size ?? 0) !== changed.length
            || changed.some(file => !verified?.has(file))) return false;
        return created === [...disk.keys()].find(file => file.path === path);
    }});
    const {file, undo} = await plan.create('Harbor stories');
    expect([...seen]).toEqual([file]);
    expect(currentItemsOrder(source.app, file, disk.get(file)!).map(row => row.file)).toEqual(files);
    await undo();
    expect([...disk.values()]).toEqual(Array(47).fill(text));
});

it('requires the preselected TV show bytes at review and again before creating the playlist', async () => {
    const {source, files, text, disk} = fixture('tv');
    const show = files[0], expected = new Map([[show, text]]);
    const prepare = () => prepareSearchPlaylist({...source, files: [show], expected});
    disk.set(show, text + 'new draft');
    await expect(prepare()).rejects.toThrow();
    disk.set(show, text);
    const reviewed = await prepare();
    disk.set(show, text + 'second draft');
    await expect(reviewed.create('Evening')).rejects.toThrow();
    expect(disk.size).toBe(2);
    disk.set(show, text);
    const {file, undo} = await (await prepare()).create('Evening');
    expect(file.path).toBe('My Shelf/Playlists/Evening.md');
    expect(splitMediaFrontmatter(disk.get(file)!).fm).not.toHaveProperty('Shows Count');
    expect(disk.get(files[1])).toBe(text);
    await undo();
    expect([...disk.values()]).toEqual([text, text]);
});

it('reports the stopped title and search refusal without disclosing storage exceptions', async () => {
    const {source, disk, text, process} = fixture('book');
    const plan = await prepareSearchPlaylist({...source, current: writing => !writing, failureReason: () => 'The filter changed.'});
    await expect(plan.create('Weekend')).rejects.toThrow('The filter changed. Stopped at title 2 of 2.');
    expect([...disk.values()]).toEqual([text, text]);
    process.mockImplementationOnce(() => {throw Error('Another title private content');});
    await expect((await prepareSearchPlaylist(source)).create('Weekend')).rejects.toThrow(/^Could not verify every note/u);
});

it('reports a title-only storage failure without referring to search', async () => {
    const {source, files: [title], text, disk, process} = fixture('book');
    const selected = {...source, files: [title], expected: new Map([[title, text]])};
    await expect(prepareSearchPlaylist({...selected, current: () => false})).rejects
        .toThrow(/^This title or its folder changed\. Reopen Add to playlist\./u);
    const plan = await prepareSearchPlaylist(selected);
    process.mockImplementationOnce(() => {throw Error('Private storage detail');});
    await expect(plan.create('Weekend')).rejects
        .toThrow(/^Couldn’t confirm the change\. Check the title and playlist notes before trying again\.$/u);
    expect([...disk.values()]).toEqual([text, text]);
});

it('refuses a case-insensitive basename collision even after TV review', async () => {
    const {app, source, add, disk, process} = fixture('tv');
    const review = await prepareSearchPlaylist(source);
    expect(review.destination('Weekend')).toBe('My Shelf/Playlists/Weekend.md');
    await app.vault.createFolder('My Shelf/Playlists');
    add('My Shelf/Playlists/WEEKEND.md', '---\nType: Collection\n---\n');
    const before = new Map(disk);
    expect(() => review.destination('Weekend')).toThrow(/already in use/u);
    await expect(review.create('Weekend')).rejects.toThrow(/already in use/u);
    expect(process).not.toHaveBeenCalled();
    expect(disk).toEqual(before);
});
