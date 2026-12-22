import {afterEach, expect, it, vi} from 'vitest';
import {Setting, TextComponent, type TFile} from 'obsidian';
import {createMockApp, installObsidianDom} from './obsidian-mock';
import {openBookFinishSheet, type BookFinishMode} from '../src/book-sheets';
import {bindFinishDateDefault} from '../src/finish-date-default';
import type {FinishApi, FinishSpec} from '../src/finish-sheet';
import {completionMonth} from '../src/completion-month';

vi.mock('../src/mobile-sheet', () => ({MobileModal: class {
    modalEl = document.createElement('div'); contentEl = this.modalEl.appendChild(document.createElement('div'));
    scope = {register: vi.fn()}; onOpen() {} onClose() {}
    open() {document.body.append(this.modalEl); this.onOpen();}
    close() {this.onClose(); this.modalEl.remove();}
}}));
installObsidianDom();
afterEach(() => {document.body.replaceChildren(); vi.useRealTimers();});
const today = '2026-11-09', release = '2026-10-02';
function mount(fields: Record<string, unknown>, mode: BookFinishMode = 'finish', month?: string, preferRelease = false) {
    vi.useFakeTimers({toFake: ['Date'], now: new Date(today + 'T12:00:00')});
    const h = createMockApp(), file = h.addFile('Book.md', '') as unknown as TFile;
    if (preferRelease) bindFinishDateDefault(h.app, () => 'release');
    let save!: () => void, close!: () => void;
    const result = openBookFinishSheet(h.app, {finishModal(owner, api, spec) {
        const {groups, onPrimary} = spec as FinishSpec, row = groups![0][0];
        save = onPrimary!; close = () => owner.close();
        const setting = new Setting(owner.contentEl), text = new TextComponent(setting.controlEl);
        text.inputEl.type = 'date';
        text.setValue(String(row.value)).onChange(v => row.onChange!(v as never, setting));
        Object.assign(text, {onChanged: () => text.inputEl.dispatchEvent(new Event('input'))});
        (api as FinishApi).quickDates!(setting, text, row.release);
        return {settings: {}, setPrimary: vi.fn(), destroy: vi.fn(), setError: vi.fn(), show: vi.fn()};
    }}, {}, file, today, {mode, frontmatter: {'Release Date': release, Rating: 'A', Favorite: true, ...fields}},
    month ? {completionMonth: completionMonth('book', month, month)!} : undefined);
    const input = document.querySelector('input')!;
    const preset = [...document.querySelectorAll<HTMLButtonElement>('.library-quick-date')].find(button => button.textContent === 'On release');
    return {input, preset, save, close, result};
}
it.each([undefined, '2026-10'])('offers a publication day while preserving the initial date for %s', async month => {
    const {input, preset, save, result} = mount({release_date_precision: 'day', Started: release}, 'finish', month, !!month);
    expect(input.value).toBe(month ? '' : today);
    expect(input.required).toBe(!!month);
    preset!.click();
    save();
    expect(await result).toEqual({date: release, grade: 'A', favorite: true});
});
it.each([
    {fields: {}, mode: 'finish', expected: release, offered: true},
    {fields: {'Date Started': '2026-10-03'}, mode: 'finish'},
    {fields: {release_date_precision: 'month'}, mode: 'finish'},
    {fields: {'Release Date': '2026-02-30'}, mode: 'finish'},
    {fields: {'Release Date': '2026-11-10'}, mode: 'finish'},
    {fields: {'Release Date': today}, mode: 'finish'},
    {fields: {'Date Completed': '2026-10-28'}, mode: 'edit', expected: '2026-10-28'},
    {fields: {}, mode: 'reread'},
    {fields: {}, mode: 'finish', month: '2026-09', expected: ''},
] as const)('checks release eligibility for $mode $fields', async scenario => {
    const {input, preset, close, result} = mount(scenario.fields, scenario.mode, 'month' in scenario ? scenario.month : undefined, true);
    expect(input.value).toBe('expected' in scenario ? scenario.expected : today);
    expect(Boolean(preset)).toBe('offered' in scenario);
    close();
    await expect(result).resolves.toBeNull();
});
