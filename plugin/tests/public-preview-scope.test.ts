import {expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {ProductionEdits} from '../src/production-edits';
import {QueueJournal} from '../src/queue-journal';
import {TvController} from '../src/tv-controller';
import {TV_PREVIEW_ROOT} from '../src/tv-writer';
import type {MediaFolderRevision} from '../src/media-folders';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';

const root = TV_PREVIEW_ROOT + '/Local';
const preview = '[[Shows/Orbit]]';
function fixture({cached = '', actual = '', selected = '', medium = 'tv', path = root + '/Orbit.md'} = {}) {
    installObsidianDom();
    const h = createMockApp();
    const fields = {Type: medium, ...(medium === 'tv' ? {Series: true} : {}), Status: 'Watching',
        ...(cached && {jack_preview_of: cached})};
    const original = '---\nType: ' + medium + '\n' + (medium === 'tv' ? 'Series: true\n' : '')
        + (actual ? 'jack_preview_of: ' + JSON.stringify(actual) + '\n' : '') + 'Status: Watching\n---\nHuman text\n';
    const parent = new TFolder(root);
    h.files.set(root, parent);
    const note = h.addFile(path, original);
    note.parent = parent;
    parent.children.push(note);
    const file = note as unknown as TFile;
    h.setActive(note);
    Object.assign(h.raw.vault, {configDir: '.obsidian', getFolderByPath: (p: string) => h.files.get(p) ?? null});
    Object.assign(h.raw.metadataCache, {getFileCache: () => ({frontmatter: fields})});
    let settings: MediaFolderRevision = {selection: selected ? {version: 1, paths: {[medium]: selected}} : undefined, revision: 1};
    const read = () => settings;
    const switchTo = (folder: string) => {settings = {selection: {version: 1, paths: {[medium]: folder}}, revision: settings.revision + 1};};
    ProductionEdits.beginSession(h.app, {scopedBooks: true, readMediaFolders: read});
    const api = {props: {frontmatter: () => fields}, settings: {layout: () => []}};
    const tv = new TvController(h.app, api as never, async () => true, () => null);
    const commands = new Map();
    tv.registerCommands({addCommand: (def: {id: string}) => commands.set(def.id, def)} as never);
    const journal = new QueueJournal(h.app);
    const save = () => journal.setPositions([{file, position: 1}]);
    const unchanged = () => {
        expect(h.texts.get(path)).toBe(original);
        expect(h.writes).toHaveLength(0);
    };
    return {...h, file, journal, original, unchanged, commands, save, tv, switchTo};
}
it.each([{}, {selected:root}, {cached:preview,actual:preview,selected:root}])('keeps preview-only TV commands off a real series %j', async options => {
    const h = fixture(options);
    expect(h.commands.get('tv-cycle').checkCallback(true)).toBe(false);
    await expect(h.tv.setStatus(h.file,'Queue')).rejects.toThrow();
    h.unchanged();
});
it.each(['','[[Another file]]'])('will not write TV through a stale cached preview marker (%s)',async actual=>{
    const h = fixture({cached:preview,actual});
    await expect(h.tv.setStatus(h.file,'Queue')).rejects.toThrow();
    h.unchanged();
});
it('keeps retired TV actions off a verified preview outside every selected folder',async()=>{
    const h = fixture({cached:preview,actual:preview});
    for (const command of h.commands.values()) {
        expect(command.checkCallback(true)).toBe(false);
        expect(command.checkCallback(false)).toBe(false);
    }
    expect(h.tv.menu({} as never, h.file)).toBe(false);
    await expect(h.tv.setStatus(h.file,'Queue')).rejects.toThrow(/unavailable/);
    h.unchanged();
});

it('dispatches a supported TV hotkey only through the current production action', () => {
    const h = fixture({selected:root});
    const run = vi.fn(async () => {});
    const tv = new TvController(h.app, {} as never, async () => true,
        (file, action) => file === h.file && action === 'cycle' ? run : null);
    tv.load();
    tv.registerCommands({addCommand: (def: {id:string}) => h.commands.set(def.id, def)} as never);
    const callback = h.commands.get('tv-cycle').checkCallback;
    expect(callback(true)).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(callback(false)).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    tv.unload();
    expect(callback(false)).toBe(false);
    expect(run).toHaveBeenCalledOnce();
    h.unchanged();
});
