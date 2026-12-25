import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {createStandardFolders, previewStandardFolders} from '../src/setup-standard-folders';
import {setupPreference} from '../src/setup-preference';
import {mountLibrarySetup} from '../src/library-setup';
import {hubMarkdown} from '../src/hub-markdown';
import {MEDIA_LIBRARIES} from '../src/library-nav';
import {openSetupMetadata} from '../src/setup-metadata';
import {createSetupPages, previewSetupPages, type SetupPage} from '../src/setup-pages';

vi.mock('../src/setup-standard-folders', () => ({createStandardFolders: vi.fn(), previewStandardFolders: vi.fn()}));
vi.mock('../src/setup-preference', () => ({setupPreference: vi.fn()}));
vi.mock('../src/setup-metadata', () => ({openSetupMetadata: vi.fn()}));
vi.mock('../src/setup-pages', () => ({previewSetupPages: vi.fn(), createSetupPages: vi.fn()}));

installObsidianDom();
const proto = HTMLDialogElement.prototype;
const original = Object.getOwnPropertyDescriptors(proto);
const fixtures: Array<() => void> = [];
function pendingWrite() {
    let resolve!: (value: SetupPage[]) => void;
    const promise = new Promise<SetupPage[]>(done => {resolve = done;});
    return {resolve, promise};
}
const available = (): SetupPage[] => MEDIA_LIBRARIES.map(({path}) => ({path, status: 'ready'}));
beforeEach(() => {
    Object.defineProperties(proto, {
        showModal: {configurable: true, value(this: HTMLDialogElement) {this.open = true;}},
        close: {configurable: true, value(this: HTMLDialogElement) {this.open = false;}},
    });
    vi.mocked(previewSetupPages).mockResolvedValue(available());
    vi.mocked(openSetupMetadata).mockReturnValue(vi.fn());
});
afterEach(() => {
    fixtures.splice(0).forEach(dispose => dispose());
    document.body.replaceChildren();
    vi.resetAllMocks();
    for (const key of ['showModal', 'close'] as const) {
        if (original[key]) Object.defineProperty(proto, key, original[key]!);
        else Reflect.deleteProperty(proto, key);
    }
});

function setup(first = false, missing?: 'movie', quick = false, modalOnly = false) {
    const f = createMockApp();
    const folder = new TFolder('Library/Movies');
    f.files.set(folder.path, folder);
    Object.assign(f.app.vault, {
        configDir: '.obsidian', getAllLoadedFiles: () => [...f.files.values()],
        getAllFolders: () => [folder], getFolderByPath: (path: string) => path === folder.path ? folder : null,
    });
    const activeTab = {containerEl: document.body.createDiv()};
    if (modalOnly) activeTab.containerEl.remove();
    const setting = {activeTab, modalEl: document.body.createDiv(), close: vi.fn(), containerEl: document.createElement('div')};
    const mediaCommands = {canRun: vi.fn(() => true), run: vi.fn(async () => {})};
    if (quick) {
        Object.assign(f.app.vault, {getRoot: () => new TFolder('/'), adapter: {exists: async () => false}});
        Object.assign(f.app, {setting});
    }
    const release = vi.fn(), saveMediaFolders = vi.fn().mockResolvedValue({kind: 'saved'});
    const dispose = mountLibrarySetup(document.body, {app: f.app, readMediaFolders: vi.fn(), saveMediaFolders, mediaCommands: mediaCommands as unknown as import('../src/media-commands').MediaCommandController}, () => true, release, missing, first);
    fixtures.push(dispose);
    return {...f, setting, mediaCommands, release, saveMediaFolders, dispose, dialog: document.querySelector<HTMLDialogElement>('.library-setup')!};
}
function find(name: string) {
    return [...document.querySelectorAll('button')].find(el => (el.querySelector('.fd-row__title') ?? el).textContent === name);
}
const click = (name: string) => find(name)!.click();
const folderReady = () => vi.waitFor(() => expect(find('Save folders')?.disabled).toBe(false));
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.library-page-row input')];

it.each(['Start a library', 'Use existing notes'])('advances %s only after successful Save folders', async intent => {
    const f = setup();
    click(intent);
    await folderReady();
    click('Cancel');
    expect(document.activeElement).toBe(find(intent));
    expect(openSetupMetadata).not.toHaveBeenCalled();
    click(intent);
    await folderReady();
    f.saveMediaFolders.mockResolvedValueOnce({kind: 'failed'});
    click('Save folders');
    await folderReady();
    expect(openSetupMetadata).not.toHaveBeenCalled();
    click('Save folders');
    await vi.waitFor(() => expect(openSetupMetadata).toHaveBeenCalledOnce());
    const [, , active, saved, complete] = vi.mocked(openSetupMetadata).mock.calls[0];
    expect(saved && active()).toBe(true);
    expect(f.dialog.open).toBe(false);
    f.dialog.dispatchEvent(new Event('close'));
    complete('pages');
    f.dialog.dispatchEvent(new Event('close'));
    expect(active()).toBe(false);
    expect(f.dialog.open).toBe(true);
    expect(f.release).not.toHaveBeenCalled();
    click('Skip pages');
    click('Done');
    expect(f.release).toHaveBeenCalledOnce();
    expect(createSetupPages).not.toHaveBeenCalled();
});

it('returns to Add after a targeted reconnect', async () => {
    const f = setup(false, 'movie');
    click('Use existing notes');
    await folderReady();
    click('Save folders');
    await vi.waitFor(() => expect(f.release).toHaveBeenCalledOnce());
    expect(openSetupMetadata).not.toHaveBeenCalled();
});

it('keeps deferral on first enable only, returns from metadata and dismisses with Escape or close', () => {
    const first = setup(true);
    expect(first.dialog.textContent).toContain('To return, run Library: Set up collections from the command palette.');
    click('Not now');
    expect(first.release).toHaveBeenCalledOnce();
    const f = setup();
    expect(find('Not now')).toBeUndefined();
    click('Metadata services');
    const [, , , saved, complete] = vi.mocked(openSetupMetadata).mock.calls[0];
    expect(saved).toBe(false);
    complete('back');
    expect(document.activeElement).toBe(find('Metadata services'));
    f.dialog.dispatchEvent(new Event('cancel', {cancelable: true}));
    expect(f.release).toHaveBeenCalledOnce();
    const again = setup();
    again.dialog.querySelector<HTMLButtonElement>('[aria-label=Close]')!.click();
    expect(again.release).toHaveBeenCalledOnce();
});

it('selects eligible pages only, locks pending actions and rechecks unresolved paths', async () => {
    const f = setup();
    const pages = available();
    pages[0].status = 'existing';
    pages[1].status = 'blocked';
    pages[1].message = 'Path occupied';
    vi.mocked(previewSetupPages).mockResolvedValue(pages);
    const pending = pendingWrite();
    vi.mocked(createSetupPages).mockReturnValue(pending.promise);
    click('Home and collection pages');
    await vi.waitFor(() => expect(boxes()).toHaveLength(3));
    expect(f.dialog.textContent).toContain('Path occupied');
    click('Select all');
    expect(boxes().every(box => box.checked)).toBe(true);
    click('Deselect all');
    expect(find('Create pages')?.disabled).toBe(true);
    click('Select all');
    click('Create 3 pages');
    expect(vi.mocked(createSetupPages).mock.calls[0][1]).toEqual(pages.slice(2).map(page => page.path));
    f.dialog.dispatchEvent(new Event('cancel', {cancelable: true}));
    expect(f.dialog.open).toBe(true);
    expect([...f.dialog.querySelectorAll('button')].filter(el => !el.closest('[hidden]')).every(el => el.disabled)).toBe(true);
    pending.resolve([{...pages[2], status: 'created'}, {...pages[3], status: 'failed', message: 'Check folder'}, {...pages[4], status: 'existing'}]);
    await vi.waitFor(() => expect(f.dialog.textContent).toContain('Check folder'));
    expect(boxes()).toHaveLength(0);
    expect(f.opened).toEqual([]);
    pages[2].status = pages[4].status = 'existing';
    click('Check again');
    await vi.waitFor(() => expect(boxes()).toHaveLength(1));
    expect(boxes()[0].checked).toBe(false);
    click('Back to setup');
    expect(document.activeElement).toBe(find('Home and collection pages'));
    click('Home and collection pages');
    await vi.waitFor(() => expect(boxes()).toHaveLength(1));
    click('Done');
    expect(f.release).toHaveBeenCalledOnce();
});

it('invalidates a pending write on disposal while leaving the plugin receipt alive', async () => {
    const f = setup();
    const pending = pendingWrite();
    vi.mocked(createSetupPages).mockReturnValue(pending.promise);
    click('Home and collection pages');
    await vi.waitFor(() => expect(boxes()).toHaveLength(5));
    boxes()[0].click();
    click('Create 1 page');
    const [, , active, receiptActive] = vi.mocked(createSetupPages).mock.calls[0];
    f.dispose();
    expect(active()).toBe(false);
    expect(receiptActive()).toBe(true);
    pending.resolve([]);
    await pending.promise;
    expect(f.dialog.isConnected).toBe(false);
});

it('keeps a moved creation out of Open and retry through a refresh and Back', async () => {
    setup();
    const warning = 'Page created, then moved or replaced.';
    vi.mocked(createSetupPages).mockResolvedValue([{...available()[0], status: 'changed', message: warning}]);
    click('Home and collection pages');
    await vi.waitFor(() => expect(boxes()).toHaveLength(5));
    boxes()[0].click();
    click('Create 1 page');
    await vi.waitFor(() => expect(document.body.textContent).toContain(warning));
    click('Choose more pages');
    await vi.waitFor(() => expect(boxes()).toHaveLength(4));
    click('Back to setup');
    click('Home and collection pages');
    await vi.waitFor(() => expect(boxes()).toHaveLength(4));
    const home = document.querySelector('.library-page-row')!;
    expect(home.textContent).toContain(warning);
    expect(home.querySelector('button, input')).toBeNull();
});

it('shows the result and Undo first and previews only missing choices before another confirmation', async () => {
    const f = setup();
    const pages = available();
    vi.mocked(createSetupPages).mockResolvedValue([{...pages[0], status: 'created'}]);
    click('Home and collection pages');
    await vi.waitFor(() => expect(boxes()).toHaveLength(5));
    const panel = f.dialog.querySelector('.library-setup-panel')!;
    expect(panel.querySelector('.library-page-toolbar')?.textContent).toBe('0 of 5 selectedSelect all');
    expect(find('Create pages')?.disabled).toBe(true);
    boxes()[0].click();
    click('Create 1 page');
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('1 page created.'));
    expect(panel.querySelector('p')?.hidden).toBe(true);
    expect(panel.querySelector('.library-page-undo')?.textContent).toContain('Recent changes');
    expect(find('Done')?.classList.contains('fd-btn--primary')).toBe(true);
    expect(find('Check again')).toBeUndefined();
    pages[0].status = 'existing';
    vi.mocked(previewSetupPages).mockResolvedValue(pages);
    click('Choose more pages');
    await vi.waitFor(() => expect(boxes()).toHaveLength(4));
    expect(find('Done')?.classList.contains('fd-btn--primary')).toBe(false);
    expect(find('Create pages')?.disabled).toBe(true);
    expect(createSetupPages).toHaveBeenCalledOnce();
});

it('explains when all five pages exist and offers only opening them', async () => {
    const f = setup();
    vi.mocked(previewSetupPages).mockResolvedValue(available().map(page => ({...page, status: 'existing'})));
    click('Home and collection pages');
    await vi.waitFor(() => expect(f.dialog.textContent).toContain('All five pages already exist.'));
    expect(f.dialog.querySelectorAll('.library-page-row button')).toHaveLength(5);
    expect(find('Create pages')).toBeUndefined();
    expect(find('Check again')).toBeUndefined();
    expect(boxes()).toHaveLength(0);
});

function preferences(markdownOnlyNewNotes = false, downloadNewPosters = false) {
    const values = {markdownOnlyNewNotes, downloadNewPosters};
    return {values, save: vi.fn(async (patch: Partial<typeof values>) => {Object.assign(values, patch);})};
}

async function quickSetup(first = true, value = false, modalOnly = false) {
    const preview = {choices: MEDIA_LIBRARIES.flatMap(({medium, path}) => medium ? [{medium, path: path.slice(0, path.lastIndexOf('/'))}] : []), createParent: true};
    vi.mocked(previewStandardFolders).mockResolvedValue(preview);
    vi.mocked(createStandardFolders).mockResolvedValue({saved: true, created: [], message: 'Saved'});
    const pref = preferences(value);
    vi.mocked(setupPreference).mockReturnValue(pref);
    const f = setup(first, undefined, true, modalOnly);
    await vi.waitFor(() => expect(find('Set up 4 collections')).toBeDefined());
    return {...f, pref, preview};
}

const posterBox = () => [...document.querySelectorAll<HTMLLabelElement>('label')]
    .find(label => label.querySelector('strong')?.textContent === 'Download posters for new titles')!;

it.each(['new', 'existing'] as const)('offers an opt-in for %s collections without saving it on dismissal', async mode => {
    const pref = preferences();
    vi.mocked(setupPreference).mockReturnValue(pref);
    const f = mode === 'new' ? await quickSetup() : setup(true);
    const label = posterBox(), box = label.querySelector('input')!;
    expect(label.closest('[hidden]')).toBeNull();
    expect(label.textContent).toContain('links to the online poster or cover');
    expect(label.textContent).toContain('Artwork folder beside the note');
    expect(label.textContent).toContain('run Library: Page actions… and choose Download current poster');
    expect(box.checked).toBe(false);
    box.click();
    click('Not now');
    expect('pref' in f ? (f.pref as typeof pref).save : pref.save).not.toHaveBeenCalled();
    expect(f.saveMediaFolders).not.toHaveBeenCalled();
    expect(createStandardFolders).not.toHaveBeenCalled();
});

it('saves the poster choice for Books-only setup without visiting the key screen', async () => {
    const f = await quickSetup();
    click('Deselect all');
    boxes()[2].click();
    posterBox().querySelector('input')!.click();
    expect(f.pref.save).not.toHaveBeenCalled();
    click('Set up 1 collection');
    await vi.waitFor(() => expect(f.pref.save).toHaveBeenCalledExactlyOnceWith({downloadNewPosters:true}));
    expect(createStandardFolders).toHaveBeenCalledOnce();
    expect(openSetupMetadata).not.toHaveBeenCalled();
});

it('saves only the poster choice after an existing folder selection is confirmed', async () => {
    const pref = preferences();
    vi.mocked(setupPreference).mockReturnValue(pref);
    const f = setup(true);
    posterBox().querySelector('input')!.click();
    click('Use existing notes');
    await folderReady();
    click('Save folders');
    await vi.waitFor(() => expect(pref.save).toHaveBeenCalledExactlyOnceWith({downloadNewPosters: true}));
    expect(f.saveMediaFolders).toHaveBeenCalledOnce();
});

it.each([true, false])('offers all standard paths before any write, first=%s', async first => {
    const f = await quickSetup(first);
    expect(boxes().slice(0, 4).every(box => box.checked)).toBe(true);
    for (const choice of f.preview.choices) expect(f.dialog.textContent).toContain(choice.path);
    click('Deselect all');
    expect(find('Set up collections')?.disabled).toBe(true);
    click('Select all');
    boxes()[4].click();
    click('Not now');
    expect(f.pref.save).not.toHaveBeenCalled();
    expect(f.setting.close).not.toHaveBeenCalled();
    expect(createStandardFolders).not.toHaveBeenCalled();
    expect(f.release).toHaveBeenCalledOnce();
});

it('saves the selected folders once and returns from metadata to management', async () => {
    const f = await quickSetup();
    boxes()[0].click();
    boxes()[1].click();
    const save = find('Set up 2 collections')!;
    save.click();
    save.click();
    await vi.waitFor(() => expect(openSetupMetadata).toHaveBeenCalledOnce());
    expect(createStandardFolders).toHaveBeenCalledOnce();
    expect(vi.mocked(createStandardFolders).mock.calls[0][2]).toEqual(['book', 'game']);
    const metadata = vi.mocked(openSetupMetadata).mock.calls[0];
    expect(metadata[5]).toEqual(['book', 'game']);
    metadata[4]('back');
    expect(find('Start a library')).toBeDefined();
    expect(find('Set up 2 collections')).toBeUndefined();
    expect(f.pref.save).not.toHaveBeenCalled();
});

it.each([true, false])('skips keys and pages for Markdown books and closes only the original settings tab, same=%s', async same => {
    const f = await quickSetup();
    click('Deselect all');
    boxes()[2].click();
    boxes()[4].click();
    click('Set up 1 collection');
    await vi.waitFor(() => expect(find('Add book')).toBeDefined());
    expect(f.pref.save).toHaveBeenCalledWith({markdownOnlyNewNotes: true});
    expect(openSetupMetadata).not.toHaveBeenCalled();
    expect(previewSetupPages).not.toHaveBeenCalled();
    if (!same) f.setting.activeTab = {containerEl: document.body.createDiv()};
    click('Add book');
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.setting.close).toHaveBeenCalledTimes(same ? 1 : 0);
    expect(f.mediaCommands.run).toHaveBeenCalledWith('add-book');
});

it('keeps partial folders visible and offers review without repeating creation', async () => {
    const f = await quickSetup();
    vi.mocked(createStandardFolders).mockResolvedValue({saved: false, created: ['Library'], message: 'Created Library. Review your folders.'});
    boxes()[4].click();
    click('Set up 4 collections');
    await vi.waitFor(() => expect(f.dialog.textContent).toContain('Created Library. Review your folders.'));
    expect(find('Set up 4 collections')).toBeUndefined();
    expect(f.pref.save).not.toHaveBeenCalled();
    click('Use existing notes');
    await folderReady();
    click('Cancel');
    expect(createStandardFolders).toHaveBeenCalledOnce();
});

it('refuses automatic advancement on an unconfirmed preference after folders saved', async () => {
    const f = await quickSetup(true, true);
    expect(boxes()[4].checked).toBe(true);
    f.pref.save.mockRejectedValue(new Error('conflict'));
    boxes()[4].click();
    click('Set up 4 collections');
    await vi.waitFor(() => expect(f.dialog.textContent).toContain('Couldn’t confirm your choices for new titles'));
    expect(openSetupMetadata).not.toHaveBeenCalled();
    expect(createStandardFolders).toHaveBeenCalledOnce();
});

it('routes custom selection through the existing preview and save without creating standard folders', async () => {
    const f = await quickSetup();
    const custom = find('Use existing or custom folders…')!;
    expect(f.dialog.querySelector('.library-collections > p')?.textContent).toBe('Choose your collections. Library will create the Library folder and the folders you select.');
    expect(custom.previousElementSibling?.classList.contains('fd-card')).toBe(true);
    expect(custom.querySelector('.fd-icon')).toBeTruthy();
    custom.click();
    await folderReady();
    click('Cancel');
    expect(document.activeElement).toBe(find('Use existing or custom folders…'));
    click('Use existing or custom folders…');
    await folderReady();
    click('Save folders');
    await vi.waitFor(() => expect(openSetupMetadata).toHaveBeenCalledOnce());
    expect(vi.mocked(openSetupMetadata).mock.calls[0][5]).toEqual(['movie']);
    expect(f.saveMediaFolders).toHaveBeenCalledOnce();
    expect(createStandardFolders).not.toHaveBeenCalled();
});

it('releases the setup owner on Settings pagehide without closing Settings or continuing a metadata handoff', async () => {
    const f = await quickSetup();
    click('Set up 4 collections');
    await vi.waitFor(() => expect(openSetupMetadata).toHaveBeenCalledOnce());
    const [, , active, , finish] = vi.mocked(openSetupMetadata).mock.calls[0];
    expect(active()).toBe(true);
    window.dispatchEvent(new Event('pagehide'));
    expect(active()).toBe(false);
    finish('pages');
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.dialog.isConnected).toBe(false);
    expect(f.setting.close).not.toHaveBeenCalled();
    expect(previewSetupPages).not.toHaveBeenCalled();
});

it('closes the original modal-only Settings owner on explicit Open', async () => {
    const f = await quickSetup(true, false, true);
    const pages = available();
    pages[0].status = 'existing';
    f.addFile(pages[0].path, hubMarkdown('Library', undefined, []));
    vi.mocked(previewSetupPages).mockResolvedValue(pages);
    click('Deselect all');
    boxes()[2].click();
    click('Set up 1 collection');
    await vi.waitFor(() => expect(find('Open')).toBeDefined());
    expect(f.setting.close).not.toHaveBeenCalled();
    click('Open');
    expect(f.setting.close).toHaveBeenCalledOnce();
    expect(f.release).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(f.opened[0]?.file.path).toBe(pages[0].path));
});
