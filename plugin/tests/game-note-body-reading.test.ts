import {describe, expect, it} from 'vitest';
import type {MarkdownPostProcessorContext} from 'obsidian';
import {createMockApp, installObsidianDom} from './obsidian-mock';
import {pageRhythm} from '../src/page-rhythm';
import {hideEmptyPlaythroughLogs} from '../src/dossier-view';
import {applyLibraryGameEdit} from '../src/game-library-edits';
import {splitMediaFrontmatter} from '../src/media-frontmatter';

describe('Game history in a rendered note', () => {
    it('uses each Reading block’s real source line for identical saves, even when the second block mounts first', () => {
        installObsidianDom();
        const m = createMockApp(), day = '2026-12-09';
        const base = '---\nType: game\nStatus: Backlog\n---\n## Notes\n\nEarlier prose.\n';
        let text = applyLibraryGameEdit(base, {mode: 'start', date: day}, day);
        for (const notes of ['Earlier save', 'Later save']) {
            text = applyLibraryGameEdit(text, {mode: 'session', date: day, hours: 1.25, notes}, day);
        }
        text = '\uFEFF' + text.replace(/\n/gu, '\r\n');
        const file = m.addFile('Library/Games/Replay.md', text);
        const {fm} = splitMediaFrontmatter(text);
        m.raw.metadataCache.getFileCache = () => ({frontmatter: fm});
        const render = pageRhythm({app: m.app, kindOf: () => 'game', tv: () => null});
        const lines = text.split(/\r?\n/u);
        const blocks = lines.flatMap((line, lineStart) => line.startsWith('#### Playthrough ') ? [{lineStart, line}] : []);
        expect(blocks).toHaveLength(2);
        expect(blocks[0].line).toBe(blocks[1].line);
        for (const {line, lineStart} of [...blocks].reverse()) {
            const root = document.createElement('div');
            root.createEl('h4', {text: line.slice(5)});
            render(root, {sourcePath: file.path, frontmatter: fm, addChild: () => {},
                getSectionInfo: () => ({text, lineStart, lineEnd: lineStart})} as unknown as MarkdownPostProcessorContext);
            expect(root.querySelectorAll('.library-game-session')).toHaveLength(1);
            expect(root.querySelectorAll('.library-game-journal')).toHaveLength(lineStart === blocks[0].lineStart ? 1 : 0);
        }
        expect(m.texts.get(file.path)).toBe(text);
    });

    it('retains a real save without a thought through both empty-heading checks', () => {
        installObsidianDom();
        const m = createMockApp(), day = '2026-12-09';
        const base = '---\nType: game\nStatus: Backlog\n---\n## Notes\n\nDo not lose this.\n';
        const start = applyLibraryGameEdit(base, {mode: 'start', date: day}, day);
        const text = applyLibraryGameEdit(start, {mode: 'session', date: day, hours: 1.25}, day);
        const file = m.addFile('Library/Games/Example.md', text);
        const {fm} = splitMediaFrontmatter(text);
        m.raw.metadataCache.getFileCache = () => ({frontmatter: fm});
        const lines = text.split('\n'), lineStart = lines.findIndex(line => line.startsWith('#### Playthrough '));
        const ctx = {sourcePath: file.path, frontmatter: fm,
            getSectionInfo: () => ({text, lineStart, lineEnd: lineStart}), addChild: () => {}} as unknown as MarkdownPostProcessorContext;
        const root = document.createElement('div');
        root.createEl('h4', {text: lines[lineStart].slice(5)});
        pageRhythm({app: m.app, kindOf: () => 'game', tv: () => null})(root, ctx);
        expect(root.classList.contains('library-section-hidden')).toBe(false);
        hideEmptyPlaythroughLogs(root);
        expect(root.querySelector('.library-game-session')?.textContent).toContain('1.25 h');
        expect(m.texts.get(file.path)).toBe(text);
        expect(m.writes).toHaveLength(0);
    });
});
