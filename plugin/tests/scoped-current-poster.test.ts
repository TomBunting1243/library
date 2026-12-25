import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Command, Plugin, TFile as File} from 'obsidian';
import {createMockApp, MarkdownView, TFile, TFolder} from './obsidian-mock';
import {capturePosterTarget} from '../src/scoped-current-poster';
import {ProductionEdits} from '../src/production-edits';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {LEGACY_MEDIA_FOLDERS, type MediaFolderRevision} from '../src/media-folders';
import {undoToast} from '../src/undo-toast';
import {registerNoteCommands, type NoteCommandPorts} from '../src/note-commands';
import {pageGroups} from '../src/note-page-actions';
vi.mock('../src/undo-toast', () => ({undoToast: vi.fn()}));
const titleFields = {movie: 'Type: movie\ntmdb_id: 3', 'tv-show': 'Type: tv-show\nSeries: true\ntmdb_id: 3',
    game: 'Type: game\nIGDB ID: 4\nStatus: Queue', book: 'Type: book\nOpen Library Key: /works/OL123W'};
const movie = 'https://image.tmdb.org/t/p/w342/sample.jpg';
const urls = {movie, 'tv-show': movie, book:'https://covers.openlibrary.org/b/id/123-M.jpg', game:'https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg'};
type Kind = keyof typeof urls;
const originalURL = URL;
beforeEach(() => {
    vi.mocked(undoToast).mockClear();
    vi.stubGlobal('activeWindow', window);
    vi.stubGlobal('URL', class extends originalURL {static createObjectURL = () => 'blob:test'; static revokeObjectURL = vi.fn();});
    vi.stubGlobal('Image', class {naturalWidth = 2; naturalHeight = 1; decode = async () => {};});
});
afterEach(() => {vi.unstubAllGlobals(); vi.restoreAllMocks();});
function fixture(kind: Kind, custom: boolean, name = 'Example', properties = titleFields[kind], url: string = urls[kind]) {
    const {app, raw, files, texts, addFile, writes, setActive} = createMockApp();
    const medium = kind === 'tv-show' ? 'tv' : kind, root = custom ? 'Shelves/' + medium : LEGACY_MEDIA_FOLDERS[medium];
    const parentPath = kind === 'tv-show' ? root + '/Example' : root;
    const makeFolder = (path: string) => {const folder = new TFolder(path); files.set(path, folder); return folder;};
    const rootFolder = makeFolder(root), parent = root === parentPath ? rootFolder : makeFolder(parentPath);
    const before = '\uFEFF' + ('---\n'+properties+'\nTitle: Example\nCover: '+url+'\nKeep: "mine" # mine\n---\n## Notes\nMy words.  \n').replaceAll('\n','\r\n');
    const path = parentPath + '/' + name + '.md', note = addFile(path, before), file = note as unknown as File; parent.children.push(note);
    const images = new Map<TFile,ArrayBuffer>(), create = vi.fn(async (p: string, data: ArrayBuffer) => {
        const image = addFile(p,''); image.parent!.children.push(image); image.stat.size=data.byteLength;
        images.set(image,data.slice(0)); return image;
    });
    const trash = vi.fn(async (target:TFile|TFolder) => {
        if (target instanceof TFile) {images.delete(target); target.parent!.children = target.parent!.children.filter(c=>c!==target);}
        files.delete(target.path); texts.delete(target.path);
    });
    Object.assign(raw.vault,{configDir: '.obsidian',getFolderByPath:(p:string)=>files.get(p) instanceof TFolder?files.get(p):null,createBinary:create,
        readBinary:async (f:TFile)=>f===note?new TextEncoder().encode(texts.get(path)!).buffer:images.get(f)!.slice(0)});
    Object.assign(raw.fileManager,{trashFile:trash});
    Object.assign(raw.metadataCache,{getFileCache:()=>({frontmatter:splitMediaFrontmatter(texts.get(path)!).fm}),resolvedLinks:{},unresolvedLinks:{}});
    let revision=0, active=true;
    let selection:MediaFolderRevision['selection']=custom?{version:1,paths:{[medium]:root}}:undefined;
    const read=()=>({selection,revision});
    ProductionEdits.beginSession(app,{scopedBooks:true,readMediaFolders:read});
    const sources={load:vi.fn(),fetch:vi.fn(),readMediaFolders:read};
    const action=()=>capturePosterTarget(app,file,kind,read,()=>active,sources);
    const get=vi.fn<typeof fetch>(async()=>new Response(Uint8Array.of(255,216,255,192,0,8,8,0,1,0,1,1,255,217)));
    vi.stubGlobal('activeWindow',{fetch:get});
    return {app,files,texts,note,file,before,path,root,rootFolder,parent,writes,action,get,create,trash,images,raw,setActive,read,sources,advance:()=>revision++,
        expire:()=>{active=false;},unassign:()=>{selection={version:1,paths:{}};}};
}
describe('Download current poster via scoped Page actions',()=>{
    for(const kind of Object.keys(urls) as Kind[]) for(const custom of [false,true]) it(kind+' '+(custom?'custom':'default')+' saves only after click and restores bytes + poster',async()=>{
        const f=fixture(kind,custom), run=f.action();
        expect(run).toBeTypeOf('function');expect(f.get).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();
        await run!();expect(f.create).toHaveBeenCalledOnce();expect(f.get.mock.calls[0][0]).toBe(urls[kind]);
        const path=f.parent.path+'/Artwork/Example - poster 1.jpg';
        expect(splitMediaFrontmatter(f.texts.get(f.path)!).fm.display_cover).toBe(path);
        expect(f.texts.get(f.path)!.replace('display_cover: '+path+'\r\n','')).toBe(f.before);
        expect(f.action()).toBeNull();expect(undoToast).toHaveBeenCalledOnce();f.expire();f.advance();
        await vi.mocked(undoToast).mock.calls[0][1]!();
        expect(f.texts.get(f.path)).toBe(f.before);expect(f.images.size).toBe(0);
    });
    it('refuses inactive, stale, unassigned, moved, changed and replaced targets before downloading',async()=>{
        for(const stale of ['inactive','settings','unassigned','moved','root','peer','text','mtime'] as const){
            const f=fixture('movie',true),run=f.action()!;
            if(stale==='inactive')f.expire();
            if(stale==='settings')f.advance();
            if(stale==='unassigned')f.unassign();
            if(stale==='moved')f.note.path+='x';
            if(stale==='root')f.files.set(f.root,new TFolder(f.root));
            if(stale==='peer')f.parent.children.push(new TFile(f.path.toUpperCase()));
            if(stale==='text')f.texts.set(f.path,f.before.replace(urls.movie,urls.movie.replace('sample','other')));
            if(stale==='mtime')f.note.stat.mtime++;
            await expect(run()).rejects.toThrow();expect(f.get).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();
        }
    });
    it('refuses child roles, index, preview, unsafe names, and local art',()=>{
        for(const f of [fixture('tv-show',true,'Episode','Type: tv-episode\nSeason: 2\nEpisode: 1'),
            fixture('movie',true,'Index'), fixture('game',true,'Bad:Name'), fixture('book',true,'Preview',titleFields.book+'\njack_preview_of: ghost'),
            fixture('game',true,'Local',titleFields.game,'Artwork/first.jpg')]) expect(f.action()).toBeNull();
    });
    it('rejects simultaneous downloads and cannot redeem a previously used action after Undo',async()=>{
        const f=fixture('movie',false), first=f.action()!, competing=f.action()!;
        const saved=first();
        await expect(competing()).rejects.toThrow();
        await saved;await vi.mocked(undoToast).mock.calls[0][1]!();
        await expect(first()).rejects.toThrow();
        expect(f.get).toHaveBeenCalledTimes(1);expect(f.images.size).toBe(0);
    });
    it('never starts a download for a Book with a newer unsaved editor',async()=>{
        const f=fixture('book',true), run=f.action()!;
        const view=Object.assign(new MarkdownView(),{file:f.file,getMode:()=>'source',editor:{getValue:()=>f.before+'Draft'}});
        Object.assign(f.raw.workspace,{getLeavesOfType:()=>[{view}]});
        await expect(run()).rejects.toThrow('unsaved');expect(f.create).not.toHaveBeenCalled();expect(f.get).not.toHaveBeenCalled();
    });
    it('refuses a changed note during retrieval before making an attachment or overwriting the note',async()=>{
        for (const change of ['bytes','root','view'] as const) {
            const f=fixture('book',true);
            f.get.mockImplementationOnce(async()=>{
                if(change==='bytes')f.texts.set(f.path,f.before+'This is newer.');
                if(change==='root')f.advance();
                if(change==='view')f.expire();
                return new Response(Uint8Array.of(255,216,255,192,0,8,8,0,1,0,1,1,255,217));
            });
            await expect(f.action()!()).rejects.toThrow();expect(f.create).not.toHaveBeenCalled();
            expect(f.texts.get(f.path)).toBe(change==='bytes'?f.before+'This is newer.':f.before);
        }
    });
    it('retains a poster adopted by another note, surfacing a partial Undo',async()=>{
        const f=fixture('tv-show',true);await f.action()!();
        const local=splitMediaFrontmatter(f.texts.get(f.path)!).fm.display_cover as string;
        Object.assign(f.raw.metadataCache,{resolvedLinks:{'Other.md':{[local]:1}}});
        await expect(vi.mocked(undoToast).mock.calls[0][1]!()).rejects.toMatchObject({hasPartialWrites:true});
        expect(f.texts.get(f.path)).toBe(f.before);expect(f.images.size).toBe(1);expect(f.trash).not.toHaveBeenCalled();
    });
    it('refuses Undo of a modified note without trashing the owned poster',async()=>{
        const f=fixture('movie',false);await f.action()!();
        const newer=f.texts.get(f.path)!+'Review written later.';
        f.texts.set(f.path,newer);
        await expect(vi.mocked(undoToast).mock.calls[0][1]!()).rejects.toMatchObject({hasPartialWrites:true});
        expect(f.texts.get(f.path)).toBe(newer);expect(f.images.size).toBe(1);expect(f.trash).not.toHaveBeenCalled();
    });
    it.each(['ok','file','leaf','url','selection'])('palette on a custom TV show pins its displayed target (%s)',async fault=>{
        const f=fixture('tv-show',true), actions={} as Parameters<typeof pageGroups>[0]['actions'];
        f.setActive(f.note);
        let view=Object.assign(new MarkdownView(),{file:f.file});
        Object.assign(f.raw.workspace,{getActiveViewOfType:()=>view});
        const registered: Command[]=[];
        const plugin={addCommand:(c:Command)=>registered.push(c)} as unknown as Plugin;
        const downloadPoster=vi.fn<NonNullable<NoteCommandPorts['downloadPoster']>>((file,kind,active)=>capturePosterTarget(f.app,file,kind,f.read,active,f.sources));
        registerNoteCommands(plugin,f.app,{live:()=>true,production:()=>null,tvShow:()=>actions,kindOf:()=>'tv-show',
            quickSheet:vi.fn(),readMediaFolders:f.read,downloadPoster});
        const command=registered.find(c=>c.id==='note-download-poster')!;
        expect(command.checkCallback!(true)).toBe(true);expect(f.get).not.toHaveBeenCalled();expect(downloadPoster).toHaveBeenCalledTimes(1);
        expect(command.checkCallback!(false)).toBe(true);
        if(fault==='file')f.setActive(null);
        if(fault==='leaf')view=Object.assign(new MarkdownView(),{file:f.file});
        if(fault==='url')f.texts.set(f.path,f.before.replace(urls.movie,urls.movie.replace('sample','other')));
        if(fault==='selection')f.advance();
        if(fault==='ok')await vi.waitFor(()=>expect(undoToast).toHaveBeenCalledOnce());
        else {await new Promise(resolve=>setTimeout(resolve,0));expect(f.get).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();}
        // One binding per checkCallback, never a new target inside the scheduled run.
        expect(downloadPoster).toHaveBeenCalledTimes(2);
    });
    it('does not grant callers an edit via a forged ticket',async()=>{
        const f=fixture('movie',true);await expect(new ProductionEdits(f.app).replaceScopedPoster({file:f.file,after:'other'})).rejects.toThrow();
        expect(f.texts.get(f.path)).toBe(f.before);expect(f.writes).toEqual([]);
    });
    it('lists the individual row even if general artwork editing is unavailable',()=>{
        const f=fixture('book',true), run=vi.fn(async()=>{});
        const options={kind:'book',file:f.file,actions:{} as Parameters<typeof pageGroups>[0]['actions'],fm:{},status:'',current:()=>true,reread:false,picker:true};
        const rows=pageGroups({...options,downloadPoster:run}).flat();
        expect(rows.find(r=>r.id==='poster')).toBeUndefined();
        rows.find(r=>r.id==='download-poster')!.run(); expect(run).toHaveBeenCalledOnce();
    });
});

it.each(['md','canvas','txt'])('keeps artwork for a possible uncached peer %s and never reads the peer', async extension=>{
    const f=fixture('movie',true);await f.action()!();
    const peer='Elsewhere/Other.'+extension; f.files.set(peer,new TFile(peer));
    const read=vi.spyOn(f.raw.vault.adapter,'read');
    const {undoFailure}=await import('../src/undo-feedback');
    let error: unknown;try {await vi.mocked(undoToast).mock.calls[0][1]!();} catch(e){error=e;}
    expect(undoFailure(error)).toContain('Kept the downloaded poster');
    expect(f.texts.get(f.path)).toBe(f.before);expect(f.images.size).toBe(1);expect(f.trash).not.toHaveBeenCalled();
    expect(read.mock.calls.some(([path])=>path===peer)).toBe(false);
});
it.each(['dirty','parent','clean'])('guards Book compensation inside the restore even after a save was acknowledged: %s',async fault=>{
    const f=fixture('book',true);
    const process=f.raw.vault.process.bind(f.raw.vault);
    let attempts=0;
    vi.spyOn(f.raw.vault,'process').mockImplementation(async (file,update)=>{
        const count=++attempts;
        if(count===2 && fault==='dirty') {
            const v=Object.assign(new MarkdownView(),{file:f.file,getMode:()=>'source',editor:{getValue:()=>f.before+'My unsaved edit.'}});
            Object.assign(f.raw.workspace,{getLeavesOfType:()=>[{view:v}]});
        }
        if(count===2 && fault==='parent') {const other=new TFolder(f.root); f.files.set(f.root,other); f.note.parent=other;}
        const result=await process(file,update);
        if(count===1)f.advance();
        return result;
    });
    await expect(f.action()!()).rejects.toThrow();
    expect(attempts).toBe(2);expect(undoToast).not.toHaveBeenCalled();
    if(fault==='clean') {
        expect(f.texts.get(f.path)).toBe(f.before);expect(f.images.size).toBe(0);expect(f.files.has(f.root+'/Artwork')).toBe(false);
    }else{
        expect(f.texts.get(f.path)).toContain('display_cover:');expect(f.images.size).toBe(1);expect(f.trash).not.toHaveBeenCalled();
    }
});
it('does not enter an Artwork folder with an ambiguous sibling spelling',async()=>{
    const f=fixture('game',true);f.parent.children.push(new TFolder(f.root+'/ARTWORK'));
    await expect(f.action()!()).rejects.toThrow();expect(f.create).not.toHaveBeenCalled();expect(f.texts.get(f.path)).toBe(f.before);
});
it('prefers only the existing sibling JPEG for cards and otherwise uses the remote source',async()=>{
    const {cardPoster}=await import('../src/images');
    const f=fixture('game',true);Object.assign(f.file,{vault:f.app.vault});
    await f.action()!();const fm=splitMediaFrontmatter(f.texts.get(f.path)!).fm;
    expect(cardPoster(f.file,fm)).toBe(fm.display_cover);
    for(const wrong of ['Elsewhere/poster.jpg',f.root+'/Artwork/../Other.jpg',urls.game,f.root+'/Artwork/Missing.jpg']){
        expect(cardPoster(f.file,{...fm,display_cover:wrong})).toBe(urls.game);
    }
});
