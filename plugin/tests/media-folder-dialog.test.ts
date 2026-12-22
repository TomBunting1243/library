import type {TAbstractFile, TFolder} from 'obsidian';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {mountMediaFolderDialog, type MediaFolderDialogOptions, type MediaFolderSaveResult} from '../src/media-folder-dialog';
import type {MediaFolderPreview, MediaFolderPreviewRow} from '../src/media-folder-preview';
import {createMockApp, installObsidianDom, TFile as MockFile, TFolder as MockFolder} from './obsidian-mock';

const saved = {version: 1, paths: {movie: 'Cinema/Films', tv: 'Missing/TV', book: 'Shelves/Books', game: 'Play/Games'}} as const;
let dispose: (() => void) | undefined;

beforeEach(() => {
    installObsidianDom();
    // The real modal and its focus containment are exercised in the rendered host.
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: {configurable: true, value(this: HTMLDialogElement) { this.open = true; }},
        close: {configurable: true, value(this: HTMLDialogElement) { this.open = false; }},
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {configurable: true, value: vi.fn()});
});
afterEach(() => {
    dispose?.();
    dispose = undefined;
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    document.body.replaceChildren();
});

function fixture(options: Partial<MediaFolderDialogOptions> = {}) {
    const root = new MockFolder('/') as unknown as TFolder;
    const entries = new Map<string, TAbstractFile>();
    const getFolderByPath = (path: string) => {
        const entry = entries.get(path);
        return entry instanceof MockFolder ? entry as unknown as TFolder : null;
    };
    const addFolder = (path: string) => {
        const slash = path.lastIndexOf('/');
        const parent = slash === -1 ? root : getFolderByPath(path.slice(0, slash));
        const folder = Object.assign(new MockFolder(path), {parent}) as unknown as TFolder;
        entries.set(path, folder);
        return folder;
    };
    for (const path of ['Cinema', 'Cinema/Films', 'Cinema/Films/Archive', 'Cinema/Café', 'Series', 'Series/テレビ', 'Shelves', 'Shelves/Books',
        'Play', 'Play/Games', 'Festival', 'Festival/Films', '.private', 'Vault settings']) addFolder(path);
    entries.set('Cinema/CATALOGUE.md', new MockFile('Cinema/CATALOGUE.md') as unknown as TAbstractFile);
    const vault = {
        configDir: 'Vault settings', getRoot: () => root, getFolderByPath,
        getAllLoadedFiles: () => Array.from(entries.values()),
        createFolder: vi.fn(async (path: string) => addFolder(path)),
    };
    const onSave = vi.fn<MediaFolderDialogOptions['onSave']>().mockResolvedValue({kind: 'saved'});
    const onClose = vi.fn();
    const readFolders = vi.fn(() => [...entries.values()].filter(entry => entry instanceof MockFolder) as unknown as TFolder[]);
    const entry = document.body.createEl('button', {text: 'Change folders'});
    const host = document.body.createDiv();
    const open = (selection: MediaFolderDialogOptions['saved'] = saved) => {
        entry.focus();
        dispose = mountMediaFolderDialog(host, {
            vault, saved: selection, requiredMedia: ['movie', 'tv', 'book', 'game'], readFolders, onSave, onClose, ...options,
        });
    };
    return {entries, vault, onSave, onClose, readFolders, addFolder, entry, open};
}

const query = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const control = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find(el =>
    el.textContent === label || el.getAttribute('aria-label') === label)!;
const click = (label: string) => control(label).click();
const key = (target: EventTarget, value: string) => target.dispatchEvent(new KeyboardEvent('keydown', {key: value, bubbles: true, cancelable: true}));
const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input', {bubbles: true}));
};
const search = () => query<HTMLInputElement>('[role="combobox"]');
const folderName = () => query<HTMLInputElement>('.setup-create input');
const parentField = () => query<HTMLSelectElement>('.setup-create select');
const optionNames = () => [...document.querySelectorAll('[role="option"]')].map(el => el.textContent);
const afterPickerRead = () => vi.waitFor(() => expect(search()?.disabled).toBe(false));
const submit = () => query<HTMLFormElement>('.setup-create').requestSubmit(control('Create folder'));

async function openCreate() {
    click('Reconnect TV folder');
    await afterPickerRead();
    click('Create custom folder…');
}

const selected = {version: 1, paths: {...saved.paths, tv: 'Series/テレビ'}};
const none = {kind: 'ready', count: 0, episodes: 0, pending: 0, skipped: 0,
    reasons: {season: 0, unrecognized: 0}, samples: []} as const;
const report = (changes: Partial<MediaFolderPreview> = {}): MediaFolderPreview =>
    ({movie: none, tv: none, book: none, game: none, ...changes});
const example = (title: string): MediaFolderPreviewRow => ({...none, count: 1,
    samples: [{title, path: 'Cinema/Films/Example.md'}]});
const previewOf = (name: string) => control('Clear folder choice for ' + name).closest('.setup-item')!.querySelector<HTMLElement>('.setup-preview');

describe('collection preview in the folder review', () => {
    it('warns when replacing an active legacy default but stays quiet for a first assignment', async () => {
        const {addFolder, open} = fixture({saved: undefined, requiredMedia: []});
        addFolder('Library');
        addFolder('Library/Movies');
        open();
        const footer = () => query('.setup-foot').textContent;
        const hint = 'Existing playlists stay linked';
        expect(footer()).not.toContain(hint);
        click('Choose TV folder');
        await afterPickerRead();
        type(search(), 'Series/テレビ');
        key(search(), 'Enter');
        expect(control('Clear folder choice for TV')).toBeDefined();
        expect(footer()).not.toContain(hint);
        click('Change Movies folder');
        await afterPickerRead();
        type(search(), 'Festival/Films');
        key(search(), 'Enter');
        expect(footer()).toContain(hint);
        click('Change Movies folder');
        await afterPickerRead();
        type(search(), 'Library/Movies');
        key(search(), 'Enter');
        expect(footer()).not.toContain(hint);
    });

    it('explains playlist links only while a saved assignment differs, including after preview', async () => {
        const hint = 'Existing playlists stay linked to their original folders. To edit a playlist, choose its original folder again.';
        const footer = () => query('.setup-foot').textContent;
        fixture({preview: () => report(), requiredMedia: []}).open({version: 1, paths: {movie: 'Cinema/Films'}});
        expect(footer()).not.toContain(hint);
        async function choose(label: string, path: string) {
            click(label);
            await afterPickerRead();
            const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
            options.find(option => option.textContent === path)!.click();
        }
        await choose('Choose TV folder', 'Series');
        expect(control('Clear folder choice for TV')).toBeDefined();
        expect(footer()).not.toContain(hint);
        await choose('Change Movies folder', 'Festival/Films');
        expect(footer()).toContain(hint);
        click('Preview collection');
        expect(footer()).toContain(hint);
        click('Clear folder choice for Movies');
        expect(footer()).toContain(hint);
        await choose('Choose Movies folder', 'Cinema/Films');
        expect(footer()).not.toContain(hint);
    });

    it('inspects only on request, keeps the existing actions and renders samples as text', () => {
        const preview = vi.fn(() => report({
            movie: example('<img src=x> [[Film]]'),
            tv: {...none, count: 1, episodes: 2, skipped: 3, reasons: {season: 1, unrecognized: 2}},
            book: {...none, count: 1284, skipped: 1, reasons: {season: 0, unrecognized: 1}},
        }));
        const h = fixture({preview});
        h.open(selected);
        expect(preview).not.toHaveBeenCalled();
        expect(control('Save folders').disabled).toBe(true);
        click('Preview collection');
        expect(preview).toHaveBeenCalledExactlyOnceWith(selected);
        expect(document.activeElement).toBe(control('Refresh preview'));
        expect(query('.setup-intro').textContent).toBe('This preview leaves your notes unchanged.');
        expect(previewOf('Movies')!.textContent).toContain('1 movie');
        expect(previewOf('Movies')!.textContent).toContain('<img src=x> [[Film]]');
        expect(previewOf('Movies')!.textContent).toContain('Cinema/Films/Example.md');
        expect(query('dialog').querySelector('.setup-preview :is(img, a, button, [role=button])')).toBeNull();
        expect(previewOf('TV')!.textContent).toContain('1 show');
        expect(previewOf('TV')!.textContent).toContain('2 episode notes');
        expect(previewOf('TV')!.textContent).toMatch(/3 notes skipped.*2 unrecognized.*1 season/u);
        expect(previewOf('Books')!.textContent).toContain('1,284 books');
        expect(previewOf('Books')!.textContent).toContain('1 unrecognized note skipped');
        expect(previewOf('Games')!.textContent).toContain('0 games');
        const status = query('[role="status"]').textContent;
        expect(status).toMatch(/1 movie.*1 show.*2 episode notes.*1,284 books/u);
        expect(status).not.toMatch(/Cinema|Example\.md|<img/u);
        expect(control('Save folders').disabled).toBe(true);
        expect(h.readFolders).not.toHaveBeenCalled();
        expect(h.vault.createFolder).not.toHaveBeenCalled();
        click('Cancel');
        expect(h.onClose).toHaveBeenCalledExactlyOnceWith({kind: 'cancelled'});
        expect(h.onSave).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(h.entry);
    });

    it('refreshes partial counts in place without inventing a zero, replacing focus or losing the draft', async () => {
        const preview = vi.fn<NonNullable<MediaFolderDialogOptions['preview']>>()
            .mockReturnValueOnce(report({
                movie: {...none, kind: 'partial', pending: 2},
                tv: {...none, kind: 'partial', count: 2, episodes: 1, pending: 1},
                book: {...none, count: 1}, game: {...none, count: 1},
            }))
            .mockReturnValue(report({movie: example('New arrival'), tv: {...none, count: 2, episodes: 3}}));
        const h = fixture({preview});
        h.open();
        click('Reconnect TV folder');
        await afterPickerRead();
        type(search(), 'series');
        type(search(), 'テレビ');
        click('Series/テレビ');
        expect(preview).not.toHaveBeenCalled();
        click('Preview collection');
        expect(query('.setup-intro').textContent).toBe('This preview leaves your notes unchanged. Refresh the preview to check again.');
        expect(previewOf('Movies')!.textContent).toContain('No movies confirmed yet');
        expect(previewOf('Movies')!.textContent).toContain('2 notes couldn’t be checked');
        expect(previewOf('Movies')!.textContent).not.toContain('0 movies');
        expect(previewOf('TV')!.textContent).toMatch(/At least 2 shows.*[Aa]t least 1 episode note/u);
        expect(previewOf('TV')!.textContent).toContain('1 note couldn’t be checked');
        expect(previewOf('Books')!.textContent).toContain('1 book');
        expect(previewOf('Games')!.textContent).toContain('1 game');
        const refresh = control('Refresh preview');
        const group = query('.setup-group');
        refresh.click();
        expect(document.activeElement).toBe(refresh);
        expect(query('.setup-group')).toBe(group);
        expect(query('.setup-group').textContent).not.toMatch(/metadata|couldn’t be checked|at least/iu);
        expect(previewOf('TV')!.textContent).toContain('3 episode notes');
        expect(previewOf('Movies')!.textContent).toContain('New arrival');
        expect(preview.mock.calls).toEqual([[selected], [selected]]);
        expect(h.onSave).not.toHaveBeenCalled();
        click('Save folders');
        await vi.waitFor(() => expect(h.onSave).toHaveBeenCalledExactlyOnceWith(saved, selected));
    });

    it('removes prior results on failed refresh and hides protected, missing and unavailable paths', () => {
        const preview = vi.fn<NonNullable<MediaFolderDialogOptions['preview']>>()
            .mockReturnValueOnce(report({movie: example('First'), game: {kind: 'unavailable', problem: 'unavailable'}}))
            .mockImplementationOnce(() => { throw new Error('Vault settings/hidden detail'); })
            .mockReturnValue(report({movie: example('Recovered')}));
        const h = fixture({preview});
        h.open({version: 1, paths: {...saved.paths, book: 'Vault settings'}});
        click('Preview collection');
        expect(query('dialog').textContent).not.toMatch(/Vault settings|Missing\/TV|Play\/Games/u);
        expect(query('dialog').textContent).toContain('First');
        expect(query('dialog').textContent).toContain('Preview unavailable');
        expect(query('dialog').textContent).not.toMatch(/0 games|0 books|0 shows/u);
        click('Refresh preview');
        expect(query('dialog').textContent).not.toMatch(/First|hidden detail/u);
        expect(document.activeElement).toBe(control('Refresh preview'));
        click('Refresh preview');
        expect(query('dialog').textContent).toContain('Recovered');
        expect(h.onSave).not.toHaveBeenCalled();
        expect(h.vault.createFolder).not.toHaveBeenCalled();
    });

    it('invalidates on picker entry, back, assigning, clearing, conflict and accepting a new snapshot', async () => {
        const preview = vi.fn(() => report({movie: example('Old title')}));
        const h = fixture({preview, requiredMedia: []});
        const current = {version: 1, paths: {game: 'Play/Games'}};
        h.onSave.mockResolvedValueOnce({kind: 'conflict', current});
        h.open(selected);
        click('Preview collection');
        const stale = control('Refresh preview');
        click('Change Movies folder');
        await afterPickerRead();
        expect(query('dialog').textContent).not.toContain('Old title');
        stale.click();
        key(search(), 'Escape');
        expect(document.activeElement).toBe(control('Change Movies folder'));
        expect(query('dialog').textContent).not.toContain('Old title');
        expect(preview).toHaveBeenCalledTimes(1);
        click('Preview collection');
        click('Change TV folder');
        await afterPickerRead();
        click('Series');
        expect(query('dialog').textContent).not.toContain('Old title');
        click('Preview collection');
        click('Clear folder choice for Books');
        expect(query('dialog').textContent).not.toContain('Old title');
        click('Preview collection');
        click('Save folders');
        expect(query('dialog').textContent).not.toContain('Old title');
        await vi.waitFor(() => expect(control('Review current folders')).toBeDefined());
        expect(control('Preview collection')).toBeUndefined();
        click('Review current folders');
        expect(query('dialog').textContent).not.toContain('Old title');
        click('Preview collection');
        expect(preview).toHaveBeenLastCalledWith(current);
        expect(query('dialog').textContent).not.toContain('Old title');
        click('Cancel');
        expect(h.onSave).toHaveBeenCalledExactlyOnceWith(selected,
            {version: 1, paths: {movie: 'Cinema/Films', tv: 'Series', game: 'Play/Games'}});
    });

    it('stops previewing a replaced choice and still checks the live handle again on Save', async () => {
        const preview = vi.fn(() => report({tv: {...none, count: 7}}));
        const h = fixture({preview});
        h.open();
        click('Reconnect TV folder');
        await afterPickerRead();
        click('Series/テレビ');
        click('Preview collection');
        expect(query('dialog').textContent).toContain('7 shows');
        h.addFolder('Series/テレビ');
        click('Refresh preview');
        expect(query('dialog').textContent).not.toMatch(/7 shows|Series\/テレビ/u);
        click('Save folders');
        expect(h.onSave).not.toHaveBeenCalled();
        expect(query('[role="status"]').textContent).toBe('This folder is unavailable. Choose it again.');
        expect(query('dialog').textContent).not.toContain('7 shows');
    });

    it('refreshes a previously unavailable selection and its footer without changing the saved snapshot', () => {
        const preview = vi.fn(() => report({tv: {...none, count: 1}}));
        const h = fixture({preview});
        h.open();
        click('Preview collection');
        expect(query('.setup-feedback').textContent).toBe('Choose a folder for TV.');
        expect(query('dialog').textContent).not.toContain('Missing/TV');
        h.addFolder('Missing/TV');
        click('Refresh preview');
        expect(previewOf('TV')!.textContent).toContain('1 show');
        expect(query('.setup-feedback').textContent).toBe('');
        expect(control('Change TV folder')).toBeDefined();
        expect(h.onSave).not.toHaveBeenCalled();
        click('Cancel');
        expect(h.onClose).toHaveBeenCalledExactlyOnceWith({kind: 'cancelled'});
    });

    it('invalidates affected vault changes without rescanning, while ignoring siblings and removing observers on exit', () => {
        const preview = vi.fn(() => report({movie: example('Original')}));
        const h = fixture({preview}), {raw, emit, listeners} = createMockApp();
        Object.assign(h.vault, {on: raw.vault.on, offref: raw.vault.offref});
        h.open(selected);
        expect(listeners.size).toBe(0);
        click('Preview collection');
        click('Refresh preview');
        emit('modify', new MockFile('Cinema/Films Archive/Other.md'));
        expect(query('dialog').textContent).toContain('Original');
        emit('rename', new MockFile('Elsewhere/Moved.md'), 'Cinema/Films/Example.md');
        expect(query('dialog').textContent).not.toContain('Original');
        expect(document.activeElement).toBe(control('Preview collection'));
        expect(preview).toHaveBeenCalledTimes(2);
        expect([...listeners.values()].every(set => !set.size)).toBe(true);
        for (const [event, file] of [['create', new MockFile('Series/テレビ/New.md')],
            ['modify', new MockFile('Shelves/Books/Archive/Book.md')], ['delete', new MockFolder('Play')]] as const) {
            click('Preview collection');
            expect(query('dialog').textContent).toContain('Original');
            emit(event, file);
            expect(query('dialog').textContent).not.toContain('Original');
        }
        expect(preview).toHaveBeenCalledTimes(5);
        click('Cancel');
        expect([...listeners.values()].every(set => !set.size)).toBe(true);
        expect(h.onSave).not.toHaveBeenCalled();
    });

    it('uses the normal touch activation once and ignores a departed owner', () => {
        let active = true;
        const preview = vi.fn(() => report({movie: example('Original')}));
        const h = fixture({preview, ownerActive: () => active});
        h.open(selected);
        const inspect = control('Preview collection');
        for (const type of ['pointerdown', 'pointerup']) inspect.dispatchEvent(new PointerEvent(type, {bubbles: true, pointerType: 'touch'}));
        expect(preview).not.toHaveBeenCalled();
        inspect.dispatchEvent(new PointerEvent('click', {bubbles: true, pointerType: 'touch'}));
        expect(preview).toHaveBeenCalledOnce();
        active = false;
        click('Refresh preview');
        expect(preview).toHaveBeenCalledOnce();
        expect(h.onSave).not.toHaveBeenCalled();
    });

    it('offers no scan without a capability, a selected folder, or a supported version', () => {
        const preview = vi.fn(() => report());
        for (const options of [{}, {preview, saved: {version: 1, paths: {}}}, {preview, saved: {version: 2, paths: selected.paths}}]) {
            const h = fixture(options);
            h.open();
            expect(control('Preview collection')).toBeUndefined();
            click('Cancel');
            expect(h.onSave).not.toHaveBeenCalled();
        }
        expect(preview).not.toHaveBeenCalled();
    });
});

describe('media folder dialog', () => {
    it('opens a fresh vault with unassigned media and can cancel the untouched draft', () => {
        const {entries, open, onSave, onClose} = fixture({saved: undefined});
        entries.clear();
        open();
        expect(control('Choose Movies folder')).toBeDefined();
        expect(control('Choose TV folder')).toBeDefined();
        expect(control('Choose Books folder')).toBeDefined();
        expect(control('Choose Games folder')).toBeDefined();
        click('Cancel');
        expect(onClose).toHaveBeenCalledExactlyOnceWith({kind: 'cancelled'});
        expect(onSave).not.toHaveBeenCalled();
    });

    it('refuses a same-path replacement between choosing a folder and saving the draft', async () => {
        const {addFolder, open, onSave} = fixture();
        open();
        click('Reconnect TV folder');
        await afterPickerRead();
        click('Series/テレビ');
        addFolder('Series/テレビ');
        click('Save folders');
        expect(onSave).not.toHaveBeenCalled();
        expect(query('[role="status"]').textContent).toBe('This folder is unavailable. Choose it again.');
    });

    it('searches and picks with the keyboard, then confirms a dirty close and restores entry focus', async () => {
        const {entry, onClose, onSave, open, vault} = fixture();
        open();
        click('Save folders');
        expect(document.activeElement).toBe(control('Reconnect TV folder'));
        click('Reconnect TV folder');
        await afterPickerRead();
        expect(document.activeElement).toBe(search());
        type(search(), 'films');
        const overlap = 'Movies and TV need separate folders.';
        expect(optionNames()).toEqual(['Cinema/Films' + overlap, 'Cinema/Films/Archive' + overlap, 'Festival/Films']);
        expect(document.getElementById(search().getAttribute('aria-activedescendant')!)?.textContent).toBe('Festival/Films');
        key(search(), 'ArrowUp');
        expect(document.getElementById(search().getAttribute('aria-activedescendant')!)?.textContent).toBe('Cinema/Films/Archive' + overlap);
        key(search(), 'Enter');
        expect(document.querySelectorAll('.setup-warning')).toHaveLength(2);
        expect(control('Change TV folder')).toBe(document.activeElement);
        key(document.activeElement!, 'Escape');
        expect(document.activeElement).toBe(control('Keep editing'));
        click('Keep editing');
        expect(document.querySelectorAll('.setup-warning')).toHaveLength(2);
        click('Close');
        click('Discard choices');
        expect(document.activeElement).toBe(entry);
        expect(onClose).toHaveBeenCalledExactlyOnceWith({kind: 'cancelled'});
        expect(onSave).not.toHaveBeenCalled();
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('creates only on submit and keeps the folder after discarding the settings draft', async () => {
        const {entries, onSave, open, vault} = fixture();
        open();
        await openCreate();
        expect(parentField().value).toBe('');
        expect([...parentField().options].map(option => option.value)).not.toContain('Vault settings');
        expect([...parentField().options].map(option => option.value)).not.toContain('.private');
        expect(document.activeElement).toBe(folderName());
        type(folderName(), 'Abandoned');
        key(folderName(), 'Escape');
        await afterPickerRead();
        expect(document.activeElement).toBe(control('Create custom folder…'));
        expect(vault.createFolder).not.toHaveBeenCalled();
        click('Create custom folder…');
        parentField().value = 'Cinema';
        type(folderName(), 'Television 📺');
        expect(query('output').textContent).toBe('Cinema/Television 📺');
        submit();
        await vi.waitFor(() => expect(document.activeElement).toBe(control('Change TV folder')));
        expect(query('[role="status"]').textContent).toBe('Folder created. It will stay in your vault even if you cancel.');
        expect(vault.createFolder).toHaveBeenCalledExactlyOnceWith('Cinema/Television 📺');
        expect(onSave).not.toHaveBeenCalled();
        click('Cancel');
        click('Discard choices');
        expect(entries.has('Cinema/Television 📺')).toBe(true);
        open();
        click('Reconnect TV folder');
        await afterPickerRead();
        expect(optionNames()).toContain('Cinema/Television 📺');
    });

    it.each([
        ['', 'a/b', 'Try a short folder name without slashes, periods or special characters.', 'input'],
        ['', 'Vault settings', 'Choose a location outside the vault’s configuration folder.', 'input'],
        ['', '.obsidian', 'Try a short folder name without slashes, periods or special characters.', 'input'],
        ['', 'Library', 'Choose a folder inside Library, such as Library/TV.', 'input'],
        ['', 'resume_session.md', 'This location is reserved. Choose another folder.', 'input'],
        ['Cinema', 'films', 'This folder already exists. Select it from the folder list or use another name.', 'input'],
        ['Cinema', 'Cafe\u0301', 'This folder already exists. Select it from the folder list or use another name.', 'input'],
        ['Cinema', 'catalogue.md', 'A file already uses this name. Choose another name.', 'input'],
        ['Cinema/Films', 'Deep archive', 'Movies and TV need separate folders.', 'select'],
    ])('keeps the form after refusing %s → %s', async (parent, name, message, field) => {
        const {open, vault} = fixture();
        open();
        await openCreate();
        parentField().value = parent;
        type(folderName(), name);
        submit();
        await vi.waitFor(() => expect(query('[role="alert"]').textContent).toBe(message));
        expect(document.activeElement).toBe(query('.setup-create ' + field));
        expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true');
        expect(parentField().value).toBe(parent);
        expect(folderName().value).toBe(name);
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('rechecks parent identity on submission, even for a replacement with the same path', async () => {
        const {addFolder, open, vault} = fixture();
        open();
        await openCreate();
        parentField().value = 'Cinema';
        addFolder('Cinema');
        type(folderName(), 'New series');
        submit();
        await vi.waitFor(() => expect(query('[role="alert"]').textContent).toBe('The parent folder is unavailable. Choose another one.'));
        expect(document.activeElement).toBe(parentField());
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('preserves the draft through a save conflict, refreshes from the caller, and saves against the refreshed snapshot', async () => {
        const current = {version: 1, paths: {...saved.paths, movie: 'Festival/Films', tv: 'Series/テレビ'}};
        const {open, onSave, onClose, vault} = fixture();
        onSave.mockResolvedValueOnce({kind: 'conflict', current});
        open();
        await openCreate();
        type(folderName(), 'New TV');
        submit();
        await vi.waitFor(() => expect(control('Change TV folder')).toBeDefined());
        click('Save folders');
        await vi.waitFor(() => expect(document.activeElement).toBe(control('Review current folders')));
        expect(onSave).toHaveBeenCalledExactlyOnceWith(saved, {version: 1, paths: {...saved.paths, tv: 'New TV'}});
        expect(control('Save folders').disabled).toBe(true);
        expect(query('dialog').textContent).toContain('Your folder choices changed. Review them before saving.');
        expect(query('.setup-group').textContent).toContain('New TV');
        click('Review current folders');
        expect(query('.setup-group').textContent).toContain('Festival/Films');
        expect(document.activeElement).toBe(control('Change Movies folder'));
        click('Change TV folder');
        await afterPickerRead();
        expect(optionNames()).toContain('New TV');
        click('New TV');
        click('Save folders');
        await vi.waitFor(() => expect(onClose).toHaveBeenCalledExactlyOnceWith({kind: 'saved', message: 'Media folders saved.'}));
        expect(onSave).toHaveBeenLastCalledWith(current, {version: 1, paths: {...current.paths, tv: 'New TV'}});
        expect(vault.createFolder).toHaveBeenCalledTimes(1);
    });

    it('shows a retry after vault discovery fails and ignores a result from a departed picker', async () => {
        let resolveRead!: (folders: readonly TFolder[]) => void;
        const readFolders = vi.fn<MediaFolderDialogOptions['readFolders']>()
            .mockRejectedValueOnce(new Error('Unavailable'))
            .mockImplementationOnce(() => new Promise(resolve => { resolveRead = resolve; }));
        const {open} = fixture({readFolders});
        open();
        click('Reconnect TV folder');
        await vi.waitFor(() => expect(control('Reload folders')).toBeDefined());
        expect(control('Create custom folder…').disabled).toBe(true);
        click('Reload folders');
        expect(query('[role="listbox"]').getAttribute('aria-busy')).toBe('true');
        click('Cancel');
        resolveRead([]);
        await Promise.resolve();
        expect(document.activeElement).toBe(control('Reconnect TV folder'));
    });

    it('can keep only Books from the available legacy folders without moving anything', async () => {
        const {entries, addFolder, open, onSave, vault} = fixture({requiredMedia: [], saved: undefined});
        for (const path of ['Library/Movies', 'Library/TV', 'Library/Books', 'Library/Video Games']) addFolder(path);
        const before = [...entries];
        open();
        click('Clear folder choice for Movies');
        click('Clear folder choice for TV');
        click('Clear folder choice for Games');
        expect(control('Choose Games folder')).toBeDefined();
        click('Save folders');
        await vi.waitFor(() => expect(onSave).toHaveBeenCalledExactlyOnceWith(undefined, {version: 1, paths: {book: 'Library/Books'}}));
        expect([...entries]).toEqual(before);
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('blocks changing or creating folders for an unsupported settings format', () => {
        const {open, onSave, vault} = fixture({saved: {version: 5, paths: {movie: 'Cinema'}}});
        open();
        expect(control('Change Movies folder').disabled).toBe(true);
        expect(control('Choose Books folder').disabled).toBe(true);
        expect(control('Save folders').disabled).toBe(true);
        expect(onSave).not.toHaveBeenCalled();
        expect(vault.createFolder).not.toHaveBeenCalled();
    });

    it('lets the caller permit unassigned media and suppresses duplicate saves while pending', async () => {
        let finish!: (result: MediaFolderSaveResult) => void;
        const {onSave, onClose, open} = fixture({requiredMedia: []});
        onSave.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        open({version: 1, paths: {}});
        click('Choose Movies folder');
        await afterPickerRead();
        click('Cinema/Films');
        click('Save folders');
        click('Save folders');
        expect(onSave).toHaveBeenCalledExactlyOnceWith({version: 1, paths: {}}, {version: 1, paths: {movie: 'Cinema/Films'}});
        finish({kind: 'failed'});
        await vi.waitFor(() => expect(query('[role="status"]').textContent).toBe('Couldn’t confirm the save. Reopen Media folders to check your choices.'));
        expect(onClose).not.toHaveBeenCalled();
        expect(control('Save folders').disabled).toBe(false);
    });
});
