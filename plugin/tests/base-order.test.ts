import {expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {orderMedium} from '../src/base-order';
import {ProductionEdits} from '../src/production-edits';
import {QueueJournal} from '../src/queue-journal';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {createMockApp, TFolder} from './obsidian-mock';

const folder = 'Library/Movies';
const scope = {active: () => true};
function setup(field: 'Year Rank' | 'Queue Position', status = field === 'Year Rank' ? 'Completed' : 'Queue') {
    const h = createMockApp();
    h.files.set(folder, new TFolder(folder));
    const readMediaFolders = () => ({revision: 1, selection: {version: 1, paths: {movie: folder}}});
    ProductionEdits.beginSession(h.app, {scopedBooks: true, readMediaFolders});
    const journal = new QueueJournal(h.app);
    Object.assign(h.app.vault, {configDir: '.obsidian', getFolderByPath: (path: string) => h.files.get(path) ?? null,
        readBinary: async (file: TFile) => new TextEncoder().encode(h.texts.get(file.path)).buffer});
    Object.assign(h.raw.metadataCache, {getFileCache: (file: TFile) => ({frontmatter: splitMediaFrontmatter(h.texts.get(file.path)!).fm})});
    const add = (name: string, old = '7', type = 'movie', root = folder) => {
        const before = ['---', 'Type: ' + type, 'Status: ' + status, field + ': ' + old, '---', 'Human prose.  ', ''].join('\r\n');
        const file = h.addFile(root + '/' + name + '.md', before) as unknown as TFile;
        return {file, before, expectedPath: file.path};
    };
    type Item = ReturnType<typeof add>;
    const save = (items: Item[], expected: number | null = 7, peers: Item[] = []) => field === 'Year Rank'
        ? journal.setYearRanks(items.map((item, i) => ({...item, rank: i + 1, expectedRank: expected})), scope,
            peers.map(item => ({...item, expectedRank: expected})))
        : journal.setPositions(items.map((item, i) => ({...item, position: i + 1, expectedQueuePosition: expected})), scope,
            peers.map(item => ({...item, expectedQueuePosition: expected})));
    return {...h, add, save, journal};
}

for (const field of ['Year Rank', 'Queue Position'] as const) {
    it.each(['recipe', 'wrong status', 'malformed', 'stale target', 'stale peer', 'episode', 'renamed'])(
        field + ' refuses a whole selection with %s', async reason => {
            const h = setup(field, reason === 'wrong status' ? 'Index' : undefined);
            const a = h.add('A', reason === 'malformed' ? 'null' : '7');
            const b = h.add('B', reason === 'malformed' ? '[7]' : reason.startsWith('stale') ? '99' : '7',
                reason === 'recipe' ? 'recipe' : reason === 'episode' ? 'tv-episode' : 'movie',
                reason === 'recipe' ? 'Library/Recipes' : folder);
            if (reason === 'renamed') b.file.path = folder + '/Moved.md';
            const peer = reason === 'stale peer';
            await expect(h.save(peer ? [a] : [a, b], reason === 'malformed' ? null : 7, peer ? [b] : [])).rejects.toThrow();
            expect(h.writes).toHaveLength(0);
        });
    it(field + ' checks unchanged peers at the second transform and compensates the first note', async () => {
        const h = setup(field), a = h.add('A'), b = h.add('B'), c = h.add('C');
        const publish = h.app.vault.process.bind(h.app.vault);
        vi.spyOn(h.app.vault, 'process').mockImplementation(async (file, edit) => {
            if (file === b.file) {
                c.file.stat.mtime++;
                h.texts.set(c.file.path, c.before + 'Later edit.');
            }
            return publish(file, edit);
        });
        await expect(h.save([a, b], 7, [c])).rejects.toThrow();
        expect(h.writes.map(x => x.path)).toEqual([a.file.path, a.file.path]);
        expect(h.texts.get(a.file.path)).toBe(a.before);
        expect(h.texts.get(c.file.path)).toBe(c.before + 'Later edit.');
    });
    it(field + ' restores exact grouped bytes on Undo and refuses a second Undo', async () => {
        const h = setup(field), items = [h.add('A'), h.add('B')];
        const result = await h.save(items);
        expect(result.changed).toBe(2);
        expect(h.texts.get(items[0].file.path)).toBe(items[0].before.replace(': 7', ': 1'));
        await h.journal.undo(result.id);
        for (const item of items) expect(h.texts.get(item.file.path)).toBe(item.before);
        await expect(h.journal.undo(result.id)).rejects.toThrow();
    });
}
it('requires a real title and valid order scalar', () => {
    const movie = {Type: 'movie', Status: 'Queue'};
    for (const bad of [true, [1], '7 hours', '0x10', '  ', Infinity]) {
        expect(orderMedium(folder + '/A.md', {...movie, 'Queue Position': bad}, 'Queue Position')).toBeUndefined();
    }
    expect(orderMedium(folder + '/A.md', {...movie, 'Queue Position': -0.5}, 'Queue Position')).toBe('movie');
    expect(orderMedium('Reading/A.md', {Type: 'Book', status: 'Read'}, 'Year Rank')).toBe('book');
    expect(orderMedium('Library/TV/A.md', {Type: 'tv', Status: 'Queue'}, 'Queue Position')).toBe('tv');
    expect(orderMedium('Library/Video Games/A.md', {Type: 'game', Status: 'Queue'}, 'Queue Position')).toBe('game');
});
