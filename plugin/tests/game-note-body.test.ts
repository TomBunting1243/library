import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Component, type TFile} from 'obsidian';
import {END, START} from '../src/game-edits-core';
import {applyLibraryGameEdit} from '../src/game-library-edits';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {enhanceGameSessions, mountGameNoteBody} from '../src/game-note-body';
import {createMockApp, installObsidianDom} from './obsidian-mock';

beforeEach(() => installObsidianDom());
afterEach(() => {document.body.empty(); vi.restoreAllMocks();});

const day = '2026-12-11';
const caption = 'Playthrough 2 · ' + day + ' · Session · 1.5 h';
const earlier = 'Playthrough 2 · 2026-12-08 · Session · 1.25 h';
const rows = [
    '## Playthroughs', '', START,
    '| # | Outcome | Started | Finished | Days | Hours | Grade |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    '| 1 | Completed | 2025-09-06 | 2025-10-04 | 28 | 32.5 | A |',
    '| 2 | In Progress | 2026-12-08 | — | 3 | 2.75 | — |', END,
];
const history = [...rows, '', '#### ' + caption, '', 'First paragraph.', '', 'A [[second]] paragraph.', '', '',
    '#### ' + earlier, '', '## Notes', 'My own writing.'].join('\n');
const fields = {Type: 'game', Status: 'In Progress', 'Date Started': '2026-12-08', 'Time Played': 35.25,
    'Last Session Date': day, 'Played On': ['2026-12-08', day], 'In Progress Count': 2};

function fixture(text: string, fm: Record<string, unknown>, folder = 'Library/Games') {
    const m = createMockApp();
    const file = m.addFile(folder + '/Example.md', text) as unknown as TFile;
    const root = document.body.createDiv();
    root.dataset.folioAppearance = 'apple';
    const scope = new Component();
    const input = {file, app: m.app, text, fm, kind: 'game', current: () => true, scope};
    const draw = () => mountGameNoteBody(root, input);
    return {m, root, scope, input, draw};
}

describe('Game session journal in its original Markdown', () => {
    it('marks real captions even without prose and leaves every paragraph and link in place', () => {
        const root = document.body.createDiv();
        const title = root.createEl('h4', {text: caption});
        const fold = title.createSpan({cls: 'heading-collapse-indicator'});
        const first = root.createEl('p', {text: 'First paragraph.'});
        const second = root.createEl('p', {text: 'A '});
        const link = second.createEl('a', {text: 'second', attr: {href: 'second'}});
        second.append(' paragraph.');
        const bare = root.createEl('h4', {text: earlier});
        const initial = [...root.children];
        const full = ('\uFEFF---\nType: game\n---\n' + history).replace(/\n/gu, '\r\n');
        enhanceGameSessions(root, full, fields);
        enhanceGameSessions(root, full, fields);
        expect([...root.children]).toEqual(initial);
        expect(root.querySelectorAll('.library-game-session')).toHaveLength(2);
        expect([...root.querySelectorAll('.library-kit')]).toEqual([title, bare]);
        expect(link.closest('.library-kit')).toBeNull();
        expect(root.querySelectorAll('.library-game-journal')).toHaveLength(1);
        expect(title.querySelector('time')?.textContent).toBe('11 Dec 2026');
        expect(title.querySelector('small')?.textContent).toBe('Playthrough 2 · 1.5 h');
        expect(bare.querySelector('time')?.textContent).toBe('8 Dec 2026');
        expect(title.contains(fold)).toBe(true);
        expect(first.nextElementSibling).toBe(second);
        expect(second.querySelector('a')).toBe(link);
        expect(second.textContent).toBe('A second paragraph.');
    });

    it('handles one Reading block at a time, including a hidden pre-paint wrapper', () => {
        const root = document.body.createDiv({cls: 'library-section-hidden'});
        const h = root.createEl('h4', {text: earlier});
        enhanceGameSessions(root, history, fields);
        expect(root.classList.contains('library-section-hidden')).toBe(false);
        expect(h.querySelector('time')?.dateTime).toBe('2026-12-08');
        expect(h.querySelector('.library-game-journal')).toBeNull();
    });

    it('keeps two identical, same-day saves from the real writer as two entries', () => {
        const base = '---\nType: game\nStatus: Backlog\n---\n## Notes\n\nUnrelated text.\n';
        let bytes = applyLibraryGameEdit(base, {mode: 'start', date: day}, day);
        for (const notes of ['First', 'Last']) bytes = applyLibraryGameEdit(bytes, {mode: 'session', date: day, hours: 0.5, notes}, day);
        const root = document.body.createDiv();
        for (const line of bytes.split('\n')) {
            if (line.startsWith('#### ')) root.createEl('h4', {text: line.slice(5)});
            if (line === 'First' || line === 'Last') root.createEl('p', {text: line});
        }
        enhanceGameSessions(root, bytes, splitMediaFrontmatter(bytes).fm);
        expect(root.querySelectorAll('.library-game-session')).toHaveLength(2);
        expect(root.querySelectorAll('.library-game-journal')).toHaveLength(1);
        expect([...root.querySelectorAll('p')].map(el => el.textContent)).toEqual(['Last', 'First']);
        const fragments = document.body.createDiv();
        for (const [n, line] of bytes.split('\n').entries()) {
            if (!line.startsWith('#### ')) continue;
            const block = fragments.createDiv();
            block.createEl('h4', {text: line.slice(5)});
            enhanceGameSessions(block, bytes, splitMediaFrontmatter(bytes).fm, n);
        }
        expect(fragments.querySelectorAll('.library-game-session')).toHaveLength(2);
        expect(fragments.querySelectorAll('.library-game-journal')).toHaveLength(1);
        expect(fragments.firstElementChild?.querySelector('.library-game-journal')).not.toBeNull();
    });

    it.each([
        '## Notes\n#### ' + caption,
        history.replace(START, ''),
        history.replace('## Playthroughs', '## Review'),
        history.replace('## Playthroughs', '## Playthroughs\n\nExample'),
        history.replace('2.75', '0.25'),
        history.replace('#### ' + caption, '~~~md\n#### ' + caption + '\n~~~'),
        history.replace('#### ' + caption, '%%\n#### ' + caption + '\n%%'),
        history.replace('#### ' + caption, '#### ' + caption + ' in my words'),
        history.replace('#### ' + caption, '### An example\n#### ' + caption),
        history + '\n## Playthroughs\n',
        history + '\n' + END,
    ])('does not promote a stray, hidden or ambiguous example (%#)', text => {
        const root = document.body.createDiv();
        const h = root.createEl('h4', {text: caption});
        enhanceGameSessions(root, text, fields);
        expect(h.classList.contains('library-game-session')).toBe(false);
        expect(h.closest('.library-kit')).toBeNull();
        expect(h.textContent).toBe(caption);
    });

    it('leaves a linked heading intact and respects an existing journal section', () => {
        const root = document.body.createDiv();
        const linked = root.createEl('h4').createEl('a', {text: earlier});
        const plain = root.createEl('h4', {text: caption});
        enhanceGameSessions(root, history + '\n## Session journal\n\nA separate thought.', fields);
        expect(linked.parentElement?.querySelector('a')).toBe(linked);
        expect(linked.closest('.library-kit')).toBeNull();
        expect([...root.querySelectorAll('.library-kit')]).toEqual([plain]);
        expect(root.querySelector('.library-game-journal')).toBeNull();
        expect(plain.classList.contains('library-game-session')).toBe(true);
    });
});

describe('Game note supplement', () => {
    it.each(['Library/Games', 'Selected/Collection'])('distinguishes the current run from lifetime hours in %s without reading files', folder => {
        const {m, root, draw, input} = fixture(history, Object.freeze({...fields, 'Completion Percentage': 40}), folder);
        const read = vi.spyOn(m.app.vault, 'cachedRead'), scan = vi.spyOn(m.app.vault, 'getMarkdownFiles');
        draw();
        expect(root.textContent).toContain('Playthrough 2');
        expect(root.textContent).toContain('2.75 h · 35.25 h in all');
        expect(root.textContent).toContain('35.25 h in all');
        expect(root.textContent).toContain('40%');
        expect(root.textContent).toContain('11 Dec 2026');
        expect(root.textContent).not.toMatch(/First paragraph|second|My own writing|Session journal|Playthroughs/u);
        expect(root.querySelector('table')).toBeNull();
        expect(read).not.toHaveBeenCalled();
        expect(scan).not.toHaveBeenCalled();
        expect(input.text).toBe(history);
        expect(m.writes).toHaveLength(0);
    });

    it('uses only explicit copy, edition and first platform fields, independently of hardware and played dates', () => {
        const {root, draw} = fixture('', {'Release Date': '2017-08-03', 'First Platform': 'Nintendo 3DS',
            'My Copy': 'The collection', Edition: 'Nintendo Switch · 2021', 'Primary Platform': 'Nintendo Switch 2',
            Platforms: ['Nintendo 3DS', 'Nintendo Switch'], 'Owned Platforms': ['Steam', 'Steam'], 'Played On': [day]});
        draw();
        const facts = [...root.querySelectorAll('dt')].map(el => [el.textContent, el.nextElementSibling?.textContent]);
        expect(facts).toContainEqual(['Original release', '3 Aug 2017']);
        expect(facts).toContainEqual(['First platform', 'Nintendo 3DS']);
        expect(facts).toContainEqual(['My copy', 'The collection']);
        expect(facts).toContainEqual(['Edition', 'Nintendo Switch · 2021']);
        expect(facts).toContainEqual(['Played on', 'Nintendo Switch 2']);
        expect(facts).toContainEqual(['Owned platforms', 'Steam']);
        expect(root.textContent).not.toMatch(/11 Dec|Session journal|Playthrough/u);
    });

    it('supplements missing rows only and leaves the existing gallery, credits, writing and table alone', () => {
        const text = '## Notes\n\nKeep me.\n\n## Details\n| Property | Value |\n| --- | --- |\n| **Release Date** | Earlier |\n'
            + '| Edition | A human label |\n| Platforms | PC |\n\n## Credits\n### Developers\n\nPersonal memories.\n'
            + '\n## Screenshots\n![[art/local.png]]\n![external](https://example.invalid/remote.png)';
        const {root, draw} = fixture(text, {'Release Date': '2018-02-01', Edition: 'Stored', Platforms: ['PC'], Developer: 'Studio',
            'Owned Platforms': ['Deck'], 'Primary Platform': 'PS5', 'IGDB ID': 9});
        draw();
        expect(root.textContent).toContain('Deck');
        expect(root.textContent).toContain('Studio');
        expect(root.textContent).not.toMatch(/2018|Stored|PC|Screenshots|Credits|Details|First platform|My copy/u);
        expect(root.querySelector('img')).toBeNull();
    });

    it.each(['', '## Credits\n', '## Credits\n### Developers\n### Publishers\n', '## Credits\n\nPersonal memories.\n',
        '## Credits\n\n~~~md\n- [[Companies/Capcom|Capcom]]\n~~~\n'])('fills missing company roles even around a blank or mixed section (%#)', text => {
        const company = '[[Companies/Capcom|Capcom]]';
        const {root, draw, m} = fixture(text, {Developer: [company], Publisher: [company]});
        m.addFile('Companies/Capcom.md', '');
        draw();
        expect(root.querySelector('dt')?.textContent).toBe('Developer and publisher');
        expect(root.querySelector('button')?.textContent).toBe('Capcom');
        expect(root.querySelectorAll('dd')).toHaveLength(1);
        expect(root.textContent).not.toContain('Personal memories');
        expect(root.textContent).not.toContain('Credits');
    });

    it.each(['## Credits\n### Developers\n- [[Companies/First|Different alias]]\n',
        '## Details\n| Property | Value |\n| --- | --- |\n| **Developer** | [[Companies/First\\|First]] |\n',
        '## Credits\n### Developers\n**Developer**: First\n', '## Credits\n\nFirst\n'])(
        'adds only the missing company and preserves its verified link (%#)', text => {
            const {root, m, draw} = fixture(text, {Developer: ['[[Companies/First|First]]', 'Co-developer'], Publisher: ['[[Companies/Second|Second]]']});
            m.addFile('Companies/Second.md', '');
            draw();
            expect(root.textContent).not.toContain('First');
            expect(root.textContent).toContain('Co-developer');
            expect(root.querySelector('button')?.textContent).toBe('Second');
        });

    it('keeps personal links and avoids restating a company under an existing role', () => {
        const text = '## Details\n| Developer and publisher | [[Companies/Studio\\|My studio]] |\n\n## Credits\n\nMy notes.';
        const {root, draw} = fixture(text, {Developer: '[[Companies/Studio|Studio]]', Publisher: 'Studio'});
        draw();
        expect(root.childElementCount).toBe(0);
    });

    it.each([
        ['', {}],
        ['## Playthroughs\n\n' + START + '\n' + END, {Status: 'In Progress'}],
        [rows.slice(0, 5).concat(END).join('\n'), {Status: 'Completed', 'Date Completed': day}],
        ['## Notes\n\n#### ' + caption, {'Played On': [day], 'In Progress Count': 3}],
        ['## Details\n| Release date | My date |', {'Release Year': 2021}],
        ['', {'Steam Hours': 80, 'HLTB Main': 3, 'Time Played': -5, 'Completion Percentage': 103,
            'Last Session Date': '2026-02-31', 'Release Date': '0000-04-29', 'Owned Platforms': 'Unknown'}],
    ] as const)('does not invent a section from missing history, sparse fields or a placeholder (%#)', (text, fm) => {
        const {root, draw} = fixture(text, fm);
        draw();
        expect(root.children).toHaveLength(0);
    });

    it('rejects conflicts and does not present the last finish percentage as replay progress', () => {
        for (const changed of [{Status: 'Queue'}, {'Date Started': day}, {'In Progress Count': 4}, {'Time Played': 1}]) {
            const {root, draw} = fixture(history, {...fields, ...changed, 'Completion Percentage': 100});
            draw();
            expect(root.textContent).not.toMatch(/Playthrough 2|this run|100%/u);
        }
    });

    it('keeps a single current mount, retires its links and refuses a replaced target', () => {
        const {m, root, input, scope, draw} = fixture('', {'My Copy': '[[Copies/Game|My cartridge]]'});
        const target = m.addFile('Copies/Game.md', '') as unknown as TFile;
        const open = vi.fn(async () => {});
        vi.spyOn(m.app.metadataCache, 'getFirstLinkpathDest').mockReturnValue(target);
        vi.spyOn(m.app.workspace, 'getLeaf').mockReturnValue({openFile: open} as unknown as ReturnType<typeof m.app.workspace.getLeaf>);
        draw();
        const old = root.querySelector('button')!;
        expect(old.textContent).toBe('My cartridge');
        old.click();
        expect(open).toHaveBeenCalledWith(target);
        draw();
        old.click();
        expect(root.querySelectorAll('button')).toHaveLength(1);
        m.addFile('Copies/Game.md', 'replacement');
        root.querySelector('button')!.click();
        expect(open).toHaveBeenCalledTimes(1);
        scope.unload();
        expect(root.children).toHaveLength(0);
        input.current = () => false;
        draw();
        expect(root.children).toHaveLength(0);
    });

    it('leaves other media and plain Markdown alone', () => {
        const {root, draw, input} = fixture(history, fields);
        input.kind = 'book';
        draw();
        expect(root.children).toHaveLength(0);
        input.kind = 'game';
        root.dataset.libraryPlain = '';
        draw();
        expect(root.children).toHaveLength(0);
    });
});
