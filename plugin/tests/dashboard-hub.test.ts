import {focusHubSearch} from '../src/hub-search-focus';
import {searchTarget} from '../src/hub-search-heading';
import {mountDashboardView, type DashboardDeps} from '../src/dashboard-views';
import {libraryPageBytes} from '../src/library-pages';
import {bindWishlist} from '../src/wishlist';
import {describe, expect, it, vi, afterEach} from 'vitest';
import {jumpToHubHeading, renderHub} from '../src/dashboard-hub';
import {selectionFor} from '../src/hub-selection';
import {Component, createMockApp, installObsidianDom} from './obsidian-mock';
import type {App, TFile} from 'obsidian';
import type {MediaRow} from '../src/lens-index';
import {MEDIA, statusCounts} from '../src/dashboard-media';
installObsidianDom();
Object.defineProperty(HTMLElement.prototype, 'appendText', {configurable: true, writable: true, value(this: HTMLElement, text: string) {this.append(text);}});
afterEach(() => { document.body.replaceChildren(); });
it('renders a yearly recap without marking or hiding highlighted writing in Live Preview', async () => {
    const {app, addFile, texts, writes} = createMockApp();
    const source = libraryPageBytes(2025) + '\n==REMINDER==\n';
    const file = addFile('Library/Your 2025.md', source) as unknown as TFile;
    const editor = document.body.createDiv('markdown-source-view is-live-preview');
    editor.style.width = '390px';
    const root = editor.createDiv();
    const line = editor.createDiv({cls: 'cm-line', text: '==REMINDER=='});
    const scope = new Component();
    scope.load();
    try {
        const deps = {app, api: {}, index: {ready: Promise.resolve(), rows: () => [], on: () => () => {}}} as unknown as DashboardDeps;
        await mountDashboardView(root, file, 'library-wrap', {year: 2025}, scope as never, deps);
        expect(root.querySelector('.library-wrap .fp-hub-title')?.textContent).toBe('Your 2025');
        expect(line.className).toBe('cm-line');
        line.empty();
        line.createSpan({cls: 'cm-highlight', text: 'REMINDER'});
        await Promise.resolve();
        expect(line.className).toBe('cm-line');
        expect(line.hidden).toBe(false);
        expect(line.textContent).toBe('REMINDER');
        expect(texts.get(file.path)).toBe(source);
        expect(writes).toEqual([]);
    } finally {scope.unload();}
});

it.each(['movie','tv','book','game'] as const)('opens %s Collection Search from a heading-free index through its dashboard dispatcher', async medium => {
    const {app,addFile,texts,writes} = createMockApp(), def = MEDIA[medium];
    const file = addFile(def.hubNote, '# My collection\n') as unknown as TFile;
    const openLens = vi.fn(), openLinkText = vi.fn();
    Object.assign(app.workspace,{openLinkText});
    const root = document.body.createDiv(), scope = new Component();
    scope.load();
    const deps = {app, api:{pages:{isPreview:() => false}}, index:{ready:Promise.resolve(), rows:() => [], on:() => () => {}}, openLens} as unknown as DashboardDeps;
    try {
        await mountDashboardView(root,file,'media-hub',{medium,section:'counts'},scope as never,deps);
        const search = root.querySelector<HTMLButtonElement>('.fp-hub-segment.is-quiet')!;
        expect(search.textContent).toBe(medium === 'tv' ? 'Search TV shows' : 'Search ' + def.noun[1]);
        expect(search.disabled).toBe(false);
        search.click();
        expect(openLens).toHaveBeenCalledExactlyOnceWith('kind:' + medium,file,undefined);
        expect(openLinkText).not.toHaveBeenCalled();
        root.remove(); search.click();
        document.body.append(root);
        scope.unload(); search.click();
        expect(openLens).toHaveBeenCalledTimes(1);
        expect(texts.get(file.path)).toBe('# My collection\n');
        expect(writes).toEqual([]);
    } finally {scope.unload();}
});

it('disables the Search control without a collection dispatcher rather than opening a dead anchor', () => {
    const {app,addFile} = createMockApp(), def = MEDIA.movie, file = addFile(def.hubNote, '# Index') as unknown as TFile;
    const openLinkText = vi.fn();
    Object.assign(app.workspace,{openLinkText});
    const root = document.body.createDiv();
    renderHub(root,file,def,{app,rows:[],cover:() => '',isPreview:() => false,runCommand:async () => undefined},'counts');
    const search = root.querySelector<HTMLButtonElement>('.fp-hub-segment.is-quiet')!;
    expect(search.disabled).toBe(true);
    search.click();
    expect(openLinkText).not.toHaveBeenCalled();
});

// Native preview resize restores the saved logical source line after asynchronous Base layout.
it('updates the native resize restore along with the requested heading', () => {
    const file = {path: 'Library/TV/TV.md'} as TFile;
    const setEphemeralState = vi.fn(), openLinkText = vi.fn();
    const view = {file, getMode: () => 'preview', setEphemeralState};
    const app = {workspace: {getActiveViewOfType: () => view, openLinkText}, metadataCache: {getFileCache: () => ({headings: [{heading: 'Lenses', position: {start: {line: 80}}}]})}} as unknown as App;
    jumpToHubHeading(app, file, 'Lenses');
    expect(setEphemeralState).toHaveBeenCalledExactlyOnceWith({subpath: '#Lenses', scroll: 80});
    expect(openLinkText).not.toHaveBeenCalled();
    view.getMode = () => 'source';
    jumpToHubHeading(app, file, 'Lenses');
    expect(openLinkText).toHaveBeenCalledExactlyOnceWith(`${file.path}#Lenses`, file.path);
});

it.each(['tv', 'movie', 'book', 'game'] as const)('keeps status links and opens a scoped Search sheet even with a legacy anchor: %s', medium => {
    const def = MEDIA[medium], file = {path: def.hubNote} as TFile;
    const setEphemeralState = vi.fn(), openLinkText = vi.fn();
    const view = {file, getMode: () => 'preview', setEphemeralState};
    const app = {workspace: {getActiveViewOfType: () => view, openLinkText}, metadataCache: {getFileCache: () => ({headings: [...def.statuses.map(({heading}) => ({heading, level: 2})), {heading: 'Lenses', level: 2, position: {start: {line: 80}}}]})}} as unknown as App;
    const openLens = vi.fn();
    const root = document.body.createDiv();
    const rows = def.statuses.map((entry): MediaRow => ({file: {path: `fixture/${entry.status}.md`} as TFile, title: entry.status, status: entry.status, frontmatter: {Status: entry.status, 'Last Engaged': new Date().toISOString().slice(0, 10)}, year: null}));
    renderHub(root, file, def, {app, rows, openLens, cover: () => '', isPreview: () => true, runCommand: async () => undefined});
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.fp-hub-segment')];
    expect(buttons.at(-1)?.textContent).toBe(medium === 'tv' ? 'Search TV shows' : 'Search ' + def.noun[1]);
    for (const button of buttons) button.click();
    const headings = def.statuses.map(s => s.heading);
    expect(openLinkText.mock.calls).toEqual(headings.map(heading => [`${file.path}#${heading}`, file.path]));
    expect(setEphemeralState).not.toHaveBeenCalled();
    expect(openLens).toHaveBeenCalledExactlyOnceWith(`kind:${medium}`);
});

describe('hub counts agree with the in-motion shelf', () => {
    const selectionApp = {metadataCache: {getFileCache: () => ({frontmatter: {Type: 'movie', Status: 'Queue'}})}} as unknown as App;
    const today = new Date(2026, 10, 10, 12).getTime();
    const row = (name: string, status: string, engaged = '2026-11-09'): MediaRow => ({
        file: {path: `Library/Movies/${name}.md`, basename: name, extension: 'md'} as TFile, title: name, status, year: null,
        frontmatter: {Status: status, 'Last Engaged': engaged},
    });
    function draw(medium: keyof typeof MEDIA, rows: MediaRow[], heldUntil?: (path: string) => string) {
        const root = document.body.createDiv(), def = MEDIA[medium];
        renderHub(root, {path: def.hubNote} as TFile, def, {app: selectionApp, rows, heldUntil, openLens: vi.fn(), cover: () => '', isPreview: () => true, runCommand: async () => undefined});
        return root;
    }
    const segment = (root: HTMLElement, label: string) => [...root.querySelectorAll<HTMLButtonElement>(':scope .fp-hub > .fp-hub-segments > .fp-hub-segment')].find(button => button.querySelector('.fp-hub-label')?.textContent === label)!;
    const count = (button: HTMLElement) => button.querySelector('.fp-hub-count')?.textContent;
    afterEach(() => {vi.restoreAllMocks();});

    it('repairs a missed mount before Shift-click and stays subscribed through Done', () => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => {fn(0); return 1;});
        const root = draw('movie', [row('one', 'Queue'), row('two', 'Queue')]);
        const host = document.body.createDiv({cls: 'workspace-leaf-content'});
        host.append(root);
        const selection = selectionFor(host)!;
        const items = root.querySelectorAll<HTMLElement>('.fp-flow-item');
        const choose = (item: HTMLElement) => item.querySelector('.fp-cover')!.dispatchEvent(
            new MouseEvent('click', {bubbles: true, shiftKey: true, cancelable: true}));
        choose(items[0]);
        expect(selection.paths).toEqual(['Library/Movies/one.md']);
        expect(items[0].querySelector('.library-select-mark')?.textContent).toBe('Selected');
        expect(items[1].classList.contains('is-selectable')).toBe(true);
        choose(items[1]);
        expect(root.querySelectorAll('.fp-flow-item.is-selected .library-select-mark')).toHaveLength(2);
        selection.clear();
        expect(root.querySelector('.is-selected, .is-selectable, .library-select-mark')).toBeNull();
    });

    it('keeps one accessible mark when a selected cover fails and never revives a cleared mark', () => {
        const host = document.body.createDiv({cls: 'workspace-leaf-content'});
        const root = host.createDiv(), selection = selectionFor(host)!;
        const rows = ['one', 'two', 'three'].map(name => row(name, 'Queue'));
        renderHub(root, {path: MEDIA.movie.hubNote} as TFile, MEDIA.movie, {app: selectionApp, rows,
            cover: () => 'missing.png', isPreview: () => true, runCommand: async () => undefined});
        const cards = root.querySelectorAll<HTMLElement>('.fp-flow-item');
        const fail = (card: HTMLElement) => card.querySelector('img')!.dispatchEvent(new Event('error'));
        selection.toggle('Library/Movies/one.md');
        expect(cards[0].querySelectorAll('.library-select-mark')).toHaveLength(1);
        fail(cards[0]);
        expect(cards[0].querySelector('.fp-cover-glyph')).not.toBeNull();
        expect(cards[0].querySelector('.library-select-mark .library-visually-hidden')?.textContent).toBe('Selected');
        expect(root.querySelectorAll('.library-select-mark')).toHaveLength(1);
        expect(selection.paths).toEqual(['Library/Movies/one.md']);
        selection.toggle('Library/Movies/two.md');
        selection.clear();
        fail(cards[1]);
        expect(root.querySelector('.is-selected, .library-select-mark')).toBeNull();
        expect(selection.size).toBe(0);
        cards[2].remove();
        const detached = cards[2].innerHTML;
        fail(cards[2]);
        expect(cards[2].innerHTML).toBe(detached);
    });

    it('keeps the fallback while the whole hub is detached and reads selection on reinsertion', () => {
        const host = document.body.createDiv({cls: 'workspace-leaf-content'});
        const root = host.createDiv(), selection = selectionFor(host)!;
        const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'onNodeInserted');
        let inserted: (() => void) | undefined;
        Object.defineProperty(HTMLElement.prototype, 'onNodeInserted', {configurable: true, value(fn: () => void) {
            inserted = fn;
            return () => {inserted = undefined;};
        }});
        try {
            renderHub(root, {path: MEDIA.movie.hubNote} as TFile, MEDIA.movie, {app: selectionApp,
                rows: [row('one', 'Queue')], cover: () => 'missing.png', isPreview: () => true,
                runCommand: async () => undefined});
            const card = root.querySelector<HTMLElement>('.fp-flow-item')!;
            root.remove();
            selection.toggle('Library/Movies/one.md');
            card.querySelector('img')!.dispatchEvent(new Event('error'));
            expect(card.querySelector('.fp-cover-glyph')).not.toBeNull();
            expect(card.querySelector('.library-select-mark')).toBeNull();
            host.append(root);
            inserted!();
            expect(card.querySelector('.fp-cover-glyph')).not.toBeNull();
            expect(card.querySelectorAll('.library-select-mark')).toHaveLength(1);
            expect(card.querySelector('.library-select-mark')?.textContent).toBe('Selected');
        } finally {
            if (previous) Object.defineProperty(HTMLElement.prototype, 'onNodeInserted', previous);
            else Reflect.deleteProperty(HTMLElement.prototype, 'onNodeInserted');
        }
    });

    it('reads the mounted tab on insertion, disposes the old binding and repaints on redraw', () => {
        const first = document.body.createDiv({cls: 'workspace-leaf-content'});
        const second = document.body.createDiv({cls: 'workspace-leaf-content'});
        const a = selectionFor(first)!, b = selectionFor(second)!;
        a.toggle('Library/Movies/one.md');
        b.toggle('Library/Movies/two.md');
        const listeners = new Set<() => void>();
        const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'onNodeInserted');
        Object.defineProperty(HTMLElement.prototype, 'onNodeInserted', {configurable: true, value(fn: () => void) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        }});
        try {
            const subscribe = a.subscribe.bind(a);
            const stop = vi.fn();
            vi.spyOn(a, 'subscribe').mockImplementation(fn => {
                const off = subscribe(fn);
                return () => {stop(); off();};
            });
            const rows = [row('one', 'Queue'), row('two', 'Queue')];
            const root = draw('movie', rows);
            const selected = () => [...root.querySelectorAll<HTMLElement>('.fp-flow-item.is-selected')].map(item => item.dataset.href);
            first.append(root);
            listeners.forEach(fn => fn());
            listeners.forEach(fn => fn());
            expect(selected()).toEqual(a.paths);
            expect(a.subscribe).toHaveBeenCalledTimes(1);
            expect(root.querySelectorAll('.library-select-mark')).toHaveLength(1);
            second.append(root);
            listeners.forEach(fn => fn());
            expect(stop).toHaveBeenCalledTimes(1);
            expect(selected()).toEqual(b.paths);
            expect(a.paths).toEqual(['Library/Movies/one.md']);
            renderHub(root, {path: MEDIA.movie.hubNote} as TFile, MEDIA.movie, {app: selectionApp, rows,
                cover: () => '', isPreview: () => true, runCommand: async () => undefined});
            expect(listeners.size).toBe(1);
            expect(selected()).toEqual(b.paths);
            root.querySelector<HTMLElement>('.fp-flow-item')!.dispatchEvent(new KeyboardEvent('keydown', {key: ' '}));
            expect(root.querySelectorAll('.library-select-mark')).toHaveLength(2);
            b.clear();
            expect(selected()).toEqual([]);
        } finally {
            if (previous) Object.defineProperty(HTMLElement.prototype, 'onNodeInserted', previous);
            else Reflect.deleteProperty(HTMLElement.prototype, 'onNodeInserted');
        }
    });

    it.each(['tv', 'game'] as const)('%s counts four active titles in both segment and shelf, excluding two stalled titles', medium => {
        vi.spyOn(Date, 'now').mockReturnValue(today);
        const def = MEDIA[medium], status = def.statuses[0].status;
        const rows = Array.from({length: 6}, (_, i) => row(String(i), status, i < 4 ? '2026-11-09' : '2026-09-01'));
        const root = draw(medium, rows);
        expect(count(segment(root, def.statuses[0].label))).toBe('4');
        expect(root.querySelector('.fp-hub-now-head .fp-card-title')?.textContent).toBe(def.statuses[0].label);
        expect(root.querySelector('.fp-flow.is-compact-rows')).toBeNull();
        expect(root.querySelector('.fp-hub-now-head .fp-card-sub')?.textContent).toBe('4');
        expect([...root.querySelectorAll('.fp-flow-item')].map(item => item.getAttribute('href'))).toEqual(rows.slice(0, 4).map(row => row.file.path));
    });

    it('disables the zero Watching segment when every title is stalled, retaining the queued fallback', () => {
        vi.spyOn(Date, 'now').mockReturnValue(today);
        const root = draw('tv', [row('stalled', 'Watching', '2026-09-01'), row('next', 'Queue')]);
        const watching = segment(root, 'Watching');
        expect(count(watching)).toBe('0');
        expect(watching.classList.contains('is-zero')).toBe(true);
        expect(watching.disabled).toBe(true);
        expect(root.querySelector('.fp-hub-now-head')?.textContent).toBe('Up next1');
        expect(root.querySelectorAll('.fp-flow.is-compact-rows a .fp-cover-glyph')).toHaveLength(1);
    });

    it('counts a future Keep watching hold and follows its removal on redraw', () => {
        vi.spyOn(Date, 'now').mockReturnValue(today);
        const rows = [row('held', 'Watching', '2026-09-01'), row('waiting', 'Watching', '2026-09-01')];
        const root = draw('tv', rows, path => path === rows[0].file.path ? '2026-12-01' : '');
        expect(count(segment(root, 'Watching'))).toBe('1');
        expect(root.querySelector('.fp-hub-now-head')?.textContent).toBe('Watching1');
        renderHub(root, {path: MEDIA.tv.hubNote} as TFile, MEDIA.tv, {app: {} as App, rows, heldUntil: () => '', cover: () => '', isPreview: () => true, runCommand: async () => undefined});
        expect(count(segment(root, 'Watching'))).toBe('0');
        expect(segment(root, 'Watching').disabled).toBe(true);
        expect(root.querySelector('.fp-hub-now-head')).toBeNull();
    });

    it.each(['tv', 'game'] as const)('%s keeps literal quoted statuses consistent with the shelf', medium => {
        vi.spyOn(Date, 'now').mockReturnValue(today);
        const def = MEDIA[medium], status = `"${def.statuses[0].status}"`;
        const root = draw(medium, [row('active', status), row('waiting', status, '2026-09-01')]);
        // YAML quotes are normally parsed away. Literal quotes in an indexed value do not match hubNow.
        expect(count(segment(root, def.statuses[0].label))).toBe('0');
        expect(root.querySelector('.fp-hub-now-head')).toBeNull();
    });

    it.each(['movie', 'book', 'tv', 'game'] as const)('%s retains statusCounts for every unchanged segment', medium => {
        vi.spyOn(Date, 'now').mockReturnValue(today);
        const def = MEDIA[medium];
        const rows = def.statuses.flatMap((entry, i) => Array.from({length: i + 1}, (_, n) => row(`${i}-${n}`, entry.status, '2026-09-01')));
        const root = draw(medium, rows), counts = statusCounts(rows);
        for (const entry of def.statuses) {
            if ((medium === 'tv' || medium === 'game') && entry === def.statuses[0]) continue;
            expect(count(segment(root, entry.label))).toBe(String(counts.get(entry.status)));
        }
    });

    it.each([['movie', 4], ['tv', 5], ['book', 6], ['game', 6]] as const)('%s renders %i status targets before standalone Search with Wishlist on', (medium, size) => {
        const release = bindWishlist(selectionApp, () => true);
        let root: HTMLElement;
        try {root = draw(medium, Array.from({length: 10000}, (_, i) => row(String(i), 'Backlog', '2026-09-01')));}
        finally {release();}
        const targets = [...root.querySelectorAll<HTMLButtonElement>('.fp-hub-segments[role=navigation] > button.fp-hub-segment')];
        expect(targets).toHaveLength(size + 1);
        expect(targets[0].parentElement?.dataset.sectionCount).toBe(String(size));
        expect(targets.at(-1)?.matches('.is-quiet:enabled')).toBe(true);
        expect(targets.slice(0, size).map(target => target.querySelector('.fp-hub-label')?.textContent)).toEqual(MEDIA[medium].statuses.map(status => status.label));
        expect(count(segment(root, 'Backlog'))).toBe((10000).toLocaleString());
        expect(targets.slice(0, size).filter(target => !target.disabled)).toEqual([segment(root, 'Backlog')]);
    });

    it('uses one draw timestamp for the segment and shelf at the 30-day boundary', () => {
        const beforeMidnight = new Date(2026, 10, 10, 23, 59, 59).getTime();
        const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(beforeMidnight).mockReturnValue(new Date(2026, 10, 11).getTime());
        const root = draw('tv', [row('boundary', 'Watching', '2026-10-11')]);
        expect(count(segment(root, 'Watching'))).toBe('1');
        expect(root.querySelector('.fp-hub-now-head')?.textContent).toBe('Watching1');
        expect(clock).toHaveBeenCalledTimes(1);
    });
});


it.each(['source', 'other-file', 'missing-heading', 'no-active-view'] as const)('TV Lenses retains native link fallback: %s', scenario => {
    const file = {path: MEDIA.tv.hubNote} as TFile;
    const openLinkText = vi.fn(), setEphemeralState = vi.fn();
    const view = {file: scenario === 'other-file' ? {path: 'Other.md'} : file, getMode: () => scenario === 'source' ? 'source' : 'preview', setEphemeralState};
    const app = {workspace: {getActiveViewOfType: () => scenario === 'no-active-view' ? null : view, openLinkText}, metadataCache: {getFileCache: () => scenario === 'missing-heading' ? null : {headings: [{heading: 'Lenses', position: {start: {line: 80}}}]}}} as unknown as App;
    jumpToHubHeading(app, file, 'Lenses');
    expect(openLinkText).toHaveBeenCalledExactlyOnceWith(`${file.path}#Lenses`, file.path);
    expect(setEphemeralState).not.toHaveBeenCalled();
});

it.each([
    ['movie', false, 'Search'],
    ['tv', false, 'Lenses'],
    ['movie', true, 'Lenses'],
] as const)('Search follows a matching Movies block (%s), preferring old anchors when present (%s)', (medium, legacy, expected) => {
    const file = {path: MEDIA.movie.hubNote} as TFile;
    const source = '## Search\n\n```library\nview media-library-lens {"medium":"' + medium + '"}\n```' + (legacy ? '\n\n## Lenses' : '');
    const headings = [{heading:'Search', level:2, position:{start:{line:0}}}];
    if (legacy) headings.push({heading:'Lenses', level:2, position:{start:{line:6}}});
    expect(searchTarget(file.path, source, headings)).toBe(expected);
});

it.each(['preview', 'source', 'cancel', 'different-pane'])('focuses a delayed scoped Search field unless superseded (%s)', scenario => {
    vi.useFakeTimers();
    try {
        const file = {path: MEDIA.movie.hubNote} as TFile;
        const containerEl = document.body.createDiv();
        const host = containerEl.createDiv({cls: scenario === 'source' ? 'markdown-source-view is-live-preview' : 'markdown-preview-view'});
        const root = host.createDiv();
        const view = {file, containerEl, getMode: () => scenario === 'source' ? 'source' : 'preview'};
        let selected = true;
        const app = {workspace: {getActiveViewOfType: () => selected ? view : null, openLinkText: vi.fn()}} as unknown as App;
        renderHub(root, file, MEDIA.movie, {app, rows: [], cover: () => '', isPreview: () => true, runCommand: async () => undefined}, 'counts');
        const row = root.querySelector<HTMLButtonElement>('.fp-hub-segment.is-quiet')!;
        expect(row.textContent).toBe('Search movies');
        expect(row.firstElementChild?.querySelector('.jui-glyph')).not.toBeNull();
        expect(root.querySelector('.fp-hub-section')).not.toBeNull();
        focusHubSearch(app, file, 'movie', () => true);
        const input = (medium: string) => host.createDiv({cls:'fp-lens-picker', attr:{'data-library-search-medium':medium}}).createEl('input',{cls:'jp-input'});
        const other = input('book');
        vi.advanceTimersByTime(100);
        expect(document.activeElement).not.toBe(other);
        if (scenario === 'cancel') document.dispatchEvent(new KeyboardEvent('keydown'));
        if (scenario === 'different-pane') selected = false;
        const target = input('movie');
        vi.advanceTimersByTime(100);
        expect(document.activeElement === target).toBe(scenario === 'preview' || scenario === 'source');
    } finally {vi.useRealTimers();}
});

describe('media index disclosures', () => {
    const game = MEDIA.game, file = {path: game.hubNote} as TFile;
    const rows: MediaRow[] = [{file: {path: 'Game.md'} as TFile, title: 'Game', year: null,
        status: 'Backlog', frontmatter: {Status: 'Backlog', 'HLTB Main': 12}}];
    const openLens = vi.fn();
    const render = (root: HTMLElement, app: App, section?: string, note = file) =>
        renderHub(root, note, game, {app, rows, cover: () => '', isPreview: () => true, runCommand: async () => {},
            openLens, attention: [{text: '1 waiting', open: vi.fn()}]}, section);
    const toggle = (root: HTMLElement, key: string) => root.querySelector<HTMLButtonElement>(`[data-hub-section="${key}"]`)!;

    it('remembers independent choices across fresh full and arranged renders, leaving Search and actions available', () => {
        const store = new Map<string, boolean>();
        const vault = () => ({loadLocalStorage: store.get.bind(store), saveLocalStorage: store.set.bind(store),
            workspace: {openLinkText: vi.fn(), getActiveViewOfType: () => null}} as unknown as App);
        const app = vault(), root = document.body.createDiv();
        render(root, app);
        for (const key of ['counts', 'lengths', 'attention']) {
            const head = toggle(root, key);
            expect(head.getAttribute('aria-expanded')).toBe('true');
            expect(head.querySelector('button')).toBeNull();
            head.click();
            expect(head.getAttribute('aria-expanded')).toBe('false');
            for (const id of head.getAttribute('aria-controls')!.split(' ')) expect(document.getElementById(id)?.hidden).toBe(true);
            const block = document.body.createDiv();
            render(block, vault(), key);
            expect(toggle(block, key).getAttribute('aria-expanded')).toBe('false');
            expect(toggle(block, key).getAttribute('aria-controls')).not.toBe(head.getAttribute('aria-controls'));
        }
        expect(root.querySelector('.fp-hub-actions')!.closest('[hidden]')).toBeNull();
        const search = root.querySelector<HTMLButtonElement>('.fp-hub-segments > .is-quiet:last-child')!;
        expect(search.closest('[hidden]')).toBeNull();
        search.click();
        expect(openLens).toHaveBeenCalledWith('kind:game');
        expect(app.workspace.openLinkText).not.toHaveBeenCalled();
        toggle(root, 'lengths').click();
        render(root, vault());
        expect(root.querySelector<HTMLElement>('.fp-hub-lengths')!.hidden).toBe(false);
        expect(root.querySelector<HTMLElement>('.library-attention')!.hidden).toBe(true);
        render(root, app, 'counts', {path: 'Other.md'} as TFile);
        expect(toggle(root, 'counts').getAttribute('aria-expanded')).toBe('true');
    });

    it('keeps focus and the shelf offset through a folded redraw when local storage fails', () => {
        const fail = () => {throw new Error('unavailable');};
        const app = {loadLocalStorage: fail, saveLocalStorage: fail} as unknown as App;
        const root = document.body.createDiv();
        const draw = () => renderHub(root, file, MEDIA.movie, {app, rows: rows.map(row => ({...row, status: 'Queue',
            frontmatter: {Status: 'Queue'}})), cover: () => '', isPreview: () => true, runCommand: async () => {}}, 'now');
        draw();
        const strip = () => root.querySelector<HTMLElement>('.fp-flow')!;
        strip().scrollLeft = 85;
        toggle(root, 'now').focus();
        toggle(root, 'now').click();
        strip().scrollLeft = 0;
        draw();
        expect(document.activeElement).toBe(toggle(root, 'now'));
        expect(strip().hidden).toBe(true);
        toggle(root, 'now').click();
        expect(strip().hidden).toBe(false);
        expect(strip().scrollLeft).toBe(85);
    });
});
