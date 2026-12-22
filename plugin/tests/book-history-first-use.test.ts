import {describe,it,expect} from 'vitest';
import {appendReview,reviewSource} from '../src/review-order';
import {rereadBook,editBookFinish,bookReadTable,splitMedia,updateBookProgress} from '../src/media-add-writer-core';

const today='2026-12-12',draft={date:today,grade:'A'};
const intro='---\nType: book\nStatus: Completed\nPages: 100\nDate Completed: 2025-01-01\n---\n> [!quick-note] Quick note\n\n';
const note='## Details\n\nMy *source*  \ncontinues.\n';
const stored='| Date | Grade | Notes |\n| --- | --- | --- |\n| 2025-01-01 | A | First read |\n';
const log='## Reading log\n\n| Date | Page | Note |\n| --- | --- | --- |\n| 2025-01-01 | 4 | Keep. |\n';
describe('Book history belongs to the book even before a review is written',()=>{
 for(const nl of ['\n','\r\n'])it('opens and edits a standalone table with exact prose and line endings '+JSON.stringify(nl),()=>{
  const lines=(s:string)=>s.replaceAll('\n',nl);
  const added=rereadBook(lines(intro+note),draft,today);
  expect(added).not.toMatch(/^## (?:Notes|Review)$/mu);
  expect(added).toContain(lines('## Rereads\n| Date | Grade | Notes |'));
  expect(added).toContain(lines(note));
  const second=rereadBook(added,{...draft,note:'Worth returning.'},today);
  const changed=editBookFinish(second,{...draft,date:'2026-12-11'},today);
  expect(changed.match(/^## Review$/gmu)).toHaveLength(1);
  expect(changed.match(/^## Rereads$/gmu)).toHaveLength(1);
  expect(changed).toContain(lines(note));
  expect(bookReadTable(splitMedia(changed).body)?.rows.map(r=>r.date)).toEqual([today,'2026-12-11','2025-01-01']);
  expect(reviewSource(changed).value).toBe('Reread 12 Dec 2026: Worth returning.');
 });
 it('keeps legacy and standalone table neighbors even when the same edit appends a new review',()=>{
  for(const marker of ['## Review\n\nEarlier.\n\n### Rereads','## Review\n\nEarlier.\n\n## Rereads']){
   const source=intro+marker+'\n'+stored+'\nAfter my table.\n\n'+note;
   expect(reviewSource(source).value).toBe('Earlier.');
   const reviewed=appendReview(source,'Another paragraph.');
   expect(reviewed).toContain('Another paragraph.\n\n'+marker.split('\n').at(-1));
   const updated=rereadBook(source,{...draft,note:'More.'},today);
   expect(updated).toContain('| 2025-01-01 | A | First read |\n\nAfter my table.\n\n'+note);
   expect(reviewSource(updated).value).toBe('Earlier.\n\nReread 12 Dec 2026: More.');
  }
 });
 for(const [a,b] of [['~~~md','~~~'],['<pre>','</pre>'],['<!--','-->'],['%%','%%']])it('does not write inside '+a,()=>{
  const example=a+'\n## Review\n\n### Rereads\n'+stored+'\n'+log+'\n## Notes\n'+b+'\n\n';
  const saved=rereadBook(intro+example+note,{...draft,note:'A real review.'},today);
  expect(saved).toContain(example);
  expect(reviewSource(saved).value).toBe('Reread 12 Dec 2026: A real review.');
  expect(bookReadTable(splitMedia(saved).body)?.rows).toHaveLength(2);
  const progress=updateBookProgress(intro+example+note,{date:today,page:51},today);
  expect(progress).toContain(example);
  expect(progress.indexOf('| '+today+' | 51 |')).toBeGreaterThan(progress.indexOf(example)+example.length);
 });
 for(const [open,close] of [
  ['<details>\n<summary>Example</summary>','</details>'],
  ['<details open>\n<details>One</details>\n~~~md\n</details>\n~~~','</details>'],
  ['<DETAILS class="example">\n\n<!-- </details> -->','</DETAILS>'],
 ])it('keeps a standalone example and its dates out of real history '+open,()=>{
  const sample=open+'\n\n## Rereads\n'+stored.replace('2025-01-01','2018-01-02')+'\n'+log+'\n'+close+'\n\n';
  const saved=rereadBook(intro+sample+note,draft,today);
  expect(saved).toContain(sample);
  expect(bookReadTable(splitMedia(saved).body)?.rows.map(row=>row.date)).toEqual([today,'2025-01-01']);
  expect(rereadBook(saved,draft,today)).toContain(sample);
  expect(updateBookProgress(intro+sample+note,{date:today,page:41},today)).toContain(sample);
 });
 it.each(['review','REVIEW','Season Review','Series Review'])('can update a second time with the same accepted %s heading',title=>{
  const written='## '+title+'\n\nAuthored words.\n\n';
  const first=rereadBook(intro+written+note,draft,today);
  const again=rereadBook(first,draft,today);
  expect(editBookFinish(again,{...draft,date:'2026-12-11'},today)).toContain(written);
  expect(bookReadTable(splitMedia(again).body)?.rows).toHaveLength(3);
 });
 it('does not append to an unfinished literal',()=>{
  for(const ending of ['~~~markdown','<pre>','<!--','<details>\n\nSample']){
   expect(()=>rereadBook(intro+note+ending,draft,today)).toThrow();
   expect(()=>updateBookProgress(intro+note+ending,{date:today,page:42},today)).toThrow();
  }
 });
 it('preserves an empty legacy Review, keeps its heading and does not promote the table to personal writing',()=>{
  const history=rereadBook(intro+'## Review\n\n## Notes\n\n'+note,draft,today);
  expect(history).toContain('## Review\n\n### Rereads');
  expect(history).toContain('## Notes\n\n'+note);
  expect(reviewSource(history).value).toBe('');
 });
});
