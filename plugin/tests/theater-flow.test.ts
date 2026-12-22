import {describe, expect, it} from 'vitest';
import {TheaterWatchFlow, readTheaterRevision, type RevisionValue} from '../src/theater-flow';
import type {MovieLogDraft} from '../src/production-bridge-movie';
describe('Theater picker continuity and revision cache', () => {
 it('keeps the query and an exact per-film draft without leaking into another film', () => {
  const flow = new TheaterWatchFlow(); flow.query = 'Heat';
  const draft: MovieLogDraft = {date: '2020-03-03', rating: 'A-', viewingMode: 'Service or format', theater: ['Criterion'], reviewText: 'My review', viewingNotes: 'Balcony', favorite: true};
  flow.remember('Heat.md', draft); draft.theater.push('later');
  expect(flow.query).toBe('Heat'); expect(flow.draft('Heat.md')).toEqual({...draft, theater: ['Criterion']}); expect(flow.draft('Alien.md')).toBeUndefined();
  flow.draft('Heat.md')!.theater.push('changed'); expect(flow.draft('Heat.md')!.theater).toEqual(['Criterion']);
 });
 it('retries a transient read failure without requiring a source revision change', async () => {
  const cache = new Map<string, RevisionValue<string>>();
  await expect(readTheaterRevision(cache, 'movie', 'same', () => Promise.reject(Error('busy')))).rejects.toThrow('busy'); expect(cache.size).toBe(0);
  await expect(readTheaterRevision(cache, 'movie', 'same', async () => 'retry succeeded')).resolves.toBe('retry succeeded');
 });
 it('an older failed read cannot evict a newer revision', async () => {
  const cache = new Map<string, RevisionValue<string>>(); let reject!: (error: Error) => void;
  const old = readTheaterRevision(cache, 'movie', 'old', () => new Promise((_resolve, fail) => {reject = fail;})); await Promise.resolve();
  const next = readTheaterRevision(cache, 'movie', 'new', async () => 'new'); reject(Error('old failed')); await expect(old).rejects.toThrow('old failed');
  expect(cache.get('movie')?.revision).toBe('new'); await expect(next).resolves.toBe('new');
 });
});
