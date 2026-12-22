import {expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import type LibraryPlugin from '../src/main';
import type {HeaderDeps} from '../src/page-header';
import {requiresScopedTitle} from '../src/media-edit-scope';
import {ProductionEdits} from '../src/production-edits';
import {captureTitleDisplay, displayHeader} from '../src/scoped-title-display';
import {createMockApp, TFolder} from './obsidian-mock';

const openMovieFolderLogSheet = vi.hoisted(() => vi.fn());
vi.mock('../src/movie-folder-log-sheet', () => ({openMovieFolderLogSheet}));
const openTitleUpdate = vi.hoisted(() => vi.fn());
vi.mock('../src/native-title-metadata', () => ({openTitleUpdate}));

function fixture(root: string, kind: 'movie' | 'game') {
    const h = createMockApp();
    h.files.set(root, new TFolder(root));
    const file = h.addFile(root + '/Tide.md', '') as unknown as TFile;
    const fields: Record<string, string> = {Type: kind, Status: 'Queue'};
    Object.assign(h.raw.vault, {configDir: '.obsidian', getFolderByPath: (path: string) => h.files.get(path)});
    vi.spyOn(h.app.metadataCache, 'getFileCache').mockReturnValue({frontmatter: fields});
    const state = {revision: 1, selection: {version: 1, paths: {[kind]: root}}};
    const read = () => state;
    ProductionEdits.beginSession(h.app, {scopedBooks: true, readMediaFolders: read});
    const settings = {productionHeader: true, plainMarkdown: false};
    const index = {isReady: true, isScopedMember: vi.fn((medium, candidate) => medium === kind && candidate === file)};
    const plugin = {app: h.app, api: {providers: {tmdb: {}, igdb: {}}}, index, runtimeReady: true, settings, readMediaFolderRevision: read,
        requiresScopedTitle: (target: TFile) => requiresScopedTitle(target.path, read)} as unknown as LibraryPlugin;
    return {...h, plugin, settings, state, fields, index, file, capture: () => captureTitleDisplay(plugin, file)};
}

for (const kind of ['movie', 'game'] as const) {
    it.each(['Cinema', 'Library/Cinema'])('preserves only supported ' + kind + ' header actions in %s without logging', async root => {
        openTitleUpdate.mockClear();
        const h = fixture(root, kind);
        const display = h.capture();
        expect(display?.kind).toBe(kind);
        const {actions, allowDelete, bindDisplayOwner} = displayHeader(h.file, display!, {app: h.app} as HeaderDeps);
        bindDisplayOwner!(() => true);
        expect(allowDelete).toBe(false);
        expect(actions.supports?.('update-info', kind)).toBe(true);
        for (const name of ['stills', 'favorite', 'log', 'note:note', 'playlist', 'rate', 'setStatus']) {
            expect(actions.supports?.(name, kind)).toBe(kind === 'game' && ['favorite', 'note:note'].includes(name));
        }
        expect(actions.stills).toBeUndefined();
        if (kind === 'movie') expect(actions.favorite).toBeUndefined();
        else expect(actions.favorite).toBeTypeOf('function');
        await actions.updateInfo!(h.file);
        expect(openTitleUpdate).toHaveBeenCalledWith(h.app, expect.objectContaining({kind}), h.file,
            expect.any(Function), expect.objectContaining({kind}), expect.any(Function));
        await expect(actions.updateInfo!({...h.file} as TFile)).rejects.toThrow();
        h.state.revision++;
        expect(display?.current()).toBe(false);
        expect(actions.supports?.('update-info', kind)).toBe(false);
        await expect(actions.updateInfo!(h.file)).rejects.toThrow();
        expect(openTitleUpdate).toHaveBeenCalledTimes(1);
        expect(h.writes).toEqual([]);
    });

    it('requires verified ' + kind + ' membership, unambiguous properties and enabled chrome', () => {
        const h = fixture('Library/Cinema', kind);
        expect(h.capture()).toBeTruthy();
        h.settings.productionHeader = false;
        expect(h.capture()).toBeNull();
        h.settings.productionHeader = true;
        h.settings.plainMarkdown = true;
        expect(h.capture()).toBeNull();
        h.settings.plainMarkdown = false;
        h.index.isScopedMember.mockReturnValueOnce(false);
        expect(h.capture()).toBeNull();
        h.fields.type = 'book';
        expect(h.capture()).toBeNull();
        delete h.fields.type;
        const display = h.capture();
        h.index.isReady = false;
        expect(display?.current()).toBe(false);
        expect(h.capture()).toBeNull();
    });
}

function filmHeader() {
    const h = fixture('Films', 'movie');
    Object.assign(h.index, {scopedFolderPath: () => 'Films'});
    const fallback = vi.fn();
    const deps = displayHeader(h.file, h.capture()!, {app: h.app, actions: {log: fallback}} as unknown as HeaderDeps);
    const owner = vi.fn(() => true);
    deps.bindDisplayOwner!(owner);
    openMovieFolderLogSheet.mockClear();
    return {...h, owner, fallback, actions: deps.actions};
}

it('routes only the captured Movie to its folder sheet and keeps Undo independent of the header', async () => {
    const h = filmHeader(), {actions, file} = h;
    for (const name of ['log', 'favorite', 'note:note', 'update-info']) {
        expect(actions.supports!(name, 'movie')).toBe(true);
        expect(actions.supports!(name, 'game')).toBe(false);
    }
    for (const name of ['playlist', 'rate', 'change', 'delete', 'setStatus', 'note:finish', 'stills']) {
        expect(actions.supports!(name, 'movie')).toBe(false);
    }
    await expect(actions.noteControls(file, 'finish')).rejects.toThrow();
    await expect(actions.log({...file} as TFile)).rejects.toThrow(/Reopen/u);
    await actions.log(file);
    expect(openMovieFolderLogSheet).toHaveBeenCalledTimes(1);
    expect(openMovieFolderLogSheet).toHaveBeenCalledWith(h.app, file, expect.objectContaining({path: 'Films'}),
        expect.any(Function), expect.any(Function), undefined, expect.any(Function));
    const [, , , alive, opening] = openMovieFolderLogSheet.mock.calls[0] as [unknown, unknown, unknown, () => boolean, () => boolean];
    expect(opening()).toBe(true);
    h.owner.mockReturnValue(false);
    expect(opening()).toBe(false);
    expect(alive()).toBe(true);
    expect(h.fallback).not.toHaveBeenCalled();
});

it.each(['revision', 'mtime', 'ctime', 'size', 'member', 'owner', 'replacement', 'during import'])(
    'refuses retained Movie actions on a changed %s', async change => {
        const h = filmHeader(), {file, actions} = h;
        const pending = change === 'during import' ? actions.log(file) : undefined;
        if (change === 'revision') h.state.revision++;
        else if (change === 'member') h.index.isScopedMember.mockReturnValue(false);
        else if (change === 'replacement') h.addFile(file.path, '');
        else if (change === 'owner' || change === 'during import') h.owner.mockReturnValue(false);
        else if (change === 'ctime' || change === 'mtime' || change === 'size') file.stat[change]++;
        await expect(pending ?? actions.log(file)).rejects.toThrow(/Reopen/u);
        await expect(actions.noteControls(file, 'note')).rejects.toThrow(/Reopen/u);
        await expect(actions.favorite!(file, true)).rejects.toThrow(/Reopen/u);
        expect(h.fallback).not.toHaveBeenCalled();
        expect(openMovieFolderLogSheet).not.toHaveBeenCalled();
        expect(h.writes).toEqual([]);
    });

function gameHeader(status: string) {
    const h = fixture('Arcade', 'game');
    h.fields.Status = status;
    const playInFolder = vi.fn(), owner = vi.fn(() => true);
    Object.assign(h.plugin, {gameBridge: {playInFolder}});
    Object.assign(h.index, {scopedFolderPath: () => 'Arcade'});
    const deps = displayHeader(h.file, h.capture()!, {app: h.app} as HeaderDeps);
    deps.bindDisplayOwner!(owner);
    return {...h, playInFolder, owner, actions: deps.actions};
}

it.each(['Queue', 'Backlog', 'Wishlist', 'Index', 'In Progress'])('routes %s exclusively through the scoped Game writer', async status => {
    const {file, actions, playInFolder} = gameHeader(status);
    const mode = status === 'In Progress' ? 'session' : 'start';
    expect(actions.supports!('game', 'game')).toBe(true);
    expect(actions.supports!('game', 'movie')).toBe(false);
    await expect(actions.game(file, mode === 'session' ? 'start' : 'session')).rejects.toThrow(/Reopen/u);
    await expect(actions.game({...file} as TFile, mode)).rejects.toThrow(/Reopen/u);
    await actions.game(file, mode);
    expect(playInFolder).toHaveBeenCalledTimes(1);
    expect(playInFolder).toHaveBeenCalledWith(file, expect.objectContaining({path: 'Arcade'}), mode);
});

it.each(['Completed', 'Abandoned'])('keeps personal Game edits for %s without a navigation-only primary', async status => {
    const {actions, file, playInFolder} = gameHeader(status);
    expect(actions.supports!('game', 'game')).toBe(false);
    expect(actions.supports!('log', 'game')).toBe(false);
    const favorite = vi.spyOn(actions.folderPersonal!, 'favorite').mockResolvedValue(undefined);
    const note = vi.spyOn(actions.folderPersonal!, 'openQuickNote').mockResolvedValue(undefined);
    const anchor = document.createElement('button');
    await actions.favorite!(file, true);
    await actions.noteControls(file, 'note', anchor);
    expect(favorite).toHaveBeenCalledWith(true);
    expect(note).toHaveBeenCalledWith(anchor);
    expect(playInFolder).not.toHaveBeenCalled();
});

it.each(['owner', 'index', 'folder', 'bytes', 'status'])('refuses a retained Game session after a change to %s', async change => {
    const h = gameHeader('In Progress');
    if (change === 'owner') h.owner.mockReturnValue(false);
    if (change === 'index') h.index.isReady = false;
    if (change === 'folder') h.state.revision++;
    if (change === 'bytes') h.file.stat.mtime++;
    if (change === 'status') h.fields.Status = 'Completed';
    await expect(h.actions.game(h.file, 'session')).rejects.toThrow(/Reopen/u);
    if (change !== 'status') {
        await expect(h.actions.favorite!(h.file, true)).rejects.toThrow(/Reopen/u);
        await expect(h.actions.noteControls(h.file, 'note')).rejects.toThrow(/Reopen/u);
    }
    expect(h.playInFolder).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
});
