import {webcrypto} from 'node:crypto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {TFile as File} from 'obsidian';
import {createMockApp, installObsidianDom, MarkdownView, TFile, TFolder} from './obsidian-mock';
import {bindCreationPosterReader} from '../src/creation-poster';
import {currentPosterUrl} from '../src/current-poster';
import {captureBookFolderScope} from '../src/book-folder-scope';
import {captureGameCreationScope, captureMovieCreationScope, LEGACY_MEDIA_FOLDERS} from '../src/media-folders';
import {MediaCreationWriter,type CreationRequest} from '../src/media-creation';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
installObsidianDom();
beforeEach(()=>vi.stubGlobal('crypto',webcrypto));
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
const TODAY='2026-12-23', jpeg=Uint8Array.of(255,216,255,192,0,8,8,0,1,0,1,1,255,217);
type Kind='book'|'movie'|'game';
const urls={book:'https://covers.openlibrary.org/b/id/123-M.jpg',movie:'https://image.tmdb.org/t/p/w342/test.jpg',game:'https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg'};
function input(kind:Kind,i=1):CreationRequest {
    const title='Title '+i, finish={date:TODAY,grade:''}, today=TODAY;
    if(kind==='movie')return {medium:kind,metadata:{title,id:i,poster_path:'/test.jpg'},status:'Index',today};
    if(kind==='game')return {medium:kind,metadata:{name:title,id:i,cover:{id:i,image_id:'co1'}},status:'Index',today,finish};
    return {medium:kind,metadata:{title,id:'/works/OL'+i+'W',openLibrary:'/works/OL'+i+'W',cover:urls.book,authors:['Fixture']},status:'Index',today,finish};
}
function fixture(kind:Kind,custom=true,enabled=true,scoped=true) {
    const f=createMockApp(), root=custom?'Media/'+kind:LEGACY_MEDIA_FOLDERS[kind];
    const parent=new TFolder(root);f.files.set(root,parent);
    let revision=0;
    const selected=()=>({selection:custom?{version:1,paths:{[kind]:root}}:undefined,revision});
    const settings={downloadNewPosters: enabled}, plugin={settings,disposed:false};
    Object.assign(f.raw,{plugins:{plugins:{'jack-library':plugin}}});
    const binaries=new Map<TFile,ArrayBuffer>();
    const createFolder=vi.fn(async path=>{
        const folder=new TFolder(path), owning=f.files.get(path.slice(0,path.lastIndexOf('/'))) as TFolder;
        Object.assign(folder,{parent:owning});owning.children.push(folder);f.files.set(path,folder);return folder;
    });
    const regularCreate=f.raw.vault.create.bind(f.raw.vault);
    const create=vi.fn(async (path:string,content:string)=>{
        const file=await regularCreate(path,content);file.parent!.children.push(file);return file;
    });
    const createBinary=vi.fn(async (path:string,bytes:ArrayBuffer)=>{
        const file=f.addFile(path,'');file.parent!.children.push(file);file.stat.size=bytes.byteLength;binaries.set(file,bytes.slice(0));return file;
    });
    const trash=vi.fn(async (file:TFile)=>{f.files.delete(file.path);f.texts.delete(file.path);binaries.delete(file);if(file.parent)file.parent.children=file.parent.children.filter(child=>child!==file);});
    Object.assign(f.raw.vault,{configDir:'.obsidian',getFolderByPath:(path:string)=>f.files.get(path) instanceof TFolder?f.files.get(path):null,
        createFolder,create,createBinary,readBinary:async (file:TFile)=>binaries.get(file)?.slice(0)??new TextEncoder().encode(f.texts.get(file.path)!).buffer});
    Object.assign(f.raw.fileManager,{trashFile:trash});
    Object.assign(f.raw.metadataCache,{resolvedLinks:{},unresolvedLinks:{},getFileCache:(file:TFile)=>({frontmatter:splitMediaFrontmatter(f.texts.get(file.path)??'').fm})});
    const acquire=vi.fn(async (_kind:Kind,_url:string)=>jpeg.slice().buffer);
    bindCreationPosterReader(f.app,acquire as Parameters<typeof bindCreationPosterReader>[1],currentPosterUrl);
    const scope=scoped?kind==='movie'?captureMovieCreationScope(f.app.vault,selected):kind==='book'?captureBookFolderScope(f.app.vault,selected):captureGameCreationScope(f.app.vault,selected):null;
    const writer=new MediaCreationWriter(f.app,kind,'production',()=>!plugin.disposed,undefined,
        kind==='movie'?scope as ReturnType<typeof captureMovieCreationScope>:undefined,
        kind==='book'?scope as ReturnType<typeof captureBookFolderScope>:undefined,
        kind==='game'?scope as ReturnType<typeof captureGameCreationScope>:undefined);
    const add=(i=1)=>writer.prepare(input(kind,i));
    const dirty=(file:File,text:string)=>{const view=Object.assign(new MarkdownView(),{file,getMode:()=> 'source',editor:{getValue:()=>text}});Object.assign(f.raw.workspace,{getLeavesOfType:()=>[{view}]});};
    return {...f,writer,add,selected,settings,plugin,parent,root,acquire,binaries,create,trash,createFolder,createBinary,dirty,advance:()=>revision++};
}
describe('paired automatic catalog posters',()=>{
 for(const kind of ['movie','book','game'] as Kind[]) for(const custom of [true,false]) it(kind+' '+(custom?'custom':'implicit default')+' owns its exact postimage and JPEG through Undo',async()=>{
    const f=fixture(kind,custom),doc=await f.add();
    expect(f.acquire).not.toHaveBeenCalled();expect(f.createBinary).not.toHaveBeenCalled();
    const receipt=await f.writer.commit([doc],'Added',{silent:true,captureCreatedFile:true,captureCreatedFiles:true});
    const saved=f.texts.get(doc.path)!;
    expect(receipt.createdText).toBe(saved);expect(receipt.createdTexts).toEqual([saved]);
    const local=splitMediaFrontmatter(saved).fm.display_cover;
    expect(local).toMatch(new RegExp('^'+f.root+'/Artwork/.+\\.jpg$'));expect(f.acquire).toHaveBeenCalledExactlyOnceWith(kind,urls[kind]);
    expect(f.binaries.size).toBe(1);expect(f.texts.get(doc.path)).not.toBe(doc.content);
    f.settings.downloadNewPosters=false;f.advance();
    await f.writer.undo(receipt.id);
    expect(f.texts.has(doc.path)).toBe(false);expect(f.binaries.size).toBe(0);
 });
 it.each(['movie','book','game'] as Kind[])('uses the remote path by default for %s',async kind=>{
    const f=fixture(kind,true,false),doc=await f.add(),r=await f.writer.commit([doc],'Added',{silent:true,captureCreatedFile:true});
    expect(r.createdText).toBe(doc.content);expect(f.acquire).not.toHaveBeenCalled();expect(f.binaries.size).toBe(0);
 });
 it.each(['movie','book','game'] as Kind[])('unavailable image never prevents a normal %s Add',async kind=>{
    const f=fixture(kind),doc=await f.add();f.acquire.mockRejectedValueOnce(Error('offline'));
    await f.writer.commit([doc],'Added',{silent:true});expect(f.texts.get(doc.path)).toBe(doc.content);expect(f.binaries.size).toBe(0);
 });
 it('does not download Google artwork on a newly selected book',async()=>{
    const f=fixture('book'),req=input('book') as Extract<CreationRequest,{medium:'book'}>;
    const doc=await f.writer.prepare({...req,metadata:{...req.metadata,googleBooksId:'google'}});
    await f.writer.commit([doc],'Added',{silent:true});expect(f.texts.get(doc.path)).toBe(doc.content);expect(f.acquire).not.toHaveBeenCalled();
 });
 it('stale selection after acquisition refuses all publication',async()=>{
    const f=fixture('movie'),doc=await f.add();f.acquire.mockImplementationOnce(async()=>{f.advance();return jpeg.slice().buffer;});
    await expect(f.writer.commit([doc])).rejects.toThrow();expect(f.binaries.size).toBe(0);expect(f.texts.has(doc.path)).toBe(false);
 });
 it('setting turned off during acquisition keeps the online poster',async()=>{
    const f=fixture('game'),doc=await f.add();f.acquire.mockImplementationOnce(async()=>{f.settings.downloadNewPosters=false;return jpeg.slice().buffer;});
    await f.writer.commit([doc]);expect(f.texts.get(doc.path)).toBe(doc.content);expect(f.binaries.size).toBe(0);
 });
 it.each(['title','jpeg','editor'])('preflights all pairs before deleting any group entry (%s)',async fault=>{
    const f=fixture('movie'),a=await f.add(),b=await f.add(2);
    const receipt=await f.writer.commit([a,b],'Added',{silent:true,captureCreatedFiles:true});
    const first=f.files.get(a.path) as TFile;
    if(fault==='title')f.texts.set(a.path,f.texts.get(a.path)!+'Mine');
    if(fault==='jpeg') {
        const asset=f.files.get(String(splitMediaFrontmatter(f.texts.get(a.path)!).fm.display_cover)) as TFile;
        f.binaries.set(asset,Uint8Array.of(...jpeg.slice(0,-1),0).buffer);
    }
    if(fault==='editor')f.dirty(first as unknown as File,f.texts.get(a.path)!+'Unsaved');
    await expect(f.writer.undo(receipt.id)).rejects.toThrow();
    expect(f.trash).not.toHaveBeenCalled();expect(f.binaries.size).toBe(2);expect(f.texts.has(a.path)&&f.texts.has(b.path)).toBe(true);
 });
 it('removes acknowledged grouped creations without reading unrelated peers',async()=>{
    const f=fixture('book'),a=await f.add(),b=await f.add(2);
    const receipt=await f.writer.commit([a,b],'Added',{silent:true,captureCreatedFiles:true});
    const read=vi.spyOn(f.app.vault,'readBinary');
    await f.writer.undo(receipt.id);
    expect(f.texts.has(a.path)||f.texts.has(b.path)).toBe(false);expect(read.mock.calls.every(([file])=>!file.path.startsWith('Private'))).toBe(true);
 });
 it('retains title and poster if create wrote bytes but rejected its acknowledgement',async()=>{
    const f=fixture('game'),doc=await f.add();
    const create=f.create.getMockImplementation()!;
    f.create.mockImplementationOnce(async (path,text)=>{await create(path,text);throw Error('lost acknowledgement');});
    await expect(f.writer.commit([doc])).rejects.toMatchObject({hasPartialWrites:true});
    expect(f.texts.has(doc.path)).toBe(true);expect(f.binaries.size).toBe(1);expect(f.trash).not.toHaveBeenCalled();
 });
 it('keeps shared image if another unrelated note might refer to it',async()=>{
    const f=fixture('movie'),doc=await f.add();const r=await f.writer.commit([doc]);
    f.addFile('Elsewhere/Peer.canvas','fixture');
    await f.writer.undo(r.id);expect(f.texts.has(doc.path)).toBe(false);expect(f.binaries.size).toBe(1);
 });
 it('a poster-aware group publishes neither title if the selected playlist becomes stale during acquisition',async()=>{
    const f=fixture('movie'),doc=await f.add();let active=true;
    f.acquire.mockImplementationOnce(async()=>{active=false;return jpeg.slice().buffer;});
    await expect(f.writer.commit([doc],'Added',{silent:true,beforeCreate:()=>{if(!active)throw Error('Playlist changed');}})).rejects.toThrow();
    expect(f.texts.has(doc.path)).toBe(false);expect(f.binaries.size).toBe(0);
    expect(f.createBinary).not.toHaveBeenCalled();
 });
});

it('the real Book list returns exact poster-backed text for the outer group',async()=>{
    const f=fixture('book'), {reviewBooksForList}=await import('../src/book-list-review');
    const review=await reviewBooksForList(f.app,f.selected,()=>true);
    const result=await review.add([input('book'),input('book',2)],'Added',()=>{});
    expect(result.images.map(item=>item.text)).toEqual(result.files.map(file=>f.texts.get(file.path)));
    expect(f.binaries.size).toBe(2);
    await result.undo();
    expect(result.files.every(file=>!f.texts.has(file.path))).toBe(true);
});
it('Movie standalone membership Undo preserves the new title and its JPEG',async()=>{
    const f=fixture('movie',false);
    await f.createFolder(f.root+'/Playlists');
    const playlist=f.addFile(f.root+'/Playlists/Archive.md','---\nType: Playlist\nTitle: Archive\nMedia Type: Movie\n---\n## Items\n\n## Notes\nMine\n') as unknown as File;
    (playlist.parent as unknown as TFolder).children.push(playlist as unknown as TFile);
    const {reviewMoviePlaylist,moviePlaylistWriter}=await import('../src/playlist-add-movie');
    const {joinPlaylist}=await import('../src/playlist-add');
    const review=await reviewMoviePlaylist(f.app,f.selected,playlist,playlist.path);
    const joined:{undo?:()=>Promise<void>}={};
    const writer=moviePlaylistWriter({app:f.app,active:()=>true,register:()=>{}},review,async(file,text)=>{
        expect(text).toBe(f.texts.get(file.path));const offer=review.offer(file)!;
        const result=await joinPlaylist(file,playlist,{app:f.app,active:()=>true,readMovieFolders:f.selected,movie:{review,offer}},playlist.path,file.path,undefined,text);
        expect(result).not.toBeNull();joined.undo=result?.undo;
    });
    const result=await writer.add(input('movie') as Extract<CreationRequest,{medium:'movie'}>,'Added',{beforeCreate:()=>{}});
    const title=result.files[0], local=splitMediaFrontmatter(result.createdText).fm.display_cover;
    expect(local).toContain('/Artwork/');expect(f.texts.get(title.path)).toContain('Playlists:');
    await joined.undo!();
    expect(f.texts.get(title.path)).toBe(result.createdText);expect(f.binaries.size).toBe(1);
});

it('a dirty standalone Movie playlist prevents the first title or artwork write',async()=>{
    const f=fixture('movie',false), {moviePlaylistWriter,reviewMoviePlaylist}=await import('../src/playlist-add-movie');
    await f.createFolder(f.root+'/Playlists');
    const before='---\nType: Playlist\nTitle: Archive\nMedia Type: Movie\n---\n## Items\n\n';
    const playlist=f.addFile(f.root+'/Playlists/Archive.md',before) as unknown as File;
    (playlist.parent as unknown as TFolder).children.push(playlist as unknown as TFile);
    const review=await reviewMoviePlaylist(f.app,f.selected,playlist,playlist.path), join=vi.fn(async()=>{});
    const writer=moviePlaylistWriter({app:f.app,active:()=>true,register:()=>{}},review,join);
    f.dirty(playlist,before+'My unsaved prose.');
    await expect(writer.add(input('movie') as Extract<CreationRequest,{medium:'movie'}>,'Added',{beforeCreate:()=>{}})).rejects.toThrow('unsaved');
    expect(f.acquire).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(join).not.toHaveBeenCalled();
});

it.each(['already dirty','dirty during acquisition'])('ordinary Movie Add never publishes artwork or title with an unsaved approved playlist (%s)',async mode=>{
    const f=fixture('movie',false);
    await f.createFolder(f.root+'/Playlists');
    const before='---\nType: Playlist\nTitle: Archive\nMedia Type: Movie\n---\n## Items\n\n';
    const playlist=f.addFile(f.root+'/Playlists/Archive.md',before) as unknown as File;
    (playlist.parent as unknown as TFolder).children.push(playlist as unknown as TFile);
    Object.assign(f.raw.vault.adapter,{stat:async(path:string)=>{
        const file=f.files.get(path);
        return file instanceof TFile ? {...file.stat,type:'file'} : null;
    }});
    const {createMoviePlaylistChoices}=await import('../src/movie-add-playlists');
    const scope=captureMovieCreationScope(f.app.vault,f.selected);
    const options=createMoviePlaylistChoices(f.app,scope,()=>{});
    const link=options.choices()[0].value, writer=new MediaCreationWriter(f.app,'movie','production',()=>true,undefined,scope);
    const request={...input('movie') as Extract<CreationRequest,{medium:'movie'}>,details:{playlistLinks:[link]}};
    if(mode==='already dirty'){
        f.dirty(playlist,before+'Unpublished annotations.');
        await expect(writer.prepare(request,options)).rejects.toThrow('unsaved');
        expect(f.acquire).not.toHaveBeenCalled();
    }else{
        const doc=await writer.prepare(request,options);
        f.acquire.mockImplementationOnce(async()=>{f.dirty(playlist,before+'Unpublished annotations.');return jpeg.slice().buffer;});
        await expect(writer.commit([doc],'Added',{silent:true})).rejects.toThrow('unsaved');
        expect(f.acquire).toHaveBeenCalledOnce();expect(f.texts.has(doc.path)).toBe(false);
    }
    expect(f.createBinary).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();
    expect(f.texts.get(playlist.path)).toBe(before);expect(f.binaries.size).toBe(0);
});
