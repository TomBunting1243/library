import {describe, expect, it} from 'vitest';
import {bookElapsed, bookPageProgress, bookProgressModel, bookReadingPace, bookRecordedProgress} from '../src/book-progress-model';

describe('ABE13 supplied-data book progress', () => {
    it('starts empty, including legacy progress with no explicit dates', () => {
        expect(bookPageProgress(undefined, undefined)).toBeNull();
        expect(bookRecordedProgress(undefined)).toBeNull();
        expect(bookElapsed(undefined, undefined, '2026-11-01')).toBeNull();
        expect(bookRecordedProgress(60)).toBe(0.6);
        expect(bookElapsed(undefined, '2026-11-01', '2026-11-01')).toBeNull();
    });
    it('calculates actual page progress and accepts existing string counters', () => {
        expect(bookPageProgress('120', '336')).toEqual({page: 120, pages: 336, fraction: 120 / 336});
        expect(bookPageProgress(0, 336)?.fraction).toBe(0);
        expect(bookPageProgress(336, 336)?.fraction).toBe(1);
    });
    it.each([undefined, null, '', ' ', false, [], {}, NaN, Infinity, -1, 1.5, '12 pages', '0x10', '1e2', Number.MAX_SAFE_INTEGER + 1])('rejects invalid/unknown page %j', value => {
        expect(bookPageProgress(value, 336)).toBeNull();
        expect(bookPageProgress(0, value)).toBeNull();
    });
    it('keeps partial counters unknown and refuses out-of-range ratios without clamping', () => {
        expect(bookPageProgress(undefined, 336)).toBeNull();
        expect(bookPageProgress(120, undefined)).toBeNull();
        expect(bookPageProgress(0, 0)).toBeNull();
        expect(bookPageProgress(337, 336)).toBeNull();
    });
    it.each([0, 37.5, 100, '0', '37.5', '100'])('uses recorded percentage %j without inventing pages', value => {
        expect(bookRecordedProgress(value)).toBe(Number(value) / 100);
    });
    it.each([undefined, null, '', ' ', false, [], {}, NaN, Infinity, -1, 101, '60%', '0x10'])('rejects invalid/unknown Progress %j', value => {
        expect(bookRecordedProgress(value)).toBeNull();
    });
});

describe('BOOK-START clause 5 current-read admission', () => {
    const asOf = '2026-11-01';
    const observations = {from: {date: '2026-10-01', page: 120}, to: {date: '2026-10-15', page: 220}};
    const fields = {Status: 'Reading', 'Current Page': 220, Pages: 336, Progress: 65};
    it('returns no facts without real data', () => {
        expect(bookProgressModel({}, asOf)).toEqual({progress: null, recordedProgress: null, duration: null, pace: null});
    });
    it.each([undefined, '', null, '2026-10', '2026-02-29', '2026-11-02'])('keeps progress but no start-dependent facts for start %j', start => {
        const result = bookProgressModel({...fields, 'Date Started': start, 'Date Completed': '2026-10-15'}, asOf, observations);
        expect(result.progress?.fraction).toBe(220 / 336);
        expect(result.recordedProgress).toBe(0.65);
        expect(result.duration).toBeNull();
        expect(result.pace).toBeNull();
    });
    it('does not accept DateStarted or any other legacy hint as a start', () => {
        const result = bookProgressModel({...fields, DateStarted: '2026-10-01', 'Date Added': '2026-10-01', 'Date Modified': '2026-10-01'}, asOf, observations);
        expect(result.duration).toBeNull();
        expect(result.pace).toBeNull();
    });
    it('requires actual dated observations, never page zero inferred from an explicit start', () => {
        const result = bookProgressModel({...fields, 'Date Started': '2026-09-01'}, asOf);
        expect(result.pace).toBeNull();
        expect(result.duration).toBeNull();
        expect(bookProgressModel({...fields, 'Current Page': 0, 'Date Started': '2026-09-01'}, asOf).progress?.fraction).toBe(0);
    });
    it('calculates only the observed page delta in the current read', () => {
        const result = bookProgressModel({...fields, 'Date Started': '2026-09-01'}, asOf, observations);
        expect(result.pace).toEqual({days: 14, weeks: 2, pagesRead: 100, pagesPerWeek: 50});
    });
    it('suppresses old finish/new restart duration and observations before this start', () => {
        const restarted = {...fields, 'Date Started': '2026-10-20', 'Date Completed': '2026-10-15'};
        expect(bookProgressModel(restarted, asOf, observations)).toMatchObject({duration: null, pace: null});
        expect(bookProgressModel({...restarted, Status: 'Completed'}, asOf, observations)).toMatchObject({duration: null, pace: null});
        expect(bookProgressModel({...restarted, 'Date Started': '2026-10-08'}, asOf, observations).pace).toBeNull();
    });
    it('admits a completed duration only for an explicit valid start and matching finish', () => {
        const completed = {...fields, Status: 'Completed', 'Date Started': '2026-09-01', 'Date Completed': '2026-10-13'};
        expect(bookProgressModel(completed, asOf).duration).toEqual({days: 42, weeks: 6});
        expect(bookProgressModel(completed, asOf, observations).pace).toBeNull(); // Observation is after this finish.
        expect(bookProgressModel({...completed, 'Date Started': undefined}, asOf).duration).toBeNull(); // Direct reread finish removed stale start.
        expect(bookProgressModel({...completed, 'Date Completed': '2026-10'}, asOf).duration).toBeNull();
    });
    it('rejects zero-time, future and backwards progress evidence within the read', () => {
        const current = {...fields, 'Date Started': '2026-09-01'};
        for (const to of [{date: '2026-10-01', page: 220}, {date: '2026-11-02', page: 220}, {date: '2026-10-15', page: 100}]) {
            expect(bookProgressModel(current, asOf, {from: observations.from, to}).pace).toBeNull();
        }
    });
});

describe('ABE13 explicit calendar intervals', () => {
    it('calculates six weeks from two actual dates without rounding', () => {
        expect(bookElapsed('2026-09-01', '2026-10-13', '2026-11-01')).toEqual({days: 42, weeks: 6});
        expect(bookElapsed('2026-10-31', '2026-11-01', '2026-11-01')).toEqual({days: 1, weeks: 1 / 7});
    });
    it('supports zero-day duration but does not divide by zero for pace', () => {
        expect(bookElapsed('2026-11-01', '2026-11-01', '2026-11-01')).toEqual({days: 0, weeks: 0});
        expect(bookReadingPace({date: '2026-11-01', page: 0}, {date: '2026-11-01', page: 120}, '2026-11-01')).toBeNull();
    });
    it.each([undefined, null, '', '2026', '2026-10', '2026-02-29', '2026-04-31', '2026-13-01', '2026-00-01', '2026-10-00', '2026-10-01T00:00:00Z', ' 2026-10-01', new Date('2026-10-01')])('refuses missing, partial or invalid date %j at every endpoint', value => {
        expect(bookElapsed(value, '2026-11-01', '2026-11-01')).toBeNull();
        expect(bookElapsed('2026-10-01', value, '2026-11-01')).toBeNull();
        expect(bookElapsed('2026-10-01', '2026-11-01', value)).toBeNull();
    });
    it('rejects reversed and future intervals against a supplied reference day', () => {
        expect(bookElapsed('2026-11-01', '2026-10-31', '2026-11-01')).toBeNull();
        expect(bookElapsed('2026-10-01', '2026-11-02', '2026-11-01')).toBeNull();
        expect(bookElapsed('2026-11-02', '2026-11-03', '2026-11-01')).toBeNull();
    });
    it.each([
        ['2024-02-28', '2024-03-01', 2],
        ['2026-02-28', '2026-03-01', 1],
        ['2026-03-07', '2026-03-09', 2],
        ['2026-10-31', '2026-11-02', 2],
        ['2025-12-31', '2026-01-01', 1],
        ['0099-12-31', '0100-01-01', 1],
    ] as const)('counts calendar days across %s to %s independent of DST', (start, end, days) => {
        expect(bookElapsed(start, end, '2026-12-31')).toEqual({days, weeks: days / 7});
    });
});

describe('ABE13 pace from supplied existing log observations', () => {
    it('uses page delta, never assumes the first logged page means the start', () => {
        // Existing table: | Date | Page | Note |. Caller selects rows in one read.
        const from = Object.freeze({date: '2026-09-01', page: 120});
        const to = Object.freeze({date: '2026-10-13', page: 336});
        expect(bookReadingPace(from, to, '2026-11-01')).toEqual({days: 42, weeks: 6, pagesRead: 216, pagesPerWeek: 36});
        expect(from).toEqual({date: '2026-09-01', page: 120});
        expect(to).toEqual({date: '2026-10-13', page: 336});
    });
    it('retains zero observed movement and fractional rates', () => {
        expect(bookReadingPace({date: '2026-10-01', page: 120}, {date: '2026-10-08', page: 120}, '2026-11-01')?.pagesPerWeek).toBe(0);
        expect(bookReadingPace({date: '2026-10-01', page: 0}, {date: '2026-10-04', page: 1}, '2026-11-01')?.pagesPerWeek).toBe(7 / 3);
    });
    it('rejects backwards pages, dates, future observations and partial evidence', () => {
        const from = {date: '2026-10-01', page: 120};
        for (const to of [{date: '2026-10-08', page: 0}, {date: '2026-09-30', page: 150}, {date: '2026-11-02', page: 150}, {date: '', page: 150}, {date: '2026-10-08', page: NaN}, {date: '2026-10-08', page: -1}]) {
            expect(bookReadingPace(from, to, '2026-11-01')).toBeNull();
        }
        expect(bookReadingPace({date: '2026-10', page: 0}, from, '2026-11-01')).toBeNull();
    });
});
