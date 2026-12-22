vi.mock('../src/confirm-action', () => ({confirmAction: vi.fn(async () => true)}));
import {createPageApp} from './library-page-fixture';
import {beforeEach, expect, it, vi} from 'vitest';
const toast = vi.hoisted(() => vi.fn());
vi.mock('../src/production-edits', async original => ({...await original<Record<string, unknown>>(), undoNotice: toast}));
const pickers = vi.hoisted(() => [] as Array<{getSuggestions(query: string): unknown[]; emptyStateText: string; onClose(): void}>);
vi.mock('../src/mobile-sheet', async original => ({...await original<Record<string, unknown>>(), MobileSuggestModal: class {
    app: unknown; modalEl = document.createElement('div'); inputEl = document.createElement('input'); emptyStateText = '';
    constructor(app: unknown) {this.app = app; pickers.push(this as never);}
    setPlaceholder() {}
    open() {(this as unknown as {getSuggestions(query: string): unknown[]}).getSuggestions('');}
    onClose() {}
}}));
import {createMockApp, installObsidianDom} from './obsidian-mock';
import type {TFile} from 'obsidian';
import {clearYearWrapLines, renderYearWrap} from '../src/year-wrap-view';
import {libraryPageBytes, openLibraryPage} from '../src/library-pages';
import type {HomeRows} from '../src/home-model';
installObsidianDom();
Object.defineProperty(HTMLElement.prototype, 'setCssProps', {configurable: true, value(this: HTMLElement, props: Record<string, string>) {for (const [key, value] of Object.entries(props)) this.style.setProperty(key, value);}});
beforeEach(() => {document.body.empty(); toast.mockClear();});

it('creates a yearly page once across concurrent taps, opens it, and trashes it on Undo', async () => {
    const m = createPageApp();
    Object.assign(m.raw.fileManager, {trashFile: async (file: TFile) => {m.files.delete(file.path); m.texts.delete(file.path);}});
    const event = new MouseEvent('click');
    await Promise.all([openLibraryPage(m.app, 2026, event), openLibraryPage(m.app, 2026, event)]);
    expect(m.writes.filter(write => write.operation === 'create')).toHaveLength(1);
    expect(m.texts.get('Library/Your 2026.md')).toBe(libraryPageBytes(2026));
    expect(libraryPageBytes(2026)).toContain('view library-wrap {"year":2026}');
    expect(m.opened).toHaveLength(2);
    expect(toast.mock.calls[0][0]).toBe('Your 2026 page added');
    await toast.mock.calls[0][1]();
    expect(m.files.has('Library/Your 2026.md')).toBe(false);
});

it('renders saved lines and yearly sections from metadata without reading review text; redraws do not fade', () => {
    const m = createMockApp(), page = m.addFile('Library/Your 2026.md', libraryPageBytes(2026));
    const movie = m.addFile('Library/Movies/Number one.md', '## Review\nWords that must not be read on draw.');
    const fm = {Title: 'Number one', Rating: 'A+', Year: 2026, 'Year Rank': 1, 'Date Completed': '2026-03-12', Status: 'Completed'};
    m.raw.metadataCache.getFileCache = file => ({frontmatter: file.path === page.path ? {'Favourite Line': 'Six words from the saved favourite line.', 'Favourite Line From': '[[Library/Movies/Number one|Number one]]'} : fm}) as never;
    const read = vi.spyOn(m.raw.vault, 'cachedRead');
    const rows: HomeRows = {movie: [{file: movie as unknown as TFile, frontmatter: fm, title: 'Number one', year: '2026'}], tv: [], book: [], game: []};
    const root = document.body.createDiv(), deps = {app: m.app, cover: () => '', rows: () => rows, now: () => new Date(2026, 9, 31)};
    renderYearWrap(root, page as unknown as TFile, {year: 2026}, deps);
    expect(read).not.toHaveBeenCalled();
    expect(root.querySelector('.library-wrap')?.classList.contains('is-arriving')).toBe(true);
    expect(root.querySelector('.fd-lead__caption')?.textContent).toBe('Up to 31 Oct');
    expect([...root.querySelectorAll('.fd-count__label')].map(node => node.textContent)).toEqual(['movie']);
    expect(root.querySelector('blockquote')?.textContent).toBe('Six words from the saved favourite line.');
    expect(root.querySelector('.library-wrap-one')?.textContent).not.toContain('Completed');
    expect(root.querySelector('.library-wrap-one-meta')?.textContent).toBe('Movie');
    expect(root.querySelectorAll('.library-wrap-one .library-cover-grade')).toHaveLength(1);
    expect(root.querySelector('.library-wrap-one-meta .library-year-grade')).toBeNull();
    expect(root.textContent).not.toContain('First and latest');
    expect(root.textContent).not.toContain('Your taste');
    renderYearWrap(root, page as unknown as TFile, {year: 2026}, deps);
    expect(root.querySelector('.is-arriving')).toBeNull();
    expect(read).not.toHaveBeenCalled();
});

it('opens with the kit lead card: what you finished, the year switch beside it, then each kind counted in its colour', async () => {
    const m = createMockApp(), page = m.addFile('Library/Your 2025.md', libraryPageBytes(2025));
    m.addFile('Library/Your 2024.md', libraryPageBytes(2024));
    m.addFile('Library/Reading.md', '');
    const files = ['2024-05-01', '2025-03-12', '2025-07-01', '2026-02-02'].map((date, i) => ({file: m.addFile(`Library/Movies/Film ${i}.md`, ''), fm: {Title: `Film ${i}`, Rating: 'B', 'Date Completed': date, Status: 'Completed'}}));
    const show = m.addFile('Library/TV/Show.md', ''), showFm = {Title: 'Show', Rating: 'A', 'Date Completed': '2025-08-30', Status: 'Completed'};
    const article = m.addFile('Library/Articles/Piece.md', ''), articleFm = {Type: 'article', Title: 'Piece', 'Date Last Read': '2025-04-04'};
    const privatePaths = [article.path, ...['Library/Podcast/Episode.md', 'Library/Podcasts/Legacy.md', 'Library/YouTube/Video.md'].map(path => m.addFile(path, '').path)];
    const fms = new Map<string, Record<string, unknown>>([...files.map(entry => [entry.file.path, entry.fm] as const), [show.path, showFm], [article.path, articleFm]]);
    const getCache = vi.fn((file: {path: string}) => ({frontmatter: fms.get(file.path) ?? {}}));
    const read = vi.spyOn(m.raw.vault, 'cachedRead');
    m.raw.metadataCache.getFileCache = getCache as never;
    const rows: HomeRows = {movie: files.map(entry => ({file: entry.file as unknown as TFile, frontmatter: entry.fm, title: String(entry.fm.Title), year: entry.fm['Date Completed'].slice(0, 4)})), tv: [{file: show as unknown as TFile, frontmatter: showFm, title: 'Show', year: '2025'}], book: [], game: []};
    const root = document.body.createDiv(), deps = {app: m.app, cover: () => '', rows: () => rows, now: () => new Date(2026, 9, 31)};
    renderYearWrap(root, page as unknown as TFile, {year: 2025}, deps);
    expect(getCache.mock.calls.map(([file]) => file.path).filter(path => privatePaths.includes(path))).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    const wrap = root.querySelector('.library-wrap')!, lead = wrap.querySelector('.library-wrap-lead')!;
    expect(wrap.classList.contains('library-kit')).toBe(true);
    expect(wrap.firstElementChild).toBe(lead);
    expect([...lead.classList]).toEqual(expect.arrayContaining(['fd-card', 'is-lead', 'fd-tone-good']));
    expect(lead.querySelector('.fd-lead__label')?.textContent).toBe('Finished');
    expect(lead.querySelector('.fd-lead__figure')?.textContent).toBe('3');
    expect(lead.querySelector('.fd-lead__caption')).toBeNull();
    // The year switch sits in the same row as the figure, so nothing stands alone above the counts.
    const seg = lead.querySelector('.library-wrap-lead-row > .fd-seg')!;
    expect([...seg.querySelectorAll('.fd-seg__option')].map(option => [option.textContent, option.getAttribute('aria-checked')])).toEqual([['2024', 'false'], ['2025', 'true'], ['2026', 'false']]);
    expect([...lead.querySelectorAll('.fd-count')].map(count => [(count as HTMLElement).dataset.medium, count.textContent, count.tagName])).toEqual([['movie', '2movies', 'DIV'], ['tv', '1TV show', 'DIV']]);
    expect(wrap.textContent).not.toContain('Most read');
    expect(wrap.textContent).not.toContain('Most listened');
    // Another year opens that year's page; with Cmd it opens in a new tab and this page keeps its own year selected.
    const options = () => [...seg.querySelectorAll<HTMLButtonElement>('.fd-seg__option')], leaf = vi.spyOn(m.raw.workspace, 'getLeaf');
    options()[0]!.dispatchEvent(new MouseEvent('click', {bubbles: true, metaKey: true}));
    await vi.waitFor(() => expect(m.opened.at(-1)?.file.path).toBe('Library/Your 2024.md'));
    expect(leaf).toHaveBeenLastCalledWith(true);
    expect(options()[1]!.getAttribute('aria-checked')).toBe('true');
});

it('says a year with nothing finished in one line beside its year switch, with "yet" only for this year', () => {
    const m = createMockApp(), page = m.addFile('Library/Your 2023.md', libraryPageBytes(2023)), now = m.addFile('Library/Your 2026.md', libraryPageBytes(2026));
    const movie = m.addFile('Library/Movies/Before.md', ''), fm = {Title: 'Before', Rating: 'B', 'Date Completed': '2022-06-01', Status: 'Completed'};
    m.raw.metadataCache.getFileCache = file => ({frontmatter: file.path === movie.path ? fm : {}}) as never;
    const rows: HomeRows = {movie: [{file: movie as unknown as TFile, frontmatter: fm, title: 'Before', year: '2022'}], tv: [], book: [], game: []};
    const deps = {app: m.app, cover: () => '', rows: () => rows, now: () => new Date(2026, 9, 31)};
    const past = document.body.createDiv(), current = document.body.createDiv();
    renderYearWrap(past, page as unknown as TFile, {year: 2023}, deps);
    renderYearWrap(current, now as unknown as TFile, {year: 2026}, deps);
    expect(past.querySelector('.library-wrap-lead .fd-state.is-empty')?.textContent).toBe('Nothing finished in 2023');
    expect(past.querySelector('.library-wrap-lead')?.classList.contains('fd-tone-other')).toBe(true);
    expect(past.querySelector('.library-wrap-lead')?.classList.contains('fd-tone-good')).toBe(false);
    expect([...past.querySelectorAll('.library-wrap-lead-row > .fd-seg .fd-seg__option')].map(option => option.textContent)).toEqual(['2022', '2023']);
    expect(past.querySelector('.fd-counts')).toBeNull();
    expect(past.querySelectorAll('.fp-card')).toHaveLength(0);
    expect(current.querySelector('.fd-state')?.textContent).toBe('Nothing finished in 2026 yet');
});

it('checks empty candidates only on opening the picker and remembers emptiness until a note change', async () => {
    const m = createMockApp(), page = m.addFile('Library/Your 1901.md', libraryPageBytes(1901));
    const movie = m.addFile('Library/Movies/Empty review.md', '## Review\n***\n- [ ] Add Review of this very long title with many words\n');
    const fm = {Rating: 'A', Year: 1901, 'Date Completed': '1901-03'};
    const rows: HomeRows = {movie: [{file: movie as unknown as TFile, frontmatter: fm, title: 'Empty review', year: '1901'}], tv: [], book: [], game: []};
    const read = vi.spyOn(m.raw.vault, 'cachedRead'), root = document.body.createDiv();
    const deps = {app: m.app, cover: () => '', rows: () => rows, now: () => new Date(2026, 9, 31)};
    renderYearWrap(root, page as unknown as TFile, {year: 1901}, deps);
    expect(read).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('.library-wrap-line button')!.click();
    await vi.waitFor(() => expect(pickers.at(-1)?.emptyStateText).toBe('No lines from 1901'));
    expect(root.querySelector('.library-wrap-line')).not.toBeNull();
    pickers.at(-1)!.onClose();
    expect(root.querySelector('.library-wrap-line')).toBeNull();
    renderYearWrap(root, page as unknown as TFile, {year: 1901}, deps);
    expect(root.querySelector('.library-wrap-line')).toBeNull();
    clearYearWrapLines(1901);
    renderYearWrap(root, page as unknown as TFile, {year: 1901}, deps);
    expect(root.querySelector('.library-wrap-line')).not.toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
});
