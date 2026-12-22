import {describe, expect, it, vi} from 'vitest';
import {Menu, type TFile} from 'obsidian';
import {LibraryBasesRenderer} from '../src/bases-renderer';
import {HubSelection} from '../src/hub-selection';
import * as ui from '../src/dashboard-ui';
import * as toasts from '../src/undo-toast';
import {parse} from 'yaml';
import {captureBookFolderScope} from '../src/book-folder-scope';
import {editorMediaFromFrontmatter} from '../src/editor-media';
import {mountSelectionBar, statusRows, statusItems} from '../src/hub-batch';
import {ProductionEdits} from '../src/production-edits';
import {QueueJournal} from '../src/queue-journal';
import {bindWishlist, refreshWishlist} from '../src/wishlist';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

function fixture() {
    const f = createMockApp();
    const add = (type: string, status = 'Backlog', folder = type === 'Book' ? 'Shelf/Books' : 'Library/Video Games') =>
        f.addFile(folder + '/' + type + '.md', '---\nType: ' + type + '\nStatus: ' + status + '\nstatus: ' + status +
            '\ntags: [Status/' + status + ', Mine]\nBacklog Position: 4\nDate Completed: 2025-01-02\nCurrent Page: 56\n---\nHuman history\n') as unknown as TFile;
    const fields = (file: TFile) => parse(f.texts.get(file.path)!.split('---')[1]) as Record<string, unknown>;
    const media = (file: TFile) => editorMediaFromFrontmatter(file, fields(file))!;
    f.files.set('Shelf/Books', new TFolder('Shelf/Books'));
    Object.assign(f.raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (target: string) => f.files.get(target) ?? null,
        readBinary: async (file: TFile) => new TextEncoder().encode(await f.raw.vault.adapter.read(file.path)).buffer,
    });
    Object.assign(f.raw.metadataCache, {getFileCache: (file: TFile) => ({frontmatter: fields(file)})});
    const read = () => ({selection: {version: 1, paths: {book: 'Shelf/Books'}}, revision: 1});
    const scope = {folder: captureBookFolderScope(f.app.vault, read), active: () => true};
    return {...f, add, media, fields, scope, journal: new QueueJournal(f.app), edits: new ProductionEdits(f.app, () => {})};
}

describe('Wishlist batch status', () => {
    it('limits the shared choice to opted-in books and games, with active playthroughs blocked', () => {
        const f = fixture(), book = f.media(f.add('Book')), game = f.media(f.add('Game', 'In Progress'));
        const movie = f.media(f.add('Movie', 'Backlog', 'Library/Movies'));
        const row = (...items: typeof book[]) => statusRows(items, f.app).find(item => item.value === 'Wishlist');
        expect(row(book)).toBeUndefined();
        const off = bindWishlist(f.app, () => true);
        expect(row(book)?.blocked).toBe(false);
        expect(row(book, game)?.blocked).toBe(true);
        expect(row(book, movie)).toBeUndefined();
        off();
        expect(() => statusItems(f.app, [book], 'Wishlist')).toThrow('Wishlist is off');
    });

    it('preserves history and synchronises existing mirrors with one exact Undo after disabling', async () => {
        const f = fixture(), files = [f.add('Book'), f.add('Game')], before = new Map(f.texts);
        const off = bindWishlist(f.app, () => true);
        const changes = files.map(file => ({file, status: 'Wishlist'}));
        const result = await f.journal.setStatuses(changes, f.scope, true);
        expect(result.changed).toBe(2);
        for (const file of files) {
            expect(f.fields(file)).toMatchObject({Status: 'Wishlist', status: 'Wishlist', tags: ['Status/Wishlist', 'Mine'],
                'Date Completed': '2025-01-02', 'Current Page': 56});
            expect(f.fields(file)).not.toHaveProperty('Backlog Position');
            expect(f.texts.get(file.path)).toContain('Human history');
        }
        off();
        await f.journal.undo(result.id);
        expect(f.texts).toEqual(before);
        await expect(f.journal.setStatuses(changes, f.scope, true)).rejects.toThrow('Wishlist is off');
        expect(f.texts).toEqual(before);
    });

    it('allows leaving an existing Wishlist while off, including exact restoration via Undo', async () => {
        const f = fixture(), files = [f.add('Book', 'Wishlist'), f.add('Game', 'Wishlist')], before = new Map(f.texts);
        const result = await f.journal.setStatuses(files.map(file => ({file, status: 'Index'})), f.scope, true);
        for (const file of files) expect(f.fields(file)).toMatchObject({Status: 'Index', status: 'Index', tags: ['Status/Index', 'Mine']});
        await f.journal.undo(result.id);
        expect(f.texts).toEqual(before);
    });

    it('leaves an already saved value byte-for-byte alone without publishing a no-op or adding Undo', async () => {
        const f = fixture(), file = f.add('Game', 'Wishlist'), before = new Map(f.texts);
        const result = await f.journal.setStatuses([{file, status: 'Wishlist'}]);
        expect(result.changed).toBe(0);
        expect(f.journal.status().undoEntries).toBe(0);
        expect(f.writes).toHaveLength(0);
        expect(f.texts).toEqual(before);
    });

    it('preserves a newer edit when Undo would restore Wishlist', async () => {
        const f = fixture(), file = f.add('Game', 'Wishlist');
        const result = await f.journal.setStatuses([{file, status: 'Backlog'}], f.scope, true);
        const updated = f.texts.get(file.path)! + 'New note after moving to Backlog\n';
        f.texts.set(file.path, updated);
        await expect(f.journal.undo(result.id)).rejects.toThrow('file changed');
        expect(f.texts.get(file.path)).toBe(updated);
    });

    it('rolls back the first note when the preference disappears inside the second save', async () => {
        const f = fixture(), files = [f.add('Book'), f.add('Game')], before = new Map(f.texts);
        const off = bindWishlist(f.app, () => true), process = f.raw.vault.process;
        vi.spyOn(f.raw.vault, 'process').mockImplementation((file, apply) => {
            if (file.path === files[1].path) off();
            return process(file, apply);
        });
        await expect(f.journal.setStatuses(files.map(file => ({file, status: 'Wishlist'})), f.scope, true)).rejects.toThrow('Wishlist is off');
        expect(f.writes.map(write => write.path)).toEqual([files[0].path, files[0].path]);
        expect(f.texts).toEqual(before);
    });

    it.each(['Status', 'status'])('rechecks the %s destination in the last production callback', async key => {
        const f = fixture(), file = f.add('Game'), before = new Map(f.texts);
        const off = bindWishlist(f.app, () => true), process = f.raw.vault.process;
        vi.spyOn(f.raw.vault, 'process').mockImplementationOnce((target, apply) => {
            off();
            return process(target, apply);
        });
        await expect(f.edits.edit(file, {[key]: 'Wishlist'}, 'Move')).rejects.toThrow('Wishlist is off');
        expect(f.texts).toEqual(before);
        expect(f.writes).toHaveLength(0);
    });

    it.each([['Game', 'In Progress', 'Video Games', 'playthrough'], ['Movie', 'Backlog', 'Movies', 'only available']])(
        'refuses direct or grouped %s changes that cannot use a simple status write', async (type, current, folder, reason) => {
            const f = fixture(), file = f.add(type, current, 'Library/' + folder);
            bindWishlist(f.app, () => true);
            await expect(f.journal.setStatuses([{file, status: 'Wishlist'}])).rejects.toThrow(reason);
            await expect(f.edits.edit(file, {Status: 'Wishlist'}, 'Move')).rejects.toThrow(reason);
            expect(f.writes).toHaveLength(0);
        });
});

describe('Wishlist selection and poster actions', () => {
    it('closes stale status choices, refuses a retained action and reads the new value on reopening', async () => {
        installObsidianDom();
        const f = fixture(), host = document.body.createDiv(), file = f.add('Game');
        const leaf = {view: {containerEl: host, file}};
        Object.assign(f.app.workspace, {iterateAllLeaves: (visit: (value: unknown) => void) => visit(leaf)});
        let enabled = true;
        const off = bindWishlist(f.app, () => enabled);
        const hide = vi.fn(), toast = vi.spyOn(toasts, 'showToast').mockReturnValue({} as never);
        const menu = vi.spyOn(ui, 'menuFrom').mockReturnValue({onHide: () => {}, hide} as never);
        const selection = new HubSelection(host);
        selection.begin();
        const dispose = mountSelectionBar(selection, {app: f.app, resumed: () => {}});
        try {
            selection.toggle(file.path);
            const open = () => {
                host.querySelector<HTMLButtonElement>('.library-select-action')!.click();
                return menu.mock.calls.at(-1)![1].find((row): row is Exclude<ui.MenuEntry, '-'> => row !== '-' && row.label === 'Wishlist');
            };
            const row = open();
            expect(row).toBeDefined();
            enabled = false;
            refreshWishlist(f.app);
            expect(hide).toHaveBeenCalledOnce();
            await row!.run();
            expect(toast.mock.calls.at(-1)?.[0]).toMatch(/^Wishlist is off/u);
            expect(selection.size).toBe(1);
            expect(f.writes).toHaveLength(0);
            expect(open()).toBeUndefined();
        } finally {
            dispose(); off(); menu.mockRestore(); toast.mockRestore(); host.remove();
        }
    });

    it('refuses to resume an ambiguous prior read even when leaving Wishlist', async () => {
        const f = fixture(), file = f.add('Book', 'Wishlist');
        f.texts.set(file.path, f.texts.get(file.path)!.replace('Current Page:', 'Date Started: 2025-01-01\nCurrent Page:'));
        await expect(f.journal.setStatuses([{file, status: 'Reading'}], f.scope, true)).rejects.toThrow('Rereads table needs review');
        expect(f.writes).toHaveLength(0);
    });

    it.each([['Book', 'Books'], ['Game', 'Video Games'], ['Movie', 'Movies']])(
        'limits poster moves out of Wishlist to current book and game notes (%s)', (type, folder) => {
            installObsidianDom();
            const f = fixture(), file = f.add(type, 'Wishlist', 'Library/' + folder), root = document.body.createDiv();
            const entry = f.media(file), setStatus = vi.fn(async () => {});
            const renderer = Object.assign(Object.create(LibraryBasesRenderer.prototype) as object, {
                root, view: {app: f.app}, services: {setStatus}, kind: 'posters', cards: new WeakMap(), peers: new Map(), entries: [],
            }) as unknown as {
                queueChip(node: HTMLElement, row: typeof entry, playlist: boolean): void;
                menu(x: number, y: number, row: typeof entry): void;
            };
            const actions = new Map<string, () => void>();
            const menu = vi.spyOn(Menu.prototype, 'addItem').mockImplementation(function (this: Menu, build) {
                let title = '';
                build({setTitle(value: string) {title = value; return this;}, setIcon() {return this;},
                    onClick(run: () => void) {actions.set(title, run); return this;}} as never);
                return this;
            });
            try {
                renderer.queueChip(root, entry, false);
                renderer.menu(0, 0, entry);
                const button = root.querySelector<HTMLButtonElement>('.library-card-queue'), remove = actions.get('Remove from Wishlist');
                if (type === 'Movie') {
                    expect(button).toBeNull(); expect(remove).toBeUndefined();
                    return;
                }
                button!.click(); remove!();
                expect(setStatus.mock.calls).toEqual([[file, 'Queue'], [file, 'Index']]);
                const next = root.createDiv();
                renderer.queueChip(next, entry, false);
                f.texts.set(file.path, f.texts.get(file.path)!.replaceAll('Wishlist', 'Index'));
                next.querySelector<HTMLButtonElement>('.library-card-queue')!.click(); remove!();
                expect(setStatus).toHaveBeenCalledTimes(2);
            } finally {menu.mockRestore(); root.remove();}
        });
});
