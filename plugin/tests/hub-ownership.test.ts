import {WriteQueue} from '../src/write-queue';
import {expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom, Notice, TFolder} from './obsidian-mock';
import {canOpenHub, isHubContent, isReservedHubPath, requireTitlePath} from '../src/hub-ownership';
import {hubMarkdown} from '../src/hub-markdown';
import {openLibrary, MEDIA_LIBRARIES} from '../src/library-nav';
import {MediaCreationWriter, type CreationRequest} from '../src/media-creation';
import {createTvScopedImportPort} from '../src/list-add-tv';

installObsidianDom();
it.each(MEDIA_LIBRARIES)('reserves $path and recognizes its own generated blocks', ({path, medium, label}) => {
    const stock = hubMarkdown(label, medium, []);
    expect(isHubContent(path, stock)).toBe(true);
    expect(isHubContent(path, '\uFEFF---\r\ncssclasses: [library]\r\n---\r\n' + stock.replaceAll('\n','\r\n'))).toBe(true);
    expect(isHubContent(path, 'Handwritten')).toBe(false);
    expect(canOpenHub(path, 'Handwritten')).toBe(false);
    expect(canOpenHub(path, stock)).toBe(true);
    expect(isReservedHubPath(path.toUpperCase())).toBe(true);
    expect(() => requireTitlePath(path.replace('Library','Ｌibrary'))).toThrow('reserved index');
    expect(isReservedHubPath('Other/' + path)).toBe(false);
});

const movie = 'Library/Movies/Movies.md';
const stock = hubMarkdown('Movies', 'movie', []);
it.each(['Type: movie', 'type: podcast', 'Status: Completed', 'TMDB ID: 20', 'Type: ['])('rejects conflicting fresh bytes despite a matching block · %s', async properties => {
    const f = createMockApp(), source = '---\n' + properties + '\n---\n' + stock;
    f.addFile(movie, source);
    expect(isHubContent(movie, source)).toBe(false);
    await openLibrary(f.app, movie);
    expect(Notice.shown.at(-1)?.message).toContain('Check the existing note');
    expect(f.opened).toEqual([]);
    expect(f.texts.get(movie)).toBe(source);
    expect(f.writes).toEqual([]);
});

it('checks decoded keys throughout hub declarations, including nested options', () => {
    const block = (input: string) => '```library\nview media-hub ' + input + '\n```\n';
    for (const input of [
        '{"medium":"book","medium":"movie"}',
        '{"medium":"movie","section":"now","secti\\u006fn":"counts"}',
        '{"medium":"movie","options":{"x":1,"x":2}}',
    ]) {
        expect(isHubContent(movie,stock + '\n' + block(input))).toBe(false);
        expect(canOpenHub(movie,block(input))).toBe(false);
    }
    expect(isHubContent(movie,block('{ "med\\u0069um": "movie", "a":{"x":"a:b"}, "b":{"x":"c:d"} }'))).toBe(true);
});

it('rejects a wrong medium and a replacement during a read', async () => {
    const f = createMockApp();
    expect(isHubContent(movie, '````markdown\n' + stock + '````')).toBe(false);
    expect(isHubContent(movie, '<!--\n' + stock + '-->')).toBe(false);
    expect(isHubContent(movie, hubMarkdown('Books','book',[]))).toBe(false);
    f.addFile(movie, stock);
    vi.spyOn(f.app.vault,'read').mockImplementationOnce(async () => {
        f.addFile(movie, '---\nType: movie\n---\n');
        return stock;
    });
    await openLibrary(f.app, movie);
    expect(f.opened).toEqual([]);
    expect(f.writes).toEqual([]);
});

const today = '2026-12-20', finish = {date:today,grade:''}, status = 'Index';
const requests: CreationRequest[] = [
    {medium:'movie',metadata:{title:'Movies'},today,status},
    {medium:'movie',metadata:{title:'ＭOVIES'},today,status},
    {medium:'book',metadata:{title:'Books',authors:['One'],id:'book'},today,status,finish},
    {medium:'game',metadata:{name:'video games',id:23},today,status,finish},
];
it.each(requests)('protects the $medium index before and after its creation', async request => {
    const f = createMockApp(), writer = new MediaCreationWriter(f.app,request.medium,'production',()=>true);
    const hub = MEDIA_LIBRARIES.find(h => h.medium === request.medium)!;
    await expect(writer.prepare(request)).rejects.toThrow('reserved index');
    const original = hubMarkdown(hub.label, hub.medium, []);
    f.addFile(hub.path,original);
    await expect(writer.prepare(request)).rejects.toThrow('reserved index');
    expect(f.texts.get(hub.path)).toBe(original);
    expect(f.writes).toEqual([]);
});

it('reserves the TV path for the importer', async () => {
    const f = createMockApp(), folder = new TFolder('Library/TV');
    f.files.set(folder.path, folder);
    Object.assign(f.raw.vault, {getFolderByPath: (path: string) => f.files.get(path) ?? null});
    const {writer} = createTvScopedImportPort(f.app, () => ({selection: {version: 1, paths: {tv: folder.path}}, revision: 1}))(f.app);
    await expect(writer.create('Library/TV/tV.md', 'title')).rejects.toThrow('reserved index');
    expect(f.writes).toEqual([]);
});

it('rejects reserved paths through both production queue entry points', async () => {
    const f = createMockApp();
    const queue = new WriteQueue(f.app, {approved:()=>true, productionScope:{medium:'movie', approved:()=>true}});
    const path = 'Library/Movies/ｍovies.md', content = '---\nType: movie\n---\n';
    await expect(queue.create(path,content,{approved:true})).rejects.toThrow('reserved index');
    await expect(queue.batch([{kind:'create',path,content,approved:true}], 'Add')).rejects.toThrow('reserved index');
    expect(f.writes).toEqual([]);
});
