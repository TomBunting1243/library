import {expect, it} from 'vitest';
import type {TFile} from 'obsidian';
import LibraryPlugin from '../src/main';
import {resetQueueAllocations, statusChange} from '../src/status-change';
import {createMockApp} from './obsidian-mock';

it('plugin unload clears session Queue reservations', () => {
    resetQueueAllocations();
    const h = createMockApp(), file = h.addFile('Library/Movies/A.md', '---\nStatus: Backlog\n---\n') as unknown as TFile;
    // The inherited Component lifecycle still calls the production unload hook.
    class Lifecycle extends LibraryPlugin {onload(): void {}}
    const plugin = new Lifecycle(h.app, {id: 'jack-library'} as never);
    plugin.load();
    expect(statusChange(h.app, file, {Status: 'Backlog'}, 'Queue')['Queue Position']).toBe(1);
    expect(statusChange(h.app, file, {Status: 'Backlog'}, 'Queue')['Queue Position']).toBe(2);
    plugin.unload();
    expect(statusChange(h.app, file, {Status: 'Backlog'}, 'Queue')['Queue Position']).toBe(1);
    resetQueueAllocations();
});
