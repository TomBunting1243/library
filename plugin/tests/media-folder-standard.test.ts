import type {TAbstractFile, TFolder} from 'obsidian';
import {expect, it, vi} from 'vitest';
import {createMediaFolder, createStandardMediaFolder, planStandardMediaFolder} from '../src/media-folder-create';
import {LEGACY_MEDIA_FOLDERS, type MediaFolderSelection} from '../src/media-folders';
import {TFile as MockFile, TFolder as MockFolder} from './obsidian-mock';

function fixture() {
    const root = new MockFolder('/') as unknown as TFolder;
    const entries = new Map<string, TAbstractFile>();
    const getFolderByPath = (path: string) => {
        const entry = entries.get(path);
        return entry instanceof MockFolder ? entry as unknown as TFolder : null;
    };
    const add = (path: string) => {
        const parent = path.includes('/') ? getFolderByPath('Library') : root;
        const folder = Object.assign(new MockFolder(path), {parent}) as unknown as TFolder;
        entries.set(path, folder);
        return folder;
    };
    const vault = {
        configDir: '.obsidian', getRoot: () => root, getFolderByPath,
        getAllLoadedFiles: () => [...entries.values()],
        createFolder: vi.fn(async (path: string) => add(path)),
    };
    const plan = (medium: keyof typeof LEGACY_MEDIA_FOLDERS = 'movie', paths: MediaFolderSelection['paths'] = {}) => {
        const result = planStandardMediaFolder(vault, medium, paths);
        if ('problem' in result) throw Error(result.problem);
        return result;
    };
    return {vault, entries, add, plan};
}

const active = () => true;
const path = 'Library/Movies';

it.each(['movie', 'tv', 'game', 'book'] as const)('creates only the previewed standard %s folders', async medium => {
    const {vault, plan, entries} = fixture();
    const draft = Object.freeze({[medium]: 'Existing'});
    const target = LEGACY_MEDIA_FOLDERS[medium];
    const choice = plan(medium, draft);
    expect(choice.missing).toEqual(['Library', target]);
    expect(entries.size).toBe(0);
    expect(await createStandardMediaFolder(vault, choice, active)).toEqual({folder: entries.get(target)});
    expect([...entries.keys()]).toEqual(['Library', target]);
    const existing = plan(medium);
    expect(existing.missing).toEqual([]);
    expect(await createStandardMediaFolder(vault, existing, active)).toEqual({folder: entries.get(target)});
    expect(vault.createFolder).toHaveBeenCalledTimes(2);
});

it.each(['Library', 'library', 'Library/movies', path])('blocks a conflicting file at %s', name => {
    const {vault, entries, add} = fixture();
    if (name.includes('/')) add('Library');
    entries.set(name, new MockFile(name) as unknown as TAbstractFile);
    expect(planStandardMediaFolder(vault, 'movie', {})).toEqual({problem: 'unavailable'});
});

it('rejects configuration paths, alternate casing, missing ancestors and overlapping drafts', () => {
    const {vault, add} = fixture();
    expect(planStandardMediaFolder(vault, 'movie', {tv: 'library/movies/TV'})).toEqual({problem: 'overlap'});
    vault.configDir = 'LIBRARY/movies/Hidden';
    expect(planStandardMediaFolder(vault, 'movie', {})).toEqual({problem: 'unavailable'});
    vault.configDir = '.obsidian';
    add(path + '/Orphan');
    expect(planStandardMediaFolder(vault, 'movie', {})).toEqual({problem: 'unavailable'});
    add('library');
    add('Library');
    add(path);
    expect(planStandardMediaFolder(vault, 'movie', {})).toEqual({problem: 'unavailable'});
});

it.each(['parent appeared', 'parent replaced', 'child appeared', 'child replaced', 'config', 'dismissed'])('refuses when %s before confirmation', async change => {
    const {vault, plan, add} = fixture();
    if (change !== 'parent appeared') add('Library');
    if (change === 'child replaced') add(path);
    const choice = plan();
    if (change.startsWith('parent')) add('Library');
    if (change.startsWith('child')) add(path);
    if (change === 'config') vault.configDir = 'Library';
    expect(await createStandardMediaFolder(vault, choice, () => change !== 'dismissed')).toEqual({problem: 'changed'});
    expect(vault.createFolder).not.toHaveBeenCalled();
});

it('refuses forged plans, borrowed vaults and duplicate creates in either route', async () => {
    const {vault, plan, add} = fixture();
    const folder = add('Library');
    const choice = plan(), duplicate = plan();
    expect(choice.missing).toEqual([path]);
    expect(await createStandardMediaFolder(vault, {...choice, path: 'Other'}, active)).toEqual({problem: 'changed'});
    expect(await createStandardMediaFolder(fixture().vault, choice, active)).toEqual({problem: 'changed'});
    const creating = createStandardMediaFolder(vault, choice, active);
    const second = createStandardMediaFolder(vault, duplicate, active);
    const generic = createMediaFolder(vault, {parent: {folder, path: 'Library'}, name: 'Movies', medium: 'movie', paths: {}});
    expect(await second).toEqual({problem: 'pending'});
    expect(await generic).toEqual({problem: 'pending'});
    expect(await creating).toEqual({folder: vault.getFolderByPath(path)});
    expect(vault.createFolder).toHaveBeenCalledExactlyOnceWith(path);
});

it.each(['parent replaced', 'child appeared', 'dismissed', 'child failed'])('keeps Library and reports partial creation after %s', async change => {
    const {vault, plan, add} = fixture();
    let live = true;
    vault.createFolder.mockImplementationOnce(async name => {
        const made = add(name);
        if (change === 'parent replaced') add(name);
        if (change === 'child appeared') add(path);
        if (change === 'dismissed') live = false;
        return made;
    }).mockRejectedValueOnce(Error('failed'));
    expect(await createStandardMediaFolder(vault, plan(), () => live)).toEqual({problem: 'parent-created'});
    expect(vault.createFolder).toHaveBeenCalledTimes(change === 'child failed' ? 2 : 1);
    expect(vault.getFolderByPath('Library')).toBeTruthy();
    expect(plan().missing).toEqual(change === 'child appeared' ? [] : [path]);
});

it('does not adopt a replacement during child creation or delete the resulting folder', async () => {
    const {vault, plan, add} = fixture();
    add('Library');
    vault.createFolder.mockImplementationOnce(async name => {
        const original = add(name);
        add(name);
        return original;
    });
    expect(await createStandardMediaFolder(vault, plan(), active)).toEqual({problem: 'unconfirmed'});
    expect(plan().folder).toBe(vault.getFolderByPath(path));
});
