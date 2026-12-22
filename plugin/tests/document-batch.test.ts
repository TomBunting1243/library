import {expect, it, vi} from 'vitest';
import type LibraryPlugin from '../src/main';
import {previewBatch} from '../src/document-batch';
import {arrangeExisting} from '../src/document-layout';
import {exampleNote} from '../src/document-actions';
import {stockTemplate} from '../src/document-template';
import {createMockApp, TFile, TFolder} from './obsidian-mock';

const encoder = new TextEncoder();
const folder = 'Library/Movies';
const stock = stockTemplate('movie');
const body = [...stock.split('\n\n').slice(0,2), ...stock.split('\n\n').slice(2).reverse()].join('\n\n');

function fixture() {
    const m = createMockApp();
    const dir = new TFolder(folder);
    m.files.set(folder,dir);
    const before = exampleNote('movie',stock).content;
    const add = (name:string, text = before) => {
        const file = m.addFile(folder + '/' + name + '.md',text);
        file.stat.size = encoder.encode(text).length;
        return file;
    };
    const a = add('A'), b = add('B'), c = add('C');
    const vault = m.raw.vault;
    const links: Record<string,Record<string,number>> = {};
    Object.assign(m.raw.metadataCache,{resolvedLinks:links, getFileCache:() => ({frontmatter:{Type:'movie'}})});
    const process = vault.process;
    Object.assign(vault, {
        configDir:'.obsidian', getFolderByPath:(path:string) => m.files.get(path),
        readBinary:async (file:TFile) => encoder.encode(m.texts.get(file.path)).buffer,
        process:async (file:TFile, fn:(text:string)=>string) => {
            const value = await process(file,fn);
            file.stat.mtime++;
            file.stat.size = encoder.encode(value).length;
            return value;
        },
    });
    Object.assign(vault.adapter,{stat:async (path:string) => ({type:'file', ...vault.getFileByPath(path)?.stat})});
    const plugin = {app:m.app,runtimeReady:true,disposed:false,readMediaFolderRevision:()=>({revision:0})};
    let alive = true;
    const preview = (...files:TFile[]) => previewBatch(plugin as unknown as LibraryPlugin, 'movie',files as never,body,()=>alive);
    return {...m, before, a,b,c, add, preview, links, plugin, close:()=>{alive = false;}};
}

it('keeps unexpected host errors out of the preview without hiding known conflicts', async () => {
    const f = fixture(), lookup = f.raw.vault.getFileByPath;
    vi.spyOn(f.raw.vault, 'getFileByPath').mockImplementation(path => {
        if (path === f.a.path) throw Error('PRIVATE host diagnostics');
        return lookup(path);
    });
    const plan = await f.preview(f.a, f.b);
    expect(plan.rows[0]).toMatchObject({status:'skipped', reason:'Library couldn’t check this note. Review its Markdown.'});
    expect(JSON.stringify(plan.rows)).not.toContain('PRIVATE');
    expect(plan.rows[1].status).toBe('ready');
    expect(f.writes).toEqual([]);
});

it('checks the fresh index declaration before planning and never treats the same path as a movie', async () => {
    const f = fixture(), draft = stockTemplate('movie-index').split('\n\n').reverse().join('\n\n');
    const owner = f.plugin as unknown as LibraryPlugin;
    for (const content of [f.before, '# My private list\n\n## Queue\n\nLetter to Dad.\n',
        exampleNote('game-index',stockTemplate('game-index')).content]) {
        const file = f.add('Movies',content);
        expect((await f.preview(file)).rows[0].status).toBe('skipped');
        const plan = await previewBatch(owner, 'movie-index', [file] as never, draft, ()=>true);
        expect(plan.rows[0].status).toBe('skipped');
        expect(f.texts.get(file.path)).toBe(content);
    }
    const note = f.add('Movies',exampleNote('movie-index',stockTemplate('movie-index')).content);
    const plan = await previewBatch(owner, 'movie-index', [note] as never, draft, ()=>true);
    expect(plan.rows[0].status).toBe('ready');
    expect(f.writes).toEqual([]);
});

it.each([
    '{"medium":"book","medium":"movie"}',
    '{"medium":"movie","med\\u0069um":"movie"}',
])('refuses a duplicate index key before splitting a combined block · %s',async input => {
    const f = fixture(), draft = stockTemplate('movie-index').split('\n\n').reverse().join('\n\n');
    const source = '```library\nview media-hub ' + input + '\n```\n';
    const file = f.add('Movies',source);
    expect(() => arrangeExisting('movie-index',draft,source)).toThrow();
    const plan = await previewBatch(f.plugin as unknown as LibraryPlugin,'movie-index',[file] as never,draft,()=>true);
    expect(plan.rows[0].status).toBe('skipped');
    expect((await plan.apply()).rows[0].status).toBe('skipped');
    expect(f.writes).toEqual([]);
    expect(f.texts.get(file.path)).toBe(source);
});

it('checks the postimage for an EOF delimiter and restores the original final byte', async () => {
    const f = fixture(), before = '---\r\nType: movie\r\nTitle: Legacy\r\n---';
    const file = f.add('Legacy',before);
    const order = stock.split('\n\n').filter(line => !/:(?:notes|review) /u.test(line)).join('\n\n');
    const plan = await previewBatch(f.plugin as unknown as LibraryPlugin,'movie',[file] as never,order,()=>true);
    expect(plan.rows[0].status).toBe('ready');
    const result = await plan.apply();
    expect(f.texts.get(file.path)).toContain(before + '\r\n');
    await result.undo!();
    expect(f.texts.get(file.path)).toBe(before);
});
it('rejects case variants and incompatible role declarations even with a stale title cache',async () => {
    const f = fixture();
    for (const prop of ['TYPE: article','TYPE: podcast','Jack_Preview_Of: My private original','tYpE: movie','cOde: S01E01']) {
        const text = '---\nType: movie\ntmdb_id: 2\n' + prop + '\n---\n## Notes\nKeep.\n';
        const file = f.add('Wrong',text);
        const plan = await f.preview(file);
        expect(plan.rows[0].status,prop).toBe('skipped');
        expect(f.texts.get(file.path)).toBe(text);
    }
    expect(f.writes).toEqual([]);
});

it('previews and applies a mixed selection once and conditionally undoes only verified untouched writes', async () => {
    const f = fixture();
    const same = f.add('Same',exampleNote('movie',body).content);
    const conflict = f.add('Conflict','---\nType: book\n---\n');
    const plan = await f.preview(f.a, conflict, same, f.b, f.a);
    expect(plan.rows.map(row => row.status)).toEqual(['ready','skipped','unchanged','ready']);
    expect(f.writes).toEqual([]);
    const result = await plan.apply();
    expect(result.rows.map(row => row.status)).toEqual(['written','skipped','unchanged','written']);
    await expect(plan.apply()).rejects.toThrow(/already/u);
    f.texts.set(f.b.path,'Manual revision');
    f.close();
    const undone = await result.undo!();
    expect(undone.rows.map(row => row.status)).toEqual(['undone','skipped','unchanged','skipped']);
    expect(f.texts.get(f.b.path)).toBe('Manual revision');
    expect(f.texts.get(f.a.path)).toBe(f.before);
    expect(f.writes.map(w => w.path)).toEqual([f.a.path,f.b.path,f.a.path]);
    await expect(result.undo!()).rejects.toThrow(/already/u);
});

it('tracks exact receipt images across mutually linking targets through reverse Undo', async () => {
    const f = fixture();
    f.links[f.a.path] = {[f.b.path]:1};
    f.links[f.b.path] = {[f.a.path]:1};
    const result = await (await f.preview(f.a,f.b)).apply();
    expect(result.rows.map(row => row.status)).toEqual(['written','written']);
    expect((await result.undo!()).rows.map(row => row.status)).toEqual(['undone','undone']);
    expect(f.writes.map(w => w.path)).toEqual([f.a.path,f.b.path,f.b.path,f.a.path]);
});

it('skips stale targets and their readers while independent notes still apply', async () => {
    const f = fixture();
    f.links[f.a.path] = {[f.b.path]:1};
    const plan = await f.preview(f.a,f.b,f.c);
    f.texts.set(f.a.path, f.before.replace('Two','The'));
    expect((await plan.apply()).rows.map(row => row.status)).toEqual(['skipped','skipped','written']);
    expect(f.writes.map(w => w.path)).toEqual([f.c.path]);
});

it('stops on an uncertain receipt and only offers Undo for earlier successes', async () => {
    const f = fixture();
    const plan = await f.preview(f.a,f.b,f.c);
    const process = f.raw.vault.process;
    vi.spyOn(f.raw.vault,'process').mockImplementation(async (file,fn) => {
        const value = await process(file,fn);
        if (file === f.b) throw Error('Lost acknowledgement');
        return value;
    });
    const result = await plan.apply();
    expect(result.rows.map(row => row.status)).toEqual(['written','uncertain','skipped']);
    expect(result.rows[1].reason).toBe('Library couldn’t confirm the layout change. Check this note before making more edits.');
    expect(result.rows[2].reason).toBe('Stopped because a change couldn’t be confirmed. Check ' + f.b.path + ' before continuing.');
    await result.undo!();
    expect(f.writes.map(w => w.path)).toEqual([f.a.path,f.b.path,f.a.path]);
});

it('does not apply a closed preview or undo after disposal', async () => {
    const f = fixture();
    const plan = await f.preview(f.a);
    const result = await (await f.preview(f.b)).apply();
    f.close();
    expect((await plan.apply()).rows[0].status).toBe('skipped');
    f.plugin.disposed = true;
    expect((await result.undo!()).rows[0].status).toBe('skipped');
    expect(f.writes).toHaveLength(1);
});

it('stops reverse Undo after a lost reply without retrying or advancing earlier receipts', async () => {
    const f = fixture();
    const result = await (await f.preview(f.a,f.b,f.c)).apply();
    const process = f.raw.vault.process;
    vi.spyOn(f.raw.vault,'process').mockImplementation(async (file,fn) => {
        const value = await process(file,fn);
        if (file === f.b) throw Error('Lost reply');
        return value;
    });
    const undo = await result.undo!();
    expect(undo.rows.map(row => row.status)).toEqual(['skipped','uncertain','undone']);
    expect(undo.rows[1].reason).toBe('Library couldn’t confirm Undo. Check this note before making more edits.');
    expect(f.writes.map(w => w.path)).toEqual([f.a.path,f.b.path,f.c.path,f.c.path,f.b.path]);
    expect(undo.undo).toBeUndefined();
});

it('refuses to treat a manual edit as a verified linked write during Undo', async () => {
    const f = fixture();
    f.links[f.b.path] = {[f.a.path]:1};
    const result = await (await f.preview(f.a,f.b)).apply();
    expect(result.rows.map(row => row.status)).toEqual(['written','written']);
    f.texts.set(f.b.path,f.texts.get(f.b.path)!.replace('Two','The'));
    const undone = await result.undo!();
    expect(undone.rows.map(row => row.status)).toEqual(['skipped','skipped']);
    expect(f.writes).toHaveLength(2);
});

it('plans the entire selection but refuses changed reader counts even for an earlier previewed note', async () => {
    const f = fixture();
    f.links[f.c.path] = {[f.a.path]:1};
    const read = f.app.vault.readBinary;
    vi.spyOn(f.app.vault,'readBinary').mockImplementation(async file => {
        if (file.path === f.b.path) f.links[f.c.path][f.a.path]++;
        return read(file);
    });
    const plan = await f.preview(f.a,f.b);
    expect(plan.rows.map(row => row.status)).toEqual(['skipped','ready']);
    expect((await plan.apply()).rows.map(row => row.status)).toEqual(['skipped','written']);
    expect(f.writes.map(w => w.path)).toEqual([f.b.path]);
});

it('cancels a preview without exposing partial plans and keeps selection paths pinned through rename',async () => {
    const f = fixture();
    const owner = f.plugin as unknown as LibraryPlugin;
    const files = [f.a,f.b,f.c] as never;
    let visited = 0;
    await expect(previewBatch(owner,'movie',files,body,()=>true,{
        onProgress:vi.fn(),stopped:()=>++visited > 1,
    })).rejects.toThrow(/canceled/u);
    const plan = await previewBatch(owner,'movie',files,body,()=>true,{
        onProgress:vi.fn(), originalPaths:new Map([[f.a as never,'Library/Movies/Before.md']]),
    });
    expect(plan.rows[0]).toMatchObject({path:'Library/Movies/Before.md',status:'skipped'});
    expect(plan.rows.slice(1).map(r => r.status)).toEqual(['ready','ready']);
    expect(f.writes).toEqual([]);
});

it('finishes the current write before stopping and keeps Undo even if progress reporting fails',async () => {
    const f = fixture();
    const plan = await f.preview(f.a,f.b,f.c);
    const stop = () => f.writes.length > 0;
    const result = await plan.apply({onProgress:()=>{throw Error('Detached dialog');},stopped:stop});
    expect(result.rows.map(r => [r.status,r.reason])).toEqual([
        ['written',undefined],['skipped','Not attempted'],['skipped','Not attempted'],
    ]);
    const count = vi.fn();
    expect((await result.undo!({onProgress:count})).rows.map(row => row.status)).toEqual(['undone','skipped','skipped']);
    expect(count.mock.calls).toEqual([[0,1],[1,1]]);
    expect(f.writes.map(w => w.path)).toEqual([f.a.path,f.a.path]);
    expect(f.texts.get(f.a.path)).toEqual(f.before);
});
