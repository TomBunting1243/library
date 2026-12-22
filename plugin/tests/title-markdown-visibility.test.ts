import {describe, expect, it} from 'vitest';
import {enhanceCast, enhanceCrew} from '../src/credits-widget';
import {applyRhythm, cleanFigures, renderFacts} from '../src/page-rhythm';
import {liveBlocks} from '../src/live-widgets';
import {installObsidianDom} from './obsidian-mock';

installObsidianDom();

const media = ['movie', 'book', 'game', 'tv-show', 'tv-season', 'tv-episode'];
const render = (html: string) => {const el = document.createElement('div'); el.innerHTML = html; return el;};

describe.each(media)('Native heading contract for %s', kind => {
    const review = kind === 'tv-show' ? 'Series Review' : kind === 'tv-season' ? 'Season Review' : 'Review';
    const lines = ['## ' + review, '', '## Notes', '', '## My list', '### Unfinished', '', '## Details', ''];
    it('leaves all existing headings visible in both modes, even with no facts or text', () => {
        const text = lines.join('\n');
        const hidden = liveBlocks(text, kind).filter(b => b.kind === 'empty-section' || b.kind === 'document-hide');
        expect(hidden.map(b => text.slice(b.from, b.to))).toEqual([]);
        for (const [lineStart, line] of lines.entries()) {
            if (!line) continue;
            const heading = line.replace(/^#+ /u, ''), tag = line.startsWith('### ') ? 'h3' : 'h2';
            const el = render('<' + tag + '>' + heading + '</' + tag + '>');
            applyRhythm(el, {lines, lineStart, section: heading, sub: '', kind});
            expect(el.hasClass('library-section-hidden'), line).toBe(false);
            expect(el.firstElementChild?.textContent).toBe(heading);
        }
    });
    it.each(['**Loved it**', '*No*', 'Why:', 'Review', 'Notes', '%% a %% my opinion %% b %%'])('recognizes personal Markdown %s', value => {
        const source = ['## ' + review, value, '', '## Notes', value, ''];
        const el = render('<p>' + value + '</p>');
        applyRhythm(el, {lines: source, lineStart: 1, section: review, sub: '', kind});
        expect(el.hasClass('library-section-hidden')).toBe(false);
        expect(liveBlocks(source.join('\n'), kind).filter(b => b.kind === 'empty-section')).toEqual([]);
    });
});

describe('Mixed credits', () => {
    for (const kind of ['cast', 'crew']) it.each([
        [' — my favourite', ' — my favourite'],
        [' [profile](https://example.org)', ' <a href="https://example.org">profile</a>'],
        [' and **a friend**', ' and <strong>a friend</strong>'],
        ['\nWhat a film.', '<br>What a film.'],
        ['\n#### My picks\nA thought.', '</p><h4>My picks</h4><p>A thought.'],
        ['\n**What a film**', '<br><strong>What a film</strong>'],
    ])('keeps original ' + kind + ' paragraph and links on %s', (source, html) => {
        const el = render('<p><strong>Director</strong>: <a class="internal-link" data-href="Sample Director">Sample Director</a>' + html +
            '<br><strong>Writer</strong>: <a class="internal-link">Example Writer</a></p>');
        const before = el.innerHTML, link = el.querySelector('a');
        const rows = ('**Director**: [[Sample Director]]' + source + '\n**Writer**: [[Example Writer]]').split('\n');
        expect(kind === 'cast' ? enhanceCast(el, false, rows) : enhanceCrew(el, rows)).toBe(0);
        expect(el.innerHTML).toBe(before);
        expect(el.querySelector('a')).toBe(link);
    });
    it('keeps all links in a generated list with its name separators', () => {
        const el = render('<p><strong>Writer</strong>: <a>One</a>, <a>Two</a></p>');
        expect(enhanceCrew(el, ['**Writer**: [[One]], [[Two]]'])).toBe(1);
        expect(el.querySelector('dd')?.textContent).toBe('One, Two');
    });
});

it('does not swallow a personal paragraph in an empty box-office template', () => {
    const text = '## Box Office\n\nBox-office status: **No data**\n\nThis played once in my town.\n\n### Local run\n\n## Notes\n';
    expect(liveBlocks(text, 'movie').filter(b => b.to > b.from && text.slice(b.from, b.to).includes('This played'))).toEqual([]);
});

it('keeps a box office heading in a fenced example unrelated to the actual section', () => {
    const text = '## Notes\n~~~~md\n~~~\n## Box Office\nBox-office status: **No data**\n~~~~\n## Review\n**Loved it**';
    expect(liveBlocks(text, 'movie').filter(b => b.to > b.from)).toEqual([]);
});

describe('Authored Details, Figures and Supporting Material', () => {
    it('leaves a personal column heading and the original table alone', () => {
        const el = render('<table><thead><tr><th>Me</th><th>My sister</th></tr></thead><tbody><tr><td>Yes</td><td>No</td></tr></tbody></table>');
        const original = el.innerHTML;
        expect(renderFacts(el.querySelector('table')!)).toBe(false);
        expect(el.innerHTML).toBe(original);
    });
    it('only suppresses a duplicate generated value, never a comment or link with the same label', () => {
        const el = render('<table><tbody><tr><td>Runtime</td><td>2h 50m</td></tr><tr><td>Runtime</td><td>Longer in my cut.</td></tr><tr><td>Rotten Tomatoes</td><td><a href="#A">92%</a></td></tr><tr><td>My verdict</td><td>None</td></tr><tr><td>Reference</td><td><a href="#Read">Unknown</a></td></tr></tbody></table>');
        const link = el.querySelector('a');
        expect(renderFacts(el.querySelector('table')!, ['Runtime', 'Rotten Tomatoes'])).toBe(true);
        expect([...el.querySelectorAll('dd')].map(el => el.textContent)).toEqual(['Longer in my cut.', '92%', 'None', 'Unknown']);
        expect(el.querySelector('dd a')).toBe(link);
    });
    it('keeps a personal Budget and a research link when a chart is mounted', () => {
        const el = render('<table><tbody><tr><td>Budget</td><td>$5 · my estimate</td></tr><tr><td>Coverage</td><td><a href="#Story">Local press</a></td></tr></tbody></table>');
        const before = el.innerHTML;
        cleanFigures(el.querySelector('table')!, {card: true});
        expect(el.innerHTML).toBe(before);
    });
    it.each(['movie', 'book', 'game', 'tv-show'])('leaves the Read heading and surrounding writing native on %s', kind => {
        const before = '## Supporting Material\n### Read\n\nMy paragraph and [[link]].\n\n';
        const base = '\x60\x60\x60base\nfilters: []\n\x60\x60\x60';
        const source = before + base + '\nAfter.';
        expect(liveBlocks(source, kind).filter(block => block.from !== block.to)).toEqual([]);
    });
    it('does not replace a code sample inside Credits', () => {
        const sample = '~~~md\n### Cast\n**Actor**: [[A]]\n~~~';
        expect(liveBlocks('## Credits\n' + sample, 'movie').some(b => b.kind === 'credits')).toBe(false);
        const source = '## Credits\n### Cast\n**Actor**: [[A]]\n\n' + sample;
        expect(liveBlocks(source, 'movie').every(b => !b.source.includes(sample))).toBe(true);
    });
});
