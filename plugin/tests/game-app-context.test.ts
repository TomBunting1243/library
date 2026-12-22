import {afterEach, expect, it, vi} from 'vitest';
import {installObsidianDom, TFile} from './obsidian-mock';
import {fixture, load} from './playlist-add-script-fixture';

installObsidianDom();
afterEach(() => {vi.unstubAllGlobals(); document.body.replaceChildren();});

it('opens the game picker with the supplied app even when another app is global', async () => {
    const {tp, open} = fixture('game', true);
    const picker = tp.user.JackPicker();
    const openSheet = vi.spyOn(picker, 'openSheet');
    tp.user.JackPicker = () => picker;
    tp.user.gameLibraryUtils = vi.fn(load('gameLibraryUtils'));
    vi.stubGlobal('app', {});
    await open();
    expect(openSheet.mock.calls[0]?.[0]).toBe(tp.app);
    expect(tp.user.gameLibraryUtils).toHaveBeenCalledWith(tp.app, tp);
});

it('keeps separate game libraries and dashboard reads without a global app', async () => {
    const library = load('gameLibraryUtils');
    const game = new TFile('Library/Video Games/Game.md');
    const dashboard = new TFile('Library/Video Games/Overview.md');
    const appFor = (file: TFile) => ({
        metadataCache: {getFileCache: () => ({frontmatter: file === dashboard ? {noteToolbar: 'Video Games'} : {}})},
        vault: {getMarkdownFiles: () => [file]}
    });
    const first = appFor(game), second = appFor(dashboard);
    const {getGameLibraryFiles} = library(first);
    const other = library(second);
    expect(getGameLibraryFiles()).toEqual([game]);
    expect(other.getGameLibraryFiles()).toEqual([]);
    expect(other.isGameLibraryDashboard(dashboard)).toBe(true);
    expect(library.isGameLibraryNote(first, game)).toBe(true);
});

it('refuses unscoped Game Add before offering any local or remote writer', async () => {
    const f = fixture('game', false);
    const picker = vi.spyOn(f.tp.user, 'JackPicker');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await load('gameAddLens')(f.tp, {initialMode: 'local'})).toBeNull();
    expect(f.tp.obsidian.Notice.shown.at(-1)?.message).toBe('Couldn’t open Add game. Check the Games folder in Library settings.');
    expect(errors.mock.calls).toEqual([['Library: Add game failed']]);
    expect(picker).not.toHaveBeenCalled();
    expect(f.plugin.productionAdd).not.toHaveBeenCalled();
    expect(f.jobs).toHaveLength(0);
    expect(f.add).not.toHaveBeenCalled();
});

it('keeps playlist commit and swipe from moving or starting a local game', async () => {
    const f = fixture('game', true), spec = await f.open();
    const pick = vi.spyOn(f.sheet, 'pick'); const local = {file: new TFile('Library/Video Games/Game.md')};
    for (const destination of ['Queue', 'In Progress']) {
        await spec.commit([local], destination, f.sheet);
        await spec.swipe.right.run(local, {...f.sheet, destination});
    }
    expect(f.jobs).toHaveLength(0);
    expect(f.plugin.productionAdd).not.toHaveBeenCalled();
    expect(pick).toHaveBeenCalledTimes(2);
});
