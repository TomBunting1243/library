import {afterEach, describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {clearReportedErrors} from '../src/error-report';
import {QueueJournal, QueuePartialError} from '../src/queue-journal';
import {createMockApp} from './obsidian-mock';

afterEach(() => {vi.restoreAllMocks(); clearReportedErrors();});

function fixture(route: 'Year Rank' | 'Queue Position') {
    const h = createMockApp(), {vault} = h.app;
    // Year Rank passes a batch scope even when both members are ordinary Movies.
    // Plain queue preparation uses vault.read, which strips a leading BOM.
    Object.assign(vault, {readBinary: async (file: TFile) => new TextEncoder().encode(await vault.adapter.read(file.path)).buffer});
    const member = (title: string, old: number, next: number) => {
        const before = '\uFEFF' + ['---', 'Type: movie', 'Title: ' + title, 'Status: Queue', route + ': ' + old,
            'Private: [one, two] # preserve', '---', '', 'My words about ' + title + '.  ', ''].join('\r\n');
        const after = before.replace(route + ': ' + old, route + ': ' + next);
        const path = 'Library/Movies/' + title + '.md', file = h.addFile(path, before) as unknown as TFile;
        return {file, path, before, after, old, next};
    };
    const a = member('Harbour', 1, 2), b = member('Ferry', 2, 1);
    const journal = new QueueJournal(h.app);
    const move = () => route === 'Year Rank'
        ? journal.setYearRanks([a, b].map(x => ({file: x.file, expectedPath: x.path, expectedMedium: 'movie', expectedRank: x.old, rank: x.next})), {active: () => true})
        : journal.setPositions([a, b].map(x => ({file: x.file, position: x.next})));
    const publish = vault.process.bind(vault), inspect = vi.spyOn(vault.adapter, 'read');
    const denied: string[] = [];
    const denyNext = () => inspect.mockImplementationOnce(async path => {
        denied.push(path);
        throw Error('Verification temporarily unavailable');
    });
    const writes = () => h.writes.map(({path, content}) => [path, content]);
    const status = (undoEntries: number) => expect(journal.status()).toEqual({pending: false, undoEntries});
    return {...h, vault, a, b, journal, move, publish, denyNext, denied, writes, status};
}

describe.each(['Year Rank', 'Queue Position'] as const)('Unconfirmed ordinary Movie group · %s', route => {
    it.each(['committed', 'unpublished', 'foreign prose', 'changed BOM', 'replaced handle'] as const)(
        'retains only the uninspectable second offer and never guesses on retry · %s', async outcome => {
            const f = fixture(route), {a, b, journal} = f;
            const lost = Error('Second save acknowledgement lost');
            const process = vi.spyOn(f.vault, 'process').mockImplementationOnce(f.publish).mockImplementationOnce(async (file, edit) => {
                expect(file).toBe(b.file);
                if (outcome === 'unpublished') expect(edit(f.texts.get(b.path)!)).toBe(b.after);
                else await f.publish(file, edit);
                f.denyNext();
                throw lost;
            });
            const failure: unknown = await f.move().catch((error: unknown) => error);
            expect(f.denied).toEqual([b.path]);
            expect(process.mock.calls.map(([file]) => file.path)).toEqual([a.path, b.path, a.path]);
            const initial = [[a.path, a.after], ...(outcome === 'unpublished' ? [] : [[b.path, b.after]]), [a.path, a.before]];
            expect(f.writes()).toEqual(initial);
            expect(f.texts.get(a.path)).toBe(a.before);
            expect(f.texts.get(b.path)).toBe(outcome === 'unpublished' ? b.before : b.after);
            expect(failure).toBeInstanceOf(QueuePartialError);
            const {undoId, remaining} = failure as QueuePartialError;
            expect(remaining).toBe(1);
            f.status(1);
            // A already rolled back. Its later edit must neither block nor be replayed by B's recovery.
            const peer = a.before + 'Later peer edit.\r\n';
            f.texts.set(a.path, peer);
            process.mockClear();
            if (outcome === 'foreign prose' || outcome === 'changed BOM' || outcome === 'replaced handle') {
                const foreign = outcome === 'foreign prose' ? b.after + 'Later independent edit.\r\n'
                    : outcome === 'changed BOM' ? b.after.slice(1) : b.after;
                if (outcome === 'replaced handle') f.addFile(b.path, foreign);
                else f.texts.set(b.path, foreign);
                await expect(journal.undo(undoId)).rejects.toThrow(/file changed/iu);
                expect(process).not.toHaveBeenCalled();
                expect(f.texts.get(b.path)).toBe(foreign);
                expect(f.writes()).toEqual(initial);
                f.status(1);
            } else {
                await journal.undo(undoId);
                expect(process.mock.calls.map(([file]) => file.path)).toEqual(outcome === 'committed' ? [b.path] : []);
                expect(f.writes()).toEqual(outcome === 'committed' ? [...initial, [b.path, b.before]] : initial);
                expect(f.texts.get(b.path)).toBe(b.before);
                f.status(0);
                await expect(journal.undo(undoId)).rejects.toThrow('Undo unavailable');
            }
            expect(f.texts.get(a.path)).toBe(peer);
        });

    it.each(['committed', 'unpublished', 'later edit', 'stale peer'] as const)(
        'retries an Undo with a rejected restore and unreadable verification · %s', async outcome => {
            const f = fixture(route), {a, b, journal} = f;
            const {id} = await f.move();
            const process = vi.spyOn(f.vault, 'process').mockImplementationOnce(async (file, edit) => {
                expect(file).toBe(b.file);
                if (outcome === 'unpublished') expect(edit(f.texts.get(b.path)!)).toBe(b.before);
                else await f.publish(file, edit);
                f.denyNext();
                throw Error('Restore acknowledgement lost');
            });
            await expect(journal.undo(id)).rejects.toThrow();
            expect(f.denied).toEqual([b.path]);
            expect(process).toHaveBeenCalledTimes(1);
            const initial = [[a.path, a.after], [b.path, b.after], ...(outcome === 'unpublished' ? [] : [[b.path, b.before]])];
            expect(f.writes()).toEqual(initial);
            f.status(1);
            process.mockClear();
            if (outcome === 'later edit' || outcome === 'stale peer') {
                const target = outcome === 'later edit' ? b : a;
                f.texts.set(target.path, f.texts.get(target.path)! + 'Later prose.\r\n');
                const snapshot = new Map(f.texts);
                await expect(journal.undo(id)).rejects.toThrow(/file changed/iu);
                expect(process).not.toHaveBeenCalled();
                expect(f.writes()).toEqual(initial);
                expect(f.texts).toEqual(snapshot);
                f.status(1);
                return;
            }
            await journal.undo(id);
            expect(process.mock.calls.map(([file]) => file.path)).toEqual(outcome === 'committed' ? [a.path] : [b.path, a.path]);
            expect(f.writes()).toEqual([[a.path, a.after], [b.path, b.after], [b.path, b.before], [a.path, a.before]]);
            expect(f.texts.get(a.path)).toBe(a.before);
            expect(f.texts.get(b.path)).toBe(b.before);
            f.status(0);
            await expect(journal.undo(id)).rejects.toThrow('Undo unavailable');
        });

    it('retains the first peer when the second save fails and compensation loses its reply and verification', async () => {
        const f = fixture(route), {a, b, journal} = f;
        const process = vi.spyOn(f.vault, 'process').mockImplementationOnce(f.publish)
            .mockRejectedValueOnce(Error('Second save failed before callback'))
            .mockImplementationOnce(async (file, edit) => {
                await f.publish(file, edit);
                f.denyNext();
                throw Error('Rollback acknowledgement lost');
            });
        const failure: unknown = await f.move().catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(QueuePartialError);
        expect((failure as QueuePartialError).remaining).toBe(1);
        expect(f.denied).toEqual([a.path]);
        expect(f.writes()).toEqual([[a.path, a.after], [a.path, a.before]]);
        expect(f.texts.get(b.path)).toBe(b.before);
        f.status(1);
        process.mockClear();
        await journal.undo((failure as QueuePartialError).undoId);
        expect(process).not.toHaveBeenCalled();
        expect(f.texts.get(a.path)).toBe(a.before);
        f.status(0);
    });

    it('refuses an ordinary Undo when a user has already restored the exact original bytes', async () => {
        const f = fixture(route), {a, b, journal} = f;
        const {id} = await f.move();
        f.texts.set(b.path, b.before);
        const process = vi.spyOn(f.vault, 'process');
        await expect(journal.undo(id)).rejects.toThrow(/file changed/iu);
        expect(process).not.toHaveBeenCalled();
        expect(f.texts.get(a.path)).toBe(a.after);
        expect(f.texts.get(b.path)).toBe(b.before);
        f.status(1);
    });

    it('does not retain a second save rejected before offering any bytes', async () => {
        const f = fixture(route), {a, b} = f;
        const denied = Error('Write not started');
        vi.spyOn(f.vault, 'process').mockImplementationOnce(f.publish).mockRejectedValueOnce(denied);
        await expect(f.move()).rejects.toBe(denied);
        expect(f.writes()).toEqual([[a.path, a.after], [a.path, a.before]]);
        expect(f.texts.get(b.path)).toBe(b.before);
        f.status(0);
    });
});
