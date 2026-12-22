import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {MarkdownView, type TFile, type WorkspaceLeaf} from 'obsidian';
import {AutoHeader, HAS} from '../src/auto-header';
import {normalizeSettings} from '../src/settings-model';
import {SettingsPanel} from '../src/settings-tab';
import {createMockApp, installObsidianDom, Notice, Setting, ToggleComponent} from './obsidian-mock';
import {deferred, settingsReloadHarness, settle} from './settings-reload-harness';

const live: AutoHeader[] = [];
beforeEach(() => {
    installObsidianDom();
    Notice.shown = [];
});
afterEach(() => {
    for (const header of live.splice(0)) header.unload();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

// The panel and storage/readback are production code. Give the mock Setting its clickable
// Obsidian control and mount a plain title where the full media bridge would draw one.
async function setup(initial: Record<string, unknown> | null = {}) {
    const h = settingsReloadHarness(), plugin = h.context, m = createMockApp();
    const save = vi.fn(() => plugin.mediaFolderSettings.saveOrdinary());
    const initialize = vi.fn(async (data: unknown) => {
        h.externalText(JSON.stringify(data));
        vi.spyOn(h.adapter, 'exists').mockResolvedValue(true);
    });
    Object.assign(plugin, {saveSettings: save, saveData: initialize});
    if (initial === null) {
        h.missing();
        plugin.loadData.mockResolvedValueOnce(null);
    } else {
        h.external({sorted: {'a.md': ['before']}, other: 'keep', ...initial});
    }
    await h.reload();

    const file = m.addFile('Library/Movies/Example.md', '---\nType: movie\n---\n') as unknown as TFile;
    const containerEl = document.body.createDiv(), reading = containerEl.createDiv({cls: 'markdown-reading-view'});
    reading.createDiv({cls: 'markdown-preview-sizer'}).createDiv({cls: 'mod-header'});
    const source = containerEl.createDiv({cls: 'markdown-source-view is-live-preview'});
    source.createDiv({cls: 'cm-sizer'}).createDiv({cls: 'cm-contentContainer'});
    const view = Object.assign(new MarkdownView({} as WorkspaceLeaf), {containerEl, file, getMode: () => 'preview', getState: () => ({source: false})});
    Object.assign(m.app.workspace, {getLeavesOfType: () => [{view}], onLayoutReady: () => {}});
    vi.stubGlobal('createDiv', (options?: {cls?: string}) => Object.assign(document.createElement('div'), {className: options?.cls ?? ''}));
    const header = new AutoHeader({
        app: m.app, eligible: () => plugin.settings.productionHeader, likely: () => true, ready: () => true,
        mount: async root => {root.createEl('h1', {text: 'Example'});},
    });
    live.push(header);
    header.load();
    await header.refresh();
    const scheduled = vi.spyOn(header, 'schedule');
    plugin.mediaFolderSettings.watchRevision(() => header.schedule());

    const parent = document.body.createDiv(), panel = new SettingsPanel(m.app, plugin as never, {containerEl: parent});
    let toggle: ToggleComponent;
    const addToggle = Setting.prototype.addToggle;
    vi.spyOn(Setting.prototype, 'addToggle').mockImplementation(function (this: Setting, build) {
        if (this.name !== 'Automatic headers and widgets') return addToggle.call(this, build);
        this.settingEl.addClass('setting-item');
        toggle = new ToggleComponent(this.controlEl);
        build(toggle as never);
        return this;
    });
    const refresh = () => {
        parent.empty();
        (panel as unknown as {behaviour(parent: HTMLElement): void}).behaviour(parent);
    };
    Object.assign(plugin, {autoHeader: header, settingTab: {containerEl: parent, refresh}});
    refresh();
    const visible = (on: boolean) => {
        for (const root of [reading, source]) {
            expect(root.classList.contains(HAS)).toBe(on);
            expect(root.querySelectorAll('.library-auto-header')).toHaveLength(on ? 1 : 0);
        }
        expect(m.writes).toEqual([]);
    };
    const expectHeaderWarning = (message: string) => {
        const row = toggle.toggleEl.closest('.setting-item');
        expect(toggle.toggleEl.isConnected).toBe(true);
        expect(row).not.toBeNull();
        const warnings = parent.querySelectorAll('.library-header-save-warning');
        expect(warnings).toHaveLength(1);
        const warning = warnings[0];
        expect(warning.isConnected).toBe(true);
        expect(warning.closest('.setting-item')).toBe(row);
        expect(warning.getAttribute('role')).toBe('alert');
        expect(warning.closest('[hidden],[inert],[aria-hidden=true]')).toBeNull();
        expect(getComputedStyle(warning).display).not.toBe('none');
        expect(getComputedStyle(warning).visibility).not.toBe('hidden');
        expect(warning.textContent).toBe(message);
        expect(parent.textContent).not.toContain('sensitive');
        expect(Notice.shown).toEqual([]);
    };
    return {...h, plugin, scheduled, save, initialize, expectHeaderWarning, toggle: () => toggle, click: () => toggle.toggleEl.click(), visible};
}

describe('the ordinary page header choice', () => {
    it.each([
        ['missing data', null, true],
        ['no previous choice', {}, true],
        ['unmarked saved off', {productionHeader: false}, false],
        ['explicit on', {productionHeader: true, productionHeaderChosen: true}, true],
        ['explicit off', {productionHeader: false, productionHeaderChosen: true}, false],
    ] as const)('persists from %s and refreshes both open hosts without reopening the note', async (_, initial, before) => {
        const h = await setup(initial);
        h.visible(before);
        expect(h.toggle().getValue()).toBe(before);
        h.click();
        await h.save.mock.results[0].value;
        expect(JSON.parse(h.disk())).toMatchObject({productionHeader: !before, productionHeaderChosen: true});
        if (initial === null) expect(h.initialize).toHaveBeenCalledOnce();
        else expect(JSON.parse(h.disk())).toMatchObject({other: 'keep', sorted: {'a.md': ['before']}});
        expect(h.scheduled).toHaveBeenCalled();
        await vi.waitFor(() => h.visible(!before));
        await h.reload();
        expect(h.toggle().getValue()).toBe(!before);
        h.click();
        await h.save.mock.results[1].value;
        expect(normalizeSettings(JSON.parse(h.disk()))).toMatchObject({productionHeader: before, productionHeaderChosen: true});
        await vi.waitFor(() => h.visible(before));
        expect(Notice.shown).toEqual([]);
    });

    it('keeps the last choice when both clicks precede the first storage snapshot', async () => {
        const h = await setup({productionHeader: false});
        h.click();
        h.click();
        await Promise.all(h.save.mock.results.map(result => result.value));
        expect(JSON.parse(h.disk())).toMatchObject({productionHeader: false, productionHeaderChosen: true});
        await h.reload();
        expect(h.toggle().getValue()).toBe(false);
        h.visible(false);
    });

    it('leaves an unchosen old default alone on an unrelated save and keeps independently owned data', async () => {
        const mediaFolders = {version: 1, paths: {book: 'Shelves'}}, extension = {opaque: ['keep']};
        const h = await setup({productionHeader: false, mediaFolders, extension});
        h.plugin.settings.renderBlocks = false;
        await h.plugin.saveSettings();
        expect(JSON.parse(h.disk())).toMatchObject({productionHeader: false, renderBlocks: false, mediaFolders, extension});
        expect(JSON.parse(h.disk())).not.toHaveProperty('productionHeaderChosen');
        await h.reload();
        expect(h.toggle().getValue()).toBe(false);
        h.click();
        await h.save.mock.results[1].value;
        expect(JSON.parse(h.disk())).toMatchObject({productionHeader: true, productionHeaderChosen: true, renderBlocks: false, mediaFolders, extension});
    });

    it.each(['before', 'after'] as const)('reads back an interruption %s publication without a compensating write', async when => {
        const h = await setup();
        (when === 'before' ? h.rejectBefore : h.rejectAfter).add(1);
        h.click();
        await vi.waitFor(() => h.expectHeaderWarning(
            'Library reloaded settings after a save error. Check the page header switch.'));
        expect(h.processes()).toBe(1);
        expect(h.writes).toHaveLength(when === 'before' ? 0 : 1);
        expect(h.plugin.settings.productionHeader).toBe(when === 'before');
        expect(h.plugin.settings.productionHeaderChosen).toBe(when === 'before' ? undefined : true);
        expect(h.toggle().getValue()).toBe(when === 'before');
        await vi.waitFor(() => h.visible(when === 'before'));
        await h.reload();
        expect(h.toggle().getValue()).toBe(when === 'before');
    });

    it('restores the previous in-memory choice and warns if even recovery cannot read the store', async () => {
        const h = await setup();
        h.rejectAfter.add(1);
        h.plugin.loadData.mockRejectedValueOnce(Error('sensitive adapter detail'));
        h.click();
        await vi.waitFor(() => h.expectHeaderWarning(
            'Library couldn’t confirm the page header change. Reload Library and check the setting.'));
        expect(JSON.stringify(Notice.shown)).not.toContain('sensitive');
        expect(h.toggle().getValue()).toBe(true);
        expect(h.plugin.settings.productionHeaderChosen).toBeUndefined();
        expect(h.writes).toHaveLength(1);
        await h.reload();
        expect(h.toggle().getValue()).toBe(false);
    });

    it('ignores a control retired by an external settings reload', async () => {
        const h = await setup(), stale = h.toggle();
        h.external({sorted: {}, productionHeader: false, productionHeaderChosen: true});
        await h.reload();
        stale.toggleEl.click();
        await settle();
        expect(h.save).not.toHaveBeenCalled();
        expect(h.toggle().getValue()).toBe(false);
        await vi.waitFor(() => h.visible(false));
    });

    it('keeps a newer live reload when the earlier save loses its readback', async () => {
        const h = await setup(), gate = deferred<void>();
        h.gate(1, gate.promise);
        h.click();
        await vi.waitFor(() => expect(h.writes).toHaveLength(1));
        const newer = {sorted: {}, productionHeader: true, productionHeaderChosen: true, renderBlocks: false};
        h.external(newer);
        await h.reload();
        gate.resolve();
        await expect(h.save.mock.results[0].value).rejects.toThrow(/settings changed/iu);
        await settle();
        expect(h.writes).toHaveLength(1);
        expect(JSON.parse(h.disk())).toEqual(newer);
        expect(h.plugin.loadData).toHaveBeenCalledTimes(2);
        expect(h.plugin.settings.renderBlocks).toBe(false);
        expect(h.toggle().getValue()).toBe(true);
        h.visible(true);
        expect(Notice.shown).toEqual([]);
    });

    it('does not repaint or reopen settings after disposal while publication is in flight', async () => {
        const h = await setup(), gate = deferred<void>();
        h.gate(1, gate.promise);
        h.click();
        await vi.waitFor(() => expect(h.writes).toHaveLength(1));
        h.setActive(false);
        gate.resolve();
        await settle();
        expect(h.scheduled).not.toHaveBeenCalled();
        expect(h.plugin.loadData).toHaveBeenCalledTimes(1);
        expect(Notice.shown).toEqual([]);
    });
});
