import {afterEach, expect, it, vi} from 'vitest';
import {MarkdownView, type App, type TFile, type TFolder} from 'obsidian';
import {installObsidianDom} from './obsidian-mock';
import {MobileFuzzySuggestModal} from '../src/mobile-sheet';
import {MovieProductionBridge} from '../src/production-bridge-movie';
import {GameProductionBridge} from '../src/production-bridge-game';
import {BookProductionBridge} from '../src/production-bridge-book';
import * as picker from '../src/production-playlists';
import * as sheet from '../src/search-playlist-sheet';
import {prepareSearchPlaylist} from '../src/search-playlist-write';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {ProductionEdits} from '../src/production-edits';

installObsidianDom();
afterEach(() => vi.restoreAllMocks());

async function open(medium: 'movie' | 'game' | 'book', custom = false, existing = false) {
    const root = custom ? 'My Shelf' : 'Library/' + {movie:'Movies', game:'Video Games', book:'Books'}[medium];
    const folder = {path:root, children:[]} as unknown as TFolder;
    const folders = new Map([[root, folder]]);
    const disk = new Map<TFile,string>(), leaves: {view: MarkdownView}[] = [];
    const get = (path:string) => [...disk.keys()].find(f => f.path === path);
    const add = (path:string, text:string) => {
        const name = path.split('/').pop()!, parent = folders.get(path.slice(0,path.lastIndexOf('/')))!;
        const file = {name, basename:name.slice(0,-3), path, extension:'md', parent} as TFile;
        disk.set(file,text);
        parent.children.push(file);
        return file;
    };
    const before = '\uFEFF---\r\nType: ' + medium + '\r\nTitle: Original\r\nStatus: Queue\r\n---\r\nMy prose';
    const file = add(root + '/Title.md',before);
    const app = {
        vault:{
            getFileByPath:get, getAbstractFileByPath:get, getMarkdownFiles:() => [...disk.keys()],
            getFolderByPath:(path:string) => folders.get(path), create:add,
            createFolder(path:string) {
                const child = {path,children:[],parent:folder} as unknown as TFolder;
                folders.set(path,child);
                return child;
            },
            readBinary:(f:TFile) => new TextEncoder().encode(disk.get(f)).buffer,
            process(f:TFile, edit:(text:string) => string) {
                const text = edit(disk.get(f)!);
                disk.set(f,text);
                return text;
            }
        },
        workspace:{getLeavesOfType:() => leaves},
        fileManager:{trashFile:(f:TFile) => disk.delete(f)},
        metadataCache:{
            getFileCache:(f:TFile) => ({frontmatter:splitMediaFrontmatter(disk.get(f)!).fm}),
            getFirstLinkpathDest:(path:string) => get(path + '.md')
        }
    } as unknown as App;
    if (existing) {
        await app.vault.createFolder(root + '/Playlists');
        add(root + '/Playlists/Other.md', '---\nType: Playlist\n---\n');
    }
    const state = {revision:1, alive:true};
    const binding = {readSelection:() => ({revision:state.revision, selection:custom ? {version:1, paths:{book:root}} : undefined}), alive:() => state.alive};
    const Bridge = {movie:MovieProductionBridge, book:BookProductionBridge, game:GameProductionBridge}[medium];
    const bridge = new Bridge({app, edits:new ProductionEdits(app), kindOf:() => medium,
        bookFolder:binding, playlistFolder:binding, alive:binding.alive} as never);
    let modal: MobileFuzzySuggestModal<unknown> | undefined;
    vi.spyOn(MobileFuzzySuggestModal.prototype,'open').mockImplementation(function(this:MobileFuzzySuggestModal<unknown>) {
        modal = this;
    });
    const addPicker = vi.spyOn(picker,'addProductionPlaylist');
    const bookPicker = vi.spyOn(picker,'pickPlaylist');
    if (!existing) {
        addPicker.mockImplementation(() => {});
        bookPicker.mockImplementation(() => {});
    }
    const dialog = vi.spyOn(sheet,'openSearchPlaylist').mockImplementation(() => {});
    const actions = bridge.actions({} as never,file);
    await actions.addToPlaylist(file);
    const create = medium === 'book' ? bookPicker.mock.calls[0][6] : addPicker.mock.calls[0][4];
    expect(create).toBeTypeOf('function');
    return {modal, create:create!, dialog, file, disk, before, state, leaves, root};
}

it.each([['movie',false], ['game',false], ['book',false], ['book',true]] as const)(
    'reviews one %s title (custom folder %s), preserves the name and undoes both writes', async (medium,custom) => {
        const {create,dialog,file,disk,before,state,root} = await open(medium,custom);
        expect(dialog).not.toHaveBeenCalled();
        expect([...disk]).toEqual([[file,before]]);
        await create(' Friday ');
        const [source,name] = dialog.mock.calls[0];
        expect(name).toBe(' Friday ');
        expect(source.files).toEqual([file]);
        expect(source.expected?.get(file)).toBe(before);
        expect([...disk]).toEqual([[file,before]]);
        const plan = await prepareSearchPlaylist(source);
        const result = await plan.create(name);
        expect(result.file.path).toBe(root + '/Playlists/Friday.md');
        expect(disk.get(file)).toContain('Friday');
        await result.undo();
        state.revision++;
        expect(source.current()).toBe(false);
        expect(source.active()).toBe(true);
        expect([...disk]).toEqual([[file,before]]);
    });

it.each(['revision','move','unload','draft','content'])('prevents creation after %s', async problem => {
    const {create,dialog,file,disk,before,state,leaves} = await open('movie');
    if (problem === 'revision') state.revision++;
    if (problem === 'move') file.path += '.md';
    if (problem === 'unload') state.alive = false;
    if (problem === 'draft') leaves.push({view:Object.assign(Object.create(MarkdownView.prototype) as MarkdownView,
        {file,getMode:() => 'source',editor:{getValue:() => 'unsaved'}})});
    if (problem === 'content') disk.set(file,before + 'new');
    const original = [...disk];
    if (problem === 'content') {
        await create();
        await expect(prepareSearchPlaylist(dialog.mock.calls[0][0])).rejects.toThrow();
    } else {
        await expect(create()).rejects.toThrow();
        expect(dialog).not.toHaveBeenCalled();
    }
    expect([...disk]).toEqual(original);
});

it('refuses Undo after folder revision changes and preserves both postimages', async () => {
    const {create,dialog,disk,state} = await open('book',true);
    await create();
    const [source,name] = dialog.mock.calls[0];
    expect(name).toBe('');
    const result = await (await prepareSearchPlaylist(source)).create('Plans');
    const saved = [...disk];
    state.revision++;
    await expect(result.undo()).rejects.toThrow();
    expect([...disk]).toEqual(saved);
});

it.each(['movie','book','game'] as const)('cancels the %s picker with no dialog or changes', async medium => {
    const {modal,dialog,file,disk,before} = await open(medium,false,true);
    const initial = [...disk];
    expect(modal!.getItems()).toContain(initial[1][0]);
    modal!.close();
    await Promise.resolve();
    expect(dialog).not.toHaveBeenCalled();
    expect(disk.get(file)).toBe(before);
    expect([...disk]).toEqual(initial);
});
