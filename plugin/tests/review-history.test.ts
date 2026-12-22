import {EditorState} from '@codemirror/state';
import {EditorView} from '@codemirror/view';
import {Component, editorInfoField, editorLivePreviewField, stringifyYaml, type MarkdownFileInfo, type TFile} from 'obsidian';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom} from './obsidian-mock';
import {mountTitleNoteBody} from '../src/title-note-body';
import {mountReviewLine} from '../src/review-line';
import {liveWidgets, type LiveWidgetDeps} from '../src/live-widgets';

const note = 'Dad spotted the book Jo was holding before I did.';
const prose = 'The attic felt like home.';
const day = '2026-12-20';
beforeEach(() => installObsidianDom());
afterEach(() => document.body.replaceChildren());

function setup(live = false, more: Record<string, unknown> = {}) {
    const m = createMockApp(), scope = new Component(), open = vi.fn();
    scope.load();
    const fm = {Type:'movie', 'Date Completed':day, 'Viewing-Notes':note, ...more};
    const text = '---\n' + stringifyYaml(fm) + '---\n\n```library\nview document-block {"block":"history"}\n```\n\n## Review\n\n' + prose;
    const file = m.addFile('Library/Movies/Film.md', text) as unknown as TFile;
    Object.assign(m.raw.metadataCache, {getFileCache: () => ({frontmatter: fm}), on: m.raw.vault.on});
    const pane = () => document.body.createDiv({cls: live ? 'markdown-source-view is-live-preview' : 'markdown-reading-view'});
    const main = pane(), root = main.createDiv();
    function review(parent = main) {
        if (live) {
            const state = EditorState.create({doc: text, extensions: [
                editorLivePreviewField.init(() => true), editorInfoField.init(() => ({file}) as MarkdownFileInfo),
                liveWidgets({app:m.app, kindOf:()=> 'movie', isMobile:()=>false, enabled:()=>true,
                    height:()=>undefined, remember:vi.fn(), openLens:open} as unknown as LiveWidgetDeps)
            ]});
            const editor = new EditorView({state, parent});
            scope.register(() => editor.destroy());
        } else {
            const heading = parent.createEl('h2', {text:'Review'});
            parent.createEl('p', {text:prose});
            mountReviewLine(heading, m.app, file, 'movie', () => text.split('\n'), open, child => scope.addChild(child));
        }
        return parent.querySelector<HTMLElement>('.library-review-host')!;
    }
    const history = (explicit = true) => {
        const child = scope.addChild(new Component());
        mountTitleNoteBody(root, {kind:'movie', app:m.app, file, fm, text, current:()=>true, scope:child,
            explicitPlacement:explicit, includes:block=>block==='history'});
        return child;
    };
    return {root, main, history, review, pane, open, scope, m};
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
it.each([false, true])('keeps the prose, restores Review on hidden or released History and isolates panes (live %s)', async live => {
    const f = setup(live);
    try {
        const review = f.review();
        expect(review.textContent).toContain(note);
        const history = f.history();
        const sibling = f.review(f.pane()), embedded = f.review(f.main.createDiv({cls:'internal-embed'}));
        await settle();
        expect(f.root.textContent).toContain(note);
        expect(review.childElementCount).toBe(0);
        expect(f.main.textContent).toContain(prose);
        expect(sibling.textContent).toContain(note);
        expect(embedded.textContent).toContain(note);
        f.root.hidden = true;
        await settle();
        expect(review.textContent).toContain(note);
        f.root.hidden = false;
        await settle();
        expect(review.childElementCount).toBe(0);
        history.unload();
        await settle();
        expect(review.textContent).toContain(note);
        expect(f.m.writes).toHaveLength(0);
    } finally {f.scope.unload();}
});
it.each([false, true])('retains the venue and working grade search without a leading separator (live %s)', async live => {
    const f = setup(live, {Theater:'Roxie', Rating:'A-'});
    try {
        f.history();
        const review = f.review();
        await settle();
        expect(review.textContent).toMatch(/^Roxie · A−/u);
        expect(review.textContent).not.toContain(note);
        review.querySelector('button')!.click();
        expect(f.open.mock.calls[0][0]).toBe('kind:movie grade:"A-"');
        f.root.querySelector('.title-viewing-note')!.remove();
        await settle();
        expect(review.textContent).toContain(note);
    } finally {f.scope.unload();}
});
it.each([
    {Rewatches:[day,day]}, {TimesCompleted:2}, {plex_play_count:3}, {'Viewing-Notes':'**Different** display'},
    {'Viewing Notes':'Conflicting alias'}
])('keeps legacy Review for ambiguous or different coverage %o', async extra => {
    const f = setup(false, extra);
    try {
        f.history();
        const review = f.review();
        await settle();
        expect(review.textContent).toContain('Watched');
        expect(review.querySelector('.library-review-notes')).toBeTruthy();
    } finally {f.scope.unload();}
});

it('reconciles a Reading heading inserted after the render child mounted', async () => {
    const f = setup();
    try {
        f.history();
        const fragment = document.createElement('div'), host = f.review(fragment);
        await settle();
        expect(host.textContent).toContain(note);
        f.main.append(fragment);
        await settle();
        expect(host.childElementCount).toBe(0);
    } finally {f.scope.unload();}
});
