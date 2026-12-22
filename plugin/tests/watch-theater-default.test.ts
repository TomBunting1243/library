import {afterEach,expect,it,vi} from 'vitest';
import type {App,TFile} from 'obsidian';
import type LibraryPlugin from '../src/main';
import {openWatchTheater} from '../src/plugin-deps';
import {ProductionEdits} from '../src/production-edits';
import type {MediaFolderSelection} from '../src/media-folders';
import {TheaterCreator,type TheaterServiceFactory,type TheaterSeed} from '../src/theater-create';
import {TFolder,createMockApp} from './obsidian-mock';

const standard = 'Library/Movies', custom = 'Fiction/Films';
const seed: TheaterSeed = {noteName:'Sample Cinema',officialName:'Sample Cinema Theater',addressLine:'12 Example Avenue',latitude:'21.101',longitude:'-38.102'};
afterEach(() => vi.restoreAllMocks());

function harness(selection?: MediaFolderSelection) {
    const m = createMockApp(), file = m.addFile((selection?.paths.movie ?? standard)+'/Short.md','---\nType: movie\n---\n');
    Object.assign(m.raw.vault,{getFolderByPath:(path:string) => m.files.get(path) instanceof TFolder ? m.files.get(path) : null});
    for (const path of [standard,custom]) m.files.set(path,new TFolder(path));
    vi.spyOn(ProductionEdits,'sessionGuard').mockReturnValue(() => true);
    vi.spyOn(ProductionEdits,'forwardGuard').mockReturnValue(() => {});
    let chosen: string | undefined;
    const plugin = {app:m.app, disposed:false,readMediaFolderRevision:() => ({selection,revision:1}),
        modules:{chunk:async () => ({openTheaterPicker:async (app:App,factory:TheaterServiceFactory,_signal:AbortSignal,active:()=>boolean,readFolder:()=>string|undefined) => {
            const result = await new TheaterCreator(app,factory,active,readFolder).inspect(seed);
            if (result.kind === 'create') chosen = result.path;
            return null;
        }})},compat:{create:async () => ({user:{MovieTheaterUtils:()=>({searchTheaters:vi.fn(),createOrUpdateTheaterNote:vi.fn()})}})}
    } as unknown as LibraryPlugin;
    return {invoke:() => openWatchTheater(plugin,file as unknown as TFile,new AbortController().signal,() => true),chosen:()=>chosen,writes:m.writes,files:m.files};
}
it.each([['implicit stock',undefined,standard],['explicit stock',{version:1,paths:{movie:standard}},standard],
    ['explicit custom',{version:1,paths:{movie:custom}},custom]] as const)('existing watch: theater lookup honors %s destination without writing',async(_name,selection,path) => {
    const f = harness(selection);
    await f.invoke();
    expect(f.chosen()).toBe(path+'/Theaters/Sample Cinema.md');
    expect(f.writes).toEqual([]);
});
it.each([['omitted',{version:1,paths:{book:'Books'}}],['unsupported',{version:2,paths:{movie:standard}}],
    ['missing folder',{version:1,paths:{movie:'Gone'}}],['invalid',{version:1,paths:{movie:'../Movies'}}],
    ['overlap',{version:1,paths:{movie:standard,game:standard+'/Games'}}]] as const)('does not infer a fallback for an explicit %s destination',async(_name,selection) => {
    const f = harness(selection);
    await expect(f.invoke()).rejects.toThrow(/Choose or reconnect your Movies folder/);
    expect(f.chosen()).toBeUndefined(); expect(f.writes).toEqual([]);
});
it('does not create a missing implicit Movies directory',async() => {
    const f = harness(); f.files.delete(standard);
    await expect(f.invoke()).rejects.toThrow(/Choose or reconnect your Movies folder/);
    expect(f.writes).toEqual([]);
});
