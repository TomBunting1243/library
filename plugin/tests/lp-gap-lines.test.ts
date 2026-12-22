import {describe, expect, it} from 'vitest';
import {gapLines, loneRules} from '../src/live-widgets';

const lineOf = (text: string, at: number): number => text.slice(0, at).split('\n').length - 1;
const collapsed = (text: string, kind = 'movie'): number[] => gapLines(text, kind).map(at => lineOf(text, at));

describe('design 1 fix 5: Live Preview gap lines', () => {
    it('collapses the lead run under the frontmatter entirely', () => {
        expect(collapsed('---\nA: 1\n---\n\n\n> Summary\n')).toEqual([3, 4]);
    });
    it('keeps one blank line of each run, leaving rules visible', () => {
        const text = '---\n---\n## Credits\nline\n\n\n\n---\n\n## Playthroughs\n';
        expect(collapsed(text)).toEqual([5, 6]);
        expect(collapsed('## Credits\n\n\nWords\n\n## Details\n\nMore\n')).toEqual([1, 2, 6]);
    });
    it('a *** or ___ rule stays visible like ---', () => {
        expect(collapsed('## Credits\nWords\n\n\n***\n\n## Details\n')).toEqual([3]);
    });
    it('leaves a heading underline, fences and single blank lines alone', () => {
        expect(collapsed('Title\n---\n\n```\n\n\n---\n```\n\nend\n')).toEqual([]);
    });
    it('a note without frontmatter collapses its lead blank lines too', () => {
        expect(collapsed('\n\n## A\n')).toEqual([0, 1]);
    });
});

import {liveBlocks} from '../src/live-widgets';
import {loadChartModel} from '../src/chart-card';
describe('Live Preview personal writing', () => {
    it.each([
        ['movie','## Review'], ['book','## Notes'], ['game','## Review'],
        ['tv-show','## Series Review'], ['tv-season','## Season Review'], ['tv-episode','#### Review']
    ])('keeps native lines under %s %s independent of the caret', (kind, heading) => {
        for (const body of ['\n', '\nA\n\nB', '\nA\n\n\nB', '\n\n\n']) {
            expect(collapsed(heading + '\n' + body + '\n## Details\n\nData',kind)).toEqual([body.split('\n').length + 2]);
        }
    });
    it('works with an empty Review and with the inserted review widget', () => {
        for (const body of ['', 'A\n\n\nB']) {
            const text = '## Review\n\n' + body + '\n## Credits';
            expect(liveBlocks(text,'movie').some(block => block.kind === 'review')).toBe(Boolean(body));
            expect(collapsed(text)).toEqual([]);
        }
    });
    it('ends nested reviews at the next peer or ancestor and ignores protected headings', () => {
        const text = '#### Review\n\nA\n\n\n##### Detail\n\nB\n```\n## Example\n```\n\n\nC\n#### Cast\n\nD\n#### Review\n\nE\n### Next\n\nF';
        expect(collapsed(text,'tv-season')).toEqual([15,21]);
        expect(collapsed('```\n## Review\n```\nA\n\n\nB')).toEqual([5]);
    });
    it('protects unheaded writing slots only inside valid delimiters', () => {
        const slot = (id: string) => '<!-- folio-slot:' + id + ' -->\n\nA\n\n\nB\n\n<!-- /folio-slot:' + id + ' -->\n\n\nC';
        for (const id of ['review','notes','writing-123']) expect(collapsed(slot(id))).toEqual([9]);
        expect(collapsed(slot('screenshots'))).toEqual([4,9]);
        expect(collapsed(slot('notes').replace('/folio-slot:notes','/folio-slot:review'))).toEqual([4,9]);
    });
    it('keeps generated blocks, frontmatter, rules and unrelated notes compact', () => {
        const text = '---\nType: movie\n---\n\n## Review\n\nA\n\n---\n\nB\n```library\nview document-block {"block":"details"}\n```\n\n\nC';
        expect(collapsed(text)).toEqual([3,15]);
        expect(collapsed('## Review\n\nA\n\n\nB','article')).toEqual([1,4]);
    });
});

describe('design 1 fix 5: a Box Office with no data', () => {
    const none = '## Box Office\n\n### Performance\n\nBox-office status: **No data**\n\n| Metric | Value |\n|---|---|\n| **Budget** | N/A |\n\n## Awards\n';
    it('leaves the headings and Markdown available when there is no chart', () => {
        const hidden = liveBlocks(none, 'movie').filter(b => b.kind === 'empty-section').map(b => none.slice(b.from, b.to));
        expect(hidden).toEqual([]);
        expect(liveBlocks(none, 'movie').some(b => b.kind === 'boxoffice')).toBe(false);
    });
    it.each(['production_budget_usd: 60000000', 'Budget: "$60,000,000"', 'worldwide_gross_usd: 120000000', 'domestic_gross_usd: 40000000', 'Box Office: "$120M"'])('keeps No data when frontmatter has renderable figures: %s', field => {
        const text = `---\n${field}\n---\n${none}`;
        expect(liveBlocks(text, 'movie').some(b => b.kind === 'boxoffice')).toBe(true);
        expect(liveBlocks(text, 'movie').filter(b => b.kind === 'empty-section').some(b => text.slice(b.from, b.to).startsWith('## Box Office'))).toBe(false);
    });
    it.each(['box_office_data', 'sales_data'])('keeps No data when %s needs the chart loader', key => {
        const text = `---\n${key}: synthetic-chart.json\n---\n${none}`;
        expect(liveBlocks(text, 'movie').some(b => b.kind === 'boxoffice')).toBe(true);
    });
    it('lets populated chart data render despite a stale No data status', async () => {
        const fm = {box_office_data: 'synthetic-chart.json'};
        const data = {totals: {worldwide: 120000000}, weekly: [
            {weekend_ending: '2026-01-04', domestic_cumulative: 10000000},
            {weekend_ending: '2026-01-11', domestic_cumulative: 20000000},
        ]};
        const model = await loadChartModel(fm, {app: {} as never, readJson: async () => data});
        expect(model.stats.length).toBeGreaterThan(0);
        expect(model.series.length).toBeGreaterThan(0);
        const text = `---\nbox_office_data: synthetic-chart.json\n---\n${none}`;
        expect(liveBlocks(text, 'movie').some(b => b.kind === 'boxoffice')).toBe(true);
    });
    it('keeps populated Figures despite a stale No data status', () => {
        expect(liveBlocks(none.replace('N/A', '$60,000,000'), 'movie').some(b => b.kind === 'boxoffice')).toBe(true);
    });
    it('still hides No data with empty chart references and nonpositive figures', () => {
        const text = `---\nbox_office_data: " "\nsales_data: ""\nproduction_budget_usd: 0\n---\n${none}`;
        expect(liveBlocks(text, 'movie').some(b => b.kind === 'boxoffice')).toBe(false);
    });
    it('keeps a Box Office with figures', () => {
        const some = none.replace('**No data**', '**Imported**').replace('N/A', '$90M');
        expect(liveBlocks(some, 'movie').some(b => b.kind === 'boxoffice')).toBe(true);
    });
});

describe('design 1 fix 5: lone *** and ___ rules', () => {
    it('identifies separators independently of gap decoration', () => {
        const text = 'Words\n\n***\n\n___\n\nTitle\n---\n';
        expect(loneRules(text).map(r => text.slice(r.from, r.to))).toEqual(['***', '___']);
    });
});

describe('design 1 fix 5: Sinners-style no-data Box Office', () => {
    it('a Coverage note preserves both headings and does not create a chart', () => {
        const text = '---\nTitle: Sinners\n---\n## Box Office\n\n### Performance\n\nBox-office status: **No data**\n\n| Metric | Value |\n|---|---|\n| **Budget** | N/A |\n| **Imported total** | N/A |\n| **Coverage** | No box-office figure was supplied by the initial import. |\n\n## Awards\n';
        expect(liveBlocks(text, 'movie').filter(b => b.kind === 'empty-section').some(b => text.slice(b.from, b.to).startsWith('## Box Office'))).toBe(false);
        expect(liveBlocks(text, 'movie').some(b => b.kind === 'boxoffice')).toBe(false);
    });
});


describe('Coverage labels respect table header and body boundaries', () => {
    const section = (table: string) => `## Box Office\nBox-office status: **No data**\n\n${table}\n`;
    it.each(['Coverage', '**Coverage**'])('keeps the first real figure beneath a %s header', label => {
        const text = section(`| ${label} | Value |\n|---|---|\n| Budget | $60M |`);
        expect(liveBlocks(text, 'movie').some(b => b.kind === 'boxoffice')).toBe(true);
        expect(liveBlocks(text, 'movie').some(b => b.kind === 'empty-section')).toBe(false);
    });
    it.each([true, false])('keeps a figure when the Coverage body row comes first: %s', coverageFirst => {
        const rows = ['| **Coverage** | No figure was supplied. |', '| Budget | $60M |'];
        if (!coverageFirst) rows.reverse();
        const text = section(`| Metric | Value |\n|---|---|\n${rows.join('\n')}`);
        expect(liveBlocks(text, 'movie').some(b => b.kind === 'boxoffice')).toBe(true);
    });
    it('ignores a Coverage body value even when the header is also Coverage', () => {
        const text = section('| Coverage | Value |\n|---|---|\n| Coverage | No figure was supplied. |');
        expect(liveBlocks(text, 'movie').some(b => b.kind === 'boxoffice')).toBe(false);
        expect(liveBlocks(text, 'movie').some(b => b.kind === 'empty-section')).toBe(false);
    });
});
