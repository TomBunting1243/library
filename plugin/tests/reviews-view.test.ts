import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async original => {
    const actual = await original<Record<string, unknown>>();
    class SearchComponent {
        inputEl: HTMLInputElement;
        constructor(parent: HTMLElement) {this.inputEl = parent.appendChild(document.createElement('input'));}
        setPlaceholder(value: string) {this.inputEl.placeholder = value; return this;}
        setValue(value: string) {this.inputEl.value = value; return this;}
        onChange(fn: (value: string) => void) {this.inputEl.addEventListener('input', () => fn(this.inputEl.value)); return this;}
    }
    class DropdownComponent {
        selectEl: HTMLSelectElement;
        constructor(parent: HTMLElement) {this.selectEl = parent.appendChild(document.createElement('select'));}
        addOption(value: string, label: string) {this.selectEl.add(new Option(label, value)); return this;}
        setValue(value: string) {this.selectEl.value = value; return this;}
        onChange(fn: (value: string) => void) {this.selectEl.addEventListener('change', () => fn(this.selectEl.value)); return this;}
    }
    class ToggleComponent {
        toggleEl: HTMLElement;
        constructor(parent: HTMLElement) {this.toggleEl = parent.appendChild(document.createElement('button'));}
        private value = false;
        setValue(value: boolean) {this.value = value; return this;}
        onChange(fn: (value: boolean) => void) {
            this.toggleEl.addEventListener('click', () => {this.value = !this.value; fn(this.value);});
            return this;
        }
    }
    return {...actual, SearchComponent, DropdownComponent, ToggleComponent};
});
vi.mock('../src/dashboard-hub', () => ({beginFolio: (root: HTMLElement, cls: string) => {root.empty(); return root.createDiv({cls});}}));
vi.mock('../src/file-menu', () => ({attachFileMenu: vi.fn()}));
vi.mock('../src/tv-page-widgets', () => ({arrive: vi.fn()}));
import type {DashboardApi} from '../src/dashboard-views';
import {MarkdownRenderer} from 'obsidian';
import {renderReviews} from '../src/reviews-view';
import {reviewScope} from '../src/reviews-scope';
import {Component, createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
const observers: Array<{targets: Set<Element>; fire(): void}> = [];
beforeEach(() => {
    installObsidianDom();
    Object.defineProperty(HTMLElement.prototype, 'win', {get: () => window, configurable: true});
    Object.defineProperty(HTMLElement.prototype, 'setCssProps', {value(this: HTMLElement, props: Record<string, string>) {for (const [key, value] of Object.entries(props)) this.style.setProperty(key, value);}, configurable: true});
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {return {height: this.classList.contains('lrv-row') ? 153 : 0, width: 600} as DOMRect;});
    vi.stubGlobal('IntersectionObserver', class {
        targets = new Set<Element>();
        constructor(private callback: IntersectionObserverCallback) {observers.push(this);}
        observe(el: Element) {this.targets.add(el);} unobserve(el: Element) {this.targets.delete(el);} disconnect() {this.targets.clear();}
        fire() {this.callback([...this.targets].map(target => ({target, isIntersecting: true})) as IntersectionObserverEntry[], this as unknown as IntersectionObserver);}
    });
});
afterEach(() => {document.body.empty(); observers.length = 0; vi.unstubAllGlobals();});
function setup(n = 2) {
    const mock = createMockApp();
    const movies = new TFolder('Library/Movies');
    mock.files.set(movies.path, movies);
    Object.assign(mock.app.vault, {getFolderByPath: (path: string) => path === movies.path ? movies : null});
    Object.assign(mock.app.metadataCache, {getFileCache: () => ({frontmatter: {Type: 'movie'}})});
    const files = Array.from({length: n}, (_, i) => mock.addFile(`Library/Movies/Film ${i}.md`, '---\nType: movie\n---\n## Review\nA fine review.'));
    movies.children.push(...files);
    const api = {pages: {kindOf: () => 'movie'}, props: {frontmatter: () => ({'Date Watched': '2026-10-01', Rating: 'A'})}} as unknown as DashboardApi;
    const root = document.body.createDiv(), scope = new Component(); scope.load();
    const read = vi.spyOn(mock.app.vault, 'cachedRead'), failed = vi.fn();
    const mount = () => renderReviews(root, files[0] as unknown as import('obsidian').TFile, {app: mock.app, api, collection: reviewScope(mock.app, () => ({revision: 1, selection: undefined})), scope: scope as unknown as import('obsidian').Component, cover: () => '', failed});
    return {...mock, root, scope, files, read, failed, mount};
}
describe('Reviews collection boundaries', () => {
    async function fixture() {
        const {mountDashboardView} = await import('../src/dashboard-views');
        const s = setup(0);
        const fields = new Map<string, Record<string, unknown>>();
        const folders = new Map<string, InstanceType<typeof TFolder>>();
        function dir(path: string) {
            let value = folders.get(path);
            if (!value) {
                value = new TFolder(path); folders.set(path, value);
                if (path.includes('/')) dir(path.slice(0, path.lastIndexOf('/'))).children.push(value);
            }
            return value;
        }
        function add(path: string, type: string, text = 'Review text') {
            const file = s.addFile(path, '---\nType: ' + type + '\nStatus: Completed\n---\n## Review\n' + text);
            file.parent = dir(path.slice(0, path.lastIndexOf('/'))); file.parent.children.push(file);
            fields.set(path, {Type: type, Status: 'Completed'});
            return file;
        }
        const page = s.addFile('Library/Reviews.md', '');
        Object.assign(s.app.vault, {configDir: '.obsidian', getFolderByPath: (path: string) => folders.get(path) ?? null});
        const metadata = vi.fn((file: {path: string}) => ({frontmatter: fields.get(file.path) ?? {}}));
        Object.assign(s.app.metadataCache, {getFileCache: metadata, on: s.app.vault.on});
        const listeners = new Set<() => void>(), indexListeners = new Set<() => void>();
        let state: import('../src/media-folders').MediaFolderRevision | null = null;
        let revision = 0;
        function select(paths?: Record<string, string> | null) {
            state = paths === null ? null : {revision: ++revision, selection: paths ? {version: 1, paths} : undefined};
            for (const listener of listeners) listener();
        }
        const mount = () => mountDashboardView(s.root, page as never, 'library-reviews', {}, s.scope as never, {
            app: s.app, index: {ready: Promise.resolve(), rows: () => [], premiseOf: async () => '', on: (_event, cb) => {
                const fn = () => cb([]); indexListeners.add(fn); return () => {indexListeners.delete(fn);};
            }},
            api: {commands: {run: async () => {}}, images: {display: () => ''},
                props: {frontmatter: f => fields.get(f?.path ?? '') ?? {}},
                pages: {kindOf: f => String(fields.get(f.path)?.Type ?? ''), sourceOf: f => f, isPreview: () => false}},
            readBookFolders: () => {if (!state) throw Error('Pending'); return state;},
            watchBookFolders: fn => {listeners.add(fn); return () => {listeners.delete(fn);};}
        });
        const paths = () => [...s.root.querySelectorAll<HTMLElement>('.lrv-year .lrv-row')].map(el => el.dataset.path).sort();
        return {...s, add, select, mount, paths, listeners, folders, metadata, indexListeners};
    }
    it('includes selected titles, seasons and optional episodes only', async () => {
        const s = await fixture();
        const chosen = ['Films/New.md','Games/New.md','Reading/History/New.md','Shows/A/A.md','Shows/A/A (Season 1).md'];
        chosen.forEach((path,i) => s.add(path, ['movie','game','book','tv','tv-season'][i]));
        const episode = 'Shows/A/A - S01E01.md'; s.add(episode, 'tv-episode');
        for (const path of ['Films/Sub/Extra.md','Library/Movies/Old.md','Library/Other/Extra.md','Reading/Extra.md']) s.add(path,'movie');
        s.add('Shows/Playlists/X - S01E02.md','tv-episode');
        s.add('Shows/X - S01E03.md','article');
        s.add('Games/A/Extra.md','game');
        s.select({movie:'Films', game:'Games', book:'Reading', tv:'Shows'});
        await s.mount();
        await vi.waitFor(() => expect(s.paths()).toEqual([...chosen].sort()));
        s.root.querySelector<HTMLButtonElement>('.lrv-toggle button')!.click();
        await vi.waitFor(() => expect(s.paths()).toEqual([...chosen,episode].sort()));
        expect(s.read.mock.calls.map(([file]) => file.path).sort()).toEqual([...chosen,episode].sort());
        s.scope.unload();
    });
    it('revokes old links and refreshes a replacement with the same path, timestamp and size', async () => {
        const s = await fixture(), path = 'Library/My films/Title.md';
        s.add(path, 'movie', 'Old prose');
        s.select({movie: 'Library/My films'}); await s.mount();
        await vi.waitFor(() => expect(s.root.textContent).toContain('Old prose'));
        const old = s.root.querySelector<HTMLAnchorElement>('.lrv-title')!;
        s.folders.set('Library/My films', new TFolder('Library/My films'));
        s.add(path, 'movie', 'New prose');
        for (const listener of s.indexListeners) listener();
        old.click(); expect(s.opened).toEqual([]);
        expect(s.root.textContent).not.toContain('Old prose');
        await vi.waitFor(() => expect(s.root.textContent).toContain('New prose'));
        s.scope.unload();
    });
    it('refuses conflicting source bytes and renders later edits in the selected collection', async () => {
        const s = await fixture(), path = 'Books/Example.md';
        const book = s.add(path, 'book');
        const body = s.texts.get(path)!;
        s.texts.set(path, body.replace('Type: book', 'Type: article'));
        s.select({book:'Books'}); await s.mount();
        await vi.waitFor(() => expect(s.root.textContent).toContain('No reviews yet'));
        s.texts.set(path, body); book.stat.mtime++;
        Object.assign(s.root, {checkVisibility: () => true});
        s.emit('changed', book);
        await vi.waitFor(() => expect(s.paths()).toEqual([path]), {timeout: 2000});
        s.scope.unload();
    });
    it('distinguishes empty, hidden and filtered results and clears only the search filters', async () => {
        const s = await fixture();
        s.add('Shows/A - S01E01.md','tv-episode');
        s.select({}); await s.mount();
        await vi.waitFor(() => expect(s.root.textContent).toContain('No reviews yet'));
        s.select({tv:'Shows'});
        await vi.waitFor(() => expect(s.root.textContent).toContain('Turn on Quick notes and episodes to see these entries.'));
        expect(s.root.querySelector('.lrv-empty button')).toBeNull();
        s.root.querySelector<HTMLButtonElement>('.lrv-toggle button')!.click();
        const search = s.root.querySelector('input')!;
        search.value = 'absent'; search.dispatchEvent(new Event('input'));
        await vi.waitFor(() => expect(s.root.textContent).toContain('Nothing matches'));
        s.root.querySelector<HTMLButtonElement>('.lrv-empty button')!.click();
        await vi.waitFor(() => expect(s.paths()).toEqual(['Shows/A - S01E01.md']));
        s.scope.unload();
    });
    it('invalidates mounted links and pending reads when reassigned or unconfirmed', async () => {
        const s = await fixture(), old = s.add('Library/Movies/Old.md','movie'), fresh = s.add('Films/Fresh.md','movie');
        s.select(); await s.mount();
        await vi.waitFor(() => expect(s.paths()).toEqual([old.path]));
        const link = s.root.querySelector<HTMLAnchorElement>('.lrv-title')!;
        let release!: () => void;
        const blocked = new Promise<void>(resolve => {release = resolve;});
        s.read.mockImplementationOnce(async () => {await blocked; return s.texts.get(fresh.path)!;});
        s.select({movie:'Films'});
        expect(s.paths()).toEqual([]); link.click(); expect(s.opened).toEqual([]);
        await vi.waitFor(() => expect(s.read.mock.calls.at(-1)?.[0]).toBe(fresh));
        s.select(null); release();
        await vi.waitFor(() => expect(s.root.querySelector('.library-reviews')?.getAttribute('aria-busy')).toBe('false'));
        expect(s.paths()).toEqual([]);
        s.select({}); expect(s.paths()).toEqual([]);
        s.select({movie:'Films'}); await vi.waitFor(() => expect(s.paths()).toEqual([fresh.path]));
        s.scope.unload(); expect(s.listeners.size + s.indexListeners.size).toBe(0);
    });
});
