import {createRequire} from 'node:module';
import type {TvImportResult} from '../src/list-add-tv';
import {webcrypto} from 'node:crypto';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createMockApp, MarkdownView, Notice, TFolder, TFile} from './obsidian-mock';
import {bindCreationPosterReader, creationPosterPeers, stageCreationPoster} from '../src/creation-poster';
import {createTvScopedImportPort} from '../src/list-add-tv';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
const url = 'https://image.tmdb.org/t/p/original/a1.jpg';
const bytes = Uint8Array.of(255,216,1,2,3,255,217).buffer; // The separately owned acquisition port attests decode.
afterEach(() => vi.unstubAllGlobals());
function fixture(custom = false) {
    vi.stubGlobal('crypto',webcrypto);
    const h=createMockApp(), root=custom?'Media/Series':'Library/TV', directory=root+'/Sample (2025)', path=directory+'/Sample (2025).md';
    const folder = (p:string) => {const f=Object.assign(new TFolder(p),{parent:h.files.get(p.slice(0,p.lastIndexOf('/'))) ?? h.files.get('')});
        if(f.parent instanceof TFolder)f.parent.children.push(f); h.files.set(p,f); return f;};
    folder(root); folder(directory);
    Object.assign(h.raw.vault,{configDir:'.obsidian',getFolderByPath:(p:string)=>h.files.get(p) instanceof TFolder ? h.files.get(p):null,
        createFolder: async(p:string)=>folder(p)});
    const createMarkdown=h.raw.vault.create;
    h.raw.vault.create=async(p,text)=>{const file=await createMarkdown(p,text);file.parent?.children.push(file);return file;};
    const binary = new Map<string,ArrayBuffer>(), createBinary=vi.fn(async(p:string,b:ArrayBuffer)=>{
        if(h.files.has(p))throw Error('exists');
        const file=h.addFile(p,''); file.stat.size=b.byteLength; file.parent!.children.push(file); binary.set(p,b.slice(0)); return file;});
    Object.assign(h.raw.vault,{createBinary,readBinary:async(f:TFile)=>binary.get(f.path)?.slice(0)});
    Object.assign(h.raw.metadataCache,{resolvedLinks:{},unresolvedLinks:{},getFileCache:(f:TFile)=>{
        const text=h.texts.get(f.path);return {frontmatter:text?.startsWith('---')?splitMediaFrontmatter(text).fm:{}};}});
    Object.assign(h.raw.fileManager,{trashFile:vi.fn(async(f:TFile)=>{h.files.delete(f.path);h.texts.delete(f.path);binary.delete(f.path);if(f.parent)f.parent.children=f.parent.children.filter(s=>s!==f);})});
    const settings={downloadNewPosters:true}; Object.assign(h.raw,{plugins:{plugins:{'jack-library':{settings}}}});
    const get=vi.fn(async(_kind:string,_url:string)=>bytes.slice(0));
    const unbind=bindCreationPosterReader(h.app,get,(kind,fm)=>kind==='tv-show' && fm.Cover===url ? url : null);
    let revision=1;
    const port=createTvScopedImportPort(h.app,()=>({revision,selection:custom?{version:1,paths:{tv:root}}:undefined}))(h.app);
    const content='---\r\nType: tv\r\nTitle: Sample\r\nSeries: true\r\ntmdb_id: 77\r\nCover: '+url+'\r\nStatus: Watching\r\n---\r\nPreserve exactly.\r\n';
    const add=async()=>{expect(await port.findSeries(77,path,root+'/Sample (2025).md')).toBeUndefined();return port.writer.createSeries(path,content,77,url);};
    return {...h,root,directory,path,settings,binary,get,unbind,add,port,content,createBinary,change:()=>{revision++;}};
}
describe('catalog TV create + automatic poster form one journal',()=>{
    it.each([false,true])('creates the local poster before the only Markdown publication; undoes both (custom=%s)',async custom=>{
        const f=fixture(custom); const file=await f.add(); await f.port.writer.verifyCommit();
        const [image]=f.binary.keys();
        expect(image.startsWith(f.directory+'/Artwork/Sample (2025) - poster ')).toBe(true); expect(image).toMatch(/[a-f0-9-]{36}\.jpg$/u);
        expect(f.get).toHaveBeenCalledWith('tv-show',url);
        expect(f.texts.get(file.path)).toBe(f.content.replace(url,image));
        expect(f.writes.filter(w=>w.path===f.path).map(w=>w.operation)).toEqual(['create']);
        await f.port.writer.undo(); expect(f.files.has(image)).toBe(false);expect(f.files.has(f.path)).toBe(false);
    });
    it.each(['off','offline','invalid bytes','disabled during fetch'])('keeps the original catalog URL: %s',async scenario=>{
        const f=fixture(); if(scenario==='off')f.settings.downloadNewPosters=false;
        if(scenario==='offline')f.get.mockRejectedValue(Error('offline'));
        if(scenario==='invalid bytes')f.get.mockResolvedValue(Uint8Array.of(0,1).buffer);
        if(scenario==='disabled during fetch')f.get.mockImplementation(async()=>{f.settings.downloadNewPosters=false;return bytes;});
        await f.add();expect(f.texts.get(f.path)).toBe(f.content);expect(f.createBinary).not.toHaveBeenCalled();
        if(scenario==='off')expect(f.get).not.toHaveBeenCalled();
        await f.port.writer.undo();expect(f.files.has(f.path)).toBe(false);
    });
    it('will not attach art to unapproved creates or re-imported shows',async()=>{
        const f=fixture();const file=await f.port.writer.create(f.path,f.content);
        await f.port.writer.edit(file,async before=>before+'\r\n');
        expect(f.get).not.toHaveBeenCalled();expect(f.createBinary).not.toHaveBeenCalled();
    });
    it('refuses a stale selection without writing the binary or title',async()=>{
        const f=fixture();f.get.mockImplementation(async()=>{f.change();return bytes;});
        await expect(f.add()).rejects.toThrow();expect(f.createBinary).not.toHaveBeenCalled();expect(f.files.has(f.path)).toBe(false);
    });
    it.each(['changed bytes','linked','unchanged file with different identity','title edit'])('preflights before undoing anything: %s',async mode=>{
        const f=fixture();await f.add(); const [image]=f.binary.keys();
        if(mode==='changed bytes')f.binary.set(image,Uint8Array.of(255,216,8,2,3,255,217).buffer);
        if(mode==='linked')f.addFile(f.root+'/Other.md','---\nCover: '+image+'\n---\n');
        if(mode==='unchanged file with different identity')f.addFile(image,'replace');
        if(mode==='title edit')f.texts.set(f.path,f.texts.get(f.path)+'Later.');
        await expect(f.port.writer.undo()).rejects.toThrow();expect(f.files.has(f.path)).toBe(true);expect(f.files.has(image)).toBe(true);
    });
    it('cleans an acknowledged binary on a rejected, non-published note create',async()=>{
        const f=fixture();vi.spyOn(f.raw.vault,'create').mockRejectedValue(Error('no space'));
        await expect(f.add()).rejects.toThrow('no space');expect(f.binary.size).toBe(1);
        await f.port.writer.rollback();expect(f.binary.size).toBe(0);expect(f.files.has(f.path)).toBe(false);
    });
});

const importer = createRequire(import.meta.url)('../vendor/add-media/tvAddShowByStatus.js') as {
    importShowsToStatus(tp:unknown,status:string,shows:unknown[],options:unknown):Promise<TvImportResult>;
};
it.each(['complete','reject second note','reject second unknown','second sidecar edited'])('real TV import list journals two generated series: %s',async scenario=>{
    const f=fixture(true), companion='Sand', path2=f.root+'/Sand (2024)/Sand (2024).md';
    const tp={app:f.app,date:{now:()=> '2026-12-22'},user:{
        mediaNoteCreationSchema:()=>({ensureTVSeries:async()=>{}}),tvSeasonFolderNotes:()=>({}),
        libraryNoteShape:()=>({shape:(source:string)=>source}),
        addProviders:()=>({tmdb:{request:async(path:string)=>({id:Number(path.slice(3)),seasons:[]})}}),
    }};
    const create=f.raw.vault.create;
    if (scenario.startsWith('reject second')) vi.spyOn(f.raw.vault,'create').mockImplementation(async(p,text)=>{
        if (p===path2) {
            if (scenario==='reject second unknown') await create(p,text);
            throw Error('note creation failed');
        }
        return create(p,text);
    });
    const result=await importer.importShowsToStatus(tp,'Watching',[
        {id:77,name:'Sample',year:'2025',poster:url},{id:97,name:companion,year:'2024',poster:url},
    ],{scopedImport:()=>f.port});
    if (scenario.startsWith('reject second')) {
        expect(result.failures?.[0]?.message).toContain('note creation failed');
        expect(f.files.has(f.path)).toBe(scenario==='reject second unknown');
        if (scenario==='reject second unknown') {
            expect(f.files.has(path2)).toBe(true);expect(f.binary.size).toBe(2);
            expect(result.failures?.[0]?.message).toContain(path2);
            expect(result.hasPartialWrites).toBe(true);
        } else {
            expect(f.files.has(path2)).toBe(false);expect(f.binary.size).toBe(0);
        }
    } else {
        expect(result.failures).toEqual([]);expect(result.files.map(item=>item.path)).toEqual([f.path,path2]);
        expect(f.binary.size).toBe(2);expect(f.get).toHaveBeenCalledTimes(2);
        if (scenario==='second sidecar edited') {
            const last=[...f.binary.keys()][1];
            f.binary.set(last,Uint8Array.of(255,216,9,9,9,255,217).buffer);
            await expect(result.undo()).rejects.toThrow();expect(f.files.has(f.path)).toBe(true);expect(f.files.has(path2)).toBe(true);
        } else {
            await result.undo(); expect(f.binary.size).toBe(0);expect(f.files.has(f.path)).toBe(false);expect(f.files.has(path2)).toBe(false);
        }
    }
});

it('does not read peer note contents to discover poster references',async()=>{
    const f=fixture(), unrelated=f.addFile('Personal/Other.md','My own writing');
    const fm=vi.spyOn(f.raw.metadataCache,'getFileCache');
    const read=f.raw.vault.adapter.read;const spy=vi.spyOn(f.raw.vault.adapter,'read').mockImplementation(async path=>{
        if(path===unrelated.path)throw Error('unrelated note read');return read(path);
    });
    await f.add();
    // No parse or disk read of the changed personal note. It could have gained a plain-string poster reference.
    unrelated.stat.mtime++;
    await expect(f.port.writer.undo()).rejects.toThrow('another note changed');
    expect(fm.mock.calls.filter(([file])=>file===unrelated)).toHaveLength(0);
    expect(spy.mock.calls.some(([p])=>p===unrelated.path)).toBe(false);
    expect(f.binary.size).toBe(1);expect(f.files.has(f.path)).toBe(true);
});
it('retains the draft URL when it differs from the exact reviewed poster',async()=>{
    const f=fixture();await f.port.findSeries(77,f.path,f.root+'/Sample (2025).md');
    await f.port.writer.createSeries(f.path,f.content,77,url.replace('a1','other'));
    expect(f.get).not.toHaveBeenCalled();expect(f.texts.get(f.path)).toBe(f.content);
});
it('removes only the acknowledged image and keeps the URL if the setting turns off during its binary write',async()=>{
    const f=fixture(), create=f.createBinary.getMockImplementation()!;
    f.createBinary.mockImplementation(async(path,b)=>{const file=await create(path,b);f.settings.downloadNewPosters=false;return file;});
    await f.add();expect(f.texts.get(f.path)).toBe(f.content);expect(f.binary.size).toBe(0);
    await f.port.writer.undo();expect(f.files.has(f.path)).toBe(false);
});

it.each(['isolated','Canvas','changed JPEG'] as const)('keeps the exact image receipt when season trash fails, then retries (%s)',async mode=>{
    const f=fixture(), season=f.directory+'/Season 1.md';
    const unrelated=mode==='Canvas'?f.addFile('Private.canvas',''):undefined;
    await f.add();
    const [image]=f.binary.keys();
    if(unrelated)f.texts.set(unrelated.path,JSON.stringify({nodes:[{type:'file',file:image}]}));
    await f.port.writer.create(season,'---\nType: tv-season\n---\nSeason.\n');
    const original=vi.mocked(f.app.fileManager.trashFile).getMockImplementation()!;
    let first=true;
    vi.spyOn(f.app.fileManager,'trashFile').mockImplementation(async file=>{
        if(file.path===season && first) {first=false;throw Error('trash busy');}
        return original(file);
    });
    const read=vi.spyOn(f.raw.vault.adapter,'read');
    await expect(f.port.writer.undo()).rejects.toMatchObject({hasPartialWrites:true,uncertainPaths:expect.arrayContaining([season,image])});
    expect(f.files.has(f.path)).toBe(false);expect(f.files.has(season)).toBe(true);expect(f.files.has(image)).toBe(true);
    if(mode==='changed JPEG')f.binary.set(image,Uint8Array.of(255,216,8,2,3,255,217).buffer);
    if(mode==='changed JPEG') {
        await expect(f.port.writer.undo()).rejects.toMatchObject({hasPartialWrites:true,uncertainPaths:expect.arrayContaining([image])});
        expect(f.files.has(image)).toBe(true);
    } else {
        await f.port.writer.undo();
        expect(f.files.has(image)).toBe(mode==='Canvas');
        if(unrelated) {
            expect(read.mock.calls.some(([path])=>path===unrelated.path)).toBe(false);
            expect(Notice.shown.some(n=>n.message.includes(image))).toBe(true);
        }
    }
    expect(f.files.has(season)).toBe(mode==='changed JPEG');
});
it('never substitutes a detached file object with the same path during the series create acknowledgement',async()=>{
    const f=fixture(), create=f.raw.vault.create;
    vi.spyOn(f.raw.vault,'create').mockImplementation(async(p,after)=>{
        const file=await create(p,after);
        if(p===f.path)file.parent!.children=file.parent!.children.filter(peer=>peer!==file);
        return file;
    });
    await expect(f.add()).rejects.toThrow();
    expect(f.port.writer.hasPartialWrites()).toBe(true);
    await expect(f.port.writer.rollback()).rejects.toMatchObject({hasPartialWrites:true});
    expect(f.files.has(f.path)).toBe(true); expect(f.binary.size).toBe(1);
});

it('keeps both the title and image when a source-mode TV editor is dirty',async()=>{
    const f=fixture(), file=await f.add();
    const view=Object.assign(new MarkdownView(),{file,getMode:()=> 'source',editor:{getValue:()=> 'Unsaved personal text'}});
    vi.spyOn(f.app.workspace,'getLeavesOfType').mockReturnValue([{view}] as unknown as ReturnType<typeof f.app.workspace.getLeavesOfType>);
    await expect(f.port.writer.undo()).rejects.toThrow(f.path);
    expect(f.files.has(f.path)).toBe(true);expect(f.binary.size).toBe(1);
});

it.each(['Google Books ID','URL','release_date_source','Provider'] as const)('excludes Google-owned Books before even requesting an Open Library cover (%s)',async key=>{
    const f=fixture();f.unbind();
    const transport=vi.fn(()=>Promise.reject(Error('unexpected request')));vi.stubGlobal('activeWindow',{fetch:transport});
    const image='https://covers.openlibrary.org/b/id/123-M.jpg';
    const value=key==='Google Books ID'?'abc123':key==='Provider'?'google-books':'https://books.google.com/books?id=abc123';
    const draft='---\nType: book\ndisplay_cover: '+image+'\n'+key+': '+value+'\n---\nNotes.\n';
    const peers=creationPosterPeers(f.app,async()=>undefined);
    expect(await stageCreationPoster(f.app,'book',f.path,draft,image,{peers,forward:()=>{},original:()=>{}})).toBeUndefined();
    expect(transport).not.toHaveBeenCalled();expect(f.createBinary).not.toHaveBeenCalled();
});

it('uses the shared production fetch policy rather than requiring a test-only reader binding',async()=>{
    const f=fixture();f.unbind();
    const transport=vi.fn(()=>Promise.reject(Error('offline')));vi.stubGlobal('activeWindow',{fetch:transport});
    await f.add();
    expect(transport).toHaveBeenCalledExactlyOnceWith(url,expect.objectContaining({credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'}));
    expect(f.texts.get(f.path)).toBe(f.content);expect(f.createBinary).not.toHaveBeenCalled();
});

it.each([true,false])('writes only a JPEG that passed the real transport and decoder boundary (decoded=%s)',async decoded=>{
    const f=fixture();f.unbind();
    const frame=Uint8Array.of(255,216,255,192,0,8,8,0,1,0,1,1,255,217);
    vi.stubGlobal('activeWindow',{fetch:vi.fn(async()=>new Response(frame))});
    const decode=vi.fn(async()=>{if(!decoded)throw Error('truncated JPEG');});
    vi.stubGlobal('Image',class {src='';naturalWidth=1;naturalHeight=1;decode=decode;});
    const urlObject=class extends URL {static createObjectURL=vi.fn(()=>'blob:synthetic');static revokeObjectURL=vi.fn();};
    vi.stubGlobal('URL',urlObject);
    const file=await f.add();
    expect(decode).toHaveBeenCalledOnce();expect(urlObject.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
    expect(f.binary.size).toBe(decoded?1:0);
    expect(f.texts.get(file.path)).toBe(decoded?f.content.replace(url,[...f.binary.keys()][0]):f.content);
    await f.port.writer.undo();expect(f.binary.size).toBe(0);
});
it.each(['acknowledged','show write then rejection'] as const)('keeps season and series receipts consistent through the real catalog importer (%s)',async mode=>{
    const f=fixture(true), seasonName='Sample (Season 1)',seasonPath=f.directory+'/'+seasonName+'/'+seasonName+'.md';
    const tmdb={request:async()=>({id:77,seasons:[{id:7001,season_number:1,episode_count:0}]}),
        season:async()=>({id:7001,show_id:77,season_number:1,episodes:[]})};
    const tp={app:f.app,date:{now:()=> '2026-12-22'},user:{mediaNoteCreationSchema:()=>({ensureTVSeries:async()=>{}}),
        tvSeasonFolderNotes:()=>({resolveSeasonFileName:()=>seasonName}),libraryNoteShape:()=>({shape:(source:string)=>source}),addProviders:()=>({tmdb})}};
    const create=f.raw.vault.create;
    if(mode==='show write then rejection')vi.spyOn(f.raw.vault,'create').mockImplementation(async(p,t)=>{
        const file=await create(p,t);if(p===f.path)throw Error('acknowledgement lost');return file;
    });
    const result=await importer.importShowsToStatus(tp,'Watching',[{id:77,name:'Sample',year:'2025',poster:url}],{scopedImport:()=>f.port});
    const [image]=f.binary.keys();
    if(mode==='acknowledged') {
        expect(result.failures).toEqual([]);expect(f.files.has(seasonPath)).toBe(true);
        expect(f.texts.get(f.path)).toContain(image);expect(f.texts.get(seasonPath)).not.toContain(image);
        await result.undo();expect(f.files.has(seasonPath)).toBe(false);expect(f.files.has(f.path)).toBe(false);expect(f.binary.size).toBe(0);
    } else {
        expect(result.hasPartialWrites).toBe(true);expect(result.failures?.[0]?.message).toContain(seasonPath);
        expect(result.failures?.[0]?.message).toContain(image);expect(f.files.has(f.path)).toBe(true);
        expect(f.files.has(seasonPath)).toBe(true);expect(f.binary.size).toBe(1);
    }
});

it('rechecks the earlier poster after awaiting the final poster in grouped TV verification',async()=>{
    const f=fixture();
    await f.add();
    const path2=f.root+'/Sand (2024)/Sand (2024).md', [firstImage]=f.binary.keys();
    await f.port.writer.ensureFolder(f.root+'/Sand (2024)');
    await f.port.findSeries(97,path2,f.root+'/Sand (2024).md');
    await f.port.writer.createSeries(path2,f.content.replace('Sample','Sand').replace('77','97'),97,url);
    const [,secondImage]=f.binary.keys();
    const read=f.app.vault.readBinary.bind(f.app.vault);
    vi.spyOn(f.app.vault,'readBinary').mockImplementation(async file=>{
        const bytes=await read(file);
        // A real external edit advances the earlier image's stat while a later image is being verified.
        if(file.path===secondImage)(f.files.get(firstImage) as TFile).stat.mtime++;
        return bytes;
    });
    await expect(f.port.writer.verifyCommit()).rejects.toThrow(firstImage);
    expect(f.files.has(f.path)).toBe(true);expect(f.files.has(path2)).toBe(true);expect(f.binary.size).toBe(2);
});

it('rechecks the poster at the last synchronous boundary before trashing its owner',async()=>{
    const f=fixture();await f.add();
    const [image]=f.binary.keys(), read=f.raw.vault.adapter.read, trash=vi.mocked(f.app.fileManager.trashFile);
    let reads=0;
    vi.spyOn(f.raw.vault.adapter,'read').mockImplementation(async path=>{
        const text=await read(path);
        if(path===f.path && ++reads===2)(f.files.get(image) as TFile).stat.mtime++;
        return text;
    });
    await expect(f.port.writer.undo()).rejects.toMatchObject({hasPartialWrites:true,uncertainPaths:expect.arrayContaining([f.path,image])});
    expect(reads).toBe(2);expect(trash).not.toHaveBeenCalled();expect(f.files.has(f.path)).toBe(true);expect(f.files.has(image)).toBe(true);
});
