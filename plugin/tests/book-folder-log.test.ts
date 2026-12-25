import * as feedback from '../src/save-feedback';
import {bindDocumentDefaults} from '../src/document-defaults';
import {Setting, TextComponent, type TFile} from 'obsidian';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {completionMonth} from '../src/completion-month';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import type {MediaFolderRevision} from '../src/media-folders';
import type {HeaderActions} from '../src/page-header';
import {BookProductionBridge, type BookBridgeDeps} from '../src/production-bridge-book';
import {ProductionEdits} from '../src/production-edits';
import {quickNoteActions} from '../src/quick-note-actions';
import {mountFinishDateField} from '../src/change-finish-date';
import {clearRecentChanges, recentChanges, undoRecent} from '../src/undo-toast';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

vi.mock('obsidian', async importOriginal => ({
    ...await importOriginal<typeof import('./obsidian-mock')>(),
    Notice: class {
        readonly containerEl = document.body.appendChild(document.createElement('div'));
        readonly messageEl = this.containerEl.appendChild(document.createElement('div'));
        hide() { this.containerEl.remove(); }
    },
}));

installObsidianDom();
const today = '2026-11-02';
const root = 'Catalog/Books', alternate = 'Other/Books';
const path = `${root}/Essays/Fixture.md`;
const original = '\uFEFF---\r\nType: Book\r\nTitle: Fixture\r\nStatus: Reading\r\nPages: 100\r\nCurrent Page: 20\r\ncustom: "keep" # exact\r\n---\r\n## Review\r\n\r\nHuman prose.  \r\n\r\n## Highlights\r\n\r\n> Original quote.  \r\n';
const draft = {date: '2026-10-20', grade: 'B+', favorite: true, review: 'My review.'};

function setup(before = original) {
    const h = createMockApp();
    for (const name of [root, alternate, `${root}/Essays`, 'Library/Books']) h.files.set(name, new TFolder(name));
    const file = h.addFile(path, before) as unknown as TFile;
    Object.assign(h.raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (name: string) => {
            const entry = h.files.get(name);
            return entry instanceof TFolder ? entry : null;
        },
        readBinary: async (target: TFile) => new TextEncoder().encode(await h.raw.vault.adapter.read(target.path)).buffer,
    });
    h.raw.metadataCache.getFileCache = target => ({frontmatter: splitMediaFrontmatter(h.texts.get(target.path)!).fm});
    let alive = true, typed = true;
    let selection: MediaFolderRevision = {selection: {version: 1, paths: {book: root}}, revision: 1};
    const choose = (book = alternate) => { selection = {selection: {version: 1, paths: {book}}, revision: selection.revision + 1}; };
    const progressSheet = vi.fn<BookBridgeDeps['progressSheet']>().mockResolvedValue({page: 40, note: 'A note | on progress', started: '2026-10-01'});
    const finishSheet = vi.fn<BookBridgeDeps['finishSheet']>(async (_file, _review, _mode, confirm) => {
        await confirm!(draft);
        return draft;
    });
    const bridge = new BookProductionBridge({app: h.app, edits: new ProductionEdits(h.app), kindOf: () => 'book',
        progressSheet, finishSheet, typed: () => typed, bookFolder: {readSelection: () => selection, alive: () => alive},
        openLibrary: {details: vi.fn(), search: vi.fn(), document: vi.fn(), isbn: vi.fn()}});
    return {...h, file, before, choose, progressSheet, finishSheet, bridge,
        actions: bridge.actions({} as HeaderActions, file), dispose: () => { alive = false; }, disableTyped: () => { typed = false; }};
}

beforeEach(() => {vi.useFakeTimers({toFake: ['Date']}); vi.setSystemTime(new Date(2026, 10, 2, 12));});
afterEach(() => {clearRecentChanges(); vi.useRealTimers(); vi.restoreAllMocks(); document.body.replaceChildren();});

describe('selected Books folder personal controls', () => {
    it('rates the configured Book and restores exact bytes after reassignment', async () => {
        const f = setup();
        await f.actions.rate(f.file, 'B+');
        const saved = f.texts.get(path)!;
        expect(saved).toContain('Rating: B+\r\n');
        expect(saved).toContain('custom: "keep" # exact\r\n');
        f.choose();
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(original);
    });

    it('toggles Favourite from current note text and refuses a non-personal field', async () => {
        const f = setup();
        f.raw.metadataCache.getFileCache = () => ({frontmatter: {Type: 'Book', Favorite: true}});
        await f.actions.change(f.file, fm => {fm.Favorite = fm.Favorite !== true;}, 'Favourite');
        const saved = f.texts.get(path)!;
        expect(splitMediaFrontmatter(saved).fm.Favorite).toBe(true);
        await expect(f.actions.change(f.file, fm => {fm.Status = 'Completed';}, 'Completed')).rejects.toThrow(/personal/u);
        expect(f.texts.get(path)).toBe(saved);
    });

    it('saves the Quick note and restores the original BOM and CRLF', async () => {
        const f = setup();
        await f.actions.quickNote!(f.file, 'Saved cue', original.slice(1));
        const saved = f.texts.get(path)!;
        expect(saved.startsWith('\uFEFF---\r\n')).toBe(true);
        expect(saved).toContain('Saved cue');
        expect(saved).toContain('Human prose.  \r\n');
        f.choose();
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(original);
    });

    it('refuses a stale Quick note or a control disposed inside publication', async () => {
        const f = setup();
        const newer = original + 'Independent edit.\r\n';
        f.texts.set(path, newer);
        await expect(f.actions.quickNote!(f.file, 'Stale cue', original)).rejects.toThrow(/changed/u);
        let active = true;
        const process = f.app.vault.process.bind(f.app.vault);
        vi.spyOn(f.app.vault, 'process').mockImplementation((file, edit) => {
            active = false;
            return process(file, edit);
        });
        await expect(f.actions.quickNote!(f.file, 'Disposed cue', newer, () => active)).rejects.toThrow(/no longer available/u);
        expect(f.writes).toEqual([]);
        expect(f.texts.get(path)).toBe(newer);
    });

    it('refuses a retyped Book even when the cached kind is unchanged', async () => {
        const f = setup(original.replace('Type: Book', 'Type: Article'));
        await expect(f.actions.rate(f.file, 'B+')).rejects.toThrow(/no longer a Book/u);
        expect(f.writes).toEqual([]);
    });
});

describe('selected Books folder reading controls', () => {
    it('writes progress and offers exact Undo after selecting another folder', async () => {
        const f = setup();
        await f.actions.noteControls(f.file, 'progress');
        expect(f.progressSheet).toHaveBeenCalledWith(f.file, true, expect.objectContaining({'Current Page': 20, Pages: 100}));
        const saved = f.texts.get(path)!;
        expect(saved.startsWith('\uFEFF---\r\n')).toBe(true);
        expect(saved).toContain(`| ${today} | 40 | A note &#124; on progress |\r\n`);
        expect(saved).toContain('Human prose.  \r\n');
        expect(saved).toContain('custom: "keep" # exact\r\n');
        expect(splitMediaFrontmatter(saved).fm).toMatchObject({'Current Page': 40, Progress: 40, 'Date Started': '2026-10-01'});
        expect(recentChanges()).toHaveLength(1);
        f.choose();
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(original);
        expect(f.writes.map(write => write.path)).toEqual([path, path]);
    });

    it.each(['read', 'process'])('keeps Recent Changes Undo available after a transient %s failure', async failure => {
        const f = setup();
        await f.actions.log(f.file);
        const saved = f.texts.get(path);
        const entry = recentChanges()[0];
        if (failure === 'read') vi.spyOn(f.app.vault, 'readBinary').mockRejectedValueOnce(new Error('Temporary read error'));
        else vi.spyOn(f.app.vault, 'process').mockRejectedValueOnce(new Error('Temporary write error'));

        await undoRecent(entry.id);
        expect(f.texts.get(path)).toBe(saved);
        expect(recentChanges()[0]).toMatchObject({id: entry.id, stale: false, busy: false});
        await undoRecent(entry.id);
        expect(f.texts.get(path)).toBe(original);
        expect(recentChanges()).toHaveLength(0);
    });

    it('preserves personal fields and tags in scoped progress and Undo', async () => {
        const extra = 'pageCount: 333\r\ntitle: Other heading\r\nRating: B\r\nrating: private\r\naliases: [Other]\r\ntags: [MyShelf, Status/Loaned, Status/Personal]\r\n';
        const before = original.replace('custom:', extra + 'custom:');
        const f = setup(before);
        await f.actions.log(f.file);
        expect(f.texts.get(path)).toContain(extra);
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(before);
    });

    it('preserves alias-only Book declaration through scoped progress', async () => {
        const before = original.replace('Type: Book', 'type: " Book " # old');
        const f = setup(before);
        await f.actions.log(f.file);
        const saved = f.texts.get(path)!;
        expect(saved).toContain('type: " Book " # old\r\n');
        expect(splitMediaFrontmatter(saved).fm).not.toHaveProperty('Type');
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(before);
    });

    it('refuses a settings round trip during an open progress sheet', async () => {
        const f = setup();
        f.progressSheet.mockImplementationOnce(async () => { f.choose(); f.choose(root); return {page: 50, note: ''}; });
        await expect(f.actions.log(f.file)).rejects.toThrow(/settings changed/u);
        expect(f.writes).toEqual([]);
        expect(f.texts.get(path)).toBe(original);
    });

    it('does not overwrite a newer edit made while finish is open', async () => {
        const pulse = vi.spyOn(feedback, 'pulseSavedReceipt');
        const f = setup(), newer = original + 'Another edit.\r\n';
        f.finishSheet.mockImplementationOnce(async (_file, _review, _mode, confirm) => {
            f.texts.set(path, newer);
            await confirm!(draft);
            return draft;
        });
        await expect(f.actions.noteControls(f.file, 'finish')).rejects.toThrow(/changed/u);
        expect(f.texts.get(path)).toBe(newer);
        expect(pulse).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toHaveLength(0);
    });

    it.each([original,original.replace('Status: Reading','Status: Reading\r\nRating: B+')])('writes an explicit finish grade, including one matching the existing property, and exactly undoes the note', async before => {
        const f = setup(before), dispose = bindDocumentDefaults(f.app, () => undefined, () => true, () => true);
        try {
            await f.actions.noteControls(f.file, 'finish');
            const saved = f.texts.get(path)!;
            const {fm, body} = splitMediaFrontmatter(saved);
            expect(fm.Rating).toBe('B+');
            expect(body).toContain('**B+** <!-- library-grade:v1 -->');
            expect(body).toContain('Human prose.  \r\n');
            expect(body).toContain('> Original quote.  \r\n');
            expect(saved).toContain('custom: "keep" # exact\r\n');
            expect(saved.startsWith('\uFEFF---\r\n')).toBe(true);
            expect(body.replace(/\r\n/gu,'')).not.toContain('\n');
            await undoRecent(recentChanges()[0].id);
            expect(f.texts.get(path)).toBe(before);
        } finally {dispose();}
    });

    it('uses the existing finish, reread and edit-finish transforms', async () => {
        const pulse = vi.spyOn(feedback, 'pulseSavedReceipt');
        const f = setup();
        await f.actions.noteControls(f.file, 'finish');
        expect(pulse.mock.calls.map(([target, kind]) => [target.ownerDocument, kind])).toEqual([[document, 'log']]);
        expect(document.querySelector('.library-toast-label > [data-library-saved-receipt]')).toBeTruthy();
        const first = f.texts.get(path)!;
        expect(f.finishSheet.mock.calls[0][2]).toBe('finish');
        expect(first).toContain('My review.');
        expect(splitMediaFrontmatter(first).fm).toMatchObject({Status: 'Completed', 'Date Completed': draft.date, Rating: draft.grade});

        await f.actions.noteControls(f.file, 'reread');
        const second = f.texts.get(path)!;
        expect(pulse.mock.calls.map(([target, kind]) => [target.ownerDocument, kind])).toEqual([[document, 'log'], [document, 'log']]);
        expect(f.finishSheet.mock.calls[1][2]).toBe('reread');
        expect(second).toContain('### Rereads\r\n');
        expect(second).toContain(`| ${draft.date} | ${draft.grade} | First read |`);

        f.finishSheet.mockImplementationOnce(async (_file, _review, _mode, confirm) => {
            const newer = {...draft, date: '2026-10-25', grade: 'A', review: ''};
            await confirm!(newer);
            return newer;
        });
        await f.actions.noteControls(f.file, 'finish');
        expect(f.finishSheet.mock.calls[2][2]).toBe('edit');
        expect(f.texts.get(path)).toContain('| 2026-10-25 | A |  |');
        expect(splitMediaFrontmatter(f.texts.get(path)!).fm.TimesCompleted).toBe(2);
        f.choose();
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(second);
        expect(pulse).toHaveBeenCalledTimes(2); // Neither editing the existing finish nor Undo logged another read.
    });

    it('retains completion-month history rules, explicit dates and duplicate guards', async () => {
        const month = completionMonth('book', '2026-10', 'October 2026')!;
        const f = setup(original.replace('Status: Reading', 'Status: Reading\r\nDate Completed: 2025-01-10\r\nGoogle Books ID: fixture-id'));
        const peer = f.addFile(`${root}/Other.md`, f.before);
        await expect(f.bridge.logFinishedInMonth(f.file, month)).rejects.toThrow(/provider item already exists/u);
        expect(f.writes).toEqual([]);
        f.texts.set(peer.path, f.before.replace('Type: Book', 'Type: Article'));
        f.finishSheet.mockImplementationOnce(async (_file, _review, _mode, confirm) => {
            const outOfRange = {...draft, date: today};
            await confirm!(outOfRange);
            return outOfRange;
        });
        await expect(f.bridge.logFinishedInMonth(f.file, month)).rejects.toThrow(/Choose a date in October 2026/u);
        expect(f.writes).toEqual([]);
        const receipt = await f.bridge.logFinishedInMonth(f.file, month);
        expect(receipt).toHaveProperty('undo');
        expect(f.finishSheet.mock.calls[2].slice(2)).toEqual(['reread', expect.any(Function), {completionMonth: month}, expect.objectContaining({'Date Completed': '2025-01-10'})]);
        expect(f.texts.get(path)).toContain('| 2025-01-10 | - | First read |');
        expect(f.texts.get(path)).toContain(`| ${draft.date} | ${draft.grade} |  |`);
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(f.before);
    });

    it('checks host authority when the scoped Save callback actually runs', async () => {
        const f = setup();
        const process = f.app.vault.process.bind(f.app.vault);
        vi.spyOn(f.app.vault, 'process').mockImplementationOnce((file, write) => {
            f.dispose();
            return process(file, write);
        });
        await expect(f.actions.log(f.file)).rejects.toThrow(/closed/u);
        expect(f.texts.get(path)).toBe(original);
        expect(f.writes).toEqual([]);
    });
});

describe('configured Book title controls', () => {
    it('sets Queue from the selected collection and restores exact bytes after reassignment', async () => {
        const before = original.replace('Status: Reading', 'Status: Reading\r\nstatus: Reading\r\ntags: [Notes, Status/Reading]');
        const f = setup(before);
        f.addFile(root + '/Queue peer.md', '---\nType: Book\nStatus: Queue\nQueue Position: 4.5\n---\n');
        f.addFile('Library/Books/Decoy.md', '---\nType: Book\nStatus: Queue\nQueue Position: 999\n---\n');
        await f.actions.setStatus(f.file, 'Queue');
        expect(splitMediaFrontmatter(f.texts.get(path)!).fm).toMatchObject({
            Status: 'Queue', status: 'Queue', tags: ['Notes', 'Status/Queue'], 'Queue Position': 5,
        });
        f.choose();
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(before);
        expect(f.writes.map(write => write.path)).toEqual([path, path]);
    });

    it('revalidates the selected collection at the Queue publication boundary', async () => {
        const f = setup();
        const peer = f.addFile(root + '/Queue peer.md', '---\nType: Book\nStatus: Queue\nQueue Position: 4\n---\n');
        const process = f.app.vault.process.bind(f.app.vault);
        vi.spyOn(f.app.vault, 'process').mockImplementation((file, callback) => {
            peer.stat.mtime++;
            f.texts.set(peer.path, f.texts.get(peer.path)!.replace('Position: 4', 'Position: 5'));
            return process(file, callback);
        });
        await expect(f.actions.setStatus(f.file, 'Queue')).rejects.toThrow(/folder changed/u);
        expect(f.texts.get(path)).toBe(original);
        expect(f.writes).toEqual([]);
    });

    it('refuses a retained status control after a settings round trip', async () => {
        const f = setup();
        f.choose(); f.choose(root);
        await expect(f.actions.setStatus(f.file, 'Queue')).rejects.toThrow(/settings changed/u);
        expect(f.writes).toEqual([]);
    });

    it('keeps scoped Quick Note through the shared production wrapper', async () => {
        const f = setup();
        const actions = quickNoteActions(f.app, f.actions, () => 'book');
        await actions.quickNote!(f.file, 'Selected Books note', original.slice(1));
        expect(f.texts.get(path)).toContain('Selected Books note');
        f.choose();
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(original);
    });

    function completedFixture(statusKey = 'Status') {
        const before = original.replace('Status: Reading', `${statusKey}: Completed\r\nDate Completed: "2026-10-21" # keep`);
        return setup(before);
    }

    it.each(['Status', 'status'])('edits the finish date with %s through the rendered field and restores just the original bytes', async statusKey => {
        const f = completedFixture(statusKey), rootEl = document.body.createDiv();
        const row = new Setting(rootEl);
        vi.spyOn(row, 'addText').mockImplementation(build => {build(new TextComponent(row.controlEl) as never); return row;});
        const field = mountFinishDateField(f.app, f.file, 'book', row, () => true, () => true, f.actions.finishDate?.(f.file));
        try {
            await vi.waitFor(() => expect(row.settingEl.hidden).toBe(false));
            const input = row.controlEl.querySelector('input')!;
            expect(input.value).toBe('2026-10-21');
            input.value = '2026-10-22';
            input.dispatchEvent(new Event('change'));
            await vi.waitFor(() => expect(f.texts.get(path)).toBe(f.before.replace('2026-10-21', '2026-10-22')));
            field.dispose();
            f.choose();
            await undoRecent(recentChanges()[0].id);
            expect(f.texts.get(path)).toBe(f.before);
        } finally {field.dispose();}
    });

    it('refuses a finish date from a replaced folder or changed note', async () => {
        const f = completedFixture(), access = f.actions.finishDate!(f.file), before = await access.read();
        f.texts.set(path, before + 'Newer prose.\r\n');
        await expect(access.save(before, '2026-10-22', () => true)).rejects.toThrow(/Book changed/u);
        expect(f.writes).toEqual([]);
        f.files.set(root, new TFolder(root));
        await expect(access.read()).rejects.toThrow(/replaced/u);
    });

    it('adds and removes title-side membership without modifying the playlist or losing a new link', async () => {
        const f = setup(original.replace('Title: Fixture', 'Title: Fixture\r\nPlaylists: ["[[Other|Leave this link]]"]'));
        f.files.set(root + '/Playlists', new TFolder(root + '/Playlists'));
        const playlistPath = root + '/Playlists/Work.md';
        const playlistBefore = `---\nType: Playlist\nMedia Type: Book\nPlaylist Kind: Curated\nPlaylist Source Folder: ${root}\n---\n## Items\n`;
        const playlist = f.addFile(playlistPath, playlistBefore) as unknown as TFile;
        await f.actions.playlistMembership!(f.file, playlist, true);
        const linked = f.texts.get(path)!;
        expect(splitMediaFrontmatter(linked).fm.Playlists).toEqual(['[[Other|Leave this link]]', `[[${root}/Playlists/Work|Work]]`]);
        await f.actions.playlistMembership!(f.file, playlist, false);
        expect(splitMediaFrontmatter(f.texts.get(path)!).fm.Playlists).toEqual(['[[Other|Leave this link]]']);
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(linked);
        expect(f.texts.get(playlistPath)).toBe(playlistBefore);
    });

    it('refuses title-side membership if the playlist is replaced or no longer eligible', async () => {
        const f = setup();
        f.files.set('Library/Books/Playlists', new TFolder('Library/Books/Playlists'));
        const playlistPath = 'Library/Books/Playlists/Work.md', playlistBefore = '---\nType: Playlist\n---\n';
        const first = f.addFile(playlistPath, playlistBefore) as unknown as TFile;
        const second = f.addFile(playlistPath, '---\nType: Article\n---\n') as unknown as TFile;
        await expect(f.actions.playlistMembership!(f.file, first, true)).rejects.toThrow(/playlist changed/u);
        await expect(f.actions.playlistMembership!(f.file, second, true)).rejects.toThrow(/no longer a Books playlist/u);
        expect(f.writes).toEqual([]);
    });
});

it('reserves distinct queue positions for overlapping Book title controls', async () => {
    const f = setup(), otherPath = root + '/Second.md';
    const other = f.addFile(otherPath, original) as unknown as TFile;
    const otherActions = f.bridge.actions({} as HeaderActions, other);
    await Promise.all([f.actions.setStatus(f.file, 'Queue'), otherActions.setStatus(other, 'Queue')]);
    const positions = [path, otherPath].map(name => Number(splitMediaFrontmatter(f.texts.get(name)!).fm['Queue Position']));
    expect(positions.sort((a, b) => a - b)).toEqual([1, 2]);
});

it('preserves a fractional Queue position already assigned to the Book', async () => {
    const f = setup(original.replace('Status: Reading', 'Status: Queue\r\nQueue Position: 4.5'));
    await f.actions.setStatus(f.file, 'Queue');
    expect(f.texts.get(path)).toBe(f.before);
    expect(f.writes).toEqual([]);
});

describe('starting another read in the selected Books folder', () => {
    const done = 'Date Completed: 2024-11-24', start = 'Date Started: 2024-10-01';
    const prior = original.replace('Status: Reading', ['Status: Completed', done, start, 'Rating: A', 'Progress: 100'].join('\r\n'))
        .replace('Current Page: 20', 'Current Page: 100');
    const table = (rows: string) => prior.replace('## Review',
        '## Rereads\r\n| Date | Grade | Notes |\r\n| --- | --- | --- |\r\n' + rows + '\r\n\r\n## Review');
    const row = '| 2024-11-24 | A | My \\| ending.   |  ';
    const mirrors = 'TimesCompleted: 2\r\nRereads: [2024-11-24, 2023-03-12]';
    const existing = table(row + '\r\n| 2023-03-12 | B | Retain this. |').replace(done, done + '\r\n' + mirrors);
    const reset = (input: string) => input.replace('Status: Completed', 'Status: Reading')
        .replace(start, 'Date Started: ' + today).replace('Current Page: 100', 'Current Page: 0').replace('Progress: 100', 'Progress: 0');

    it.each([
        ['seed one prior row only', prior, reset(prior).replace('## Highlights',
            '### Rereads\r\n| Date | Grade | Notes |\r\n| --- | --- | --- |\r\n| 2024-11-24 | A | First read · Started 2024-10-01 |\r\n\r\n## Highlights')],
        ['moved table preserving both mirrors', existing, reset(existing).replace(row, '| 2024-11-24 | A | My \\| ending. · Started 2024-10-01   |  ')],
    ])('publishes one byte-exact reset and undoes after folder reassignment — %s', async (_case, before, expected) => {
        const f = setup(before);
        const decoy = alternate + '/Fixture.md';
        f.addFile(decoy, before);
        f.raw.metadataCache.getFileCache = () => ({frontmatter: {Type: 'Book', Status: 'Completed', 'Date Completed': '2024-11-24'}});
        await f.actions.setStatus(f.file, 'Reading');
        expect(f.writes.map(write => write.path)).toEqual([path]);
        expect(f.texts.get(path)).toBe(expected);
        expect(f.texts.get(decoy)).toBe(before);
        expect(recentChanges()).toHaveLength(1);
        f.choose();
        await undoRecent(recentChanges()[0].id);
        expect(f.writes.map(write => write.path)).toEqual([path, path]);
        expect(f.texts.get(path)).toBe(before);
        expect(f.texts.get(decoy)).toBe(before);
    });

    it('starts the new read without inventing history when there was no start', async () => {
        const source = prior.replace(start + '\r\n', '');
        const f = setup(source);
        await f.actions.setStatus(f.file, 'Reading');
        const next = splitMediaFrontmatter(f.texts.get(path)!);
        expect(next.fm).toEqual({...splitMediaFrontmatter(source).fm, Status: 'Reading', 'Current Page': 0, Progress: 0, 'Date Started': today});
        expect(next.body).toBe(splitMediaFrontmatter(source).body);
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(source);
    });

    it.each([
        ['two rows on the prior day', table(row + '\r\n| 2024-11-24 | B | Other read |')],
        ['disputed completion', prior.replace(done, done + '\r\nDate Finished: 2024-11-23')],
        ['no prior day', prior.replace(done + '\r\n', '')],
        ['month only', prior.replace(done, 'Date Completed: 2024-11')],
        ['contradictory Notes marker', table('| 2024-11-24 | A | Started 2024-09-30 |')],
        ['competing alias', prior.replace(start, start + '\r\nIn Progress Started: 2024-09-30')],
        ['alias only', prior.replace(start, 'StartedWatching: 2024-10-01')],
    ])('refuses %s without changing the selected Book or offering Undo', async (_case, before) => {
        const f = setup(before);
        await expect(f.actions.setStatus(f.file, 'Reading')).rejects.toThrow();
        expect(f.writes).toEqual([]);
        expect(f.texts.get(path)).toBe(before);
        expect(recentChanges()).toHaveLength(0);
    });

    it.each(['settings round trip', 'root replacement', 'file replacement', 'typed disabled', 'new prose'])(
        'rejects a %s at the original transform', async fault => {
            const f = setup(prior);
            const process = f.raw.vault.process;
            const intercepted = vi.spyOn(f.raw.vault, 'process').mockImplementation((file, edit) => {
                if (fault === 'settings round trip') { f.choose(); f.choose(root); }
                if (fault === 'root replacement') f.files.set(root, new TFolder(root));
                if (fault === 'file replacement') f.addFile(path, prior);
                if (fault === 'typed disabled') f.disableTyped();
                if (fault === 'new prose') f.texts.set(path, prior + 'A later thought.\r\n');
                return process(file, edit);
            });
            await expect(f.actions.setStatus(f.file, 'Reading')).rejects.toThrow();
            expect(intercepted).toHaveBeenCalledOnce();
            expect(f.writes).toEqual([]);
            expect(f.texts.get(path)).toBe(fault === 'new prose' ? prior + 'A later thought.\r\n' : prior);
            expect(recentChanges()).toHaveLength(0);
        });

    it('cannot inherit the completed start and progress by going through Backlog', async () => {
        const f = setup(existing);
        await f.actions.setStatus(f.file, 'Backlog');
        const paused = existing.replace('Status: Completed', 'Status: Backlog');
        expect(f.texts.get(path)).toBe(paused);
        expect(f.writes.map(w => w.path)).toEqual([path]);
        expect(recentChanges()).toHaveLength(1);
        const id = recentChanges()[0].id;
        await expect(f.actions.setStatus(f.file, 'Reading')).rejects.toThrow('Rereads table needs review');
        expect(f.texts.get(path)).toBe(paused);
        expect(f.writes.map(w => w.path)).toEqual([path]);
        expect(recentChanges().map(change => change.id)).toEqual([id]);
        await undoRecent(id);
        expect(f.texts.get(path)).toBe(existing);
        expect(f.writes.map(w => w.path)).toEqual([path, path]);
    });

    it.each(['Queue', 'Index', 'Backlog'])('refuses an old start in %s despite a cached active pause', async status => {
        const source = prior.replace('Status: Completed', 'Status: ' + status);
        const f = setup(source);
        f.raw.metadataCache.getFileCache = () => ({frontmatter: {Type: 'Book', Status: status,
            'Date Completed': '2024-11-24', 'Date Started': '2026-10-01', 'Current Page': 20, Progress: 20}});
        await expect(f.actions.setStatus(f.file, 'Reading')).rejects.toThrow('Rereads table needs review');
        expect(f.texts.get(path)).toBe(source);
        expect(f.writes).toEqual([]);
        expect(recentChanges()).toHaveLength(0);
    });

    it('resumes a paused later read without replacing its start or partial progress', async () => {
        const active = existing.replace('Status: Completed', 'Status: Reading').replace(start, 'Date Started: 2026-10-01')
            .replace('Current Page: 100', 'Current Page: 20').replace('Progress: 100', 'Progress: 20');
        const f = setup(active);
        await f.actions.setStatus(f.file, 'Backlog');
        const paused = active.replace('Status: Reading', 'Status: Backlog');
        expect(f.texts.get(path)).toBe(paused);
        await f.actions.setStatus(f.file, 'Reading');
        expect(f.texts.get(path)).toBe(active);
        expect(f.writes.map(w => w.path)).toEqual([path, path]);
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(paused);
    });

    it('starts an ordinary queued Book without inventing a start, progress or read history', async () => {
        const fresh = original.replace('Current Page: 20\r\n', '');
        const queued = fresh.replace('Status: Reading', 'Status: Queue\r\nQueue Position: 4');
        const f = setup(queued);
        await f.actions.setStatus(f.file, 'Reading');
        expect(f.texts.get(path)).toBe(fresh);
        expect(f.writes.map(w => w.path)).toEqual([path]);
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(queued);
    });

    it('cannot mark a paused later read Completed against its old finish', async () => {
        const active = existing.replace('Status: Completed', 'Status: Reading').replace(start, 'Date Started: 2026-10-01')
            .replace('Current Page: 100', 'Current Page: 20').replace('Progress: 100', 'Progress: 20');
        const f = setup(active);
        await f.actions.setStatus(f.file, 'Backlog');
        const paused = active.replace('Status: Reading', 'Status: Backlog');
        expect(f.texts.get(path)).toBe(paused);
        const id = recentChanges()[0].id;
        await expect(f.actions.setStatus(f.file, 'Completed')).rejects.toThrow('resume Reading before logging this reread');
        expect(f.finishSheet).not.toHaveBeenCalled();
        expect(f.progressSheet).not.toHaveBeenCalled();
        expect(f.writes.map(w => w.path)).toEqual([path]);
        expect(recentChanges().map(change => change.id)).toEqual([id]);
        expect(f.texts.get(path)).toBe(paused);
        await undoRecent(id);
        expect(f.texts.get(path)).toBe(active);
    });

    it.each(['2024-10-01', '2024-11-24'])('restores only Completed from Backlog for the prior read begun %s', async day => {
        const finished = existing.replace(start, 'Date Started: ' + day);
        const held = finished.replace('Status: Completed', 'Status: Backlog');
        const f = setup(held);
        await f.actions.setStatus(f.file, 'Completed');
        expect(f.finishSheet).not.toHaveBeenCalled();
        expect(f.progressSheet).not.toHaveBeenCalled();
        expect(f.texts.get(path)).toBe(finished);
        expect(f.writes.map(w => w.path)).toEqual([path]);
        expect(recentChanges()).toHaveLength(1);
        await undoRecent(recentChanges()[0].id);
        expect(f.texts.get(path)).toBe(held);
        expect(f.writes.map(w => w.path)).toEqual([path, path]);
    });

    it.each(['Date Finished', 'Date-Completed', 'Finished'])('restores Completed from Queue with only %s and undoes the exact bytes', async alias => {
        const recordedFinish = alias + ': "2024-11-24" # prior finish';
        const completed = prior.replace(done, recordedFinish);
        const held = completed.replace('Status: Completed', 'Status: Queue\r\nQueue Position: 7');
        const f = setup(held);
        await f.actions.setStatus(f.file, 'Completed');
        expect(f.finishSheet).not.toHaveBeenCalled();
        expect(f.progressSheet).not.toHaveBeenCalled();
        expect(f.texts.get(path)).toBe(completed);
        expect(f.writes.map(write => write.path)).toEqual([path]);
        expect(recentChanges()).toHaveLength(1);
        await undoRecent(recentChanges()[0].id);
        expect(Buffer.from(f.texts.get(path)!)).toEqual(Buffer.from(held));
        expect(f.writes.map(write => write.path)).toEqual([path, path]);
    });

    it('refuses a scoped Completed selection if typed mode is disabled during the binary note read', async () => {
        const held = prior.replace('Status: Completed', 'Status: Queue\r\nQueue Position: 7');
        const f = setup(held);
        const readBinary = vi.spyOn(f.app.vault, 'readBinary').mockImplementationOnce(async target => {
            const bytes = new TextEncoder().encode(await f.raw.vault.adapter.read(target.path)).buffer;
            f.disableTyped();
            return bytes;
        });
        await expect(f.actions.setStatus(f.file, 'Completed')).rejects.toThrow('Not available on library notes yet');
        expect(readBinary).toHaveBeenCalledWith(f.file);
        expect(f.finishSheet).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
        expect(f.texts.get(path)).toBe(held);
        expect(recentChanges()).toHaveLength(0);
    });

    it('refuses a scoped Completed selection if typed mode is disabled inside the write boundary', async () => {
        const held = prior.replace('Status: Completed', 'Status: Queue\r\nQueue Position: 7');
        const f = setup(held);
        const process = f.raw.vault.process;
        const intercepted = vi.spyOn(f.raw.vault, 'process').mockImplementation((file, edit) => {
            f.disableTyped();
            return process(file, edit);
        });
        await expect(f.actions.setStatus(f.file, 'Completed')).rejects.toThrow('Not available on library notes yet');
        expect(intercepted).toHaveBeenCalledOnce();
        expect(f.finishSheet).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
        expect(f.texts.get(path)).toBe(held);
        expect(recentChanges()).toHaveLength(0);
    });
});
