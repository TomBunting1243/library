import {afterEach, describe, expect, it, vi} from 'vitest';
import type {MarkdownPostProcessorContext} from 'obsidian';
import {createMockApp, installObsidianDom} from './obsidian-mock';
import {readySections} from '../src/ready-section';
import {renderTvSeason} from '../src/tv-render';
import {LIBRARY_RUN} from '../src/library-run';
import {pageRhythm, type PageRhythmDeps} from '../src/page-rhythm';
import {noteWidgets, type NoteWidgetDeps} from '../src/note-widgets';

vi.mock('../src/tv-page-widgets', async original => ({...await original<object>(),
    mountEpisodeList: vi.fn(async (root: HTMLElement) => {root.createDiv({cls: 'library-ep-rows'});}),
    mountSeasonGrid: vi.fn(async (root: HTMLElement) => {root.createDiv({cls: 'library-season-grid'});})}));
vi.mock('../src/plays-widgets', async original => ({...await original<object>(), mountPlaysList: vi.fn((root: HTMLElement) => {root.createDiv({cls: 'library-plays-rows'});})}));
vi.mock('../src/module-loader', () => ({loadChunk: vi.fn(async () => ({mountMarginalia: (root: HTMLElement) => {root.createDiv({cls: 'read-drawn'}); return {destroy: vi.fn()};}}))}));
installObsidianDom();
afterEach(() => {document.body.replaceChildren();});
function setup(kind = 'movie', section = 'Remote Status') {
    const mock = createMockApp(), path = `Library/Startup/${kind}.md`;
    mock.addFile(path, `## ${section}\n`);
    const children: Array<{unload(): void}> = [];
    const ctx = {sourcePath: path, getSectionInfo: () => ({text: `## ${section}\n`, lineStart: 0, lineEnd: 0}), addChild: (child: {load(): void; unload(): void}) => {children.push(child); child.load();}} as unknown as MarkdownPostProcessorContext;
    let runtime = false, index = false, active = true;
    const waiters: Array<(ok: boolean) => void> = [];
    const readiness = {ready: () => runtime && index, active: () => active, wait: () => new Promise<boolean>(resolve => waiters.push(resolve))};
    const el = document.createElement('div');
    el.innerHTML = `<h2>${section}</h2>`;
    document.body.append(el);
    const advance = async (r: boolean, i: boolean) => {runtime = r; index = i; if (r && i) waiters.splice(0).forEach(resolve => resolve(true)); await Promise.resolve(); await Promise.resolve();};
    return {mock, el, ctx, children, readiness, advance, stop: () => {active = false;}, fail: async () => {waiters.splice(0).forEach(resolve => resolve(false)); await Promise.resolve();}};
}
describe('section-owned startup completion', () => {
    it.each([true, false])('waits for both readiness gates (runtime first: %s), mounts once in its original section', async runtimeFirst => {
        const s = setup(), mount = vi.fn(), process = readySections(mount, s.readiness, undefined, 'test');
        process(s.el, s.ctx); process(s.el, s.ctx);
        await s.advance(runtimeFirst, !runtimeFirst);
        expect(mount).not.toHaveBeenCalled();
        await s.advance(true, true);
        expect(mount).toHaveBeenCalledExactlyOnceWith(s.el, s.ctx);
    });
    it('runs both processors even when the second is delivered after the readiness microtask', async () => {
        const s = setup(); await s.advance(true, true);
        const first = vi.fn(), second = vi.fn();
        readySections(first, s.readiness, undefined, 'first')(s.el, s.ctx);
        await Promise.resolve(); await Promise.resolve();
        readySections(second, s.readiness, undefined, 'second')(s.el, s.ctx);
        await vi.waitFor(() => {expect(first).toHaveBeenCalledOnce(); expect(second).toHaveBeenCalledOnce();});
        expect(s.children).toHaveLength(1);
    });
    it.each(['section', 'plugin', 'failed'])('preserves Markdown after %s cancellation', async reason => {
        const s = setup(), mount = vi.fn(), process = readySections(mount, s.readiness, undefined, 'test'), before = s.el.innerHTML;
        process(s.el, s.ctx);
        if (reason === 'section') s.children.forEach(child => child.unload());
        if (reason === 'plugin') s.stop();
        if (reason === 'failed') await s.fail(); else await s.advance(true, true);
        expect(mount).not.toHaveBeenCalled(); expect(s.el.innerHTML).toBe(before);
    });
    it.each([
        ['tv-season', 'Episodes', '.library-ep-rows'],
        ['tv-show', 'Seasons', '.library-season-grid'],
        ['podcast-show', 'Episodes', '.library-plays-rows'],
    ])('completes %s / %s without reopening or replacing its section', async (kind, section, selector) => {
        const s = setup(kind, section);
        const deps = {app: s.mock.app, readiness: s.readiness, kindOf: () => s.readiness.ready() ? kind : '', tv: () => s.readiness.ready() ? {} : null, plays: () => s.readiness.ready() ? {} : null} as unknown as PageRhythmDeps;
        const heading = s.el.firstElementChild;
        pageRhythm(deps)(s.el, s.ctx);
        expect(s.el.querySelector(selector)).toBeNull();
        await s.advance(true, false); expect(s.el.querySelector(selector)).toBeNull();
        await s.advance(true, true);
        expect(s.el.querySelector(selector)).not.toBeNull(); expect(s.el.firstElementChild).toBe(heading);
        expect(s.mock.writes).toEqual([]);
    });
    it('keeps empty Notes visible before readiness', () => {
        const s = setup('movie', 'Notes');
        pageRhythm({app:s.mock.app,readiness:s.readiness,kindOf:()=>'',tv:()=>null})(s.el,s.ctx);
        expect(s.el.hasClass('library-section-hidden')).toBe(false);
    });
    it('never applies a widget reservation to the note’s ordinary Notes heading', () => {
        const s = setup('movie', 'Notes'), saved = window.ResizeObserver;
        window.ResizeObserver=class{observe(){}disconnect(){}} as unknown as typeof ResizeObserver;
        s.el.setCssProps=props=>{for(const [key,value] of Object.entries(props))s.el.style.setProperty(key,value);};
        try {
            const heights=new Map([[`${s.ctx.sourcePath}::section:${window.innerWidth}:0`,45]]);
            readySections(vi.fn(() => {}),s.readiness,heights as never,'test')(s.el,s.ctx);
            expect(s.el.hasClass('library-reserved')).toBe(false);
        } finally {window.ResizeObserver=saved;}
    });
    it.each(['generated', 'authored'])('keeps the %s TV heading visible before readiness and after startup failure', async kind => {
        const s = setup('tv-season', 'Episodes');
        const generated = renderTvSeason({
            show: {id: 1, name: 'A show', poster: '', backdrop: ''}, showNoteLinkPath: 'TV/A show',
            season: {season_number: 1}, targetStatus: 'Planning', totalSeasons: 1,
            seasonDetails: {season_number: 1, episodes: [{episode_number: 1, name: 'The crossing', overview: 'Fog at sea.'}]},
            meta: {firstAired: '', lastAired: '', network: '', creators: [], genres: [], totalSeasons: 1, totalEpisodes: 1, airingStatus: ''},
        });
        // The host supplies the whole note and the exact lines it rendered. The heading
        // alone is not a generated guide: an author can use the very same words.
        const heading = 'Episode 1: The crossing';
        const text = kind === 'generated' ? generated : '## Episodes\n### ' + heading + '\n\nMy own notes.\n';
        const line = text.split('\n').indexOf('### ' + heading);
        expect(line).toBeGreaterThan(0);
        s.mock.texts.set(s.ctx.sourcePath, text);
        s.ctx.getSectionInfo = () => ({text, lineStart: line, lineEnd: line});
        s.el.innerHTML = '<h3>' + heading + '</h3>';
        const original = s.el.firstElementChild;
        s.mock.raw.metadataCache.getFileCache = () => ({frontmatter: {Type: 'TV', Show: 'A show', Season: 1}});
        const deps = {app: s.mock.app, readiness: s.readiness, kindOf: () => '', tv: () => null} as unknown as PageRhythmDeps;
        pageRhythm(deps)(s.el, s.ctx);
        expect(s.el.hasClass('library-section-hidden')).toBe(false);
        await s.fail();
        await vi.waitFor(() => expect(s.el.hasClass('library-section-hidden')).toBe(false));
        expect(s.el.firstElementChild).toBe(original);
        expect(s.el.textContent).toBe(heading);
        expect(s.mock.texts.get(s.ctx.sourcePath)).toBe(text);
        expect(s.mock.writes).toEqual([]);
    });
    it.each(['Remote Status', 'Status'])('preserves the original %s table before, after and on failed readiness', async section => {
        for (const ready of [true, false]) {
            const s = setup('movie', section);
            const text = '## ' + section + '\n| Field | Value |\n|---|---|\n| Plex | [[Saved]] |';
            s.ctx.getSectionInfo = () => ({text, lineStart: 1, lineEnd: 3});
            s.el.innerHTML = '<div class="table-wrapper"><table><tbody><tr><td>Plex</td><td><a href="Saved">Saved</a></td></tr></tbody></table></div>';
            const table = s.el.querySelector('table'), link = s.el.querySelector('a'), before = s.el.innerHTML;
            const deps = {app: s.mock.app, readiness: s.readiness, kindOf: () => 'movie', tv: () => null, plex: vi.fn(() => true)};
            pageRhythm(deps)(s.el, s.ctx);
            expect(s.el.querySelector('table')).toBe(table);
            if (ready) await s.advance(true, true);
            else await s.fail();
            expect(s.el.innerHTML).toBe(before);
            expect(s.el.querySelector('a')).toBe(link);
            expect(deps.plex).not.toHaveBeenCalled();
            expect(s.mock.writes).toEqual([]);
        }
    });
    it('leaves Read native after readiness', async () => {
        const s = setup('movie', 'Supporting Material');
        s.el.innerHTML = '<h3>Read</h3>';
        const deps = {app: s.mock.app, readiness: s.readiness, kindOf: () => s.readiness.ready() ? 'movie' : '', marginalia: () => ({}), companies: {}, isMobile: () => false} as unknown as NoteWidgetDeps;
        noteWidgets(deps)(s.el, s.ctx);
        expect(s.el.querySelector('.read-drawn')).toBeNull();
        await s.advance(true, true);
        expect(s.el.innerHTML).toBe('<h3>Read</h3>');
        expect(s.mock.writes).toEqual([]);
    });
});

// ready-after-reload: every section readySections owns carries this load's run, and an inactive (unloading) render stamps nothing.
describe('section run stamp', () => {
    it('stamps the current Library run when it takes the section', () => {
        const s = setup(), process = readySections(vi.fn(async () => {}), s.readiness, undefined, 'test');
        process(s.el, s.ctx);
        expect(s.el.hasAttribute('data-library-section')).toBe(true);
        expect(s.el.getAttribute('data-library-run')).toBe(LIBRARY_RUN);
    });
    it('stamps nothing while Library is inactive, so the after-ready refresh sees the section as stale', () => {
        const s = setup(); s.stop();
        readySections(vi.fn(async () => {}), s.readiness, undefined, 'test')(s.el, s.ctx);
        expect(s.el.hasAttribute('data-library-run')).toBe(false);
    });
});
