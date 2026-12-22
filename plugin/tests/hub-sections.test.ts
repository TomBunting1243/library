import {describe, expect, it, vi, beforeEach} from 'vitest';
import type {App, Plugin} from 'obsidian';
import {HUB_SECTIONS, optionalHubSection, hubSectionCommandId, hubSectionForCommand, hubSectionForKey} from '../src/hub-sections';
import {parseLibraryProtocol} from '../src/library-protocol';
import {registerHubSectionCommands, runHubSectionCommand} from '../src/hub-section-commands';
import {openLibrary} from '../src/library-nav';
import {createApi} from '../src/api';
import {createMockApp} from './obsidian-mock';
import {ModuleLoader} from '../src/module-loader';
import {DEFAULT_SETTINGS} from '../src/settings';
import type {LibraryIndex} from '../src/lens-index';
import type {TemplaterCompat} from '../src/templater-compat';
vi.mock('../src/library-nav', () => ({openLibrary: vi.fn(async () => {})}));
beforeEach(() => vi.clearAllMocks());
describe('authoritative section source', () => {
    it.each(['movie', 'tv'])('does not advertise or open the private %s downloads heading', medium => {
        const {app} = createMockApp();
        const addCommand = vi.fn();
        registerHubSectionCommands({addCommand, register: vi.fn()} as unknown as Plugin, app)(true);
        const id = `hub-${medium}-downloads`;
        expect(addCommand.mock.calls.some(([command]) => command.id === id)).toBe(false);
        expect(runHubSectionCommand(app, id)).toBeNull();
        expect(runHubSectionCommand(app, 'jack-library:' + id)).toBeNull();
        expect(() => parseLibraryProtocol(`obsidian://jack-library?do=hub&hub=${medium}&section=downloads`)).toThrow('invalid deep link');
        expect(openLibrary).not.toHaveBeenCalled();
    });
    it.each(['movie','tv','book','game'])('keeps Find and the old %s Search shortcut distinct', hub => {
        expect(hubSectionForCommand('hub-' + hub + '-lenses')).toMatchObject({heading:'Lenses', label:'Search'});
        expect(hubSectionForCommand('hub-' + hub + '-find')).toMatchObject({heading:'Find', label:'Find'});
    });
    it.each([
        ['collections', 'Playlists'],
        ['finished-collections', 'Finished playlists'],
    ])('keeps the TV %s command ID when changing its heading', (key, heading) => {
        const section = hubSectionForCommand('hub-tv-' + key)!;
        expect(section).toMatchObject({heading, label: heading, name: 'TV: ' + heading});
        expect(optionalHubSection(section)).toBe(true);
    });
    it('uses permanent keys when headings and palette words change', () => {
        const watched = hubSectionForKey('movie', 'completed')!;
        expect(watched.heading).toBe('Watched');
        const renamed = {...watched, heading: 'Seen', label: 'Seen', name: 'Movies: Seen'};
        expect(hubSectionCommandId(renamed)).toBe('hub-movie-completed');
        expect(new Set(HUB_SECTIONS.map(hubSectionCommandId)).size).toBe(HUB_SECTIONS.length);
        for (const section of HUB_SECTIONS) {
            expect(hubSectionForCommand(`jack-library:${hubSectionCommandId(section)}`)).toBe(section);
            expect(hubSectionForCommand(hubSectionCommandId(section))).toBe(section);
        }
    });
    it('registers every global pinnable callback without reading vault or loading a renderer', async () => {
        const addCommand = vi.fn(), app = new Proxy({}, {get: () => {throw Error('registration touched app');}}) as App;
        registerHubSectionCommands({addCommand, register: vi.fn()} as unknown as Plugin, app)(true);
        expect(addCommand).toHaveBeenCalledTimes(HUB_SECTIONS.length);
        for (const [i, [command]] of addCommand.mock.calls.entries()) {
            const section = HUB_SECTIONS[i];
            expect(command).toMatchObject({id: hubSectionCommandId(section), name: section.name, icon: section.key === 'lenses' ? 'search' : 'list-tree'});
            if (optionalHubSection(section)) expect(command.checkCallback(false)).toBe(true);
            else command.callback();
            await Promise.resolve();
            const args = vi.mocked(openLibrary).mock.calls.at(-1)!;
            expect(args[0] === app).toBe(true);
            expect(args.slice(1,3)).toEqual([section.path, section]);
            expect(typeof args[3]).toBe('function');
        }
    });
    it('validates protocol keys for every section and refuses labels, unknown ids and extra payloads', () => {
        for (const section of HUB_SECTIONS) expect(parseLibraryProtocol(`obsidian://jack-library?do=hub&hub=${section.hub}&section=${section.key}`)).toEqual({action: 'hub', hub: section.hub, section: section.key, prepareOnly: true});
        for (const input of [
            'obsidian://jack-library?do=hub&hub=movie&section=Watched',
            'obsidian://jack-library?do=hub&hub=movie&section=completed&section=queue',
            'obsidian://jack-library?do=hub&hub=movie&section=completed&path=A.md',
            'obsidian://jack-library?do=hub&hub=library&section=home',
        ]) expect(() => parseLibraryProtocol(input)).toThrow('invalid deep link');
    });
    it('public API runs retained section commands with bare/prefixed ids and retains existing media dispatch', async () => {
        const m = createMockApp(), fallback = vi.fn(async () => {});
        const bridge = createApi(m.app, new ModuleLoader(m.app), {start: vi.fn(), on: vi.fn(() => () => {})} as unknown as LibraryIndex, {} as TemplaterCompat, () => DEFAULT_SETTINGS, fallback);
        const run = bridge.published.commands.run;
        await bridge.ready();
        await expect(run('hub-movie-completed')).rejects.toThrow('not ready');
        let current = true;
        bridge.bindPublication(() => current);
        for (const section of HUB_SECTIONS) {
            for (const prefix of ['', 'jack-library:']) {
                await run(prefix + hubSectionCommandId(section));
                expect(openLibrary).toHaveBeenLastCalledWith(m.app, section.path, section, expect.any(Function));
            }
        }
        expect(fallback).not.toHaveBeenCalled();
        await bridge.api.commands.run('add-movie', {targetFilePath: 'A.md'});
        expect(fallback).toHaveBeenCalledExactlyOnceWith('add-movie', {targetFilePath: 'A.md'});
        await run('jack-library:add-movie');
        expect(fallback).toHaveBeenLastCalledWith('jack-library:add-movie', undefined);
        expect(runHubSectionCommand(m.app, 'no-such-command')).toBeNull();
        current = false;
        await expect(run('jack-library:add-movie')).rejects.toThrow('not ready');
        expect(fallback).toHaveBeenCalledTimes(2);
        bridge.dispose();
        await expect(bridge.api.commands.run('hub-movie-completed')).rejects.toThrow('commands are not ready');
    });
});

it('checks only optional destinations against known headings and preserves direct execution', async () => {
    const mock = createMockApp(), addCommand = vi.fn();
    registerHubSectionCommands({addCommand, register: vi.fn()} as unknown as Plugin, mock.app)(true);
    const optional = addCommand.mock.calls.map(([c]) => c).filter(c => c.checkCallback);
    expect(optional).toHaveLength(21);
    const find = optional.find(c => c.id === 'hub-movie-find');
    expect(find.checkCallback(true)).toBe(false);
    const file = mock.addFile('Library/Movies/Movies.md', '# Movies');
    Object.assign(mock.app.workspace, {getActiveViewOfType: () => null});
    expect(find.checkCallback(true)).toBe(true);
    const headings = [{level: 1, heading: 'Find'}];
    Object.assign(mock.app.metadataCache, {getFileCache: () => ({headings})});
    expect(find.checkCallback(true)).toBe(false);
    headings.push({level: 2, heading: 'Find'});
    expect(find.checkCallback(true)).toBe(true);
    let source = '~~~\n## Find\n~~~';
    Object.assign(mock.app.workspace, {getActiveViewOfType: () => ({file, getMode: () => 'source', editor: {getValue: () => source}})});
    expect(find.checkCallback(true)).toBe(false);
    source = '  ##   Find';
    expect(find.checkCallback(true)).toBe(true);
    expect(openLibrary).not.toHaveBeenCalled();
    expect(find.checkCallback(false)).toBe(true);
    expect(openLibrary).toHaveBeenCalledOnce();
});

it.each(['book','game'])('shows the optional %s Wishlist command only for an existing destination', hub => {
    const mock = createMockApp(), addCommand = vi.fn();
    registerHubSectionCommands({addCommand, register: vi.fn()} as unknown as Plugin, mock.app)(true);
    const command = addCommand.mock.calls.map(([c]) => c).find(c => c.id === 'hub-' + hub + '-wishlist');
    expect(command.checkCallback(true)).toBe(false);
    mock.addFile(hubSectionForKey(hub,'wishlist')!.path, '# Index');
    Object.assign(mock.app.workspace, {getActiveViewOfType: () => null});
    expect(command.checkCallback(true)).toBe(false);
    const headings = [{level:2, heading:'Backlog'}];
    Object.assign(mock.app.metadataCache, {getFileCache: () => ({headings})});
    expect(command.checkCallback(true)).toBe(false);
    headings.push({level:2, heading:'Wishlist'});
    expect(command.checkCallback(true)).toBe(true);
    expect(openLibrary).not.toHaveBeenCalled();
});

it('removes only owned ids and never revives old callbacks or pending navigation', () => {
    const {app} = createMockApp();
    const addCommand = vi.fn(), removeCommand = vi.fn(), register = vi.fn();
    const enable = registerHubSectionCommands({addCommand, removeCommand, register} as unknown as Plugin, app);
    enable(false);
    expect(addCommand).not.toHaveBeenCalled();
    expect(removeCommand).not.toHaveBeenCalled();
    const ids = HUB_SECTIONS.map(hubSectionCommandId);
    const retained: Array<() => void> = [];
    for (let cycle = 1; cycle <= 3; cycle++) {
        enable(true);
        enable(true);
        expect(addCommand).toHaveBeenCalledTimes(cycle * ids.length);
        const batch = addCommand.mock.calls.slice(-ids.length).map(([command]) => command);
        expect(batch.map(command => command.id)).toEqual(ids);
        const jump = batch.find(command => command.id === 'hub-game-queue').callback;
        const playlist = batch.find(command => command.id === 'hub-game-playlists').checkCallback;
        jump();
        const active = vi.mocked(openLibrary).mock.calls.at(-1)![3]!;
        expect(active()).toBe(true);
        for (const check of retained) check();
        retained.push(() => {
            expect(active()).toBe(false);
            jump();
            expect(playlist(true)).toBe(false);
            expect(playlist(false)).toBe(false);
        });
        if (cycle === 3) register.mock.calls[0][0]();
        enable(false);
        enable(false);
        expect(removeCommand).toHaveBeenCalledTimes(cycle * ids.length);
        expect(removeCommand.mock.calls.slice(-ids.length).map(([id]) => id)).toEqual(ids);
        for (const check of retained) check();
        expect(openLibrary).toHaveBeenCalledTimes(cycle);
    }
    enable(true);
    expect(addCommand).toHaveBeenCalledTimes(3 * ids.length);
    expect(register).toHaveBeenCalledOnce();
});
