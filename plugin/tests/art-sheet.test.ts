import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {TFile} from 'obsidian';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {chooseArt, type ArtSources} from '../src/art-chooser';
import type {ProductionEdits} from '../src/production-edits';
import type {ArtOption} from '../src/art-model';
vi.mock('../src/mobile-sheet', () => ({MobileModal: class {
    modalEl = document.createElement('div'); contentEl = document.createElement('div');
    constructor() {this.modalEl.append(this.contentEl);}
    setTitle(text: string) {this.modalEl.dataset.heading = text;}
    open() {document.body.append(this.modalEl); this.onOpen();}
    close() {this.onClose(); this.modalEl.remove();}
    onOpen() {} onClose() {}
}}));
const {app, files, addFile} = createMockApp();
files.set('Library/Movies', new TFolder('Library/Movies'));
const file = addFile('Library/Movies/Sample.md', '---\nTitle: Sample\n---\n') as unknown as TFile;
Object.assign(app.vault, {getFolderByPath: (path: string) => files.get(path) ?? null});
const edits = {replace: vi.fn()} as unknown as ProductionEdits;
const options: ArtOption[] = Array.from({length: 30}, (_, i) => ({id: String(i), thumb: `https://image.tmdb.org/t/p/w342/thumb-${i}.jpg`, full: `https://image.tmdb.org/t/p/w500/full-${i}.jpg`, group: i < 18 ? 'English' : 'Other'}));
const sources = (load: ArtSources['load']): ArtSources => ({load, fetch: vi.fn()});
const primary = () => document.querySelector<HTMLButtonElement>('.mod-cta')!;
const tiles = () => [...document.querySelectorAll<HTMLButtonElement>('button[data-id]')];
const cancel = () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel')!.click();
beforeEach(() => {
    document.body.replaceChildren(); installObsidianDom(); vi.clearAllMocks();
    Object.defineProperty(HTMLElement.prototype, 'addClasses', {configurable: true, value(this: HTMLElement, names: string[]) {this.classList.add(...names);}});
});
describe('art sheet behavior', () => {
    it.each(['poster', 'banner'] as const)('keeps the current %s neutral and offers only distinct replacements', async role => {
        const current = 'https://image.tmdb.org/t/p/original/current.jpg';
        const note = addFile(`Library/Movies/Current-${role}.md`, `---\nTitle: Sample\n${role === 'poster' ? 'display_cover' : 'display_banner'}: ${current}\n---\n`) as unknown as TFile;
        const same = {...options[0], full: current.replace('original', 'w500')};
        const result = chooseArt(app, note, 'movie', role, sources(async () => [same, ...options.slice(1, 3)]), edits);
        await vi.waitFor(() => expect(tiles()).toHaveLength(2));
        expect(document.querySelector('.library-art-modal')?.textContent).toContain('Save in Library/Movies/Artwork');
        const reference = document.querySelector('.library-art-current')!;
        expect(reference.matches('button, [aria-pressed], .is-picked')).toBe(false);
        expect(reference.querySelector('.library-shot-check')).toBeNull();
        expect(reference.querySelector('img')?.alt).toBe('Current');
        expect(primary().disabled).toBe(true);
        for (const tile of tiles()) {
            tile.click();
            expect([...document.querySelectorAll('.is-picked')]).toEqual([tile]);
            expect(tile.getAttribute('aria-pressed')).toBe('true');
            expect(primary().disabled).toBe(false);
        }
        tiles()[1].click();
        expect(primary().disabled).toBe(true);
        expect(document.querySelector('.is-picked')).toBeNull();
        cancel(); await result;
        const only = chooseArt(app, note, 'movie', role, sources(async () => [{...same, full: current}]), edits);
        await vi.waitFor(() => expect(document.querySelector('.library-art-current')).toBeTruthy());
        expect(tiles()).toHaveLength(0);
        expect(primary().disabled).toBe(true);
        expect(edits.replace).not.toHaveBeenCalled();
        cancel(); await only;
    });
    it('loads eight placeholders, shows 24 picks, expands without replacing earlier tiles, and never writes on pick', async () => {
        let loaded!: (options: ArtOption[]) => void;
        const result = chooseArt(app, file, 'movie', 'poster', sources(() => new Promise(resolve => {loaded = resolve;})), edits);
        expect(document.querySelectorAll('.is-placeholder')).toHaveLength(8); expect(primary().disabled).toBe(true);
        await vi.waitFor(() => expect(loaded).toBeTypeOf('function'));
        loaded(options); await vi.waitFor(() => expect(tiles()).toHaveLength(24));
        expect([...document.querySelectorAll('.library-art-heading')].map(h => h.textContent)).toEqual(['English  18', 'Other  12']);
        const first = tiles()[0]; first.click(); expect(first.getAttribute('aria-pressed')).toBe('true'); expect(primary().disabled).toBe(false);
        tiles()[1].click(); expect(first.getAttribute('aria-pressed')).toBe('false'); expect(tiles()[1].getAttribute('aria-pressed')).toBe('true');
        tiles()[1].click(); expect(primary().disabled).toBe(true); expect(edits.replace).not.toHaveBeenCalled();
        document.querySelector<HTMLButtonElement>('.library-art-more')!.click(); expect(tiles()).toHaveLength(30); expect(tiles()[0]).toBe(first);
        expect(tiles().every(t => t.querySelector('img')?.getAttribute('loading') === 'lazy')).toBe(true);
        cancel(); expect(await result).toBe(false);
    });
    it('removes a failed image and updates its count and selection', async () => {
        const result = chooseArt(app, file, 'movie', 'poster', sources(async () => options), edits);
        await vi.waitFor(() => expect(tiles()).toHaveLength(24));
        const first = tiles()[0]; first.click(); first.querySelector('img')!.dispatchEvent(new Event('error'));
        expect(tiles()).toHaveLength(23); expect(first.isConnected).toBe(false); expect(primary().disabled).toBe(true);
        expect(document.querySelector('.library-art-heading')!.textContent).toBe('English  17');
        expect(document.querySelector('.library-art-more')!.textContent).toBe('Show all 29'); cancel(); await result;
    });
    it('has no Current for missing art, no heading for one group, and only Cancel when empty', async () => {
        const result = chooseArt(app, file, 'movie', 'banner', sources(async () => options.slice(0, 1)), edits);
        await vi.waitFor(() => expect(tiles()).toHaveLength(1)); expect(document.querySelector('.library-art-heading')).toBeNull(); cancel(); await result;
        const empty = chooseArt(app, file, 'movie', 'banner', sources(async () => []), edits);
        await vi.waitFor(() => expect(document.querySelector('.library-shots-empty')?.textContent).toBe('No banners found for this title'));
        expect(primary().hidden).toBe(true); cancel(); await empty;
    });
    it('uses the exact failure words and retries the same source', async () => {
        const load = vi.fn<ArtSources['load']>().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(options);
        const result = chooseArt(app, file, 'movie', 'poster', sources(load), edits);
        await vi.waitFor(() => expect(document.querySelector('.library-shots-empty')?.textContent).toBe('Couldn’t load posters · try again'));
        [...document.querySelectorAll('button')].find(b => b.textContent === 'Try again')!.click();
        await vi.waitFor(() => expect(tiles()).toHaveLength(24)); expect(load).toHaveBeenCalledTimes(2); cancel(); await result;
    });
});

it('does not give unknown hosts to the image element or downloader', async () => {
    const unsafe = 'https://localhost/private.jpg';
    const note = addFile('Library/Movies/Untrusted.md', '---\nTitle: Film\nCover: ' + unsafe + '\n---\n') as unknown as TFile;
    const source = sources(async () => [{...options[0], full: unsafe}, {...options[1], thumb: unsafe}, options[2]]);
    const result = chooseArt(app, note, 'movie', 'poster', source, edits);
    await vi.waitFor(() => expect(tiles()).toHaveLength(1));
    expect(Array.from(document.images).map(img => img.src)).toEqual([options[2].thumb]);
    expect(source.fetch).not.toHaveBeenCalled();
    cancel(); await result;
});
