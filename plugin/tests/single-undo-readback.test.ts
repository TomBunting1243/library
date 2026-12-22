import type {TFile} from 'obsidian';
import {afterEach, expect, it, vi} from 'vitest';
import {ProductionEdits} from '../src/production-edits';
import {createMockApp} from './obsidian-mock';

const original = '\uFEFF---\r\nType: Movie\r\nStatus: Queue\r\nQueue Position: 9\r\nPrivate: [one, two] # keep\r\n---\r\nMy own prose.  \r\n';
const at = (position: number) => original.replace('Position: 9', 'Position: ' + position);
afterEach(() => {vi.restoreAllMocks();});

async function fixture(playlist = false) {
    const h = createMockApp(), vault = h.raw.vault, publish = vault.process, read = vault.adapter.read;
    const file = h.addFile('Library/Movies/Pier.md', original) as unknown as TFile;
    ProductionEdits.beginSession(h.app);
    const notice = vi.fn<(label: string, undo?: () => unknown) => void>(), finished = vi.fn<() => void>();
    const save = (n: number, label: string) => new ProductionEdits(h.app, notice)
        .edit(file, {'Queue Position': n}, label, undefined, label === 'B' ? finished : undefined);
    const undoA = await save(1, 'A');
    if (playlist) {
        await new ProductionEdits(h.app, notice).editMany([{file, patch: {Playlists: ['[[Work]]']}, expectedContent: at(1)}],
            'B', {preservePlaylists: true}, finished);
    } else await save(2, 'B');
    const postimage = await read(file.path);
    if (playlist) expect(postimage).toContain('[[Work]]');
    else expect(postimage).toBe(at(2));
    const undoB = notice.mock.calls[1][1]!;
    const writes = () => h.writes.map(w => w.content);
    const interrupt = async () => {
        const reads = vi.spyOn(vault.adapter, 'read');
        vi.spyOn(vault, 'process').mockImplementationOnce(async (target, transform) => {
            const saved = await publish(target, transform);
            // Fail only the first receipt read after the host has persisted and acknowledged Undo.
            reads.mockRejectedValueOnce(Error('Temporary readback failure'));
            return saved;
        });
        const failure: unknown = await Promise.resolve(undoB()).catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(Error);
        expect(finished).not.toHaveBeenCalled();
        expect(await read(file.path)).toBe(at(1));
        expect(writes()).toEqual([at(1), postimage, at(1)]);
        return failure;
    };
    return {h, file, save, undoA, undoB, writes, finished, interrupt, postimage};
}

it.each([false, true])('verifies B without rewriting and hands the note back to A (playlist %s)', async playlist => {
    const f = await fixture(playlist);
    expect.soft(await f.interrupt()).toMatchObject({retryableUndo: true});
    await expect(f.undoA()).rejects.toThrow();
    await expect(f.undoB()).resolves.toBeUndefined();
    expect(f.finished).toHaveBeenCalledOnce();
    expect(f.writes()).toEqual([at(1), f.postimage, at(1)]);
    await f.undoA();
    expect(f.writes()).toEqual([at(1), f.postimage, at(1), original]);
    expect(f.h.texts.get(f.file.path)).toBe(original);
});

it('rejects B’s interrupted Undo if a newer writer has recreated the exact preimage', async () => {
    const f = await fixture();
    await f.interrupt();
    await f.save(3, 'Move');
    const undoC = await f.save(1, 'C');
    await expect(f.undoB()).rejects.toThrow();
    await expect(f.undoA()).rejects.toThrow();
    expect(f.finished).not.toHaveBeenCalled();
    expect(f.writes()).toEqual([at(1), at(2), at(1), at(3), at(1)]);
    await undoC();
    expect(f.h.texts.get(f.file.path)).toBe(at(3));
});

it('does not settle an unattempted Undo just because the old bytes returned', async () => {
    const f = await fixture();
    f.h.texts.set(f.file.path, at(1));
    await expect(f.undoB()).rejects.toThrow();
    await expect(f.undoA()).rejects.toThrow();
    expect(f.finished).not.toHaveBeenCalled();
    expect(f.writes()).toEqual([at(1), at(2)]);
});
