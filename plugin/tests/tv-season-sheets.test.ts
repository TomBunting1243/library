import {afterEach, describe, expect, it, vi} from 'vitest';
import {DropdownComponent, Setting, TextComponent, type App} from 'obsidian';
import {installObsidianDom} from './obsidian-mock';
import {seasonDateError, SeasonWatchedSheet, TvDatesSheet} from '../src/tv-season-sheets';

vi.mock('../src/mobile-sheet', () => {
    class Modal {
        modalEl = document.createElement('div'); contentEl = this.modalEl.appendChild(document.createElement('div'));
        scope = {register: (mods: string[], key: string, run: (event: KeyboardEvent) => unknown) => {
            if (!mods.length) this.modalEl.addEventListener('keydown', event => {
                if (event.key === key && run(event) === false) event.preventDefault();
            }, true);
        }};
        setTitle() {} close() {}
    }
    return {MobileModal: Modal, MobileFuzzySuggestModal: Modal};
});
installObsidianDom();

// Synthetic key events have no browser default activation in the test DOM.
function pressReturn(control: HTMLElement) {
    control.focus();
    const key = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true});
    if (control.dispatchEvent(key) && control instanceof HTMLButtonElement) control.click();
}
afterEach(() => {document.body.replaceChildren(); vi.restoreAllMocks();});
describe('TV season quick-date fields', () => {
    it('formats the minimum finish day while comparing stored ISO dates inclusively', () => {
        const error = (finished: string) => seasonDateError({started: '', finished}, '2026-12-02', '2026-12-03');
        expect(error('2026-12-01')).toBe('Choose 2 Dec 2026 or later to include all remaining aired episodes.');
        expect(error('2026-12-02')).toBe('');
    });
    it.each([SeasonWatchedSheet, TvDatesSheet])('%s leaves Return to the focused control', Sheet => {
        vi.spyOn(Setting.prototype, 'addText').mockImplementation(function (this: Setting, build) {
            build(new TextComponent(this.controlEl) as never); return this;
        });
        vi.spyOn(Setting.prototype, 'addDropdown').mockImplementation(function (this: Setting, build) {
            build(new DropdownComponent(this.controlEl) as never); return this;
        });
        const save = vi.fn(async () => {});
        const open = () => {
            const sheet = new Sheet({} as App, {itemTitle: 'Season', subtitle: '', latest: '', remaining: 1,
                value: {started: '', finished: '2025-01-01', grade: ''}, save});
            sheet.onOpen(); document.body.append(sheet.modalEl);
            return sheet;
        };
        const sheet = open();
        const dates = sheet.contentEl.querySelectorAll<HTMLInputElement>('input[type=date]');
        expect(dates).toHaveLength(2);
        for (const date of dates) pressReturn(date);
        expect(save).not.toHaveBeenCalled();
        if (sheet instanceof SeasonWatchedSheet) {
            pressReturn(sheet.contentEl.querySelector('select')!);
            expect(save).not.toHaveBeenCalled();
            const cancel = sheet.contentEl.querySelector<HTMLButtonElement>('.library-finish-actions button:not(.mod-cta)')!;
            const close = vi.spyOn(sheet, 'close');
            pressReturn(cancel);
            expect(save).not.toHaveBeenCalled();
            expect(close).toHaveBeenCalledTimes(1);
            sheet.modalEl.remove();
        }
        const primary = (sheet instanceof SeasonWatchedSheet ? open() : sheet).contentEl.querySelector<HTMLButtonElement>('.mod-cta')!;
        expect(primary.textContent).toBe(Sheet === SeasonWatchedSheet ? 'Mark watched' : 'Save');
        pressReturn(primary);
        expect(save).toHaveBeenCalledTimes(1);
    });
    it.each([SeasonWatchedSheet, TvDatesSheet])('%s attaches rows to Started and Finished and saves a picked day', async Sheet => {
        vi.spyOn(Setting.prototype, 'addText').mockImplementation(function (this: Setting, build) {
            const text = new TextComponent(this.controlEl);
            Object.assign(text, {onChanged: () => text.inputEl.dispatchEvent(new Event('input'))});
            build(text as never); return this;
        });
        const save = vi.fn(async () => {});
        const sheet = new Sheet({} as App, {itemTitle: 'Season', subtitle: '', latest: '', remaining: 0, value: {started: '', finished: '', grade: ''}, save});
        sheet.onOpen(); document.body.append(sheet.modalEl);
        const rows = [...sheet.contentEl.querySelectorAll<HTMLElement>('.has-quick-dates')];
        expect(rows).toHaveLength(2);
        expect(rows.every(row => row.querySelectorAll('.library-quick-step').length === 4)).toBe(true);
        const finished = rows[1];
        [...finished.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Yesterday')!.click();
        const day = new Date(); day.setDate(day.getDate() - 1);
        const yesterday = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
        expect(finished.querySelector('input')!.value).toBe(yesterday);
        expect(save).not.toHaveBeenCalled();
        sheet.contentEl.querySelector<HTMLButtonElement>('.mod-cta')!.click();
        await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
        expect(save.mock.calls[0]).toEqual([expect.objectContaining({finished: yesterday, started: ''})]);
    });
});
