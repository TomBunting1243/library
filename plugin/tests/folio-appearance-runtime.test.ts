import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {Component, type TFile} from 'obsidian';
import LibraryPlugin from '../src/main';
import {SettingsPanel} from '../src/settings-tab';
import {mountDashboardView} from '../src/dashboard-views';
import {bindOwnedRoot, registerSheetAppearance} from '../src/mobile-sheet';
import {connectFolioAppearancePreference} from '../src/folio-appearance-preference';
import {createMockApp, installObsidianDom} from './obsidian-mock';

// Supply native elements for the appearance row and the shared settings dropdown.
vi.mock('obsidian', async original => {
    const host = await original<typeof import('./obsidian-mock')>();
    class Setting extends host.Setting {
        addDropdown(build: (control: never) => unknown) {
            const selectEl = this.controlEl.createEl('select');
            const control = {
                selectEl,
                addOption(value: string, label: string) {selectEl.add(new Option(label, value)); return control;},
                setValue(value: string) {selectEl.value = value; return control;},
                setDisabled(disabled: boolean) {selectEl.disabled = disabled; return control;},
                onChange(handler: (value: string) => Promise<void>) {
                    selectEl.addEventListener('change', () => void handler(selectEl.value));
                    return control;
                },
            };
            build(control as never);
            return this;
        }
        addButton(build: (control: never) => unknown) {
            build(new host.ButtonComponent(this.controlEl) as never);
            return this;
        }
    }
    return {...host, Setting};
});

const key = 'folio.appearance.v1';
const attribute = 'data-folio-appearance';
const releases: Array<() => void> = [];
beforeEach(() => {
    installObsidianDom();
    Object.defineProperties(HTMLElement.prototype, {
        appendText: {configurable: true, value(this: HTMLElement, text: string) {this.append(text);}},
        setCssProps: {configurable: true, value(this: HTMLElement, props: Record<string, string>) {
            for (const [key, value] of Object.entries(props)) this.style.setProperty(key, value);
        }},
    });
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: {configurable: true, value(this: HTMLDialogElement) {this.open = true;}},
        close: {configurable: true, value(this: HTMLDialogElement) {this.open = false;}},
    });
});
afterEach(() => {
    for (const release of releases.splice(0).reverse()) release();
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    document.body.empty();
});

function fixture() {
    const mock = createMockApp(), {app} = mock;
    const storage = new Map<string, unknown>();
    const save = vi.fn((name: string, value: unknown) => {storage.set(name, value);});
    const load = vi.fn((name: string) => storage.get(name));
    Object.assign(app, {loadLocalStorage: load, saveLocalStorage: save});
    Object.assign(app.vault, {getAllFolders: () => [], getFolderByPath: () => null, configDir: '.obsidian'});
    Object.assign(app.metadataCache, {on: mock.raw.vault.on, offref: mock.raw.vault.offref});
    const file = mock.addFile('Library/Library.md', '# Library\n') as unknown as TFile;
    const makePlugin = () => {
        const plugin = new LibraryPlugin(app, {id: 'jack-library', name: 'Library', version: '0.0.0', minAppVersion: '1.11.4', description: 'Test', author: 'Test'});
        plugin.runtimeReady = true;
        vi.spyOn(plugin, 'readMediaFolders').mockResolvedValue(undefined);
        releases.push(() => plugin.unload());
        return plugin;
    };
    function panelFor(plugin: LibraryPlugin) {
        const containerEl = document.body.createDiv();
        const panel = new SettingsPanel(app, plugin, {containerEl});
        // Avoid mounting unrelated key, layout and diagnostic controls.
        Object.assign(panel, {connections() {}, layout() {}, behaviour() {}, observations() {}, about() {}});
        panel.display();
        releases.push(() => panel.hide());
        return {panel, containerEl, select: () => containerEl.querySelector<HTMLSelectElement>('select[aria-label="Folio appearance"]')!};
    }
    function open(plugin: LibraryPlugin, ready = Promise.resolve()) {
        const scope = new Component(), root = document.body.createDiv();
        scope.load();
        releases.push(() => scope.unload());
        const rows = vi.fn(() => []);
        const deps = plugin.dashboardDeps({commands: {run: vi.fn()}, pages: {sourceOf: (f: TFile) => f, kindOf: () => '', isPreview: () => false},
            props: {frontmatter: () => ({})}, images: {display: () => ''}} as never);
        let redraw!: () => void;
        const unsubscribe = vi.fn();
        const sorted = {subscribe(callback: () => void) {redraw = callback; return unsubscribe;}, keys: () => new Set(), followingPaths: () => []};
        const mount = mountDashboardView(root, file, 'library-home', {}, scope, {
            ...deps, tvAiring: undefined, sorted: sorted as never,
            index: {ready, rows, premiseOf: async () => ''},
        });
        return {root, scope, mount, rows, redraw: () => redraw(), unsubscribe};
    }
    return {mock, app, storage, save, load, makePlugin, panelFor, open};
}

function change(el: HTMLSelectElement, value: string) {
    el.value = value;
    el.dispatchEvent(new Event('change', {bubbles: true}));
}

it('binds only the owner app after reload and releases a detached control independently', () => {
    const {app} = fixture(), other = createMockApp().app;
    const stale = registerSheetAppearance(app, () => {throw Error('retired owner');});
    const connection = connectFolioAppearancePreference(app, 'jack-library');
    const unregister = registerSheetAppearance(app, connection.bind);
    releases.push(connection.dispose, unregister);
    stale();
    const control = document.body.createDiv(), peer = document.body.createDiv();
    expect(bindOwnedRoot(other, peer)).toBeUndefined();
    const release = bindOwnedRoot(app, control);
    connection.choose('obsidian');
    expect(control.getAttribute(attribute)).toBe('obsidian');
    control.remove();
    release?.();
    unregister();
    expect(bindOwnedRoot(app, peer)).toBeUndefined();
    connection.choose('apple');
    expect(control.hasAttribute(attribute) || peer.hasAttribute(attribute)).toBe(false);
});

it('keeps the finish-date dropdown independent of this device’s appearance', async () => {
    const h = fixture(), plugin = h.makePlugin();
    const save = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const panel = h.panelFor(plugin);
    const finish = () => panel.containerEl.querySelector<HTMLSelectElement>('select[aria-label="Default finish date"]')!;
    const appearance = panel.select().value;
    expect(finish().value).toBe('today');
    change(finish(), 'release');
    await vi.waitFor(() => expect(plugin.settings.defaultFinishDate).toBe('release'));
    expect(panel.select().value).toBe(appearance);
    expect(h.save.mock.calls.filter(([name]) => name === key)).toEqual([]);
    panel.panel.refresh();
    expect(finish().value).toBe('release');
    change(panel.select(), appearance === 'apple' ? 'obsidian' : 'apple');
    expect(finish().value).toBe('release');
    expect(save).toHaveBeenCalledOnce();
});

it('binds two real Homes and Settings without redrawing, writing notes or changing native chrome', async () => {
    const h = fixture(), plugin = h.makePlugin();
    h.storage.set(key, 'obsidian');
    const peer = document.body.createDiv();
    const a = h.open(plugin), b = h.open(plugin);
    await Promise.all([a.mount, b.mount]);
    const home = a.root.querySelector<HTMLElement>('.library-home')!;
    expect(home).not.toBeNull();
    expect(a.root.getAttribute(attribute)).toBe('obsidian');
    const panel = h.panelFor(plugin);
    const selector = panel.select();
    expect(selector.value).toBe('obsidian');
    expect(h.save.mock.calls.filter(([k]) => k === key)).toHaveLength(0);
    const reads = a.rows.mock.calls.length;
    const card = home.querySelector<HTMLElement>('.lhm-tile')!;
    card.focus();
    change(selector, 'apple');
    for (const root of [a.root, b.root, panel.containerEl]) expect(root.getAttribute(attribute)).toBe('apple');
    expect(a.root.querySelector('.library-home')).toBe(home);
    expect(a.rows.mock.calls).toHaveLength(reads);
    expect(document.activeElement).toBe(card);
    expect([document.body, document.documentElement, peer].every(el => !el.hasAttribute(attribute))).toBe(true);
    expect(h.save.mock.calls.filter(([k]) => k === key)).toEqual([[key, 'apple']]);
    const other = connectFolioAppearancePreference(h.app, 'folio-views');
    releases.push(other.dispose);
    a.scope.unload();
    other.choose('obsidian');
    expect(selector.value).toBe('obsidian');
    expect(a.root.hasAttribute(attribute)).toBe(false);
    expect(b.root.getAttribute(attribute)).toBe('obsidian');
    const count = h.save.mock.calls.length;
    panel.panel.refresh();
    expect(panel.select()).not.toBe(selector);
    change(selector, 'apple');
    expect(h.save.mock.calls).toHaveLength(count);
    panel.panel.hide();
    expect(panel.containerEl.hasAttribute(attribute)).toBe(false);
    expect(b.root.getAttribute(attribute)).toBe('obsidian');
    plugin.unload();
    expect(b.root.hasAttribute(attribute)).toBe(false);
    expect(h.mock.writes).toEqual([]);
});

it('keeps the setting after closing the separately mounted folder chooser and restores it after reload', async () => {
    const h = fixture(), plugin = h.makePlugin();
    const panel = h.panelFor(plugin), selector = panel.select();
    expect(selector?.value).toBe('obsidian');
    expect(Array.from(selector.options, option => option.value)).toEqual(['obsidian', 'apple']);
    panel.containerEl.querySelector<HTMLButtonElement>('[data-library-action=choose-media-folders]')!.click();
    const dialog = await vi.waitFor(() => {
        const el = document.querySelector('dialog[open]');
        expect(el).not.toBeNull();
        return el!;
    });
    const host = dialog.closest('[' + attribute + ']')!;
    expect(host).not.toBeNull();
    expect(panel.containerEl.contains(host)).toBe(false);
    const peer = connectFolioAppearancePreference(h.app, 'folio-views');
    releases.push(peer.dispose);
    [...dialog.querySelectorAll('button')].find(el => el.textContent === 'Choose Books folder')!.click();
    const input = dialog.querySelector<HTMLInputElement>('[role=combobox]')!;
    await vi.waitFor(() => expect(input.disabled).toBe(false));
    input.focus();
    expect(document.activeElement).toBe(input);
    input.value = 'For my books';
    input.dispatchEvent(new Event('input'));
    input.setSelectionRange(2, 6);
    peer.choose('apple');
    expect(host.getAttribute(attribute)).toBe('apple');
    expect(selector.value).toBe('apple');
    expect(document.activeElement).toBe(input);
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['For my books', 2, 6]);
    [...dialog.querySelectorAll('button')].find(el => el.textContent === 'Cancel')!.click();
    [...dialog.querySelectorAll('button')].find(el => el.textContent === 'Cancel')!.click();
    expect(host.isConnected).toBe(false);
    expect(host.hasAttribute(attribute)).toBe(false);
    expect(panel.select()).toBe(selector);
    expect(selector.isConnected).toBe(true);
    panel.panel.hide();
    plugin.unload();
    peer.dispose();
    const again = h.makePlugin(), reopened = h.open(again);
    await reopened.mount;
    expect(reopened.root.getAttribute(attribute)).toBe('apple');
    expect(h.panelFor(again).select().value).toBe('apple');
    expect(h.save.mock.calls.filter(([k]) => k === key)).toHaveLength(1);
    expect(h.mock.writes).toEqual([]);
});

it('releases the last keyboard handler and ignores queued redraws when Home closes', async () => {
    const h = fixture(), pane = h.open(h.makePlugin());
    await pane.mount;
    const group = () => pane.root.querySelector<HTMLElement>('.lhm-view')!;
    const first = group();
    const firstRelease = vi.spyOn(first, 'removeEventListener');
    pane.redraw();
    expect(firstRelease).toHaveBeenCalledWith('keydown', expect.any(Function));
    const current = group();
    expect(current).not.toBe(first);
    const finalRelease = vi.spyOn(current, 'removeEventListener');
    const radio = current.querySelector<HTMLButtonElement>('[role=radio]')!;
    radio.focus();
    radio.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true, cancelable: true}));
    expect(h.storage.get('library-home-count')).toBe('unviewed');
    const reads = pane.rows.mock.calls.length;
    pane.scope.unload();
    expect(pane.unsubscribe).toHaveBeenCalledOnce();
    expect(finalRelease).toHaveBeenCalledWith('keydown', expect.any(Function));
    pane.redraw();
    expect(pane.rows.mock.calls).toHaveLength(reads);
    expect(group()).toBe(current);
    expect(pane.root.hasAttribute(attribute)).toBe(false);
});

it('retries a failed save in place while preserving the open Home pane and returning focus', async () => {
    const h = fixture(), plugin = h.makePlugin(), pane = h.open(plugin);
    await pane.mount;
    const panel = h.panelFor(plugin);
    const root = pane.root.firstElementChild;
    const selector = panel.select();
    const retry = [...panel.containerEl.querySelectorAll('button')].find(b => b.textContent === 'Try again')!;
    h.save.mockImplementationOnce(() => {throw new Error('no persistent storage');});
    change(selector, 'apple');
    expect(h.storage.has(key)).toBe(false);
    expect(pane.root.getAttribute(attribute)).toBe('apple');
    expect(retry.hidden).toBe(false);
    expect(panel.containerEl.querySelector('[role=status]')?.textContent).toContain('session');
    retry.focus();
    retry.click();
    expect(selector).toBe(document.activeElement);
    expect(retry.hidden).toBe(true);
    expect(h.storage.get(key)).toBe('apple');
    expect(pane.root.firstElementChild).toBe(root);
    expect(h.mock.writes).toEqual([]);
});

it.each(['refresh', 'reopen'])('keeps a failed appearance choice retryable after Settings %s', mode => {
    const h = fixture(), {panel, containerEl, select} = h.panelFor(h.makePlugin());
    const retry = () => [...containerEl.querySelectorAll('button')].find(button => button.textContent === 'Try again')!;
    const first = retry();
    h.save.mockImplementationOnce(() => {throw new Error('device full');});
    change(select(), 'apple');
    expect(first.hidden).toBe(false);
    if (mode === 'reopen') panel.hide();
    panel.display();
    expect(select().value).toBe('apple');
    expect(retry()).not.toBe(first);
    expect(retry().hidden).toBe(false);
    expect(containerEl.querySelector('[role=status]')?.textContent).toContain('session');
    first.click();
    const choices = () => h.save.mock.calls.filter(([name]) => name === key);
    expect(choices()).toEqual([[key, 'apple']]);
    retry().click();
    expect(h.storage.get(key)).toBe('apple');
    panel.display();
    expect(retry().hidden).toBe(true);
    expect(containerEl.querySelector('[role=status]')?.textContent).toBe('');
    expect(choices()).toEqual([[key, 'apple'], [key, 'apple']]);
});

it('forgets a failed appearance when a later choice replaces it while Settings is closed', () => {
    const h = fixture(), {panel, containerEl, select} = h.panelFor(h.makePlugin());
    const peer = connectFolioAppearancePreference(h.app, 'folio-views');
    releases.push(peer.dispose);
    h.save.mockImplementationOnce(() => {throw new Error('device full');});
    change(select(), 'apple');
    panel.hide();
    peer.choose('obsidian');
    peer.choose('apple');
    panel.display();
    expect(select().value).toBe('apple');
    expect(containerEl.querySelector('[role=status]')?.textContent).toBe('');
    expect([...containerEl.querySelectorAll('button')].find(button => button.textContent === 'Try again')?.hidden).toBe(true);
});

it('does not attach a delayed Home after its owner closes', async () => {
    const h = fixture(), plugin = h.makePlugin();
    let release!: () => void;
    const pending = h.open(plugin, new Promise<void>(resolve => {release = resolve;}));
    pending.scope.unload();
    release();
    await pending.mount;
    expect(pending.root.childElementCount).toBe(0);
    expect(pending.root.hasAttribute(attribute)).toBe(false);
    expect(h.load.mock.calls.filter(([k]) => k === key)).toHaveLength(0);
});
