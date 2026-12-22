import {describe,it,expect} from 'vitest';
import type {App,TFile} from 'obsidian';
import {readQuickNote,writeQuickNote} from '../src/quick-note-text';
import {saveQuickNote} from '../src/quick-note-modal';
import {ProductionEdits} from '../src/production-edits';

describe('settled Quick note reader and atomic retirement policy',()=>{
 for(const nl of ['\n','\r\n'])for(const format of ['callout-only','yaml-only','both','legacy-heading']){
  const prefix=['---','Type: article','# untouched comment','custom: {keep: "quotes"} # exact',''].join(nl);
  const yaml=format==='yaml-only'?'"Quick Note": |-\n  Legacy words\n  第二行\n'.replace(/\n/gu,nl):'"Quick Note": '+(format==='legacy-heading'?'Heading words':'Current words')+nl;
  const suffix=['Other:   unchanged','---',''].join(nl);
  const body='> [!summary]'+nl+'> Kept summary.'+nl+nl+'%% Readwise begin %%'+nl+'## Highlights'+nl+'> Exact words.'+nl+'%% Readwise end %%'+nl;
  const callout='> [!quick-note] Quick note'+nl+'> Current words'+nl;
  const owned=format==='yaml-only'?'':format==='legacy-heading'?'## Quick note'+nl+nl+'Heading words'+nl+nl+'## Notes'+nl:callout+nl;
  const hasYaml=format!=='callout-only',before=prefix+(hasYaml?yaml:'')+suffix+owned+body;
  const initial=format==='yaml-only'?'Legacy words\n第二行':format==='legacy-heading'?'Heading words':'Current words';
  it(`${format} ${JSON.stringify(nl)} reads existing words without changing anything`,()=>{expect(readQuickNote(before).value).toBe(initial);});
  for(const value of ['Saved words',''])it(`${format} ${JSON.stringify(nl)} ${value?'save':'clear'} retires only owned YAML and exact Undo restores both formats`,async()=>{
   let text=before,writes=0,noticeUndo:(()=>unknown)|undefined;
   const file={path:'Library/Articles/Policy QA.md',basename:'Policy QA',extension:'md'} as TFile;
   const app={vault:{getFileByPath:()=>file,read:async()=>text,process:async(_f:TFile,fn:(s:string)=>string)=>{const next=fn(text);writes++;text=next;return next;}}} as unknown as App;
   const edits=new ProductionEdits(app,(_label,undo)=>{noticeUndo=undo;});
   await saveQuickNote(app,file,'Policy QA',edits,value);
   expect(writes).toBe(1);expect(text.startsWith(prefix+suffix)).toBe(true);expect(text.endsWith(body)).toBe(true);
   expect(text).not.toContain('"Quick Note":');expect(readQuickNote(text).value).toBe(value);
   if(format!=='legacy-heading')expect(text.includes('[!quick-note]')).toBe(Boolean(value));
   else expect(text).toContain('## Quick note'+nl);
   expect(noticeUndo).toBeTypeOf('function');await noticeUndo!();expect(writes).toBe(2);expect(text).toBe(before);expect(readQuickNote(text).value).toBe(initial);
  });
 }
 it('empty callout shows the only draft before an explicit clear removes both',()=>{
  const before='---\nQuick Note: Old words\n---\n> [!quick-note] Quick note\n\nProse.\n';
  expect(readQuickNote(before).value).toBe('Old words');const after=writeQuickNote(before,'');expect(after).toBe('---\n\n---\n\nProse.\n');expect(readQuickNote(after).value).toBe('');
 });
 it('saving unchanged YAML-only text still retires the key in the same save',()=>{
  const before='---\nType: book\nQuick Note: Legacy words\n---\nBody\n',after=writeQuickNote(before,readQuickNote(before).value);
  expect(after).toBe('---\nType: book\n---\n> [!quick-note] Quick note\n> Legacy words\n\nBody\n');
 });
 it('retains the guard against newer edits during Undo',async()=>{
  const before='---\nType: article\nQuick Note: Legacy\n---\nBody\n';let text=before,undo:(()=>unknown)|undefined;
  const file={path:'Library/Articles/QA.md',extension:'md'} as TFile;
  const app={vault:{getFileByPath:()=>file,read:async()=>text,process:async(_f:TFile,fn:(s:string)=>string)=>{text=fn(text);}}} as unknown as App;
  await saveQuickNote(app,file,'QA',new ProductionEdits(app,(_label,fn)=>{undo=fn;}),'Saved');text+='New human prose\n';const newer=text;
  await expect(undo!()).rejects.toThrow('newer edits');expect(text).toBe(newer);
 });
});


describe('fresh repair: exact scalar ownership and BOM',()=>{
 const cases=[
  ['dedented comment','Quick Note: |-\n  Owned words\n # unrelated comment\n','# unrelated comment'],
  ['indent then chomp','Quick Note: |2-\n  # owned words too\n',''],
  ['folded chomp then indent','Quick Note: >+2\n  # owned words too\n',''],
  ['chomp then indent','Quick Note: |-2\n  # owned words too\n',''],
  ['folded explicit indent','Quick Note: >2+ # header comment\n  # owned words too\n','# header comment'],
  ['double quote','Quick Note: "Owned\n  # owned words too" # header comment\n','# header comment'],
  ['single quote',"Quick Note: 'Owned\n  # owned words too'\n",''],
 ] as const;
 for(const nl of ['\n','\r\n'])for(const [name,owned,comment] of cases)for(const value of ['Saved',''])it(`${name} ${JSON.stringify(nl)} ${value?'Save':'Clear'} one write and full Undo`,async()=>{
  const before=('---\nType: article\n'+owned+'Other:   keep # exact\n---\n> [!summary]\n> Summary\n\n%% Readwise begin %%\nProse\n%% Readwise end %%\n').replace(/\n/gu,nl);
  let text=before,writes=0;const file={path:'Library/Articles/Scalar.md',extension:'md'} as TFile;
  const app={vault:{read:async()=>text,getFileByPath:()=>file,process:async(_f:TFile,fn:(s:string)=>string)=>{const next=fn(text);writes++;text=next;return next;}}} as unknown as App;
  const undo=await saveQuickNote(app,file,'Scalar',new ProductionEdits(app,()=>undefined),value) as ()=>Promise<void>;
  const kept=comment?(comment==='# unrelated comment'?' ':'')+comment+nl:'';
  expect(text).toBe('---'+nl+'Type: article'+nl+kept+'Other:   keep # exact'+nl+'---'+nl+(value?'> [!quick-note] Quick note'+nl+'> Saved'+nl+nl:'')+before.slice(before.indexOf('> [!summary]')));
  expect(writes).toBe(1);await undo();expect(writes).toBe(2);expect(text).toBe(before);
 });
 for(const nl of ['\n','\r\n'])for(const legacy of [true,false])it(`BOM ${JSON.stringify(nl)} legacy=${legacy} preserves full bytes and offsets`,async()=>{
  const before=('\uFEFF---\nType: article\n'+(legacy?'Quick Note: Legacy\n':'')+'---\nBody\n').replace(/\n/gu,nl);let text=before,writes=0;
  const file={path:'Library/Articles/BOM.md',extension:'md'} as TFile;
  const app={vault:{read:async()=>text,getFileByPath:()=>file,process:async(_f:TFile,fn:(s:string)=>string)=>{text=fn(text);writes++;return text;}}} as unknown as App;
  const undo=await saveQuickNote(app,file,'BOM',new ProductionEdits(app,()=>undefined),'Saved') as ()=>Promise<void>;
  expect(text).toBe(('\uFEFF---\nType: article\n---\n> [!quick-note] Quick note\n> Saved\n\nBody\n').replace(/\n/gu,nl));expect(writes).toBe(1);await undo();expect(text).toBe(before);expect(writes).toBe(2);
 });
 for(const bad of ['\uFEFF---\nQuick Note: "unterminated\n---\nBody','\uFEFF---\nQuick Note: A\nQuick Note: B\n---\nBody','\uFEFF---\nQuick Note: &owned A\nOther: *owned\n---\nBody','\uFEFF ---\nQuick Note: A\n---\nBody'])it('uncertain or malformed ownership refuses before any write',async()=>{
  const file={path:'Library/Articles/Refusal.md',extension:'md'} as TFile;let writes=0;
  const app={vault:{read:async()=>bad,getFileByPath:()=>file,process:async()=>{writes++;}}} as unknown as App;
  await expect(saveQuickNote(app,file,'Refusal',new ProductionEdits(app,()=>undefined),'')).rejects.toThrow();expect(writes).toBe(0);
 });

});


describe('Quick note replacement identity boundaries',()=>{
 for(const nl of ['\n','\r\n'])for(const phase of ['forward','undo-read','undo-callback'])for(const mutation of ['move','replace'])it(`${phase} ${mutation} ${JSON.stringify(nl)} refuses without target mutation`,async()=>{
  const before=('\uFEFF---\nType: article\nQuick Note: Legacy\n---\nBody\n').replace(/\n/gu,nl);
  const file={path:'Library/Articles/A.md',extension:'md'} as TFile,replacement={path:file.path,extension:'md'} as TFile;let indexed=file,text=before,writes=0,readHook:(()=>void)|undefined,processHook:(()=>void)|undefined;
  const mutate=()=>{if(mutation==='move')file.path='Elsewhere/A.md';else indexed=replacement;};
  const app={vault:{getFileByPath:(path:string)=>path===indexed.path?indexed:null,read:async()=>{readHook?.();return text;},process:async(_f:TFile,fn:(value:string)=>string)=>{processHook?.();const next=fn(text);writes++;text=next;return next;}}} as unknown as App;
  const edits=new ProductionEdits(app,()=>undefined);
  if(phase==='forward'){processHook=mutate;await expect(saveQuickNote(app,file,'A',edits,'Saved')).rejects.toThrow();expect(writes).toBe(0);expect(text).toBe(before);return;}
  const undo=await saveQuickNote(app,file,'A',edits,'Saved') as ()=>Promise<void>,saved=text;
  if(phase==='undo-read')readHook=mutate;else processHook=mutate;
  await expect(undo()).rejects.toThrow();expect(writes).toBe(1);expect(text).toBe(saved);
 });
});

it('refuses a legacy Quick note draft when a movie receipt arrived after opening', async () => {
    const before = '---\nType: movie\n---\n## Quick note\nFirst\n\nSecond\n';
    const newer = before + '<!-- jack-movie-log: qa 0123456789abcdef -->\n';
    let current = newer;
    const file = {path:'Library/Movies/Test.md',extension:'md'} as TFile;
    const app = {vault:{
        getFileByPath: () => file,
        read: async () => current,
        process: async (_file:TFile, change:(text:string)=>string) => (current = change(current)),
    }} as unknown as App;
    const edits = new ProductionEdits(app, () => undefined);
    await expect(saveQuickNote(app,file,'Test',edits,'Draft',before)).rejects.toThrow();
    expect(current).toBe(newer);
    const undo = await saveQuickNote(app,file,'Test',edits,'Draft',newer) as () => Promise<void>;
    expect(current).toBe(newer.replace('First\n\nSecond','Draft'));
    await undo();
    expect(current).toBe(newer);
});

describe('Quick note competing drafts', () => {
    for (const nl of ['\n', '\r\n']) for (const kind of ['heading', 'callout']) {
        const native = (s: string) => s.replace(/\n/gu, nl);
        const front = native('\uFEFF---\nType: book\nQuick Note: Legacy\n# retained comment\n---\n');
        const block = kind === 'heading' ? '## Quick note\n\n' : '> [!quick-note] Quick note\n';
        const body = (s: string) => native(block + (s && kind === 'callout' ? '> ' : '') + s + '\n\n## Review\nKept.  \n');
        it(kind + ' ' + JSON.stringify(nl) + ' refuses two different drafts without writing and resumes after reconciliation', async () => {
            const before = front + body('Other');
            let text = before, writes = 0;
            const file = {path:'Library/Books/Drafts.md', extension:'md'} as TFile;
            const app = {vault:{getFileByPath:()=>file, read:async()=>text, process:async(_f:TFile, fn:(s:string)=>string)=>{writes++; text=fn(text); return text;}}} as unknown as App;
            const edits = new ProductionEdits(app, () => {});
            expect(() => readQuickNote(before)).toThrow('different');
            expect(() => readQuickNote(front + body('    Legacy'))).toThrow('different');
            for (const value of ['', 'Saved', 'Other']) await expect(saveQuickNote(app,file,'Drafts',edits,value)).rejects.toThrow('different');
            expect(writes).toBe(0);
            expect(text).toBe(before);
            text = front + body('Legacy');
            await saveQuickNote(app,file,'Drafts',edits,'    code');
            expect(writes).toBe(1);
            expect(text).toBe(front.replace('Quick Note: Legacy' + nl, '') + body('    code'));
        });
        it(kind + ' ' + JSON.stringify(nl) + ' reads the only populated draft and can migrate it', () => {
            const before = front + body('');
            expect(readQuickNote(before).value).toBe('Legacy');
            const migrated = writeQuickNote(before, readQuickNote(before).value);
            expect(readQuickNote(migrated).value).toBe('Legacy');
            expect(migrated).not.toContain('Quick Note:');
            expect(readQuickNote(front.replace('Legacy','') + body('Other')).value).toBe('Other');
        });
    }
    it('preserves first-line code indentation and hard breaks when creating a callout', () => {
        const before = '---\r\nType: book\r\n---\r\n';
        const input = '    code\n\nline  ';
        const saved = writeQuickNote(before, input);
        expect(saved).toBe(before + '> [!quick-note] Quick note\r\n>     code\r\n>\r\n> line  \r\n\r\n');
        expect(readQuickNote(saved).value).toBe(input);
    });
});
