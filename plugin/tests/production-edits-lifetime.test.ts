import {expect, it, vi} from 'vitest';
import type {App, TFile} from 'obsidian';
import LibraryPlugin from '../src/main';
import {ProductionEdits, type AfterUndo} from '../src/production-edits';
import {createMockApp} from './obsidian-mock';

const BEFORE = '---\nStatus: Backlog\nRating: A\nPlaylists: ["[[Old]]"]\n---\nHuman prose.\n';
const refused = 'Library: the note changed; check again';
function fixture(path = 'Library/Movies/A.md') {
    const h = createMockApp(), file = h.addFile(path, BEFORE) as unknown as TFile, notice = vi.fn();
    const edits = new ProductionEdits(h.app, notice);
    return {...h, file, notice, edits};
}
function unloaded(app: App) {
    // Call the actual production plugin hook, without loading unrelated plugin services.
    LibraryPlugin.prototype.onunload.call({app} as LibraryPlugin);
}

for (const route of ['personal', 'review', 'facts', 'article', 'playlists', 'art', 'replace'] as const) it(`plugin unload before ${route} callback refuses with no write or notice`, async () => {
    const f = fixture(route === 'article' ? 'Library/Articles/A.md' : undefined), process = f.raw.vault.process.bind(f.raw.vault);
    vi.spyOn(f.raw.vault, 'process').mockImplementation(async (target, change) => {unloaded(f.app);return process(target, change);});
    const pending = route === 'review' ? f.edits.editWithReview(f.file, {Rating: 'B'}, 'Review words', 'Saved')
        : route === 'facts' ? f.edits.edit(f.file, {Updated: '2026-11-09'}, 'Saved', BEFORE)
        : route === 'playlists' ? f.edits.editMany([{file: f.file, patch: {Playlists: ['[[New]]']}, expectedContent: BEFORE}], 'Saved', {preservePlaylists: true})
        : route === 'article' ? f.edits.edit(f.file, {Reviewed: true}, 'Saved')
        : route === 'art' ? f.edits.edit(f.file, {display_cover: 'Library/Movies/Artwork/cover.jpg'}, 'Saved')
        : route === 'replace' ? f.edits.replace([{file: f.file, before: BEFORE, after: BEFORE + 'Replacement\n'}], 'Saved')
        : f.edits.edit(f.file, {Rating: 'B'}, 'Saved');
    await expect(pending).rejects.toThrow(refused);
    expect(f.writes).toEqual([]);expect(f.texts.get(f.file.path)).toBe(BEFORE);expect(f.notice).not.toHaveBeenCalled();
});

it('unload during status pre-read prevents every batch write and notice', async () => {
    const f = fixture(), read = f.raw.vault.read.bind(f.raw.vault);
    let release!: () => void;
    vi.spyOn(f.raw.vault, 'read').mockImplementation(async target => {await new Promise<void>(resolve => {release = resolve;});return read(target);});
    const pending = f.edits.editMany([{file: f.file, patch: {Status: 'Completed'}}], 'Saved');
    unloaded(f.app);release();
    await expect(pending).rejects.toThrow(refused);
    expect(f.writes).toEqual([]);expect(f.texts.get(f.file.path)).toBe(BEFORE);expect(f.notice).not.toHaveBeenCalled();
});

it.each(['personal', 'playlists', 'replace'])('%s Undo after plugin disposal refuses without changing the postimage', async route => {
    const f = fixture();
    const undo = route === 'playlists' ? await f.edits.editMany([{file: f.file, patch: {Playlists: ['[[New]]']}, expectedContent: BEFORE}], 'Saved', {preservePlaylists: true})
        : route === 'replace' ? await f.edits.replace([{file: f.file, before: BEFORE, after: BEFORE + 'Replacement\n'}], 'Saved')
        : await f.edits.edit(f.file, {Rating: 'B'}, 'Saved');
    const postimage = f.texts.get(f.file.path), writes = f.writes.length;f.notice.mockClear();
    unloaded(f.app);
    await expect(undo()).rejects.toThrow(refused);
    expect(f.writes).toHaveLength(writes);expect(f.texts.get(f.file.path)).toBe(postimage);expect(f.notice).not.toHaveBeenCalled();
});

it('a callback already running completes but its late notice and saved hook stay silent', async () => {
    const f = fixture(), process = f.raw.vault.process.bind(f.raw.vault), saved = vi.fn();
    const afterUndo = Object.assign(vi.fn(), {saved}) as AfterUndo;
    vi.spyOn(f.raw.vault, 'process').mockImplementation(async (target, change) => process(target, current => {
        const next = change(current);unloaded(f.app);return next;
    }));
    await f.edits.edit(f.file, {Rating: 'B'}, 'Saved', undefined, afterUndo);
    expect(f.texts.get(f.file.path)).toContain('Rating: B');expect(f.writes).toHaveLength(1);
    expect(f.notice).not.toHaveBeenCalled();expect(saved).not.toHaveBeenCalled();
});

it('reload cannot revive old writers or Undo; new session writers work and Apps are independent', async () => {
    const f = fixture(), other = fixture();
    // No explicit beginSession on the first load: these instances start active.
    const oldUndo = await f.edits.edit(f.file, {Rating: 'B'}, 'Saved');
    unloaded(f.app);
    await expect(new ProductionEdits(f.app, f.notice).edit(f.file, {Rating: 'C'}, 'Saved')).rejects.toThrow(refused);
    await other.edits.edit(other.file, {Rating: 'B'}, 'Other saved');
    ProductionEdits.beginSession(f.app);
    const postimage = f.texts.get(f.file.path), writes = f.writes.length;
    await expect(oldUndo()).rejects.toThrow(refused);
    await expect(f.edits.edit(f.file, {Rating: 'C'}, 'Saved')).rejects.toThrow(refused);
    expect(f.texts.get(f.file.path)).toBe(postimage);expect(f.writes).toHaveLength(writes);
    const fresh = new ProductionEdits(f.app, f.notice), undo = await fresh.edit(f.file, {Rating: 'C'}, 'Saved');
    expect(f.texts.get(f.file.path)).toContain('Rating: C');await undo();expect(f.texts.get(f.file.path)).toBe(postimage);
});

it('view-only unload does not dispose an already dispatched write or its Undo', async () => {
    const f = fixture(), view = new (await import('./obsidian-mock')).Component();view.load();
    const process = f.raw.vault.process.bind(f.raw.vault);
    vi.spyOn(f.raw.vault, 'process').mockImplementationOnce(async (target, change) => {view.unload();return process(target, change);});
    const undo = await f.edits.edit(f.file, {Rating: 'B'}, 'Saved');
    expect(f.notice).toHaveBeenCalledOnce();await undo();expect(f.texts.get(f.file.path)).toBe(BEFORE);
});


it('reload does not revive a pending callback captured by the old session', async () => {
    const f = fixture(), process = f.raw.vault.process.bind(f.raw.vault);
    let release!: () => void;
    vi.spyOn(f.raw.vault, 'process').mockImplementationOnce(async (target, change) => {await new Promise<void>(resolve => {release = resolve;});return process(target, change);});
    const pending = f.edits.edit(f.file, {Rating: 'B'}, 'Old saved');
    unloaded(f.app);ProductionEdits.beginSession(f.app);
    await new ProductionEdits(f.app, f.notice).edit(f.file, {Rating: 'C'}, 'New saved');
    const current = f.texts.get(f.file.path);f.notice.mockClear();release();
    await expect(pending).rejects.toThrow(refused);
    expect(f.texts.get(f.file.path)).toBe(current);expect(f.writes).toHaveLength(1);expect(f.notice).not.toHaveBeenCalled();
});

it.each(['personal', 'playlists', 'replace'])('unload immediately before %s Undo callback refuses without writing', async route => {
    const f = fixture(), undo = route === 'playlists' ? await f.edits.editMany([{file: f.file, patch: {Playlists: ['[[New]]']}, expectedContent: BEFORE}], 'Saved', {preservePlaylists: true})
        : route === 'replace' ? await f.edits.replace([{file: f.file, before: BEFORE, after: BEFORE + 'Replacement\n'}], 'Saved')
        : await f.edits.edit(f.file, {Rating: 'B'}, 'Saved');
    const process = f.raw.vault.process.bind(f.raw.vault), current = f.texts.get(f.file.path), writes = f.writes.length;
    f.notice.mockClear();
    vi.spyOn(f.raw.vault, 'process').mockImplementationOnce(async (target, change) => {unloaded(f.app);return process(target, change);});
    await expect(undo()).rejects.toThrow(refused);
    expect(f.texts.get(f.file.path)).toBe(current);expect(f.writes).toHaveLength(writes);expect(f.notice).not.toHaveBeenCalled();
});

it.each(['verified', 'different bytes', 'unloaded', 'expired'] as const)('keeps optional %s feedback separate from the save and Undo receipt', async outcome => {
    const f = fixture(), after = BEFORE.replace('Rating: A', 'Rating: B'), pulse = vi.fn();
    let finish!: (text: string) => void;
    vi.spyOn(f.raw.vault.adapter, 'read').mockImplementationOnce(() => new Promise<string>(resolve => {finish = resolve;}));
    const now = vi.spyOn(performance, 'now').mockReturnValue(10);
    try {
        const undo = await f.edits.replace([{file: f.file, before: BEFORE, after}], 'Saved', undefined, {onVerifiedChange: pulse});
        expect(typeof undo).toBe('function');
        expect(pulse).not.toHaveBeenCalled();
        if (outcome === 'unloaded') ProductionEdits.dispose(f.app);
        if (outcome === 'expired') now.mockReturnValue(2000);
        finish(outcome === 'different bytes' ? 'A later edit' : after);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(pulse).toHaveBeenCalledTimes(outcome === 'verified' ? 1 : 0);
        if (outcome !== 'unloaded') {
            await undo();
            expect(f.texts.get(f.file.path)).toBe(BEFORE);
            expect(pulse).toHaveBeenCalledTimes(outcome === 'verified' ? 1 : 0);
        }
    } finally {now.mockRestore();}
});

it('does not read back for feedback on an unchanged replacement', async () => {
    const f = fixture(), pulse = vi.fn(), read = vi.spyOn(f.raw.vault.adapter, 'read');
    await f.edits.replace([{file: f.file, before: BEFORE, after: BEFORE}], 'Unchanged', undefined, {onVerifiedChange: pulse});
    expect(read).not.toHaveBeenCalled();
    expect(pulse).not.toHaveBeenCalled();
});
