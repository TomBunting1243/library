import {expect, it} from 'vitest';
import type {TFile as VaultFile} from 'obsidian';
import type {ConnectionsDeps} from '../src/connections-core';
import {connectionScope} from '../src/connection-scope';
import {LibraryIndex, type Frontmatter} from '../src/lens-index';
import {resolveMediaFolders, type MediaFolderRevision} from '../src/media-folders';
import {createMockApp, TFile, TFolder} from './obsidian-mock';

async function fixture() {
    const h = createMockApp(), meta = new Map<TFile, Frontmatter>();
    Object.assign(h.raw.metadataCache, {getFileCache: (file: TFile) => ({frontmatter:meta.get(file) ?? {}}),
        on:h.raw.vault.on, offref:h.raw.vault.offref});
    Object.assign(h.raw.vault, {configDir:'.obsidian',getFolderByPath:(path:string) => {
        const item = h.files.get(path); return item instanceof TFolder ? item : null;
    }});
    function add(path: string, fields: Frontmatter): VaultFile {
        let owner = h.root;
        for (const part of path.split('/').slice(0,-1)) {
            const key = (owner.path ? owner.path+'/' : '')+part;
            let folder = h.files.get(key);
            if (!(folder instanceof TFolder)) {
                folder = new TFolder(key); owner.children.push(folder); h.files.set(key,folder);
            }
            owner = folder;
        }
        const file = h.addFile(path,''); owner.children.push(file);
        meta.set(file, fields); return file as unknown as VaultFile;
    }
    const from = add('Library/Movies/One.md',{Type:'movie',tmdb_id:11});
    const to = add('Library/Books/Two.md',{Type:'book'}), other = add('Private/Three.md',{Type:'book'});
    const revision: MediaFolderRevision = {selection:undefined,revision:1};
    const index = new LibraryIndex(h.app,{selectedOnly:true,autoStart:false});
    index.setMediaScopes(resolveMediaFolders(h.app.vault,revision.selection));
    await index.start();
    const deps = {app:h.app,index,readMediaFolders:()=>revision} as ConnectionsDeps;
    return {h,from,to,other,index,revision,deps};
}

it('curates a default indexed source and default cross-media target, never a private peer or a stale index',async () => {
    const {h,from,to,other,index,deps} = await fixture();
    try {
        expect(index.scopedFolderPath('movie')).toBe('Library/Movies');
        expect(index.isScopedMember('book',to)).toBe(true);
        const captured = connectionScope(from,'movie',deps);
        expect(captured.allows(to)).toBe(true);
        expect(captured.allows(other)).toBe(false);
        index.setMediaScopes(resolveMediaFolders(h.app.vault,{version:1,paths:{movie:'Library/Movies'}}));
        expect(captured.allows(to)).toBe(false);
        expect(h.writes).toEqual([]);
    } finally {index.dispose();}
});
it('rejects a default-looking file when the reader explicitly omits or invalidates its medium',async () => {
    const {from,index,revision,deps} = await fixture();
    try {
        for (const selection of [{version:1,paths:{}},{version:2,paths:{movie:'Library/Movies'}}]) {
            const changed = {...deps,readMediaFolders:()=>({...revision,selection})};
            expect(()=>connectionScope(from,'movie',changed)).toThrow(/collection changed/i);
        }
    } finally {index.dispose();}
});
it('pins implicit vs explicit selection even when a reader repeats its revision',async () => {
    const {from,to,index,deps} = await fixture();
    let image: MediaFolderRevision = {revision:1,selection:undefined};
    try {
        const capture = connectionScope(from,'movie',{...deps,readMediaFolders:()=>image});
        expect(capture.allows(to)).toBe(true);
        image = {revision:1,selection:{version:1,paths:{movie:'Library/Movies',book:'Library/Books'}}};
        expect(capture.allows(to)).toBe(false);
        expect(connectionScope(from,'movie',{...deps,readMediaFolders:()=>image}).allows(to)).toBe(true);
    } finally {index.dispose();}
});
