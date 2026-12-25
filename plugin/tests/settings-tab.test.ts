import {beforeEach,expect,it,vi} from 'vitest';
import {createMockApp,installObsidianDom,Notice,SecretComponent,Setting,TFolder} from './obsidian-mock';
import {SettingsPanel} from '../src/settings-tab';
import {SettingsEdit} from '../src/settings-edit';
import type {MediaFolderSelection} from '../src/media-folders';
import {createKeys} from '../src/keys';
import {DEFAULT_SETTINGS,METADATA_CREDENTIALS} from '../src/settings';
vi.mock('obsidian',async original=>{
 const actual=await original<Record<string,unknown>>();
 class ToggleComponent {
  toggleEl:HTMLElement;on=false;change?:(on:boolean)=>unknown;
  constructor(parent:HTMLElement){this.toggleEl=parent.createDiv({cls:'checkbox-container',attr:{tabindex:'0',role:'switch'}});this.toggleEl.onclick=()=>{this.setValue(!this.on);void this.change?.(this.on);};}
  setValue(on:boolean){this.on=on;this.toggleEl.setAttribute('aria-checked',String(on));return this;}
  onChange(fn:(on:boolean)=>unknown){this.change=fn;return this;}
 }
 return {...actual,ToggleComponent};
});
beforeEach(()=>{installObsidianDom();document.body.replaceChildren();});

it.each([
    ['encrypted', 'in keychain', 'encrypted keychain'],
    ['memory', 'in memory only', 'in memory only'],
    ['unknown', 'set', 'Obsidian'],
    ['unavailable', 'set', 'Obsidian'],
])('only offers Secret Storage choices and reports %s storage without reading personal configuration', (mode, label, hint) => {
    const mock = createMockApp();
    const values = new Map<string, string>();
    const read = vi.spyOn(mock.raw.vault.adapter, 'read');
    const setSecret = vi.fn((id: string, value: string) => { values.set(id, value); });
    const capability = mode === 'unknown' ? {} : {isEncryptionAvailable() {
        if (mode === 'unavailable') throw new Error('Capability unavailable');
        return mode === 'encrypted';
    }};
    const oldBinding = 'jack-library.secret-link.v1.jack-library-google-books';
    const links = new Map<string,string>([[oldBinding, 'previous-book-key']]);
    const getSecret = vi.fn((id: string) => values.get(id) ?? null);
    Object.assign(mock.raw, {loadLocalStorage: (id:string) => links.get(id), saveLocalStorage: (id:string, value:string) => links.set(id,value), secretStorage: {...capability, getSecret, setSecret}});
    values.set('jack-library-tmdb', ' \t ');
    const parent = document.body.createDiv();
    const panel = new SettingsPanel(mock.app, {settings: structuredClone(DEFAULT_SETTINGS)} as never, {containerEl: parent});
    const rows: Setting[] = [];
    const setName = Setting.prototype.setName;
    vi.spyOn(Setting.prototype, 'setName').mockImplementation(function (this: Setting, name) {
        rows.push(this);
        return setName.call(this, name);
    });
    const controls: SecretComponent[] = [];
    const onChange = SecretComponent.prototype.onChange;
    vi.spyOn(SecretComponent.prototype, 'onChange').mockImplementation(function (this: SecretComponent, listener) {
        controls.push(this);
        return onChange.call(this, listener);
    });
    const render = () => (panel as unknown as {connections(el: HTMLElement): void}).connections(parent);
    render();
    expect(rows.map(row => row.name)).toEqual([
        'Where keys are kept', 'TMDB API key', 'Check for new TV episodes', 'IGDB client ID',
        'IGDB client secret', 'Google Books API key', 'Open Library', 'Wikipedia', 'Metadata cache',
    ]);
    expect(controls.map(control => control.value)).toEqual([
        'jack-library-tmdb', 'jack-library-igdb-client-id',
        'jack-library-igdb-client-secret', '',
    ]);
    expect(rows[0].desc).toContain(hint);
    expect(rows.filter(row => ['TMDB API key', 'IGDB client ID', 'IGDB client secret', 'Open Library'].includes(row.name)).map(row => row.desc)).toEqual([
        'Movies and TV · v3 API key · not set',
        'Games · Twitch app · not set', 'Games · Same Twitch app · not set',
        'Receives book searches and requests for details and covers. No key needed.',
    ]);
    expect(setSecret).not.toHaveBeenCalled();
    values.set('fixture-selected-id', 'fixture-value');
    values.set('fixture-blank-id', '   ');
    for (const [index, control] of controls.entries()) {
        control.change?.('fixture-selected-id');
        const id = METADATA_CREDENTIALS[index].id;
        expect(createKeys(mock.app).get(id)).toBe('fixture-value');
        values.set('fixture-selected-id','rotated');
        expect(createKeys(mock.app).get(id)).toBe('rotated');
        values.set('fixture-selected-id','fixture-value');
        expect(rows.find(row => row.name === METADATA_CREDENTIALS[index].label)!.desc.endsWith(' · ' + label)).toBe(true);
        control.change?.('fixture-blank-id');
        expect(createKeys(mock.app).get(id)).toBe('fixture-value');
        control.change?.('removed');
        expect(createKeys(mock.app).get(id)).toBe('fixture-value');
        control.change?.(null);
        expect(createKeys(mock.app).get(id)).toBeNull();
        expect(values.get('fixture-selected-id')).toBe('fixture-value');
        expect(rows.find(row => row.name === METADATA_CREDENTIALS[index].label)!.desc).toMatch(/not set$/u);
    }
    controls[0].change?.('fixture-selected-id');
    expect(setSecret).not.toHaveBeenCalled();
    expect([...links.values()]).toEqual(['previous-book-key','fixture-selected-id','!unlinked','!unlinked','!unlinked']);
    const writes = setSecret.mock.calls.length;
    parent.empty();
    rows.length = 0;
    render();
    expect(setSecret).toHaveBeenCalledTimes(writes);
    expect(rows[1].desc).toBe('Movies and TV · v3 API key · ' + label);
    expect(controls[4].value).toBe('fixture-selected-id');
    values.delete('fixture-selected-id');
    values.set('jack-library-tmdb','old-slot');
    expect(createKeys(mock.app).get('jack-library-tmdb')).toBeNull();
    controls[0].change?.(null);
    expect(links.get('jack-library.secret-link.v1.jack-library-tmdb')).toBe('fixture-selected-id');
    expect(links.get(oldBinding)).toBe('previous-book-key');
    expect(getSecret).not.toHaveBeenCalledWith('previous-book-key');
    expect(getSecret).not.toHaveBeenCalledWith('jack-library-google-books');
    expect(read).not.toHaveBeenCalled();
    expect(mock.writes).toEqual([]);
});

function setup(){
 const mock=createMockApp(),scroller=document.body.createDiv({cls:'vertical-tab-content'}),containerEl=scroller.createDiv();
 const plugin={settings:structuredClone(DEFAULT_SETTINGS),saveSettings:vi.fn(async()=>undefined)};
 const panel=new SettingsPanel(mock.app,plugin as never,{containerEl});
 const display=vi.spyOn(panel,'display').mockImplementation(()=>{containerEl.empty();(panel as unknown as {layout(el:HTMLElement):void}).layout(containerEl);containerEl.querySelector("details")!.open=true;});
 display();return {plugin,scroller,containerEl,display};
}
it.each(['reset', 'move'])('a delayed %s cannot reopen Settings or take focus from a newer display', async action => {
    for (const reopen of [false, true]) {
        const mock = createMockApp(), containerEl = document.body.createDiv();
        let finish!: () => void;
        const pending = new Promise<void>(resolve => {finish = resolve;});
        const plugin = {settings: structuredClone(DEFAULT_SETTINGS), saveSettings: vi.fn(() => pending)};
        if (action === 'reset') plugin.settings.layouts.movie[1].on = false;
        const panel = new SettingsPanel(mock.app, plugin as never, {containerEl});
        Object.assign(panel, {connections() {}, behaviour() {}, about() {}});
        const display = vi.spyOn(panel, 'display');
        const buttons = vi.spyOn(Setting.prototype, 'addButton');
        try {
            panel.display();
            const reset = (buttons.mock.instances as Setting[]).flatMap(row => row.controls).find(row => row.value === 'Reset order');
            if (action === 'reset') reset!.click!();
            else containerEl.querySelector<HTMLButtonElement>('[data-layout-control=down]')!.click();
            expect(plugin.saveSettings).toHaveBeenCalledOnce();
            if (reopen) panel.display();
            else panel.hide();
            const before = containerEl.firstElementChild;
            const focus = document.body.createEl('button');
            focus.focus();
            finish();
            await pending;
            await Promise.resolve();
            expect(display).toHaveBeenCalledTimes(reopen ? 2 : 1);
            expect(containerEl.firstElementChild).toBe(before);
            expect(document.activeElement).toBe(focus);
            focus.remove();
        } finally {
            buttons.mockRestore();
            panel.hide();
            containerEl.remove();
        }
    }
});

it('offers layout reset without a personal sample page shortcut',()=>{
 const buttons=vi.spyOn(Setting.prototype,'addButton');
 try {
  setup();
  const controls=(buttons.mock.instances as Setting[]).flatMap(row=>row.controls.filter(control=>control.click).map(control=>control.value));
  expect(controls).toEqual(['Reset order']);
 } finally {buttons.mockRestore();}
});
it('saves the toggle in place without replacing its focused node or scroll position',async()=>{
 const {plugin,scroller,containerEl,display}=setup(),row=containerEl.querySelector<HTMLElement>('.folio-layout-row')!,toggle=row.querySelector<HTMLElement>('[role=switch]')!;
 const quickNote=plugin.settings.layouts.movie[1];
 expect(toggle.textContent).toBe('Show Quick note');
 expect(toggle.getAttribute('aria-description')).toBe('Only changes the Reading view menu.');
 const badgeTexts = Array.from(containerEl.querySelectorAll('.folio-layout-row'), item => item.querySelector('.folio-layout-kind')?.textContent);
 expect(badgeTexts.length).toBeGreaterThan(1);
 expect(containerEl.querySelector('.folio-layout-kind')).toBeNull();
 scroller.scrollTop=280;toggle.focus();const before=quickNote.on;toggle.click();
 await vi.waitFor(()=>expect(plugin.saveSettings).toHaveBeenCalledOnce());
 expect(quickNote.on).toBe(!before);expect(plugin.settings.layouts.movie[0].on).toBe(true);expect(row.classList.contains('is-off')).toBe(before);
 expect(display).toHaveBeenCalledOnce();expect(document.activeElement).toBe(toggle);expect(scroller.scrollTop).toBe(280);
 expect(toggle.textContent).toMatch(/^Show /u);
});
it.each(['up','down'])('restores scroll and the moved row same %s control',async control=>{
 const {plugin,scroller,containerEl,display}=setup(),blocks=plugin.settings.layouts.movie,from=1,to=control==='up'?0:2,item=blocks[2];
 const plexIndex=blocks.findIndex(block=>block.id==='plex'),plex=blocks[plexIndex];
 const labels=[...containerEl.querySelectorAll('.folio-layout-name > span:first-child')].map(el=>el.textContent);
 expect(labels).toContain('Quick note');expect(labels).not.toContain('Plex');
 const button=containerEl.querySelectorAll('.folio-layout-row')[from].querySelector<HTMLButtonElement>(`[data-layout-control=${control}]`)!;
 scroller.scrollTop=275;button.focus();button.click();
 await vi.waitFor(()=>expect(button.isConnected).toBe(false));
 expect(display).toHaveBeenCalledOnce();
 expect(plugin.settings.layouts.movie[to+1]).toBe(item);expect(plugin.settings.layouts.movie[plexIndex]).toBe(plex);expect(document.activeElement).toBe(containerEl.querySelectorAll('.folio-layout-row')[to].querySelector(`[data-layout-control=${control}]`));expect(scroller.scrollTop).toBe(275);
});

it('keeps focus on Move up at the first row while refusing another move',async()=>{
 const {plugin,containerEl,display}=setup(),item=plugin.settings.layouts.movie[2];
 const button=containerEl.querySelectorAll('.folio-layout-row')[1].querySelector<HTMLButtonElement>('[data-layout-control=up]')!;
 button.click();
 await vi.waitFor(()=>expect(button.isConnected).toBe(false));
 expect(display).toHaveBeenCalledOnce();
 const up=containerEl.querySelector<HTMLButtonElement>('[data-layout-control=up]')!;
 expect(document.activeElement).toBe(up);expect(up.getAttribute('aria-disabled')).toBe('true');up.click();
 expect(plugin.settings.layouts.movie[1]).toBe(item);expect(plugin.saveSettings).toHaveBeenCalledOnce();
});

it('drop restores the source control from the settings owner document',async()=>{
 const {containerEl,display,scroller}=setup(),rows=containerEl.querySelectorAll<HTMLElement>('.folio-layout-row'),list=rows[0].parentElement!,button=rows[2].querySelector<HTMLElement>('[data-layout-control=down]')!;
 // Desktop Settings has a different owner document from the plugin module's global document.
 Object.defineProperty(list,'ownerDocument',{value:{activeElement:button}});
 scroller.scrollTop=250;rows[2].dispatchEvent(new Event('dragstart'));rows[3].dispatchEvent(new Event('drop',{cancelable:true}));
 await vi.waitFor(()=>expect(button.isConnected).toBe(false));
 expect(display).toHaveBeenCalledOnce();
 expect(document.activeElement).toBe(containerEl.querySelectorAll('.folio-layout-row')[3].querySelector('[data-layout-control=down]'));expect(scroller.scrollTop).toBe(250);
});

it.each(['newer','same','unreadable'])('About reads only the installed manifest and retains the local version for a %s manifest', async state => {
    const list = vi.fn(async () => ({files: ['Example/unused.json']}));
    const read = vi.fn(async () => {
        if (state === 'unreadable') throw Error('Unavailable');
        return JSON.stringify({version: state === 'newer' ? '1.0.1' : '1.0.0'});
    });
    const app = {loadLocalStorage: () => 'aaaaaaaaaaaa', vault: {configDir: 'custom-config', adapter: {list, read}}};
    const plugin = {manifest: {id:'jack-library',version:'1.0.0',plugin_runtime:{installedAt:'2026-10-31T21:53:00Z'}}};
    const host = document.body.createDiv(), panel = new SettingsPanel(app as never,plugin as never,{containerEl:host});
    const rows: Setting[] = [], original = Setting.prototype.setName;
    vi.spyOn(Setting.prototype,'setName').mockImplementation(function(this: Setting, name) {
        rows.push(this);
        return original.call(this,name);
    });
    (panel as unknown as {about(el:HTMLElement):void}).about(host);
    await new Promise(resolve => setTimeout(resolve,0));
    expect(list).not.toHaveBeenCalled();
    expect(read.mock.calls).toEqual([['custom-config/plugins/jack-library/manifest.json']]);
    expect(rows.map(row => row.name)).toEqual(['Version','Credits']);
    expect(rows[0].desc).toContain('1.0.0 · build test · installed');
    expect(rows[0].desc.includes('Version 1.0.1 is installed. Restart Obsidian to load it.')).toBe(state === 'newer');
});

it('shows Version and accessible provider Credits', async () => {
 const {SettingGroup} = await import('obsidian'); const groups:InstanceType<typeof SettingGroup>[]=[];
 const original=SettingGroup.prototype.setHeading;
 const spy=vi.spyOn(SettingGroup.prototype,'setHeading').mockImplementation(function(this:InstanceType<typeof SettingGroup>,heading:string|DocumentFragment){groups.push(this);return original.call(this,heading);});
 vi.stubGlobal('LIBRARY_BUILD','1234567890abcdef');
 const app={loadLocalStorage:()=>null,vault:{configDir:'.obsidian',adapter:{list:async()=>({files:[]}),read:async()=>'{}'}}};
 const host=document.body.createDiv(),panel=new SettingsPanel(app as never,{manifest:{id:'jack-library',version:'0.1.10'}} as never,{containerEl:host});
 (panel as unknown as {about(el:HTMLElement):void}).about(host);
 await new Promise(resolve=>setTimeout(resolve,0));
 const settings=(groups[0] as unknown as {settings:{name:string;desc:DocumentFragment}[]}).settings;
 expect(settings.map(row=>row.name)).toEqual(['Version','Credits']);
 const credits=settings[1].desc;
 const links=[...credits.querySelectorAll('a')];
 expect(links.map(link=>link.href)).toEqual(['https://www.themoviedb.org/','https://openlibrary.org/','https://www.igdb.com/','https://books.google.com/']);
 expect(links[0].querySelector('.library-tmdb-logo[role="img"][aria-label="TMDB"]')).not.toBeNull();
 expect(credits.querySelector('.library-tmdb-credit')?.textContent).toBe('This product uses the TMDB API but is not endorsed or certified by TMDB.');
 expect(credits.querySelector('.library-google-credit, [aria-label="Powered by Google"]')).toBeNull();
 expect(links[1].textContent).toBe('Book data and covers from Open Library.');
 expect(links[1].relList.contains('noopener')).toBe(true);
 expect(links[2].textContent).toBe('Game data provided by IGDB.');
 expect(credits.querySelector('[src], [srcset]')).toBeNull();
 spy.mockRestore();vi.unstubAllGlobals();
});

function folderEntry() {
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: {configurable: true, value(this: HTMLDialogElement) { this.open = true; }},
        close: {configurable: true, value(this: HTMLDialogElement) { this.open = false; }},
    });
    const mock = createMockApp(), {app} = mock;
    const folders = [new TFolder('Cinema'), new TFolder('Shelves')];
    for (const folder of folders) mock.files.set(folder.path, folder);
    Object.assign(app.vault, {
        configDir: '.obsidian', getAllFolders: () => folders,
        getFolderByPath: (path: string) => folders.find(folder => folder.path === path) ?? null,
    });
    const containerEl = document.body.createDiv();
    let saved: MediaFolderSelection | undefined;
    const readMediaFolders = vi.fn(async () => saved);
    const saveMediaFolders = vi.fn(async (_expected: MediaFolderSelection | undefined, next: MediaFolderSelection, active: () => boolean) => {
        if (!active()) return {kind: 'failed'};
        saved = next;
        return {kind: 'saved'};
    });
    const panel = new SettingsPanel(app, {readMediaFolders, saveMediaFolders} as never, {containerEl});
    vi.spyOn(panel, 'display').mockImplementation(() => {
        containerEl.empty();
        (panel as unknown as {mediaFolders(el: HTMLElement): void}).mediaFolders(containerEl);
    });
    panel.display();
    const entry = () => containerEl.querySelector<HTMLButtonElement>('[data-library-action="choose-media-folders"]')!;
    const dialog = () => document.querySelector<HTMLDialogElement>('dialog.library-media-folder-dialog[open]');
    const control = (label: string) => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent === label)!;
    const open = async () => {
        entry().focus();
        entry().click();
        await vi.waitFor(() => expect(dialog()).not.toBeNull());
    };
    const close = () => {
        panel.hide();
        Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
        Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    };
    return {panel, entry, dialog, control, open, close, readMediaFolders, saveMediaFolders, mock};
}

it('previews a Settings draft with real scoped admission, no body reads, and only the explicit Save on reopen', async () => {
    const h = folderEntry();
    try {
        const {app, raw, addFile, texts, writes, opened} = h.mock;
        const film = addFile('Cinema/Film.md', '# Handwritten review\n');
        const cold = addFile('Cinema/Cold.md', '# Another review\n');
        const other = addFile('Shelves/Other.md', '# Outside the draft\n');
        for (const file of [film, cold, other]) file.parent!.children.push(file);
        const before = [...texts];
        const roster = vi.spyOn(app.vault, 'getAllFolders');
        const forbidden = [vi.spyOn(raw.vault, 'read'), vi.spyOn(raw.vault, 'cachedRead'), vi.spyOn(raw.vault.adapter, 'read'),
            vi.spyOn(raw.vault, 'getMarkdownFiles'), vi.spyOn(raw.vault, 'getFiles'), vi.spyOn(raw.vault, 'createFolder'),
            vi.spyOn(raw.metadataCache, 'getFirstLinkpathDest'), vi.spyOn(raw.workspace, 'getLeaf')];
        let ready = false;
        const cache = vi.fn((file: typeof film) => file === film ? {frontmatter: {type: 'movie', title: 'New Moon (2012)'}}
            : file === cold && !ready ? null : {frontmatter: {Type: 'movie'}});
        Object.assign(raw.metadataCache, {getFileCache: cache});
        await h.open();
        expect(cache).not.toHaveBeenCalled();
        expect(roster).not.toHaveBeenCalled();
        h.control('Choose Movies folder').click();
        await vi.waitFor(() => expect(h.control('Cinema')).toBeDefined());
        h.control('Cinema').click();
        expect(cache).not.toHaveBeenCalled();
        h.control('Preview collection').click();
        expect(h.dialog()!.textContent).toMatch(/At least 1 movie.*1 note couldn’t be checked\..*New Moon.*Cinema\/Film.md/u);
        expect(h.dialog()!.textContent).not.toContain('Cold.md');
        expect(cache.mock.calls.map(([file]) => file.path)).toEqual([film.path, cold.path]);
        ready = true;
        h.control('Refresh preview').click();
        expect(h.dialog()!.textContent).toContain('2 movies');
        expect(h.dialog()!.textContent).toContain('Cinema/Cold.md');
        expect(h.dialog()!.textContent).not.toMatch(/couldn’t be checked|Other.md|Handwritten review/u);
        expect(roster).toHaveBeenCalledOnce();
        expect(h.saveMediaFolders).not.toHaveBeenCalled();
        h.control('Save folders').click();
        await vi.waitFor(() => expect(h.dialog()).toBeNull());
        await h.open();
        expect(h.dialog()!.textContent).not.toContain('New Moon');
        expect(cache).toHaveBeenCalledTimes(4);
        h.control('Preview collection').click();
        expect(h.dialog()!.textContent).toContain('2 movies');
        const detached = h.control('Refresh preview');
        h.panel.hide();
        detached.click();
        expect(cache).toHaveBeenCalledTimes(6);
        expect(h.saveMediaFolders).toHaveBeenCalledExactlyOnceWith(undefined, {version: 1, paths: {movie: 'Cinema'}}, expect.any(Function));
        for (const operation of forbidden) expect(operation).not.toHaveBeenCalled();
        expect([...texts]).toEqual(before);
        expect(writes).toEqual([]);
        expect(opened).toEqual([]);
    } finally {
        h.close();
    }
});

it('saves one medium from Settings, restores focus after a refresh, and reads saved choices on reopen', async () => {
    const h = folderEntry();
    try {
        await h.open();
        expect(h.control('Save folders').disabled).toBe(true);
        h.control('Cancel').click();
        expect(h.saveMediaFolders).not.toHaveBeenCalled();
        await h.open();
        h.control('Choose Movies folder').click();
        await vi.waitFor(() => expect(h.control('Cinema')).toBeDefined());
        h.control('Cinema').click();
        h.panel.refresh();
        expect(h.dialog()?.textContent).toContain('Cinema');
        h.control('Save folders').click();
        await vi.waitFor(() => expect(h.dialog()).toBeNull());
        expect(h.saveMediaFolders).toHaveBeenCalledExactlyOnceWith(undefined, {version: 1, paths: {movie: 'Cinema'}}, expect.any(Function));
        expect(document.activeElement).toBe(h.entry());
        await h.open();
        expect(h.control('Change Movies folder')).toBeDefined();
        expect(h.control('Choose Books folder')).toBeDefined();
        expect(h.control('Save folders').disabled).toBe(true);
        expect(h.readMediaFolders).toHaveBeenCalledTimes(3);
    } finally {
        h.close();
    }
});

it('ignores an old Settings owner after a delayed read and allows retry after a current read fails', async () => {
    const h = folderEntry();
    let finish!: (value: MediaFolderSelection | undefined) => void;
    h.readMediaFolders.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    try {
        h.entry().click();
        h.entry().click();
        expect(h.readMediaFolders).toHaveBeenCalledOnce();
        h.panel.hide();
        h.readMediaFolders.mockRejectedValueOnce(new Error('Synthetic read failure'));
        h.entry().click();
        await vi.waitFor(() => expect(Notice.shown.at(-1)?.message).toBe('Couldn’t load your folder choices. Open Media folders again.'));
        expect(h.dialog()).toBeNull();
        await h.open();
        finish({version: 1, paths: {book: 'Shelves'}});
        await Promise.resolve();
        expect(h.control('Choose Books folder')).toBeDefined();
        expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
        expect(h.saveMediaFolders).not.toHaveBeenCalled();
    } finally {
        h.close();
    }
});

const headerReloaded = 'Library reloaded settings after a save error. Check the page header switch.';
const headerUnconfirmed = 'Library couldn’t confirm the page header change. Reload Library and check the setting.';
const headerWarning = '.library-header-save-warning[role="alert"]';

function headerPanel(notifyOnSet = false) {
    const mock = createMockApp(), containerEl = document.body.createDiv();
    const start = Notice.shown.length, focus = document.body.createEl('button');
    const plugin = {
        settings: {...structuredClone(DEFAULT_SETTINGS), productionHeader: true, productionHeaderChosen: true},
        disposed: false, autoHeader: {schedule: vi.fn()}, refreshMediaPages: vi.fn(),
        saveSettings: vi.fn(async (): Promise<void> => {}),
        onExternalSettingsChange: vi.fn(async (): Promise<void> => {}),
    };
    const panel = new SettingsPanel(mock.app, plugin as never, {containerEl});
    // Keep the real display, refresh, hide and media and TV controls. Other groups are unrelated here.
    Object.assign(panel, {about() {}, layout() {}, headerLinks() {}});
    const refresh = vi.spyOn(panel, 'refresh');
    const reload = (saved: boolean) => {
        plugin.settings = {...plugin.settings, productionHeader: saved};
        if (containerEl.isConnected) panel.refresh();
    };
    plugin.onExternalSettingsChange.mockImplementation(async () => {reload(true);});
    const scroll = vi.fn();
    const previousScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {configurable: true, value: scroll});
    // Setting in obsidian-mock stores controls without drawing them. Give the behaviour
    // toggles a DOM switch each and pass every click through its registered change handler.
    const original = Setting.prototype.addToggle;
    const draw = vi.spyOn(Setting.prototype, 'addToggle').mockImplementation(function (this: Setting, build) {
        if (!['Automatic headers and widgets', 'Interactive Library blocks', 'Check for new TV episodes'].includes(this.name)) return original.call(this, build);
        this.settingEl.addClass('setting-item');
        this.settingEl.createDiv({cls: 'setting-item-name', text: this.name});
        const button = this.controlEl.createEl('button', {attr: {role: 'switch', 'aria-label': this.name}});
        return original.call(this, control => {
            Object.assign(control, {toggleEl: button});
            const set = control.setValue.bind(control), disable = control.setDisabled.bind(control);
            // Some hosts notify synchronously when setValue changes a switch, including a rollback.
            // In that mode a click enters through setValue exactly once, just like a programmatic edit.
            const notify = (value: boolean) => (control.change as unknown as ((on: boolean) => void) | undefined)?.(value);
            control.setValue = value => {
                const changed = control.value !== value;
                button.setAttribute('aria-checked', String(value));
                const result = set(value);
                if (notifyOnSet && changed && typeof value === 'boolean') notify(value);
                return result;
            };
            control.setDisabled = disabled => {button.disabled = disabled; return disable(disabled);};
            build(control);
            button.onclick = () => {
                const next = !control.value;
                control.setValue(next);
                if (!notifyOnSet) notify(next);
            };
        });
    });
    const toggle = () => containerEl.querySelector<HTMLButtonElement>('button[role=switch][aria-label="Automatic headers and widgets"]')!;
    const notices = () => Notice.shown.slice(start).map(n => n.message);
    const expectWarning = (text: string) => {
        const alerts = containerEl.querySelectorAll<HTMLElement>(headerWarning);
        expect(alerts).toHaveLength(1);
        const alert = alerts[0];
        expect(alert.isConnected).toBe(true);
        expect(alert.closest('.setting-item')).toBe(toggle().closest('.setting-item'));
        expect(alert.textContent).toBe(text);
        expect(alert.classList.contains('mod-warning')).toBe(false);
        expect(alert.querySelector(':scope > strong')?.textContent).toBe(text);
        expect(alert.closest('[hidden],[inert],[aria-hidden=true]')).toBeNull();
        expect(getComputedStyle(alert).display).not.toBe('none');
        expect(getComputedStyle(alert).visibility).not.toBe('hidden');
        expect(notices()).toEqual([]);
    };
    const close = () => {
        panel.hide();
        draw.mockRestore();
        refresh.mockRestore();
        if (previousScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', previousScroll);
        else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
        containerEl.remove();
        focus.remove();
    };
    try {panel.display();} catch (error) {close(); throw error;}
    return {mock, panel, plugin, containerEl, refresh, reload, scroll, toggle, notices, focus, expectWarning, close};
}

it.each([true, false])('shows one warning on the rebuilt header switch after the saved value reads back as %s', async saved => {
    const h = headerPanel();
    try {
        h.plugin.saveSettings.mockRejectedValueOnce(Error('lost acknowledgement'));
        h.plugin.onExternalSettingsChange.mockImplementationOnce(async () => {h.reload(saved);});
        const original = h.toggle();
        h.focus.focus();
        original.click();
        await vi.waitFor(() => h.expectWarning(headerReloaded));
        expect(original.isConnected).toBe(false);
        expect(h.refresh).toHaveBeenCalledOnce();
        expect(h.toggle().getAttribute('aria-checked')).toBe(String(saved));
        expect(h.toggle().disabled).toBe(false);
        expect(h.plugin.settings.productionHeader).toBe(saved);
        expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
        expect(h.plugin.onExternalSettingsChange).toHaveBeenCalledOnce();
        expect(h.plugin.autoHeader.schedule).not.toHaveBeenCalled();
        expect(h.plugin.refreshMediaPages).not.toHaveBeenCalled();
        expect(h.scroll).toHaveBeenCalledWith(expect.objectContaining({block: 'nearest'}));
        expect(document.activeElement).toBe(h.focus);
        original.click();
        expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
        h.expectWarning(headerReloaded);
        h.toggle().click();
        await vi.waitFor(() => expect(h.plugin.autoHeader.schedule).toHaveBeenCalledOnce());
        expect(h.plugin.settings.productionHeader).toBe(!saved);
        expect(h.plugin.saveSettings).toHaveBeenCalledTimes(2);
        expect(h.plugin.refreshMediaPages).toHaveBeenCalledOnce();
        expect(h.containerEl.querySelector(headerWarning)).toBeNull();
        expect(h.notices()).toEqual([]);
        expect(h.mock.writes).toEqual([]);
    } finally {h.close();}
});

it('retains the last confirmed switch when reload fails and clears the single warning on hide', async () => {
    const h = headerPanel();
    try {
        h.plugin.saveSettings.mockRejectedValue(Error('save unavailable'));
        h.plugin.onExternalSettingsChange.mockRejectedValue(Error('read unavailable'));
        for (const count of [1, 2]) {
            h.toggle().click();
            await vi.waitFor(() => {
                expect(h.plugin.onExternalSettingsChange).toHaveBeenCalledTimes(count);
                h.expectWarning(headerUnconfirmed);
            });
            expect(h.toggle().getAttribute('aria-checked')).toBe('true');
            expect(h.toggle().disabled).toBe(false);
            expect(h.plugin.settings.productionHeader).toBe(true);
        }
        h.panel.hide();
        expect(h.containerEl.querySelector(headerWarning)).toBeNull();
        expect(h.plugin.saveSettings).toHaveBeenCalledTimes(2);
        expect(h.plugin.autoHeader.schedule).not.toHaveBeenCalled();
        expect(h.mock.writes).toEqual([]);
    } finally {h.close();}
});

it('uses one Notice instead of a detached header warning if Settings closes during the reload', async () => {
    const h = headerPanel();
    try {
        let finish!: () => void;
        const pending = new Promise<void>(resolve => {finish = resolve;});
        h.plugin.saveSettings.mockRejectedValueOnce(Error('save failed'));
        h.plugin.onExternalSettingsChange.mockImplementationOnce(async () => {await pending; h.reload(true);});
        h.toggle().click();
        await vi.waitFor(() => expect(h.toggle().disabled).toBe(true));
        h.panel.hide();
        h.containerEl.remove();
        h.focus.focus();
        finish();
        await vi.waitFor(() => expect(h.notices()).toEqual([headerReloaded]));
        expect(h.refresh).not.toHaveBeenCalled();
        expect(h.containerEl.querySelector(headerWarning)).toBeNull();
        expect(document.querySelector(headerWarning)).toBeNull();
        expect(document.activeElement).toBe(h.focus);
        expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
        expect(h.mock.writes).toEqual([]);
    } finally {h.close();}
});

it('does not publish a stale header warning when a newer edit succeeds on the rebuilt panel', async () => {
    const h = headerPanel();
    try {
        let finish!: () => void;
        const pending = new Promise<void>(resolve => {finish = resolve;});
        h.plugin.saveSettings.mockRejectedValueOnce(Error('first choice failed'));
        h.plugin.onExternalSettingsChange.mockImplementationOnce(() => {h.reload(true); return pending;});
        h.toggle().click();
        await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledOnce());
        h.toggle().click();
        await vi.waitFor(() => expect(h.plugin.refreshMediaPages).toHaveBeenCalledOnce());
        finish();
        await pending;
        await Promise.resolve();
        expect(h.plugin.settings.productionHeader).toBe(false);
        expect(h.toggle().getAttribute('aria-checked')).toBe('false');
        expect(h.plugin.saveSettings).toHaveBeenCalledTimes(2);
        expect(h.plugin.autoHeader.schedule).toHaveBeenCalledOnce();
        expect(h.containerEl.querySelector(headerWarning)).toBeNull();
        expect(h.notices()).toEqual([]);
        expect(h.mock.writes).toEqual([]);
    } finally {h.close();}
});

it.each(['unrelated edit', 'hide and reopen'] as const)(
    'reports a current header failure after %s during its deferred settings reload', async action => {
        const h = headerPanel();
        const blocks = () => h.containerEl.querySelector<HTMLButtonElement>('button[role=switch][aria-label="Interactive Library blocks"]')!;
        let finish!: () => void;
        const pending = new Promise<void>(resolve => {finish = resolve;});
        try {
            const original = h.toggle(), previous = h.plugin.settings.renderBlocks;
            h.plugin.saveSettings.mockRejectedValueOnce(Error('header rejected'));
            h.plugin.onExternalSettingsChange.mockImplementationOnce(async () => {await pending; h.reload(true);});
            original.click();
            await vi.waitFor(() => expect(original.disabled).toBe(true));
            if (action === 'unrelated edit') {
                blocks().click();
                await vi.waitFor(() => expect(h.plugin.settings.renderBlocks).toBe(!previous));
            } else {
                h.panel.hide();
                h.panel.display();
                expect(h.toggle()).not.toBe(original);
            }
            expect(h.containerEl.querySelector(headerWarning)).toBeNull();
            expect(h.notices()).toEqual([]);
            h.focus.focus();
            finish();
            await vi.waitFor(() => h.expectWarning(headerReloaded));
            expect(h.refresh).toHaveBeenCalledOnce();
            expect(original.isConnected).toBe(false);
            expect(h.toggle().getAttribute('aria-checked')).toBe('true');
            expect(h.plugin.settings.productionHeader).toBe(true);
            expect(h.plugin.settings.renderBlocks).toBe(action === 'unrelated edit' ? !previous : previous);
            expect(h.plugin.saveSettings).toHaveBeenCalledTimes(action === 'unrelated edit' ? 2 : 1);
            expect(h.plugin.onExternalSettingsChange).toHaveBeenCalledOnce();
            expect(h.plugin.autoHeader.schedule).not.toHaveBeenCalled();
            expect(document.activeElement).toBe(h.focus);
            // An edit made after the warning was shown does clear it.
            const current = h.plugin.settings.renderBlocks;
            blocks().click();
            await vi.waitFor(() => expect(h.plugin.settings.renderBlocks).toBe(!current));
            expect(h.containerEl.querySelector(headerWarning)).toBeNull();
            expect(h.notices()).toEqual([]);
            expect(h.mock.writes).toEqual([]);
        } finally {finish(); h.close();}
    });

it('ignores a retained header switch callback while a hidden panel is still connected', async () => {
    const h = headerPanel();
    try {
        const retained = h.toggle();
        h.panel.hide();
        expect(retained.isConnected).toBe(true);
        retained.click();
        await Promise.resolve();
        expect(h.plugin.saveSettings).not.toHaveBeenCalled();
        expect(h.plugin.onExternalSettingsChange).not.toHaveBeenCalled();
        expect(h.plugin.autoHeader.schedule).not.toHaveBeenCalled();
        expect(h.plugin.refreshMediaPages).not.toHaveBeenCalled();
        expect(h.plugin.settings.productionHeader).toBe(true);
        expect(h.notices()).toEqual([]);
        expect(h.mock.writes).toEqual([]);
        h.panel.display();
        expect(h.toggle().getAttribute('aria-checked')).toBe('true');
        expect(h.containerEl.querySelector(headerWarning)).toBeNull();
    } finally {h.close();}
});

it.each(['reload', 'read failed', 'confirmed before failed read'] as const)(
    'does not save again when restoring a rejected header toggle synchronously notifies (%s)', async outcome => {
        const h = headerPanel(true);
        try {
            const original = h.toggle();
            h.plugin.saveSettings.mockImplementationOnce(async () => {
                const request = SettingsEdit.take(h.plugin.settings)!;
                if (outcome === 'confirmed before failed read') request.confirm(h.plugin.settings);
                throw Error('header save rejected');
            });
            if (outcome !== 'reload') h.plugin.onExternalSettingsChange.mockRejectedValueOnce(Error('read failed'));
            original.click();
            expect(original.getAttribute('aria-checked')).toBe('false');
            await vi.waitFor(() => expect(h.plugin.onExternalSettingsChange).toHaveBeenCalledOnce());
            expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
            await vi.waitFor(() => h.expectWarning(outcome === 'reload' ? headerReloaded : headerUnconfirmed));
            expect(original.isConnected).toBe(outcome !== 'reload');
            expect(h.toggle().disabled).toBe(false);
            expect(h.toggle().getAttribute('aria-checked')).toBe('true');
            expect(h.plugin.settings.productionHeader).toBe(true);
            expect(h.plugin.settings.productionHeaderChosen).toBe(true);
            expect(h.plugin.autoHeader.schedule).not.toHaveBeenCalled();
            expect(h.plugin.refreshMediaPages).not.toHaveBeenCalled();
            expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
            expect(h.mock.writes).toEqual([]);
        } finally {h.close();}
    });

it('accepts a genuine rapid reversal even when the second header choice equals the last confirmed value', async () => {
    const h = headerPanel(true);
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => {finish = resolve;});
    try {
        const requests: boolean[] = [];
        h.plugin.saveSettings.mockImplementation(async () => {
            const request = SettingsEdit.take(h.plugin.settings)!;
            const draft = structuredClone(h.plugin.settings);
            request.apply(draft);
            requests.push(draft.productionHeader);
            if (requests.length === 1) {
                await waiting;
                throw Error('older choice rejected');
            }
        });
        const toggle = h.toggle();
        toggle.click();
        expect(toggle.getAttribute('aria-checked')).toBe('false');
        expect(h.plugin.settings.productionHeader).toBe(true);
        toggle.click();
        expect(requests).toEqual([false, true]);
        expect(toggle.getAttribute('aria-checked')).toBe('true');
        await vi.waitFor(() => expect(h.plugin.autoHeader.schedule).toHaveBeenCalledOnce());
        finish();
        await expect(h.plugin.saveSettings.mock.results[0].value).rejects.toThrow('older choice rejected');
        expect(h.plugin.saveSettings).toHaveBeenCalledTimes(2);
        expect(h.plugin.onExternalSettingsChange).not.toHaveBeenCalled();
        expect(h.plugin.refreshMediaPages).toHaveBeenCalledOnce();
        expect(h.plugin.settings.productionHeader).toBe(true);
        expect(h.toggle().getAttribute('aria-checked')).toBe('true');
        expect(h.toggle().disabled).toBe(false);
        expect(h.containerEl.querySelector(headerWarning)).toBeNull();
        expect(h.notices()).toEqual([]);
        expect(h.mock.writes).toEqual([]);
    } finally {finish(); h.close();}
});

it.each(['previous value', 'published value', 'unreadable'] as const)(
    'restoring Interactive Library blocks never writes back and accepts a later click after reload shows %s', async outcome => {
        const h = headerPanel(true);
        const blocks = () => h.containerEl.querySelector<HTMLButtonElement>('button[role=switch][aria-label="Interactive Library blocks"]')!;
        try {
            const original = blocks(), previous = h.plugin.settings.renderBlocks;
            const restored = outcome === 'published value' ? !previous : previous;
            const message = outcome === 'unreadable'
                ? 'Library couldn’t confirm the change. Reload Library and check the setting.'
                : 'Library reloaded settings after a save error. Check the setting.';
            const requests: boolean[] = [];
            h.plugin.saveSettings.mockImplementation(async () => {
                const request = SettingsEdit.take(h.plugin.settings)!;
                const draft = structuredClone(h.plugin.settings);
                request.apply(draft);
                requests.push(draft.renderBlocks);
                if (requests.length === 1) throw Error('block setting save rejected');
            });
            h.plugin.onExternalSettingsChange.mockImplementationOnce(async () => {
                if (outcome === 'unreadable') throw Error('settings unavailable');
                h.plugin.settings = {...h.plugin.settings, renderBlocks: restored};
                h.panel.refresh();
            });
            original.click();
            expect(original.disabled).toBe(true);
            expect(original.getAttribute('aria-checked')).toBe(String(!previous));
            await vi.waitFor(() => expect(h.plugin.onExternalSettingsChange).toHaveBeenCalledOnce());
            expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
            expect(requests).toEqual([!previous]);
            await vi.waitFor(() => expect(h.notices()).toEqual([message]));
            expect(original.isConnected).toBe(outcome === 'unreadable');
            expect(blocks().disabled).toBe(false);
            expect(blocks().getAttribute('aria-checked')).toBe(String(restored));
            expect(h.plugin.settings.renderBlocks).toBe(restored);
            expect(h.plugin.refreshMediaPages).toHaveBeenCalledOnce();

            blocks().click();
            await vi.waitFor(() => expect(h.plugin.settings.renderBlocks).toBe(!restored));
            expect(requests).toEqual([!previous, !restored]);
            expect(h.plugin.saveSettings).toHaveBeenCalledTimes(2);
            expect(h.plugin.onExternalSettingsChange).toHaveBeenCalledOnce();
            expect(h.plugin.refreshMediaPages).toHaveBeenCalledTimes(2);
            expect(blocks().getAttribute('aria-checked')).toBe(String(!restored));
            expect(blocks().disabled).toBe(false);
            expect(h.notices()).toEqual([message]);
            expect(h.plugin.autoHeader.schedule).not.toHaveBeenCalled();
            expect(h.containerEl.querySelector(headerWarning)).toBeNull();
            expect(h.mock.writes).toEqual([]);
        } finally {h.close();}
    });

it('synchronizes the live Page header switch when a pending off choice is confirmed after hide and redisplay', async () => {
    const h = headerPanel(true);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => {finish = resolve;});
    const stored = structuredClone(h.plugin.settings);
    try {
        h.plugin.saveSettings.mockImplementationOnce(async () => {
            const request = SettingsEdit.take(h.plugin.settings)!;
            await pending;
            request.apply(stored);
            request.confirm(h.plugin.settings);
        });
        const original = h.toggle();
        expect(original.getAttribute('aria-checked')).toBe('true');
        original.click();
        expect(original.getAttribute('aria-checked')).toBe('false');
        expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
        expect(h.plugin.settings.productionHeader).toBe(true);
        h.panel.hide();
        h.panel.display();
        expect(original.isConnected).toBe(false);
        expect(h.toggle().getAttribute('aria-checked')).toBe('true');
        h.focus.focus();
        finish();
        await vi.waitFor(() => expect(h.plugin.autoHeader.schedule).toHaveBeenCalledOnce());
        expect(stored.productionHeader).toBe(false);
        expect(h.plugin.settings.productionHeader).toBe(stored.productionHeader);
        expect(h.plugin.settings.productionHeaderChosen).toBe(true);
        expect(h.toggle().isConnected).toBe(true);
        expect(h.toggle().getAttribute('aria-checked')).toBe('false');
        expect(h.toggle().disabled).toBe(false);
        expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
        expect(h.plugin.refreshMediaPages).toHaveBeenCalledOnce();
        expect(h.plugin.onExternalSettingsChange).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(h.focus);
        expect(h.containerEl.querySelector(headerWarning)).toBeNull();
        expect(h.notices()).toEqual([]);
        expect(h.mock.writes).toEqual([]);
    } finally {finish(); h.close();}
});

it('restores the live Page header switch if a confirmed save loses its reply and reload fails after redisplay', async () => {
    const h = headerPanel(true);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => {finish = resolve;});
    try {
        h.plugin.saveSettings.mockImplementationOnce(async () => {
            const request = SettingsEdit.take(h.plugin.settings)!;
            // saveOrdinary can confirm the readback before surfacing a lost acknowledgement.
            request.confirm(h.plugin.settings);
            throw Error('lost acknowledgement');
        });
        h.plugin.onExternalSettingsChange.mockImplementationOnce(async () => {
            await pending;
            throw Error('reload failed');
        });
        const original = h.toggle();
        expect(original.getAttribute('aria-checked')).toBe('true');
        original.click();
        await vi.waitFor(() => expect(h.plugin.onExternalSettingsChange).toHaveBeenCalledOnce());
        expect(h.plugin.settings.productionHeader).toBe(false);
        expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
        h.panel.hide();
        h.panel.display();
        expect(original.isConnected).toBe(false);
        expect(h.toggle().getAttribute('aria-checked')).toBe('false');
        h.focus.focus();
        finish();
        await vi.waitFor(() => h.expectWarning(headerUnconfirmed));
        expect(h.plugin.settings.productionHeader).toBe(true);
        expect(h.plugin.settings.productionHeaderChosen).toBe(true);
        expect(h.toggle().isConnected).toBe(true);
        expect(h.toggle().getAttribute('aria-checked')).toBe('true');
        expect(h.toggle().disabled).toBe(false);
        expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
        expect(h.plugin.onExternalSettingsChange).toHaveBeenCalledOnce();
        expect(h.plugin.autoHeader.schedule).not.toHaveBeenCalled();
        expect(h.plugin.refreshMediaPages).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(h.focus);
        expect(h.mock.writes).toEqual([]);
    } finally {finish(); h.close();}
});

// The host rebuilds the connected Settings tab after a successful delayed Reset.
// Use the panel's actual display, refresh, hide, layout controls and SettingsEdit.
// The mock host supplies native controls and simulates scroll clamping when emptied.
function pendingJumpReset() {
    const mock = createMockApp();
    const scroller = document.body.createDiv({cls: 'vertical-tab-content'});
    const containerEl = scroller.createDiv();
    const empty = containerEl.empty.bind(containerEl);
    containerEl.empty = () => {empty(); scroller.scrollTop = 0;};
    const outside = document.body.createEl('button', {text: 'Other settings tab'});
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.layouts.movie = [{id: 'notes', on: false}, {id: 'details', on: true}, {id: 'review', on: true}];
    const expected = DEFAULT_SETTINGS.layouts.movie.filter(block => !['hero', 'plex'].includes(block.id))
        .map(block => ({...block, on: block.id !== 'notes'}));
    const stored = structuredClone(settings);
    let release!: () => void;
    const pending = new Promise<void>(resolve => {release = resolve;});
    const plugin = {
        settings, disposed: false,
        saveSettings: vi.fn(async () => {
            const request = SettingsEdit.take(settings)!;
            await pending;
            request.apply(stored);
            if (plugin.settings === settings && !plugin.disposed) request.confirm(settings);
        }),
    };
    const panel = new SettingsPanel(mock.app, plugin as never, {containerEl});
    Object.assign(panel, {connections() {}, behaviour() {}, about() {}, headerLinks() {}});
    const originalSelect = Setting.prototype.addDropdown, originalButton = Setting.prototype.addButton;
    const dropdowns = vi.spyOn(Setting.prototype, 'addDropdown').mockImplementation(function (this: Setting, build) {
        if (this.name !== 'Page type') return originalSelect.call(this, build);
        this.settingEl.addClass('setting-item');
        this.settingEl.createDiv({cls: 'setting-item-name', text: this.name});
        this.controlEl.addClass('setting-item-control');
        const selectEl = this.controlEl.createEl('select', {cls: 'dropdown', attr: {'aria-label': this.name}});
        return originalSelect.call(this, control => {
            Object.assign(control, {selectEl});
            control.addOption = (key, value) => {
                selectEl.createEl('option', {text: value, attr: {value: key}});
                return control;
            };
            build(control);
            selectEl.value = String(control.value);
            selectEl.onchange = () => {void control.change?.(selectEl.value);};
        });
    });
    const buttons = vi.spyOn(Setting.prototype, 'addButton').mockImplementation(function (this: Setting, build) {
        if (this.name !== 'Page type') return originalButton.call(this, build);
        const buttonEl = this.controlEl.createEl('button');
        return originalButton.call(this, control => {
            Object.assign(control, {buttonEl});
            build(control);
            buttonEl.textContent = String(control.value);
            buttonEl.onclick = () => {void control.click?.();};
        });
    });
    const page = () => containerEl.querySelector<HTMLSelectElement>('select[aria-label="Page type"]')!;
    const reset = () => [...containerEl.querySelectorAll('button')].find(button => button.textContent === 'Reset order')!;
    const folders = () => containerEl.querySelector<HTMLButtonElement>('[data-library-action="choose-media-folders"]')!;
    const rows = () => [...containerEl.querySelectorAll<HTMLElement>('.folio-layout-row')];
    const details = () => rows().find(row => row.querySelector('.folio-layout-name > span')?.textContent === 'Details')!
        .querySelector<HTMLElement>('[data-layout-control="toggle"]')!;
    const start = (reopen = true) => {
        panel.display();
        containerEl.querySelector<HTMLDetailsElement>('details[data-library-disclosure=jump]')!.open = true;
        expect(page().value).toBe('movie');
        expect(rows()[1].contains(details())).toBe(true);
        const old = reset();
        old.focus();
        old.click();
        expect(plugin.saveSettings).toHaveBeenCalledOnce();
        if (reopen) {
            panel.hide();
            panel.display();
            expect(old.isConnected).toBe(false);
            expect(reset()).not.toBe(old);
            expect(rows()[1].contains(details())).toBe(true);
        }
        return old;
    };
    const finish = async () => {
        release();
        await plugin.saveSettings.mock.results[0].value;
        await Promise.resolve();
        await Promise.resolve();
        expect(stored.layouts.movie).toEqual(expected);
        expect(plugin.saveSettings).toHaveBeenCalledOnce();
        expect(mock.writes).toEqual([]);
    };
    const close = () => {
        release();
        panel.hide();
        dropdowns.mockRestore();
        buttons.mockRestore();
        scroller.remove();
        outside.remove();
    };
    return {panel, plugin, stored, page, reset, details, folders, rows, outside, scroller, start, finish, close};
}

it.each(['page', 'reset', 'details'] as const)('retains the current %s control and scroll through Reset acknowledgement and two Settings rebuilds', async key => {
    const h = pendingJumpReset();
    try {
        h.start();
        const focused = h[key];
        focused().focus();
        h.scroller.scrollTop = 1522.5;
        expect(document.activeElement).toBe(focused());
        await h.finish();
        expect(h.plugin.settings.layouts.movie).toEqual(h.stored.layouts.movie);
        // Simulate the normalized external snapshot and the host's subsequent redraw.
        h.plugin.settings = structuredClone(h.stored);
        for (const render of ['refresh', 'display'] as const) {
            h.panel[render]();
            expect(h.rows()[3].contains(h.details())).toBe(true);
            expect(h.page().value).toBe('movie');
            expect(h.page().nextElementSibling).toBe(h.reset());
            expect(document.activeElement).toBe(focused());
            expect(h.scroller.scrollTop).toBe(1522.5);
        }
        expect(h.plugin.saveSettings).toHaveBeenCalledOnce();
    } finally {h.close();}
});

it('does not return focus to Reset after the user moves to Media folders during the save', async () => {
    const h = pendingJumpReset();
    try {
        h.start(false);
        const folders = h.folders();
        folders.focus();
        h.scroller.scrollTop = 22;
        await h.finish();
        await vi.waitFor(() => expect(h.rows()[3].contains(h.details())).toBe(true));
        expect(document.activeElement).toBe(folders);
        expect(h.scroller.scrollTop).toBe(22);
    } finally {h.close();}
});

it('does not reclaim outside focus on a delayed Reset after Settings reopens', async () => {
    const h = pendingJumpReset();
    try {
        h.start();
        h.page().focus();
        h.outside.focus();
        await h.finish();
        h.panel.refresh();
        expect(h.rows()[3].contains(h.details())).toBe(true);
        expect(document.activeElement).toBe(h.outside);
    } finally {h.close();}
});

it('keeps a newer Book selection and model when a stale Movie Reset finishes', async () => {
    const h = pendingJumpReset();
    try {
        const retired = h.start();
        const newer = structuredClone(h.plugin.settings);
        h.plugin.settings = newer;
        h.panel.refresh();
        const current = h.page();
        current.value = 'book';
        current.dispatchEvent(new Event('change', {bubbles: true}));
        current.focus();
        const rows = h.rows();
        expect(rows.length).toBeGreaterThan(0);
        h.scroller.scrollTop = 990;
        retired.click();
        await h.finish();
        expect(h.plugin.settings).toBe(newer);
        expect(newer.layouts.movie).not.toEqual(h.stored.layouts.movie);
        expect(h.page()).toBe(current);
        expect(current.value).toBe('book');
        expect(h.rows()[0]).toBe(rows[0]);
        expect(document.activeElement).toBe(current);
        expect(h.scroller.scrollTop).toBe(990);
    } finally {h.close();}
});

it.each(['absent','partial','throws'])('isolates %s secret storage from other controls', mode => {
    const mock = createMockApp(), parent = document.body.createDiv();
    const getSecret = () => {throw Error('sensitive diagnostics');};
    Object.assign(mock.raw, {secretStorage: mode === 'absent' ? undefined : mode === 'partial' ? {getSecret} : {getSecret,setSecret:vi.fn()}});
    const panel = new SettingsPanel(mock.app,{settings:structuredClone(DEFAULT_SETTINGS)} as never,{containerEl:parent});
    const descriptions = vi.spyOn(Setting.prototype,'setDesc');
    (panel as unknown as {connections(el: HTMLElement): void}).connections(parent);
    const copy = descriptions.mock.calls.flat().join(' ');
    expect(copy).toContain(mode === 'throws' ? 'Couldn’t check the key' : 'Update Obsidian to enter keys');
    expect(copy).not.toContain('sensitive diagnostics');
});

it.each([true,false])('keeps Credits and leaves old diagnostic data alone in a popout, previous installation %s', previous => {
    const frame = document.body.createEl('iframe');
    const realm = frame.contentWindow as Window & typeof globalThis;
    installObsidianDom(realm);
    const parent = realm.document.body.createDiv();
    const snapshot = vi.fn(), loadLocalStorage = vi.fn(), saveLocalStorage = vi.fn();
    const app = {loadLocalStorage, saveLocalStorage, vault: {configDir: '.obsidian', adapter: {read: async () => '{}'}}};
    const plugin = {manifest: {id: 'jack-library', version: '1.0.0'}, settings: structuredClone(DEFAULT_SETTINGS),
        ...(previous ? {fallbacks: {snapshot}} : {})};
    const panel = new SettingsPanel(app as never, plugin as never, {containerEl: parent});
    Object.assign(panel, {mediaFolders() {}, pagePreference() {}, headerLinks() {}, connections() {}, noteTemplates() {}, layout() {}, behaviour() {}});
    const names = vi.spyOn(Setting.prototype, 'setName');
    try {
        panel.display();
        expect(parent.querySelector('.library-provider-credits')?.ownerDocument).toBe(realm.document);
        expect(names.mock.calls.map(([name]) => name)).toEqual(['Wishlist for books and games', 'Collection section commands', 'Checkup', 'Default finish date', 'Version', 'Credits']);
        expect(parent.querySelector('details, .library-compatibility-warning, [aria-label="Compatibility details"]')).toBeNull();
        expect(snapshot).not.toHaveBeenCalled();
        expect(loadLocalStorage).not.toHaveBeenCalled();
        expect(saveLocalStorage).not.toHaveBeenCalled();
    } finally {
        names.mockRestore();
        panel.hide();
        frame.remove();
    }
});

it.each(['success','refused','lost acknowledgement'])('unlinks only the requested key, restores on %s and permits a fresh link', outcome=>{
    const mock=createMockApp(), parent=document.body.createDiv();
    const id='jack-library-igdb-client-id', other='jack-library-igdb-client-secret';
    const preference=(slot:string)=>'jack-library.secret-link.v1.'+slot;
    // Legacy ID, independent linked partner, missing explicit TMDB target and two blank rows.
    const values=new Map([[id,'old'],['second','partner'],['replacement','next']]);
    const links=new Map([[preference(other),'second'],[preference('jack-library-tmdb'),'missing']]);
    let failure=outcome;
    const saveLocalStorage=vi.fn((key:string,value:string)=>{
        if(failure==='refused')throw Error('private error');
        links.set(key,value);
        if(failure==='lost acknowledgement')throw Error('private error');
    });
    const setSecret=vi.fn();
    Object.assign(mock.raw,{loadLocalStorage:(key:string)=>links.get(key),saveLocalStorage,
        secretStorage:{getSecret:(key:string)=>values.get(key)??null,setSecret}});
    const controls: SecretComponent[]=[],rows:Setting[]=[];
    const register=SecretComponent.prototype.onChange, name=Setting.prototype.setName;
    vi.spyOn(Setting.prototype,'setName').mockImplementation(function(this:Setting,value){
        rows.push(this);
        return name.call(this,value);
    });
    vi.spyOn(SecretComponent.prototype,'onChange').mockImplementation(function(this:SecretComponent,listener){
        controls.push(this);
        this.containerEl.createEl('button',{text:'Link…'});
        return register.call(this,listener);
    });
    // Simulate a host that notifies synchronously on a programmatic picker reset.
    vi.spyOn(SecretComponent.prototype,'setValue').mockImplementation(function(this:SecretComponent,value){
        this.value=value;
        this.change?.(value);
        return this;
    });
    const render=()=>{
        parent.empty();
        rows.length=controls.length=0;
        const panel=new SettingsPanel(mock.app,{settings:structuredClone(DEFAULT_SETTINGS)} as never,{containerEl:parent});
        (panel as unknown as {connections(el:HTMLElement):void}).connections(parent);
    };
    const button=(label:string)=>parent.querySelector<HTMLButtonElement>('[aria-label="Unlink '+label+'"]')!;
    render();
    expect(rows[0].desc).toContain('Unlink stops Library from using the key here and leaves it in Obsidian.');
    expect(button('OMDb API key')).toBeNull();
    expect(button('Google Books API key')).toBeTruthy();
    expect(button('IGDB client ID').hidden).toBe(false);
    expect(button('IGDB client secret').hidden).toBe(false);
    expect(button('TMDB API key').hidden).toBe(false);
    expect(rows.find(row => row.name === 'IGDB client ID')!.desc).toContain('Using a saved key on this device');
    const action=button('IGDB client ID');
    action.focus();
    action.click();
    expect(saveLocalStorage.mock.calls).toEqual([[preference(id),'!unlinked']]);
    if(outcome!=='success')expect(rows.find(row => row.name === 'IGDB client ID')!.desc).toBe('Games · Twitch app · Couldn’t confirm the change. Reopen Settings to check.');
    failure='success';
    if(outcome==='refused'){
        expect(action.hidden).toBe(false);
        expect(controls[1].value).toBe(id);
        expect(createKeys(mock.app).get(id)).toBe('old');
        action.click();
    }
    expect(controls[1].containerEl.contains(document.activeElement)).toBe(true);
    expect(controls[1].value).toBe('');
    expect(action.hidden).toBe(true);
    expect(links.get(preference(id))).toBe('!unlinked');
    expect(createKeys(mock.app).get(other)).toBe('partner');
    expect(values.get(id)).toBe('old');
    render();
    expect(button('IGDB client ID').hidden).toBe(true);
    expect(createKeys(mock.app).get(id)).toBeNull();
    controls[1].change?.('replacement');
    values.set('replacement','rotated');
    expect(createKeys(mock.app).get(id)).toBe('rotated');
    expect(button('IGDB client ID').hidden).toBe(false);
    button('TMDB API key').click();
    expect(links.get(preference('jack-library-tmdb'))).toBe('!unlinked');
    expect(links.get(preference(other))).toBe('second');
    const retired = preference('jack-library-omdb');
    links.set(retired, 'replacement');
    render();
    expect(button('OMDb API key')).toBeNull();
    expect(links.get(retired)).toBe('replacement');
    expect(values.get('replacement')).toBe('rotated');
    expect(createKeys(mock.app).get(id)).toBe('rotated');
    expect(setSecret).not.toHaveBeenCalled();
    expect(mock.writes).toEqual([]);
});

it('only schedules TV checks after confirming the switch, and stops on disable', async () => {
    const h = headerPanel();
    try {
        const setEnabled = vi.fn();
        Object.assign(h.plugin, {tvAiring: {setEnabled}});
        const toggle = h.containerEl.querySelector<HTMLButtonElement>('button[aria-label="Check for new TV episodes"]')!;
        expect(toggle.getAttribute('aria-checked')).toBe('false');
        toggle.click();
        expect(setEnabled).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(setEnabled).toHaveBeenLastCalledWith(true));
        toggle.click();
        await vi.waitFor(() => expect(setEnabled).toHaveBeenLastCalledWith(false));
        expect(h.plugin.settings.checkTvEpisodes).toBe(false);
    } finally {h.close();}
});
