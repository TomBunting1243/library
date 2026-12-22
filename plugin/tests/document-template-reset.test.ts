import {expect, it} from 'vitest';
import type LibraryPlugin from '../src/main';
import {saveTemplate} from '../src/document-actions';
import {bindDocumentDefaults} from '../src/document-defaults';
import {prepareNewNote} from '../src/document-layout';
import {stockTemplate} from '../src/document-template';
import {MediaFolderSettings} from '../src/media-folder-settings';
import {normalizeSettings} from '../src/settings-model';
import {createMockApp} from './obsidian-mock';

const template = {version:1, revision:1, body:stockTemplate('book')};
const source = '---\nType: book\n---\n\n## Notes\n';
function fixture(book:unknown) {
    const {app} = createMockApp();
    let disk = JSON.stringify({documentTemplates:{book,other:{keep:1}},extra:['unchanged']});
    let settings = normalizeSettings(JSON.parse(disk));
    const storage = new MediaFolderSettings({
        active:()=>true, ready:async()=>{}, settings:()=>settings, path:()=>'data.json',
        initialize:async()=>{throw Error('Already exists');}, publish:()=>{},
        vault:()=>({configDir:'.obsidian',getFolderByPath:()=>null,adapter:{
            exists:async()=>true,read:async()=>disk,process:async(_path,edit)=>disk=edit(disk),
        }}),
    });
    const plugin = {runtimeReady:true,get settings(){return settings;},saveSettings:()=>storage.saveOrdinary()} as LibraryPlugin;
    bindDocumentDefaults(app,()=>settings.documentTemplates);
    return {
        reload:()=>settings=normalizeSettings(JSON.parse(disk)),
        disk:()=>JSON.parse(disk),
        save:(body:string|null)=>saveTemplate(plugin,'book',body,settings.documentTemplates?.book),
        prepare:()=>prepareNewNote(app,'book',source),
    };
}

it('restores stock Book creation across reload and preserves opaque options through a subsequent save',async()=>{
    const f = fixture({...template,customOption:true});
    await f.save(null);
    expect(f.disk()).toEqual({documentTemplates:{book:{customOption:true},other:{keep:1}},extra:['unchanged']});
    expect(f.reload().documentTemplates).toBeUndefined();
    expect(f.prepare()).toBe(source);
    await f.save(template.body);
    expect(f.reload().documentTemplates).toEqual({book:template});
    expect(f.disk()).toEqual({documentTemplates:{book:{...template,customOption:true},other:{keep:1}},extra:['unchanged']});
});

it.each([{version:2,revision:1,body:template.body},{version:1},{body:template.body},{revision:2},
    {...template,revision:0},{...template,body:42},{...template,body:'{{ block:unknown }}'}])(
    'refuses a damaged or future template until explicit reset (%#)',async damaged=>{
        const f = fixture({...damaged,customOption:true});
        f.reload();
        expect(f.prepare).toThrow();
        await f.save(null);
        expect(f.reload().documentTemplates).toBeUndefined();
        expect(f.prepare()).toBe(source);
        expect(f.disk()).toEqual({documentTemplates:{book:{customOption:true},other:{keep:1}},extra:['unchanged']});
    });

it.each([{},null,[],false,'invalid',template])('removes the entry if reset leaves no extension fields (%#)',async value=>{
    const f = fixture(value);
    if (value!==template) expect(f.prepare).toThrow();
    await f.save(null);
    expect(f.reload().documentTemplates).toBeUndefined();
    expect(f.prepare()).toBe(source);
    expect(f.disk()).toEqual({documentTemplates:{other:{keep:1}},extra:['unchanged']});
});
