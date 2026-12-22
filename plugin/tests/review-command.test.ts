import {afterEach, expect, it, vi} from 'vitest';
import type {App, TFile} from 'obsidian';
import type LibraryPlugin from '../src/main';
import {captureReviewCommand} from '../src/review-command';
import {LEGACY_MEDIA_FOLDERS} from '../src/media-folders';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

vi.mock('obsidian', async original => {
    const host = await original<typeof import('./obsidian-mock')>();
    class Setting extends host.Setting {
        setName(name:string) {this.settingEl.createDiv({text:name}); return this;}
        setClass(cls:string) {this.settingEl.addClass(cls); return this;}
        addTextArea(build:(a:InstanceType<typeof host.TextAreaComponent>) => void) {build(new host.TextAreaComponent(this.controlEl)); return this;}
    }
    class SettingGroup {
        constructor(readonly parent:HTMLElement) {}
        addSetting(build:(setting:Setting) => void) {build(new Setting(this.parent));}
    }
    class Modal {
        containerEl = document.createElement('div');
        modalEl = this.containerEl.createDiv('modal');
        titleEl = this.modalEl.createDiv('modal-title');
        contentEl = this.modalEl.createDiv('modal-content');
        constructor(readonly app: App) {}
        setTitle(title:string) {this.titleEl.setText(title);}
        open() {document.body.append(this.containerEl); this.onOpen();}
        close() {this.onClose(); this.containerEl.remove();}
        onOpen() {}
        onClose() {}
    }
    class Notice {
        containerEl = document.body.createDiv('notice');
        messageEl = this.containerEl.createDiv('notice-message');
        constructor(content: string | DocumentFragment) {this.messageEl.append(content);}
        hide() {this.containerEl.remove();}
    }
    return {...host, Modal, Notice, SettingGroup, Setting};
});

afterEach(() => {document.body.replaceChildren(); vi.restoreAllMocks();});

const button = (label:string) => [...document.querySelectorAll('button')].find(b => b.textContent === label)!;
const area = () => document.querySelector('textarea')!;
function type(text:string) {
    area().value = text;
    area().dispatchEvent(new Event('input', {bubbles:true}));
}

function fixture(kind:'movie'|'game'|'book' = 'movie', root = 'My titles', prose = '## Review\r\n\r\nOld') {
    installObsidianDom();
    const h = createMockApp();
    const folder = new TFolder(root);
    h.files.set(root,folder);
    const path = root + '/Signal (1999).md';
    const before = '\uFEFF---\r\nType: ' + kind + '\r\nStatus: Queue # keep\r\nReview Added: true\r\n---\r\n'
        + '> [!quick-note] Quick note\r\n> Mine\r\n\r\n' + prose + '\r\n\r\n## Notes\r\n\r\n[[Keep]]  ';
    const file = h.addFile(path,before);
    h.setActive(file);
    const state = {revision:1, selection:root === LEGACY_MEDIA_FOLDERS[kind] ? undefined : {version:1, paths:{[kind]:root}}};
    const cache = {Type:kind, Status:'Queue'};
    const readBinary = vi.fn(async () => new TextEncoder().encode(h.texts.get(path)).buffer);
    Object.assign(h.raw.vault,{getFolderByPath:(name:string) => h.files.get(name), readBinary});
    h.raw.metadataCache.getFileCache = () => ({frontmatter:cache});
    const plugin = {app:h.app, runtimeReady:true, disposed:false, playlistActivity:() => () => !plugin.disposed, readMediaFolderRevision:() => state};
    const capture = () => captureReviewCommand(plugin as unknown as LibraryPlugin,file as unknown as TFile);
    return {...h, plugin, capture, cache, file, path, before, state, readBinary};
}

it.each(['movie','game','book'] as const)('edits %s without changing status or history, reloads and undoes',async kind => {
    const f = fixture(kind, kind === 'movie' ? LEGACY_MEDIA_FOLDERS.movie : 'Custom');
    const run = f.capture();
    expect(run).toBeTypeOf('function');
    expect(f.readBinary).not.toHaveBeenCalled();
    await run!();
    expect(document.querySelector('.modal-title')?.textContent).toBe('Edit review');
    expect(area().getAttribute('aria-label')).toBe('Review');
    expect(area().value).toBe('Old');
    expect(button('Save').disabled).toBe(true);
    type('New **review**\n\n[[Link]]');
    button('Save').click();
    await vi.waitFor(() => expect(area()).toBeNull());
    const after = f.before.replace('Old','New **review**\r\n\r\n[[Link]]');
    expect(f.writes).toEqual([{operation:'process',path:f.path,content:after}]);
    await f.capture()!();
    expect(area().value).toBe('New **review**\n\n[[Link]]');
    button('Cancel').click();
    button('Undo').click();
    await vi.waitFor(() => expect(f.texts.get(f.path)).toBe(f.before));
});
it('keeps a dirty draft until discard is confirmed', async () => {
    const f = fixture();
    await f.capture()!();
    type('Unsaved');
    button('Cancel').click();
    expect(area().value).toBe('Unsaved');
    expect(document.querySelector('.library-confirm-sheet p')?.textContent).toBe('This review has unsaved changes.');
    button('Discard changes').click();
    await vi.waitFor(() => expect(area()).toBeNull());
    expect(f.writes).toEqual([]);
});
it.each(['role','folder','replacement','active','draft','concurrent','unload'])('retains the draft and refuses %s drift',async reason => {
    const f = fixture();
    await f.capture()!();
    type(reason === 'draft' ? '## Notes\nWrong' : 'Draft');
    if (reason === 'role') Object.assign(f.cache,{type:'podcast'});
    if (reason === 'folder') f.state.revision++;
    if (reason === 'replacement') f.addFile(f.path,f.before);
    if (reason === 'active') f.setActive(null);
    if (reason === 'concurrent') f.texts.set(f.path,f.before + ' new');
    if (reason === 'unload') f.plugin.disposed = true;
    button('Save').click();
    await vi.waitFor(() => expect(document.querySelector('.library-finish-error')?.textContent).toBeTruthy());
    expect(area().value).toBeTruthy();
    expect(f.writes).toEqual([]);
});
it('rejects conflicting roles, tracking folders, duplicate reviews and a stale cache',async () => {
    expect(fixture('book','Library/Podcasts').capture()).toBeNull();
    const f = fixture();
    Object.assign(f.cache,{type:'article'});
    expect(f.capture()).toBeNull();
    const ambiguous = fixture('movie','Custom','## Review\nOld\n## Review\nOther');
    await expect(ambiguous.capture()!()).rejects.toThrow();
    const stale = fixture();
    stale.texts.set(stale.path,stale.before.replace('Type: movie','Type: article'));
    await expect(stale.capture()!()).rejects.toThrow();
    expect(stale.writes).toEqual([]);
});
it('adds a first review in its chosen slot, leaving later edits safe from Undo',async () => {
    const empty = '<!-- folio-slot:review -->\r\n<!-- /folio-slot:review -->';
    const f = fixture('game','Games',empty);
    const source = f.before.replace('Review Added: true\r\n','');
    f.texts.set(f.path,source);
    await f.capture()!();
    expect(area().value).toBe('');
    type('First review');
    button('Save').click();
    await vi.waitFor(() => expect(area()).toBeNull());
    const saved = f.texts.get(f.path)!;
    expect(saved).toBe(f.before.replace('<!-- /folio-slot:review -->','\r\n## Review\r\n\r\nFirst review\r\n\r\n<!-- /folio-slot:review -->'));
    f.texts.set(f.path,saved + 'Later words');
    button('Undo').click();
    await vi.waitFor(() => expect(button('Undo')).toBeUndefined());
    expect(f.texts.get(f.path)).toBe(saved + 'Later words');
    expect(f.writes).toHaveLength(1);
});
it('checks unsaved editor contents again during save',async () => {
    const f = fixture();
    await f.capture()!();
    type('Draft');
    const {MarkdownView} = await import('./obsidian-mock');
    const view = Object.assign(new MarkdownView(),{file:f.file, getViewData:() => f.before,
        getMode:() => 'source', editor:{getValue:() => f.before + 'Unsaved'}});
    Object.assign(f.raw.workspace,{iterateAllLeaves:(visit:(leaf:object)=>void) => visit({view})});
    button('Save').click();
    await vi.waitFor(() => expect(document.querySelector('.library-finish-error')?.textContent).toBeTruthy());
    expect(f.writes).toHaveLength(0);
});
it('blocks retry when the host wrote without acknowledging the change',async () => {
    const f = fixture();
    const process = f.raw.vault.process;
    f.raw.vault.process = async (file,fn) => {await process(file,fn); throw Error('lost acknowledgment');};
    await f.capture()!();
    type('Draft');
    button('Save').click();
    await vi.waitFor(() => expect(document.querySelector('.library-finish-error')?.textContent).toContain('verify'));
    expect(area().value).toBe('Draft');
    expect(button('Save').disabled).toBe(true);
    expect(button('Undo')).toBeUndefined();
    expect(f.writes).toHaveLength(1);
});
it.each(['markdown','custom-editor',''])('allows navigation sidebars but refuses an unresolved pane of type %s',async typeName => {
    const f = fixture();
    const types = ['backlink','outgoing-link','outline'];
    Object.assign(f.raw.workspace,{iterateAllLeaves:(visit:(leaf:object)=>void) => {
        for (const type of types) visit({view:{},getViewState:() => ({type,state:{file:f.path}})});
    }});
    await f.capture()!();
    expect(area().value).toBe('Old');
    types.push(typeName);
    type('Unsaved');
    button('Save').click();
    await vi.waitFor(() => expect(document.querySelector('.library-finish-error')?.textContent).toBeTruthy());
    expect(f.writes).toEqual([]);
});
it('waits for a temporarily evicted metadata cache on both Save and Undo',async () => {
    const f = fixture();
    const process = f.raw.vault.process;
    const cache = f.app.metadataCache.getFileCache;
    const read = vi.spyOn(f.app.metadataCache,'getFileCache');
    f.raw.vault.process = async (file,fn) => {
        const text = await process(file,fn);
        read.mockReturnValue(null);
        window.setTimeout(() => read.mockImplementation(cache),25);
        return text;
    };
    await f.capture()!();
    type('New words');
    button('Save').click();
    await vi.waitFor(() => expect(button('Undo')).toBeTruthy());
    expect(f.texts.get(f.path)).toBe(f.before.replace('Old','New words'));
    button('Undo').click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Undone'));
    expect(f.texts.get(f.path)).toBe(f.before);
});
it.each(['role','bytes','scope'])('withholds Undo if %s changes during the metadata refresh', async reason => {
    const f = fixture();
    const process = f.raw.vault.process;
    const cache = f.app.metadataCache.getFileCache;
    const read = vi.spyOn(f.app.metadataCache,'getFileCache');
    f.raw.vault.process = async (file,fn) => {
        const text = await process(file,fn);
        read.mockReturnValue(null);
        window.setTimeout(() => {
            if (reason === 'role') Object.assign(f.cache,{Type:'article'});
            if (reason === 'scope') f.state.revision++;
            if (reason === 'bytes') f.texts.set(f.path, text + 'External change');
            read.mockImplementation(cache);
        },5);
        return text;
    };
    await f.capture()!();
    type('New words');
    button('Save').click();
    await vi.waitFor(() => expect(document.querySelector('.library-finish-error')?.textContent).toContain('verify'));
    expect(button('Undo')).toBeUndefined();
    expect(f.writes).toHaveLength(1);
    expect(f.texts.get(f.path)).toBe(f.before.replace('Old','New words') + (reason === 'bytes' ? 'External change' : ''));
});

it('keeps an unsafe table draft editable, then saves and reopens an indented code example', async () => {
    const f = fixture();
    await f.capture()!();
    const table = '| Title |\n| --- |\n| Example |';
    type(table);
    button('Save').click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('fenced code block'));
    expect(f.writes).toEqual([]);
    expect(area().value).toBe(table);
    const code = '    first()\n    last()  ';
    type(code);
    button('Save').click();
    await vi.waitFor(() => expect(area()).toBeNull());
    expect(f.texts.get(f.path)).toBe(f.before.replace('Old', code.replace('\n', '\r\n')));
    await f.capture()!();
    expect(area().value).toBe(code);
    expect(button('Save').disabled).toBe(true);
    type('Revised.');
    button('Save').click();
    await vi.waitFor(() => expect(area()).toBeNull());
    expect(f.texts.get(f.path)).toBe(f.before.replace('Old', 'Revised.'));
});

it('keeps old playthrough callouts editable without saving them in a Game review', async () => {
    const f = fixture('game');
    await f.capture()!();
    const marker = '> [!warning|no-icon] Playthrough 7';
    for (const draft of ['  ' + marker, '~~~md\n' + marker + '\n~~~']) {
        type(draft);
        expect(button('Save').disabled).toBe(true);
        button('Save').click();
        expect(document.querySelector('.library-finish-error')?.textContent).toContain('playthrough callout from Review');
        expect(area().value).toBe(draft);
        expect(area().readOnly).toBe(false);
        expect(f.texts.get(f.path)).toBe(f.before);
        expect(f.writes).toEqual([]);
    }
    type('> Playthrough 7 was terrific.');
    expect(document.querySelector('.library-finish-error')?.textContent).toBe('');
    button('Save').click();
    await vi.waitFor(() => expect(area()).toBeNull());
    expect(f.texts.get(f.path)).toBe(f.before.replace('Old', '> Playthrough 7 was terrific.'));
    expect(f.writes).toHaveLength(1);
});
it.each(['book', 'movie'] as const)('leaves quoted playthrough examples available in a %s review', async kind => {
    const f = fixture(kind);
    await f.capture()!();
    const marker = '> [!warning|no-icon] Playthrough 7';
    type(marker);
    button('Save').click();
    await vi.waitFor(() => expect(area()).toBeNull());
    expect(f.texts.get(f.path)).toBe(f.before.replace('Old', marker));
});
