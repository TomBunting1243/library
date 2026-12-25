import {vi} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp,installObsidianDom} from './obsidian-mock';
import {MovieProductionBridge,type MovieBridgeDeps,type MovieLogDraft} from '../src/production-bridge-movie';
import {ProductionEdits} from '../src/production-edits';
import {completionMonth} from '../src/completion-month';
import {splitTvNote} from '../src/tv-writer-core';
export const historyRoutes=['header','month','theater'] as const;
export const historyDraft:MovieLogDraft={date:'2026-10-20',rating:'B+',viewingMode:'Service or format',theater:['Plex'],reviewText:'',viewingNotes:'',favorite:false};
export function movieHistoryFixture(nl:'\n'|'\r\n',header:'Rating'|'Grade'='Rating',padded=false):string{
 const columns=padded?`| Date       | ${header.padEnd(12)} | Theater       | Notes        |`:`| Date | ${header} | Theater | Notes |`,rule=padded?'| ---------- | ------------ | ------------- | ------------ |':`| ---- | ${'-'.repeat(header.length)} | ------- | ----- |`;
 return ['---','Type: movie','Title: History round trip','Status: Completed','Date Completed: 2026-03-17','Rating: A','TimesCompleted: 1','Rewatches: [2026-03-17]','---','## Review','','Human review stays.  ','','## Watches','','### Rewatches',columns,rule,'| 2026-03-17 | A | Plex | Prior \\| note |','','## Notes','Keep café and my prose.  ',''].join(nl);
}
export function movieHistoryWriterFixture(content:string, nativeReceipt=false){
 installObsidianDom();const h=createMockApp(),file=h.addFile('Library/Movies/History round trip.md',content) as unknown as TFile;
 vi.spyOn(h.app.metadataCache,'getFileCache').mockImplementation(f=>({frontmatter:splitTvNote(h.texts.get(f.path)!).fm}));
 let undo:(()=>Promise<void>)|undefined;
 const edits=nativeReceipt?new ProductionEdits(h.app):new ProductionEdits(h.app,(_label,action)=>{undo=action as typeof undo;}),logSheet=vi.fn(async()=>null) as unknown as ReturnType<typeof vi.fn<MovieBridgeDeps['logSheet']>>;
 const bridge=new MovieProductionBridge({app:h.app,edits,kindOf:()=> 'movie',logSheet,reviewUtils:async()=>({utils:{combineHistoryNotes:o=>[o.viewingNotes,o.reviewText].filter(Boolean).join(' / '),getReviewBody:()=>''}}),});
 return {...h,file,edits,bridge,async save(route:typeof historyRoutes[number]){
  if(route==='header'){logSheet.mockResolvedValueOnce(historyDraft);const saved=await bridge.actions({} as never).log(file);if(nativeReceipt&&typeof saved==='function')undo=saved as typeof undo;}
  else {if(route==='month')await bridge.logWatchInMonth(file,completionMonth('movie','2026-10','October 2026')!);else await bridge.logWatchAt(file,'');await logSheet.mock.calls.at(-1)![3]!(historyDraft);}
 },undo:async()=>{if(!undo)throw Error('No writer Undo');await undo();}};
}
