import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom, TFile, TFolder} from './obsidian-mock';
import type {TFile as ObsidianFile} from 'obsidian';
import {chooseArt, patchArt, saveArt, saveCurrentPoster} from '../src/art-chooser';
import {MobileModal} from '../src/mobile-sheet';
import {ProductionEdits} from '../src/production-edits';
import type {ArtSources} from '../src/art-chooser';
import type {ArtOption} from '../src/art-model';
const toast = vi.hoisted(() => ({undo: undefined as (() => Promise<void>) | undefined}));
vi.mock('../src/undo-toast', () => ({undoToast: (_label: string, undo: () => Promise<void>) => {toast.undo = undo;}}));
const ART_FOLDER = 'Library/Movies/Artwork';
const option: ArtOption = {id: 'one', thumb: 'https://image.tmdb.org/t/p/w342/fixture.jpg', full: 'https://image.tmdb.org/t/p/w342/fixture.jpg', group: ''};
const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII='), char => char.charCodeAt(0)).buffer;
const sources: ArtSources = {load: async () => [option], fetch: async () => png.slice(0)};
const decode = vi.fn<() => Promise<void>>(), createObjectURL = vi.fn(() => 'blob:art-test'), revokeObjectURL = vi.fn();
const OriginalURL = URL;
beforeEach(() => {
    decode.mockReset().mockResolvedValue(); createObjectURL.mockClear(); revokeObjectURL.mockClear(); toast.undo = undefined;
    vi.stubGlobal('URL', class extends OriginalURL {static createObjectURL = createObjectURL; static revokeObjectURL = revokeObjectURL;});
    vi.stubGlobal('Image', class {src = ''; naturalWidth = 1; naturalHeight = 1; decode = decode;});
});
afterEach(() => vi.unstubAllGlobals());
function fixture() {
    const f = createMockApp(), before = '---\nTitle: "Sample"\nCover: old.jpg\nposter_url: source.jpg\n---\nNotes\n';
    f.files.set('Library/Movies', new TFolder('Library/Movies'));
    const file = f.addFile('Library/Movies/Sample (1995).md', before) as unknown as ObsidianFile;
    const made: TFile[] = [], binary = new Map<TFile, ArrayBuffer>();
    const trashFile = vi.fn(async (image: TFile) => {f.files.delete(image.path); binary.delete(image);});
    const readBinary = vi.fn(async (image: TFile) => {const bytes = binary.get(image); if (!bytes) throw new Error('unreadable'); return bytes.slice(0);});
    const createBinary = vi.fn(async (path: string, bytes: ArrayBuffer) => {const image = f.addFile(path, 'binary'); binary.set(image, bytes.slice(0)); made.push(image); return image;});
    Object.assign(f.app.vault, {getFolderByPath: (path: string) => f.files.get(path) ?? null, createBinary, readBinary});
    Object.assign(f.app.fileManager, {trashFile});
    return {...f, file, before, made, binary, trashFile, readBinary, createBinary, edits: new ProductionEdits(f.app, () => {})};
}

describe('art write and rollback', () => {
    it('preserves unrelated YAML and prose exactly, and permits only a single image under the owning folder', () => {
        const before = '---\r\nTitle: "Sample" # keep\r\nCover: old.jpg\r\nposter_url: "https://example.com/source.jpg"\r\ncustom: [one, two]\r\n---\r\nTom’s prose.\r\n';
        const {file} = fixture();
        const after = patchArt(before, {display_cover: `${ART_FOLDER}/Sample - poster 1.jpg`}, file);
        expect(after).toContain('Title: "Sample" # keep\r\nCover: old.jpg\r\nposter_url: "https://example.com/source.jpg"\r\ncustom: [one, two]\r\n');
        expect(after.endsWith('---\r\nTom’s prose.\r\n')).toBe(true);
        expect(after).toContain('Cover: old.jpg');
        for (const patch of [{display_cover: 'Other/Artwork/a.jpg'}, {display_cover: 'remote.jpg'}, {display_cover: `${ART_FOLDER}/a.jpg`, Status: 'Completed'}, {display_cover: `${ART_FOLDER}/a.jpg`, Banner: undefined}, {display_cover: `${ART_FOLDER}/../a.jpg`}]) expect(() => patchArt(before, patch, file)).toThrow();
    });
    it('writes through ProductionEdits, then Undo restores exact bytes and trashes only the new file', async () => {
        const f = fixture();
        await saveArt(f.app, f.file, 'poster', option, sources, f.edits);
        expect(f.made).toHaveLength(1); expect(f.texts.get(f.file.path)).toContain(`display_cover: ${ART_FOLDER}/Sample (1995) - poster 1.jpg`);
        expect(f.texts.get(f.file.path)).toContain('poster_url: source.jpg');
        expect(decode).toHaveBeenCalledOnce(); expect(revokeObjectURL).toHaveBeenCalledWith('blob:art-test');
        await toast.undo!();
        expect(f.texts.get(f.file.path)).toBe(f.before); expect(f.trashFile).toHaveBeenCalledWith(f.made[0]);
    });
    it('returns one complete Undo without publishing a chooser action when the shell owns history', async () => {
        const f = fixture();
        const undo = await saveArt(f.app, f.file, 'poster', option, sources, f.edits, {returnUndo: true});
        expect(toast.undo).toBeUndefined(); expect(undo).toBeTypeOf('function');
        expect(f.texts.get(f.file.path)).toContain('display_cover:');
        await undo();
        expect(f.texts.get(f.file.path)).toBe(f.before); expect(f.trashFile).toHaveBeenCalledExactlyOnceWith(f.made[0]);
    });
    it('the shell-owned Undo also preserves art changed after saving', async () => {
        const f = fixture(), undo = await saveArt(f.app, f.file, 'poster', option, sources, f.edits, {returnUndo: true});
        const changed = png.slice(0); new Uint8Array(changed)[changed.byteLength - 1] ^= 1; f.binary.set(f.made[0], changed);
        await expect(undo()).rejects.toMatchObject({hasPartialWrites: true, uncertainPaths: [f.file.path, f.made[0].path]});
        expect(f.texts.get(f.file.path)).toBe(f.before); expect(f.trashFile).not.toHaveBeenCalled(); expect(toast.undo).toBeUndefined();
    });
    it.each(['edited', 'renamed', 'renamed and original path reused', 'replaced', 'unreadable', 'renamed during read', 'edited during read'])('Undo preserves artwork that is %s and still restores the note exactly', async change => {
        const f = fixture(); await saveArt(f.app, f.file, 'poster', option, sources, f.edits);
        const image = f.made[0], path = image.path;
        const rename = () => {f.files.delete(path); image.path = `${ART_FOLDER}/Kept.jpg`; f.files.set(image.path, image);};
        if (change === 'edited') {const changed = png.slice(0); new Uint8Array(changed)[png.byteLength - 1] ^= 1; f.binary.set(image, changed);}
        if (change === 'renamed') rename();
        if (change === 'renamed and original path reused') {rename(); f.files.set(path, new TFile(path));}
        if (change === 'replaced') f.files.set(path, new TFile(path));
        if (change === 'unreadable') f.readBinary.mockRejectedValueOnce(new Error('read failed'));
        if (change === 'renamed during read') f.readBinary.mockImplementationOnce(async () => {rename(); return png.slice(0);});
        if (change === 'edited during read') f.readBinary.mockImplementationOnce(async () => {image.stat.mtime++; return png.slice(0);});
        await expect(toast.undo!()).rejects.toMatchObject({hasPartialWrites: true, uncertainPaths: [f.file.path, path]});
        expect(f.texts.get(f.file.path)).toBe(f.before); expect(f.trashFile).not.toHaveBeenCalled();
        expect(f.files.has(change.includes('renamed') ? image.path : path)).toBe(true);
    });
    it('rejects an empty download before decoding or writing and removes its new empty folder', async () => {
        const f = fixture();
        await expect(saveArt(f.app, f.file, 'poster', option, {...sources, fetch: async () => new ArrayBuffer(0)}, f.edits)).rejects.toThrow('empty art download');
        expect(decode).not.toHaveBeenCalled(); expect(f.createBinary).not.toHaveBeenCalled();
        expect(f.texts.get(f.file.path)).toBe(f.before); expect(f.files.has(ART_FOLDER)).toBe(false);
    });
    it.each(['<html>error</html>', '{"error":"unavailable"}', '\u00ff\u00d8\u00ff'])('rejects undecodable content without a file or note edit: %s', async body => {
        const f = fixture(); decode.mockRejectedValueOnce(new Error('image decode failed'));
        await expect(saveArt(f.app, f.file, 'poster', option, {...sources, fetch: async () => Uint8Array.from(body, c => c.charCodeAt(0)).buffer}, f.edits)).rejects.toThrow('image decode failed');
        expect(f.createBinary).not.toHaveBeenCalled(); expect(revokeObjectURL).toHaveBeenCalledOnce();
        expect(f.texts.get(f.file.path)).toBe(f.before); expect(f.files.has(ART_FOLDER)).toBe(false);
    });
    it('rejects a decoded response without image dimensions', async () => {
        const f = fixture(); vi.stubGlobal('Image', class {src = ''; naturalWidth = 0; naturalHeight = 0; decode = decode;});
        await expect(saveArt(f.app, f.file, 'poster', option, sources, f.edits)).rejects.toThrow('invalid art download');
        expect(f.createBinary).not.toHaveBeenCalled(); expect(f.texts.get(f.file.path)).toBe(f.before);
    });
    it('a failed download or note edit leaves the original bytes and no new image', async () => {
        const f = fixture();
        vi.spyOn(f.raw.vault, 'process').mockRejectedValueOnce(new Error('disk full'));
        await expect(saveArt(f.app, f.file, 'poster', option, sources, f.edits)).rejects.toThrow('disk full');
        expect(f.texts.get(f.file.path)).toBe(f.before); expect(f.trashFile).toHaveBeenCalledWith(f.made[0]);
        expect([...f.files.keys()].some(p => p.startsWith(ART_FOLDER))).toBe(false);
        await expect(saveArt(f.app, f.file, 'poster', option, {...sources, fetch: async () => {throw new Error('offline');}}, f.edits)).rejects.toThrow('offline');
        expect(f.made).toHaveLength(1); expect(f.texts.get(f.file.path)).toBe(f.before);
    });
});

it('checks a prepared note again after download before creating an image', async () => {
    const f = fixture();
    let active = true;
    const replace = vi.fn<() => Promise<() => Promise<void>>>();
    await expect(saveArt(f.app, f.file, 'poster', option, {
        ...sources, fetch: async () => {active = false; return png.slice(0);},
    }, f.edits, {prepared: {before: f.before, check: () => {if (!active) throw Error('Book scope changed');}, replace}}))
        .rejects.toThrow('Book scope changed');
    expect(f.createBinary).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(f.files.has(ART_FOLDER)).toBe(false);
    expect(f.texts.get(f.file.path)).toBe(f.before);
});

it('keeps the image for inspection when a prepared note save is unconfirmed', async () => {
    const f = fixture();
    const replace = vi.fn(async () => {throw Object.assign(Error('Check the note'), {hasPartialWrites: true});});
    await expect(saveArt(f.app, f.file, 'poster', option, sources, f.edits, {
        prepared: {before: f.before, check: () => {}, replace},
    })).rejects.toThrow('Reopen the note before saving again');
    expect(replace).toHaveBeenCalledOnce();
    expect(f.trashFile).not.toHaveBeenCalled();
    expect(f.files.has(f.made[0].path)).toBe(true);
    expect(toast.undo).toBeUndefined();
});

it('keeps recovery instructions visible when an uncertain art choice is followed by a tile click', async () => {
    installObsidianDom();
    const f = fixture();
    const modal = document.body.createDiv();
    modal.addClasses = names => modal.classList.add(...names);
    const open = vi.spyOn(MobileModal.prototype, 'open').mockImplementation(function (this: MobileModal) {
        Object.assign(this, {modalEl: modal, contentEl: modal.createDiv(), setTitle: () => {}, close: () => this.onClose()});
        this.onOpen();
    });
    try {
        const choice = chooseArt(f.app, f.file, 'movie', 'poster', {
            ...sources, load: async () => [option, {...option, id: 'two'}],
        }, f.edits, {returnUndo: true, prepared: {
            before: f.before,
            check: () => {},
            replace: async () => {throw Object.assign(Error('Unknown publication'), {hasPartialWrites: true});},
        }});
        await vi.waitFor(() => expect(modal.querySelectorAll('[data-id]')).toHaveLength(2));
        const buttons = [...modal.querySelectorAll<HTMLButtonElement>('button[data-id]')];
        buttons[0].click();
        const save = modal.querySelector<HTMLButtonElement>('button.mod-cta')!;
        save.click();
        const error = modal.querySelector('.library-art-error')!;
        await vi.waitFor(() => expect(error.textContent).toContain(f.file.path));
        expect(buttons[1].disabled).toBe(true);
        buttons[1].dispatchEvent(new MouseEvent('click', {bubbles: true}));
        expect(error.textContent).toContain(f.made[0].path);
        expect(save.disabled).toBe(true);
        modal.querySelector<HTMLButtonElement>('.modal-button-container button:not(.mod-cta)')!.click();
        await expect(choice).resolves.toBeNull();
    } finally {open.mockRestore(); modal.remove();}
});

const tinyJpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIAAh//Z';
it.each(['success', 'offline', 'stale', 'local'] as const)('uses the current poster action with unavailable alternatives: %s', async outcome => {
    installObsidianDom();
    const f = fixture(), before = '---\nTitle: "Sample" # keep\ntmdb_id: 123\nCover: '+ (outcome === 'local' ? 'Artwork/custom.jpg' : option.full) +'\n---\nAuthored prose.\n';
    f.texts.set(f.file.path, before);
    Object.assign(f.app.metadataCache, {getFileCache: () => ({frontmatter: {tmdb_id: 123}})});
    const modal = document.body.createDiv();
    modal.addClasses = names => modal.classList.add(...names);
    const open = vi.spyOn(MobileModal.prototype, 'open').mockImplementation(function (this: MobileModal) {
        Object.assign(this, {modalEl: modal, contentEl: modal.createDiv(), setTitle: () => {}, close: () => this.onClose()});
        this.onOpen();
    });
    const get = vi.fn<typeof fetch>(async () => {
        if (outcome === 'offline') throw Error('offline');
        if (outcome === 'stale') f.texts.set(f.file.path, before + 'Changed.');
        return new Response(Uint8Array.from(atob(tinyJpeg), char => char.charCodeAt(0)));
    });
    const prev = Object.getOwnPropertyDescriptor(window, 'fetch');
    Object.defineProperty(window, 'fetch', {value: get, configurable: true});
    try {
        const choice = chooseArt(f.app, f.file, 'movie', 'poster', {...sources, load: async () => {throw Error('offline');}}, f.edits, {returnUndo: true});
        await vi.waitFor(() => expect(modal.querySelector('.library-shots-empty')?.textContent).toContain('Couldn’t load posters'));
        const button = modal.querySelector<HTMLButtonElement>('.library-art-download')!;
        expect(f.createBinary).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled();
        expect(button.hidden).toBe(outcome === 'local');
        button.click();
        if (outcome === 'success') {
            const undo = await choice; expect(typeof undo).toBe('function');
            expect(get).toHaveBeenCalledOnce(); expect(f.made).toHaveLength(1);
            expect(f.texts.get(f.file.path)).toContain('display_cover: Library/Movies/Artwork/Sample (1995) - poster 1.jpg');
            expect(f.texts.get(f.file.path)).toContain('Cover: ' + option.full);
            expect(f.texts.get(f.file.path)).toContain('Authored prose.');
            expect(f.binary.get(f.made[0])?.byteLength).toBe(atob(tinyJpeg).length);
            await undo!(); expect(f.texts.get(f.file.path)).toBe(before); expect(f.trashFile).toHaveBeenCalledWith(f.made[0]);
        } else {
            if (outcome !== 'local') await vi.waitFor(() => expect(modal.querySelector('.library-art-error')?.textContent).toBeTruthy());
            expect(f.createBinary).not.toHaveBeenCalled(); expect(f.texts.get(f.file.path)).toBe(outcome === 'stale' ? before+'Changed.' : before);
            if (outcome === 'local') expect(get).not.toHaveBeenCalled();
            modal.querySelector<HTMLButtonElement>('.modal-button-container button:not(.mod-cta)')!.click();
            await expect(choice).resolves.toBeNull();
        }
    } finally {
        if (prev) Object.defineProperty(window, 'fetch', prev); else Reflect.deleteProperty(window, 'fetch');
        open.mockRestore(); modal.remove();
    }
});


it('binds an explicit poster action to the originally offered URL before requesting bytes', async () => {
    const f = fixture(), before = '---\nTitle: Sample\nCover: ' + option.full + '\n---\nA note.\n';
    f.texts.set(f.file.path, before);
    const get = vi.fn<typeof fetch>(), replace = vi.fn<() => Promise<() => Promise<void>>>();
    const offer = {expectedUrl: option.full.replace('fixture', 'previous'), prepared: {before, check: () => {}, replace}, returnUndo: true};
    await expect(saveCurrentPoster(f.app, f.file, 'movie', sources, f.edits, offer, get)).rejects.toThrow(f.file.path);
    expect(get).not.toHaveBeenCalled(); expect(replace).not.toHaveBeenCalled(); expect(f.createBinary).not.toHaveBeenCalled();
    expect(f.texts.get(f.file.path)).toBe(before);
});

it('refuses a scoped action if its original folder is deselected during the download', async () => {
    const f = fixture(), before = '---\nTitle: Sample\nCover: ' + option.full + '\n---\nA note.\n';
    f.texts.set(f.file.path, before);
    let current = true;
    const get = vi.fn<typeof fetch>(async () => {
        current = false;
        return new Response(Uint8Array.from(atob(tinyJpeg), c => c.charCodeAt(0)));
    }), replace = vi.fn<() => Promise<() => Promise<void>>>();
    const offer = {expectedUrl: option.full, prepared: {before, check: () => {if (!current) throw Error('Folder changed');}, replace}, returnUndo: true};
    await expect(saveCurrentPoster(f.app, f.file, 'movie', sources, f.edits, offer, get)).rejects.toThrow();
    expect(get).toHaveBeenCalledOnce(); expect(replace).not.toHaveBeenCalled(); expect(f.createBinary).not.toHaveBeenCalled();
    expect(f.texts.get(f.file.path)).toBe(before);
});
