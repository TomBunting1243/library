import {afterEach, expect, it, vi} from 'vitest';
import {SettingsPanel} from '../src/settings-tab';
import {DEFAULT_SETTINGS} from '../src/settings';
import {ButtonComponent, createMockApp, DropdownComponent, installObsidianDom, Setting, SettingGroup, ToggleComponent} from './obsidian-mock';
import {deferred, settle} from './settings-reload-harness';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

function render() {
    installObsidianDom();
    vi.stubGlobal('LIBRARY_BUILD', 'synthetic');
    const mock = createMockApp(), scroller = document.body.createDiv({cls: 'vertical-tab-content'});
    const containerEl = scroller.createDiv();
    const empty = containerEl.empty.bind(containerEl);
    containerEl.empty = () => {empty(); scroller.scrollTop = 0;};
    const rows = new Map<string, Setting>();
    const heading = SettingGroup.prototype.setHeading, name = Setting.prototype.setName;
    vi.spyOn(SettingGroup.prototype, 'setHeading').mockImplementation(function (this: SettingGroup, value) {
        this.listEl.dataset.group = value;
        return heading.call(this, value);
    });
    vi.spyOn(Setting.prototype, 'setName').mockImplementation(function (this: Setting, value) {
        rows.set(value, this);
        this.settingEl.dataset.row = value;
        return name.call(this, value);
    });
    vi.spyOn(Setting.prototype, 'addToggle').mockImplementation(function (this: Setting, build) {
        const toggle = new ToggleComponent(this.controlEl);
        toggle.toggleEl.tabIndex = 0;
        build(toggle as never);
        return this;
    });
    vi.spyOn(Setting.prototype, 'addDropdown').mockImplementation(function (this: Setting, build) {
        build(new DropdownComponent(this.controlEl) as never);
        return this;
    });
    vi.spyOn(Setting.prototype, 'addButton').mockImplementation(function (this: Setting, build) {
        build(new ButtonComponent(this.controlEl) as never);
        return this;
    });
    const original = Setting.prototype.addSlider;
    vi.spyOn(Setting.prototype, 'addSlider').mockImplementation(function (this: Setting, build) {
        const sliderEl = this.controlEl.createEl('input', {attr: {type: 'range'}});
        return original.call(this, control => {
            Object.assign(control, {sliderEl});
            sliderEl.onchange = () => { void control.change?.(sliderEl.valueAsNumber as never); };
            build(control);
        });
    });
    const plugin = {
        settings: structuredClone(DEFAULT_SETTINGS), manifest: {version: '1.0', id: 'fixture'},
        saveSettings: vi.fn(async () => {}), openCheckup: vi.fn(),
        folioAppearance: {current: () => 'apple', choose: vi.fn(), subscribe: () => () => {}, bind: vi.fn(() => () => {})},
        motionPreference: {enabled: false, bindSettings: () => () => {}},
    };
    const panel = new SettingsPanel(mock.app, plugin as never, {containerEl});
    panel.display();
    const details = (id: string) => containerEl.querySelector<HTMLDetailsElement>('details[data-library-disclosure=' + id + ']')!;
    const summary = (id: string) => details(id).querySelector('summary')!;
    const field = (label: string) => containerEl.querySelector<HTMLElement>('[aria-label="' + label + '"]')!;
    const choose = (label: string, value: string) => {
        const select = field(label) as HTMLSelectElement;
        select.value = value;
        select.dispatchEvent(new Event('change'));
    };
    return {containerEl, scroller, rows, panel, plugin, details, summary, field, choose, mock};
}

it('offers linked or downloaded posters for new titles in Metadata services without rewriting notes', async () => {
    const h = render(), name = 'Download posters for new titles', row = h.rows.get(name)!;
    expect(row.settingEl.closest('[data-group]')?.getAttribute('data-group')).toBe('Metadata services');
    expect(row.desc).toContain('links to the online poster or cover');
    expect(row.desc).toContain('Artwork folder beside the note');
    expect(row.desc).toContain('run Library: Page actions… and choose Download current poster');
    expect(row.desc).toContain('If the download fails, the note keeps the online link');
    expect(row.desc).toContain('Existing notes stay as they are');
    expect(h.plugin.settings.downloadNewPosters).toBe(false);
    expect(h.plugin.saveSettings).not.toHaveBeenCalled();
    for (const value of [true, false]) {
        h.field(name).click();
        await settle();
        expect(h.plugin.settings.downloadNewPosters).toBe(value);
        h.panel.refresh();
        expect(h.field(name).classList.contains('is-enabled')).toBe(value);
    }
    expect(h.mock.writes).toEqual([]);
});

it('groups controls by task and keeps the whole panel bound to appearance and motion', async () => {
    const h = render();
    const {containerEl, plugin, panel} = h;
    expect([...containerEl.children].map(row => row.getAttribute('data-group') ?? row.querySelector('.library-disclosure-title')?.textContent))
        .toEqual(['Collections', 'Metadata services', 'Notes and logging', 'Appearance', 'Media pages', 'Header links', 'Jump to section', 'About']);
    const names = (group: string) => [...containerEl.querySelectorAll<HTMLElement>('[data-group="' + group + '"] [data-row]')].map(row => row.dataset.row);
    expect(names('Collections')).toEqual(['Media folders', 'Wishlist for books and games', 'Collection section commands', 'Checkup']);
    expect(names('Notes and logging')).toEqual(['Note templates', 'Markdown only for new media notes', 'Write letter grade in Markdown', 'Default finish date']);
    expect(names('Media pages')).toEqual(['Plain view for media notes', 'Automatic headers and widgets', 'Always show titles in headers', 'Interactive Library blocks']);
    expect(names('Appearance')).toEqual(['Folio appearance', 'No animations']);
    expect(plugin.folioAppearance.bind).toHaveBeenCalledWith(containerEl);
    expect(containerEl.hasAttribute('data-library-settings')).toBe(true);
    expect(containerEl.querySelector('[data-library-settings]')).toBeNull();
    expect(containerEl.querySelector('[data-library-action="choose-media-folders"]')?.textContent).toBe('Choose folders…');
    h.rows.get('Checkup')!.controlEl.querySelector('button')!.click();
    expect(plugin.openCheckup).toHaveBeenCalledOnce();
    expect(plugin.saveSettings).not.toHaveBeenCalled();
    const slider = h.field('Metadata cache') as HTMLInputElement;
    expect(slider.getAttribute('aria-valuetext')).toBe('24 hours');
    slider.value = '1';
    slider.dispatchEvent(new Event('input'));
    expect(slider.getAttribute('aria-valuetext')).toBe('1 hour');
    expect(containerEl.querySelector('.library-cache-hours')?.textContent).toBe('1 hour');
    slider.dispatchEvent(new Event('change'));
    await settle();
    expect(plugin.settings.cacheMinutes.metadata).toBe(60);
    panel.hide();
    expect(containerEl.hasAttribute('data-library-settings')).toBe(false);
    expect(h.mock.writes).toEqual([]);
});

it('lets the grade be configured separately without changing either Markdown mode or writing a note', async () => {
    const h = render(), label = 'Write letter grade in Markdown';
    expect(h.field(label).classList.contains('is-enabled')).toBe(true);
    expect(h.plugin.saveSettings).not.toHaveBeenCalled();
    h.field(label).click();
    await settle();
    expect(h.plugin.settings.writeMarkdownGrade).toBe(false);
    expect(h.plugin.settings.markdownOnlyNewNotes).toBe(false);
    expect(h.plugin.settings.plainMarkdown).toBe(false);
    h.panel.refresh();
    expect(h.field(label).classList.contains('is-enabled')).toBe(false);
    h.field(label).click();
    await settle();
    expect(h.plugin.settings.writeMarkdownGrade).toBe(true);
    expect(h.plugin.saveSettings).toHaveBeenCalledTimes(2);
    expect(h.mock.writes).toEqual([]);
});

it('preserves independent disclosures, collection, page type, scroll and current focus on rebuild', async () => {
    const h = render();
    for (const id of ['links', 'jump']) {
        expect(h.details(id).open).toBe(false);
        h.summary(id).click();
    }
    h.choose('Show links for', 'book');
    h.choose('Page type', 'game');
    h.field('Goodreads for Books').focus();
    h.scroller.scrollTop = 823;
    h.panel.refresh();
    expect(h.details('links').open && h.details('jump').open).toBe(true);
    expect(document.activeElement).toBe(h.field('Goodreads for Books'));
    expect((h.field('Page type') as HTMLSelectElement).value).toBe('game');
    expect(h.scroller.scrollTop).toBe(823);
    expect(h.plugin.saveSettings).not.toHaveBeenCalled();
    const gate = deferred<void>();
    h.plugin.saveSettings.mockReturnValueOnce(gate.promise);
    h.field('Goodreads for Books').click();
    h.summary('links').click();
    h.summary('links').focus();
    gate.resolve();
    await settle();
    h.panel.refresh();
    expect(document.activeElement).toBe(h.summary('links'));
    expect(h.details('links').open).toBe(false);
    expect(h.details('jump').open).toBe(true);
    const outside = document.body.createEl('button');
    outside.focus();
    h.panel.refresh();
    expect(document.activeElement).toBe(outside);
    expect(h.scroller.scrollTop).toBe(823);
    h.panel.hide();
});

it('updates hints only after confirmation and keeps underlying switches editable', async () => {
    const h = render(), gate = deferred<void>();
    const title = () => h.rows.get('Always show titles in headers')!.desc;
    const plain = () => h.rows.get('Plain view for media notes')!.desc;
    const note = 'Shown when headers are on.';
    h.plugin.saveSettings.mockReturnValueOnce(gate.promise);
    h.field('Automatic headers and widgets').click();
    expect(title()).not.toContain(note);
    gate.resolve();
    await settle();
    expect(title()).toContain(note);
    expect(h.summary('links').textContent).toContain(note);
    h.field('Plain view for media notes').click();
    await settle();
    expect(plain()).toContain('Your choices below are saved.');
    expect(title()).not.toContain(note);
    expect(h.summary('links').textContent).not.toContain(note);
    h.field('Always show titles in headers').click();
    await settle();
    expect(h.plugin.settings).toMatchObject({productionHeader: false, plainMarkdown: true, showMediaTitles: false, renderBlocks: true});
    h.field('Plain view for media notes').click();
    await settle();
    expect(title()).toContain(note);
    expect(h.mock.writes).toEqual([]);
    h.panel.hide();
});

it.each([['links', 'Link style'], ['jump', 'Page type']])('returns only plain Shift+Tab on the first %s select to its own open summary', (id, label) => {
    const addOption = DropdownComponent.prototype.addOption;
    vi.spyOn(DropdownComponent.prototype, 'addOption').mockImplementation(function (this: DropdownComponent, key, text) {
        if (!this.selectEl.options.length && this.selectEl.closest('details')) {
            const measure = document.createElement('select');
            measure.className = 'is-measuring';
            this.selectEl.before(measure);
        }
        return addOption.call(this, key, text);
    });
    const h = render();
    h.summary('links').click();
    h.summary('jump').click();
    const first = h.field(label), summary = h.summary(id);
    const press = (target: HTMLElement, modifiers: KeyboardEventInit = {}) => target.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Tab', shiftKey: true, bubbles: true, cancelable: true, ...modifiers}));
    first.focus();
    for (const modifiers of [{shiftKey: false}, {ctrlKey: true}, {altKey: true}, {metaKey: true}, {key: 'Enter'}]) {
        expect(press(first, modifiers)).toBe(true);
        expect(document.activeElement).toBe(first);
    }
    expect(press(first)).toBe(false);
    expect(document.activeElement).toBe(summary);
    expect(press(summary)).toBe(true);
    expect(press(summary, {shiftKey: false})).toBe(true);
    expect(h.details(id).open).toBe(true);
    const second = id === 'links' ? h.field('Show links for') : h.details(id).querySelector<HTMLElement>('[data-layout-control=up]')!;
    second.focus();
    expect(press(second)).toBe(true);
    expect(document.activeElement).toBe(second);
    const measures = h.details(id).querySelectorAll<HTMLSelectElement>('select.is-measuring');
    expect(measures.length).toBe(id === 'links' ? 2 : 1);
    for (const measure of measures) expect(measure.tabIndex).toBe(-1);
    h.details(id).open = false;
    expect(press(first)).toBe(true);
    expect(h.plugin.saveSettings).not.toHaveBeenCalled();
    h.panel.hide();
});

function forwardTab(target: HTMLElement, options: KeyboardEventInit = {}, canceled = false) {
    const event = new KeyboardEvent('keydown', {key: 'Tab', bubbles: true, cancelable: true, ...options});
    if (canceled) event.preventDefault();
    target.dispatchEvent(event);
    return event;
}

function mockSummaryVisibility(summary: HTMLElement, visible = true) {
    // jsdom has no layout boxes. Supply the visibility result, keeping normal DOM focus semantics.
    Object.defineProperty(summary, 'checkVisibility', {configurable: true, value: () => visible});
}

it.each([false, true])('moves forward Tab from Interactive Library blocks to Header links when open is %s', open => {
    const h = render();
    h.details('links').open = open;
    h.choose('Show links for', 'book');
    h.panel.refresh();
    const blocks = h.field('Interactive Library blocks'), links = h.summary('links');
    mockSummaryVisibility(links);
    const bubbled = vi.fn();
    h.containerEl.addEventListener('keydown', bubbled);
    blocks.focus();
    expect(document.activeElement).toBe(blocks);

    expect(forwardTab(blocks).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(links);
    expect(bubbled).not.toHaveBeenCalled();
    expect(h.details('links').open).toBe(open);
    expect((h.field('Show links for') as HTMLSelectElement).value).toBe('book');
    expect(h.plugin.saveSettings).not.toHaveBeenCalled();
    h.panel.hide();
});

it('leaves forward Tab alone unless the current visible Header links summary takes focus', () => {
    const h = render(), blocks = h.field('Interactive Library blocks'), links = h.summary('links');
    const other = h.field('Always show titles in headers');
    const jump = h.summary('jump');
    mockSummaryVisibility(links);
    mockSummaryVisibility(jump);
    const bubbled = vi.fn();
    h.containerEl.addEventListener('keydown', bubbled);
    blocks.focus();
    for (const options of [{shiftKey: true}, {ctrlKey: true}, {altKey: true}, {metaKey: true}, {key: ' '}]) {
        expect(forwardTab(blocks, options).defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(blocks);
    }
    expect(forwardTab(blocks, {}, true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(blocks);
    other.focus();
    expect(forwardTab(other).defaultPrevented).toBe(false);
    expect(forwardTab(blocks).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(other);

    blocks.focus();
    mockSummaryVisibility(links, false);
    expect(forwardTab(blocks).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(blocks);

    mockSummaryVisibility(links);
    const focus = vi.spyOn(links, 'focus').mockImplementation(() => {});
    expect(forwardTab(blocks).defaultPrevented).toBe(false);
    expect(focus).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(blocks);
    focus.mockRestore();

    document.body.append(h.details('links'));
    expect(forwardTab(blocks).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(blocks);
    expect(bubbled).toHaveBeenCalledTimes(11);
    expect(h.plugin.saveSettings).not.toHaveBeenCalled();
    h.panel.hide();
});
