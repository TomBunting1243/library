import {expect,it,vi} from 'vitest';
import {createApi} from '../src/api';
import {createMockApp} from './obsidian-mock';
import {ModuleLoader} from '../src/module-loader';
import {DEFAULT_SETTINGS} from '../src/settings';
import type {LibraryIndex} from '../src/lens-index';
import type {TemplaterCompat} from '../src/templater-compat';

it('retains catalog and title reads without private modules or research editing', () => {
 const m = createMockApp(), rows = vi.fn(() => []);
 const index = {rows, on: () => () => {}} as unknown as LibraryIndex;
 const bridge = createApi(m.app, new ModuleLoader(m.app), index, {} as TemplaterCompat, () => DEFAULT_SETTINGS);
 try {
  expect(Object.keys(bridge.published)).toEqual(['commands']);
  expect(Object.keys(bridge.published.commands)).toEqual(['run']);
  const surface = bridge.api;
  expect(surface.index.rows('book')).toEqual([]);
  expect(surface.providers).toHaveProperty('tmdb');
  expect(surface.providers).not.toHaveProperty('readwise');
  expect(surface.index).not.toHaveProperty('research');
  expect(surface).not.toHaveProperty('require');
  expect(surface).not.toHaveProperty('plex');
  expect(surface.pages).not.toHaveProperty('reshape');
  expect(m.writes).toEqual([]);
 } finally {bridge.dispose();}
});
