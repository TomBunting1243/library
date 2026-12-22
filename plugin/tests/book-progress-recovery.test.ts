import {discardDraft} from './discard-draft';
import type {App, TFile} from 'obsidian';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {openBookProgressSheet, type BookProgressResult} from '../src/book-sheets';
import {finishSheet} from '../src/finish-sheet';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import type {MediaFolderRevision} from '../src/media-folders';
import type {HeaderActions} from '../src/page-header';
import {BookProductionBridge, type BookBridgeDeps} from '../src/production-bridge-book';
import {ProductionEdits} from '../src/production-edits';
import {clearRecentChanges, recentChanges} from '../src/undo-toast';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

// Only the Obsidian desktop shell and settings adapter are substitutes. Use the
// real MobileModal, finish controls, progress sheet, scoped writer and Undo.
vi.mock('obsidian', async importOriginal => {
    const host = await importOriginal<typeof import('./obsidian-mock')>();
    class Modal {
        containerEl = document.createElement('div');
        modalEl = this.containerEl.appendChild(document.createElement('div'));
        titleEl = this.modalEl.appendChild(document.createElement('h2'));
        contentEl = this.modalEl.appendChild(document.createElement('div'));
        constructor(readonly app: App) {}
        setTitle(title: string) {this.titleEl.textContent = title;}
        open() {
            document.body.append(this.containerEl);
            this.modalEl.addEventListener('keydown', e => {if (e.key === 'Escape') this.close();});
            this.onOpen();
        }
        close() {this.onClose(); this.containerEl.remove();}
        onOpen() {}
        onClose() {}
    }
    class Setting {
        readonly settingEl: HTMLElement;
        readonly desc: HTMLElement;
        constructor(parent: HTMLElement) {
            this.settingEl = parent.createDiv({cls: 'setting-item'});
            this.desc = this.settingEl.createDiv({cls: 'setting-item-description'});
        }
        setName(name: string) {this.settingEl.setAttribute('aria-label', name);}
        setDesc(value: string) {this.desc.textContent = value;}
        setClass(cls: string) {this.settingEl.classList.add(cls);}
        addText(build: (c: InstanceType<typeof host.TextComponent>) => void) {build(new host.TextComponent(this.settingEl));}
        addTextArea(build: (c: InstanceType<typeof host.TextAreaComponent>) => void) {build(new host.TextAreaComponent(this.settingEl));}
    }
    class SettingGroup {
        constructor(private parent: HTMLElement) {}
        addSetting(build: (s: Setting) => void) {build(new Setting(this.parent));}
    }
    class Notice {
        containerEl = document.body.appendChild(document.createElement('div'));
        messageEl = this.containerEl.appendChild(document.createElement('div'));
        constructor(message: string) {this.messageEl.textContent = message;}
        hide() {this.containerEl.remove();}
    }
    return {...host, Modal, SettingGroup, Notice};
});

const root = 'Reading shelf/Books', other = 'Library/Books';
const path = root + '/Fixture.md', decoy = other + '/Fixture.md';
const original = ['\uFEFF---', 'Type: Book', 'Title: Fixture', 'Status: Reading', 'Pages: 100', 'Current Page: 20',
    'Date Started: 2026-09-01', 'custom: "kept" # exact', '---', '## Review', '', 'My own words.  ', '',
    '## Reading log', '', '| Date | Page | Note |', '| --- | --- | --- |', '| 2026-09-01 | 20 | Existing |', ''].join('\r\n');
const rawNote = '  My note | café  ', start = '2026-10-01';
type Confirm = (result: BookProgressResult) => Promise<unknown>;

beforeEach(() => {installObsidianDom(); vi.useFakeTimers({toFake: ['Date']}); vi.setSystemTime(new Date(2026, 10, 2, 12));});
afterEach(() => {clearRecentChanges(); vi.restoreAllMocks(); vi.useRealTimers(); document.body.replaceChildren();});

function input(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
    field.value = value;
    expect(field.value).toBe(value);
    field.dispatchEvent(new Event('input', {bubbles: true}));
}
function controls() {
    const modal = document.querySelector<HTMLElement>('.library-finish-modal')!;
    expect(modal.querySelector('h2')?.textContent).toBe('Update progress');
    const page = modal.querySelector<HTMLInputElement>('input[aria-label="Current page"]')!;
    const started = modal.querySelector<HTMLInputElement>('input[aria-label="Started"]')!;
    const note = modal.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note"]')!;
    const save = modal.querySelector<HTMLButtonElement>('.library-finish-actions button')!;
    const status = modal.querySelector<HTMLElement>('.library-finish-error[role="status"]')!;
    const escape = () => modal.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    const fill = () => {input(page, '40'); input(started, start); input(note, rawNote);};
    const retained = () => {
        expect(modal.isConnected).toBe(true);
        expect(note.isConnected).toBe(true);
        expect([page.value, started.value, note.value]).toEqual(['40', start, rawNote]);
    };
    const failure = async (message: string) => {
        await vi.waitFor(() => {if (modal.isConnected) expect(status.textContent).toContain(message);});
        retained();
        expect(status.textContent).toContain(message);
        expect(recentChanges()).toEqual([]);
    };
    // A queued click may already be dispatched when the button becomes disabled.
    const queuedClick = () => save.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    return {modal, page, started, note, save, status, fill, escape, retained, failure, queuedClick};
}

function setup(before = original) {
    const h = createMockApp();
    for (const name of [root, other]) h.files.set(name, new TFolder(name));
    h.addFile(path, before);
    h.addFile(decoy, original);
    Object.assign(h.raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (name: string) => {
            const entry = h.files.get(name);
            return entry instanceof TFolder ? entry : null;
        },
        readBinary: async (target: TFile) => new TextEncoder().encode(await h.raw.vault.adapter.read(target.path)).buffer,
    });
    h.raw.metadataCache.getFileCache = target => ({frontmatter: splitMediaFrontmatter(h.texts.get(target.path)!).fm});
    const file = h.app.vault.getFileByPath(path)!;
    let selection: MediaFolderRevision = {selection: {version: 1, paths: {book: root}}, revision: 1};
    const choose = (book: string) => {selection = {selection: {version: 1, paths: {book}}, revision: selection.revision + 1};};
    const legacy = vi.fn<BookBridgeDeps['progressSheet']>((target, note, frontmatter) =>
        openBookProgressSheet(h.app, finishSheet, {}, target, {note, frontmatter}));
    let commit!: Confirm;
    const attempts = vi.fn<Confirm>(draft => commit(draft));
    const deps = {
        app: h.app, edits: new ProductionEdits(h.app), kindOf: () => 'book', typed: () => true,
        bookFolder: {readSelection: () => selection, alive: () => true},
        openLibrary: {details: vi.fn(), search: vi.fn(), document: vi.fn(), isbn: vi.fn()}, progressSheet: legacy, finishSheet: vi.fn(),
        confirmProgressSheet(target: TFile, frontmatter: Record<string, unknown>, confirm: Confirm) {
            commit = confirm;
            const options = {note: true, frontmatter, confirm: attempts};
            return openBookProgressSheet(h.app, finishSheet, {}, target, options);
        },
    };
    const actions = new BookProductionBridge(deps).actions({} as HeaderActions, file);
    const open = async (log = false) => {
        const result = Promise.resolve(log ? actions.log(file) : actions.noteControls(file, 'progress'))
            .then(receipt => ({receipt}), error => ({error}));
        await vi.waitFor(() => expect(document.querySelector('.library-finish-modal')).not.toBeNull());
        return {...controls(), result};
    };
    return {...h, open, choose, file, legacy, attempts, bytes: () => h.raw.vault.adapter.read(path)};
}

describe('Update progress preserves the editable draft through scoped publication', () => {
    it('cancels without writing, then saves once with an untouched Started value', async () => {
        const h = setup(), cancelled = await h.open();
        cancelled.fill();
        cancelled.escape();
        discardDraft();
        await expect(cancelled.result).resolves.toEqual({receipt: undefined});
        expect(h.writes).toEqual([]);
        expect(h.attempts).not.toHaveBeenCalled();
        const s = await h.open();
        input(s.page, '36');
        input(s.note, rawNote);
        s.save.click();
        await expect(s.result).resolves.toMatchObject({receipt: {undo: expect.any(Function)}});
        expect(h.writes.map(w => w.path)).toEqual([path]);
        const saved = await h.bytes();
        expect(saved).toContain('Date Started: 2026-09-01\r\n');
        expect(saved.split('| 2026-11-02 | 36 | My note &#124; café |')).toHaveLength(2);
        expect(recentChanges()).toHaveLength(1);
    });

    it.each(['throw', 'reject'])('shows the actual confirmation error on %s and accepts one corrected draft', async mode => {
        const h = setup(), refusal = new Error('The selected reading log needs review');
        const confirm = vi.fn<Confirm>().mockImplementationOnce(() => {
            if (mode === 'throw') throw refusal;
            return Promise.reject(refusal);
        }).mockResolvedValueOnce({});
        const options = {note: true, confirm};
        const result = openBookProgressSheet(h.app, finishSheet, {}, h.file, options);
        const s = controls();
        s.fill();
        s.save.click();
        await s.failure(refusal.message);
        expect(s.save.disabled).toBe(false);
        expect([s.page.readOnly, s.started.readOnly, s.note.readOnly]).toEqual([false, false, false]);
        input(s.started, '2026-11-03');
        expect(s.save.disabled).toBe(true);
        input(s.started, '');
        input(s.note, '  replacement text  ');
        s.save.click();
        const corrected = {page: 40, note: 'replacement text', started: ''};
        await expect(result).resolves.toEqual(corrected);
        expect(confirm.mock.calls).toEqual([[{page: 40, note: rawNote.trim(), started: start}], [corrected]]);
        expect(s.modal.isConnected).toBe(false);
    });

    it.each([
        ['settings round trip', 'folder settings changed'],
        ['replaced handle', 'moved or was replaced'],
        ['BOM removed', 'the Book changed'],
    ])('keeps the same draft and refuses the original target after %s', async (scenario, message) => {
        const h = setup(), s = await h.open(true);
        s.fill();
        if (scenario === 'settings round trip') {h.choose(other); h.choose(root);}
        if (scenario === 'replaced handle') h.addFile(path, original);
        if (scenario === 'BOM removed') h.texts.set(path, original.slice(1));
        const current = await h.bytes();
        s.save.click();
        await s.failure(message);
        expect(h.attempts).toHaveBeenCalledTimes(1);
        expect(h.legacy).not.toHaveBeenCalled();
        expect(s.note.readOnly).toBe(false);
        s.escape();
        discardDraft();
        await expect(s.result).resolves.toEqual({receipt: undefined});
        expect(h.writes).toEqual([]);
        expect(await h.bytes()).toBe(current);
        expect(h.texts.get(decoy)).toBe(original);
    });

    it('holds one pending save, refuses dismissal, retries a non-published offer and restores exact bytes after cold reopen', async () => {
        const h = setup(), s = await h.open();
        let release!: () => void;
        const pause = new Promise<void>(resolve => {release = resolve;});
        let offer = '';
        const process = vi.spyOn(h.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            offer = edit(await h.raw.vault.adapter.read(file.path));
            await pause;
            throw new Error('Disk refused the offered Book');
        });
        s.fill();
        s.save.click();
        try {
            await vi.waitFor(() => expect(offer).toContain('| 2026-11-02 | 40 | My note &#124; café |'));
            expect(s.save.disabled).toBe(true);
            expect([s.page.readOnly, s.started.readOnly, s.note.readOnly]).toEqual([true, true, true]);
            s.started.dispatchEvent(new Event('input', {bubbles: true}));
            expect(s.save.disabled).toBe(true);
            s.queuedClick();
            s.escape();
            s.retained();
            expect(h.attempts).toHaveBeenCalledTimes(1);
            expect(process).toHaveBeenCalledTimes(1);
            expect(h.writes).toEqual([]);
        } finally {release();}
        await s.failure('Disk refused the offered Book');
        expect(await h.bytes()).toBe(original);
        expect(s.save.disabled).toBe(false);
        expect(s.note.readOnly).toBe(false);
        input(s.note, '  After refusal | café  ');
        s.save.click();
        await expect(s.result).resolves.toMatchObject({receipt: {undo: expect.any(Function)}});
        expect(s.modal.isConnected).toBe(false);
        expect(h.legacy).not.toHaveBeenCalled();
        expect(h.attempts).toHaveBeenCalledTimes(2);
        expect(process).toHaveBeenCalledTimes(2);
        expect(h.writes.map(w => w.path)).toEqual([path]);
        expect(recentChanges()).toHaveLength(1);
        const saved = await h.bytes();
        expect(saved.startsWith('\uFEFF---\r\n')).toBe(true);
        expect(saved).toContain('custom: "kept" # exact\r\n');
        expect(saved).toContain('My own words.  \r\n');
        expect(saved).toContain('| 2026-09-01 | 20 | Existing |\r\n');
        expect(saved.split('| 2026-11-02 | 40 | After refusal &#124; café |\r\n')).toHaveLength(2);
        expect(saved).not.toContain('My note');
        expect(splitMediaFrontmatter(saved).fm).toMatchObject({'Current Page': 40, Progress: 40, 'Date Started': start});
        const cold = setup(saved), reopened = await cold.open();
        expect([reopened.page.value, reopened.started.value, reopened.note.value]).toEqual(['40', start, '']);
        reopened.escape();
        await expect(reopened.result).resolves.toEqual({receipt: undefined});
        expect(cold.writes).toEqual([]);
        expect(await cold.bytes()).toBe(saved);
        const undo = document.querySelector<HTMLButtonElement>('.library-toast-action')!;
        expect(undo.textContent).toBe('Undo');
        undo.click();
        await vi.waitFor(() => expect(recentChanges()).toHaveLength(0));
        expect(await h.bytes()).toBe(original);
        expect(h.writes.map(w => w.path)).toEqual([path, path]);
        expect(h.texts.get(decoy)).toBe(original);
    });

    it('allows correction after an acknowledged write fails verification and exact rollback succeeds', async () => {
        const h = setup(), s = await h.open();
        const publish = h.app.vault.process.bind(h.app.vault);
        vi.spyOn(h.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            const after = await publish(file, edit);
            vi.spyOn(h.app.vault, 'readBinary').mockRejectedValueOnce(new Error('Book readback interrupted'));
            return after;
        });
        s.fill();
        s.save.click();
        await s.failure('Book readback interrupted');
        expect(h.writes.map(w => w.path)).toEqual([path, path]);
        expect(h.writes[0].content).toContain('| 2026-11-02 | 40 | My note &#124; café |');
        expect(h.writes[1].content).toBe(original);
        expect(await h.bytes()).toBe(original);
        expect(s.note.readOnly).toBe(false);
        expect(s.save.disabled).toBe(false);
        s.escape();
        discardDraft();
        await expect(s.result).resolves.toEqual({receipt: undefined});
        expect(h.attempts).toHaveBeenCalledTimes(1);
    });

    it.each(['lost acknowledgement', 'newer bytes before verification'])('keeps the raw Note selectable and prohibits replay after %s', async mode => {
        const h = setup(), s = await h.open();
        const publish = h.app.vault.process.bind(h.app.vault);
        const lost = mode === 'lost acknowledgement';
        const process = vi.spyOn(h.app.vault, 'process').mockImplementationOnce(async (file, edit) => {
            const after = await publish(file, edit);
            if (lost) throw new Error('Publication response lost');
            h.texts.set(path, after + 'Independent edit.\r\n');
            return after;
        });
        s.fill();
        s.save.click();
        await s.failure(lost ? 'could not verify whether the Book was saved' : 'could not restore the acknowledged Book save');
        expect(s.status.textContent).toContain(path);
        const error = s.status.textContent;
        expect(s.note.disabled).toBe(false);
        expect(s.note.readOnly).toBe(true);
        expect(s.save.disabled).toBe(true);
        s.page.dispatchEvent(new Event('input', {bubbles: true}));
        s.started.dispatchEvent(new Event('input', {bubbles: true}));
        s.queuedClick();
        expect(s.status.textContent).toBe(error);
        expect(s.save.disabled).toBe(true);
        s.retained();
        s.escape();
        discardDraft();
        await expect(s.result).resolves.toEqual({receipt: undefined});
        expect(h.attempts).toHaveBeenCalledTimes(1);
        expect(process).toHaveBeenCalledTimes(1);
        expect(h.writes.map(w => w.path)).toEqual([path]);
        const published = h.writes[0].content!;
        expect(published).toContain('| 2026-11-02 | 40 | My note &#124; café |');
        expect(await h.bytes()).toBe(published + (lost ? '' : 'Independent edit.\r\n'));
        expect(h.texts.get(decoy)).toBe(original);
        expect(recentChanges()).toEqual([]);
        expect(document.querySelector('.library-toast-action')).toBeNull();
    });
});
