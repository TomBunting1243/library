import {bindDocumentDefaults} from '../src/document-defaults';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import './quick-sheet-dom-mock';
import {afterEach, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom, TFolder, parseYaml, stringifyYaml, TFile} from './obsidian-mock';
import {gameAttention, NO_ENDING, SKIPPED} from '../src/game-sort-sheet';
import {HiddenStore} from '../src/hidden-store';
import type {MediaRow} from '../src/lens-index';

const receipt = vi.hoisted(() => ({undo: undefined as undefined | (() => unknown)}));
vi.mock('../src/undo-toast', () => ({undoToast: (_: string, undo: () => unknown) => {receipt.undo = undo;}}));
installObsidianDom();
Object.assign(HTMLElement.prototype, {toggle(this: HTMLElement, visible: boolean) {this.hidden = !visible;}});
const sheet = () => document.querySelector<HTMLElement>('.library-one-at-a-time');
const button = (label: string) => Array.from(sheet()?.querySelectorAll('button') ?? []).find(el => el.textContent === label)!;
const title = () => sheet()?.querySelector('h3')?.textContent;
const close = () => sheet()?.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
afterEach(() => {close(); document.body.empty(); receipt.undo = undefined;});
const game = (title: string, hours = 5, extra = {}): MediaRow => ({
    title, year: '', file: new TFile('Library/Video Games/' + title + '.md') as never,
    frontmatter: {Type: 'game', Status: 'Backlog', 'Time Played': hours, ...extra},
});
function fixture(rows: MediaRow[], skipped: MediaRow[] = []) {
    let data: Record<string, string[]> = Object.fromEntries(skipped.map(row => [row.file.path, ['other', SKIPPED]]));
    const write = vi.fn(async (next: typeof data) => {data = next;});
    const sorted = new HiddenStore({read: () => data, write});
    const h=createMockApp(), {app}=h;
    const root=rows[0]?.file.path.split('/').slice(0,-1).join('/')??'Games';
    const folder=new TFolder(root);
    h.files.set(root,folder);
    for(const row of rows){
        const text='\uFEFF---\r\n'+stringifyYaml(row.frontmatter).replace(/\n/gu,'\r\n')+'---\r\nHuman prose\r\n';
        const file=h.addFile(row.file.path,text);
        folder.children.push(file);
        row.file=file as never;
    }
    Object.assign(h.raw.vault,{configDir:'.obsidian',getFolderByPath:(key:string)=>h.files.get(key)??null,
        readBinary:(file:TFile)=>Promise.resolve(new TextEncoder().encode(h.texts.get(file.path)).buffer)});
    Object.assign(h.raw.metadataCache,{getFileCache:(file:TFile)=>({frontmatter:parseYaml(h.texts.get(file.path)!.split('---')[1])})});
    let revision=1;
    const readGameFolders=()=>({revision,selection:{version:1,paths:{game:root}}});
    const attention = () => gameAttention({app, rows, sorted, cover: () => '',readGameFolders});
    return {...h,attention, write, sorted, data: () => data, reassign:()=>{revision++;}};

}

it('saves a sort-sheet finish grade in plain Markdown and restores the original bytes', async () => {
    const row = game('Fictional game'), f = fixture([row]), path = row.file.path, before = f.texts.get(path)!;
    const dispose = bindDocumentDefaults(f.app, () => undefined, () => true, () => true);
    try {
        f.attention()[0].open();
        await vi.waitFor(() => expect(button('Finished')).toBeTruthy());
        button('Finished')!.click();
        const picker = Array.from(sheet()!.querySelectorAll('select')).find(el => Array.from(el.options).some(opt => opt.value === 'A-'))!;
        picker.value = 'A-';
        picker.dispatchEvent(new Event('change', {bubbles:true}));
        button('Save')!.click();
        await vi.waitFor(() => expect(receipt.undo).toBeTypeOf('function'));
        const {fm, body} = splitMediaFrontmatter(f.texts.get(path)!);
        expect(fm.Rating).toBe('A-');
        expect(body).toContain('**A-** <!-- library-grade:v1 -->');
        expect(body).toContain('Human prose\r\n');
        await receipt.undo!();
        expect(f.texts.get(path)).toBe(before);
    } finally {dispose();}
});

it('shows one row, opens the current queue first and recomputes eligibility on every open', async () => {
    const a = game('Short'), b = game('Long', 10), c = game('New');
    const rows = [a, b, c];
    const f = fixture(rows, [a, b]);
    const [action] = f.attention();
    expect(f.attention().map(item => item.text)).toEqual(['1 played but not sorted']);
    action.open(); expect(title()).toBe('New'); close();
    rows.pop();
    expect(f.attention().map(item => item.text)).toEqual(['Review 2 skipped games']);
    action.open(); expect(title()).toBe('Long'); close();
    expect(f.write).not.toHaveBeenCalled();
    await f.sorted.set(b.file.path, NO_ENDING, true);
    expect(f.attention()[0].text).toBe('Review 1 skipped game');
    rows.splice(0, 1);
    expect(f.attention()).toEqual([]);
    action.open(); expect(sheet()).toBeNull();
});
it('does not revive ineligible skipped titles', () => {
    const rows = [game('Started', 2, {Status:'In Progress'}), game('Finished', 1, {Status:'Completed'}),
        game('Dated', 2, {'Date Completed':'2025-01-02'}), game('No time', 0), game('Runs', 1, {'In Progress Count':1})];
    expect(fixture(rows, rows).attention()).toEqual([]);
});
it('keeps skips across dismissal and repeat Skip, then resolves and undoes in one settings write each', async () => {
    const a = game('First'), path = a.file.path;
    const f = fixture([a]);
    f.attention()[0].open(); button('Skip').click();
    await vi.waitFor(() => expect(sheet()?.textContent).toContain('Caught up'));
    expect(f.data()[path]).toEqual([SKIPPED]);
    button('Go through 1 skipped').click(); expect(title()).toBe('First');
    button('Skip').click(); button('Done').click();
    f.attention()[0].open(); close();
    expect(f.write).toHaveBeenCalledTimes(1);
    f.attention()[0].open(); button('No ending').click();
    await vi.waitFor(() => expect(sheet()?.textContent).toContain('All sorted'));
    expect(f.data()[path]).toEqual([NO_ENDING]);
    expect(f.write).toHaveBeenCalledTimes(2);
    expect(f.attention()).toEqual([]);
    await receipt.undo!();
    expect(f.data()[path]).toEqual([SKIPPED]);
    expect(f.attention()[0].text).toBe('Review 1 skipped game');
});
it('preserves skipped and unrelated marks when a resolution fails', async () => {
    const a = game('Retry'), f = fixture([a], [a]);
    f.write.mockRejectedValueOnce(Error('Save failed'));
    f.attention()[0].open(); button('No ending').click();
    await vi.waitFor(() => expect(sheet()?.querySelector('.library-finish-error')?.textContent).toBe('Couldn’t confirm the save. Check the note before making more changes.'));
    expect(title()).toBe('Retry');
    expect(f.data()[a.file.path]).toEqual(['other', SKIPPED]);
    expect(receipt.undo).toBeUndefined();
});

function custom(extra={}){
    const row=game('Orbit',8,{tags:['Status/Backlog','Status/Private','other'],...extra});
    row.file.path='My Games/Orbit.md';
    return {...fixture([row]),row};
}
it.each(['Still playing','Stopped','Finished'])('saves %s only inside the chosen folder with exact Undo',async answer=>{
    const h=custom(),path=h.row.file.path,before=h.texts.get(path);
    h.attention()[0].open();
    button(answer).click();
    if(answer==='Finished')button('Save').click();
    await vi.waitFor(()=>expect(receipt.undo).toBeTypeOf('function'));
    expect(h.writes).toHaveLength(1);
    const after=h.texts.get(path)!;
    expect(after).toContain('Human prose');
    expect(after).toContain('Status/Private');
    expect(after).toContain('## Playthroughs');
    expect(after.startsWith('\uFEFF---\r\n')).toBe(true);
    h.reassign();
    await receipt.undo!();
    expect(h.texts.get(path)).toBe(before);
});
it.each([{Type:'project'},{Type:'article'},{jack_preview_of:'[[Other]]'},{type:'project'}])('excludes unrelated or conflicting cached notes %j',extra=>{
    const h=custom(extra);
    expect(h.attention()).toEqual([]);
    expect(h.writes).toHaveLength(0);
});
it.each(['folder','fresh role','changed note'])('refuses stale catch-up after a change to %s',async change=>{
    const h=custom(),path=h.row.file.path;
    h.attention()[0].open();
    if(change==='folder')h.reassign();
    else if(change==='fresh role')h.texts.set(path,h.texts.get(path)!.replace('Type: game','Type: project'));
    else h.row.file.stat.mtime++;
    button('Still playing').click();
    await vi.waitFor(()=>expect(sheet()?.textContent).toMatch(/changed|reopen|folder|unavailable/iu));
    expect(h.writes).toHaveLength(0);
    expect(receipt.undo).toBeUndefined();
});
it('leaves newer content and the resolved skip untouched when Undo loses ownership', async () => {
    const row = game('Newer'), path = row.file.path, h = fixture([row], [row]);
    h.attention()[0].open();
    button('Stopped').click();
    await vi.waitFor(() => expect(receipt.undo).toBeTypeOf('function'));
    const newer = h.texts.get(path) + 'User edit';
    h.texts.set(path, newer);
    await expect(receipt.undo!()).rejects.toThrow(/changed/u);
    expect(h.data()[path]).toEqual(['other']);
    expect(h.texts.get(path)).toBe(newer);
    expect(h.writes).toHaveLength(1);
});
it('restores the original bytes if the synced skip cannot be cleared', async () => {
    const row = game('Retry'), path = row.file.path, h = fixture([row], [row]);
    const before = h.texts.get(path);
    h.write.mockRejectedValueOnce(Error('Save failed'));
    h.attention()[0].open();
    button('Still playing').click();
    await vi.waitFor(() => expect(sheet()?.querySelector('.library-finish-error')?.textContent).toBe('Couldn’t confirm the save. Check the note before making more changes.'));
    expect(h.writes).toHaveLength(2);
    expect(h.texts.get(path)).toBe(before);
    expect(h.data()[path]).toEqual(['other', SKIPPED]);
    expect(receipt.undo).toBeUndefined();
});
it('rechecks the folder inside the atomic process callback', async () => {
    const h = custom(), process = h.raw.vault.process;
    h.attention()[0].open();
    h.raw.vault.process = (file, fn) => {h.reassign(); return process(file, fn);};
    button('Still playing').click();
    await vi.waitFor(() => expect(sheet()?.textContent).toMatch(/changed|folder/iu));
    expect(h.writes).toHaveLength(0);
    expect(receipt.undo).toBeUndefined();
});
it('refuses an ordinary untyped default-folder note and a tracking path', () => {
    const project = game('Untyped'), tracking = game('Tracking');
    delete project.frontmatter.Type;
    tracking.file.path = 'Library/Articles/Tracking.md';
    expect(fixture([project]).attention()).toEqual([]);
    expect(fixture([tracking]).attention()).toEqual([]);
});
