import {beforeEach, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp,installObsidianDom} from './obsidian-mock';
import {ViewRunner,ViewHost} from '../src/view-shim';
const asFile = (file: unknown) => file as TFile;
beforeEach(() => { installObsidianDom(); document.body.replaceChildren(); });
    it.each(['media-research', 'media-research-request', 'media-playlist-research', 'media-hero',
        'media-playlist', 'media-review', 'media-companies', 'media-wikipedia', 'media-stacks',
        'media-game-playthroughs', 'folio-performance', 'tv-seasons', 'tv-episodes', 'tv-episode-nav'])
    ('keeps a copied %s block literal without invoking a script or writer', async view => {
        const f = createMockApp(), file = f.addFile('Notes/Example.md', '---\nTitle: Example\n---\n');
        const root = document.body.createDiv(), source = `view ${view} {"options":true}\n`;
        const read = vi.spyOn(f.app.vault, 'cachedRead'), write = vi.spyOn(f.app.vault, 'process');
        const host = new ViewHost(root, new ViewRunner(f.app, undefined, () => false), asFile(file), view,
            {options: true}, undefined, {ready: async () => true, enabled: () => true, source});
        await host.paint();
        expect(root.querySelector('pre code')?.textContent).toBe(source);
        expect(root.querySelector('button,input')).toBeNull();
        expect(read).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
        host.unload();
    });
