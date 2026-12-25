import {AttachmentBatch, captureAttachmentNote} from '../src/attachment-ownership';
import {screenshotBytes} from './screenshot-fixture';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {TFile as File} from 'obsidian';
import {createMockApp, installObsidianDom, TFile, TFolder} from './obsidian-mock';
import {chooseArt, saveArt} from '../src/art-chooser';
import {bookArt} from '../src/art-model';
import {chooseScreenshots, saveScreenshots} from '../src/game-screenshots-modal';
const STILLS_FOLDER = 'Library/Video Games/Screenshots';
import {openBookFolderNote} from '../src/book-folder-replacement';
import {captureBookFolderScope} from '../src/book-folder-scope';
import type {MediaFolderRevision} from '../src/media-folders';
import {MobileModal} from '../src/mobile-sheet';
import {ProductionEdits} from '../src/production-edits';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {undoToast} from '../src/undo-toast';

vi.mock('../src/undo-toast', () => ({undoToast: vi.fn()}));

const ART_FOLDER = 'Library/Movies/Artwork';
const option = {id: 'fixture', group: '', thumb: 'https://image.tmdb.org/t/p/w342/fixture.jpg', full: 'https://image.tmdb.org/t/p/w342/fixture.jpg'} as const;
const bytes = screenshotBytes;
const originalURL = URL;
beforeEach(() => {
    vi.mocked(undoToast).mockClear();
    vi.stubGlobal('URL', class extends originalURL {static createObjectURL = () => 'blob:test'; static revokeObjectURL = vi.fn();});
    vi.stubGlobal('Image', class {naturalWidth = 2; naturalHeight = 1; decode = async () => {};});
});
afterEach(() => {vi.unstubAllGlobals(); document.body.replaceChildren();});

type Medium = 'movie' | 'game' | 'book';
function fixture(medium: Medium, extra = '', bom = false, gameRoot = 'Library/Video Games', bookSource: 'openlibrary' | 'google' = 'openlibrary') {
    const f = createMockApp(), {app, raw, files, texts} = f;
    const root = {movie: 'Library/Movies', game: gameRoot, book: 'Catalog/Books'}[medium];
    const folder = root + (medium === 'game' ? '/Screenshots' : '/Artwork');
    const name = 'Example - ' + (medium === 'game' ? 'Still' : 'poster') + ' 1.jpg';
    const provider = {movie: 'tmdb_id: 5', game: 'IGDB ID: 5', book: bookSource === 'google' ? 'Google Books ID: abc' : 'Open Library Key: /works/OL123W'}[medium];
    const prose = '## Review\nMy own words.  \n![[photo.jpg]]\n\n## Notes\nStill mine.\n' + extra;
    const source = '---\nType: ' + medium + '\nTitle: Example\n' + provider + '\nRating: A\nPhoto: "photo.jpg" # mine\nFavorite: true\n---\n' + prose;
    const before = bom ? '\uFEFF' + source.replaceAll('\n', '\r\n') : source;
    const path = root + '/Example.md', parent = new TFolder(root);
    files.set(root, parent);
    const note = f.addFile(path, before), file = note as unknown as File;
    parent.children.push(note);
    const made: TFile[] = [], images = new Map<TFile, ArrayBuffer>();
    const getFolderByPath = (p: string) => files.get(p) instanceof TFolder ? files.get(p) : null;
    const create = async (p: string, data: ArrayBuffer) => {
        if (files.has(p)) throw Error('occupied');
        const image = f.addFile(p, '');
        image.parent!.children.push(image); image.stat.size = data.byteLength;
        made.push(image); images.set(image, data.slice(0));
        return image;
    };
    const createBinary = vi.fn(create);
    const readBinary = vi.fn(async (target: TFile) => {
        if (target === note) return new TextEncoder().encode(texts.get(path)!).buffer;
        const data = images.get(target);
        if (!data) throw Error('Unexpected read');
        return data.slice(0);
    });
    const trash = async (target: TFile | TFolder) => {
        if (target instanceof TFile) {
            images.delete(target);
            target.parent!.children = target.parent!.children.filter(child => child !== target);
        }
        files.delete(target.path); texts.delete(target.path);
    };
    const trashFile = vi.fn(trash);
    const resolvedLinks: Record<string, Record<string, number>> = {};
    Object.assign(raw.vault, {configDir: '.obsidian', getFolderByPath, createBinary, readBinary});
    Object.assign(raw.fileManager, {trashFile});
    Object.assign(raw.metadataCache, {getFileCache: () => ({frontmatter: splitMediaFrontmatter(before).fm}), resolvedLinks});
    const read = vi.spyOn(raw.vault.adapter, 'read'), allFiles = vi.spyOn(raw.vault, 'getFiles');
    const process = raw.vault.process;
    let revision = 1;
    const readMediaFolders = (): MediaFolderRevision => ({selection: {version: 1, paths: {[medium]: root}}, revision});
    const start = () => ProductionEdits.beginSession(app, {scopedBooks: true, readMediaFolders});
    start();
    const expire = () => {ProductionEdits.dispose(app); start();};
    const notice = vi.fn<(_label: string, undo?: () => unknown) => void>();
    const edits = new ProductionEdits(app, medium === 'game' ? notice : () => {});
    const save = async (download = async () => bytes(), count = 1) => {
        if (medium === 'game') {
            await saveScreenshots(app, edits, file, ['one', 'two'].slice(0, count), download);
            return async () => {await notice.mock.calls[0][1]!();};
        }
        const selected = medium === 'book' ? bookArt([123])[0] : option;
        const sources = {load: async () => [selected], fetch: download};
        if (medium === 'book') {
            const scope = captureBookFolderScope(app.vault, readMediaFolders);
            const snapshot = await openBookFolderNote(app, file, path, scope, ProductionEdits.sessionGuard(app));
            return saveArt(app, file, 'poster', selected, sources, edits, {returnUndo: true, prepared: {
                before: snapshot.before, check: snapshot.check, replace: (after, _label, checkImages) => snapshot.replace(after, checkImages),
            }});
        }
        return saveArt(app, file, 'poster', option, sources, edits, {returnUndo: true});
    };
    return {...f, before, file, path, name, folder, note, made, images, resolvedLinks, read, allFiles, trashFile, trash,
        createBinary, create, readBinary, process, expire, notice, edits, save, cycle: () => {revision += 2;}};
}

// These fixtures start without a Screenshots section and end in one newline.
function gamePostimage(before: string, images: TFile[], folder = STILLS_FOLDER) {
    const nl = before.includes('\r\n') ? '\r\n' : '\n';
    for (const image of images) expect(image.path).toBe(folder + '/' + image.name);
    return before + nl + '## Screenshots' + nl + nl + images.map(image => '![[' + image.path + ']]' + nl).join('');
}

async function inspection(action: Promise<unknown>, ...paths: string[]) {
    const error: unknown = await action.then(() => undefined, (e: unknown) => e);
    // Keep checking the actual files on a build which omitted the warning.
    expect.soft(error).toMatchObject({hasPartialWrites: true, uncertainPaths: expect.arrayContaining(paths)});
    if (!(error instanceof Error) || !('hasPartialWrites' in error)) return;
    expect(error.message).toMatch(/check|inspect/iu);
    for (const path of paths) expect(error.message).toContain(path);
    expect(error).not.toHaveProperty('retryableUndo');
}

describe.each(['movie', 'game'] as const)('paired %s attachment recovery', medium => {
    it('keeps a published binary with a lost reply, reports its path and cleans only earlier confirmed files', async () => {
        const f = fixture(medium), count = medium === 'game' ? 2 : 1;
        f.createBinary.mockImplementation(async (path, data) => {
            const image = await f.create(path, data);
            if (f.made.length === count) throw Error('lost create reply');
            return image;
        });
        const pending = f.save(undefined, count);
        const lost = f.folder + '/' + f.name.replace('1.jpg', count + '.jpg');
        await inspection(pending, f.path, lost);
        expect(f.images.size).toBe(1); expect(f.files.get(lost)).toBe(f.made[count - 1]);
        expect(f.texts.get(f.path)).toBe(f.before); expect(f.notice).not.toHaveBeenCalled();
        expect(f.trashFile).toHaveBeenCalledTimes(count - 1);
    });
    it.each(['merge', 'unload', 'rollback refused', 'rollback reply lost'])('preserves assets and names the affected note and image after %s', async stage => {
        const f = fixture(medium);
        let attempts = 0;
        f.raw.vault.process = async (file, transform) => {
            if (++attempts === 2 && stage === 'rollback refused') throw Error('rollback refused');
            const after = await f.process(file, transform);
            if (stage === 'unload') {f.expire(); return after;}
            if (stage === 'merge') f.texts.set(f.path, after + 'Concurrent edit\n');
            throw Error('lost note reply');
        };
        await inspection(f.save(), f.path, f.folder + '/' + f.name);
        expect(f.images.size).toBe(1); expect(f.trashFile).not.toHaveBeenCalled();
        if (stage === 'rollback reply lost') expect(f.texts.get(f.path)).toBe(f.before);
        else if (medium === 'game') expect(f.texts.get(f.path)).toBe(gamePostimage(f.before, f.made) + (stage === 'merge' ? 'Concurrent edit\n' : ''));
        else expect(f.texts.get(f.path)).toContain(f.made[0].path);
        if (stage === 'merge') expect(f.texts.get(f.path)).toContain('Concurrent edit');
    });
    it('cleans up after a confirmed paired rollback, preserving the original rejection', async () => {
        const f = fixture(medium);
        let calls = 0;
        f.raw.vault.process = async (file, transform) => {
            const current = await f.process(file, transform);
            if (++calls === 1) throw Error('lost note reply');
            return current;
        };
        await expect(f.save()).rejects.toThrow('lost note reply');
        expect(calls).toBe(2); expect(f.texts.get(f.path)).toBe(f.before);
        expect(f.images.size).toBe(0); expect(f.files.has(f.folder)).toBe(false);
        expect(f.notice).not.toHaveBeenCalled();
    });
    it.each(['newer choice', 'folder round trip', 'session change'])('pins the original title before download through a %s', async stage => {
        const f = fixture(medium), newer = f.before.replace('Rating: A', 'Rating: A\ndisplay_cover: mine.jpg\nbanner: new.jpg');
        await expect(f.save(async () => {
            if (stage === 'newer choice') f.texts.set(f.path, newer);
            if (stage === 'folder round trip') f.cycle();
            if (stage === 'session change') f.expire();
            return bytes();
        })).rejects.toThrow();
        expect(f.texts.get(f.path)).toBe(stage === 'newer choice' ? newer : f.before);
        expect(f.createBinary).not.toHaveBeenCalled(); expect(f.notice).not.toHaveBeenCalled();
        if (stage === 'session change') expect(f.trashFile).not.toHaveBeenCalled();
    });
    it('does not publish a binary whose bytes changed before create resolved', async () => {
        const f = fixture(medium);
        f.createBinary.mockImplementation(async (path, data) => {
            const image = await f.create(path, data);
            f.images.set(image, new Uint8Array(bytes()).fill(9).buffer);
            return image;
        });
        await inspection(f.save(), f.path, f.folder + '/' + f.name);
        expect(f.texts.get(f.path)).toBe(f.before); expect(f.trashFile).not.toHaveBeenCalled();
    });
    it('does not regain ownership after a transient binary verification failure', async () => {
        const f = fixture(medium);
        f.readBinary.mockRejectedValueOnce(Error('unconfirmed bytes'));
        await inspection(f.save(), f.path, f.folder + '/' + f.name);
        expect(f.texts.get(f.path)).toBe(f.before); expect(f.trashFile).not.toHaveBeenCalled();
        expect(f.images.size).toBe(1);
    });
    it('does not adopt an unacknowledged folder, even when it appears empty', async () => {
        const f = fixture(medium), createFolder = f.raw.vault.createFolder;
        f.raw.vault.createFolder = async target => {await createFolder(target); throw Error('lost folder reply');};
        await inspection(f.save(), f.path, f.folder);
        expect(f.files.has(f.folder)).toBe(true); expect(f.createBinary).not.toHaveBeenCalled();
        expect(f.trashFile).not.toHaveBeenCalled(); expect(f.texts.get(f.path)).toBe(f.before);
    });
    it('stops at the publication callback when a confirmed image is replaced', async () => {
        const f = fixture(medium);
        f.raw.vault.process = (file, transform) => {
            const [image] = f.made;
            f.files.set(image.path, new TFile(image.path));
            return f.process(file, transform);
        };
        await inspection(f.save(), f.path, f.folder + '/' + f.name);
        expect(f.texts.get(f.path)).toBe(f.before); expect(f.trashFile).not.toHaveBeenCalled();
        expect(f.notice).not.toHaveBeenCalled();
    });
    it('keeps the image if the note regains its link as the image is verified', async () => {
        const f = fixture(medium), undo = await f.save(), [image] = f.made;
        f.readBinary.mockImplementationOnce(async () => {
            f.texts.set(f.path, f.before + '![[' + image.name + ']]');
            return bytes();
        });
        await inspection(undo(), f.path, image.path);
        expect(f.texts.get(f.path)).toContain(image.name); expect(f.trashFile).not.toHaveBeenCalled();
    });
    it.each(['image stat', 'note parent', 'asset folder', 'case sibling'])('rechecks the %s at the last destructive boundary', async change => {
        const f = fixture(medium), undo = await f.save(), [image] = f.made;
        f.read.mockImplementation(async path => {
            const text = f.texts.get(path)!;
            if (text === f.before) {
                if (change === 'image stat') image.stat.mtime++;
                if (change === 'note parent') f.files.set(f.note.parent!.path, new TFolder(f.note.parent!.path));
                if (change === 'asset folder') f.files.set(f.folder, new TFolder(f.folder));
                if (change === 'case sibling') image.parent!.children.push(new TFile(image.path.toLowerCase()));
            }
            return text;
        });
        await inspection(undo(), f.path, image.path);
        expect(f.texts.get(f.path)).toBe(f.before); expect(f.trashFile).not.toHaveBeenCalled();
    });
    it('does not trash an image with an unresolved incoming embed from another note', async () => {
        const f = fixture(medium), undo = await f.save(), [image] = f.made;
        Object.assign(f.raw.metadataCache, {unresolvedLinks: {'Other.md': {[image.name]: 1}}});
        await inspection(undo(), f.path, image.path);
        expect(f.texts.get(f.path)).toBe(f.before); expect(f.trashFile).not.toHaveBeenCalled();
    });
    it.each(['edited', 'replaced', 'moved', 'referenced elsewhere', 'changed note', 'trash refused'])('restores the note but reports and preserves a file when %s at Undo', async stage => {
        const f = fixture(medium), undo = await f.save(), [image] = f.made, path = image.path;
        if (stage === 'edited') f.images.set(image, new Uint8Array(bytes()).fill(4).buffer);
        if (stage === 'replaced') f.files.set(path, new TFile(path));
        if (stage === 'moved') {f.files.delete(path); image.path += '.moved'; f.files.set(image.path, image);}
        if (stage === 'referenced elsewhere') f.resolvedLinks['Other.md'] = {[path]: 1};
        if (stage === 'changed note') f.raw.vault.process = async (file, transform) => {
            const restored = await f.process(file, transform);
            f.texts.set(f.path, restored + '![[ ' + path + ' ]]\n');
            return restored;
        };
        if (stage === 'trash refused') f.trashFile.mockRejectedValueOnce(Error('trash refused'));
        await inspection(undo(), f.path, path);
        expect(f.images.size).toBe(1); expect(f.trashFile).toHaveBeenCalledTimes(stage === 'trash refused' ? 1 : 0);
        if (stage === 'changed note') expect(f.texts.get(f.path)).toContain(path);
        else expect(f.texts.get(f.path)).toBe(f.before);
    });
    it('will not trash after the original plugin session expires during the last binary read', async () => {
        const f = fixture(medium), undo = await f.save();
        f.readBinary.mockImplementationOnce(async () => {f.expire(); return bytes();});
        if (medium === 'movie') await inspection(undo(), f.path, f.made[0].path);
        else await undo(); // A disposed ProductionEdits toast suppresses its own rejection.
        expect(f.texts.get(f.path)).toBe(f.before); expect(f.trashFile).not.toHaveBeenCalled();
        expect(f.images.size).toBe(1);
    });
    it('retains a confirmed image if the note has changed before the edit callback', async () => {
        const f = fixture(medium);
        const newer = f.before.replace('Rating: A', 'Rating: A\ndisplay_cover: other.jpg\nbanner: newer.jpg');
        f.raw.vault.process = (file, transform) => {
            f.texts.set(f.path, newer);
            return f.process(file, transform);
        };
        await inspection(f.save(), f.path, f.folder + '/' + f.name);
        expect(f.texts.get(f.path)).toBe(newer); expect(f.images.size).toBe(1);
        expect(f.trashFile).not.toHaveBeenCalled(); expect(f.notice).not.toHaveBeenCalled();
    });
    it('reserves the original unresolved reference, rechecks the exact note on Undo and never lists the vault', async () => {
        const name = medium === 'movie' ? 'Example - poster 1.jpg' : 'Example - Still 1.jpg';
        const f = fixture(medium, '![mine](' + encodeURIComponent(name) + ')\n', true);
        const undo = await f.save();
        expect(f.made[0].name).toBe(name.replace('1.jpg', '2.jpg'));
        expect(f.texts.get(f.path)).toContain('## Review\r\nMy own words.  \r\n![[photo.jpg]]');
        if (medium === 'game') expect(f.texts.get(f.path)).toBe(gamePostimage(f.before, f.made));
        else expect(f.texts.get(f.path)).toContain(f.made[0].path);
        f.cycle(); await undo();
        expect(f.texts.get(f.path)).toBe(f.before); expect(f.images.size).toBe(0);
        expect(f.allFiles).not.toHaveBeenCalled(); expect(f.read.mock.calls.every(([path]) => path === f.path)).toBe(true);
    });
    it('reserves an escaped original property and keeps the other saved choice', async () => {
        const f = fixture(medium), key = medium === 'movie' ? 'display_cover' : 'banner';
        const original = f.before.replace('Rating: A', 'Rating: A\ndisplay_banner: personal.jpg\n' + key
            + ': "' + f.folder + '/' + f.name.replace(' 1.jpg', ' \\u0031.jpg') + '"');
        f.texts.set(f.path, original);
        expect(splitMediaFrontmatter(original).fm[key]).toBe(f.folder + '/' + f.name);
        const undo = await f.save();
        expect(f.made[0].name).toBe(f.name.replace('1.jpg', '2.jpg'));
        expect(f.texts.get(f.path)).toContain('display_banner: personal.jpg');
        if (medium === 'game') expect(f.texts.get(f.path)).toBe(gamePostimage(original, f.made));
        await undo();
        expect(f.texts.get(f.path)).toBe(original);
        expect(f.trashFile).toHaveBeenCalledExactlyOnceWith(f.made[0]);
    });
});

it('awaits screenshot cleanup and stops before the next destructive step when the session expires', async () => {
    const f = fixture('game'), undo = await f.save(undefined, 2);
    f.trashFile.mockImplementationOnce(async image => {await f.trash(image); f.expire();});
    await undo();
    expect(f.texts.get(f.path)).toBe(f.before); expect(f.images.size).toBe(1);
    expect(f.trashFile).toHaveBeenCalledOnce();
});

it.each(['changed note', 'changed image', 'expired'])('withholds the retained picker’s success and Undo on %s during note acknowledgement', async stage => {
    const f = fixture('game');
    let active = true;
    f.raw.vault.process = async (file, transform) => {
        const after = await f.process(file, transform);
        if (stage === 'changed note') f.texts.set(f.path, after + 'Other words.\n');
        if (stage === 'changed image') f.images.set(f.made[0], new Uint8Array(bytes()).fill(7).buffer);
        if (stage === 'expired') active = false;
        return after;
    };
    await inspection(saveScreenshots(f.app, new ProductionEdits(f.app, () => {}), f.file, ['test'], async () => bytes(),
        {before: f.before, active: () => active}), f.path, f.folder + '/' + f.name);
    expect(undoToast).not.toHaveBeenCalled(); expect(f.trashFile).not.toHaveBeenCalled();
    expect(f.texts.get(f.path)).toBe(gamePostimage(f.before, f.made) + (stage === 'changed note' ? 'Other words.\n' : ''));
});

it('the retained picker reports a lost note Undo acknowledgement with no cleanup or blind retry', async () => {
    const f = fixture('game');
    await saveScreenshots(f.app, new ProductionEdits(f.app, () => {}), f.file, ['test'], async () => bytes(),
        {before: f.before, active: () => true});
    expect(undoToast).toHaveBeenCalledOnce();
    const undo = vi.mocked(undoToast).mock.calls[0][1] as () => Promise<void>;
    const after = f.texts.get(f.path)!;
    f.raw.vault.process = async (file, transform) => {await f.process(file, transform); throw Error('lost Undo reply');};
    await inspection(undo(), f.path, f.made[0].path);
    expect(f.texts.get(f.path)).toBe(f.before); expect(f.trashFile).not.toHaveBeenCalled();
    f.texts.set(f.path, after);
    await inspection(undo(), f.path, f.made[0].path);
    expect(f.texts.get(f.path)).toBe(after);
    expect(f.writes.filter(write => write.operation === 'process')).toHaveLength(2);
});

it('does not create a new folder for a stale note after downloading an image', async () => {
    const f = fixture('movie');
    await expect(f.save(async () => {f.texts.set(f.path, f.before + 'Edited\n'); return bytes();})).rejects.toThrow(/reopen/iu);
    expect(f.writes).toEqual([]); expect(f.trashFile).not.toHaveBeenCalled();
});

it('preserves a custom Book and its photos through scoped Checkup artwork save and exact Undo', async () => {
    const f = fixture('book', '', true), undo = await f.save();
    expect(f.made[0].path).toBe('Catalog/Books/Artwork/' + f.name);
    expect(f.texts.get(f.path)).toContain('Photo: "photo.jpg" # mine\r\nFavorite: true');
    expect(f.texts.get(f.path)).toContain('## Review\r\nMy own words.  \r\n![[photo.jpg]]');
    expect(f.texts.get(f.path)).toContain(f.made[0].path);
    f.cycle(); await undo();
    expect(f.texts.get(f.path)).toBe(f.before); expect(f.images.size).toBe(0);
});
it('refuses a prepared artwork save on a Google-owned Book before fetching or writing', async () => {
    const f = fixture('book', '', false, undefined, 'google'), download = vi.fn(async () => bytes());
    await expect(f.save(download)).rejects.toThrow(/doesn’t download covers for Google Books volumes/u);
    expect(download).not.toHaveBeenCalled(); expect(f.createBinary).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]); expect(f.trashFile).not.toHaveBeenCalled();
    expect(f.texts.get(f.path)).toBe(f.before); expect(f.images.size).toBe(0);
});
it('keeps the image on a lost scoped Book reply and reports both paths', async () => {
    const f = fixture('book');
    f.raw.vault.process = async (file, transform) => {await f.process(file, transform); throw Error('lost note reply');};
    await inspection(f.save(), f.path, f.folder + '/' + f.name);
    expect(f.texts.get(f.path)).toContain(f.made[0].path); expect(f.trashFile).not.toHaveBeenCalled();
});

it('supplies the prepared Book writer a final image check for its publication callback', async () => {
    const f = fixture('book');
    f.raw.vault.process = (file, transform) => {
        f.made[0].stat.mtime++;
        return f.process(file, transform);
    };
    await inspection(f.save(), f.path, f.folder + '/' + f.name);
    expect(f.texts.get(f.path)).toBe(f.before);
    expect(f.trashFile).not.toHaveBeenCalled();
});

function mountPicker() {
    installObsidianDom();
    const modal = document.body.createDiv();
    modal.addClasses = names => modal.classList.add(...names);
    vi.spyOn(MobileModal.prototype, 'open').mockImplementation(function (this: MobileModal) {
        Object.assign(this, {modalEl: modal, contentEl: modal.createDiv(), setTitle: () => {}, close: () => this.onClose()});
        this.onOpen();
    });
    return modal;
}

async function pickScreenshot({app, file}: ReturnType<typeof fixture>) {
    const modal = mountPicker();
    const choice = chooseScreenshots(app, 'Screenshots', Promise.resolve(['first', 'second']), file);
    expect(modal.textContent).toContain('Save in ' + file.parent!.path + '/Screenshots');
    const use = modal.querySelector<HTMLButtonElement>('button.mod-cta')!;
    expect(use.disabled).toBe(true);
    await vi.waitFor(() => expect(modal.querySelector('[data-id="second"]')).toBeTruthy());
    modal.querySelector<HTMLButtonElement>('[data-id="second"]')!.click();
    expect(use.textContent).toBe('Use 1 screenshot');
    use.click();
    const ids = await choice;
    expect(ids).toEqual(['second']);
    return ids!;
}

it.each(['banner:credit: Mine', 'banner: old.jpg # my credit', '"banner": old.jpg # quoted'])
('the rendered still choice preserves cover and %s and appends only the selected embed', async field => {
    const f = fixture('game', '## Screenshots\n![[first.jpg]]\n\n# Review archive\nPersonal.\n', true);
    const before = f.before.replace('Rating: A', field + '\r\nCover: "Art/Poster.jpg" # chosen\r\ndisplay_cover: mine.jpg\r\nRating: A');
    f.texts.set(f.path, before);
    const ids = await pickScreenshot(f);
    expect(f.writes).toEqual([]);
    expect(f.createBinary).not.toHaveBeenCalled();
    await saveScreenshots(f.app, f.edits, f.file, ids, async () => bytes());
    const after = f.texts.get(f.path)!;
    expect(f.made.map(image => image.path)).toEqual([f.folder + '/' + f.name]);
    expect(splitMediaFrontmatter(after).fm).toEqual(splitMediaFrontmatter(before).fm);
    expect(after).toBe(before.replace('![[first.jpg]]', '![[first.jpg]]\r\n![[' + f.folder + '/' + f.name + ']]'));
    expect(splitMediaFrontmatter(after).body).toBe(splitMediaFrontmatter(before).body
        .replace('![[first.jpg]]', '![[first.jpg]]\r\n![[' + f.folder + '/' + f.name + ']]'));
    expect(f.notice).toHaveBeenCalledOnce();
    await f.notice.mock.calls[0][1]!();
    expect(f.texts.get(f.path)).toBe(before);
    expect(f.images.size).toBe(0);
});

it('preserves both fenced list examples when inserting a screenshot and on Undo', async () => {
    const examples = '## Screenshots\n\n- ```markdown\n  ## Review\n  ```\n\n- ```markdown\n  Example\n  ```';
    const review = '\n\n## Review\nPersonal review.\n';
    const f = fixture('game', examples + review, true);
    const ids = await pickScreenshot(f);
    await saveScreenshots(f.app, f.edits, f.file, ids, async () => bytes());
    const expected = (examples + '\n![[' + f.folder + '/' + f.name + ']]' + review).replaceAll('\n', '\r\n');
    expect(f.texts.get(f.path)).toContain(expected);
    await f.notice.mock.calls[0][1]!();
    expect(f.texts.get(f.path)).toBe(f.before);
    expect(f.images.size).toBe(0);
});

it('refuses a list-contained Screenshots example before it can download a still', async () => {
    const f = fixture('game', '- ~~~md\n  ## Screenshots\n  ~~~\n'), download = vi.fn(async () => bytes());
    const ids = await pickScreenshot(f);
    await expect(saveScreenshots(f.app, f.edits, f.file, ids, download)).rejects.toThrow(/Screenshots/u);
    expect(f.texts.get(f.path)).toBe(f.before);
    expect(download).not.toHaveBeenCalled();
    expect(f.createBinary).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
});

it('refuses a fenced Screenshots example inside Review before downloading the rendered choice', async () => {
    const f = fixture('game'), download = vi.fn(async () => bytes());
    const before = f.before.replace('My own words.', '~~~md\n## Screenshots\n![[example.jpg]]\n~~~\nMy own words.');
    f.texts.set(f.path, before);
    const ids = await pickScreenshot(f);
    await expect(saveScreenshots(f.app, f.edits, f.file, ids, download)).rejects.toThrow(/Screenshots/u);
    expect(f.texts.get(f.path)).toBe(before);
    expect(download).not.toHaveBeenCalled();
    expect(f.createBinary).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
    expect(f.notice).not.toHaveBeenCalled();
});

it('keeps a newer header choice made while the chooser is open and blocks blind retry', async () => {
    const f = fixture('movie'), modal = mountPicker();
    const fetch = vi.fn(async () => bytes());
    const result = chooseArt(f.app, f.file, 'movie', 'poster', {load: async () => [option], fetch}, f.edits, {returnUndo: true});
    const tile = () => modal.querySelector<HTMLButtonElement>('button[data-id]')!;
    await vi.waitFor(() => expect(tile()).toBeTruthy());
    const newer = f.before.replace('tmdb_id: 5', 'tmdb_id: 9\ndisplay_cover: Newer.jpg');
    f.texts.set(f.path, newer);
    tile().click();
    const save = modal.querySelector<HTMLButtonElement>('button.mod-cta')!;
    save.click();
    await vi.waitFor(() => expect(!save.isConnected || !!modal.querySelector('.library-art-error')?.textContent).toBe(true));
    expect(f.texts.get(f.path)).toBe(newer);
    expect(modal.querySelector('.library-art-error')?.textContent).toMatch(/reopen/iu);
    expect(save.disabled).toBe(true); expect(tile().disabled).toBe(true);
    expect(fetch).not.toHaveBeenCalled(); expect(f.createBinary).not.toHaveBeenCalled();
    modal.querySelector<HTMLButtonElement>('.modal-button-container button:not(.mod-cta)')!.click();
    await expect(result).resolves.toBeNull();
});

describe.each(['movie', 'game'] as const)('direct %s attachment Undo ownership', medium => {
    it.each(['lost reply', 'unreadable restore', 'new personal prose'] as const)(
        'keeps the binary and retires direct Undo after %s, even if the saved bytes return', async fault => {
            const f = fixture(medium, '', true), undo = await f.save(), [image] = f.made;
            const saved = f.texts.get(f.path)!;
            if (medium === 'game') expect(saved).toBe(gamePostimage(f.before, f.made));
            else expect(saved).toContain(image.path);
            const changed = f.before + 'My later paragraph.  \r\n';
            const restore = vi.fn(async (file: Parameters<typeof f.process>[0], transform: Parameters<typeof f.process>[1]) => {
                const result = await f.process(file, transform);
                if (fault === 'lost reply') throw Error('lost direct Undo acknowledgement');
                if (fault === 'unreadable restore') f.read.mockRejectedValueOnce(Error('restore temporarily unreadable'));
                if (fault === 'new personal prose') f.texts.set(f.path, changed);
                return result;
            });
            f.raw.vault.process = restore;
            await inspection(undo(), f.path, image.path);
            expect(restore).toHaveBeenCalledOnce();
            expect(f.texts.get(f.path)).toBe(fault === 'new personal prose' ? changed : f.before);
            expect(f.files.get(image.path)).toBe(image);
            expect(f.images.get(image)).toEqual(bytes());
            expect(f.trashFile).not.toHaveBeenCalled();

            // A later independent edit can restore the exact saved note. It does not revive this control.
            f.raw.vault.process = vi.fn(f.process);
            f.texts.set(f.path, saved);
            await inspection(undo(), f.path, image.path);
            expect(f.raw.vault.process).not.toHaveBeenCalled();
            expect(f.writes.filter(write => write.operation === 'process').map(write => write.content)).toEqual([saved, f.before]);
            expect(f.texts.get(f.path)).toBe(saved);
            expect(f.files.get(image.path)).toBe(image);
            expect(f.images.get(image)).toEqual(bytes());
            expect(f.trashFile).not.toHaveBeenCalled();
            expect(f.allFiles).not.toHaveBeenCalled();
            expect(f.read.mock.calls.every(([path]) => path === f.path)).toBe(true);
        });

    it('refuses an old attachment Undo after a newer writer republishes the same note bytes', async () => {
        const f = fixture(medium, '', true), undo = await f.save(), [image] = f.made;
        const saved = f.texts.get(f.path)!, interim = saved + 'Personal edit.  \r\n';
        const newer = new ProductionEdits(f.app, () => {});
        await newer.replace([{file: f.file, before: saved, after: interim}], 'Edit prose', undefined, {exactText: true});
        const undoNewer = await newer.replace([{file: f.file, before: interim, after: saved}], 'Edit prose again', undefined, {exactText: true});
        const writes = () => f.writes.filter(write => write.operation === 'process').map(write => write.content);
        await inspection(undo(), f.path, image.path);
        expect(writes()).toEqual([saved, interim, saved]);
        expect(f.texts.get(f.path)).toBe(saved);
        expect(f.files.get(image.path)).toBe(image);
        await undoNewer();
        expect(writes()).toEqual([saved, interim, saved, interim]);
        expect(f.texts.get(f.path)).toBe(interim);
        expect(f.images.get(image)).toEqual(bytes());
        expect(f.trashFile).not.toHaveBeenCalled();
    });
});

it('direct two-still Undo restores exact note bytes before either confirmed image is removed', async () => {
    const f = fixture('game', '', true), undo = await f.save(undefined, 2);
    const saved = f.texts.get(f.path)!;
    expect(f.made).toHaveLength(2);
    expect(saved).toBe(gamePostimage(f.before, f.made));
    const atTrash: string[] = [];
    f.trashFile.mockImplementation(async target => {
        atTrash.push(f.texts.get(f.path)!);
        await f.trash(target);
    });
    await undo();
    expect(atTrash).toEqual([f.before, f.before]);
    expect(f.trashFile.mock.calls.map(([target]) => target.path).sort()).toEqual(f.made.map(image => image.path).sort());
    expect(f.writes.filter(write => write.operation === 'process').map(write => write.content)).toEqual([saved, f.before]);
    expect(f.texts.get(f.path)).toBe(f.before);
    expect(f.images.size).toBe(0);
    expect(f.made.every(image => !f.files.has(image.path))).toBe(true);
});

describe.each(['movie', 'game'] as const)('paired %s restore with an earlier receipt', medium => {
    it.each(['Undo', 'rollback'])('hands back the earlier edit without authorizing image cleanup on a lost %s reply', async stage => {
        const f = fixture(medium, '', true), earlier = f.before + 'Previous paragraph.\n';
        f.texts.set(f.path, earlier);
        const writer = new ProductionEdits(f.app, () => {});
        const undoEarlier = await writer.replace([{file: f.file, before: earlier, after: f.before}], 'Update prose', undefined, {exactText: true});
        const undo = stage === 'Undo' ? await f.save() : null;
        let attempts = 0;
        f.raw.vault.process = async (file, transform) => {
            attempts++;
            await f.process(file, transform);
            throw Error('reply lost after exact write');
        };
        await inspection(undo ? undo() : f.save(), f.path, f.folder + '/' + f.name);
        expect(attempts).toBe(undo ? 1 : 2);
        expect(f.texts.get(f.path)).toBe(f.before);
        f.raw.vault.process = f.process;
        await undoEarlier();
        expect(f.texts.get(f.path)).toBe(earlier);
        expect(f.files.get(f.made[0].path)).toBe(f.made[0]);
        expect(f.images.get(f.made[0])).toEqual(bytes());
        expect(f.trashFile).not.toHaveBeenCalled();
    });
});

it('places a rendered screenshot choice in its empty slot and restores it and the attachment on Undo', async () => {
    const f = fixture('game', '\n<!-- folio-slot:screenshots -->\n\n<!-- /folio-slot:screenshots -->\n\n## Credits\nPersonal.\n', true);
    const ids = await pickScreenshot(f);
    await saveScreenshots(f.app, f.edits, f.file, ids, async () => bytes());
    const close = '<!-- /folio-slot:screenshots -->';
    expect(f.texts.get(f.path)).toBe(f.before.replace(close, '## Screenshots\r\n\r\n![[' + f.folder + '/' + f.name + ']]\r\n\r\n' + close));
    expect(f.images.size).toBe(1);
    await f.notice.mock.calls[0][1]!();
    expect(f.texts.get(f.path)).toBe(f.before);
    expect(f.images.size).toBe(0);
});

it('refuses conflicting screenshot placement before fetching or creating an attachment', async () => {
    const f = fixture('game', '\n<!-- folio-slot:screenshots -->\n\n<!-- /folio-slot:screenshots -->\n\n## Screenshots\n');
    const download = vi.fn(async () => bytes());
    await expect(saveScreenshots(f.app, f.edits, f.file, ['test'], download)).rejects.toThrow(/Screenshots/u);
    expect(download).not.toHaveBeenCalled();
    expect(f.createBinary).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
    expect(f.texts.get(f.path)).toBe(f.before);
});

describe('Game screenshot admission', () => {
    it.each(['Library/Video Games', 'Library/Custom Games'])('pins the exact image despite a closer namesake in %s', async root => {
        const f = fixture('game', '', false, root);
        const closer = f.addFile(root + '/' + f.name, 'Mine');
        const resolve = vi.spyOn(f.raw.metadataCache, 'getFirstLinkpathDest').mockImplementation(link =>
            link === f.name ? closer : f.made.find(image => image.path === link) ?? null);
        const undo = await f.save();
        expect(f.texts.get(f.path)).toBe(gamePostimage(f.before, f.made, root + '/Screenshots'));
        expect(resolve).toHaveBeenCalledWith(f.made[0].path, f.path);
        await undo();
        expect(f.texts.get(f.path)).toBe(f.before);
        expect(f.texts.get(closer.path)).toBe('Mine');
    });
    it('keeps the existing write restriction outside Library and removes staged images', async () => {
        const f = fixture('game', '', false, 'Shelf/Custom Games');
        await expect(f.save()).rejects.toThrow(/not a Library media note/u);
        expect(f.texts.get(f.path)).toBe(f.before);
        expect(f.images.size).toBe(0);
        expect(f.notice).not.toHaveBeenCalled();
    });
    it.each(['before write', 'inside transform'])('cleans up when resolution changes %s', async stage => {
        const f = fixture('game');
        const interfere = () => {f.raw.metadataCache.getFirstLinkpathDest = () => f.note;};
        if (stage === 'before write') interfere();
        else f.raw.vault.process = async (file, transform) => {interfere(); return f.process(file, transform);};
        await expect(f.save()).rejects.toThrow();
        expect(f.texts.get(f.path)).toBe(f.before);
        expect(f.images.size).toBe(0);
        expect(f.notice).not.toHaveBeenCalled();
    });
    it('rolls back only the first new image when the second download is truncated', async () => {
        const f = fixture('game', '## Screenshots\n![[old.jpg]]\n');
        const old = f.addFile('Library/Video Games/old.jpg', 'Original');
        let count = 0;
        await expect(f.save(async () => count++ ? bytes().slice(0, -2) : bytes(), 2)).rejects.toThrow(/invalid screenshot/u);
        expect(f.createBinary).toHaveBeenCalledOnce();
        expect(f.images.size).toBe(0);
        expect(f.texts.get(f.path)).toBe(f.before);
        expect(f.texts.get(old.path)).toBe('Original');
        expect(f.notice).not.toHaveBeenCalled();
    });
    it.each(['error page', 'truncated', 'decode failure', 'zero width'])('rejects %s before creating the attachment', async stage => {
        const decode = vi.fn(async () => {if (stage === 'decode failure') throw Error('bad image');});
        vi.stubGlobal('Image', class {naturalWidth = stage === 'zero width' ? 0 : 2; naturalHeight = 1; decode = decode;});
        const data = stage === 'error page' ? new TextEncoder().encode('<html>Oops</html>').buffer :
            stage === 'truncated' ? bytes().slice(0, -2) : bytes();
        const f = fixture('game');
        await expect(f.save(async () => data)).rejects.toThrow();
        expect(f.createBinary).not.toHaveBeenCalled();
        expect(f.texts.get(f.path)).toBe(f.before);
        expect(f.notice).not.toHaveBeenCalled();
        if (stage === 'decode failure' || stage === 'zero width') {
            expect(decode).toHaveBeenCalledOnce();
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test');
        }
    });
});

it.each([
    [ART_FOLDER, 'é'.repeat(126) + '.jpg'],
    [STILLS_FOLDER, '../still.jpg'],
    [ART_FOLDER + '/', 'image.jpg'],
])('rejects invalid attachment destinations before any creation (%#)', async (directory, name) => {
    const f = fixture('movie'), createFolder = vi.spyOn(f.app.vault, 'createFolder');
    const batch = new AttachmentBatch(await captureAttachmentNote(f.app, f.file), directory);
    await expect(batch.create(bytes(), () => name)).rejects.toThrow();
    expect(createFolder).not.toHaveBeenCalled();
    expect(f.createBinary).not.toHaveBeenCalled();
    expect(f.texts.get(f.path)).toBe(f.before);
});
