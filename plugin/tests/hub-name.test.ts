import * as fields from '../src/kit/field';
import {afterEach, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom} from './obsidian-mock';
import {hubPlaylistPlan, openNativeHubAction, type HubActionContext} from '../src/native-hub-actions';
import {createPerson} from '../src/person-links';
import {syncHubLifecycle} from '../src/native-hub-lifecycle';

vi.mock('obsidian', async original => ({
    ...await original<typeof import('./obsidian-mock')>(),
    Modal: class {
        modalEl = document.createElement('div');
        contentEl = this.modalEl.createDiv();
        constructor(public app: unknown) {}
        setTitle(value: string) {this.modalEl.setAttribute('aria-label', value);}
        open() {
            document.body.append(this.modalEl);
            this.modalEl.addEventListener('keydown', event => {if (event.key === 'Escape') this.close();});
            this.onOpen();
        }
        close() {this.onClose(); this.modalEl.remove();}
        onOpen() {}
        onClose() {}
    },
    ButtonComponent: class {
        buttonEl: HTMLButtonElement;
        constructor(root: HTMLElement) {this.buttonEl = root.createEl('button');}
        setButtonText(text: string) {this.buttonEl.textContent = text; return this;}
        onClick(run: () => void) {this.buttonEl.addEventListener('click', run); return this;}
    },
}));
vi.mock('../src/undo-toast', () => ({undoToast: vi.fn()}));
vi.mock('../src/person-links', () => ({createPerson: vi.fn(), PEOPLE:'Library/People', personFileName:(s:string) => s}));
vi.mock('../src/native-hub-lifecycle', () => ({
    reviewHubLifecycle: async () => ({changes:[{path:'One.md',summary:'Release phase'}], skipped:0}),
    syncHubLifecycle: vi.fn(),
}));
installObsidianDom();
afterEach(() => {document.body.replaceChildren(); vi.resetAllMocks();});
function setup(action: 'person' | 'playlist' | 'lifecycle') {
    const mock = createMockApp(), path = 'Library/Movies/Movies.md';
    const file = mock.addFile(path, '# Movies');
    const directory = 'Library/Movies/Playlists';
    const root = {path: 'Library/Movies'}, parent = {path:directory, children: [], parent: root};
    Object.assign(mock.app.vault,{getFolderByPath: () => parent});
    Object.assign(mock.app.workspace,{getLeaf: () => ({view:{file},openFile:vi.fn()})});
    openNativeHubAction(action, {app:mock.app,file,path,medium:'movie',active:()=>true,session:()=>true,
        destination:{medium:'movie',directory,parent:root,current:()=>true,memberRoot:'Library/Movies'},
        lifecycle:{kind:'movie',root:'Library/Movies'}} as unknown as HubActionContext);
    return mock;
}
function button(label: string) {return [...document.querySelectorAll('button')].find(b => b.textContent === label)!;}
function type(value: string) {
    const input = document.querySelector('input')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    return input;
}
function escape() {document.querySelector('.library-hub-action')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));}

it('uses TV playlist wording, preserving existing notes under Playlists', async () => {
    const mock = createMockApp(), path = 'Library/TV/TV.md', directory = 'Library/TV/Playlists';
    const file = mock.addFile(path, '# TV');
    mock.addFile('Library/TV/Playlists/Comedies.md', 'Keep this note');
    Object.assign(mock.app.vault, {getFolderByPath: () => null});
    const create = vi.spyOn(mock.app.vault, 'create');
    const rendered = vi.spyOn(fields, 'field');
    openNativeHubAction('playlist', {app: mock.app, file, path, medium: 'tv', active: () => true, session: () => true,
        destination: {medium: 'tv', directory, current: () => true, memberRoot: 'Library/TV'}} as unknown as HubActionContext);
    const input = type('Comedies');
    expect(document.querySelector('.library-hub-action')?.getAttribute('aria-label')).toBe('New playlist');
    expect(input.getAttribute('aria-label')).toBe('TV playlist name');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent)
        .toBe('Saves to Library/TV/Playlists · TV shows from Library/TV');
    // The mock createEl does not apply placeholder attributes.
    expect(rendered.mock.calls[0][1].placeholder).toBe('TV playlist name');
    rendered.mockRestore();
    document.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toBe('A playlist named “Comedies” already exists'));
    expect(input.value).toBe('Comedies');
    expect(create).not.toHaveBeenCalled();
});

it('keeps dismissal immediate for an empty or reverted name', () => {
    setup('playlist'); type('Picks'); type('  '); button('Cancel').click();
    expect(document.body.children).toHaveLength(0);
});

it('guards one discard, restores selection and discards only on the warning action', async () => {
    setup('playlist');
    const field = type('Friday picks');
    field.setSelectionRange(1,5);
    escape(); escape();
    expect(document.querySelectorAll('.library-confirm-sheet')).toHaveLength(1);
    button('Keep editing').click();
    await Promise.resolve();
    expect(document.activeElement).toBe(field);
    expect([field.value,field.selectionStart,field.selectionEnd]).toEqual(['Friday picks',1,5]);
    button('Cancel').click(); button('Discard changes').click();
    await Promise.resolve();
    expect(document.body.children).toHaveLength(0);
});

it('retains a name after child cancellation and closes after a successful retry', async () => {
    const mock = setup('person');
    vi.mocked(createPerson).mockResolvedValueOnce(null).mockResolvedValueOnce(mock.app.vault.getFileByPath('Library/Movies/Movies.md'));
    const field = type('A Person');
    button('Search TMDB').click();
    await vi.waitFor(() => expect(field.readOnly).toBe(false));
    expect(field.value).toBe('A Person');
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
    button('Search TMDB').click();
    await vi.waitFor(() => expect(field.isConnected).toBe(false));
    expect(createPerson).toHaveBeenCalledTimes(2);
});

it('blocks duplicate create and dismissal during a write and preserves the field on failure', async () => {
    const mock = setup('playlist');
    let reject!: (error: Error) => void;
    const create = vi.spyOn(mock.app.vault,'create').mockImplementationOnce(() => new Promise((_,fail) => {reject=fail;}));
    const input = type('Weekly');
    button('Create').click();
    input.form!.dispatchEvent(new Event('submit',{cancelable:true}));
    escape(); button('Cancel').click();
    expect(create).toHaveBeenCalledOnce();
    expect(input.readOnly).toBe(true);
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
    reject(Error('Write failed'));
    await vi.waitFor(() => expect(input.readOnly).toBe(false));
    expect(input.value).toBe('Weekly');
    expect(document.body.textContent).toContain('Write failed');
    expect(button('Create').disabled).toBe(false);
});

it('keeps the release review open during sync and only starts one apply', async () => {
    setup('lifecycle');
    let finish!: () => void;
    vi.mocked(syncHubLifecycle).mockImplementationOnce(() => new Promise(resolve => {finish=()=>resolve({changed:1,skipped:0,undo:async()=>{}});}));
    await Promise.resolve();
    const apply = button('Apply changes');
    apply.click(); apply.dispatchEvent(new MouseEvent('click')); escape(); button('Cancel').click();
    expect(syncHubLifecycle).toHaveBeenCalledOnce();
    expect(apply.isConnected).toBe(true);
    finish();
    await vi.waitFor(() => expect(apply.isConnected).toBe(false));
});

it('creates an ordered TV playlist and hands the opened note to the local picker', async () => {
    const mock = createMockApp(), {app} = mock, root = 'Series', directory = root + '/Playlists';
    const folder = await app.vault.createFolder(root), parent = await app.vault.createFolder(directory);
    parent.parent = folder;
    Object.assign(app.vault, {getFolderByPath: (path: string) => path === directory ? parent : folder});
    const path = root + '/TV.md', file = mock.addFile(path, '# TV'), handoff = vi.fn();
    const leaf = app.workspace.getLeaf(false);
    Object.assign(app.workspace, {getLeaf: () => ({...leaf, view: {file}})});
    openNativeHubAction('playlist', {app, file, path, medium: 'tv', active: () => true, session: () => true,
        destination: {medium: 'tv', directory, parent: folder, current: () => true, memberRoot: root},
        openCreatedPlaylist: handoff} as unknown as HubActionContext);
    type('Comfort shows');
    button('Create & add shows').click();
    await vi.waitFor(() => expect(handoff).toHaveBeenCalledOnce());
    const target = directory + '/Comfort shows.md', text = mock.texts.get(target)!;
    expect(handoff).toHaveBeenCalledWith(mock.opened[0].file, target, expect.any(Function), text);
    expect(text).toContain('## Items');
    expect(text).toContain('name: All shows');
    expect(text).not.toContain('Shows Count');
    expect(document.querySelector('.library-hub-action')).toBeNull();
});

it.each(['é'.repeat(126) + 'a', 'Resume_Session', 'A/B'])('keeps an unsafe playlist name for correction without writing (%#)', async name => {
    const mock = setup('playlist'), input = type(name);
    const create = vi.spyOn(mock.app.vault, 'create'), folder = vi.spyOn(mock.app.vault, 'createFolder');
    button('Create').click();
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toBe('Enter a name that can be linked from a note'));
    expect(input.value).toBe(name);
    expect(input.readOnly).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(create).not.toHaveBeenCalled();
    expect(folder).not.toHaveBeenCalled();
});

it('includes the extension in the playlist byte limit and refuses changed path spelling', () => {
    const name = 'é'.repeat(126);
    expect(hubPlaylistPlan('movie', name).path).toBe('Library/Movies/Playlists/' + name + '.md');
    expect(() => hubPlaylistPlan('movie', name, 'Shelf//Film/Playlists')).toThrow();
});
