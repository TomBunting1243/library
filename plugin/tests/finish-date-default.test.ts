import {expect, it, vi} from 'vitest';
import {bindFinishDateDefault, initialFinishDate, prefersReleaseDate, type FinishDateDefault} from '../src/finish-date-default';
import {quickDateChoices} from '../src/quick-dates';
import {normalizeSettings, persistedSettings} from '../src/settings-model';
import {createMockApp} from './obsidian-mock';

const today = '2026-12-20', local = new Date(2026, 11, 20, 23, 59);

it('defaults to today and accepts only the supported persisted preference', () => {
    for (const value of [undefined, null, false, {}, ['release'], 1, 'Release', 'unknown', 'today']) {
        expect(normalizeSettings({defaultFinishDate: value}).defaultFinishDate).toBe('today');
    }
    expect(normalizeSettings(Object.create({defaultFinishDate:'release'})).defaultFinishDate).toBe('today');
    expect(persistedSettings(normalizeSettings({defaultFinishDate:'release'})).defaultFinishDate).toBe('release');
});

it('reads once for each draft, isolates apps and retires only the current registration', () => {
    const {app} = createMockApp(), other = createMockApp().app;
    const release = '2000-02-29';
    const draft = () => initialFinishDate(app,today,release);
    expect(draft()).toBe(today);
    let preference: FinishDateDefault = 'release';
    const read = vi.fn(() => preference);
    const first = bindFinishDateDefault(app,read);
    const initial = draft();
    expect(read).toHaveBeenCalledTimes(1);
    preference = 'today';
    expect(initial).toBe(release);
    expect(draft()).toBe(today);
    expect(initialFinishDate(other,today,release)).toBe(today);
    preference = 'release';
    const current = bindFinishDateDefault(app,read);
    first();
    expect(draft()).toBe(release);
    current();
    expect(draft()).toBe(today);
});

it('accepts exact Gregorian days, respects the start, and never offers impossible release presets', () => {
    const {app} = createMockApp();
    bindFinishDateDefault(app, () => 'release');
    for (const date of ['0001-01-01','0096-02-29','1900-02-28','2000-02-29','2024-02-29','2026-12-01']) {
        expect(initialFinishDate(app,today,date,date)).toBe(date);
        expect(quickDateChoices(local,date)).toContainEqual({label:'On release',value:date});
    }
    for (const date of [undefined,null,{},2020,local,'','0000-02-01','1900-02-29','2023-02-29','2024-02-30',
        '2025-00-01','2025-01-00','2025-04-31','2025-13-01','2025-2-02','2025','2025-02','2026-12-21',
        ' 2020-02-29','2020-02-29 ','2020-02-29T15:00:00Z','2020-02-29suffix']) {
        expect(initialFinishDate(app,today,date)).toBe(today);
        expect(quickDateChoices(local,date)).toEqual(quickDateChoices(local));
    }
    expect(initialFinishDate(app,today,'2025-05-10','2025-05-11')).toBe(today);
    expect(initialFinishDate(app,today,'2025-05-10','2025-02-29')).toBe(today);
    expect(initialFinishDate(app,today,'2025-05-10','2025-05-09')).toBe('2025-05-10');
    expect(initialFinishDate(app,today,'2025-05-10','')).toBe('2025-05-10');
});

it('requests release evidence only while the owning app has selected Release date', () => {
    const {app} = createMockApp(), other = createMockApp().app;
    expect(prefersReleaseDate(app)).toBe(false);
    let choice: FinishDateDefault = 'today';
    const close = bindFinishDateDefault(app, () => choice);
    expect(prefersReleaseDate(app)).toBe(false);
    choice = 'release';
    expect(prefersReleaseDate(app)).toBe(true);
    expect(prefersReleaseDate(other)).toBe(false);
    close();
    expect(prefersReleaseDate(app)).toBe(false);
});
