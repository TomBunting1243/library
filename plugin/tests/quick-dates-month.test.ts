import {afterEach, describe, expect, it, vi} from 'vitest';
import {DropdownComponent, type Modal, Setting, TextComponent, type TFile} from 'obsidian';
import {createMockApp, installObsidianDom} from './obsidian-mock';
import {attachQuickDates} from '../src/quick-dates';
import {openMovieLogSheet, type FinishSheet} from '../src/movie-log-sheet';
import {openBookFinishSheet} from '../src/book-sheets';
import {completionMonth} from '../src/completion-month';

vi.mock('../src/mobile-sheet', () => ({MobileModal: class {
    modalEl = document.createElement('div'); contentEl = this.modalEl.appendChild(document.createElement('div'));
    scope = {register: vi.fn()}; setTitle() {} onOpen() {} onClose() {}
    open() {document.body.append(this.modalEl); this.onOpen();}
    close() {this.onClose(); this.modalEl.remove();}
}}));
installObsidianDom();
afterEach(() => {document.body.replaceChildren(); vi.useRealTimers();});
it('changes only the release preset when metadata or the session action changes', () => {
    const setting = new Setting(document.body), text = new TextComponent(setting.controlEl);
    text.inputEl.type = 'date';
    const pick = vi.fn();
    const controller = attachQuickDates(setting, text, undefined, new Date(2026, 10, 9, 12), {pick});
    const presets = () => [...setting.settingEl.querySelectorAll<HTMLButtonElement>('.library-quick-date-presets button')];
    const initial = presets();
    expect(initial).toHaveLength(3);
    controller.setRelease('2026-01-15');
    const first = presets()[3];
    expect(first.textContent).toBe('On release');
    expect(text.inputEl.value).toBe('');
    first.click();
    expect(first.getAttribute('aria-pressed')).toBe('true');
    controller.setDisabled(true);
    controller.setRelease('2026-04-15');
    expect(presets()[3].disabled).toBe(true);
    expect(presets()[3].getAttribute('aria-pressed')).toBe('false');
    expect(text.inputEl.value).toBe('2026-01-15');
    controller.setDisabled(false);
    presets()[3].click();
    expect(text.inputEl.value).toBe('2026-04-15');
    controller.setRelease(undefined);
    expect(presets()).toHaveLength(3);
    first.click();
    expect(text.inputEl.value).toBe('2026-04-15');
    expect(pick).toHaveBeenCalledTimes(2);
    controller.setRelease('2026-04-15');
    expect(presets()[3].getAttribute('aria-pressed')).toBe('true');
    for (const day of ['2026-11-09', '2026-11-08', '2026-11-02', '2026-11-10', '2026-02-30']) {
        controller.setRelease(day);
        expect(presets()).toHaveLength(3);
    }
    initial.forEach((button, index) => expect(presets()[index]).toBe(button));
});

describe('completion-month quick-date compatibility', () => {
    async function mounted(kind: 'movie' | 'book', month = '2026-09') {
        vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 9, 12));
        const h = createMockApp(), file = h.addFile(`Library/${kind}/Month.md`, `---\nType: ${kind}\nTitle: Month\n---\n`) as unknown as TFile;
        let quickDates!: typeof attachQuickDates;
        let owner: Modal | undefined;
        const S: FinishSheet = {finishModal: (modal, api) => {
            owner = modal;
            quickDates = (api as {quickDates: typeof attachQuickDates}).quickDates;
            const settings: ReturnType<FinishSheet['finishModal']>['settings'] = {};
            if (kind === 'movie') {
                const place = new Setting(modal.contentEl).setName('Name');
                const theater = new Setting(modal.contentEl).setName('Theater');
                settings.place = {setName: place.setName.bind(place), components: [new TextComponent(place.controlEl)]};
                settings.theater = {setName: theater.setName.bind(theater), components: [new DropdownComponent(theater.controlEl)]};
            }
            return {setError: vi.fn(), setPrimary: vi.fn(), show: vi.fn(), destroy: vi.fn(), settings};
        }};
        const context = completionMonth(kind, month, month)!;
        const result = kind === 'movie'
            ? openMovieLogSheet(h.app, S, {}, file, false, '2026-11-09', undefined, undefined, undefined, undefined, undefined, {completionMonth: context})
            : openBookFinishSheet(h.app, S, {}, file, '2026-11-09', {}, {completionMonth: context});
        // Surface any later onOpen error even if the sheet already supplied its date helper.
        owner?.close();
        await expect(result).resolves.toBeNull();
        const setting = new Setting(document.body), text = new TextComponent(setting.controlEl);
        text.inputEl.type = 'date'; text.inputEl.max = '2026-11-09';
        Object.assign(text, {onChanged: () => text.inputEl.dispatchEvent(new Event('input'))});
        const controller = quickDates(setting, text);
        expect(controller).toEqual({setDisabled: expect.any(Function), refresh: expect.any(Function)});
        const pick = (value: string) => {text.setValue(value); text.inputEl.dispatchEvent(new Event('input'));};
        const steps = [...setting.settingEl.querySelectorAll<HTMLButtonElement>('.library-quick-step')];
        const buttons = [...setting.settingEl.querySelectorAll<HTMLButtonElement>('.library-quick-date')];
        return {pick, steps, text, controller, buttons, setting};
    }
    it.each(['movie', 'book'] as const)('%s disables week steps leaving the month and preserves full in-month weeks', async kind => {
        const {pick, steps, text} = await mounted(kind);
        pick('2026-09-28'); expect(steps[3].disabled).toBe(true); steps[3].click(); expect(text.getValue()).toBe('2026-09-28');
        pick('2026-09-20'); expect(steps[3].disabled).toBe(false); steps[3].click(); expect(text.getValue()).toBe('2026-09-27');
        pick('2026-09-03'); expect(steps[0].disabled).toBe(true);
        pick('2026-09-08'); expect(steps[0].disabled).toBe(false); steps[0].click(); expect(text.getValue()).toBe('2026-09-01');
    });
    it.each(['movie', 'book'] as const)('%s keeps the shared today cap in the current month', async kind => {
        const {pick, steps, text} = await mounted(kind, '2026-11');
        pick('2026-11-06'); expect(steps[3].disabled).toBe(false); steps[3].click();
        expect(text.getValue()).toBe('2026-11-09'); expect(steps[2].disabled).toBe(true); expect(steps[3].disabled).toBe(true);
    });
    it.each(['movie', 'book'] as const)('%s preserves month bounds after controller refresh and re-enabling', async kind => {
        const {pick, steps, controller} = await mounted(kind);
        pick('2026-09-28'); controller.refresh(); expect(steps[3].disabled).toBe(true);
        controller.setDisabled(true); expect(steps.every(b => b.disabled)).toBe(true);
        controller.setDisabled(false); expect(steps[3].disabled).toBe(true); expect(steps[0].disabled).toBe(false);
    });
    it.each(['movie', 'book'] as const)('%s keeps both forward steps disabled for a manually entered future date', async kind => {
        const {pick, steps, text, controller} = await mounted(kind, '2026-11');
        pick('2026-11-10'); controller.refresh();
        expect(text.inputEl.value).toBe('2026-11-10'); expect(text.inputEl.validity.rangeOverflow).toBe(true);
        expect(steps[2].disabled).toBe(true); expect(steps[3].disabled).toBe(true);
        steps[2].click(); steps[3].click(); expect(text.getValue()).toBe('2026-11-10');
    });
    it.each(['movie', 'book'] as const)('%s keeps every control disabled through refresh and native events until explicitly re-enabled', async kind => {
        const {pick, controller, buttons, text, setting, steps} = await mounted(kind, '2026-11');
        pick('2026-11-06'); controller.setDisabled(true); controller.refresh();
        expect(buttons.every(b => b.disabled)).toBe(true);
        pick('2026-11-05'); expect(buttons.every(b => b.disabled)).toBe(true);
        text.inputEl.dispatchEvent(new Event('change')); expect(buttons.every(b => b.disabled)).toBe(true);
        setting.settingEl.dispatchEvent(new Event('click')); expect(buttons.every(b => b.disabled)).toBe(true);
        controller.setDisabled(false); expect(steps[3].disabled).toBe(false);
    });
});
