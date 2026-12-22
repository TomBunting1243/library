import {describe, expect, it} from 'vitest';
import {tvEpisodeSections} from '../src/tv-inline-review';
import {currentEpisodeReview, legacyEpisodeGrade, replaceLegacyEpisodeGrade, seasonEpisodeReview} from '../src/tv-season-review';

const first = '### Episode 1: One\n\n> [!success] **One**\n> *2026-01-09 • 44m*\n> Provider synopsis for One.\n\n';
const second = '### Episode 2: Two\n\n> [!done] **Two**\n> *2026-01-16 • 43m*\n> Provider synopsis for Two.\n\n';
const note = (body: string) => '\uFEFF---\nShow: "[[Example]]"\nSeason: 1\n---\n' + body;
const fake = ['### Episode 4: Example', '#### Review', '- **Rating:** B', '- **Date Watched:** 2001-01-01', ''].join('\n');
const disclosure = (summary: string, value: string) => '<details>\n<summary>' + summary + '</summary>\n\n' + value + '\n</details>\n\n';
const fictionalFields = '- **Rating:** B\n- **Date Watched:** 2001-01-01\n';
const widget = [String.fromCharCode(96).repeat(3) + 'library', 'view tv-episodes', String.fromCharCode(96).repeat(3), '', ''].join('\n');

describe('TV inline review ownership', () => {
    it.each(['$', '$$'])('does not see headings inside %s when picking an episode or ending a review', delimiter => {
        const literal = delimiter + '\n' + fake + delimiter + '\n\n';
        const body = first + '#### Review\n\n' + literal + '- **Rating:** C+\n\n' + second;
        expect(tvEpisodeSections(body).map(section => section.number)).toEqual([1, 2]);
        expect(legacyEpisodeGrade(note(body), 1)).toBe('C+');
        expect(() => replaceLegacyEpisodeGrade(note(body), 4, 'A')).toThrow(/needs review/u);
        expect(replaceLegacyEpisodeGrade(note(body), 1, 'A')).toBe(note(body.replace('C+', 'A')));
        expect(replaceLegacyEpisodeGrade(note(body), 1, '')).toBe(note(body.replace('- **Rating:** C+\n', '')));
    });

    it.each([
        ['plain', '## Episodes\n', ''],
        ['legacy direct', '## Episodes\n<details>\n', '</details>\n'],
        ['Library widget disclosure', '## Episodes\n' + widget + '<details>\n<summary>Episode guide</summary>\n\n', '</details>\n'],
        ['Library disclosure with open', '## Episodes\n<details open>\n<summary>Episode guide</summary>\n\n', '</details>\n'],
    ])('knows the %s guide but never adopts nested disclosures', (_name, before, after) => {
        const authored = disclosure('Example', disclosure('Deeper example', fake) + fictionalFields);
        const body = before + first + '#### Review\n\n' + authored + '- **Rating:** C+\n\n' + second + after;
        expect(tvEpisodeSections(body).map(section => section.number)).toEqual([1, 2]);
        expect(legacyEpisodeGrade(note(body), 1)).toBe('C+');
        expect(legacyEpisodeGrade(note(body), 2)).toBe('');
        expect(replaceLegacyEpisodeGrade(note(body), 1, 'A')).toBe(note(body.replace('C+', 'A')));
        expect(replaceLegacyEpisodeGrade(note(body), 1, '')).toBe(note(body.replace('- **Rating:** C+\n', '')));
    });

    it('never treats authored details as a source just because they have a guide-shaped heading or a familiar label', () => {
        const body = '## Episodes\n' + disclosure('Examples', fake) + '\n' + first + '#### Review\n'
            + disclosure('Episode guide', fake + fictionalFields) + '\n' + second;
        expect(tvEpisodeSections(body).map(section => section.number)).toEqual([1, 2]);
        expect(legacyEpisodeGrade(note(body), 1)).toBe('');
        const saved = replaceLegacyEpisodeGrade(note(body), 1, 'A');
        expect(saved).toBe(note(body.replace(first + '#### Review\n', first + '#### Review\n- **Rating:** A\n')));
        expect(replaceLegacyEpisodeGrade(saved, 1, '')).toBe(note(body));
    });

    it.each(['- Sample:\n  -', '1. Sample:\n   -', '  - Sample:\n    -'])('does not own nested review fields below %j', parent => {
        const body = first + '#### Review\n\n' + parent + ' **Rating:** B\n'
            + parent + ' **Date Watched:** 2001-01-01\n\n- **Rating:** C+\n\n' + second;
        expect(legacyEpisodeGrade(note(body), 1)).toBe('C+');
        expect(replaceLegacyEpisodeGrade(note(body), 1, 'A')).toBe(note(body.replace('C+', 'A')));
    });

    it('keeps authored nested fields attached to the leading generated fields during Review saves', () => {
        const authored = '  - **Rating:** B\n  - **Date Watched:** 2001-01-01';
        const body = first + '#### Review\n- **Rating:** C+\n' + authored + '\n\n' + second;
        const before = note(body.replaceAll('\n', '\r\n')).replaceAll(/(?<!\r)\n/gu, '\r\n');
        expect(currentEpisodeReview(before, 1, '').trim()).toBe(authored.trim());
        const after = seasonEpisodeReview(before, 1, {grade: 'A', date: '2026-02-01', review: authored.trim()});
        expect(after).toContain(authored.replaceAll('\n', '\r\n'));
        expect(after).toContain('- **Rating:** A\r\n- **Date Watched:** 2026-02-01\r\n');
        expect(after).not.toMatch(/(?<!\r)\n/u);
    });

    it('will not let a fake close in math terminate the owned guide', () => {
        const body = '## Episodes\n' + disclosure('Episode guide', first + '#### Review\n$\n</details>\n'
            + fake + '$\n\n- **Rating:** C+\n\n' + second);
        expect(tvEpisodeSections(body).map(section => section.number)).toEqual([1, 2]);
        expect(legacyEpisodeGrade(note(body), 1)).toBe('C+');
        expect(replaceLegacyEpisodeGrade(note(body), 1, 'A')).toBe(note(body.replace('C+', 'A')));
    });

    it.each(['', '<summary>Episode guide</summary>\n\n'])('does not let a wrapper label replace evidence of a real episode (%j)', label => {
        const body = '## Episodes\n<details>\n' + label + fake + '</details>\n';
        expect(tvEpisodeSections(body)).toEqual([]);
        expect(legacyEpisodeGrade(note(body), 4)).toBe('');
        expect(() => replaceLegacyEpisodeGrade(note(body), 4, 'A')).toThrow(/needs review/u);
    });

    it('does not promote a later unsupported row inside an otherwise genuine guide', () => {
        const body = '## Episodes\n' + disclosure('Episode guide', first + '#### Review\n- **Rating:** C+\n\n' + fake + second);
        expect(tvEpisodeSections(body).map(section => section.number)).toEqual([1, 2]);
        expect(legacyEpisodeGrade(note(body), 1)).toBe('C+');
        expect(() => replaceLegacyEpisodeGrade(note(body), 4, 'A')).toThrow(/needs review/u);
        expect(replaceLegacyEpisodeGrade(note(body), 1, 'A')).toBe(note(body.replace('C+', 'A')));
    });

    it('recognizes the older wrapped provider preamble with its linked review task and toolbar', () => {
        const reminder = '- [ ] Add Review of [[My Guide#Episode 1: One|One]] 📅 2026-01-10\n'
            + '> [!note-toolbar|right] Ep 1\n> - A valid toolbar link\n\n';
        const body = '## Episodes\n<details>\n' + first.replace('\n\n', '\n\n' + reminder)
            + '#### Review\n- **Rating:** C+\n\n</details>\n';
        expect(tvEpisodeSections(body).map(section => section.number)).toEqual([1]);
        expect(replaceLegacyEpisodeGrade(note(body), 1, 'A')).toBe(note(body.replace('C+', 'A')));
    });

    it.each(['~~~', String.fromCharCode(96).repeat(3)])('keeps list indentation beyond the list item’s %s fence', fence => {
        const authored = ['- ' + fence + 'txt', '  list sample', '  ' + fence, '', '  - **Rating:** B',
            '  - **Date Watched:** 2001-01-01', '', ''].join('\n');
        const body = first + '#### Review\n\n' + authored + '- **Rating:** C+\n\n' + second;
        expect(legacyEpisodeGrade(note(body), 1)).toBe('C+');
        expect(replaceLegacyEpisodeGrade(note(body), 1, 'A')).toBe(note(body.replace('C+', 'A')));
        expect(currentEpisodeReview(note(body), 1, '')).toContain(authored.trim());
    });

    it.each(['<span title="</details>">Example</span>', '<div>\n' + String.fromCharCode(96) + '</details>'
        + String.fromCharCode(96) + '\n</div>'])('never ends a disclosure at a token in %j', falseClose => {
        const authored = disclosure('Example', falseClose + '\n\n' + fictionalFields);
        const body = first + '#### Review\n\n' + authored + '- **Rating:** C+\n\n' + second;
        expect(legacyEpisodeGrade(note(body), 1)).toBe('C+');
        expect(replaceLegacyEpisodeGrade(note(body), 1, 'A')).toBe(note(body.replace('C+', 'A')));
    });

    it('ignores a physical-looking closing tag inside a multiline HTML attribute', () => {
        const authored = disclosure('Example', '<span title="first line\n</details>\nlast line">Example</span>\n\n' + fictionalFields);
        const body = first + '#### Review\n\n' + authored + second;
        expect(legacyEpisodeGrade(note(body), 1)).toBe('');
        expect(replaceLegacyEpisodeGrade(note(body), 1, 'A')).toBe(note(body.replace('#### Review\n', '#### Review\n- **Rating:** A\n')));
    });

    it.each(['<span title="<details>">Example</span>',
        '<details><summary>Example</summary>- **Rating:** F</details>',
        disclosure('Example', '<div>\n~~~md\n</details>\n~~~\n</div>\n\n' + fictionalFields),
    ])('can update a real Grade beside a safe literal lookalike (%#)', authored => {
        const body = first + '#### Review\n\n' + authored + '\n\n- **Rating:** C+\n\n' + second;
        expect(legacyEpisodeGrade(note(body), 1)).toBe('C+');
        const saved = replaceLegacyEpisodeGrade(note(body), 1, 'A');
        expect(saved).toBe(note(body.replace('C+', 'A')));
        expect(replaceLegacyEpisodeGrade(saved, 1, '')).toBe(note(body.replace('- **Rating:** C+\n', '')));
    });

    it.each(['<!-- <span title="\nSome example\n-->', '<pre><span title="\nSome example\n</pre>',
        String.fromCharCode(96) + '<span title="' + String.fromCharCode(96)])(
        'does not let a literal incomplete HTML tag make a genuine Grade uneditable (%#)', literal => {
        const body = first + '#### Review\n\n' + disclosure('Example', literal) + '- **Rating:** C+\n\n' + second;
        expect(legacyEpisodeGrade(note(body), 1)).toBe('C+');
        expect(replaceLegacyEpisodeGrade(note(body), 1, 'A')).toBe(note(body.replace('C+', 'A')));
    });

    it.each(['$', '$$'])('keeps a real wrapped row after a fence-shaped literal inside %s', delimiter => {
        const body = '## Episodes\n' + disclosure('Episode guide', first + '#### Review\n\n'
            + delimiter + '\n~~~\n' + delimiter + '\n\n' + second + '#### Review\n- **Rating:** C+\n');
        expect(tvEpisodeSections(body).map(section => section.number)).toEqual([1, 2]);
        expect(legacyEpisodeGrade(note(body), 2)).toBe('C+');
        expect(replaceLegacyEpisodeGrade(note(body), 2, 'A')).toBe(note(body.replace('C+', 'A')));
    });

    it('refuses an unclosed example without creating a new review boundary', () => {
        const body = first + '#### Review\n- **Rating:** C+\n$\n' + fake + second;
        expect(() => replaceLegacyEpisodeGrade(note(body), 1, 'A')).toThrow(/needs review/u);
        expect(() => replaceLegacyEpisodeGrade(note(body), 4, 'A')).toThrow(/needs review/u);
    });
});

describe('TV inline review in arranged documents', () => {
    const essay = '<!-- folio-slot:notes -->\n\n## Notes\nMy notes.  \n\n' + fake + '\n<!-- /folio-slot:notes -->\n';
    const facts = '\x60\x60\x60library\nview document-block {"block":"details"}\n\x60\x60\x60\n';
    it.each([essay, facts + '\n' + essay, 'Afterword\n---------\nMy notes.\n', '## Afterword\nMy notes.\n'])(
        'ends the final episode before a separate document block %#', tail => {
            const guide = '## Episodes\n' + first, original = guide + '#### Review\n\nOlder words.\n\n' + tail;
            const value = {grade:'A',date:'2026-02-02',review:'New words.'};
            expect(currentEpisodeReview(note(original),1,'')).toBe('Older words.');
            expect(tvEpisodeSections(original).map(item => item.number)).toEqual([1]);
            expect(seasonEpisodeReview(note(original),1,value)).toBe(note(guide + '#### Review\n- **Rating:** A\n- **Date Watched:** 2026-02-02\n\nNew words.\n\n' + tail));
            expect(seasonEpisodeReview(note(guide + tail),1,value)).toBe(note(guide + '#### Review\n- **Rating:** A\n- **Date Watched:** 2026-02-02\n\nNew words.\n\n' + tail));
        });
});
