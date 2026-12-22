import {describe,it,expect} from 'vitest';
import {parseHistory} from '../src/movie-rewatch';
import {splitTvNote} from '../src/tv-writer-core';
import {historyRoutes,movieHistoryFixture,movieHistoryWriterFixture} from './movie-history-fixture';
describe('movie history line endings through every writer route',()=>{
 for(const route of historyRoutes)it(route+' refuses a formerly nested table without rewriting Review',async()=>{
  const original=movieHistoryFixture('\r\n').replace('## Watches\r\n\r\n',''),h=movieHistoryWriterFixture(original);
  await expect(h.save(route)).rejects.toThrow('Movie watch history needs review');
  expect(h.writes).toEqual([]);expect(h.texts.get(h.file.path)).toBe(original);
  await expect(h.undo()).rejects.toThrow('No writer Undo');
 });
 for(const nl of ['\n','\r\n'] as const)for(const header of ['Rating','Grade'] as const)for(const route of historyRoutes)it(`${route} ${header} ${JSON.stringify(nl)} updates in place and undoes every byte`,async()=>{
  const original=movieHistoryFixture(nl,header),h=movieHistoryWriterFixture(original);
  await h.save(route);const saved=h.texts.get(h.file.path)!;
  expect(saved.match(/^### Rewatches\r?$/gmu)).toHaveLength(1);
  expect(saved).toContain(`| Date | ${header} | Theater | Notes |${nl}`);
  expect(parseHistory(saved)?.rows).toMatchObject([{date:'2026-10-20',rating:'B+'},{date:'2026-03-17',rating:'A',notes:'Prior | note'}]);
  expect(splitTvNote(saved).fm).toMatchObject({TimesCompleted:2,Rewatches:['2026-10-20','2026-03-17']});
   expect(saved).toContain('Human review stays.  '+nl);expect(saved).toContain('Keep café and my prose.  '+nl);
  if(nl==='\r\n')expect(splitTvNote(saved).body.replace(/\r\n/gu,'')).not.toContain('\n');
  await h.undo();expect(Buffer.from(h.texts.get(h.file.path)!)).toEqual(Buffer.from(original));
 });
});
