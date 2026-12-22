import {afterEach, expect, it, vi} from 'vitest';
import {Component, type Plugin, type TFile} from 'obsidian';
import {MEDIA} from '../src/dashboard-definitions';
import {renderHub} from '../src/dashboard-hub';
import {mountDashboardView, type DashboardDeps} from '../src/dashboard-views';
import {registerHubSectionCommands} from '../src/hub-section-commands';
import {parseLibraryProtocol} from '../src/library-protocol';
import {bindWishlist, refreshWishlist} from '../src/wishlist';
import {createMockApp, installObsidianDom} from './obsidian-mock';

installObsidianDom();
afterEach(() => document.body.replaceChildren());
const media = ['book', 'game'] as const;

function fixture(medium: typeof media[number]) {
    const {app, addFile} = createMockApp();
    const def = MEDIA[medium];
    const file = addFile(def.hubNote, '# Index') as unknown as TFile;
    const openLinkText = vi.fn(), openLens = vi.fn();
    const headings: {level: number; heading: string}[] = [];
    Object.assign(app.workspace, {openLinkText, getActiveViewOfType: () => null});
    Object.assign(app.metadataCache, {getFileCache: () => ({headings})});
    const root = document.body.createDiv();
    const draw = (...statuses: string[]) => {
        const rows = statuses.map((status, i) => ({file: {path: 'Title ' + i + '.md'} as TFile,
            title: 'Title ' + i, year: null, status, frontmatter: {Status: status}}));
        renderHub(root, file, def, {app, rows, cover: () => '', isPreview: () => false, openLens,
            runCommand: async () => {}}, 'counts');
    };
    const controls = () => [...root.querySelectorAll<HTMLButtonElement>('.fp-hub-segment')];
    const wishlist = () => controls().find(el => el.querySelector('.fp-hub-label')?.textContent === 'Wishlist');
    return {app, file, headings, draw, root, controls, wishlist, openLinkText, openLens};
}

it.each(media)('keeps default %s navigation quiet and opens existing Wishlist titles with a scoped search when no section exists', medium => {
    const f = fixture(medium);
    f.draw('Backlog');
    expect(f.wishlist()).toBeUndefined();
    f.draw('Wishlist', 'Backlog', 'Wishlist');
    expect(f.wishlist()?.querySelector('.fp-hub-count')?.textContent).toBe('2');
    f.wishlist()!.click();
    expect(f.openLens).toHaveBeenCalledExactlyOnceWith('kind:' + medium + ' status:Wishlist');
    expect(f.openLinkText).not.toHaveBeenCalled();
});

it.each(media)('keeps an authored %s section reachable with Wishlist off and respects unsaved edits at click time', medium => {
    const f = fixture(medium);
    f.headings.push({level: 2, heading: 'Wishlist'});
    f.draw('Wishlist');
    f.wishlist()!.click();
    expect(f.openLinkText).toHaveBeenCalledExactlyOnceWith(f.file.path + '#Wishlist', f.file.path);
    Object.assign(f.app.workspace, {getActiveViewOfType: () => ({file: f.file, getMode: () => 'source',
        editor: {getValue: () => '~~~\n## Wishlist\n~~~'}})});
    f.wishlist()!.click();
    expect(f.openLinkText).toHaveBeenCalledTimes(1);
    expect(f.openLens).toHaveBeenCalledExactlyOnceWith('kind:' + medium + ' status:Wishlist');
});

it.each(media)('preserves the stable %s jump and limits palette discovery to real headings', medium => {
    const f = fixture(medium);
    const addCommand = vi.fn();
    registerHubSectionCommands({addCommand, register: vi.fn()} as unknown as Plugin, f.app)(true);
    const command = addCommand.mock.calls.find(([item]) => item.id === 'hub-' + medium + '-wishlist')![0];
    expect(command.checkCallback(true)).toBe(false);
    f.headings.push({level: 3, heading: 'Wishlist'});
    expect(command.checkCallback(true)).toBe(false);
    f.headings.push({level: 2, heading: 'Wishlist'});
    expect(command.checkCallback(true)).toBe(true);
    f.headings.push({level: 2, heading: 'Wishlist'});
    expect(command.checkCallback(true)).toBe(false);
    let source = '## Wishlist';
    Object.assign(f.app.workspace, {getActiveViewOfType: () => ({file: f.file, getMode: () => 'source',
        editor: {getValue: () => source}})});
    expect(command.checkCallback(true)).toBe(true);
    source = '~~~\n## Wishlist\n~~~';
    expect(command.checkCallback(true)).toBe(false);
    expect(parseLibraryProtocol('obsidian://jack-library?do=hub&hub=' + medium + '&section=wishlist'))
        .toEqual({action: 'hub', hub: medium, section: 'wishlist', prepareOnly: true});
});

it.each(media)('does not jump to an ambiguous %s heading when enabled', medium => {
    const f = fixture(medium);
    const dispose = bindWishlist(f.app, () => true);
    try {
        f.headings.push({level: 2, heading: 'Wishlist'}, {level: 2, heading: 'Wishlist'});
        f.draw('Wishlist');
        f.wishlist()!.click();
        expect(f.openLinkText).not.toHaveBeenCalled();
        expect(f.openLens).toHaveBeenCalledExactlyOnceWith('kind:' + medium + ' status:Wishlist');
    } finally {dispose();}
});

it.each(media)('recognizes existing %s Wishlist blocks when off without leaking other statuses', async medium => {
    const f = fixture(medium);
    const scope = new Component();
    scope.load();
    const rows = ['Wishlist', 'Index'].map(status => ({file: {path: status + '.md'} as TFile, title: status + ' title',
        year: null, frontmatter: {Status: status}}));
    const deps = {app: f.app, api: {}, index: {ready: Promise.resolve(), rows: () => rows, on: () => () => {}}} as unknown as DashboardDeps;
    try {
        await mountDashboardView(f.root, f.file, 'media-lens', {medium, hubStatus: 'Wishlist'}, scope, deps);
        expect(f.root.textContent).toContain('Wishlist title');
        expect(f.root.textContent).not.toContain('Index title');
    } finally {scope.unload();}
});

it.each(media)('shows a disabled empty %s count only when enabled, between Backlog and Index', medium => {
    const f = fixture(medium);
    let enabled = true;
    const release = bindWishlist(f.app, () => enabled);
    try {
        f.draw('Backlog');
        expect(f.wishlist()?.disabled).toBe(true);
        const labels = f.controls().map(button => button.querySelector('.fp-hub-label')?.textContent);
        const index = labels.indexOf('Wishlist');
        expect(labels.slice(index - 1, index + 2)).toEqual(['Backlog', 'Wishlist', 'Index']);
        f.wishlist()!.click();
        expect(f.openLinkText).not.toHaveBeenCalled();
        expect(f.openLens).not.toHaveBeenCalled();
        f.draw();
        expect(f.wishlist()).toBeUndefined();
        enabled = false;
        f.draw('Backlog');
        expect(f.wishlist()).toBeUndefined();
    } finally {release();}
});

it.each(media)('keeps Wishlist out of the %s Add URI allowlist', medium => {
    const url = medium === 'book' ? 'https://openlibrary.org/works/OL123W' : 'https://www.igdb.com/games/portal';
    const intent = {do: 'add', url, medium};
    expect(parseLibraryProtocol({...intent, status: 'Backlog'})).toMatchObject({action: 'add', medium, status: 'Backlog'});
    expect(() => parseLibraryProtocol({...intent, status: 'Wishlist'})).toThrow('invalid deep link');
});

it.each(media)('refreshes a mounted %s count after settings updates and stops after unload', async medium => {
    const f = fixture(medium);
    const scope = new Component();
    scope.load();
    let enabled = false;
    const release = bindWishlist(f.app, () => enabled);
    const rows = vi.fn(() => [{file: {path: 'Another.md'} as TFile, title: 'Another', year: null, frontmatter: {Status: 'Backlog'}}]);
    const deps = {app: f.app, api: {}, index: {ready: Promise.resolve(), rows, on: () => () => {}}} as unknown as DashboardDeps;
    try {
        await mountDashboardView(f.root, f.file, 'media-hub', {medium, section: 'counts'}, scope, deps);
        expect(f.wishlist()).toBeUndefined();
        enabled = true;
        refreshWishlist(f.app);
        expect(f.wishlist()?.disabled).toBe(true);
        enabled = false;
        refreshWishlist(f.app);
        expect(f.wishlist()).toBeUndefined();
        scope.unload();
        rows.mockClear();
        enabled = true;
        refreshWishlist(f.app);
        expect(rows).not.toHaveBeenCalled();
    } finally {scope.unload(); release();}
});
