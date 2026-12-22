import {afterEach, expect, it, vi} from 'vitest';
import {SettingsPanel} from '../src/settings-tab';
import {bindWishlist, watchWishlist, wishlistEnabled} from '../src/wishlist';
import {ButtonComponent, createMockApp, installObsidianDom, Notice, Setting, ToggleComponent} from './obsidian-mock';
import {settingsReloadHarness, settle} from './settings-reload-harness';

const sparse = {
    sorted: {'Example.md': ['keep']}, mediaFolders: {version: 1, paths: {movie: 'Cinema'}},
    productionHeaderChosen: true, productionHeader: true, showMediaTitles: false,
    liveDecorations: {mobile: false}, hideSpoilers: true, extension: {future: [false, 1]},
};
const header = 'Automatic headers and widgets';
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
    for (const dispose of cleanup.splice(0)) await dispose();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    Notice.shown = [];
});

async function setup(initial: Record<string, unknown> | null = sparse) {
    installObsidianDom();
    const h = settingsReloadHarness({}), plugin = h.context, mock = createMockApp();
    const save = vi.fn(() => plugin.mediaFolderSettings.saveOrdinary());
    const containerEl = document.body.createDiv(), panel = new SettingsPanel(mock.app, plugin as never, {containerEl});
    cleanup.push(async () => {
        panel.hide();
        await h.dispose();
        expect(mock.writes).toEqual([]);
    });
    Object.assign(panel, {connections() {}, observations() {}, about() {}});
    const publish = (data: unknown) => {
        h.externalText(JSON.stringify(data));
        vi.spyOn(h.adapter, 'exists').mockResolvedValue(true);
    };
    const initialize = vi.fn(async (data: unknown) => publish(data));
    Object.assign(plugin, {saveSettings: save, settingTab: {containerEl, refresh: () => panel.refresh()}, saveData: initialize});
    const controls = new Map<string, ToggleComponent>();
    vi.spyOn(Setting.prototype, 'addToggle').mockImplementation(function (this: Setting, build) {
        if (this.name === header) this.settingEl.addClass('setting-item');
        const toggle = new ToggleComponent(this.controlEl);
        controls.set(this.name, toggle);
        build(toggle as never);
        return this;
    });
    vi.spyOn(Setting.prototype, 'addButton').mockImplementation(function (this: Setting, build) {
        build(new ButtonComponent(this.controlEl) as never);
        return this;
    });
    if (initial === null) {
        h.missing();
        plugin.loadData.mockResolvedValueOnce(null);
    } else h.externalText(JSON.stringify(initial));
    await h.reload();
    const wait = async () => {
        await Promise.allSettled(save.mock.results.map(result => result.value));
        await settle();
    };
    return {...h, plugin, app: mock.app, containerEl, wait, initialize, publish, click: (name: string) => controls.get(name)!.toggleEl.click(),
        toggle: (name: string) => controls.get(name)!, headerToggle: () => controls.get(header)!.toggleEl, data: () => JSON.parse(h.disk())};
}

it('keeps the exact sparse key set through header off, on and reload', async () => {
    const h = await setup();
    for (const productionHeader of [false, true]) {
        h.click(header);
        await h.wait();
        expect(h.data()).toStrictEqual({...sparse, productionHeader});
        await h.reload();
        expect(h.plugin.settings.productionHeader).toBe(productionHeader);
        expect(h.plugin.settings.showMediaTitles).toBe(false);
        expect(h.plugin.settings).not.toHaveProperty('hideSpoilers');
    }
    expect(h.writes).toHaveLength(2);
});

it('initializes the chosen header pair and keeps collections unassigned on a missing file', async () => {
    const h = await setup(null);
    h.click(header);
    await h.wait();
    expect(h.data()).toStrictEqual({productionHeader: false, productionHeaderChosen: true, mediaFolders: {version: 1}});
    await h.reload();
    expect(h.plugin.settings.productionHeader).toBe(false);
});

it.each(['saved', 'refused', 'lost acknowledgement'])('isolates a first header edit from in-memory drafts (%s)', async outcome => {
    const h = await setup(null), previous = h.disk();
    const original = h.headerToggle();
    h.plugin.settings.hidden = {'Example.md': ['draft']};
    h.plugin.settings.showMediaTitles = false;
    h.plugin.settings.mediaFolders = {version: 1, paths: {book: 'Draft'}};
    if (outcome === 'refused') {
        h.initialize.mockRejectedValueOnce(Error('refused'));
        h.plugin.loadData.mockResolvedValueOnce(null);
    } else if (outcome === 'lost acknowledgement') {
        h.initialize.mockImplementationOnce(async data => {
            h.publish(data);
            throw Error('lost reply');
        });
    }
    h.click(header);
    await h.wait();
    const headerOnly = {productionHeader: false, productionHeaderChosen: true, mediaFolders: {version: 1}};
    expect(h.initialize.mock.calls).toStrictEqual([[headerOnly]]);
    const warnings = () => h.containerEl.querySelectorAll('.library-header-save-warning');
    if (outcome === 'saved') expect(warnings()).toHaveLength(0);
    else {
        await vi.waitFor(() => expect(warnings()).toHaveLength(1));
        const warning = warnings()[0], current = h.headerToggle();
        expect(original.isConnected).toBe(false);
        expect(current.isConnected).toBe(true);
        expect(warning.isConnected).toBe(true);
        expect(current.closest('.setting-item')).not.toBeNull();
        expect(warning.closest('.setting-item')).toBe(current.closest('.setting-item'));
        expect(warning.getAttribute('role')).toBe('alert');
        expect(warning.closest('[hidden],[inert],[aria-hidden=true]')).toBeNull();
        expect(getComputedStyle(warning).display).not.toBe('none');
        expect(getComputedStyle(warning).visibility).not.toBe('hidden');
        expect(warning.textContent).toBe('Library reloaded settings after a save error. Check the page header switch.');
        expect(h.containerEl.textContent).not.toMatch(/refused|lost reply/iu);
    }
    expect(Notice.shown).toEqual([]);
    if (outcome === 'refused') {
        expect(h.disk()).toBe(previous);
        expect(h.plugin.settings.productionHeader).toBe(true);
        h.click(header);
        await h.wait();
        expect(h.initialize.mock.calls).toStrictEqual([[headerOnly], [headerOnly]]);
        expect(warnings()).toHaveLength(0);
        expect(Notice.shown).toEqual([]);
    }
    expect(h.data()).toStrictEqual(headerOnly);
    await h.reload();
    expect(h.plugin.settings.productionHeader).toBe(false);
    expect(h.plugin.settings.hidden).toEqual({});
    expect(h.plugin.settings.mediaFolders).toEqual({version: 1, paths: {}});
});

it('writes only the edited nested key on an ordinary save', async () => {
    const h = await setup({...sparse, cacheMinutes: {extra: 7}});
    h.plugin.settings.cacheMinutes.metadata = 120;
    await h.plugin.saveSettings();
    expect(h.data()).toStrictEqual({...sparse, cacheMinutes: {extra: 7, metadata: 120}});
    await h.reload();
    expect(h.plugin.settings.cacheMinutes.metadata).toBe(120);
});

it('keeps a rejected header change out of an already queued unrelated save', async () => {
    const h = await setup();
    h.rejectBefore.add(1);
    h.click(header);
    const hidden = {'Example.md': ['row']};
    h.plugin.settings.hidden = hidden;
    await h.plugin.saveSettings();
    await h.wait();
    expect(h.writes).toHaveLength(1);
    expect(h.data()).toStrictEqual({...sparse, hidden});
    await h.reload();
    expect(h.plugin.settings.productionHeader).toBe(true);
    expect(h.plugin.settings.hidden).toEqual(hidden);
});

it('resets shortcut order without restoring disabled entries or changing foreign rows', async () => {
    const h = await setup({...sparse, layouts: {movie: [
        {id: 'review', on: true}, {id: 'future', on: false}, {id: 'notes', on: false, detail: 'keep'},
    ], book: [{id: 'notes', on: false}]}});
    h.containerEl.querySelector<HTMLDetailsElement>('details[data-library-disclosure=jump]')!.open = true;
    const reset = [...h.containerEl.querySelectorAll('button')].find(button => button.textContent === 'Reset order')!;
    reset.click();
    await h.wait();
    await h.reload();
    expect(h.writes).toHaveLength(1);
    expect(h.plugin.settings.layouts.movie.slice(0, 3)).toEqual([
        {id: 'quick-note', on: true}, {id: 'notes', on: false}, {id: 'review', on: true},
    ]);
    const movie = h.data().layouts.movie;
    expect(movie[1]).toEqual({id: 'future', on: false});
    expect(movie[2]).toEqual({id: 'notes', on: false, detail: 'keep'});
    expect(h.data()).toStrictEqual({...sparse, layouts: {movie, book: [{id: 'notes', on: false}]}});
});

it('fences the header fallback after lost acknowledgement and failed reload until the next good snapshot', async () => {
    const h = await setup();
    h.rejectAfter.add(1);
    h.plugin.loadData.mockRejectedValueOnce(Error('unavailable'));
    h.click(header);
    await h.wait();
    expect(h.plugin.settings.productionHeader).toBe(true);
    expect(h.data()).toStrictEqual({...sparse, productionHeader: false});
    h.plugin.settings.hoverCards = false;
    await expect(h.plugin.saveSettings()).rejects.toThrow(/settings changed/iu);
    expect(h.writes).toHaveLength(1);
    await h.reload();
    expect(h.plugin.settings.productionHeader).toBe(false);
    h.plugin.settings.hoverCards = false;
    await h.plugin.saveSettings();
    expect(h.data()).toStrictEqual({...sparse, productionHeader: false, hoverCards: false});
});

it('publishes Wishlist only after confirmation and restores the sparse document on disable', async () => {
    const h = await setup(), row = 'Wishlist for books and games';
    const updates: boolean[] = [];
    const unbind = bindWishlist(h.app, () => h.plugin.settings.wishlistEnabled);
    const stop = watchWishlist(h.app, () => updates.push(wishlistEnabled(h.app)));
    cleanup.push(async () => { stop(); unbind(); });
    const pages = vi.fn(() => h.plugin.settings.wishlistEnabled);
    Object.assign(h.plugin, {refreshMediaPages: pages});
    const first = h.toggle(row);
    expect(first.toggleEl.getAttribute('aria-label')).toBe(row);
    expect(first.getValue()).toBe(false);
    h.click(row);
    expect(first.disabled).toBe(true);
    expect(h.plugin.settings.wishlistEnabled).toBe(false);
    expect(pages).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
    await h.wait();
    expect(h.data()).toStrictEqual({...sparse, wishlistEnabled: true});
    expect(pages.mock.results.map(result => result.value)).toEqual([true]);
    expect(updates).toEqual([true]);
    await h.reload();
    expect(h.toggle(row).getValue()).toBe(true);
    first.toggleEl.click();
    await h.wait();
    expect(h.writes).toHaveLength(1);
    h.rejectBefore.add(2);
    h.click(row);
    await h.wait();
    expect(h.toggle(row).getValue()).toBe(true);
    expect(h.plugin.settings.wishlistEnabled).toBe(true);
    expect(h.data()).toStrictEqual({...sparse, wishlistEnabled: true});
    expect(updates).toEqual([true]);
    h.click(row);
    await h.wait();
    expect(h.data()).toStrictEqual(sparse);
    expect(updates).toEqual([true, false]);
    await h.reload();
    expect(h.toggle(row).getValue()).toBe(false);
    expect(h.plugin.settings.wishlistEnabled).toBe(false);
});

it('recovers a confirmed Wishlist change after a lost acknowledgement', async () => {
    const h = await setup(), row = 'Wishlist for books and games';
    h.rejectAfter.add(1);
    h.click(row);
    await h.wait();
    expect(h.writes).toHaveLength(1);
    expect(h.data()).toStrictEqual({...sparse, wishlistEnabled: true});
    expect(h.plugin.settings.wishlistEnabled).toBe(true);
    expect(h.toggle(row).getValue()).toBe(true);
});

it('can opt in to Wishlist before assigning any media folders', async () => {
    const h = await setup(null), row = 'Wishlist for books and games';
    expect(h.toggle(row).getValue()).toBe(false);
    expect(h.initialize).not.toHaveBeenCalled();
    h.click(row);
    await h.wait();
    expect(h.data()).toStrictEqual({wishlistEnabled: true, mediaFolders: {version: 1}});
    await h.reload();
    expect(h.toggle(row).getValue()).toBe(true);
});
