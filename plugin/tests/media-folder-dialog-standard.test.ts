import type {TFolder} from 'obsidian';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {mountMediaFolderDialog, type MediaFolderDialogOptions} from '../src/media-folder-dialog';
import {installObsidianDom, TFolder as MockFolder} from './obsidian-mock';

let dispose: (() => void) | undefined;
beforeEach(() => {
    installObsidianDom();
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: {configurable: true, value(this: HTMLDialogElement) { this.open = true; }},
        close: {configurable: true, value(this: HTMLDialogElement) { this.open = false; }},
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {configurable: true, value: vi.fn()});
});
afterEach(() => {
    dispose?.();
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    document.body.replaceChildren();
});

const control = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(el =>
    el.textContent === name || el.getAttribute('aria-label') === name)!;
const click = (name: string) => control(name).click();
const search = () => document.querySelector<HTMLInputElement>('[role=combobox]')!;
const key = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
const ready = () => vi.waitFor(() => expect(search()?.disabled).toBe(false));
const standard = 'Create standard folder…';
const path = 'Library/Movies';

function fixture(initial: string[] = []) {
    const root = new MockFolder('/') as unknown as TFolder;
    const folders = new Map<string, TFolder>();
    const add = (path: string) => {
        const parent = path.includes('/') ? folders.get(path.slice(0, path.lastIndexOf('/'))) : root;
        const folder = Object.assign(new MockFolder(path), {parent}) as unknown as TFolder;
        folders.set(path, folder);
        return folder;
    };
    initial.forEach(add);
    const createFolder = vi.fn(async (path: string) => add(path));
    const readFolders = vi.fn(() => [...folders.values()]);
    let saved: MediaFolderDialogOptions['saved'] = {version: 1, paths: {}};
    const onSave = vi.fn<MediaFolderDialogOptions['onSave']>(async (_, next) => {
        saved = next;
        return {kind: 'saved'} as const;
    });
    const open = () => {
        dispose = mountMediaFolderDialog(document.body, {
            vault: {configDir: '.obsidian', getRoot: () => root, getFolderByPath: path => folders.get(path) ?? null,
                getAllLoadedFiles: readFolders, createFolder},
            intent: 'start', saved, requiredMedia: [], readFolders, onSave, onClose: vi.fn(),
        });
    };
    open();
    const confirm = async () => {
        click('Choose Movies folder');
        await ready();
        click(standard);
    };
    return {folders, add, createFolder, open, onSave, confirm};
}

describe('standard media folder choices', () => {
    it('keeps creation outside the listbox and returns focus on Escape, Close and Back', async () => {
        const {createFolder} = fixture();
        expect(document.querySelector('.setup-intro')?.textContent).toBe('Choose or create a folder for each collection you want to use.');
        click('Choose Movies folder');
        await ready();
        expect(document.querySelector('[role=listbox]')!.children).toHaveLength(0);
        expect(control(standard).closest('[role=listbox]')).toBeNull();
        expect(document.getElementById(control(standard).getAttribute('aria-describedby')!)?.textContent).toBe(path);
        key('Enter');
        for (const exit of ['Escape', 'Close', 'Back']) {
            click(standard);
            expect(document.activeElement).toBe(control('Back'));
            expect(document.querySelector('h2')?.textContent).toBe('Create standard folder?');
            expect(document.body.textContent).toContain('Create Library and Library/Movies now?');
            expect(document.body.textContent).toContain('Library creates the folder immediately. It stays in your vault if you cancel. Save folders links it to this collection.');
            if (exit === 'Escape') key(exit);
            else click(exit);
            await ready();
            expect(document.activeElement).toBe(control(standard));
        }
        expect(createFolder).not.toHaveBeenCalled();
    });

    it('creates only the requested path once and retains it after discarding the draft', async () => {
        const {createFolder, confirm, onSave, folders} = fixture();
        await confirm();
        click('Create folder');
        expect(control('Create folder').disabled).toBe(true);
        expect(document.querySelector('[role=status]')?.textContent).toContain('Creating');
        click('Create folder');
        key('Escape');
        await vi.waitFor(() => expect(document.activeElement).toBe(control('Change Movies folder')));
        expect(createFolder.mock.calls).toEqual([['Library'], [path]]);
        click('Cancel');
        click('Discard choices');
        expect([...folders.keys()]).toEqual(['Library', path]);
        expect(onSave).not.toHaveBeenCalled();
    });

    it('confirms just the missing child and restores a saved choice on reopening', async () => {
        const {createFolder, confirm, onSave, open} = fixture(['Library']);
        await confirm();
        expect(document.body.textContent).toContain('Create Library/Movies now?');
        click('Create folder');
        await vi.waitFor(() => expect(control('Change Movies folder')).toBeDefined());
        expect(createFolder).toHaveBeenCalledExactlyOnceWith(path);
        expect(onSave).not.toHaveBeenCalled();
        click('Save folders');
        await vi.waitFor(() => expect(document.querySelector('dialog')).toBeNull());
        expect(onSave).toHaveBeenCalledExactlyOnceWith({version: 1, paths: {}}, {version: 1, paths: {movie: path}});
        open();
        expect(control('Change Movies folder').closest('.setup-item')?.textContent).toContain(path);
    });

    it('pins the existing option once and preserves keyboard selection and normal search order', async () => {
        const {createFolder} = fixture(['Old Movies', 'Library', path]);
        click('Choose Movies folder');
        await ready();
        expect(control(standard)).toBeUndefined();
        const options = () => [...document.querySelectorAll('[role=option]')].map(el => el.textContent);
        expect(options()).toEqual([path + 'Standard folder', 'Old Movies']);
        search().value = 'movies';
        search().dispatchEvent(new Event('input'));
        expect(options()).toEqual(['Old Movies', path]);
        key('ArrowDown');
        key('Enter');
        expect(control('Change Movies folder').closest('.setup-item')?.textContent).toContain(path);
        expect(createFolder).not.toHaveBeenCalled();
    });

    it.each(['Movies', 'Games', 'TV', 'Books'])('describes custom %s choices without suggesting another folder', async label => {
        fixture(['Custom']);
        click('Choose ' + label + ' folder');
        await ready();
        search().value = 'custom';
        search().dispatchEvent(new Event('input'));
        expect(control(standard)).toBeUndefined();
        key('Enter');
        const description = document.getElementById(control('Change ' + label + ' folder').getAttribute('aria-describedby')!)!;
        expect(description.textContent).toBe('Custom');
    });

    it('does not default Enter to Movies when choosing TV even for a matching search', async () => {
        fixture(['Library', path]);
        click('Choose Movies folder');
        await ready();
        key('Enter');
        click('Choose TV folder');
        await ready();
        for (const value of ['', 'movies']) {
            search().value = value;
            search().dispatchEvent(new Event('input'));
            expect(search().hasAttribute('aria-activedescendant')).toBe(false);
            expect(document.querySelector('.is-active')).toBeNull();
            expect(document.querySelector('[role=option] .fd-row__meta')?.textContent).toBe('Movies and TV need separate folders.');
            key('Enter');
            expect(document.activeElement).toBe(search());
        }
    });

    it('allows Library as a creation parent only and assigns its verified custom child', async () => {
        const {createFolder, onSave} = fixture(['Library']);
        click('Choose Movies folder');
        await ready();
        expect(document.querySelector('[role=listbox]')!.children).toHaveLength(0);
        click('Create custom folder…');
        const parent = document.querySelector<HTMLSelectElement>('.setup-create select')!;
        parent.value = 'Library';
        expect(parent.value).toBe('Library');
        const name = document.querySelector<HTMLInputElement>('.setup-create input')!;
        name.value = 'Films';
        name.dispatchEvent(new Event('input', {bubbles: true}));
        expect(document.querySelector('output')?.textContent).toBe('Library/Films');
        click('Create folder');
        await vi.waitFor(() => expect(control('Change Movies folder')).toBeDefined());
        expect(createFolder).toHaveBeenCalledExactlyOnceWith('Library/Films');
        expect(control('Change Movies folder').closest('.setup-item')?.textContent).toContain('Library/Films');
        expect(onSave).not.toHaveBeenCalled();
        click('Change Movies folder');
        await ready();
        expect([...document.querySelectorAll('[role=option] .fd-row__title')].map(el => el.textContent)).toEqual(['Library/Films']);
    });

    it.each(['replace', 'case collision', 'protected child'])('refuses an unsafe custom child under Library after %s', async reason => {
        const {createFolder, add} = fixture(['Library']);
        click('Choose Movies folder');
        await ready();
        click('Create custom folder…');
        const parent = document.querySelector<HTMLSelectElement>('.setup-create select')!;
        parent.value = 'Library';
        expect(parent.value).toBe('Library');
        if (reason === 'replace') add('Library');
        if (reason === 'case collision') add('library');
        document.querySelector<HTMLInputElement>('.setup-create input')!.value = reason === 'protected child' ? 'Podcast' : 'Films';
        click('Create folder');
        await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toBe(reason === 'protected child'
            ? 'This location is reserved. Choose another folder.' : 'The parent folder is unavailable. Choose another one.'));
        expect(createFolder).not.toHaveBeenCalled();
    });

    it('withholds an existing standard folder when its parent has been replaced', async () => {
        const {add, createFolder} = fixture(['Library', path, 'Custom']);
        add('Library');
        click('Choose Movies folder');
        await ready();
        expect(document.querySelector('[role=listbox]')?.textContent).toBe('Custom');
        expect(document.querySelector('.setup-warning')?.textContent).toContain('Standard folder unavailable');
        expect(control(standard)).toBeUndefined();
        expect(createFolder).not.toHaveBeenCalled();
    });

    it('refreshes a changed plan and waits for explicit reselection', async () => {
        const {confirm, add, createFolder} = fixture(['Library']);
        await confirm();
        add(path);
        click('Create folder');
        await ready();
        expect(document.querySelector('[role=alert]')?.textContent).toContain('Folders changed');
        expect(control(standard)).toBeUndefined();
        expect(createFolder).not.toHaveBeenCalled();
        key('Enter');
        expect(document.activeElement).toBe(control('Change Movies folder'));
    });

    it('reports a partial failure and rechecks the missing child before retry', async () => {
        const {add, confirm, createFolder} = fixture();
        createFolder.mockImplementationOnce(async path => add(path)).mockRejectedValueOnce(new Error('private'));
        await confirm();
        click('Create folder');
        await ready();
        expect(document.querySelector('[role=alert]')?.textContent).toBe('Created Library. Couldn’t verify Library/Movies. Check the folder list.');
        click(standard);
        expect(document.body.textContent).toContain('Create Library/Movies now?');
        click('Create folder');
        await vi.waitFor(() => expect(control('Change Movies folder')).toBeDefined());
        expect(createFolder.mock.calls).toEqual([['Library'], [path], [path]]);
    });

    it('rediscovers an unconfirmed write without automatically choosing it', async () => {
        const {confirm, add, createFolder} = fixture(['Library']);
        createFolder.mockImplementationOnce(async path => { add(path); throw new Error('private'); });
        await confirm();
        click('Create folder');
        await ready();
        expect(document.querySelector('[role=alert]')?.textContent).toBe('Couldn’t confirm which folders were created. Check the folder list.');
        expect(control(standard)).toBeUndefined();
        click('Cancel');
        expect(control('Choose Movies folder')).toBeDefined();
    });

    it('does not create the child after disposal during parent creation', async () => {
        const {confirm, createFolder} = fixture();
        await confirm();
        click('Create folder');
        dispose?.();
        await Promise.resolve();
        await Promise.resolve();
        expect(createFolder.mock.calls).toEqual([['Library']]);
        expect(document.querySelector('dialog')).toBeNull();
    });
});
