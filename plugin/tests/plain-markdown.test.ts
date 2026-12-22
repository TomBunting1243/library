import {readFileSync} from 'node:fs';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {StateEffect, EditorState, type Extension} from '@codemirror/state';
import {EditorView} from '@codemirror/view';
import {editorInfoField, editorLivePreviewField, MarkdownView, type Component, type MarkdownFileInfo,
    type MarkdownPostProcessor, type MarkdownPostProcessorContext, type TFile, type WorkspaceLeaf} from 'obsidian';
import {MOVIE_PREVIEW_ROOT} from '../src/movie-writer';
import LibraryPlugin from '../src/main';
import {normalizeSettings} from '../src/settings-model';
import {SettingsPanel} from '../src/settings-tab';
import {ButtonComponent, createMockApp, DropdownComponent, installObsidianDom, Setting, stringifyYaml, TFolder, ToggleComponent} from './obsidian-mock';

const modeChange = StateEffect.define<boolean>();
vi.mock('obsidian', async load => {
    const obsidian = await load<typeof import('obsidian')>();
    const {StateField} = await import('@codemirror/state');
    return {...obsidian, editorLivePreviewField: StateField.define<boolean>({
        create: () => false,
        update: (live, transaction) => transaction.effects.find(effect => effect.is(modeChange))?.value ?? live,
    })};
});
vi.mock('../src/runtime-proof', async original => ({...await original<typeof import('../src/runtime-proof')>(), verifyRuntime: async () => true}));
vi.mock('../src/plugin-live', () => ({startLive: async () => {}}));

const cleanup: Array<() => void> = [];
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const hidden = (el: HTMLElement) => getComputedStyle(el).display === 'none';
const label = 'Plain view for media notes';
const outputLabel = 'Markdown only for new media notes';
const episode = {Type: 'TV', Code: 'S01E01', Completed: false, Summary: 'Property spoiler'};
const body = '> [!summary]\n> Callout spoiler\n\n## Review\nPersonal review\n\n## Notes\n';
beforeEach(() => {
    installObsidianDom();
    if (!('win' in HTMLElement.prototype)) {
        Object.defineProperty(HTMLElement.prototype, 'win', {configurable: true, get: () => window});
        cleanup.push(() => {Reflect.deleteProperty(HTMLElement.prototype, 'win');});
    }
    // jsdom has no layout. Let CodeMirror finish delayed measurements without
    // pretending these rectangles are evidence of pixel scroll positions.
    if (!Range.prototype.getClientRects) {
        Object.defineProperties(Range.prototype, {
            getClientRects: {configurable: true, value: () => []},
            getBoundingClientRect: {configurable: true, value: () => new DOMRect()},
        });
        cleanup.push(() => {
            Reflect.deleteProperty(Range.prototype, 'getClientRects');
            Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
        });
    }
    const style = document.createElement('style');
    // Restrict jsdom to the production selectors under test. Its CSS parser
    // does not support every nested container rule in the full stylesheet.
    const styles = ['page', 'page-header'].map(name => readFileSync('src/' + name + '.css', 'utf8')).join('\n');
    style.textContent = [...styles.matchAll(/([^{}]+)\{([^{}]+)\}/gu)]
        .filter(([, selector]) => /library-page-title|metadata-property|metadata-container|library-section-hidden/u.test(selector))
        .map(match => match[0]).join('\n');
    vi.stubGlobal('activeDocument', document);
    vi.stubGlobal('createDiv', (opts?: {cls?: string}) => document.createElement('div').createDiv(opts));
    document.head.append(style);
    cleanup.push(() => style.remove());
});
afterEach(() => {
    for (const dispose of cleanup.splice(0).reverse()) dispose();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

// Boot the plugin, collect the real registered Reading processors and editor
// extensions, then add synthetic open leaves after the startup index settles.
async function setup(root = 'My TV', header = false, plain = false, restored = false) {
    const m = createMockApp(), leaves: WorkspaceLeaf[] = [], fields = new Map<string, Record<string, unknown>>();
    const processors: MarkdownPostProcessor[] = [], extensions: Extension[] = [];
    let disk = JSON.stringify({productionHeader: header, productionHeaderChosen: true, hideSpoilers: true,
        ...(plain && {plainMarkdown: true}), future: 'kept', layouts: {movie: [{id: 'notes', on: false, extra: 9}]},
        ...(root !== 'Library/TV' && {mediaFolders: {version: 1, paths: {tv: root, book: 'My books', game: 'My games', movie: 'My films'}}})});
    const data = '.obsidian/plugins/jack-library/data.json';
    for (const folder of ['Library', 'Library/TV', 'Library/Movies', 'Library/Movies/Playlists', 'Library/Books', 'Library/Video Games', 'My TV', 'My books', 'My games', 'My films', 'Elsewhere']) m.files.set(folder, new TFolder(folder));
    let failure = '';
    const blocks = new Map<string, (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => void>();
    const on = m.raw.vault.on;
    const subscribe = (...args: Parameters<typeof on>) => {
        const ref = on(...args);
        return {...ref, dispose: () => m.raw.vault.offref(ref)};
    };
    Object.assign(m.raw, {loadLocalStorage: () => null, saveLocalStorage: vi.fn()});
    Object.assign(m.raw.vault, {on: subscribe, configDir: '.obsidian',
        getFolderByPath: (path: string) => m.files.get(path) instanceof TFolder ? m.files.get(path) : null});
    Object.assign(m.raw.vault.adapter, {exists: async (path: string) => path === data,
        read: async (path: string) => {if (path !== data) throw Error('Unexpected read ' + path); return disk;},
        process: async (path: string, edit: (before: string) => string) => {expect(path).toBe(data);
            if (failure === 'before') throw Error('refused');
            disk = edit(disk);
            if (failure === 'after') throw Error('lost acknowledgement');
            return disk;}});
    Object.assign(m.raw.workspace, {on: subscribe, getLeavesOfType: (kind: string) => kind === 'markdown' ? leaves : [],
        iterateAllLeaves: (fn: (leaf: WorkspaceLeaf) => void) => leaves.forEach(fn), getActiveViewOfType: () => null});
    Object.assign(m.raw.metadataCache, {on: subscribe, offref: m.raw.vault.offref,
        getFileCache: (file: TFile) => ({frontmatter: fields.get(file.path)})});
    const plugin = new LibraryPlugin(m.app, {id: 'jack-library', name: 'Library', version: '0.0.0',
        minAppVersion: '1.11.4', author: 'Test', description: 'Synthetic'});
    Object.assign(plugin, {registerBasesView: () => true, addCommand: vi.fn(), addSettingTab: vi.fn(),
        registerMarkdownCodeBlockProcessor: blocks.set.bind(blocks), loadData: async () => JSON.parse(disk),
        registerMarkdownPostProcessor: (process: MarkdownPostProcessor) => processors.push(process),
        registerEditorExtension: (extension: Extension) => extensions.push(extension)});
    const existing = restored ? open(note(), false) : null;
    existing?.section.addClass('library-section-hidden');
    plugin.load();
    cleanup.push(() => plugin.unload());
    expect(await plugin.readyPromise).toBe(true);
    await plugin.index.ready;
    await vi.waitFor(() => expect(extensions).toHaveLength(1));
    expect(processors.length).toBeGreaterThan(0);
    const inventory = vi.spyOn(m.raw.vault, 'getMarkdownFiles');
    const all = vi.spyOn(m.raw.vault, 'getFiles');
    cleanup.push(() => {
        expect(inventory).not.toHaveBeenCalled();
        expect(all).not.toHaveBeenCalled();
        expect(m.writes).toEqual([]);
    });
    function note(name = 'Orbit - S01E01', fm: Record<string, unknown> = episode, content = body, directory = root) {
        const file = m.addFile(directory + '/' + name + '.md', '---\n' + stringifyYaml(fm) + '---\n\n' + content);
        file.parent!.children.push(file);
        fields.set(file.path, {...fm});
        if (plugin.runtimeReady) m.emit('changed', file, m.texts.get(file.path)!);
        return file as unknown as TFile;
    }
    function open(file: TFile, live: boolean, raw = false) {
        const containerEl = document.body.createDiv({cls: 'workspace-leaf-content'}), content = containerEl.createDiv({cls: 'view-content'});
        const mode = content.createDiv({cls: raw ? 'markdown-source-view' : live ? 'markdown-source-view is-live-preview' : 'markdown-reading-view'});
        const page = live ? mode : mode.createDiv({cls: 'markdown-preview-view'});
        const sizer = page.createDiv({cls: live ? 'cm-sizer' : 'markdown-preview-sizer'});
        const meta = (live ? sizer : sizer.createDiv({cls: 'mod-header'})).createDiv({cls: 'metadata-container'});
        const property = (key: string) => meta.createDiv({cls: 'metadata-property', text: key, attr: {'data-property-key': key}});
        const summary = property('Summary'), other = property('Other');
        const text = m.texts.get(file.path)!, children: Component[] = [];
        const view = Object.assign(new MarkdownView({} as WorkspaceLeaf), {file, containerEl, contentEl: content,
            getMode: () => live ? 'source' : 'preview', getState: () => ({source: raw}), getViewData: () => text});
        const leaf = {view} as unknown as WorkspaceLeaf;
        leaves.push(leaf);
        const editor = live ? new EditorView({parent: mode, state: EditorState.create({doc: text, selection: {anchor: text.length},
            extensions: [editorInfoField.init(() => ({file, app: m.app} as MarkdownFileInfo)), editorLivePreviewField.init(() => !raw), ...extensions]})}) : null;
        if (editor) Object.assign(view, {editor: {cm: editor}});
        const sourceMode = (value: boolean) => {
            raw = value;
            mode.toggleClass('is-live-preview', !raw);
            editor!.dispatch({effects: modeChange.of(!raw)});
            m.emit('layout-change');
        };
        const close = () => {
            if (!leaves.includes(leaf)) return;
            leaves.splice(leaves.indexOf(leaf), 1);
            for (const child of children.splice(0).reverse()) child.unload();
            editor?.destroy();
            containerEl.remove();
            m.emit('layout-change');
        };
        cleanup.push(close);
        m.emit('file-open', file);
        m.emit('layout-change');
        let scroll = 17.5;
        const section = sizer.createDiv();
        const draw = () => {
            for (const child of children.splice(0).reverse()) child.unload();
            section.removeClass('library-section-hidden');
            section.empty();
            const part = (source: string, html: string) => {
                const element = section.createDiv(), lineStart = text.split('\n').indexOf(source);
                element.innerHTML = html;
                const ctx = {docId: file.path, sourcePath: file.path, frontmatter: fields.get(file.path),
                    getSectionInfo: () => ({text, lineStart, lineEnd: lineStart + 1}),
                    addChild: (child: Component) => {child.load(); children.push(child);}} as unknown as MarkdownPostProcessorContext;
                for (const process of processors) void process(element, ctx);
            };
            part('> [!summary]', '<div class="callout" data-callout="summary"><div class="callout-content">Callout spoiler</div></div>');
            part('---', '<hr>');
            if (text.includes('## Best Picture')) {
                part('## Best Picture', '<h2>Best Picture</h2>');
                part('- [[Tide]] (Winner)', '<ul><li><a href="Tide">Tide</a> (Winner)</li></ul>');
            }
            if (text.includes('## Details')) part('| Field | Value |',
                '<table><thead><tr><th>Field</th><th>Value</th></tr></thead><tbody><tr><td>Year</td><td>2020</td></tr></tbody></table>');
        };
        const rerender = vi.fn(() => {scroll = 0; draw();});
        if (!live) {
            Object.assign(view, {previewMode: {rerender, getScroll: () => scroll, applyScroll: (value: number) => {scroll = value;}}});
            draw();
        }
        const block = () => {
            const el = sizer.createDiv();
            blocks.get('library')!('view media-header\n', el, {sourcePath: file.path, docId: file.path,
                frontmatter: fields.get(file.path), getSectionInfo: () => null,
                addChild: (child: Component) => {child.load(); children.push(child);}});
            return el;
        };
        return {containerEl, mode, page, editor, view, sourceMode, summary, other, section, rerender, scroll: () => scroll, block,
            button: () => mode.querySelector('.library-spoiler-show')};
    }
    function settings() {
        const parent = document.body.createDiv(), panel = new SettingsPanel(m.app, plugin, {containerEl: parent});
        Object.assign(panel, {connections() {}, observations() {}, about() {}});
        const toggles = new Map<string, ToggleComponent>(), rows: Setting[] = [];
        vi.spyOn(Setting.prototype, 'addDropdown').mockImplementation(function (this: Setting, build) {
            build(new DropdownComponent(this.controlEl) as never);
            return this;
        });
        vi.spyOn(Setting.prototype, 'addButton').mockImplementation(function (this: Setting, build) {
            build(new ButtonComponent(this.controlEl) as never);
            return this;
        });
        vi.spyOn(Setting.prototype, 'addToggle').mockImplementation(function (this: Setting, build) {
            const control = new ToggleComponent(this.controlEl);
            toggles.set(this.name, control);
            rows.push(this);
            build(control as never);
            return this;
        });
        Object.assign(plugin, {settingTab: {containerEl: parent, refresh: () => panel.refresh(), hide: () => panel.hide()}});
        panel.display();
        const row = rows.find(r => r.name === label);
        expect(row).toBeDefined();
        expect(row!.desc).toBe(plugin.settings.plainMarkdown
            ? 'Plain view hides headers, widgets and links on media notes. Your choices below are saved.'
            : 'Hide headers and widgets and show Library blocks as text in Reading view and Live Preview. Your files stay the same.');
        const output = rows.find(r => r.name === outputLabel)!;
        expect(output.desc).toBe('Save properties and plain Markdown without Library or Bases blocks. Existing notes and indexes stay the same.');
        expect(output.settingEl.previousElementSibling?.querySelector('[data-fd-control="arrange-note-templates"]')).toBeTruthy();
        expect(row!.desc).not.toMatch(/spoiler/iu);
        expect(row!.settingEl.parentElement!.firstElementChild).toBe(row!.settingEl);
        return {panel, output: () => toggles.get(outputLabel)!, titles: () => toggles.get("Always show titles in headers")!, toggle: () => toggles.get(label)!, appearance: () => parent.querySelector<HTMLSelectElement>('select[aria-label="Folio appearance"]')!};
    }
    async function external(plainMarkdown: boolean) {
        disk = JSON.stringify({...JSON.parse(disk), plainMarkdown});
        await plugin.onExternalSettingsChange();
        await tick();
    }
    return {m, plugin, note, open, settings, external, existing, disk: () => JSON.parse(disk), fail: (when: string) => {failure = when;}};
}

it('only enables plain Markdown for an explicit boolean and retains the chosen header', () => {
    for (const value of [undefined, null, false, 'true', 1, true]) {
        expect(normalizeSettings({plainMarkdown: value, markdownOnlyNewNotes: value, productionHeader: false, productionHeaderChosen: true}))
            .toMatchObject({plainMarkdown: value === true, markdownOnlyNewNotes: value === true, productionHeader: false});
    }
});

function stubHeaderIcons() {
    vi.stubGlobal('createSvg', (tag: string) => {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
        return Object.assign(el, {createSvg: (child: string) => el.appendChild(document.createElementNS(el.namespaceURI, child))});
    });
}

it.each(['Library/TV', 'My TV'])('supplies an Episode body in both modes in %s without touching its Markdown', async root => {
    stubHeaderIcons();
    const h = await setup(root, true);
    const file = h.note('Orbit - S01E01', {...episode, Director: 'Alex Reed', Writer: ['Uma Gale'], Runtime: 41},
        '> [!summary]\n> Private plot.\n');
    const read = h.open(file, false), live = h.open(file, true);
    const sizer = read.section.parentElement!, footer = sizer.createDiv({cls: 'mod-footer'});
    const original = live.editor!.state.doc;
    const active = () => [read, live].map(p => p.mode.querySelector('.library-tv-body'));
    await vi.waitFor(() => expect(active().map(x => !!x)).toEqual([true, true]));
    for (const part of active()) {
        expect(part!.textContent).toContain('Alex Reed');
        expect(part!.textContent).toContain('Uma Gale');
        expect(part!.textContent).not.toContain('Private plot');
        expect(part!.parentElement!.hasAttribute('data-folio-appearance')).toBe(true);
    }
    const first = active()[0];
    footer.remove();
    await tick();
    const replacement = sizer.createDiv({cls: 'mod-footer'});
    await vi.waitFor(() => expect(replacement.querySelector('.library-tv-body')).toBe(first));
    live.sourceMode(true);
    expect(active()[1]).toBeNull();
    live.sourceMode(false);
    await vi.waitFor(() => expect(active()[1]).toBeTruthy());
    await h.external(true);
    await vi.waitFor(() => expect(active()).toEqual([null, null]));
    expect(live.editor!.state.doc).toBe(original);
    await h.external(false);
    await vi.waitFor(() => expect(active().map(x => x?.textContent.includes('Alex Reed'))).toEqual([true, true]));
    const end = original.length;
    live.editor!.dispatch({changes: {from: end, insert: '\n## Credits\n\nMy own credits.\n'}});
    await vi.waitFor(() => expect(active()[1]?.textContent).not.toContain('Alex Reed'));
    expect(active()[0]?.textContent).toContain('Alex Reed');
    expect(live.editor!.state.doc.toString()).toBe(original.toString() + '\n## Credits\n\nMy own credits.\n');
});

it('applies the saved link style and sources in Reading and Live Preview without remounting either editor', async () => {
    stubHeaderIcons();
    const h = await setup('Library/TV', true);
    const file = h.note('Night Crossing', {Type:'Movie', Title:'Night Crossing', Status:'Queue', tmdb_id:27}, body, 'Library/Movies');
    const read = h.open(file, false), live = h.open(file, true);
    h.settings();
    const find = (page: typeof read) => page.mode.querySelector<HTMLElement>('.library-header-links')!;
    await vi.waitFor(() => expect([read,live].map(find).every(Boolean)).toBe(true));
    const rows = [read,live].map(find), doc = live.editor!.state.doc;
    const first = rows.map(row=>row.querySelector('a'));
    const quick = [read,live].map(page=>page.mode.querySelector<HTMLButtonElement>('.library-header-tools > button[data-tool="Note"]')!);
    expect(quick.map(b=>b?.textContent)).toEqual(['Quick note', 'Quick note']);
    expect(rows.every(row=>row.textContent.includes('Rotten Tomatoes'))).toBe(true);
    const style = document.querySelector<HTMLSelectElement>('.library-link-settings select[aria-label="Link style"]')!;
    style.value = 'icons';
    style.dispatchEvent(new Event('change'));
    await vi.waitFor(()=>expect(rows.every(row=>row.hasClass('is-icon-links'))).toBe(true));
    const set = (name: string) => document.querySelector<HTMLElement>('.library-link-settings [aria-label="'+name+' for Movies"]')!.click();
    set('Rotten Tomatoes');
    set('Metacritic');
    await vi.waitFor(() => expect(rows.every(row=>!row.querySelector('[aria-label="Rotten Tomatoes"]') &&
        !!row.querySelector('[aria-label=Metacritic]'))).toBe(true));
    expect(h.disk()).toMatchObject({linkIcons:true, headerLinks:{'movie/Rotten Tomatoes':false,'movie/Metacritic':true}});
    expect(quick.every(b=>b.isConnected && !b.hidden && b.textContent==='Quick note')).toBe(true);
    set('Quick note');
    await vi.waitFor(() => expect(quick.every(b=>b.hidden)).toBe(true));
    expect(h.disk()).toMatchObject({headerLinks:{'movie/Quick note':false}});
    set('Quick note');
    await vi.waitFor(() => expect(quick.every(b=>b.isConnected && !b.hidden)).toBe(true));
    expect([read,live].every((page,i)=>find(page)===rows[i] && find(page).querySelector('a')===first[i])).toBe(true);
    expect(live.editor!.state.doc).toBe(doc);
    expect(h.m.writes).toHaveLength(0);
});

it('shows media titles by default and changes only the chosen preference across both live headers', async () => {
    stubHeaderIcons();
    const h = await setup('Library/TV', true);
    const file = h.note();
    const read = h.open(file, false), live = h.open(file, true);
    const headers = () => [read, live].map(page => page.mode.querySelector<HTMLElement>('[data-library-header-kind=tv-episode]')!);
    const {titles} = h.settings();
    expect(titles()?.getValue()).toBe(true);
    await vi.waitFor(() => expect(headers().every(Boolean)).toBe(true));
    const original = headers(), doc = live.editor!.state.doc;
    const old = h.disk();
    for (const on of [false, true]) {
        titles().toggleEl.click();
        await tick();
        expect(titles().getValue()).toBe(on);
        expect(h.plugin.settings.showMediaTitles).toBe(h.disk().showMediaTitles);
        expect(h.disk()).toMatchObject(old);
        expect(h.disk().showMediaTitles).toBe(on ? undefined : false);
        expect(headers().every((root, i) => root === original[i] && root.classList.contains('is-inline-title-only') === !on)).toBe(true);
        expect(live.editor!.state.doc).toBe(doc);
        expect(h.plugin.settings.plainMarkdown).toBe(false);
    }
});
it('accepts only an explicit false for the inline title preference', () => {
    for (const v of [undefined, null, true, 0, 'false', false])
        expect(normalizeSettings({showMediaTitles: v}).showMediaTitles).toBe(v === false ? false : undefined);
});
it.each(['before', 'after'])('recovers the confirmed media title choice when a write fails %s publication', async when => {
    const h = await setup(), {titles} = h.settings();
    h.fail(when);
    titles().toggleEl.click();
    await tick();
    expect(titles().getValue()).toBe(when !== 'after');
    expect(h.disk().showMediaTitles).toBe(when === 'after' ? false : undefined);
    expect(h.plugin.settings.showMediaTitles).toBe(h.disk().showMediaTitles);
});

it.each(['My TV', 'Library/TV'])('toggles open Reading and Live Preview, preserves drafts, native callouts and the independent Header choice in %s', async root => {
    const h = await setup(root), file = h.note(), read = h.open(file, false), live = h.open(file, true);
    const other = h.open(h.note('Notebook', {Type: 'book'}, body, 'Elsewhere'), false);
    const cm = live.editor!;
    cm.dispatch({changes: {from: cm.state.doc.length, insert: 'Unsaved draft'}, selection: {anchor: cm.state.doc.length + 3}});
    const {doc, selection} = cm.state, snapshot = vi.spyOn(cm, 'scrollSnapshot');
    await tick();
    expect(read.button()).toBeNull();
    expect(live.button()).toBeNull();
    const {toggle} = h.settings(), disk = h.disk();
    expect(toggle().getValue()).toBe(false);
    for (const plain of [true, false]) {
        toggle().toggleEl.click();
        await tick();
        expect(h.disk()).toMatchObject({...disk, plainMarkdown: plain});
        expect(h.plugin.settings.productionHeader).toBe(false);
        expect(h.plugin.settings).not.toHaveProperty('hideSpoilers');
        expect(h.disk()).toHaveProperty('hideSpoilers', true);
        expect([hidden(read.summary), hidden(live.summary), !!read.button(), !!live.button()]).toEqual(Array(4).fill(false));
        expect(read.scroll()).toBe(17.5);
        expect(read.section.querySelector('.callout')!.textContent).toContain('Callout spoiler');
        if (plain) {
            expect(read.containerEl.hasAttribute('data-library-plain')).toBe(true);
            expect(live.containerEl.hasAttribute('data-library-plain')).toBe(true);
            expect(read.section.querySelector('.library-section-hidden, [data-library-section], .library-summary-callout')).toBeNull();
            expect(cm.contentDOM.textContent).toContain('Callout spoiler');
        }
        expect(snapshot).toHaveBeenCalled();
        expect(cm.state.doc).toBe(doc);
        expect(cm.state.selection.eq(selection)).toBe(true);
        expect(other.rerender).not.toHaveBeenCalled();
        await h.plugin.onExternalSettingsChange();
        expect(toggle().getValue()).toBe(plain);
    }
});

it.each(['before', 'after'])('reconciles a failed save %s publication, without leaking the edit to a later save', async when => {
    const h = await setup(), file = h.note(), read = h.open(file, false), {toggle} = h.settings();
    const stale = toggle();
    h.fail(when);
    stale.toggleEl.click();
    await tick();
    h.fail('');
    expect(toggle()).not.toBe(stale);
    stale.toggleEl.click();
    h.plugin.settings.renderBlocks = false;
    await h.plugin.saveSettings();
    await h.plugin.onExternalSettingsChange();
    expect(h.disk().plainMarkdown ?? false).toBe(when === 'after');
    if (when === 'before') expect(h.disk()).not.toHaveProperty('plainMarkdown');
    expect(toggle().getValue()).toBe(when === 'after');
    expect(read.button()).toBeNull();
    expect(hidden(read.summary)).toBe(false);
});

it('opens from stored plain mode, suppresses typed blocks, then repaints an existing Live Preview block on external changes', async () => {
    const h = await setup('Library/TV', true, true), file = h.note(), live = h.open(file, true);
    const run = vi.spyOn(h.plugin.runner, 'run').mockImplementation(async el => {el.setText('Rendered block');});
    const el = live.block();
    await tick();
    expect(run).not.toHaveBeenCalled();
    expect(el.querySelector('pre code')?.textContent).toBe('view media-header\n');
    expect(live.button()).toBeNull();
    await h.external(false);
    expect(el.textContent).toBe('Rendered block');
    await h.external(true);
    expect(el.querySelector('pre code')?.textContent).toBe('view media-header\n');
    expect(live.containerEl.querySelector('.library-auto-header, .library-has-header')).toBeNull();
});

it('restores title, properties and source when switching modes even with the Library header enabled', async () => {
    const h = await setup('Library/TV', true), file = h.note(undefined, {...episode, notetoolbar: 'Media', cssclasses: ['library-page-title', 'personal']});
    const live = h.open(file, true, true), title = live.mode.createDiv({cls: 'inline-title', text: 'Orbit'});
    const source = () => {
        expect(live.mode.hasClass('personal')).toBe(true);
        expect(live.mode.hasClass('library-note-toolbar')).toBe(false);
        expect(hidden(title) || hidden(live.summary) || hidden(live.other)).toBe(false);
        expect(live.containerEl.hasClass('library-has-header')).toBe(false);
        expect(live.containerEl.querySelector('.library-has-header,.library-auto-header,.library-keeps-toolbar,.library-live-widget')).toBeNull();
        expect(live.editor!.contentDOM.textContent).toContain('Callout spoiler');
    };
    await tick();
    source();
    live.sourceMode(false);
    await vi.waitFor(() => expect(live.mode.querySelector('.library-auto-header')).not.toBeNull());
    expect(hidden(title)).toBe(true);
    live.sourceMode(true);
    await tick();
    source();
    live.sourceMode(false);
    await vi.waitFor(() => expect(live.mode.querySelector('.library-auto-header')).not.toBeNull());
    const snapshot = live.editor!.scrollSnapshot.bind(live.editor);
    const anchored = vi.spyOn(live.editor!, 'scrollSnapshot').mockImplementationOnce(() => {
        expect(live.mode.querySelector('.library-auto-header')).not.toBeNull();
        return snapshot();
    });
    await h.external(true);
    await tick();
    expect(anchored).toHaveBeenCalled();
    source();
    await h.external(false);
    await vi.waitFor(() => expect(live.mode.querySelectorAll('.library-auto-header')).toHaveLength(1));
});

it('keeps unrelated Areas reference body text visible in Source and Live Preview', async () => {
    const h = await setup(), file = h.note('Person', {Type: 'person'}, '# Person\n\nText', 'Areas/People');
    const live = h.open(file, true, true);
    expect(live.editor!.contentDOM.textContent).toContain('# Person');
    live.sourceMode(false);
    expect(live.editor!.contentDOM.textContent).toContain('# Person');
    live.sourceMode(true);
    expect(live.editor!.contentDOM.textContent).toContain('# Person');
});

it.each([['movie', 'Library/Movies'], ['book', 'Library/Books'], ['game', 'Library/Video Games']])(
    'restores the Markdown table, callout and line breaks in both open modes of a %s', async (Type, folder) => {
        const h = await setup('Library/TV', true), file = h.note('Orbit', {Type, Status: 'Queue'},
            body + '\n---\n\n## Details\n\n| Field | Value |\n| --- | --- |\n| Year | 2020 |\n\n## Notes\nEnd', folder);
        const read = h.open(file, false), live = h.open(file, true);
        const table = () => read.section.querySelector('table'), widget = () => live.mode.querySelector('.library-live-widget');
        await tick();
        expect(read.section.querySelector('hr')!.closest('.library-section-hidden')).toBeNull();
        expect(read.section.querySelector('.library-facts')).not.toBeNull();
        expect(widget()).not.toBeNull();
        const {toggle, appearance} = h.settings(), look = appearance().value;
        toggle().toggleEl.click();
        await tick();
        expect(appearance().value).toBe(look);
        expect(table()?.textContent).toContain('2020');
        expect(read.section.querySelector('[data-library-section],.library-section-hidden,.library-facts,.library-auto-header')).toBeNull();
        expect(read.section.querySelector('.callout')).not.toBeNull();
        expect(widget()).toBeNull();
        expect(live.editor!.contentDOM.textContent).toContain('| Year | 2020 |');
        expect(live.editor!.contentDOM.textContent).toContain('---');
        expect(h.plugin.settings.productionHeader).toBe(true);
        toggle().toggleEl.click();
        await tick();
        expect(read.section.querySelector('hr')!.closest('.library-section-hidden')).toBeNull();
        expect(read.section.querySelector('.library-facts')).not.toBeNull();
        expect(widget()).not.toBeNull();
    });

it('only suppresses blocks on selected media titles, including a legacy film without a Type', async () => {
    const h = await setup('My TV', true, true);
    const run = vi.spyOn(h.plugin.runner, 'run').mockImplementation(async el => {el.setText('Still rendered');});
    const titles = [
        h.note('A', {Type: 'book'}, body, 'My books'),
        h.note('B', {Type: 'game', Status: 'Queue'}, body, 'My games'),
        h.note('C', {Type: 'Movie'}, body, 'My films'),
        h.note('D', {tmdb_id: 23}, body, 'My films'),
        h.note('Season', {Type: 'TV', Season: 2, Show: 'Orbit'}),
        h.note('Series', {Type: 'TV', Series: true}),
    ];
    const others = [
        h.note('Unaffiliated', {Type: 'movie'}, body, 'Elsewhere'),
        h.note('Notebook', {Type: 'journal'}, body, 'My films'),
        h.note('Playlist', {Type: 'playlist'}, body, 'Library/Movies/Playlists'),
        h.note('Hub', {}, body, 'Library'),
    ];
    const blocks = [...titles, ...others].map(file => h.open(file, true).block());
    await tick();
    expect(blocks.map(el => el.textContent)).toEqual([...titles.map(() => 'view media-header\n'), ...others.map(() => 'Still rendered')]);
    expect(run).toHaveBeenCalledTimes(others.length);
    await h.external(false);
    expect(run).toHaveBeenCalledTimes(others.length + titles.length);
});

it('removes retained Library sections in a restored Reading leaf as stored settings become ready', async () => {
    const h = await setup('My TV', true, true, true), existing = h.existing!;
    expect(existing.rerender).toHaveBeenCalled();
    expect(existing.section.hasClass('library-section-hidden')).toBe(false);
    expect(existing.scroll()).toBe(17.5);
    expect(existing.containerEl.querySelector('.library-auto-header, .library-has-header, .library-spoiler-show, [data-library-section]')).toBeNull();
});

it('does not reinstall a stale or parked header after a mode change or a title replacement', async () => {
    const h = await setup('Library/TV', true);
    const file = h.note(undefined, {...episode, cssclasses: ['library-page-title', 'personal']});
    const read = h.open(file, false);
    await vi.waitFor(() => expect(read.mode.querySelector('.library-auto-header')).not.toBeNull());
    const mod = read.page.querySelector<HTMLElement>('.mod-header')!, parent = mod.parentElement!;
    mod.remove();
    await tick();
    const {toggle} = h.settings();
    toggle().toggleEl.click();
    await tick();
    parent.prepend(mod);
    for (const name of ['Orbit', 'Orbit renamed']) {
        const title = mod.createDiv({cls: 'inline-title', text: name});
        await tick();
        expect(hidden(title)).toBe(false);
        expect(read.page.hasClass('personal')).toBe(true);
        expect(read.page.hasClass('library-page-title')).toBe(true);
        expect(read.containerEl.querySelector('.library-auto-header, .library-has-header, .library-awaiting-header')).toBeNull();
        title.remove();
    }
    toggle().toggleEl.click();
    await vi.waitFor(() => expect(read.mode.querySelectorAll('.library-auto-header')).toHaveLength(1));
});

it('applies a confirmed edit after the panel closes, without an optimistic redraw or leaking it to another save', async () => {
    const h = await setup(), file = h.note(), live = h.open(file, true), {toggle, panel} = h.settings();
    const adapter = h.m.raw.vault.adapter as unknown as {process(path: string, edit: (text: string) => string): Promise<string>};
    const process = adapter.process;
    let release!: () => void;
    const gate = new Promise<void>(done => {release = done;});
    const save = vi.spyOn(adapter, 'process').mockImplementationOnce(async (path, edit) => {
        await gate;
        return process(path, edit);
    });
    toggle().toggleEl.click();
    toggle().toggleEl.click();
    panel.hide();
    await tick();
    expect(h.plugin.settings.plainMarkdown).toBe(false);
    expect(live.button()).toBeNull();
    expect(live.containerEl.hasAttribute('data-library-plain')).toBe(false);
    h.plugin.settings.renderBlocks = false;
    const pending = h.plugin.saveSettings();
    release();
    await pending;
    await tick();
    expect(save).toHaveBeenCalledTimes(2);
    expect(live.button()).toBeNull();
    expect(live.containerEl.hasAttribute('data-library-plain')).toBe(true);
    expect(h.disk()).toMatchObject({plainMarkdown: true, renderBlocks: false});
});

it('persists new note output independently from existing display preferences and restores it on reload', async () => {
    const h = await setup('My TV', true, true);
    const {output, toggle} = h.settings();
    expect(output().getValue()).toBe(false);
    expect(h.disk()).not.toHaveProperty('markdownOnlyNewNotes');
    const before = h.disk();
    output().toggleEl.click();
    await tick();
    expect(h.disk()).toMatchObject({...before, markdownOnlyNewNotes: true});
    expect(h.plugin.settings).toMatchObject({plainMarkdown: true, markdownOnlyNewNotes: true, renderBlocks: true});
    await h.external(false);
    expect(output().getValue()).toBe(true);
    expect(toggle().getValue()).toBe(false);
    output().toggleEl.click();
    await tick();
    expect(h.disk().markdownOnlyNewNotes ?? false).toBe(false);
    expect(h.plugin.settings).toMatchObject({plainMarkdown: false, markdownOnlyNewNotes: false, renderBlocks: true});
});

it.each(['before', 'after'])('reconciles new note output when storage fails %s the write', async when => {
    const h = await setup();
    const {output} = h.settings();
    h.fail(when);
    output().toggleEl.click();
    await tick();
    expect(output().getValue()).toBe(when === 'after');
    expect(h.plugin.settings.markdownOnlyNewNotes).toBe(when === 'after');
    expect(h.disk().markdownOnlyNewNotes ?? false).toBe(when === 'after');
});

it.each(['Library/Research', 'Library/Movies', MOVIE_PREVIEW_ROOT.split('/').slice(0, -1).join('/'), 'Library/TV'])(
    'leaves ordinary notes untouched in both modes under %s', async folder => {
        const h = await setup('My TV', true);
        const file = h.note('Plan', {Type: 'project', Series: true, tags: ['TV/Series'], notetoolbar: 'Bar'},
            '> [!summary]\n> Callout spoiler\n\n==EXAMPLE==\n\n---\n\n## Details\n\n| Field | Value |\n| --- | --- |\n| Year | 2020 |', folder);
        const read = h.open(file, false), live = h.open(file, true);
        await tick();
        for (const page of [read, live]) {
            expect(page.containerEl.querySelector('.library-has-header,.library-auto-header,.library-note-toolbar,.library-section-hidden,.library-facts,.library-live-widget,[data-library-section]')).toBeNull();
        }
        expect(read.section.querySelector('hr')).not.toBeNull();
        expect(read.section.querySelector('table')?.textContent).toContain('2020');
        expect(read.section.querySelector('.callout')?.textContent).toContain('Callout spoiler');
        expect(live.editor!.contentDOM.textContent).toContain('==EXAMPLE==');
        expect(live.editor!.contentDOM.textContent).toContain('---');
    });

it.each(['Academy Awards', '2024 Academy Awards'])('keeps legacy %s Markdown visible in both modes', async title => {
    const h = await setup('Library/TV', true);
    const file = h.note(title, title === 'Academy Awards' ? {} : {Type: 'Academy Awards'},
        '# ' + title + '\n\n## Best Picture\n- [[Tide]] (Winner)\n\nMy comments.', 'Library/Movies/Playlists/Academy Awards');
    const read = h.open(file, false), live = h.open(file, true);
    await tick();
    for (const page of [read, live]) {
        expect(page.containerEl.querySelector('.library-auto-header,.library-section-hidden,.library-live-widget,.library-awards-ceremony,.library-awards-index,[data-library-section]')).toBeNull();
    }
    expect(read.section.querySelector('h2')?.textContent).toBe('Best Picture');
    expect(read.section.querySelector('li')?.textContent).toBe('Tide (Winner)');
    expect(read.section.querySelector('a')?.getAttribute('href')).toBe('Tide');
    expect(live.editor!.contentDOM.textContent).toContain('- [[Tide]] (Winner)');
    expect(live.editor!.contentDOM.textContent).toContain('My comments.');
    expect(live.editor!.state.doc.toString()).toBe(h.m.texts.get(file.path));
});
