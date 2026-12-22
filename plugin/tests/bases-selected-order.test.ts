import {expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {LEGACY_MEDIA_FOLDERS, type MediaFolderSelection} from '../src/media-folders';
import {MOVIE_PREVIEW_ROOT} from '../src/movie-writer';
import {captureOrderScope, orderMedium} from '../src/base-order';
import {ProductionEdits} from '../src/production-edits';
import {QueueJournal} from '../src/queue-journal';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {createMockApp, TFolder} from './obsidian-mock';

function setup(kind: 'movie' | 'game' | 'tv' | 'book', rank = false, defaults = false) {
    const h = createMockApp(), root = defaults ? LEGACY_MEDIA_FOLDERS[kind] : 'My collection', field = rank ? 'Year Rank' : 'Queue Position';
    const selection: MediaFolderSelection | undefined = defaults ? undefined : {version: 1, paths: {[kind]: root}};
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
    return {...h, root, file, member, revision, save, before, journal};
}

for (const rank of [false, true]) for (const defaults of [false, true]) {
    it.each(['movie','tv','game','book'] as const)('orders %s titles and restores exact bytes, rank=' + rank + ', defaults=' + defaults, async kind => {
        const h = setup(kind, rank, defaults);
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

it.each(['move', 'stale peer', 'changed revision', 'replaced folder'] as const)
('move to top in a mixed default-folder queue with a scoped Book witness: %s', async scenario => {
    const h = setup('movie', false, true), read = () => h.revision;
    const shelf = LEGACY_MEDIA_FOLDERS.book;
    h.files.set(shelf, new TFolder(shelf));
    const book = h.addFile(shelf + '/B.md', h.before.replace('Type: movie','Type: book').replace('Position: 8','Position: 1')) as unknown as TFile;
    const original = h.texts.get(book.path)!;
    const scope = captureOrderScope(h.app, read, () => true, h.member)!;
    // These are the exact target and peer witnesses passed by the Base menu.
    const save = () => h.journal.setPositions([{file:h.file, expectedPath:h.file.path, position:0, expectedQueuePosition:8, expectedContent:h.before}],
        scope, [{file:h.file, expectedPath:h.file.path, expectedQueuePosition:8},{file:book, expectedPath:book.path, expectedQueuePosition:1}]);
    if (scenario === 'stale peer') {
        h.texts.set(book.path,original.replace('Position: 1','Position: 2'));
    } else if (scenario !== 'move') {
        const publish=h.app.vault.process.bind(h.app.vault);
        vi.spyOn(h.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            if (scenario === 'changed revision') h.revision.revision++;
            else h.files.set(shelf,new TFolder(shelf));
            return publish(file,edit);
        });
    }
    if (scenario !== 'move') {
        await expect(save()).rejects.toThrow();
        expect(h.writes).toHaveLength(0);expect(h.texts.get(h.file.path)).toBe(h.before);
        return;
    }
    const result=await save();
    expect(h.texts.get(h.file.path)).toBe(h.before.replace('Position: 8','Position: 0'));
    expect(h.texts.get(book.path)).toBe(original);
    await h.journal.undo(result.id);
    expect(h.texts.get(h.file.path)).toBe(h.before);
    expect(h.writes.map(write => write.path)).toEqual([h.file.path,h.file.path]);
});
it.each([true,false])('refuses a changed implicit/explicit folder mode even at the same revision: initial implicit=%s',async initiallyImplicit=>{
    const h=setup('movie',false,true), explicit={version:1, paths:LEGACY_MEDIA_FOLDERS};
    h.revision.selection=initiallyImplicit ? undefined : explicit;
    const scope=captureOrderScope(h.app,()=>h.revision,()=>true,h.member)!;
    const publish=h.app.vault.process.bind(h.app.vault);
    vi.spyOn(h.app.vault,'process').mockImplementationOnce((file,edit)=>{
        h.revision.selection=initiallyImplicit ? explicit : undefined;
        return publish(file,edit);
    });
    await expect(h.journal.setPositions([{file:h.file,expectedPath:h.file.path,position:0,expectedQueuePosition:8}],scope)).rejects.toThrow();
    expect(h.writes).toHaveLength(0);expect(h.texts.get(h.file.path)).toBe(h.before);
});
it('does not fall back when a real selection leaves a medium unassigned',async()=>{
    const h=setup('movie',false,true);
    h.revision.selection={version:1, paths:{}};
    await expect(h.save()).rejects.toThrow();
    expect(h.writes).toHaveLength(0);
});

for (const field of ['queue', 'year rank'] as const) it.each(['movie', 'tv', 'game'] as const)('keeps an acknowledged %s ' + field + ' save when only its cache is evicted, with byte-exact Undo', async kind => {
    const h = setup(kind, field === 'year rank', true);
    const cache = h.app.metadataCache.getFileCache.bind(h.app.metadataCache);
    vi.spyOn(h.app.metadataCache, 'getFileCache').mockImplementation(file =>
        file === h.file && h.writes.length ? null : cache(file));
    const result = await h.save();
    expect(h.writes).toHaveLength(1);
    expect(h.texts.get(h.file.path)).toBe(h.before.replace(': 8', ': 1'));
    await h.journal.undo(result.id);
    expect(h.texts.get(h.file.path)).toBe(h.before);
});

for (const kind of ['movie', 'tv', 'game'] as const) it.each(['wrong target role', 'missing peer cache', 'superseded owner', 'replaced folder'] as const)
('refuses a scoped ' + kind + ' order with %s after publication', async scenario => {
    const h = setup(kind, false, true), original = h.before.replace('Position: 8', 'Position: 2');
    const peer = h.addFile(h.root + '/B.md', original) as unknown as TFile;
    const scope = captureOrderScope(h.app, () => h.revision, () => true, h.member)!;
    const cache = h.app.metadataCache.getFileCache.bind(h.app.metadataCache);
    const {claimPublication} = await import('../src/publication-owner');
    let disturbed = false;
    vi.spyOn(h.app.metadataCache, 'getFileCache').mockImplementation(file => {
        if (!h.writes.length) return cache(file);
        if (scenario === 'missing peer cache' && file === peer) return null;
        if (file !== h.file) return cache(file);
        if (scenario === 'wrong target role') return {frontmatter: {...cache(file)?.frontmatter, Type: 'book'}};
        if (scenario === 'superseded owner' && !disturbed) {
            disturbed = true;
            claimPublication(file, 'intermediate text', h.texts.get(file.path)!);
        }
        if (scenario === 'replaced folder' && !disturbed) {
            disturbed = true;
            h.files.set(h.root, new TFolder(h.root));
        }
        return null;
    });
    await expect(h.journal.setPositions([{file: h.file, position: 1, expectedQueuePosition: 8}], scope,
        [{file: peer, expectedQueuePosition: 2}])).rejects.toThrow();
    expect(h.texts.get(peer.path)).toBe(original);
    if (scenario === 'superseded owner' || scenario === 'replaced folder') expect(h.writes).toHaveLength(1);
    else expect(h.texts.get(h.file.path)).toBe(h.before);
});
