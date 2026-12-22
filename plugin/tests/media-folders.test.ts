import type {TFolder as ObsidianFolder} from 'obsidian';
import {describe, expect, it, vi} from 'vitest';
import {TFolder} from './obsidian-mock';
import {LEGACY_MEDIA_FOLDERS, resolveMediaFolders} from '../src/media-folders';
import {normalizeSettings, persistedSettings} from '../src/settings-model';

const roots = {movie: 'Media/Films', tv: 'Media/Films Archive', book: 'Shelves/Books 📚', game: 'Play/Games'};

function vault(paths: readonly string[], configDir = '.obsidian') {
    const folders = new Map(paths.map(path => [path, new TFolder(path)]));
    return {configDir, folders, getFolderByPath: vi.fn((path: string) => (folders.get(path) ?? null) as ObsidianFolder | null)};
}

describe('media folder settings', () => {
    it('uses the legacy folders in memory without saving an inferred selection', () => {
        const settings = normalizeSettings({hoverCards: false});
        const host = vault(Object.values(LEGACY_MEDIA_FOLDERS));
        expect(resolveMediaFolders(host, settings.mediaFolders).movie).toEqual({path: 'Library/Movies', folder: host.folders.get('Library/Movies')});
        expect(persistedSettings(settings)).not.toHaveProperty('mediaFolders');
    });

    it('round-trips explicit choices and keeps invalid or future choices visible without arbitrary fields', () => {
        const explicit = {version: 1, paths: roots};
        expect(persistedSettings(normalizeSettings({mediaFolders: explicit})).mediaFolders).toEqual(explicit);
        const bad = {version: 9, paths: {movie: 'Media//Films', tv: 42, other: 'foreign'}, unrelated: true};
        const repaired = persistedSettings(normalizeSettings({mediaFolders: bad})).mediaFolders;
        expect(repaired).toEqual({version: 9, paths: {movie: 'Media//Films'}});
        const host = vault(Object.values(LEGACY_MEDIA_FOLDERS));
        expect(resolveMediaFolders(host, repaired).movie).toEqual({path: 'Media//Films', problem: 'unsupported'});
        expect(resolveMediaFolders(host, normalizeSettings({mediaFolders: null}).mediaFolders).game).toMatchObject({problem: 'unsupported'});
        expect(host.getFolderByPath).not.toHaveBeenCalled();
    });

    it('does not fall back for partial settings, moved folders, or a mismatched lookup', () => {
        const host = vault(['Library/Movies', roots.movie, roots.tv]);
        const selection = {version: 1, paths: {movie: roots.movie, tv: roots.tv}};
        expect(resolveMediaFolders(host, selection).book).toMatchObject({problem: 'unassigned'});
        host.folders.delete(roots.movie);
        expect(resolveMediaFolders(host, selection).movie).toEqual({path: roots.movie, problem: 'unavailable'});
        host.folders.set(roots.movie, new TFolder('Media/films'));
        expect(resolveMediaFolders(host, selection).movie).toMatchObject({problem: 'unavailable'});
        expect(resolveMediaFolders(host, selection).tv).toEqual({path: roots.tv, folder: host.folders.get(roots.tv)});
        expect(host.getFolderByPath).not.toHaveBeenCalledWith('Library/Movies');
    });

    it('compares path components and catches case, Unicode and nested overlaps', () => {
        const host = vault(Object.values(roots));
        expect(resolveMediaFolders(host, {version: 1, paths: roots}).book).toEqual({path: roots.book, folder: host.folders.get(roots.book)});
        expect(resolveMediaFolders(host, {version: 1, paths: roots}).movie).toEqual({path: roots.movie, folder: host.folders.get(roots.movie)});
        for (const tv of ['MEDIA/FILMS', 'Media/Films/TV', 'Media']) {
            const result = resolveMediaFolders(host, {version: 1, paths: {...roots, tv}});
            expect(result.movie).toMatchObject({problem: 'overlap'});
            expect(result.tv).toMatchObject({problem: 'overlap'});
        }
        const result = resolveMediaFolders(host, {version: 1, paths: {movie: 'Cinéma', tv: 'Cine\u0301ma/TV'}});
        expect(result.tv).toMatchObject({problem: 'overlap'});
    });

    it.each(['', '/', '/Media', 'C:/Media', '//server/Media', 'obsidian://vault/Media', 'Media\\Books', 'Media//Books', 'Media/.hidden', 'Media/../Books', 'Media/./Books', 'Media/LPT1', 'Media/Books.', 'A\u0000B', `Media/${'é'.repeat(128)}`])('rejects a nonportable path %j before lookup', movie => {
        const host = vault([movie]);
        expect(resolveMediaFolders(host, {version: 1, paths: {movie}}).movie).toMatchObject({problem: 'invalid'});
        expect(host.getFolderByPath).not.toHaveBeenCalled();
    });

    it('protects both the configured folder and ancestors of a nested configuration directory', () => {
        const host = vault(['My vault', 'My vault/Vault settings/Films', 'My vault/Vault settings Backup'], 'My vault/Vault settings');
        const result = resolveMediaFolders(host, {version: 1, paths: {movie: 'My vault', tv: 'My vault/Vault settings/Films'}});
        expect(result.movie).toMatchObject({problem: 'protected'});
        expect(result.tv).toMatchObject({problem: 'protected'});
        expect(host.getFolderByPath).not.toHaveBeenCalled();
        const backup = 'My vault/Vault settings Backup';
        expect(resolveMediaFolders(host, {version: 1, paths: {movie: backup}}).movie).toEqual({path: backup, folder: host.folders.get(backup)});
    });
});

it.each(['Library/Articles', 'Library/Podcast/Archive', 'Library/YouTube'])('rejects protected folder %s before lookup for all media', path => {
    const host = vault([path]);
    for (const medium of Object.keys(roots) as Array<keyof typeof roots>) {
        expect(resolveMediaFolders(host,{version:1,paths:{[medium]:path}})[medium]).toMatchObject({problem:'protected'});
    }
    expect(host.getFolderByPath).not.toHaveBeenCalled();
});
