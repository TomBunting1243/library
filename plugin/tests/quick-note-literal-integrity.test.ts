import {describe, expect, it} from 'vitest';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {readQuickNote, writeQuickNote} from '../src/quick-note-text';

const formats = [
    {label: 'LF', bom: '', nl: '\n'},
    {label: 'BOM LF', bom: '\uFEFF', nl: '\n'},
    {label: 'CRLF', bom: '', nl: '\r\n'},
    {label: 'BOM CRLF', bom: '\uFEFF', nl: '\r\n'},
];
const prose = 'Keep the tide.\nSecond line, café.';
const authored = [
    'Type: movie',
    'Title: "The Pier" # preserve this spelling',
    'Other: {list: [one, two], enabled: false}',
    'Private: |-',
    '  Quick Note: keep this literal',
    '  # authored scalar content',
];
const retained = {
    Type: 'movie', Title: 'The Pier', Other: {list: ['one', 'two'], enabled: false},
    Private: 'Quick Note: keep this literal\n# authored scalar content',
};

describe.each(formats)('Quick Note literal integrity · $label', ({bom, nl}) => {
    const header = (...extra: string[]) => bom + ['---', ...authored, ...extra, '---'].join(nl);
    const callout = ['> [!quick-note] Quick note', '> Keep the tide.', '> Second line, café.', '', ''].join(nl);
    const tail = ['## Review', '', 'Leave this alone.  ', '', '~~~yaml', 'Quick Note: [example]', '~~~'].join(nl);

    it.each([
        {kind: 'array', lines: ['Quick Note: [first, second] # my list']},
        {kind: 'mapping', lines: ['Quick Note:', '  owner: reader', '  draft: "personal prose"']},
        {kind: 'number', lines: ['Quick Note: 0']},
        {kind: 'boolean', lines: ['Quick Note: false']},
    ])('refuses $kind metadata on both blank and populated saves', ({lines}) => {
        const content = header(...lines) + nl + tail;
        const {fm, body} = splitMediaFrontmatter(content);
        expect(Object.hasOwn(fm, 'Quick Note')).toBe(true);
        expect(typeof fm['Quick Note']).not.toBe('string');
        expect(body).toBe(tail);
        expect(() => writeQuickNote(content, '')).toThrow();
        expect(() => writeQuickNote(content, prose)).toThrow();
    });

    it.each(['Quick Note:', 'Quick Note: null'])('keeps empty placeholder behavior for %s', line => {
        const content = header(line) + nl + tail;
        expect(splitMediaFrontmatter(content).fm['Quick Note']).toBeNull();
        expect(readQuickNote(content)).toEqual({value: '', section: false});
        expect(writeQuickNote(content, '')).toBe(header() + nl + tail);
        const saved = writeQuickNote(content, prose);
        expect(saved).toBe(header() + nl + callout + tail);
        expect(splitMediaFrontmatter(saved)).toEqual({fm: retained, body: callout + tail});
    });

    it('does not silently delete a structured value when a body callout also exists', () => {
        const content = header('Quick Note: {legacy: "my private note"}') + nl + callout + tail;
        expect(splitMediaFrontmatter(content).fm['Quick Note']).toEqual({legacy: 'my private note'});
        expect(() => writeQuickNote(content, '')).toThrow();
        expect(() => writeQuickNote(content, 'Replacement')).toThrow();
    });

    it.each([
        {kind: 'absent', lines: [], initial: ''},
        {kind: 'quoted', lines: ['Quick Note: "Before"'], initial: 'Before'},
        {kind: 'empty string', lines: ['Quick Note: ""'], initial: ''},
    ])('keeps the closing delimiter parseable on first use with $kind legacy text and no final EOL', ({lines, initial}) => {
        const content = header(...lines);
        expect(splitMediaFrontmatter(content).body).toBe('');
        expect(readQuickNote(content)).toEqual({value: initial, section: false});
        const saved = writeQuickNote(content, prose);
        expect(saved).toBe(header() + nl + callout);
        expect(splitMediaFrontmatter(saved)).toEqual({fm: retained, body: callout});
        expect(readQuickNote(saved).value.replace(/\r\n/gu, '\n')).toBe(prose);
    });

    it('does not add a newline on an empty no-op or intentional clear with no body', () => {
        expect(writeQuickNote(header(), '')).toBe(header());
        const cleared = writeQuickNote(header('Quick Note: "Before"'), '');
        expect(cleared).toBe(header());
        expect(splitMediaFrontmatter(cleared)).toEqual({fm: retained, body: ''});
    });

    it('keeps the existing separator and literal tail when retiring a legitimate string', () => {
        const content = header('Quick Note: "false"') + nl + tail;
        expect(readQuickNote(content)).toEqual({value: 'false', section: false});
        const saved = writeQuickNote(content, prose);
        expect(saved).toBe(header() + nl + callout + tail);
        expect(splitMediaFrontmatter(saved)).toEqual({fm: retained, body: callout + tail});
        expect(readQuickNote(saved).value.replace(/\r\n/gu, '\n')).toBe(prose);
    });
});
