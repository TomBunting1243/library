import {afterEach, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {renderHome} from '../src/home-view';
import {renderYearWrap} from '../src/year-wrap-view';
import type {MediaRow} from '../src/lens-index';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {planMovieFolderLog} from '../src/movie-folder-log-plan';
import type {HistorySource} from '../src/title-history-data';
import {createMockApp, installObsidianDom, stringifyYaml, TFolder} from './obsidian-mock';

installObsidianDom();
Object.defineProperty(HTMLElement.prototype, 'appendText', {configurable: true, value(this: HTMLElement, text: string) {this.append(text);}});
afterEach(() => document.body.replaceChildren());

const path = 'Cinema/Cloud Atlas Fixture.md';
const day = '2026-12-23', again = '2026-12-24';
function first(date = day, title = 'Cloud Atlas Fixture') {
    return '---\n' + stringifyYaml({Type: 'movie', Title: title, Status: 'Completed', Rating: 'C', 'Date Completed': date}) + '---\n\n## Review\n\nMy original review.\n';
}
function log(before: string, rating: string) {
    return planMovieFolderLog(before, path, again).render({date: again, rating, viewingNotes: ''});
}
function fixture() {
    const f = createMockApp(), root = document.body.createDiv();
    const folder = new TFolder('Cinema');
    f.files.set(folder.path, folder);
    Object.assign(f.app.vault, {getFolderByPath: (p: string) => f.files.get(p) instanceof TFolder ? f.files.get(p) : null});
    const home = f.addFile('Library/Library.md', '') as unknown as TFile;
    const rows: MediaRow[] = [];
    function movie(p: string, bytes: string) {
        const file = f.addFile(p, bytes) as unknown as TFile, {fm} = splitMediaFrontmatter(bytes);
        rows.push({file, frontmatter: fm, title: String(fm.Title), year: ''});
        return file;
    }
    const read = vi.spyOn(f.app.vault, 'read');
    Object.assign(f.app.metadataCache, {getFileCache: (file: TFile) => ({frontmatter: rows.find(row => row.file === file)?.frontmatter,
        headings: [...(f.texts.get(file.path) ?? '').matchAll(/^(#{2,3}) (.+)$/gmu)].map(match => ({level: match[1].length, heading: match[2]}))})});
    let revision = 1;
    const historySource = {app: f.app, readMediaFolderRevision: () => ({revision, selection: {version: 1, paths: {movie: 'Cinema'}}}),
        index: {isReady: true, mediaScopeRevision: 1, scopedFolderPath: () => 'Cinema', isScopedMember: () => true}} as unknown as HistorySource;
    const draw = () => renderHome(root, home, {app: f.app, historySource, rows: () => ({movie: rows, tv: [], book: [], game: []}),
        now: () => new Date(2026, 11, 25), cover: () => '', runCommand: async () => {}, heldUntil: () => ''});
    const grades = () => [...root.querySelectorAll('.lhm-lists .lhm-row')].map(el => el.querySelector('.lhm-row-trailing')?.textContent ?? '');
    const drawYear = () => {
        const page = f.addFile('Library/Your 2026.md', '') as unknown as TFile;
        renderYearWrap(root, page, {year: 2026}, {app: f.app, historySource,
            now: () => new Date(2026, 11, 25), rows: () => ({movie: rows, tv: [], book: [], game: []}), cover: () => ''});
    };
    return {...f, draw, drawYear, root, movie, read, grades, changeScope: () => revision++};
}

it('shows each saved watch grade in Recently finished without inventing one for an ungraded same-day repeat', async () => {
    const f = fixture(), bytes = log(log(first(), 'B+'), '');
    const file = f.movie(path, bytes);
    f.draw();
    await vi.waitFor(() => expect(f.grades()).toEqual(['', 'B+', 'C']));
    expect(f.read.mock.calls.map(([item]) => item)).toEqual([file]);
    expect(f.texts.get(path)).toBe(bytes);
    expect(f.writes).toEqual([]);
});

it('reads legacy Rating cells only for visible histories', async () => {
    const f = fixture();
    const text = log(first(), 'A-').replace('## Review', '## Summary').replace('## Rewatches','### Completion History').replace('| Grade |','| Rating |');
    f.movie(path, text);
    for (let i = 0; i < 8; i++) f.movie('Cinema/One' + i + '.md', first('2026-12-20', 'One' + i));
    f.movie('Cinema/Hidden.md', text.replaceAll('2026-12-2', '2026-11-2'));
    f.draw();
    await vi.waitFor(() => expect(f.grades().slice(0, 2)).toEqual(['A−', 'C']));
    expect(f.read.mock.calls.map(([item]) => item.path)).toEqual([path]);
});

it('does not borrow title grades for incomplete event tables or theater-only rows', async () => {
    const f = fixture(), bytes = log(first(), '');
    const theater = bytes.replace(`| ${again} | - | - |`, `| ${again} | - | A |`);
    expect(theater).not.toBe(bytes);
    f.movie(path, theater);
    f.movie('Cinema/Incomplete.md', bytes.replace(`| ${day} | C |`, '| 2026-12-19 | C |'));
    f.draw();
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(2));
    expect(f.grades()).toEqual(['', '', 'C', '']);
});

it.each(['unload','scope change'])('ignores a late read after %s', async what => {
    const f = fixture(), bytes = log(first(), 'A');
    f.movie(path, bytes);
    let resolve!: (bytes: string) => void;
    f.read.mockImplementationOnce(() => new Promise(r => {resolve = r;}));
    const release = f.draw();
    expect(f.read).toHaveBeenCalledTimes(1);
    if (what === 'unload') release(); else f.changeScope();
    resolve(bytes);
    await new Promise(r => setTimeout(r, 0));
    expect(f.grades()).toEqual(['', '']);
});

it('uses actual watch order for First and Latest on a same-day three-watch yearly page', async () => {
    const f = fixture(), bytes = log(log(first(again), 'B'), 'A');
    f.movie(path, bytes);
    f.drawYear();
    await vi.waitFor(() => expect([...f.root.querySelectorAll('.lhm-list .lhm-row-trailing')].map(el => el.textContent)).toEqual(['C', 'A']));
    expect(f.read).toHaveBeenCalledTimes(1);
});

it('uses an explicit event grade instead of a conflicting title Rating even for a single dated visit', async () => {
    const f = fixture(), initial = first().replace('Status: Completed','Status: Queue').replace(/['"]?Date Completed['"]?: .*\n/u, '');
    const bytes = log(initial, 'B');
    expect(splitMediaFrontmatter(bytes).fm.Rating).toBe('C');
    f.movie(path, bytes);
    f.draw();
    await vi.waitFor(() => expect(f.grades()).toEqual(['B']));
});
