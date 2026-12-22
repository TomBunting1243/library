import {afterEach,expect,it,vi} from 'vitest';
import type {TFile} from 'obsidian';
import {watchTheaterChanges} from '../src/plugin-page-chrome';
import type {MediaFolderSelection} from '../src/media-folders';
import {createMockApp,TFolder} from './obsidian-mock';

afterEach(()=>vi.useRealTimers());
function fixture(selection?:MediaFolderSelection) {
    vi.useFakeTimers();
    const h=createMockApp(), movie='Library/Movies', custom='Media/Films';
    for (const root of [movie,custom]) h.files.set(root,new TFolder(root));
    Object.assign(h.raw.vault,{configDir:'.obsidian',getFolderByPath:(root:string)=>h.files.get(root)??null});
    const theater=h.addFile('My places/Harbor.md',''),film=h.addFile(movie+'/Ferry.md','');
    Object.assign(h.raw.metadataCache,{on:h.raw.vault.on,getFileCache:(file:TFile)=>({frontmatter:{Type:file.path===theater.path?'Movie Theater':'Movie'}})});
    const read=vi.fn(()=>({selection,revision:1})), cleanup:Array<()=>void>=[];
    const host={app:h.app,register:(fn:()=>void)=>cleanup.push(fn),registerEvent:vi.fn(),settings:{mediaFolders:selection},readMediaFolderRevision:read};
    const invalidate=vi.fn((_matches:(path:string)=>boolean)=>{});
    watchTheaterChanges(host as never,{invalidate});
    return {...h,movie,custom,read,theater,film,invalidate,cleanup};
}
it('updates only open Theater headers after a default-folder Movie change and coalesces events',()=>{
    const h=fixture();
    h.emit('changed',h.film);h.emit('delete',h.film);
    vi.runAllTimers();
    expect(h.invalidate).toHaveBeenCalledTimes(1);
    const [matches]=h.invalidate.mock.calls[0];
    expect(matches(h.theater.path)).toBe(true);expect(matches(h.film.path)).toBe(false);
    h.emit('changed',h.film);h.cleanup.forEach(fn=>fn());vi.runAllTimers();
    expect(h.invalidate).toHaveBeenCalledTimes(1);
});
it('only watches the configured root, including a rename out of it',()=>{
    const h=fixture({version:1,paths:{movie:'Media/Films'}});
    h.emit('changed',h.film);vi.runAllTimers();expect(h.invalidate).not.toHaveBeenCalled();
    h.emit('rename',h.film,h.custom+'/Ferry.md');vi.runAllTimers();expect(h.invalidate).toHaveBeenCalledOnce();
});
it('does not watch legacy Movies for an explicitly unassigned Movie folder',()=>{
    const h=fixture({version:1,paths:{}});
    h.emit('changed',h.film);vi.runAllTimers();expect(h.invalidate).not.toHaveBeenCalled();
});
it('does not treat an unconfirmed revision or a missing root as an implicit default',()=>{
    const h=fixture();
    h.read.mockImplementationOnce(()=>{throw Error('settings pending');});
    h.emit('changed',h.film);vi.runAllTimers();expect(h.invalidate).not.toHaveBeenCalled();
    h.files.delete(h.movie);
    h.emit('changed',h.film);vi.runAllTimers();expect(h.invalidate).not.toHaveBeenCalled();
});
