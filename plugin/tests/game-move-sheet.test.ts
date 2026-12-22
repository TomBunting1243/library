import {bindWishlist} from '../src/wishlist';
import {afterEach, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import moment from 'moment';
import {finishSheet} from '../src/finish-sheet';
import {openGameSheet} from '../src/game-sheets';
import {createMockApp, installObsidianDom} from './obsidian-mock';
vi.mock('obsidian', async load => {
    const api = await load<typeof import('obsidian')>();
    class Modal {
        containerEl = document.createElement('div');
        modalEl = this.containerEl.createDiv({cls: 'modal'});
        contentEl = this.modalEl.createDiv({cls: 'modal-content'});
        constructor(public app: obsidian.App) {
            this.modalEl.createEl('button', {cls: 'modal-close-button'}).onclick = () => this.close();
        }
        setTitle(title: string) {this.modalEl.createDiv({cls: 'modal-title', text: title});}
        open() {document.body.append(this.containerEl); this.onOpen();}
        close() {this.onClose(); this.containerEl.remove();}
        onOpen() {}
        onClose() {}
    }
    class SettingGroup {
        constructor(private readonly host: HTMLElement) {}
        addSetting(build: (row: obsidian.Setting) => void) {
            const settingEl = this.host.createDiv();
            const components: unknown[] = [];
            Object.assign(settingEl, {toggle: (on: boolean) => {settingEl.hidden = !on;}});
            build({
                settingEl, components,
                setName(name: string) {settingEl.dataset.field = name; return this;},
                setClass(cls: string) {settingEl.addClass(cls); return this;},
                addText(make: (field: obsidian.TextComponent) => void) {
                    const field = new api.TextComponent(settingEl);
                    // Obsidian's onChanged notifies the same listener after a quick date sets the value.
                    make(Object.assign(field, {onChanged: () => field.inputEl.dispatchEvent(new Event('input'))}));
                    return this;
                },
                addTextArea(make: (field: obsidian.TextAreaComponent) => void) {make(new api.TextAreaComponent(settingEl)); return this;},
            } as unknown as obsidian.Setting);
        }
    }
    return {...api, Modal, SettingGroup};
});

afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

function openMove(moveTo: string, playthrough?: number, started = '2026-02-25') {
    installObsidianDom();
    const today = '2026-03-05';
    vi.stubGlobal('moment', () => moment(today));
    const {app} = createMockApp();
    const release = bindWishlist(app, () => moveTo === 'Wishlist');
    return openGameSheet(app, finishSheet, {}, {} as obsidian.TFile, 'abandon', today, {
        moveTo, playthrough, started, finishFrom: '2026-03-01', frontmatter: {Title: 'Signal', Rating: 'A'},
    }).finally(release);
}

it.each(['Queue', 'Backlog', 'Wishlist', 'Index'])('confirms only %s and keeps the stop notes', async moveTo => {
    const pending = openMove(moveTo, 2);
    const root = document.body;
    expect(root.querySelector('.modal-title')?.textContent).toBe(`Move to ${moveTo}?`);
    expect(root.querySelector('.library-finish-meta')?.textContent).toBe('Playthrough 2 will end and stay in your history as Abandoned. Your hours and notes will be kept.');
    expect(root.querySelector('select')).toBeNull();
    expect(root.textContent).not.toMatch(/Discard|Then/);
    const primary = root.querySelector<HTMLButtonElement>('button.mod-cta')!;
    expect(primary.textContent).toBe('End and move');
    const date = root.querySelector<HTMLInputElement>('[data-field="Stopped"] input')!;
    for (const value of ['2026-02-24', '2026-02-30', '2026-02-28', '2026-03-06', '2026-03-03']) {
        date.value = value;
        date.dispatchEvent(new Event('input'));
        expect(primary.disabled).toBe(value !== '2026-03-03');
    }
    const notes = root.querySelector('textarea')!;
    notes.value = 'Paused here';
    notes.dispatchEvent(new Event('input'));
    primary.click();
    expect(await pending).toEqual({mode: 'abandon', nextStatus: moveTo, date: '2026-03-03', notes: notes.value});
});

it.each(['Queue', 'Completed'])('can close without moving to %s', async destination => {
    const pending = openMove(destination);
    expect(document.querySelector('.modal-title')?.textContent).toBe(destination === 'Queue' ? 'Move to Queue?' : 'Abandon playthrough');
    if (destination === 'Queue') expect(document.body.textContent).toContain('Playthrough will end');
    document.querySelector<HTMLButtonElement>('.modal-close-button')!.click();
    expect(await pending).toBeNull();
});

it('uses the latest session even without a start day and permits stopping that day', async () => {
    const pending = openMove('Index', 1, '');
    const date = document.querySelector<HTMLInputElement>('input[type=date]')!;
    const primary = document.querySelector<HTMLButtonElement>('button.mod-cta')!;
    expect(date.min).toBe('2026-03-01');
    expect(date.value).toBe('2026-03-05');
    expect(document.querySelector('select')).toBeNull();
    date.value = '2026-02-28';
    date.dispatchEvent(new Event('input'));
    expect(primary.disabled).toBe(true);
    expect(document.body.textContent).toContain('You played on 2026-03-01. Choose that day or a later date.');
    date.value = '2026-03-01';
    date.dispatchEvent(new Event('input'));
    expect(primary.disabled).toBe(false);
    primary.click();
    expect(await pending).toMatchObject({mode: 'abandon', nextStatus: 'Index', date: '2026-03-01'});
});

it('places Cancel before the primary action and closes a clean draft', async () => {
    const pending = openMove('Backlog');
    const buttons = document.querySelectorAll<HTMLButtonElement>('.library-game-move-actions button');
    expect([...buttons].map(button => button.textContent)).toEqual(['Cancel', 'End and move']);
    buttons[0].click();
    expect(await pending).toBeNull();
});

it('guards Cancel and restores the note and selection when editing continues', async () => {
    const pending = openMove('Queue');
    const notes = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Notes"]')!;
    notes.focus();
    notes.value = 'Still playing';
    notes.dispatchEvent(new Event('input'));
    notes.setSelectionRange(1, 4);
    const cancel = document.querySelector<HTMLButtonElement>('.library-game-move-actions button')!;
    cancel.focus();
    cancel.click();
    const keep = document.querySelector<HTMLButtonElement>('.library-confirm-sheet button:not(.mod-warning)')!;
    expect(keep.textContent).toBe('Keep editing');
    keep.click();
    await vi.waitFor(() => expect(document.activeElement).toBe(notes));
    expect(notes.value).toBe('Still playing');
    expect([notes.selectionStart, notes.selectionEnd]).toEqual([1, 4]);
    cancel.click();
    document.querySelector<HTMLButtonElement>('.library-confirm-sheet button.mod-warning')!.click();
    expect(await pending).toBeNull();
});

it.each(['abandon', 'session'] as const)('keeps an invalid %s draft editable until corrected', async mode => {
    installObsidianDom();
    const pending = mode === 'abandon' ? openMove('Queue')
        : openGameSheet(createMockApp().app, finishSheet, {}, {} as obsidian.TFile, mode, '2026-03-05', {frontmatter: {Title: 'Signal'}});
    const hours = document.querySelector<HTMLInputElement>('input[type=number]');
    if (hours) {
        hours.value = '1.5';
        hours.dispatchEvent(new Event('input'));
    }
    const notes = document.querySelector('textarea')!;
    const primary = document.querySelector<HTMLButtonElement>('button.mod-cta')!;
    const type = (value: string) => {
        notes.value = value;
        notes.dispatchEvent(new Event('input', {bubbles: true}));
    };
    notes.focus();
    type('## Thoughts\n\nMy notes');
    expect(primary.disabled).toBe(true);
    expect(document.body.textContent).toContain('Use ###');
    primary.click();
    document.querySelector<HTMLButtonElement>('.modal-close-button')!.click();
    const keep = document.querySelector<HTMLButtonElement>('.library-confirm-sheet button:not(.mod-warning)')!;
    expect(keep.textContent).toBe('Keep editing');
    keep.click();
    await vi.waitFor(() => expect(document.activeElement).toBe(notes));
    expect(notes.value).toBe('## Thoughts\n\nMy notes');
    type('### Thoughts\n\nMy notes');
    expect(document.body.textContent).not.toContain('Use ###');
    expect(primary.disabled).toBe(false);
    primary.click();
    expect(await pending).toMatchObject({mode, notes: '### Thoughts\n\nMy notes',
        ...mode === 'session' ? {hours: '1.5'} : {nextStatus: 'Queue'}});
});
