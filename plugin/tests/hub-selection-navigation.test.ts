import type {TFile} from 'obsidian';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {mountSelectionBar} from '../src/hub-batch';
import {onHubSelection, selectionFor} from '../src/hub-selection';
import * as dashboard from '../src/dashboard-ui';
import * as playlists from '../src/production-playlists';
import {ProductionEdits} from '../src/production-edits';
import {connectFolioAppearance} from '../src/folio-appearance';
import {registerSheetAppearance} from '../src/mobile-sheet';
import * as confirms from '../src/confirm-action';
import * as toasts from '../src/undo-toast';
import {createMockApp, installObsidianDom} from './obsidian-mock';
installObsidianDom();
afterEach(() => {vi.restoreAllMocks(); document.body.replaceChildren();});
function fixture(article: boolean) {
    const mock = createMockApp(), host = document.createElement('div'); host.className = 'workspace-leaf-content'; document.body.append(host);
    const movie = mock.addFile('Library/Movies/Movies.md', 'hub'), articles = mock.addFile('Library/Articles/Articles.md', 'hub');
    const leaf = {view: {containerEl: host, file: article ? articles : movie}};
    Object.assign(mock.app.workspace, {iterateAllLeaves: (visit: (value: unknown) => void) => visit(leaf)});
    const kinds = new Map<string, Record<string, unknown>>();
    vi.spyOn(mock.app.metadataCache, 'getFileCache').mockImplementation(file => ({
        frontmatter: kinds.get(file.path) ?? {Type: file.path.startsWith('Library/Articles/') ? 'article' : 'movie', Status: 'Index'}
    }) as never);
    vi.spyOn(toasts, 'showToast').mockReturnValue({host: {}, fail: vi.fn(), hide: vi.fn(), done: vi.fn()});
    vi.spyOn(toasts, 'undoToast').mockReturnValue(undefined as never);
    let dispose = () => {};
    const off = onHubSelection(selection => {dispose = mountSelectionBar(selection, {app: mock.app, resumed: () => {}});});
    const selection = selectionFor(host)!;
    const navigate = (article: boolean) => {leaf.view.file = article ? articles : movie; mock.emit('file-open', leaf.view.file);};
    const choose = (article: boolean, count = 1) => {selection.begin(); for (let i = 0; i < count; i++) selection.toggle(mock.addFile(`Library/${article ? 'Articles' : 'Movies'}/Selected ${i}.md`, 'note').path);};
    const buttons = () => [...host.querySelectorAll('button')];
    const cleanup = () => {dispose(); off(); host.remove();};
    return {...mock, host, kinds, selection, navigate, choose, buttons, cleanup};
}
describe('same-tab selection adapter lifecycle through selectionFor/onHubSelection', () => {
    it('enrolls the visible batch bar and releases it on Done and navigation', async () => {
        const h=fixture(false);
        const appearance=connectFolioAppearance(h.app,'jack-library','apple');
        const unregister=registerSheetAppearance(h.app,appearance.bind);
        const bar=()=>h.host.querySelector<HTMLElement>('.library-select-bar')!;
        const attr=(el:Element)=>el.getAttribute('data-folio-appearance');
        try {
            h.choose(false);
            await vi.waitFor(()=>expect(bar()).not.toBeNull());
            const original=bar();
            expect(attr(original)).toBe('apple');
            expect(attr(h.host)).toBeNull();
            appearance.set('obsidian');
            expect(attr(original)).toBe('obsidian');
            original.querySelector<HTMLButtonElement>('.library-select-done')!.click();
            expect(original.hidden).toBe(true);
            expect(attr(original)).toBeNull();
            h.choose(false);
            expect(bar()).toBe(original);
            expect(attr(original)).toBe('obsidian');
            h.navigate(true);
            expect(attr(original)).toBeNull();
            expect(attr(bar())).toBeNull();
            h.choose(true);
            expect(attr(bar())).toBe('obsidian');
        } finally {
            h.cleanup();unregister();appearance.dispose();
        }
    });
    it('retires a detached media button on Article navigation, then supports a fresh media selection', async () => {
        const h = fixture(false);
        const write = vi.spyOn(ProductionEdits.prototype, 'editMany').mockResolvedValue(async () => {});
        try {
            h.choose(false);
            await vi.waitFor(() => expect(h.buttons().length).toBeGreaterThan(0));
            const retained = h.buttons().find(button => button.textContent === 'Favourite')!;
            h.navigate(true);
            h.choose(true);
            retained.dispatchEvent(new MouseEvent('click', {bubbles: true}));
            expect(write).not.toHaveBeenCalled();
            expect(h.buttons().find(button => button.textContent === 'Favourite')?.disabled).toBe(true);
            h.navigate(false);
            h.choose(false);
            h.buttons().find(button => button.textContent === 'Favourite')!.click();
            await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
            expect(write.mock.calls[0][0]).toEqual([
                {file: h.files.get('Library/Movies/Selected 0.md'), patch: {Favorite: true}}
            ]);
        } finally {h.cleanup();}
    });

    it.each(['navigate', 'retype', 'move'] as const)('rechecks the pending batch after confirmation on %s', async change => {
        const h = fixture(false);
        let answer!: (value: boolean) => void;
        const ask = vi.spyOn(confirms, 'confirmAction').mockReturnValue(new Promise(resolve => {answer = resolve;}));
        const write = vi.spyOn(ProductionEdits.prototype, 'editMany').mockResolvedValue(async () => {});
        try {
            h.choose(false, 51);
            await vi.waitFor(() => expect(h.host.querySelector('.library-select-bar')).not.toBeNull());
            h.buttons().find(button => button.textContent === 'Favourite')!.click();
            expect(ask).toHaveBeenCalledOnce();

            const first = h.selection.paths[0];
            if (change === 'navigate') {
                h.navigate(true);
                h.choose(true);
            }
            if (change === 'retype') h.kinds.set(first, {Type: 'movie', type: 'article'});
            if (change === 'move') {
                const file = h.files.get(first)!;
                file.path = 'Library/Articles/Moved.md';
                h.files.delete(first);
                h.files.set(file.path, file);
            }
            const newer = h.selection.paths;
            answer(true);
            await Promise.resolve();
            expect(write).not.toHaveBeenCalled();
            expect(h.selection.paths).toEqual(newer);
            expect(h.writes).toEqual([]);
        } finally {h.cleanup();}
    });

    it.each(['Set status', 'Add to playlist'] as const)('a retained %s choice cannot write after its target becomes an article', async label => {
        const h = fixture(false);
        const menu = vi.spyOn(dashboard, 'menuFrom').mockReturnValue({onHide:vi.fn()} as never);
        const picker = vi.spyOn(playlists, 'pickPlaylists').mockImplementation(() => {});
        const write = vi.spyOn(ProductionEdits.prototype, 'editMany').mockResolvedValue(async () => {});
        try {
            h.choose(false);
            const playlist = h.addFile('Library/Movies/Playlists/Fixture.md', '');
            await vi.waitFor(() => expect(h.buttons().length).toBeGreaterThan(0));
            h.buttons().find(button => button.textContent === label)!.click();
            const queue = menu.mock.calls.at(-1)?.[1].find(entry => entry !== '-' && entry.label === 'Queue');
            if (label === 'Set status') expect(queue).toEqual(expect.objectContaining({run: expect.any(Function)}));
            else expect(picker).toHaveBeenCalledOnce();
            h.kinds.set(h.selection.paths[0], {Type: 'article', Status: 'Index'});
            if (queue && queue !== '-') await queue.run();
            else picker.mock.calls[0][4](playlist as unknown as TFile);
            expect(write).not.toHaveBeenCalled();
            expect(h.writes).toEqual([]);
        } finally {h.cleanup();}
    });

    it.each(['Favourite', 'Add to queue'] as const)('refuses %s when Article bytes arrive inside the write boundary', async label => {
        const h = fixture(false);
        try {
            const before = '---\nType: movie\nStatus: Index\nFavorite: false\n---\nAuthored prose.\n';
            const file = h.addFile('Library/Movies/Selected film.md', before);
            const article = before.replace('Type: movie', 'Type: Article');
            h.selection.begin();
            h.selection.toggle(file.path);
            await vi.waitFor(() => expect(h.buttons().length).toBeGreaterThan(0));
            const process = h.raw.vault.process;
            const write = vi.spyOn(h.raw.vault, 'process').mockImplementation(async (target, change) => {
                if (target === file) h.texts.set(file.path, article);
                return process(target, change);
            });
            h.buttons().find(button => button.textContent === label)!.click();
            await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(h.texts.get(file.path)).toBe(article);
            expect(h.writes).toEqual([]);
            expect(toasts.undoToast).not.toHaveBeenCalled();
        } finally {h.cleanup();}
    });

    it('refuses a mixed selection, then writes and exactly undoes the selected Book without editing the article', async () => {
        const h = fixture(true);
        try {
            h.choose(true);
            const articlePath = h.selection.paths[0];
            const before = '---\nType: book\nFavorite: false\n---\nAuthored Book prose.\n';
            const book = h.addFile('Library/Books/Selected book.md', before);
            h.kinds.set(book.path, {Type: 'book', Favorite: false});
            h.selection.toggle(book.path);
            await vi.waitFor(() => expect(h.buttons().length).toBeGreaterThan(0));
            const favourite = () => h.buttons().find(button => button.textContent === 'Favourite')!;
            expect(favourite().disabled).toBe(true);
            favourite().click();
            expect(h.writes).toEqual([]);
            expect(toasts.undoToast).not.toHaveBeenCalled();
            expect(h.texts.get(book.path)).toBe(before);
            h.selection.toggle(articlePath);
            expect(h.selection.paths).toEqual([book.path]);
            expect(favourite().disabled).toBe(false);
            favourite().click();
            const toast = vi.mocked(toasts.undoToast);
            await vi.waitFor(() => expect(toast).toHaveBeenCalledOnce());
            expect(h.texts.get(book.path)).toBe(before.replace('Favorite: false', 'Favorite: true'));
            expect(h.writes.map(write => write.path)).toEqual([book.path]);
            await toast.mock.calls[0][1]!();
            expect(h.texts.get(book.path)).toBe(before);
            expect(h.texts.get(articlePath)).toBe('note');
            expect(h.writes.map(write => write.path)).toEqual([book.path, book.path]);
        } finally {h.cleanup();}
    });
});
