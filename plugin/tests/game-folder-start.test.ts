import {afterEach, describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {openGameSheet} from '../src/game-sheets';
import {applyLibraryGameEdit} from '../src/game-library-edits';
import {GameProductionBridge, type GameBridgeDeps} from '../src/production-bridge-game';
import {LEGACY_MEDIA_FOLDERS, type MediaFolderRevision} from '../src/media-folders';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {keepBom, withoutBom} from '../src/note-bom';
import type {FinishSheet} from '../src/movie-log-sheet';
import {clearRecentChanges, recentChanges, undoRecent} from '../src/undo-toast';

vi.mock('obsidian', async load => ({...await load<typeof import('obsidian')>(), Notice: class {
    containerEl = document.body.createDiv();
    messageEl = this.containerEl.createDiv();
    hide() {this.containerEl.remove();}
}}));

vi.mock('../src/mobile-sheet', async load => ({...await load<typeof import('../src/mobile-sheet')>(), MobileModal: class {
    modalEl = document.createElement('div');
    contentEl = document.createElement('div');
    open() {this.onOpen();}
    close() {this.onClose();}
    onOpen() {}
    onClose() {}
}}));

const root = 'Collection/Games', other = 'Collection/Next', today = '2026-12-10';
const path = root + '/Signal game.md';
const startDate = '2026-12-07';
const preimage = '\uFEFF---\r\nType: game\r\nTitle: "Signal game" # keep\r\nStatus: Queue\r\nstatus: Queue\r\ntags: [Status/Queue, personal]\r\nQueue Position: 3\r\nIn Progress Started: ""\r\nPlatforms: [PC, Switch]\r\nPrimary Platform: PC\r\n---\r\n## Notes\r\nHuman prose.  \r\n';
const expected = (text = preimage) => keepBom(text, applyLibraryGameEdit(withoutBom(text), {
    mode: 'start', date: startDate, platform: 'Switch', notes: 'First session',
}, today));
const selection = (game: string, revision = 1): MediaFolderRevision => ({selection: {version: 1, paths: {game}}, revision});
type Control = {key: string; name: string; value: string; onChange(value: string): void};
type SheetSpec = {heading: string; title: string; groups: Control[][]; review: Control[]; primaryText: string; onPrimary(): void};

installObsidianDom();
afterEach(() => {clearRecentChanges(); document.body.replaceChildren();});

function fixture(text = preimage, notePath = path, revision = selection(root)) {
    const f = createMockApp();
    for (const folder of [root, root + '/Nested', other, LEGACY_MEDIA_FOLDERS.game]) f.files.set(folder, new TFolder(folder));
    const file = f.addFile(notePath, text) as unknown as TFile;
    const config = {current: revision, active: true};
    Object.assign(f.raw.vault, {configDir: '.obsidian', getFolderByPath: (filePath: string) => {
        const folder = f.files.get(filePath);
        return folder instanceof TFolder ? folder : null;
    }, readBinary: async (target: TFile) => new TextEncoder().encode(await f.raw.vault.adapter.read(target.path)).buffer});
    // A stale metadata cache and a kind resolver that does not recognize this custom folder.
    Object.assign(f.raw.metadataCache, {getFileCache: () => ({frontmatter: {Type: 'book', Title: 'Stale title', Status: 'Completed'}})});
    const runLegacy = vi.fn();
    Object.assign(f.raw, {commands: {executeCommandById: runLegacy}, plugins: {getPlugin: runLegacy}});
    const fallback = vi.fn();
    let sheet: SheetSpec | undefined;
    let close: (() => void) | undefined;
    const finish: FinishSheet = {finishModal: (owner, _api, spec) => {
        sheet = spec as unknown as SheetSpec;
        close = () => owner.close();
        return {setError: vi.fn(), setPrimary: vi.fn(), show: vi.fn(), destroy: vi.fn(), settings: {}};
    }};
    const playSheet = vi.fn<GameBridgeDeps['playSheet']>((target, mode, context, checkBeforeOpen) => {
        checkBeforeOpen?.();
        return openGameSheet(f.app, finish, {}, target, mode, today, context);
    });
    const scoped = {readGameFolderRevision: () => config.current};
    const bridge = new GameProductionBridge({
        ...scoped, app: f.app, kindOf: () => '', edits: {replace: fallback, edit: fallback} as never,
        alive: () => config.active, today: () => today, playSheet,
    });
    const actions = bridge.actions({} as never);
    const open = (fromStatus = false) => fromStatus ? actions.setStatus(file, 'In Progress') : actions.game(file, 'start');
    const shown = async () => vi.waitFor(() => {expect(sheet).toBeDefined(); return sheet!;});
    const submit = (spec: SheetSpec) => {
        spec.groups.flat().find(row => row.key === 'date')!.onChange(startDate);
        spec.groups.flat().find(row => row.key === 'platform')!.onChange('Switch');
        spec.review.find(row => row.key === 'notes')!.onChange('First session');
        spec.onPrimary();
    };
    return {...f, file, bridge, open, shown, submit, cancel: () => close!(), config, fallback, runLegacy, playSheet};
}

describe('Start playing in the confirmed Games folder', () => {
    it('preserves personal fields and tags at start and Undo', async () => {
        const before = preimage.replace('personal]', 'personal, Status/Loaned, Status/Personal]\r\naliases: [Other]');
        const f = fixture(before), pending = f.open();
        f.submit(await f.shown());
        const undo = await pending as () => Promise<void>;
        expect(f.texts.get(path)).toContain('Status/Loaned');
        expect(f.texts.get(path)).toContain('Status/Personal');
        expect(f.texts.get(path)).toContain('Status/In Progress');
        expect(f.texts.get(path)).toContain('aliases: [Other]');
        await undo();
        expect(f.texts.get(path)).toBe(before);
    });

    it.each([false, true])('runs the existing sheet and restores exact bytes after reassignment (status route %s)', async fromStatus => {
        const f = fixture();
        const pending = f.open(fromStatus);
        // Attach immediately so the pre-seam reproduction can fail without an unhandled rejection.
        void pending.catch(() => undefined);
        const sheet = await f.shown();
        expect(sheet).toMatchObject({heading: 'Start playing', title: 'Signal game', primaryText: 'Start'});
        expect(sheet.groups.flat().map(row => row.name)).toEqual(['Started', 'Platform']);
        expect(f.writes).toEqual([]);
        f.submit(sheet);
        const undo = await pending as () => Promise<void>;
        expect(f.texts.get(path)).toBe(expected());
        expect(f.writes.map(write => write.path)).toEqual([path]);
        expect(recentChanges()).toHaveLength(1);
        f.config.current = selection(other, 2);
        const sibling = f.addFile(other + '/Signal game.md', expected());
        if (fromStatus) await undoRecent(recentChanges()[0].id);
        else await undo();
        expect(f.texts.get(path)).toBe(preimage);
        expect(f.texts.get(sibling.path)).toBe(expected());
        expect(f.fallback).not.toHaveBeenCalled();
        expect(f.runLegacy).not.toHaveBeenCalled();
    });

    it.each(['Type: video game\r\n', 'type: game\r\n', 'IGDB ID: 712\r\n'])('keeps the admitted Game type bytes (%j)', async type => {
        const text = preimage.replace('Type: game\r\n', type);
        const legacy = type.startsWith('IGDB ID');
        const f = fixture(text, legacy ? LEGACY_MEDIA_FOLDERS.game + '/Signal game.md' : path,
            legacy ? {selection: undefined, revision: 1} : selection(root));
        const pending = f.open();
        f.submit(await f.shown());
        const undo = await pending as () => Promise<void>;
        const saved = f.texts.get(f.file.path)!;
        expect(splitMediaFrontmatter(saved).fm).toMatchObject({Status: 'In Progress', status: 'In Progress', 'In Progress Started': startDate});
        expect(saved).toBe(expected().replace('Type: game\r\n', type));
        await undo();
        expect(f.texts.get(f.file.path)).toBe(text);
    });

    it.each(['revision', 'replacement', 'unload'])('blocks a stale folder Start sheet after lazy loading (%s)', async change => {
        const f = fixture(), open = vi.fn();
        f.playSheet.mockImplementationOnce(async (_file, _mode, _context, checkBeforeOpen) => {
            await Promise.resolve();
            if (change === 'revision') f.config.current = selection(root, 3);
            if (change === 'replacement') f.files.set(root, new TFolder(root));
            if (change === 'unload') f.config.active = false;
            checkBeforeOpen?.();
            open();
            return null;
        });
        await expect(f.open()).rejects.toThrow(/folder|available/iu);
        expect(f.playSheet).toHaveBeenCalledOnce();
        expect(open).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toEqual([]);
    });

    it('tells an optimistic status control to restore the old value on cancellation', async () => {
        const f = fixture();
        const pending = f.open(true);
        await f.shown();
        f.cancel();
        expect(await pending).toBe(false);
    });
    it('cancels the actual Start sheet without a write or receipt', async () => {
        const f = fixture();
        const pending = f.open();
        await f.shown();
        f.cancel();
        expect(await pending).toBeUndefined();
        expect(f.texts.get(path)).toBe(preimage);
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toHaveLength(0);
    });

    it('keeps checked In Progress a no-op even with stale metadata', async () => {
        const f = fixture(expected());
        expect(await f.open(true)).toBeUndefined();
        expect(f.playSheet).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
    });

    it('refuses generated legacy playthroughs and the separate post-create handoff', async () => {
        const text = preimage + '\r\n> [!warning|no-icon] Playthrough 1\r\n> **Started**: 2026-01-01\r\n';
        const f = fixture(text);
        await expect(f.open()).rejects.toThrow('playthrough history is still in the old format');
        const postCreate = f.bridge as unknown as {play(file: TFile, mode: 'start'): Promise<unknown>};
        await expect(postCreate.play(f.file, 'start')).rejects.toThrow('open the Game note to start playing');
        expect(f.playSheet).not.toHaveBeenCalled();
        expect(f.runLegacy).not.toHaveBeenCalled();
        expect(f.fallback).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
    });

    it.each([root + '/Nested/Signal game.md', LEGACY_MEDIA_FOLDERS.game + '/Signal game.md', other + '/Signal game.md'])(
        'rejects an eligible-looking Game outside the selected direct children (%s)', async notePath => {
            const f = fixture(preimage, notePath);
            await expect(f.open()).rejects.toThrow('Game moved or was replaced');
            expect(f.playSheet).not.toHaveBeenCalled();
            expect(f.writes).toEqual([]);
        },
    );

    it.each(['', 'Type: project', 'Type: game\r\ntype: project', 'Type: game\r\nSeries: true', 'Type: game\r\njack_preview_of: old'])('refuses unrelated standard-folder notes before Start (%s)', async fields => {
        const before = preimage.replace('Type: game', fields);
        const f = fixture(before, LEGACY_MEDIA_FOLDERS.game + '/Signal game.md', selection(LEGACY_MEDIA_FOLDERS.game));
        await expect(f.open()).rejects.toThrow('no longer an eligible Game note');
        expect(f.playSheet).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
        expect(f.texts.get(f.file.path)).toBe(before);
    });

    it('rejects non-Game bytes before opening the sheet', async () => {
        const f = fixture(preimage.replace('Type: game', 'Type: book'));
        await expect(f.open()).rejects.toThrow('no longer an eligible Game note');
        expect(f.playSheet).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
    });

    const races = [
        ['BOM removed', 'the Game changed'],
        ['type replaced', 'the Game changed'],
        ['file replaced', 'Game moved or was replaced'],
        ['folder replaced', 'folder moved or was replaced'],
        ['settings changed', 'folder settings changed'],
        ['plugin unloaded', 'Start playing is no longer available'],
    ] as const;
    it.each(races)('refuses publication when %s inside Vault.process', async (race, error) => {
        const f = fixture();
        const pending = f.open();
        const sheet = await f.shown();
        const process = f.raw.vault.process;
        vi.spyOn(f.raw.vault, 'process').mockImplementationOnce((target, transform) => {
            if (race === 'BOM removed') f.texts.set(path, withoutBom(preimage));
            if (race === 'type replaced') f.texts.set(path, preimage.replace('Type: game', 'Type: book'));
            if (race === 'file replaced') f.addFile(path, preimage);
            if (race === 'folder replaced') f.files.set(root, new TFolder(root));
            if (race === 'settings changed') f.config.current = selection(other, 2);
            if (race === 'plugin unloaded') f.config.active = false;
            return process(target, transform);
        });
        f.submit(sheet);
        await expect(pending).rejects.toThrow(error);
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toHaveLength(0);
    });

    it.each(['before callback', 'after offered transform', 'callback omitted'])(
        'preserves a matching foreign postimage with no acknowledged save (%s)', async stage => {
            const f = fixture();
            const pending = f.open();
            const sheet = await f.shown();
            vi.spyOn(f.raw.vault, 'process').mockImplementationOnce(async (_target, transform) => {
                if (stage === 'after offered transform') expect(transform(preimage)).toBe(expected());
                f.texts.set(path, expected());
                if (stage === 'before callback') return transform(expected());
                if (stage === 'callback omitted') return expected();
                throw new Error('Fixture publication acknowledgement lost');
            });
            f.submit(sheet);
            await expect(pending).rejects.toThrow(path);
            expect(f.writes).toEqual([]);
            expect(f.texts.get(path)).toBe(expected());
            expect(recentChanges()).toHaveLength(0);
        },
    );

    it('refuses Undo after a newer edit at the restore boundary', async () => {
        const f = fixture();
        const pending = f.open();
        f.submit(await f.shown());
        const undo = await pending as () => Promise<void>;
        f.config.current = selection(other, 2);
        const process = f.raw.vault.process, newer = expected() + '\r\nNewer text';
        vi.spyOn(f.raw.vault, 'process').mockImplementationOnce((target, transform) => {
            f.texts.set(path, newer);
            return process(target, transform);
        });
        await expect(undo()).rejects.toThrow('newer Game edits prevent Undo');
        expect(f.texts.get(path)).toBe(newer);
        expect(f.writes).toHaveLength(1);
    });
});
