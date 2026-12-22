import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {Component, type TFile} from 'obsidian';
import {names} from '../src/media-lens-schemas';
import {mountPageHeader, type HeaderDeps} from '../src/page-header';
import {createMockApp, installObsidianDom} from './obsidian-mock';

const owners: Component[] = [];
const previousAppend = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'appendText');
beforeEach(() => {
    installObsidianDom();
    Object.defineProperty(HTMLElement.prototype, 'appendText', {
        configurable: true, value(this: HTMLElement, text: string) { this.append(text); },
    });
    vi.stubGlobal('createSvg', () => Object.assign(document.createElement('svg'), {
        createSvg: () => document.createElement('path'),
    }));
});
afterEach(() => {
    for (const scope of owners.splice(0)) scope.unload();
    if (previousAppend) Object.defineProperty(HTMLElement.prototype, 'appendText', previousAppend);
    else Reflect.deleteProperty(HTMLElement.prototype, 'appendText');
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

async function render(kind: 'tv-episode' | 'book' | 'movie' | 'tv-show' | 'game', fm: Record<string, unknown>, marked = true, name = 'Pilot',
    options: {people?: string[]; banner?: boolean; appearance?: 'apple' | 'obsidian'} = {}) {
    const mock = createMockApp();
    const openLens = vi.fn(), openLinkText = vi.fn();
    Object.assign(mock.app.workspace, {openLinkText});
    for (const person of options.people ?? []) mock.addFile('People/' + person + '.md', '');
    const file = mock.addFile('Library/' + name + '.md', '') as unknown as TFile;
    const root = document.body.createDiv(), owner = new Component();
    owners.push(owner);
    const pages = {
        kindOf: () => kind, fmOf: () => fm, sourceOf: () => file, isPreview: () => false,
        seasonsOf: () => [], previewIndex: () => new Map(), showProgress: async () => ({seasons: [], total: 0, watched: 0}),
        showOf: () => null, seasonOfEpisode: () => null, episodeNumberOf: () => 0,
        names, year: () => '', coverCandidates: () => [], runtimeText: () => '48m',
    };
    const deps = {
        app: mock.app, pages: async () => pages, images: {display: () => options.banner ? 'banner.jpg' : null},
        openLens: options.people ? openLens : undefined,
        actions: {supports: () => true},
        bindAppearance: marked ? (el: HTMLElement) => {
            el.dataset.folioAppearance = options.appearance ?? 'apple';
            return () => {delete el.dataset.folioAppearance;};
        } : undefined,
    } as unknown as HeaderDeps;
    await mountPageHeader(root, file, owner, deps);
    return {root, owner, openLens, openLinkText, mock, file};
}

it.each([
    [{Code: 'S01E01'}, 'S1 E1'],
    [{Code: 'S00E03'}, 'S0 E3'],
    [{Season: 12, 'Episode Number': 105}, 'S12 E105'],
    [{Season: 0, tags: ['TV/Episode']}, ''],
    [{Code: 'unknown'}, ''],
    [{Title: 'S1 E2 — The crossing', Code: 'S01E02'}, ''],
] as const)('uses only the current episode’s known identity alongside the runtime for %j', async (fields, expected) => {
    const {root} = await render('tv-episode', fields);
    expect(root.querySelector('.library-header-facts')?.textContent).toBe([expected, '48m'].filter(Boolean).join(' '));
});

it('uses the episode filename with the inline title off and leaves unmarked headers alone', async () => {
    for (const marked of [true, false]) {
        const {root} = await render('tv-episode', {}, marked, 'Harbour Lights - S01E02 - The crossing');
        expect(root.querySelector('.library-header-title')?.textContent).toBe('The crossing');
        expect(root.querySelector('.library-header-facts')?.textContent).toBe(marked ? 'S1 E2 48m' : '48m');
    }
});

it.each([
    {authors: ['[[People/Mara Vale|Mara Vale]]'], targets: ['People/Mara Vale'], text: 'Mara Vale'},
    {authors: ['[[People/Mara Vale|Mara Vale]]', '[[People/Tess Rowan|Tess Rowan]]'], targets: ['People/Mara Vale', 'People/Tess Rowan'], text: 'Mara Vale, Tess Rowan'},
    {authors: ['[[People/Alexandria Fenwick|Alexandria Fenwick-Rivera]]', 'Unresolved Coauthor'], targets: ['People/Alexandria Fenwick'], text: 'Alexandria Fenwick-Rivera, Unresolved Coauthor'},
])('marks only multi-author Book bylines and preserves visible credits and link targets ($text)', async ({authors, targets, text}) => {
    const {root} = await render('book', {Title: 'The Glass Coast', Status: 'Reading', Author: authors, Pages: 320});
    const byline = root.querySelector('.lh-record-byline')!;
    expect(byline.textContent).toBe(text);
    expect(byline.classList.contains('is-multi-author')).toBe(authors.length > 1);
    expect([...byline.querySelectorAll('a.internal-link')].map(link => link.getAttribute('data-href'))).toEqual(targets);
    const options = byline.nextElementSibling;
    expect(options?.classList.contains('lh-record-options')).toBe(true);
    expect(options?.querySelector('button.is-favorite')).not.toBeNull();
    expect(options?.querySelector('button.library-header-more')).not.toBeNull();
    expect(options?.nextElementSibling?.classList.contains('library-header-facts')).toBe(true);
    expect(root.querySelector('.library-header-title')?.textContent).toBe('The Glass Coast');
    expect(root.querySelector('.library-header-facts')?.textContent).toContain('320 pages');
});

it.each([
    {Publisher: '  Example, Sample Press  ', expected: 'Example, Sample Press'},
    {Publisher: ['[[Press/One|One, Inc.]]', ' ', 'Two, Ltd.', 'One, Inc.', '[[Press/Three]]'], expected: 'One, Inc., Two, Ltd., Three'},
])('renders each complete publisher label in one header fact ($expected)', async ({Publisher, expected}) => {
    const {root} = await render('book', {Title: 'Sample', Status: 'Reading', Publisher});
    const facts = [...root.querySelectorAll('.library-header-facts .lh-fact')].map(el => el.textContent);
    expect(facts).toContain(expected);
});

it('keeps the same focused provider in the final marked row at every width and retires the observer', async () => {
    const callbacks = new Map<Element, () => void>();
    vi.stubGlobal('ResizeObserver', class {
        constructor(private callback: () => void) {}
        observe(el: Element) { callbacks.set(el, this.callback); }
        disconnect() { for (const [el, callback] of callbacks) if (callback === this.callback) callbacks.delete(el); }
    });
    for (const marked of [true, false]) {
        const {root, owner} = await render('book', {Title: 'The crossing', Status: 'Reading'}, marked);
        const links = root.querySelector<HTMLElement>('.library-header-links')!;
        const link = links.querySelector('a')!;
        const facts = root.querySelector<HTMLElement>('.library-header-facts')!;
        link.focus();
        for (const narrow of [true, false, true]) {
            facts.style.setProperty('--lh-links-after', narrow ? '1' : '');
            callbacks.get(facts)!();
            expect(links.previousElementSibling).toBe(marked ? root.querySelector('.lh-record-controls') : facts);
            if (marked) {
                expect(links).toBe(root.lastElementChild);
                expect(links.querySelector('button')).toBeNull();
                expect(root.querySelector('.library-header-tools > button[data-tool="Note"]')?.textContent).toBe('Quick note');
                expect(root.querySelector('.lh-record-options .library-header-more')).not.toBeNull();
            } else expect(root.querySelector('.library-header-more')?.previousElementSibling).toBe(root.querySelector('.library-header-tools'));
            expect(document.activeElement).toBe(link);
        }
        owner.unload();
        expect(callbacks.size).toBe(0);
    }
});

it.each([
    {people: ['Lana Wachowski', 'Lilly Wachowski'], appearance: 'apple', banner: true},
    {people: ['Lana Wachowski'], appearance: 'obsidian', banner: false},
    {people: [], appearance: 'apple', banner: false},
] as const)('groups Matrix directors and keeps each note and Find target separate ($people)', async ({people, appearance, banner}) => {
    const directors = ['Lana Wachowski', 'Lilly Wachowski'];
    const {root, openLens, openLinkText, file} = await render('movie', {
        Title: 'The Matrix Reloaded', Director: directors.map(name => '[[People/' + name + '|' + name + ']]'), Runtime: 138,
    }, true, 'The Matrix Reloaded', {people: [...people], appearance, banner});
    const byline = root.querySelector('.lh-record-byline')!;
    expect(byline.textContent).toBe(directors.join(', '));
    expect(byline.classList.contains('is-wide-credit')).toBe(true);
    expect(byline.querySelector('.lh-credit-separator')?.textContent).toBe(', ');
    const credits = Array.from(byline.querySelectorAll('.lh-credit'));
    expect(credits).toHaveLength(2);
    expect(root.querySelector('.library-header-cover.is-typographic')).not.toBeNull();
    expect(Boolean(root.querySelector('.library-header-banner'))).toBe(banner);
    for (const [index, name] of directors.entries()) {
        const linked = index < people.length;
        const anchor = credits[index].querySelector('a');
        const find = credits[index].querySelector<HTMLButtonElement>('button.lh-find')!;
        expect(Boolean(anchor)).toBe(linked);
        expect(find.classList.contains('is-icon')).toBe(linked);
        expect(find.getAttribute('aria-label')).toBe('Find movies directed by ' + name);
        if (anchor) {
            expect(anchor.textContent).toBe(name);
            expect(anchor.nextElementSibling).toBe(find);
            anchor.dispatchEvent(new MouseEvent('click', {ctrlKey: true, cancelable: true}));
            expect(openLinkText).toHaveBeenLastCalledWith('People/' + name, file.path, true);
        } else expect(find.textContent).toBe(name);
        expect(openLens).toHaveBeenCalledTimes(index);
        find.click();
        expect(document.activeElement).toBe(find);
        expect(openLens).toHaveBeenLastCalledWith(expect.stringContaining(name), file);
    }
    expect(openLinkText).toHaveBeenCalledTimes(people.length);
    expect(root.querySelector('.library-header-facts .lh-credit')).toBeNull();
});

it.each([['tv-show', 'Created By'], ['book', 'Author'], ['game', 'Developer']] as const)(
    'keeps a linked %s credit and its Find button together under a long title', async (kind, key) => {
        const name = 'Alexandria Fenwick-Rivera, Jr.';
        const {root} = await render(kind, {Title: 'A long title that takes up multiple lines on a phone', [key]: ['[[People/Creator|' + name + ']]']},
            true, 'Fixture', {people: ['Creator']});
        expect(root.querySelector('.library-header-title.is-long')).not.toBeNull();
        expect(root.querySelector('.lh-credit > a')?.textContent).toBe(name);
        expect(root.querySelector('.lh-credit > a + button.lh-find.is-icon')).not.toBeNull();
        expect(root.querySelector('.lh-credit-separator')).toBeNull();
    });

it('keeps a short unlinked name compact and ignores empty credits without leaving a comma', async () => {
    const {root} = await render('movie', {Director: ['   ', 'Pat Lee']});
    const line = root.querySelector('.lh-record-byline')!;
    expect(line.classList.contains('is-wide-credit')).toBe(false);
    expect(line.querySelectorAll('.lh-credit')).toHaveLength(1);
    expect(line.querySelector('.lh-credit > span')?.textContent).toBe('Pat Lee');
    expect(line.querySelector('button, a, .lh-credit-separator')).toBeNull();
});

it('preserves one developer and leaves a long single search label room to wrap', async () => {
    const name = 'Very Long Independent Studio, Inc.';
    const {root} = await render('game', {Developer: [name, 'Second studio']}, true, 'Fixture', {people: []});
    expect(root.querySelector('.lh-record-byline.is-wide-credit > .lh-credit > button')?.textContent).toBe(name);
    expect(root.querySelectorAll('.lh-credit')).toHaveLength(1);
});
