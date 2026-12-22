import type {TAbstractFile, TFolder} from 'obsidian';
import {describe, expect, it, vi} from 'vitest';
import {createMediaFolder} from '../src/media-folder-create';
import {TFile as MockFile, TFolder as MockFolder} from './obsidian-mock';

function fakeVault(configDir = '.obsidian') {
    const root = new MockFolder('/') as unknown as TFolder;
    const entries = new Map<string, TAbstractFile>();
    const getFolderByPath = (path: string): TFolder | null => {
        const entry = entries.get(path);
        return entry instanceof MockFolder ? entry as unknown as TFolder : null;
    };
    const addFolder = (path: string): TFolder => {
        const slash = path.lastIndexOf('/');
        const parent = slash === -1 ? root : getFolderByPath(path.slice(0, slash));
        const folder = Object.assign(new MockFolder(path), {parent}) as unknown as TFolder;
        entries.set(path, folder);
        return folder;
    };
    const addFile = (path: string) => entries.set(path, new MockFile(path) as unknown as TAbstractFile);
    const vault = {
        configDir,
        getRoot: () => root,
        getFolderByPath,
        getAllLoadedFiles: vi.fn(() => Array.from(entries.values())),
        createFolder: vi.fn(async (path: string) => addFolder(path)),
    };
    return {vault, entries, root, addFolder, addFile};
}

function request(folder: TFolder, name: string, paths: Parameters<typeof createMediaFolder>[1]['paths'] = {}) {
    return {parent: {folder, path: folder.path}, name, medium: 'tv' as const, paths};
}

describe('explicit media folder creation', () => {
    it('creates one top-level child in an empty vault when submitted', async () => {
        const {vault, entries, root} = fakeVault();
        const selection = request(root, 'TV');
        expect(entries.size).toBe(0);
        const result = await createMediaFolder(vault, selection);
        expect(vault.createFolder).toHaveBeenCalledExactlyOnceWith('TV');
        expect(result).toEqual({folder: entries.get('TV')});
        expect([...entries.keys()]).toEqual(['TV']);
    });

    it('preserves spelling and leaves settings and the folder inventory independent', async () => {
        const {vault, addFolder} = fakeVault();
        const cinema = addFolder('Cinema');
        const saved = Object.freeze({movie: 'Films', tv: 'Old TV'});
        const name = 'Te\u0301le\u0301vision 📺';
        const path = `Cinema/${name}`;
        const result = await createMediaFolder(vault, request(cinema, name, saved));
        const created = vault.getFolderByPath(path);
        expect(vault.createFolder).toHaveBeenCalledExactlyOnceWith(path);
        expect(created?.path).toBe(path);
        expect(result).toEqual({folder: created});
        expect(saved).toEqual({movie: 'Films', tv: 'Old TV'});
    });

    it.each(['', '/', 'TV/Archive', 'TV\\Archive', '..', '.hidden', 'TV.', ' TV', 'TV ', 'NUL.txt', 'com9', 'TV?', 'A\u0000B', 'é'.repeat(128)])(
        'refuses invalid child name %j',
        async name => {
            const {vault, root} = fakeVault();
            expect(await createMediaFolder(vault, request(root, name))).toEqual({problem: 'invalid'});
            expect(vault.createFolder).not.toHaveBeenCalled();
        },
    );

    it('accepts a component at the 255-byte UTF-8 limit', async () => {
        const {vault, root} = fakeVault();
        const name = 'é'.repeat(127) + 'A';
        const result = await createMediaFolder(vault, request(root, name));
        expect(result).toEqual({folder: vault.getFolderByPath(name)});
        expect(vault.createFolder).toHaveBeenCalledExactlyOnceWith(name);
    });

    it.each([
        ['Cinema/Films', 'Films', 'folder-exists'],
        ['Cinema/Films', 'films', 'folder-exists'],
        ['Cinema/Café', 'Cafe\u0301', 'folder-exists'],
        ['Cinema/CATALOGUE.md', 'Catalogue.md', 'file-exists'],
    ] as const)('refuses existing %s when asked for %s', async (occupied, name, problem) => {
        const {vault, addFolder, addFile} = fakeVault();
        const cinema = addFolder('Cinema');
        if (problem === 'folder-exists') addFolder(occupied);
        else addFile(occupied);
        expect(await createMediaFolder(vault, request(cinema, name))).toEqual({problem});
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it.each(['deleted', 'replaced', 'renamed'] as const)('refuses a %s parent from the chooser', async change => {
        const {vault, entries, addFolder} = fakeVault();
        const cinema = addFolder('Cinema');
        const selection = request(cinema, 'TV');
        if (change === 'deleted') entries.delete('Cinema');
        if (change === 'replaced') addFolder('Cinema');
        if (change === 'renamed') cinema.path = 'cinema';
        expect(await createMediaFolder(vault, selection)).toEqual({problem: 'parent-unavailable'});
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('rechecks parent identity after reading the occupancy inventory', async () => {
        const {vault, entries, addFolder} = fakeVault();
        const selection = request(addFolder('Cinema'), 'TV');
        vault.getAllLoadedFiles.mockImplementationOnce(() => {
            const loaded = [...entries.values()];
            addFolder('Cinema');
            return loaded;
        });
        expect(await createMediaFolder(vault, selection)).toEqual({problem: 'parent-unavailable'});
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('refuses an ambiguous ancestor in the loaded inventory', async () => {
        const {vault, addFolder} = fakeVault();
        addFolder('Café');
        const cinema = addFolder('Café/Cinema');
        addFolder('CAFE\u0301');
        expect(await createMediaFolder(vault, request(cinema, 'TV'))).toEqual({problem: 'parent-unavailable'});
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('protects the configured path and rejects hidden parents', async () => {
        const {vault, root, addFolder} = fakeVault('Vault settings');
        const config = addFolder('VAULT SETTINGS');
        expect(await createMediaFolder(vault, request(config, 'TV'))).toEqual({problem: 'protected'});
        expect(await createMediaFolder(vault, request(root, 'vault SETTINGS'))).toEqual({problem: 'protected'});
        for (const path of ['.hidden', '.obsidian']) {
            expect(await createMediaFolder(vault, request(addFolder(path), 'TV'))).toEqual({problem: 'parent-unavailable'});
        }
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('protects the default configuration folder when configured there', async () => {
        const {vault, addFolder} = fakeVault();
        const config = addFolder('.obsidian');
        expect(await createMediaFolder(vault, request(config, 'TV'))).toEqual({problem: 'protected'});
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('protects a destination that would contain a nested configuration directory', async () => {
        const {vault, root} = fakeVault('Media/Vault settings');
        expect(await createMediaFolder(vault, request(root, 'media'))).toEqual({problem: 'protected'});
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it.each([
        ['CINE\u0301MA', 'TV'],
        ['Cinéma/TV', 'TV'],
        ['Cinéma/TV/Archive', 'TV'],
    ])('refuses a destination overlapping another medium at %s', async (movie, name) => {
        const {vault, addFolder} = fakeVault();
        const cinema = addFolder('Cinéma');
        expect(await createMediaFolder(vault, request(cinema, name, {movie}))).toEqual({problem: 'overlap', medium: 'movie'});
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('allows a replacement within the same medium and distinct sibling path prefixes', async () => {
        const {vault, addFolder} = fakeVault();
        const cinema = addFolder('Cinema');
        const result = await createMediaFolder(vault, request(cinema, 'TV Archive', {movie: 'Cinema/TV', tv: 'Cinema'}));
        expect(result).toEqual({folder: vault.getFolderByPath('Cinema/TV Archive')});
        expect(vault.createFolder).toHaveBeenCalledExactlyOnceWith('Cinema/TV Archive');
    });

    it('makes one call while an equivalent submission is pending and refuses an occupied retry', async () => {
        const {vault, root, addFolder} = fakeVault();
        let finish!: (folder: TFolder) => void;
        vault.createFolder.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
        const first = createMediaFolder(vault, request(root, 'Café'));
        const repeat = request(root, 'CAFE\u0301');
        expect(await createMediaFolder(vault, repeat)).toEqual({problem: 'pending'});
        const created = addFolder('Café');
        finish(created);
        expect(await first).toEqual({folder: created});
        expect(await createMediaFolder(vault, repeat)).toEqual({problem: 'folder-exists'});
        expect(vault.createFolder).toHaveBeenCalledExactlyOnceWith('Café');
    });

    it('reports a rejected call as unconfirmed and permits a fresh submission if still empty', async () => {
        const {vault, root} = fakeVault();
        vault.createFolder.mockRejectedValueOnce(new Error('Adapter failed'));
        const selection = request(root, 'TV');
        expect(await createMediaFolder(vault, selection)).toEqual({problem: 'unconfirmed'});
        expect(await createMediaFolder(vault, selection)).toEqual({folder: vault.getFolderByPath('TV')});
        expect(vault.createFolder).toHaveBeenCalledTimes(2);
    });

    it('leaves a folder indexed after adapter rejection and refuses to adopt it on retry', async () => {
        const {vault, root, addFolder} = fakeVault();
        vault.createFolder.mockImplementationOnce(async path => {
            addFolder(path);
            throw new Error('Adapter failed after write');
        });
        const selection = request(root, 'TV');
        expect(await createMediaFolder(vault, selection)).toEqual({problem: 'unconfirmed'});
        expect(vault.getFolderByPath('TV')?.path).toBe('TV');
        expect(await createMediaFolder(vault, selection)).toEqual({problem: 'folder-exists'});
        expect(vault.createFolder).toHaveBeenCalledExactlyOnceWith('TV');
    });

    it('leaves a folder under unexpected spelling unselected', async () => {
        const {vault, root, addFolder} = fakeVault();
        vault.createFolder.mockImplementationOnce(async () => addFolder('Cafe\u0301'));
        expect(await createMediaFolder(vault, request(root, 'Café'))).toEqual({problem: 'unconfirmed'});
        expect(vault.getFolderByPath('Cafe\u0301')?.path).toBe('Cafe\u0301');
    });

    it('does not select a returned folder whose vault identity has already been replaced', async () => {
        const {vault, root, addFolder} = fakeVault();
        vault.createFolder.mockImplementationOnce(async path => {
            const created = addFolder(path);
            addFolder(path);
            return created;
        });
        expect(await createMediaFolder(vault, request(root, 'TV'))).toEqual({problem: 'unconfirmed'});
        expect(vault.getFolderByPath('TV')?.path).toBe('TV');
        expect(vault.createFolder).toHaveBeenCalledExactlyOnceWith('TV');
    });
});
