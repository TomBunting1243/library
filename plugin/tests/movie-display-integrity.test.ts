import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Component, type TFile} from 'obsidian';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {movieGenreOpener} from '../src/movie-genre';
import type LibraryPlugin from '../src/main';
import {mountPageHeader, type HeaderDeps} from '../src/page-header';
import {applyRhythm, pageRhythm} from '../src/page-rhythm';
import {EditorState} from '@codemirror/state';
import {EditorView} from '@codemirror/view';
import * as obsidian from 'obsidian';
import {liveWidgets, type LiveWidgetDeps} from '../src/live-widgets';
import {mountTitleNoteBody} from '../src/title-note-body';

let owner: Component;
const append = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'appendText');
beforeEach(() => {
    installObsidianDom();
    owner = new Component();
    owner.load();
    Object.defineProperty(HTMLElement.prototype, 'appendText', {configurable: true, value(this: HTMLElement, t: string) {this.append(t);}});
    vi.stubGlobal('createSvg', () => Object.assign(document.createElement('svg'), {createSvg: () => document.createElement('path')}));
    // CodeMirror subscribes to print changes on mount and unsubscribes on destroy.
    vi.stubGlobal('matchMedia', (media: string) => {
        const events = new window.EventTarget();
        return Object.assign(events, {
            media, matches: media === '(prefers-reduced-motion: reduce)', onchange: null,
            addListener: (listener: EventListener) => events.addEventListener('change', listener),
            removeListener: (listener: EventListener) => events.removeEventListener('change', listener),
        });
    });
});
afterEach(() => {
    owner.unload();
    if (append) Object.defineProperty(HTMLElement.prototype, 'appendText', append);
    else Reflect.deleteProperty(HTMLElement.prototype, 'appendText');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

async function movie(live: boolean, interactive = false, container?: HTMLElement) {
    const h = createMockApp(), view = (container ?? document.body).createDiv(live ? 'markdown-source-view is-live-preview library-has-header' : 'markdown-reading-view library-has-header');
    const sizer = container ? view.createDiv(live ? 'cm-sizer' : 'markdown-preview-sizer') : view;
    const root = sizer.createDiv('library-auto-header').createDiv();
    h.files.set('Library/Movies', new TFolder('Library/Movies'));
    const file = h.addFile('Library/Movies/Lantern.md', 'Keep this review.') as unknown as TFile;
    const fm = {Title: 'Lantern', Status: 'Queue', Runtime: 103, Year: 2024, 'Release Date': '2024-02-23', Genres: ['Drama', 'Mystery']};
    const model = {kindOf: () => 'movie', sourceOf: () => file, isPreview: () => false, fmOf: () => fm, year: () => '2024',
        coverCandidates: () => [], names: (v: unknown) => Array.isArray(v) ? v : [], runtimeText: () => '1h 43m'};
    const deps = {app: h.app, pages: async () => model, images: {display: (v: string) => v},
        movieGenre: interactive ? () => vi.fn() : undefined, actions: {supports: () => true},
        bindAppearance: () => () => {}} as unknown as HeaderDeps;
    await mountPageHeader(root, file, owner, deps);
    const facts = () => [...root.querySelectorAll<HTMLElement>('.library-header-facts .lh-fact')].filter(el => !el.hidden).map(el => el.textContent);
    return {h, view, sizer, root, facts, file, deps};
}

function summary(view: HTMLElement, text: string) {
    const wrap = view.createDiv('cm-callout').createDiv('markdown-rendered');
    const callout = wrap.createDiv({cls: 'callout', attr: {'data-callout': 'summary'}});
    const paragraph = callout.createDiv('callout-content').createEl('p', {text});
    const link = paragraph.createEl('a', {href: '#end', text: 'The last sentence.'});
    return {wrap, callout, paragraph, link};
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
describe('Movie display integrity', () => {
    it('offers a native More on a late Live Preview callout, preserves Markdown nodes and releases the fold on unload', async () => {
        const {view, h} = await movie(true);
        const long = 'The original chart waits at the bottom of the tide pool. '.repeat(13);
        const {wrap, callout, paragraph, link} = summary(view, long);
        const short = summary(view, 'A note.');
        await tick();
        const more = callout.querySelector<HTMLButtonElement>('button.library-lede-more');
        expect(more?.textContent).toBe('More');
        expect(more?.type).toBe('button');
        expect(wrap.classList.contains('is-folded')).toBe(true);
        expect(short.callout.querySelector('button')).toBeNull();
        more!.focus();
        expect(document.activeElement).toBe(more);
        more!.click();
        await tick();
        expect(callout.querySelector('button')).toBeNull();
        expect(wrap.classList.contains('is-folded')).toBe(false);
        expect(paragraph.querySelector('a')).toBe(link);
        expect(paragraph.textContent).toBe(long + 'The last sentence.');
        const redrawn = summary(view, long);
        await tick();
        expect(redrawn.callout.querySelectorAll('button')).toHaveLength(1);
        owner.unload();
        expect(redrawn.callout.querySelector('button')).toBeNull();
        expect(redrawn.wrap.classList.contains('is-folded')).toBe(false);
        expect(h.writes).toEqual([]);
    });

    it.each(['Fact', 'Property'])('keeps the %s table facts and only suppresses exact repeated generated header spans', async heading => {
        const {view, facts, h} = await movie(false);
        expect(facts()).toEqual(expect.arrayContaining(['23 Feb 2024', 'Drama, Mystery']));
        const body = view.createDiv();
        body.innerHTML = '<table><thead><tr><th>'+heading+'</th><th>Value</th></tr></thead><tbody><tr><td>Release date</td><td>23 Feb 2024</td></tr><tr><td>Genres</td><td>Drama, Mystery</td></tr><tr><td>Notes</td><td><a href="#my-note">My note</a></td></tr></tbody></table>';
        const link = body.querySelector('a');
        applyRhythm(body, {lines: ['## Details', '| '+heading+' | Value |'], lineStart: 1, section: 'Details', sub: '', kind: 'movie'});
        await tick();
        expect(facts()).toContain('1h 43m');
        expect(facts()).not.toContain('23 Feb 2024');
        expect(facts()).not.toContain('Drama, Mystery');
        expect(body.querySelector('a')).toBe(link);
        expect(body.textContent).toContain('23 Feb 2024');
        expect(body.textContent).toContain('Drama, Mystery');
        body.remove();
        await tick();
        expect(facts()).toEqual(expect.arrayContaining(['23 Feb 2024', 'Drama, Mystery']));
        expect(h.writes).toEqual([]);
    });

    it('restores generated facts while their mounted Details ancestor is hidden or collapsed', async () => {
        const {view, facts} = await movie(false);
        const section = view.createEl('details');
        section.open = true;
        const body = section.createDiv();
        body.innerHTML = '<table><thead><tr><th>Fact</th><th>Value</th></tr></thead><tbody><tr><td>Release date</td><td>23 Feb 2024</td></tr></tbody></table>';
        applyRhythm(body, {lines: ['## Details', '| Fact | Value |'], lineStart: 1, section: 'Details', sub: '', kind: 'movie'});
        await tick();
        expect(facts()).not.toContain('23 Feb 2024');
        for (const toggle of [
            (hide: boolean) => {section.open = !hide;},
            (hide: boolean) => {body.hidden = hide;},
            (hide: boolean) => {body.classList.toggle('is-collapsed', hide);},
            (hide: boolean) => {body.classList.toggle('library-section-hidden', hide);},
            (hide: boolean) => {body.querySelector('tbody')!.hidden = hide;},
        ]) {
            toggle(true);
            await tick();
            expect(facts()).toContain('23 Feb 2024');
            toggle(false);
            await tick();
            expect(facts()).not.toContain('23 Feb 2024');
        }
    });

    it('restores the header genre actions when a duplicate button becomes unavailable in place', async () => {
        const {view, root, facts} = await movie(true, true);
        const body = view.createDiv();
        body.innerHTML = '<table><thead><tr><th>Property</th><th>Value</th></tr></thead><tbody><tr><td>Genres</td><td>Drama, Mystery</td></tr></tbody></table>';
        applyRhythm(body, {lines: ['## Details', '| Property | Value |'], lineStart: 1, section: 'Details', sub: '', kind: 'movie'});
        const cell = body.querySelector('dd')!;
        const actions = [...root.querySelectorAll<HTMLButtonElement>('button.library-movie-genre')];
        cell.replaceChildren(actions[0].cloneNode(true), ', ', actions[1].cloneNode(true));
        const last = cell.querySelectorAll('button')[1];
        await tick();
        expect(facts()).not.toContain('Drama, Mystery');
        for (const attr of ['disabled', 'hidden'] as const) {
            last[attr] = true;
            await tick();
            expect(facts()).toContain('Drama, Mystery');
            last[attr] = false;
            await tick();
            expect(facts()).not.toContain('Drama, Mystery');
        }
        owner.unload();
        await tick();
        expect(facts()).toContain('Drama, Mystery');
    });

    it('keeps differing dates and the only set of genre actions', async () => {
        const {view, root, facts} = await movie(false, true);
        const body = view.createDiv();
        body.innerHTML = '<table><thead><tr><th>Fact</th><th>Value</th></tr></thead><tbody><tr><td>Release date</td><td>23 Feb 2024 (festival)</td></tr><tr><td>Genres</td><td>Drama, Mystery</td></tr></tbody></table>';
        applyRhythm(body, {lines: ['## Details', '| Fact | Value |'], lineStart: 1, section: 'Details', sub: '', kind: 'movie'});
        await tick();
        expect(facts()).toEqual(expect.arrayContaining(['23 Feb 2024', 'Drama, Mystery']));
        expect(root.querySelectorAll('button.library-movie-genre')).toHaveLength(2);
        expect(body.textContent).toContain('(festival)');
    });
});

// C7: the native Fact / Value thead is significant. A headerless mock is
// converted to a definition list and never exercises this Reading / Live path.
describe.each(['Reading', 'Live'])('Movie Details with an interactive header in %s', mode => {
    it.each(['Fact', 'Property'])('keeps an actionable genre route as %s / Value appears and leaves', async heading => {
        const live = mode === 'Live';
        const {h, view, root, facts, file} = await movie(live, true);
        const body = view.createDiv();
        const markdown = [
            '| ' + heading + ' | Value |', '| --- | --- |', '| Genres | Drama, Mystery |',
            '| Notes | [Mine](#notes) |',
        ].join('\n');
        const text = '---\nType: movie\n---\nBefore.\n\n## Details\n\n' + markdown + '\n\nAfter.';
        h.texts.set(file.path, text);
        const frontmatter = {Type: 'movie', Genres: ['Drama', 'Mystery']};
        h.raw.metadataCache.getFileCache = () => ({frontmatter});
        const open = vi.fn();
        const deps = {app: h.app, enabled: () => true, kindOf: () => 'movie', tv: () => null, movieGenre: () => open,
            height: () => undefined, remember: () => {}, isMobile: () => false, marginalia: () => null, plainMarkdown: () => false};
        const buttons = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('button.library-movie-genre')];
        const names = ['Drama', 'Mystery'];
        expect(facts()).toContain('Drama, Mystery');
        expect(buttons(root).map(b => b.textContent)).toEqual(names);
        const link = document.createElement('a');
        link.href = '#notes';
        link.textContent = 'Mine';
        const render = (host: HTMLElement) => {
            const table = host.createEl('table'), head = table.createEl('thead').createEl('tr');
            head.createEl('th', {text: heading});
            head.createEl('th', {text: 'Value'});
            const rows = table.createEl('tbody'), genres = rows.createEl('tr'), notes = rows.createEl('tr');
            genres.createEl('td', {text: 'Genres'});
            genres.createEl('td', {text: 'Drama, Mystery'});
            notes.createEl('td', {text: 'Notes'});
            notes.createEl('td').append(link);
        };
        let editor: EditorView | undefined;
        try {
            if (live) {
                vi.spyOn(obsidian.MarkdownRenderer, 'render').mockImplementation(async (_app, source, host) => {
                    if (source === markdown) render(host);
                });
                const state = EditorState.create({doc: text, extensions: [
                    obsidian.editorLivePreviewField.init(() => true),
                    obsidian.editorInfoField.init(() => ({file}) as obsidian.MarkdownFileInfo),
                    liveWidgets(deps as unknown as LiveWidgetDeps),
                ]});
                editor = new EditorView({state, parent: body});
            } else {
                render(body);
                await pageRhythm(deps)(body, {
                    docId: file.path, sourcePath: file.path, frontmatter, addChild: child => owner.addChild(child),
                    getSectionInfo: () => ({text, lineStart: 7, lineEnd: 10}),
                } as obsidian.MarkdownPostProcessorContext);
            }
            await vi.waitFor(() => expect(buttons(body).map(b => b.textContent)).toEqual(names));
            await tick();
            expect(facts()).not.toContain('Drama, Mystery');
            expect(facts()).toContain('1h 43m');
            expect(body.querySelector('a')).toBe(link);
            if (heading === 'Fact') {
                expect([...body.querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['Fact', 'Value']);
                expect(body.querySelector('tbody tr td:last-child')?.textContent).toBe('Drama, Mystery');
            } else {
                expect(body.querySelector('table')).toBeNull();
                expect(body.querySelector('dl.library-facts dd')?.textContent).toBe('Drama, Mystery');
            }
            const actions = buttons(body);
            for (const button of actions) button.click();
            expect(open.mock.calls.map(([name]) => name)).toEqual(names);
            for (const attr of ['disabled', 'hidden'] as const) {
                actions[1][attr] = true;
                await tick();
                expect(facts()).toContain('Drama, Mystery');
                actions[1][attr] = false;
                await tick();
                expect(facts()).not.toContain('Drama, Mystery');
            }
            body.hidden = true;
            await tick();
            expect(facts()).toContain('Drama, Mystery');
            body.hidden = false;
            await tick();
            expect(facts()).not.toContain('Drama, Mystery');
            if (editor) {
                editor.dispatch({selection: {anchor: text.indexOf('Mystery')}});
                expect(editor.state.doc.toString()).toBe(text);
            } else body.remove();
            await tick();
            expect(actions[0].isConnected).toBe(false);
            actions[0].click();
            expect(open).toHaveBeenCalledTimes(2);
            expect(facts()).toContain('Drama, Mystery');
            expect(buttons(root).map(b => b.textContent)).toEqual(names);
            expect(h.texts.get(file.path)).toBe(text);
            expect(h.writes).toEqual([]);
        } finally {editor?.destroy();}
    });
});

describe.each(['Reading', 'Live'])('Generated movie Details in %s', mode => {
    const fm = {'Release Date': '2024-02-23', Genres: ['Drama', 'Mystery']};
    const text = '## Review\n\nKeep this review.';
    const date = '23 Feb 2024', genres = 'Drama, Mystery';
    const actions = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('button.library-movie-genre')];

    it('uses the matching generated date and both real genre actions while they are available', async () => {
        const {h, view, root, facts, file} = await movie(mode === 'Live', true);
        const section = view.createEl('details'), slot = section.createDiv();
        section.open = true;
        const scope = owner.addChild(new Component()), open = vi.fn();
        mountTitleNoteBody(slot, {app: h.app, file, kind: 'movie', text, fm, scope, current: () => true, movieGenre: () => open});
        await tick();

        const list = slot.querySelector('dl');
        expect(list?.querySelector('.title-pair dd')?.textContent).toBe(date);
        expect(actions(slot).map(button => button.textContent)).toEqual(fm.Genres);
        expect(facts()).toContain('1h 43m');
        expect(facts()).not.toContain(date);
        expect(facts()).not.toContain(genres);
        const [first, second] = actions(slot);
        first.click();
        second.click();
        expect(open.mock.calls.map(([name]) => name)).toEqual(fm.Genres);

        for (const attr of ['disabled', 'hidden'] as const) {
            second[attr] = true;
            await tick();
            expect(facts()).toContain(genres);
            expect(facts()).not.toContain(date);
            second[attr] = false;
            await tick();
            expect(facts()).not.toContain(genres);
        }
        section.open = false;
        await tick();
        expect(facts()).toEqual(expect.arrayContaining([date, genres]));
        section.open = true;
        await tick();
        expect(facts()).not.toContain(date);
        expect(facts()).not.toContain(genres);
        expect(slot.querySelector('dl')).toBe(list);

        scope.unload();
        await tick();
        expect(slot.querySelector('dl')).toBeNull();
        expect(facts()).toEqual(expect.arrayContaining([date, genres]));
        expect(actions(root).map(button => button.textContent)).toEqual(fm.Genres);
        first.click();
        expect(open).toHaveBeenCalledTimes(2);
        expect(h.writes).toEqual([]);
    });

    it('reconciles after navigation hides the owner and restores the header when the generated list is removed', async () => {
        const leaf = document.body.createDiv('workspace-leaf-content library-navigating');
        // Match the production navigation cascade in the DOM test environment.
        leaf.createEl('style', {text: '.library-navigating :is(.markdown-preview-sizer,.cm-sizer),'
            + '.library-navigating :is(.markdown-preview-sizer,.cm-sizer) *{visibility:hidden!important}'});
        const {h, sizer, facts, file} = await movie(mode === 'Live', true, leaf);
        const slot = sizer.createDiv();
        mountTitleNoteBody(slot, {app: h.app, file, kind: 'movie', text, fm, scope: owner.addChild(new Component()),
            current: () => true, movieGenre: () => vi.fn<() => void>()});
        const list = slot.querySelector('dl')!, body = slot.querySelector('.library-title-body')!;
        expect(list).toBeTruthy();
        expect(getComputedStyle(list).visibility).toBe('hidden');
        await tick();
        expect(facts()).toEqual(expect.arrayContaining([date, genres]));

        leaf.classList.remove('library-navigating');
        await tick();
        expect(getComputedStyle(list).visibility).toBe('visible');
        expect(facts()).not.toContain(date);
        expect(facts()).not.toContain(genres);

        list.remove();
        await tick();
        expect(body.isConnected).toBe(true);
        expect(facts()).toEqual(expect.arrayContaining([date, genres]));
        expect(h.writes).toEqual([]);
    });

    it('keeps header facts for another view, different precision, and incomplete or missing genre actions', async () => {
        const live = mode === 'Live';
        const {h, view, facts, file} = await movie(live, true);
        const other = view.createDiv(live ? 'markdown-source-view is-live-preview' : 'markdown-reading-view');
        const ownSlot = view.createDiv(), otherSlot = other.createDiv();
        const scope = owner.addChild(new Component()), open = vi.fn();
        const mount = (slot: HTMLElement, fields: Record<string, unknown>, movieGenre?: () => typeof open) =>
            mountTitleNoteBody(slot, {app: h.app, file, kind: 'movie', text, fm: fields, scope, current: () => true, movieGenre});

        mount(otherSlot, fm, () => open);
        await tick();
        expect(actions(otherSlot)).toHaveLength(2);
        expect(facts()).toEqual(expect.arrayContaining([date, genres]));

        mount(ownSlot, {...fm, release_date_precision: 'month', Genres: ['Drama']}, () => open);
        await tick();
        expect(ownSlot.querySelector('.title-pair dd')?.textContent).toBe('Feb 2024');
        expect(actions(ownSlot).map(button => button.textContent)).toEqual(['Drama']);
        expect(facts()).toEqual(expect.arrayContaining([date, genres]));

        mount(ownSlot, {...fm, Genres: ['Mystery', 'Drama']}, () => open);
        await tick();
        expect(actions(ownSlot).map(button => button.textContent)).toEqual(['Mystery', 'Drama']);
        expect(facts()).not.toContain(date);
        expect(facts()).toContain(genres);

        mount(ownSlot, fm);
        await tick();
        expect([...ownSlot.querySelectorAll('.title-genres dd')].map(value => value.textContent)).toEqual(fm.Genres);
        expect(actions(ownSlot)).toHaveLength(0);
        expect(facts()).not.toContain(date);
        expect(facts()).toContain(genres);
        expect(h.writes).toEqual([]);
    });
});

it('keeps authored Fact / Value genre markup and the header actions intact', async () => {
    const {h, view, file, facts} = await movie(false, true);
    const body = view.createDiv();
    body.innerHTML = '<table><thead><tr><th>Fact</th><th>Value</th></tr></thead><tbody><tr><td>Genres</td><td><a href="#mine">Drama</a>, <em>Mystery</em></td></tr></tbody></table>';
    const before = body.innerHTML, anchor = body.querySelector('a'), emphasis = body.querySelector('em');
    const text = '## Details\n\n| Fact | Value |\n| --- | --- |\n| Genres | [Drama](#mine), *Mystery* |';
    await pageRhythm({app: h.app, kindOf: () => 'movie', tv: () => null, movieGenre: () => vi.fn<() => void>()})(body, {
        docId: file.path, sourcePath: file.path, frontmatter: {Type: 'movie'}, addChild: child => owner.addChild(child),
        getSectionInfo: () => ({text, lineStart: 2, lineEnd: 4}),
    } as obsidian.MarkdownPostProcessorContext);
    await tick();
    expect(body.innerHTML).toBe(before);
    expect(body.querySelector('a')).toBe(anchor);
    expect(body.querySelector('em')).toBe(emphasis);
    expect(facts()).toContain('Drama, Mystery');
    expect(h.writes).toEqual([]);
});

it.each(['Fact', 'Property'])('keeps a fresh header usable above retained %s actions from an older folder revision', async heading => {
    const {h, view, root, facts, file, deps} = await movie(false, true);
    const frontmatter = {Type: 'movie', Genres: ['Drama', 'Mystery']};
    h.raw.metadataCache.getFileCache = () => ({frontmatter});
    let revision = 1;
    const openAdd = vi.fn();
    const movieGenre = movieGenreOpener({
        app: h.app, runtimeReady: true, disposed: false, settings: {plainMarkdown: false},
        readMediaFolderRevision: () => ({revision, selection: {version: 1, paths: {movie: 'Library/Movies'}}}),
        index: {movieScopeRevision: 1, isScopedMovieMember: (candidate: TFile) => candidate === file},
        editorSurfaces: {openAdd},
    } as unknown as LibraryPlugin);
    const body = view.createDiv();
    body.innerHTML = '<table><thead><tr><th>' + heading + '</th><th>Value</th></tr></thead><tbody><tr><td>Genres</td><td>Drama, Mystery</td></tr></tbody></table>';
    const text = '## Details\n\n| ' + heading + ' | Value |\n| --- | --- |\n| Genres | Drama, Mystery |';
    await pageRhythm({app: h.app, kindOf: () => 'movie', tv: () => null, movieGenre})(body, {
        docId: file.path, sourcePath: file.path, frontmatter, addChild: child => owner.addChild(child),
        getSectionInfo: () => ({text, lineStart: 2, lineEnd: 4}),
    } as obsidian.MarkdownPostProcessorContext);
    await tick();
    expect(facts()).not.toContain('Drama, Mystery');
    const retained = body.querySelectorAll<HTMLButtonElement>('button.library-movie-genre')[1];
    retained.click();
    expect(openAdd).toHaveBeenCalledWith('movie', expect.objectContaining({name: 'Mystery'}));
    openAdd.mockClear();

    // The folder path and the file are unchanged. A new settings revision alone
    // invalidates both retained callbacks, even though the buttons look enabled.
    revision++;
    root.parentElement!.remove();
    const fresh = view.createDiv('library-auto-header').createDiv();
    await mountPageHeader(fresh, file, owner, {...deps, movieGenre});
    await tick();
    expect(retained.isConnected).toBe(true);
    retained.click();
    expect(openAdd).not.toHaveBeenCalled();
    const buttons = [...fresh.querySelectorAll<HTMLButtonElement>('.lh-fact:not([hidden]) button.library-movie-genre')];
    expect(buttons.map(b => b.textContent)).toEqual(['Drama', 'Mystery']);
    buttons[1].click();
    expect(openAdd).toHaveBeenCalledOnce();
    expect(openAdd).toHaveBeenCalledWith('movie', expect.objectContaining({name: 'Mystery'}));
    expect(h.writes).toEqual([]);
});
