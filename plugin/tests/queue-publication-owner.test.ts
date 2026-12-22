import type {TFile} from 'obsidian';
import {describe, expect, it, vi} from 'vitest';
import {ProductionEdits} from '../src/production-edits';
import {QueueJournal, QueuePartialError} from '../src/queue-journal';
import {createMockApp} from './obsidian-mock';

const before = '\uFEFF---\r\nType: Movie\r\nStatus: Queue\r\nQueue Position: 9\r\nPrivate: [one, two] # keep\r\n---\r\nMy own prose.';
const after = before.replace('Position: 9', 'Position: 1');

function fixture() {
    const h = createMockApp(), vault = h.raw.vault;
    const file = h.addFile('Library/Movies/Harbour.md', before) as unknown as TFile;
    ProductionEdits.beginSession(h.app);
    const journal = new QueueJournal(h.app), notice = vi.fn(), edits = new ProductionEdits(h.app, notice);
    const queue = async (position: number) => {
        const {id} = await journal.setPositions([{file, position}]);
        return () => journal.undo(id);
    };
    const production = (position: number) => edits.edit(file, {'Queue Position': position}, 'Position updated');
    const read = () => vault.adapter.read(file.path);
    const writes = () => h.writes.map(write => write.content);
    return {file, vault, journal, notice, edits, queue, production, read, writes};
}

describe('queue and production edits on the same note', () => {
    it('does not compensate a lost queue reply over a later production save of the same bytes', async () => {
        const f = fixture(), publish = f.vault.process;
        let undoLatest!: () => Promise<void>;
        vi.spyOn(f.vault, 'process').mockImplementationOnce(async (file, change) => {
            await publish(file, change);
            await f.production(9);
            undoLatest = await f.production(1);
            throw Error('Queue acknowledgement lost');
        });
        const failure = await f.queue(1).catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(Error);
        if (failure instanceof QueuePartialError) await expect(f.journal.undo(failure.undoId)).rejects.toThrow();
        expect(f.writes()).toEqual([after, before, after]);
        expect(await f.read()).toBe(after);
        await undoLatest();
        expect(await f.read()).toBe(before);
    });

    it.each(['queue', 'production'] as const)('refuses stale %s Undo after the other writer recreates its bytes', async actor => {
        const f = fixture(), other = actor === 'queue' ? f.production : f.queue;
        const undoFirst = await f[actor](1);
        await other(9);
        const undoLatest = await other(1);
        await expect(undoFirst()).rejects.toThrow();
        expect(f.writes()).toEqual([after, before, after]);
        expect(await f.read()).toBe(after);
        await undoLatest();
        expect(await f.read()).toBe(before);
    });

    it('allows queue Undo after undoing the intervening production edit', async () => {
        const f = fixture(), undoQueue = await f.queue(1), undoEdit = await f.production(9);
        await undoEdit();
        expect(await f.read()).toBe(after);
        await undoQueue();
        expect(f.writes()).toEqual([after, before, after, before]);
        expect(await f.read()).toBe(before);
        expect(f.journal.status().undoEntries).toBe(0);
    });

    it.each(['editMany', 'replace'] as const)('rejects duplicate targets in %s before the first write', async method => {
        const f = fixture(), {file} = f;
        const action = method === 'editMany'
            ? f.edits.editMany([{file, patch: {'Queue Position': 1}}, {file, patch: {'Queue Position': 9}}], 'Duplicate')
            : f.edits.replace([{file, before, after}, {file, before: after, after: before}], 'Duplicate');
        await expect(action).rejects.toThrow();
        expect(f.writes()).toEqual([]);
        expect(await f.read()).toBe(before);
        expect(f.notice).not.toHaveBeenCalled();
        expect(f.journal.status().undoEntries).toBe(0);
    });
});
