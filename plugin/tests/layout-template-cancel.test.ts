// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {LEGACY_MEDIA_FOLDERS, type MediaFolderRevision} from '../src/media-folders';
import type {HeaderActions} from '../src/page-header';
import {GameProductionBridge} from '../src/production-bridge-game';
import {MovieProductionBridge} from '../src/production-bridge-movie';
import {ProductionEdits} from '../src/production-edits';

import {MobileModal, MobileSuggestModal} from '../src/mobile-sheet';

installObsidianDom();
describe.each(['movie', 'game'] as const)('%s native update and later authored layout', medium => {
    it.each(['review cancelled', 'stale folder'] as const)(
        'never attributes a separate section reorder to an update that did not save (%s)', async scenario => {
            vi.useFakeTimers();
            vi.setSystemTime(new Date(2026, 9, 31, 12));
            const h = createMockApp(), {app, raw, files, texts} = h;
            try {
                const root = LEGACY_MEDIA_FOLDERS[medium], path = root + '/Drift.md';
                files.set(root, new TFolder(root));
                const id = medium === 'movie' ? 'tmdb_id' : 'IGDB ID';
                const front = ['\uFEFF---', 'Type: ' + medium, 'Title: Drift', 'Status: Completed',
                    id + ': 18', 'Updated: 2025-01-01 # last verified', '---', ''].join('\r\n');
                const notes = '## Notes\r\n\r\nMine.  \r\n\r\n';
                const review = '## Review\r\n\r\nKeep [[Harbour|this link]].\r\n\r\n';
                const before = front + notes + review, reordered = front + review + notes;
                const source = h.addFile(path, before), file = source as unknown as TFile;
                h.setActive(source);
                Object.assign(raw.vault, {configDir: '.obsidian',
                    getFolderByPath: (p: string) => files.get(p) instanceof TFolder ? files.get(p) : null});
                Object.assign(raw.metadataCache, {on: raw.vault.on, offref: raw.vault.offref,
                    getFileCache: () => ({frontmatter: {Type: medium, Title: 'Drift', Status: 'Completed',
                        [id]: 18, Updated: '2025-01-01'}})});
                const execute = vi.fn();
                Object.assign(raw, {commands: {executeCommandById: execute}});
                const details = vi.fn(async () => ({id: 18, title: 'Drift', name: 'Drift'}));
                const picker = vi.spyOn(MobileSuggestModal.prototype, 'open').mockImplementation(function(this: MobileSuggestModal<unknown>) {
                    this.onChooseSuggestion({id: 18, title: 'Drift'}, new MouseEvent('click'));
                });
                vi.spyOn(MobileModal.prototype, 'open').mockImplementation(function(this: MobileModal) {
                    const modalEl = document.body.createDiv(), contentEl = modalEl.createDiv();
                    Object.assign(this, {modalEl, contentEl, setTitle: vi.fn()});
                    this.onOpen();
                });
                vi.spyOn(MobileModal.prototype, 'close').mockImplementation(function(this: MobileModal) {
                    this.onClose();
                    this.modalEl.remove();
                });
                let revision = 1;
                const readMediaFolders = (): MediaFolderRevision => ({
                    selection: {version: 1, paths: {[medium]: root}}, revision,
                });
                ProductionEdits.beginSession(app, {scopedBooks: true, readMediaFolders});
                const notice = vi.fn(), edits = new ProductionEdits(app, notice);
                const edit = vi.spyOn(edits, 'edit'), replace = vi.spyOn(edits, 'replace');
                const bridge = medium === 'movie'
                    ? new MovieProductionBridge({app, edits, kindOf: () => 'movie', logSheet: vi.fn(), reviewUtils: vi.fn(),
                        metadata: {details, search: vi.fn(), images: vi.fn()}})
                    : new GameProductionBridge({app, edits, kindOf: () => 'game', playSheet: vi.fn(),
                        today: () => '2026-10-31', alive: () => true, metadata: {details, search: vi.fn()}});
                const actions = bridge.actions({} as HeaderActions, file);
                expect(actions.supports?.('update-info', medium)).toBe(true);
                if (scenario === 'stale folder') {
                    revision += 2;
                    await expect(actions.updateInfo!(file)).rejects.toThrow(/folder|reopen/iu);
                    expect(picker).not.toHaveBeenCalled();
                    expect(details).not.toHaveBeenCalled();
                } else {
                    await actions.updateInfo!(file);
                    await vi.advanceTimersByTimeAsync(0);
                    expect(details).toHaveBeenCalledExactlyOnceWith(18);
                    expect(document.body.textContent).toContain('Updated');
                    const buttons = [...document.querySelectorAll('button')];
                    expect(buttons.find(button => button.textContent === 'Mark checked')?.disabled).toBe(false);
                    buttons.find(button => button.textContent === 'Cancel')!.click();
                    expect(document.querySelector('button')).toBeNull();
                }
                expect(execute).not.toHaveBeenCalled();
                await vi.advanceTimersByTimeAsync(5000);
                expect(h.writes).toEqual([]);
                expect(texts.get(path)).toBe(before);
                expect(app.workspace.getActiveFile()).toBe(file);

                // Simulate the user's unrelated save on the same handle, after the cancellation.
                texts.set(path, reordered);
                source.stat.mtime++;
                h.emit('changed', file);
                await vi.advanceTimersByTimeAsync(2999);
                expect(edit).not.toHaveBeenCalled();
                expect(texts.get(path)).toBe(reordered);
                await vi.advanceTimersByTimeAsync(1);
                expect.soft(edit).not.toHaveBeenCalled();
                expect(replace).not.toHaveBeenCalled();
                expect.soft(h.writes).toEqual([]);
                expect.soft(await app.vault.adapter.read(path)).toBe(reordered);
                expect.soft(notice).not.toHaveBeenCalled();
            } finally {
                ProductionEdits.dispose(app);
                document.body.innerHTML = '';
                vi.restoreAllMocks();
                vi.useRealTimers();
            }
        });
});
