import {expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {MOVIE_PREVIEW_ROOT} from '../src/movie-writer';
import {captureOrderScope, orderMedium} from '../src/base-order';
import {ProductionEdits} from '../src/production-edits';
import {QueueJournal} from '../src/queue-journal';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {createMockApp, TFolder} from './obsidian-mock';

function setup(kind: 'movie' | 'game' | 'tv' | 'book', rank = false) {
    const h = createMockApp(), root = 'My collection', field = rank ? 'Year Rank' : 'Queue Position';
    const selection = {version: 1, paths: {[kind]: root}};
    const revision = {revision: 1, selection};
    const read = () => revision;
    const member = vi.fn(() => true);
    h.files.set(root, new TFolder(root));
    Object.assign(h.app.vault, {configDir: '.obsidian', getFolderByPath: (path: string) => h.files.get(path) ?? null,
        readBinary: async (file: TFile) => new TextEncoder().encode(h.texts.get(file.path)).buffer});
    Object.assign(h.raw.metadataCache, {getFileCache: (file: TFile) => ({frontmatter: splitMediaFrontmatter(h.texts.get(file.path)!).fm})});
    ProductionEdits.beginSession(h.app, {scopedBooks: true, readMediaFolders: read});
    const journal = new QueueJournal(h.app);
    const before = ['---','Type: ' + kind, 'Status: ' + (rank ? 'Completed' : 'Queue'), field + ': 8', 'tags: [own]', 'custom: yes # keep', '---', 'My text.', ''].join('\r\n');
    const file = h.addFile(root + '/A.md', before) as unknown as TFile;
    const save = () => {
        const scope = captureOrderScope(h.app, read, () => true, member)!;
        const target = {file, expectedPath: file.path};
        return rank ? journal.setYearRanks([{...target, rank: 1, expectedRank: 8}], scope)
            : journal.setPositions([{...target, position: 1, expectedQueuePosition: 8}], scope);
    };
    return {...h, file, member, revision, save, before, journal};
}

for (const rank of [false, true]) {
    it.each(['movie','tv','game','book'] as const)('orders selected %s titles and restores exact bytes, rank=' + rank, async kind => {
        const h = setup(kind, rank);
        const result = await h.save();
        expect(h.texts.get(h.file.path)).toBe(h.before.replace(': 8', ': 1'));
        await h.journal.undo(result.id);
        expect(h.texts.get(h.file.path)).toBe(h.before);
    });
}
it('refuses preview markers even beneath the old preview root and conflicting order properties', () => {
    expect(orderMedium(MOVIE_PREVIEW_ROOT + '/A.md', {Type:'movie', Status:'Queue', jack_preview_of:'A'}, 'Queue Position')).toBeUndefined();
    expect(orderMedium('Library/Movies/A.md', {Type:'movie', Status:'Queue', 'queue position':3}, 'Queue Position')).toBeUndefined();
});
it('requires indexed membership and current settings at publication', async () => {
    const h = setup('movie');
    h.member.mockReturnValue(false);
    await expect(h.save()).rejects.toThrow();
    h.member.mockReturnValue(true);
    const publish = h.app.vault.process.bind(h.app.vault);
    vi.spyOn(h.app.vault, 'process').mockImplementation(async (file, edit) => {
        h.revision.revision++;
        return publish(file, edit);
    });
    await expect(h.save()).rejects.toThrow();
    expect(h.writes).toHaveLength(0);
});
it('refuses a different title on disk when the cache still matches', async () => {
    const h = setup('movie');
    Object.assign(h.raw.metadataCache, {getFileCache: () => ({frontmatter: splitMediaFrontmatter(h.before).fm})});
    h.texts.set(h.file.path, h.before.replace('movie', 'recipe'));
    await expect(h.save()).rejects.toThrow();
    expect(h.writes).toHaveLength(0);
});
it('does not restore a replacement folder or overwrite newer text', async () => {
    const h = setup('game');
    const result = await h.save();
    const newer = h.texts.get(h.file.path) + 'Later change';
    h.texts.set(h.file.path, newer);
    await expect(h.journal.undo(result.id)).rejects.toThrow();
    expect(h.texts.get(h.file.path)).toBe(newer);
    const other = setup('tv');
    const saved = await other.save();
    other.files.set('My collection', new TFolder('My collection'));
    await expect(other.journal.undo(saved.id)).rejects.toThrow();
    expect(other.writes).toHaveLength(1);
});
it('compensates the first custom title if the next title loses membership', async () => {
    const h = setup('game');
    const next = h.addFile('My collection/B.md', h.before) as unknown as TFile;
    const scope = captureOrderScope(h.app, () => h.revision, () => true, (_kind, file) =>
        file !== next || h.writes.length === 0)!;
    await expect(h.journal.setPositions([h.file, next].map((file, i) => ({
        file, expectedPath: file.path, expectedQueuePosition: 8, position: i + 1
    })), scope)).rejects.toThrow();
    expect(h.writes.map(write => write.path)).toEqual([h.file.path, h.file.path]);
    for (const file of [h.file, next]) expect(h.texts.get(file.path)).toBe(h.before);
});
