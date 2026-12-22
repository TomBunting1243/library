import {Text} from '@codemirror/state';
import {MarkdownView, editorInfoField, editorLivePreviewField, type MarkdownPostProcessorContext,
    type Plugin, type TFile, type WorkspaceLeaf} from 'obsidian';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import * as connections from '../src/connections-core';
import {arrangeExisting, compileDocument} from '../src/document-layout';
import {stockTemplate} from '../src/document-template';
import {liveBlocks} from '../src/live-widgets';
import {placedDocumentBlocks} from '../src/document-blocks';
import {registerLibraryBlocks} from '../src/library-blocks';
import {MediaNoteBodies} from '../src/media-note-bodies';
import {createMockApp, installObsidianDom} from './obsidian-mock';

const directive = (block: string) => `view document-block {"block":"${block}"}`;
const fence = (block: string) => ['```library', directive(block), '```'].join('\n');
const blocks = (text: string, kind: string) => [...placedDocumentBlocks(text, kind).keys()];

describe('placed document blocks', () => {
    it.each([
        ['movie', ['details', 'history']],
        ['book', ['reading-log', 'details']],
        ['game', ['details', 'progress', 'credits']],
        ['tv-show', ['summary', 'seasons', 'credits', 'air-dates', 'details', 'history']],
        ['tv-season', ['summary', 'episodes', 'history', 'air-dates', 'details', 'credits']],
        ['tv-episode', ['summary', 'review', 'in-season', 'air-dates', 'details', 'history', 'credits']]
    ])('keeps the declared %s order across mixed prose and CRLF', (kind, ids) => {
        for (const order of [ids, [...ids].reverse()]) {
            const text = order.map(fence).join('\n\nAn authored paragraph.\n\n');
            expect(blocks(text, kind)).toEqual(order);
            expect(blocks(text.replace(/\n/gu, '\r\n'), kind)).toEqual(order);
        }
    });

    it('ignores protected, duplicated, nested, incomplete and wrong-kind fences', () => {
        const history = fence('history');
        const body = [
            '````markdown\n' + history + '\n````',
            '<!--\n' + history + '\n-->',
            '%%\n' + history + '\n%%',
            '<details>\n\n' + history + '\n\n</details>',
            history.replace(/^/gmu, '> '),
            '- Example\n\n' + history.replace(/^/gmu, '  '),
            '```library\nview document-block {"block":"history","other":1}\n```',
            fence('reading-log'), fence('details'), fence('details'),
            '```library\n' + directive('history')
        ].join('\n\n');
        expect(blocks(body, 'movie')).toEqual([]);
        const valid = '﻿---\r\nType: movie\r\n---\r\n\r\n' + history;
        expect(placedDocumentBlocks(valid, 'movie').get('history')).toEqual({block: 'history', line: 4});
    });
});

beforeEach(() => installObsidianDom());
afterEach(() => document.body.replaceChildren());

function fixture(placed: string, kind = 'movie', props = 'Type: movie\nRewatches: [2026-12-05]\nYear: 2022', path = 'Library/Test.md') {
    const m = createMockApp(), owner = new MediaNoteBodies({
        connections: {app: m.app, kindOf: () => kind, isMobile: () => false,
            index: {scopedFolderPath: () => 'My titles', isScopedMember: () => true} as never,
            search: () => null, edits: {} as never, cover: () => '', productionActions: () => null},
        app: m.app, kind: () => kind, placementKind: () => display ? kind : '',
        bind: () => undefined, tv: () => null, seasonOfEpisode: () => null, showOf: () => null
    });
    const base = '---\n' + props + '\n---\n\n';
    let text = base + placed, mode = 'preview', live = true, display = true;
    const file = m.addFile(path, text) as unknown as TFile;
    const pane = document.body.createDiv();
    const preview = pane.createDiv({cls: 'markdown-reading-view'}).createDiv({cls: 'markdown-preview-sizer'});
    const footer = preview.createDiv({cls: 'mod-footer'});
    const editorRoot = pane.createDiv({cls: 'markdown-source-view is-live-preview'}).createDiv();
    let doc = Text.of(text.split('\n'));
    let pos = 0;
    const editor = {contentDOM: editorRoot, dispatch: vi.fn(), posAtDOM: () => pos,
        get state() {return {doc, field: (field: unknown) => field === editorInfoField ? {file} : field === editorLivePreviewField && live};}};
    const view = Object.assign(new MarkdownView({} as WorkspaceLeaf), {
        file, containerEl: pane, editor: {cm: editor}, getMode: () => mode, getViewData: () => text
    });
    Object.assign(m.raw.workspace, {getLeavesOfType: () => [{view}]});
    Object.assign(m.raw.metadataCache, {on: m.raw.vault.on});
    const register = vi.fn<Plugin['registerMarkdownCodeBlockProcessor']>();
    const runner = {run: vi.fn()};
    registerLibraryBlocks({app: m.app, registerMarkdownCodeBlockProcessor: register} as unknown as Plugin, () => true, {
        disposed: () => false, ready: async () => true, enabled: () => display,
        runner: runner as never, heights: {} as never, hosts: new Set(), timings: [], documentBlocks: owner
    });
    const process = register.mock.calls[0][1];
    const children = [] as Parameters<MarkdownPostProcessorContext['addChild']>[0][];
    owner.load();
    const mount = (block: string, line: number, parent = mode === 'preview' ? preview : editorRoot, retained = false) => {
        const initial = text;
        const root = parent.createDiv();
        if (mode === 'source') pos = doc.line(line + 1).from;
        void process((block === 'media-stacks' ? 'view media-stacks' : directive(block)) + '\n', root, {
            docId: 'note', sourcePath: file.path, frontmatter: {},
            getSectionInfo: () => mode === 'preview' ? {text: retained ? initial : text, lineStart: line, lineEnd: line + 2} : null,
            addChild: child => {child.load(); children.push(child);}
        });
        return root;
    };
    return {m, owner, view, file, footer, preview, mount, runner, start: base.split('\n').length - 1,
        livePreview: () => {mode = 'source';},
        sourceMode: () => {live = false; m.emit('layout-change');},
        plain: () => {display = false; owner.refresh();},
        metadata: (extra: string, signal = true) => {
            const next = base.replace('---\n\n', extra + '---\n\n') + placed;
            pos += next.length - text.length;
            text = next;
            doc = Text.of(text.split('\n'));
            if (signal) m.emit('changed', file);
        },
        replaceBody: (body: string) => {
            text = base + body;
            doc = Text.of(text.split('\n'));
            m.emit('editor-change', {}, {file});
        },
        clean: () => {owner.unload(); children.forEach(child => child.unload());}
    };
}

describe('document block dispatch', () => {
    it.each(['old section text', 'old line numbers', 'live editor'])('updates a retained empty History on first watch and Undo with %s', async state => {
        const f = fixture(fence('history') + '\n\n## Review\nMy own words.', 'movie', 'Type: movie\nTitle: Little Women');
        try {
            if (state === 'live editor') f.livePreview();
            const root = f.mount('history', f.start, undefined, state === 'old section text');
            await Promise.resolve();
            expect(root.childElementCount).toBe(0);
            f.metadata('Date Completed: 2026-12-20\nViewing Notes: Evening.\n');
            await Promise.resolve();
            expect(root.querySelector('.title-viewing-note')?.textContent).toBe('Evening.');
            expect(root.querySelector('pre')).toBeNull();
            f.metadata('');
            await Promise.resolve();
            expect(root.childElementCount).toBe(0);
            expect(f.m.writes).toHaveLength(0);
        } finally {f.clean();}
    });

    it.each([false, true])('catches a later pane update when metadata arrives first (Live Preview %s)', async live => {
        const f = fixture(fence('history'), 'movie', 'Type: movie');
        try {
            if (live) f.livePreview();
            const root = f.mount('history', f.start, undefined, true);
            await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
            f.m.emit('changed', f.file);
            await Promise.resolve();
            f.metadata('Date Completed: 2026-12-20\nViewing Notes: Later.\n', false);
            await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
            expect(root.querySelector('.title-viewing-note')?.textContent).toBe('Later.');
        } finally {f.clean();}
    });

    it('redraws a Reading fence reattached after the save event', async () => {
        const f = fixture(fence('history'), 'movie', 'Type: movie');
        try {
            const root = f.mount('history', f.start, undefined, true);
            await Promise.resolve();
            root.remove();
            f.metadata('Date Completed: 2026-12-20\nViewing Notes: Remounted.\n');
            await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
            f.preview.append(root);
            await vi.waitFor(() => expect(root.querySelector('.title-viewing-note')?.textContent).toBe('Remounted.'));
        } finally {f.clean();}
    });

    it('never transfers a confirmed Reading anchor to a moved or quoted fence', async () => {
        const f = fixture(fence('history'));
        try {
            const root = f.mount('history', f.start, undefined, true);
            await Promise.resolve();
            expect(root.querySelector('time')).toBeTruthy();
            f.replaceBody('New prose.\n\n' + fence('history'));
            await Promise.resolve();
            expect(root.querySelector('pre')).toBeTruthy();
            f.replaceBody(fence('history').replace(/^/gmu, '> '));
            await Promise.resolve();
            expect(root.querySelector('pre')).toBeTruthy();
        } finally {f.clean();}
    });

    it('renders once in Reading alongside the untouched default footer components', async () => {
        const f = fixture(fence('history') + '\n\nMy own paragraph.');
        try {
            const root = f.mount('history', f.start);
            const embed = f.preview.createDiv({cls: 'internal-embed'});
            const literal = f.mount('history', f.start, embed);
            await vi.waitFor(() => expect(root.querySelector('h2')?.textContent).toBe('History'));
            expect(f.footer.textContent).toContain('Details');
            expect(f.footer.textContent).not.toContain('History');
            expect(literal.querySelector('pre')?.textContent).toContain(directive('history'));
            expect(f.runner.run).not.toHaveBeenCalled();
            expect(f.m.writes).toHaveLength(0);
            f.plain();
            await vi.waitFor(() => expect(root.querySelector('pre')?.textContent).toContain(directive('history')));
            expect(f.footer.querySelector('h2')?.textContent).toBe('History');
        } finally {f.clean();}
    });

    it('keeps authored Movie details and rejects duplicate or wrong-position fences', async () => {
        const source = fence('history') + '\n\n' + fence('history') + '\n\n' + fence('details')
            + '\n\n## Details\n\n| Year |\n| --- |\n| 2022 |';
        const f = fixture(source);
        try {
            const one = f.mount('history', f.start), two = f.mount('history', f.start + 4);
            const wrong = f.mount('details', f.start), details = f.mount('details', f.start + 8);
            await vi.waitFor(() => expect(details.querySelector('pre')).toBeNull());
            expect(details.childElementCount).toBe(0);
            expect(f.footer.querySelector('h2')?.textContent).toBe('History');
            expect([one, two, wrong].every(el => el.querySelector('pre'))).toBe(true);
        } finally {f.clean();}
    });

    it('uses the current Live Preview editor bytes and makes Source literal', async () => {
        const f = fixture(fence('history'));
        try {
            f.livePreview();
            const root = f.mount('history', f.start);
            await vi.waitFor(() => expect(root.querySelector('time')?.dateTime).toBe('2026-12-05'));
            f.replaceBody('An unsaved paragraph.');
            await vi.waitFor(() => expect(root.querySelector('pre')).toBeTruthy());
            f.replaceBody(fence('history'));
            await vi.waitFor(() => expect(root.querySelector('time')).toBeTruthy());
            f.sourceMode();
            await vi.waitFor(() => expect(root.querySelector('pre')).toBeTruthy());
        } finally {f.clean();}
    });

    it('leaves tracking source literal even when the saved cache still admits a Movie', async () => {
        const f = fixture(fence('history'), 'movie', 'Type: podcast\nRewatches: [2026-12-05]');
        try {
            const root = f.mount('history', f.start);
            await Promise.resolve();
            expect(root.querySelector('pre')).toBeTruthy();
            expect(f.footer.querySelector('h2')).toBeNull();
        } finally {f.clean();}
    });
});

describe('placed note components', () => {
    it.each([
        ['book', 'reading-log', 'Type: book\nDate Started: 2025-02-01', 'Reading log', 'Started'],
        ['game', 'progress', 'Type: game\nStatus: In Progress\nCompletion Percentage: 20', 'Progress', '20%'],
        ['tv-show', 'summary', 'Type: tv\nSeries: true\nSummary: Show plot', 'Summary', 'Show plot'],
        ['tv-season', 'summary', 'Type: tv-season\nSeason: 1\nShow: Example\nSummary: Season plot', 'Season overview', 'Season plot'],
        ['tv-episode', 'review', 'Type: tv-episode\nSeason: 1\nEpisode: 2\nReview: My episode review', 'Review', 'My episode review']
    ])('uses the existing %s renderer at the fence', async (kind, block, props, heading, content) => {
        const f = fixture(fence(block), kind, props);
        try {
            const root = f.mount(block, f.start);
            await vi.waitFor(() => expect(root.querySelector('h2')?.textContent).toBe(heading));
            expect(root.textContent).toContain(content);
            expect([...f.footer.querySelectorAll('h2')].map(el => el.textContent)).not.toContain(heading);
        } finally {f.clean();}
    });

    it.each([
        ['book', 'reading-log', 'Type: book', 'Date Started: 2025-02-01', 'Started'],
        ['game', 'progress', 'Type: game\nStatus: In Progress', 'Completion Percentage: 20', '20%'],
        ['tv-show', 'summary', 'Type: tv\nSeries: true', 'Summary: Show plot', 'Show plot'],
        ['tv-season', 'summary', 'Type: tv-season\nSeason: 1\nShow: Example', 'Summary: Season plot', 'Season plot'],
        ['tv-episode', 'review', 'Type: tv-episode\nSeason: 1\nEpisode: 2', 'Review: My episode review', 'My episode review']
    ])('refreshes %s when Properties change and revert with a retained fence', async (kind, block, props, extra, expected) => {
        for (const live of [false, true]) {
            const f = fixture(fence(block), kind, props);
            try {
                if (live) f.livePreview();
                const root = f.mount(block, f.start, undefined, true);
                await Promise.resolve();
                f.metadata(extra + '\n');
                await vi.waitFor(() => expect(root.textContent).toContain(expected));
                f.metadata('');
                await vi.waitFor(() => {
                    expect(root.textContent).not.toContain(expected);
                    expect(root.querySelector('pre')).toBeNull();
                });
            } finally {f.clean();}
        }
    });

    it('moves only company facts into Game Credits and leaves the edition in Details', async () => {
        const f = fixture(fence('credits'), 'game', 'Type: game\nEdition: Launch edition\nDeveloper: Studio A\nPublisher: Studio B');
        try {
            const root = f.mount('credits', f.start);
            await vi.waitFor(() => expect(root.querySelector('h2')?.textContent).toBe('Credits'));
            expect(root.textContent).toContain('Studio A');
            expect(root.textContent).toContain('Studio B');
            expect(root.textContent).not.toContain('Launch edition');
            expect(f.footer.textContent).toContain('Launch edition');
            expect(f.footer.textContent).not.toMatch(/Studio [AB]/u);
        } finally {f.clean();}
    });

    it('retires a pending TV draw when its pane loads another file and restores literal on unload', async () => {
        const f = fixture(fence('summary'), 'tv-show', 'Series: true\nSummary: Original plot');
        try {
            const root = f.mount('summary', f.start);
            await Promise.resolve();
            Object.assign(f.view, {file: f.m.addFile('Library/Other.md', '')});
            await Promise.resolve();
            await Promise.resolve();
            expect(root.querySelector('h2')).toBeNull();
            f.owner.unload();
            expect(root.querySelector('pre')?.textContent).toContain(directive('summary'));
        } finally {f.clean();}
    });
});

describe('independent Connections placement', () => {
    const stacks = '```library\nview media-stacks\n```';
    const slot = fence('connections');
    it.each(['movie', 'game', 'book', 'tv-show'] as const)('moves %s without changing curation metadata or authored Markdown', kind => {
        const before = '---\nType: ' + (kind === 'tv-show' ? 'tv\nSeries: true' : kind)
            + '\nlibrary_connections_pinned: ["[[A]]"]\nlibrary_connections_hidden: ["[[B]]"]\n---\n';
        const order = stockTemplate(kind).split('\n\n').filter(row => !row.includes(':connections'));
        order.splice(2, 0, '{{ block:connections }}');
        const template = order.join('\n\n');
        for (const payload of ['My [[companion]] link.', stacks]) {
            const section = '## Connections\n\n' + payload;
            const source = before + '## Notes\n\nMy notes.\n\n' + section + '\n';
            const moved = arrangeExisting(kind, template, source);
            const pinned = kind === 'tv-show' ? fence('summary') + '\n\n' : '';
            expect(moved.startsWith(before + pinned + section)).toBe(true);
            expect(moved).toContain('## Notes\n\nMy notes.');
            expect(moved).not.toContain(slot);
            expect(arrangeExisting(kind, template, moved)).toBe(moved);
        }
        const fresh = compileDocument(kind, template, before).content;
        expect(fresh.split(slot)).toHaveLength(2);
        expect(compileDocument(kind, template, before, undefined, true).content).not.toContain('```library');
    });
    it.each(['movie', 'game', 'book', 'tv-show'])('routes %s to a single native shelf in either pane under a selected root', async kind => {
        const props = (kind === 'tv-show' ? 'Type: tv\nSeries: true' : 'Type: ' + kind)
            + '\nlibrary_connections_pinned: ["[[One]]"]\nlibrary_connections_hidden: ["[[Two]]"]';
        const mount = vi.spyOn(connections, 'mountConnections');
        vi.stubGlobal('IntersectionObserver', class {observe() {} disconnect() {}});
        try {
            for (const live of [false, true]) for (const legacy of [false, true]) {
                const body = legacy ? '## Connections\n\n' + stacks : slot;
                const f = fixture(body, kind, props, 'My titles/Test.md');
                try {
                    Object.assign(f.m.raw.metadataCache, {
                        offref: f.m.raw.vault.offref,
                        getFileCache: () => ({frontmatter: kind !== 'book' && !legacy ? {} : {library_connections_pinned: ['[[One]]'], library_connections_hidden: ['[[Two]]']}})
                    });
                    if (live) f.livePreview();
                    const root = f.mount(legacy ? 'media-stacks' : 'connections', f.start + (legacy ? 2 : 0));
                    await Promise.resolve();
                    expect(root.querySelectorAll('.library-connections')).toHaveLength(1);
                    expect(f.footer.querySelector('.library-connections')).toBeNull();
                    expect(root.querySelectorAll('.library-connections-title[role=heading]')).toHaveLength(legacy ? 0 : 1);
                    expect(root.querySelector('button')).toBeNull();
                    expect(root.querySelector<HTMLElement>('.library-connections')?.style.minHeight).toBe('61px');
                    expect(mount.mock.calls.at(-1)?.[1]).toBe(f.file);
                    expect(mount.mock.calls.at(-1)?.[2].explicitPlacement).toBe(true);
                    expect(!!mount.mock.calls.at(-1)?.[2].headingPresent).toBe(legacy);
                    for (const extra of ['Status: Completed\n', '']) {
                        f.metadata(extra);
                        await Promise.resolve();
                        expect(root.querySelectorAll('.library-connections')).toHaveLength(1);
                        expect(root.querySelector('pre')).toBeNull();
                    }
                    expect(f.runner.run).not.toHaveBeenCalled();
                    expect(f.m.writes).toHaveLength(0);
                    f.plain();
                    await Promise.resolve();
                    expect(root.querySelector('pre')).toBeTruthy();
                } finally {f.clean();}
            }
        } finally {mount.mockRestore(); vi.unstubAllGlobals();}
    });
    it.each([
        ['movie', '## Credits\n### Crew\nDirector', 'credits'],
        ['book', '## Details\nAuthor', 'facts'],
        ['game', '## Credits\n### Developers\n- Dev', 'companies'],
        ['tv-show', '## Credits\n### Production\nStudio', 'credits']
    ])('ends the %s Live Preview widget before the shelf and keeps fallback on unverified examples', (kind, section, widget) => {
        const source = '---\n' + (kind === 'tv-show' ? 'Type: tv' : 'Type: ' + kind) + '\nDeveloper: Dev\n---\n' + section + '\n\n';
        const block = (tail: string, enabled = true) => liveBlocks(source + tail, kind, enabled).find(row => row.kind === widget);
        expect(block(slot)?.source).not.toContain('view document-block');
        expect(block(slot)?.personalConnections).toBe(true);
        expect(block(slot, false)?.personalConnections).toBeUndefined();
        expect(block('')?.personalConnections).toBeUndefined();
        expect(block('## Notes\n~~~~\n' + slot + '\n~~~~')?.personalConnections).toBeUndefined();
        expect(block('## Notes\n' + slot + '\n' + slot)?.personalConnections).toBeUndefined();
    });
    it.each(['Type: game', 'Type: movie\njack_preview_of: Fake', 'Type: podcast'])('refuses mismatched or preview metadata %s', async props => {
        const f = fixture(slot, 'movie', props);
        try {
            const root = f.mount('connections', f.start);
            await Promise.resolve();
            expect(root.querySelector('pre')).toBeTruthy();
            expect(f.runner.run).not.toHaveBeenCalled();
            expect(f.m.writes).toHaveLength(0);
        } finally {f.clean();}
    });
    it('preserves an authored heading, rejects ambiguous duplicates and respects the TV level', () => {
        expect(blocks('## Connections\nMy prose\n\n' + slot, 'book')).toEqual([]);
        expect(blocks(slot + '\n' + slot, 'game')).toEqual([]);
        expect(blocks(slot, 'tv-season')).toEqual([]);
        expect(blocks(stacks, 'tv-episode')).toEqual([]);
        expect(blocks(stacks.replace('media-stacks', 'media-stacks {"options":true}'), 'movie')).toEqual([]);
        expect(placedDocumentBlocks('## Connections\n' + stacks + '\n' + slot, 'movie').get('connections'))
            .toMatchObject({line: 1, headingPresent: true, legacyStacks: true});
    });
});
