import {describe, expect, it, vi} from 'vitest';
import {MarkdownView, type App, type TFile} from 'obsidian';
import {addReferenceAlias, createReferencePage} from '../src/reference-page';
import {saveWikipedia} from '../src/reference-wiki';
vi.mock('../src/confirm-action',()=>({confirmAction:vi.fn(async()=>true)}));

const summary = {title:'River', description:'A town', extract:'On a river.', thumbnail:'', url:'https://en.wikipedia.org/wiki/River', ambiguous:false};
function setup() {
    const file = {path:'Areas/Topics/River.md',basename:'River'} as TFile;
    const state = {exists:false, text:'', audit:0};
    const leaves: {view: MarkdownView; detach():void}[] = [];
    const trashFile = vi.fn(async () => {state.exists = false;});
    const vault = {
        getFileByPath: (p:string) => state.exists && p===file.path ? file : null,
        getFolderByPath: () => ({}), getMarkdownFiles: () => [],
        adapter:{read:async()=>state.text}, read: async()=>state.text,
        create: async (_:string,t:string) => {state.text=t;state.exists=true;return file;},
        process: vi.fn(async (_:unknown,transform:(s:string)=>string) => {const next=transform(state.text);state.text=next;state.audit++;return next;}),
    };
    const app = {vault, metadataCache:{getFirstLinkpathDest:()=>null},fileManager:{trashFile},workspace:{getLeavesOfType:()=>leaves,
        getLeaf:()=>({view:{file:null},openFile:async()=>{}})}} as unknown as App;
    const notice=vi.fn();
    const dirty=()=>leaves.push({view:Object.assign(Object.create(MarkdownView.prototype),{file,getMode:()=>'source',
        getViewData:()=>state.text+'draft',editor:{getValue:()=>state.text+'draft'}}),detach:vi.fn()});
    return {app, state, file, vault, trashFile, notice, dirty};
}

describe('Reference page ownership',()=>{
    it.each(['writing','renamed','dirty editor'])('Undo keeps the created page after %s',async change=>{
        const h=setup();
        expect(await createReferencePage(h,'River','topic')).toBe(h.file);
        if(change==='writing')h.state.text+='\nMy writing';
        if(change==='renamed')h.file.path='Notes/Keep.md';
        if(change==='dirty editor')h.dirty();
        await expect(h.notice.mock.calls[0][1]()).rejects.toThrow();
        expect(h.state.exists).toBe(true);
        expect(h.trashFile).not.toHaveBeenCalled();
    });
    it('Undo only owns the alias change even if the prior text changes while waiting for the lock',async()=>{
        const h=setup();h.state.exists=true;h.state.text='---\nType: topic\n---\nWriting';
        const latest=h.state.text+'\nAdded in another pane';
        h.vault.process.mockImplementationOnce(async(_,edit)=>{h.state.text=latest;return h.state.text=edit(latest);});
        await addReferenceAlias(h,h.file,'Riverside');
        await h.notice.mock.calls[0][1]();
        expect(h.state.text).toBe(latest);
    });
    it('a change between the process callback and the receipt is never included in Undo',async()=>{
        const h=setup();h.state.exists=true;h.state.text='---\nType: topic\n---\nWriting';
        h.vault.process.mockImplementationOnce(async(_,edit)=>{const after=edit(h.state.text);h.state.text=after+'\nLater edit';return after;});
        await addReferenceAlias(h,h.file,'Riverside');
        await expect(h.notice.mock.calls[0][1]()).rejects.toThrow();
        expect(h.state.text).toContain('Later edit');
    });
    it('refuses to overwrite non-text alias entries',async()=>{
        const h=setup();h.state.exists=true;h.state.text='---\naliases: [123, River]\n---\nWriting';
        await expect(addReferenceAlias(h,h.file,'Riverside')).rejects.toThrow();
        expect(h.state.audit).toBe(0);
    });
    it('keeps the created page until the independent Wikipedia update has been undone',async()=>{
        const h=setup();
        await createReferencePage(h,'River','topic');
        const original=h.state.text;
        const undo=await saveWikipedia({...h,request:async()=>({})},h.file,summary,{path:h.file.path,text:original});
        expect(h.state.text).toContain('On a river.');
        await expect(h.notice.mock.calls[0][1]()).rejects.toThrow();
        expect(h.state.exists).toBe(true);
        await undo!();
        expect(h.state.text).toBe(original);
        await h.notice.mock.calls[0][1]();
        expect(h.state.exists).toBe(false);
    });
    it('refuses a delayed biography after an edit during the lookup',async()=>{
        const h=setup();
        await createReferencePage(h,'River','topic');
        const snapshot={path:h.file.path,text:h.state.text};
        await expect(saveWikipedia({...h,request:async()=>{h.state.text+='Draft';return {};}},h.file,summary,snapshot)).rejects.toThrow('page changed');
        expect(h.state.audit).toBe(0);expect(h.state.text.endsWith('Draft')).toBe(true);
        await expect(h.notice.mock.calls[0][1]()).rejects.toThrow();
    });
    it('an alias Undo follows neither a rename nor a dirty editor',async()=>{
        for(const rename of [true,false]){
            const h=setup();h.state.exists=true;h.state.text='---\nType: topic\n---\nWriting';
            await addReferenceAlias(h,h.file,'Riverside');
            if(rename)h.file.path='Notes/Keep.md';else h.dirty();
            await expect(h.notice.mock.calls[0][1]()).rejects.toThrow();
            expect(h.state.text).toContain('Riverside');
        }
    });
    it('saves Wikipedia properties and body together, in one compare and write',async()=>{
        const h=setup();h.state.exists=true;const before=h.state.text='---\nType: topic\n---\n## Notes\nWriting';
        const undo=await saveWikipedia({...h,request:async()=>({})},h.file,summary);
        expect(h.state.text).toContain('On a river.');
        expect(h.state.text).toContain('A town');
        expect(h.state.audit).toBe(1);
        await undo!();expect(h.state.text).toBe(before);
    });
    it('keeps the same file after it moves while waiting for Wikipedia',async()=>{
        const h=setup();h.state.exists=true;h.state.text='---\nType: topic\n---\n## Notes\nWriting';
        await saveWikipedia({...h,request:async()=>{h.file.path='Notes/Keep.md';return {};}},h.file,summary);
        expect(h.state.audit).toBe(0);
    });
});
