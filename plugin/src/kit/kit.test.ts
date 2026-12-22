import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { formatCompact, formatMinutes, formatNumber, formatWeek, formatWeekday, isoWeekStart, minutesMeasure } from './format.ts';
import { labelIndexes, niceTicks, ticksClearOf } from './chart-scale.ts';

test('weeks and days read as words, never machine identifiers', () => {
    assert.equal(isoWeekStart('2026-W46'), '2026-11-09');
    assert.equal(formatWeek('2026-W46'), 'Week of Nov 9');
    assert.equal(formatWeek('2026-W01'), 'Week of Dec 29');
    assert.equal(formatWeek('2020-W53'), 'Week of Dec 28');
    assert.equal(formatWeekday('2026-11-09'), 'Mon, Nov 9');
    assert.throws(() => formatWeek('W46'));
});

test('numbers and durations', () => {
    assert.equal(formatNumber(1234567.4), '1,234,567');
    assert.equal(formatCompact(950), '950');
    assert.equal(formatCompact(10000), '10k');
    assert.equal(formatCompact(1250000), '1.3M');
    assert.equal(formatCompact(-50000), '−50k');
    assert.equal(formatMinutes(288), '4 h 48 min');
    assert.equal(formatMinutes(60), '1 h');
    assert.equal(formatMinutes(0), '0 min');
    assert.deepEqual(minutesMeasure(288), [{ value: '4', unit: 'h' }, { value: '48', unit: 'min' }]);
});

test('ticks start at zero and cover the data', () => {
    assert.deepEqual(niceTicks(287), [0, 100, 200, 300]);
    assert.deepEqual(niceTicks(60), [0, 20, 40, 60]);
    assert.deepEqual(niceTicks(0), [0, 1]);
    const huge = niceTicks(9_876_543);
    assert.ok(huge.at(-1)! >= 9_876_543 && huge.length <= 5);
    assert.deepEqual(ticksClearOf([0, 20, 40, 60], 60, 60), [0, 20, 40]);
});

test('x labels thin out, keep the selected one and never crowd it', () => {
    assert.deepEqual([...labelIndexes(12, 12)].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const narrow = labelIndexes(12, 4, 6);
    assert.ok(narrow.has(6) && narrow.size <= 5);
    for (const i of narrow) if (i !== 6) assert.ok(Math.abs(i - 6) >= 3);
    assert.equal(labelIndexes(0, 4).size, 0);
});

test('kit CSS uses theme variables only: no raw colours, no spacing off the scale', () => {
    for (const file of ['kit.css', 'tokens.css']) {
        const css = fs.readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
        assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/iu, `${file} has a hex colour`);
        assert.doesNotMatch(css, /!important/u, `${file} uses !important`);
        if (file === 'kit.css') {
            assert.doesNotMatch(css, /rgba?\(|hsla?\(/u, 'kit.css has a raw colour');
            for (const [, prop, value] of css.matchAll(/(?<![-\w])(padding|margin|gap)(?:-[a-z]+)?\s*:\s*([^;}]+)/gu))
                for (const px of value.matchAll(/(-?\d+(?:\.\d+)?)px/gu))
                    assert.ok([0, 1, 2, 4, 8, 12, 16, 20, 24, 32].includes(Math.abs(Number(px[1]))), `${prop}: ${value} is off the scale`);
            for (const [, size] of css.matchAll(/font-size\s*:\s*([^;}]+)/gu))
                assert.match(size.trim(), /^(var\(--fd-type-[\w-]+\)|inherit|\.72em)$/u, `font-size ${size} is not a token`);
        }
    }
});
