import {expect,it,vi} from 'vitest';
import {createMockApp} from './obsidian-mock';
import {aliasIndex,resolveName} from '../src/reference-resolve';
import {createReferencePage} from '../src/reference-page';
import {referenceTargets} from '../src/reference-tally';

it('a collision between aliases, titles or both can neither pick the first match nor offer a duplicate',async()=>{
    const h=createMockApp();
    h.addFile('Areas/People/River.md','');
    h.addFile('Library/People/River.md','');
    h.addFile('Areas/Media/People/Robin.md','');
    h.raw.metadataCache.getFileCache=file=>({frontmatter:{Type:'person',aliases:[file.basename==='Robin'?'Shared':'shared','Robin']}});
    const index=aliasIndex(h.app);
    for(const name of ['Shared','River','Robin']){
        expect(resolveName(h.app,name,index)).toEqual({state:'ambiguous'});
        const notice=vi.fn();
        expect(await createReferencePage({app:h.app,notice},name,'company')).toBeNull();
        expect(notice).toHaveBeenCalledOnce();
    }
    expect(h.opened).toEqual([]);expect(h.writes).toEqual([]);
});

it('keeps authored paths distinct while plain text resolves only through eligible aliases',()=>{
    const h=createMockApp(),source='Library/Articles/Article.md';
    const outside=h.addFile('Outside/Example/A.md','');
    const person=h.addFile('Library/People/B.md','');
    h.raw.metadataCache.getFileCache=file=>({frontmatter:{Type:'person',aliases:file===person?['A']:['Private']}});
    const direct=vi.spyOn(h.raw.metadataCache,'getFirstLinkpathDest');
    const index=aliasIndex(h.app);
    const targets=referenceTargets(h.app,source,['[[Outside/Example/A|Name]]','A','[[Unresolved]]']);
    expect(resolveName(h.app,targets[0],index,source)).toEqual({state:'page',file:outside});
    expect(direct).toHaveBeenCalledWith('Outside/Example/A',source);
    expect(resolveName(h.app,targets[1],index,source)).toEqual({state:'page',file:person});
    expect(targets[2]).toBe('Unresolved');
    expect(resolveName(h.app,'Private',index,source)).toEqual({state:'missing'});
    expect(resolveName(h.app,'[[Missing/A]]',index,source)).toEqual({state:'ambiguous'});
});
