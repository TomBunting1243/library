import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import type {App} from 'obsidian';
import {writeQuickNote} from '../src/quick-note-text';
import {QuickNoteModal} from '../src/quick-note-modal';
import {ProductionEditCancelledError} from '../src/production-edits';
import {createMockApp, installObsidianDom} from './obsidian-mock';

// Simulate the native shell and scope. The modal, controls and recovery handlers are real.
vi.mock('obsidian', async load => {
    const api = await load<typeof import('obsidian')>();
    class Modal {
        containerEl = document.createElement('div');
        modalEl = this.containerEl.createDiv({cls: 'modal'});
        titleEl = this.modalEl.createEl('h2');
        contentEl = this.modalEl.createDiv({cls: 'modal-content'});
        scope = {register: (mods: string[], key: string, run: (event: KeyboardEvent) => void) => {
            this.modalEl.addEventListener('keydown', event => {
                if (event.key === key && event.metaKey === mods.includes('Mod')) run(event);
            });
        }};
        constructor(public app: App) {
            this.modalEl.createEl('button', {cls: 'modal-close-button'}).onclick = () => this.close();
            this.modalEl.addEventListener('keydown', event => {if (event.key === 'Escape') this.close();});
        }
        setTitle(title: string) {this.titleEl.textContent = title;}
        open() {document.body.append(this.containerEl); this.onOpen();}
        close() {this.onClose(); this.containerEl.remove();}
        onOpen() {}
        onClose() {}
    }
    return {...api, Modal};
});

const draft = '  Café ✨\n\n[[Signal]]  \n';
const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const writeText = vi.fn<(text: string) => Promise<void>>();
beforeEach(() => {
    installObsidianDom();
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
});
afterEach(() => {
    document.body.replaceChildren();
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else Reflect.deleteProperty(navigator, 'clipboard');
});

type Commit = (text: string, visible: () => boolean) => Promise<unknown>;
function mount(commit = vi.fn<Commit>().mockRejectedValue(Error('Changed')), text = draft) {
    const modal = new QuickNoteModal(createMockApp().app, 'Signal', 'Original', commit);
    modal.open();
    const area = modal.contentEl.querySelector('textarea')!;
    area.value = text;
    area.dispatchEvent(new Event('input', {bubbles: true}));
    const key = (key: string) => area.dispatchEvent(new KeyboardEvent('keydown', {key, metaKey: key === 'Enter', bubbles: true, cancelable: true}));
    const button = (name: string) => [...modal.modalEl.querySelectorAll('button')].find(el => el.textContent === name);
    const status = () => modal.contentEl.querySelector<HTMLElement>('[role="status"]');
    button('Save')!.click();
    return {modal, area, key, commit, button, status};
}

it('names the field and offers keyboard-reachable recovery without retrying the stale save', async () => {
    const h = mount();
    await vi.waitFor(() => expect(h.button('Copy draft')).toBeDefined());
    expect(h.area.getAttribute('aria-label')).toBe('Quick note');
    expect(h.area.value).toBe(draft);
    expect(h.area.readOnly).toBe(true);
    expect(h.button('Save')).toBeUndefined();
    expect(h.status()?.textContent).toMatch(/reopen/i);
    expect(h.area.getAttribute('aria-describedby')).toBe(h.status()!.id);
    expect(h.status()!.id).toBeTruthy();
    expect(document.activeElement).toBe(h.area);
    for (const name of ['Copy draft', 'Discard draft']) {
        expect(h.button(name)!.tabIndex).toBe(0);
        expect(h.button(name)!.disabled).toBe(false);
    }
    h.key('Enter');
    h.key('Escape');
    h.modal.modalEl.querySelector<HTMLButtonElement>('.modal-close-button')!.click();
    h.modal.close();
    expect(h.modal.modalEl.hasAttribute('data-sheet-swipe-ignore')).toBe(true);
    expect(h.area.isConnected).toBe(true);
    expect(h.area.value).toBe(draft);
    expect(writeText).not.toHaveBeenCalled();
    h.button('Discard draft')!.click();
    expect(h.area.isConnected).toBe(false);
    expect(h.commit).toHaveBeenCalledExactlyOnceWith(draft, expect.any(Function));
    expect(writeText).not.toHaveBeenCalled();
});

it('keeps the exact draft through a pending Copy and permits dismissal after success', async () => {
    let release!: () => void;
    writeText.mockReturnValueOnce(new Promise<void>(resolve => {release = resolve;}));
    const h = mount();
    await vi.waitFor(() => expect(h.button('Copy draft')).toBeDefined());
    h.button('Copy draft')!.click();
    h.key('Escape');
    expect(h.area.isConnected).toBe(true);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(draft);
    release();
    await vi.waitFor(() => expect(h.status()?.textContent).toMatch(/copied/i));
    expect(h.area.isConnected).toBe(true);
    expect(h.area.value).toBe(draft);
    h.key('Enter');
    h.key('Escape');
    expect(h.area.isConnected).toBe(false);
    expect(h.commit).toHaveBeenCalledOnce();
});

it.each(['denied', 'missing', 'throws'])('selects the draft and explains manual copy and retry when clipboard %s', async fault => {
    if (fault === 'missing') Object.defineProperty(navigator, 'clipboard', {value: undefined, configurable: true});
    if (fault === 'denied') writeText.mockRejectedValueOnce(Error('Permission denied'));
    if (fault === 'throws') writeText.mockImplementationOnce(() => {throw Error('Unavailable');});
    const h = mount();
    await vi.waitFor(() => expect(h.button('Copy draft')).toBeDefined());
    h.button('Copy draft')!.click();
    await vi.waitFor(() => expect(h.status()?.textContent).toMatch(/selected/i));
    expect(h.status()?.textContent).toMatch(/copy/i);
    expect(h.status()?.textContent).toMatch(/reopen/i);
    expect(document.activeElement).toBe(h.area);
    expect([h.area.selectionStart, h.area.selectionEnd]).toEqual([0, draft.length]);
    h.key('Escape');
    expect(h.area.isConnected).toBe(true);
    expect(h.area.value).toBe(draft);
    expect(h.button('Copy draft')!.disabled).toBe(false);
    h.modal.dispose();
    expect(h.area.isConnected).toBe(false);
    expect(h.commit).toHaveBeenCalledOnce();
});

it('blocks pending-save dismissal but permits teardown without resurrecting recovery', async () => {
    let reject!: (error: Error) => void;
    const h = mount(vi.fn<Commit>(() => new Promise<unknown>((_, fail) => {reject = fail;})));
    const visible = h.commit.mock.calls[0][1];
    h.key('Escape');
    expect(visible()).toBe(true);
    expect(document.querySelector('.library-confirm-sheet')).toBeNull();
    h.modal.dispose();
    expect(visible()).toBe(false);
    reject(new ProductionEditCancelledError());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(h.status()).toBeNull();
    expect(h.area.isConnected).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
});

it.each(['Copy draft', 'Discard draft'])('recovers a synchronous Book heading refusal via %s', async action => {
    const before = '---\nType: book\n---\n## Review\nKeep this.\n';
    const heading = '## Section';
    // Planning runs immediately and can throw before the scoped commit returns its promise.
    const h = mount(vi.fn<Commit>(value => Promise.resolve(writeQuickNote(before, value))), heading);
    expect(h.commit.mock.results[0].type).toBe('throw');
    await vi.waitFor(() => expect(h.button(action)).toBeDefined());
    h.key('Escape');
    h.key('Enter');
    expect(h.area.isConnected).toBe(true);
    expect(h.area.value).toBe(heading);
    expect(h.status()?.textContent).toMatch(/reopen/i);
    h.button(action)!.click();
    if (action === 'Copy draft') {
        expect(writeText).toHaveBeenCalledExactlyOnceWith(heading);
        await vi.waitFor(() => expect(h.button('Close')).toBeDefined());
        h.button('Close')!.click();
    } else expect(writeText).not.toHaveBeenCalled();
    expect(h.area.isConnected).toBe(false);
    expect(h.commit).toHaveBeenCalledOnce();
});

it.each([false,true])('keeps one prompt and restores the exact draft and selection (mobile %s)', async mobile => {
    document.body.classList.toggle('is-mobile', mobile);
    const commit = vi.fn<Commit>().mockResolvedValue(undefined);
    const modal = new QuickNoteModal(createMockApp().app, 'Signal', 'Original', commit);
    try {
        modal.open();
        const area = modal.contentEl.querySelector('textarea')!;
        area.value = draft;
        area.dispatchEvent(new Event('input', {bubbles:true}));
        area.focus();
        area.setSelectionRange(2, 7, 'backward');
        area.scrollTop = 19;
        modal.contentEl.scrollTop = 33;
        const close = modal.modalEl.querySelector<HTMLButtonElement>('.modal-close-button')!;
        const prompt = () => document.querySelector<HTMLElement>('.library-confirm-sheet')!;
        close.click();
        modal.close();
        await Promise.resolve();
        expect(document.querySelectorAll('.library-confirm-sheet')).toHaveLength(1);
        expect(prompt().querySelector('p')?.textContent).toBe('This Quick note has unsaved changes.');
        expect(document.activeElement?.textContent).toBe('Keep editing');
        area.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', metaKey:true, bubbles:true}));
        expect(commit).not.toHaveBeenCalled();
        prompt().dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
        await vi.waitFor(() => expect(document.activeElement).toBe(area));
        expect([area.value, area.selectionStart, area.selectionEnd, area.selectionDirection, area.scrollTop, modal.contentEl.scrollTop])
            .toEqual([draft, 2, 7, 'backward', 19, 33]);
        close.click();
        prompt().querySelector<HTMLButtonElement>('.modal-button-container button')!.click();
        await Promise.resolve();
        expect(area.isConnected).toBe(true);
        modal.modalEl.querySelector<HTMLButtonElement>('.mod-cta')!.click();
        await vi.waitFor(() => expect(area.isConnected).toBe(false));
        expect(commit).toHaveBeenCalledExactlyOnceWith(draft, expect.any(Function));
        expect(prompt()).toBeNull();
    } finally {modal.dispose(); document.body.classList.remove('is-mobile');}
});

it.each(['', 'Original'])('guards a cleared field but allows a reverted field to close (%j)', async text => {
    const commit = vi.fn<Commit>();
    const modal = new QuickNoteModal(createMockApp().app, 'Signal', 'Original', commit);
    modal.open();
    const area = modal.contentEl.querySelector('textarea')!;
    for (const value of [draft, text]) {
        area.value = value;
        area.dispatchEvent(new Event('input', {bubbles:true}));
    }
    modal.close();
    expect(area.isConnected).toBe(text !== 'Original');
    if (!text) {
        document.querySelector<HTMLButtonElement>('.library-confirm-sheet button.mod-warning')!.click();
        await Promise.resolve();
    }
    expect(area.isConnected).toBe(false);
    expect(commit).not.toHaveBeenCalled();
});

it('explains an editor conflict while preserving the draft for copying', async () => {
    const message = 'This note has unsaved changes in another editor. Save or discard them there, then try again.';
    const h = mount(vi.fn<Commit>().mockRejectedValue(Error(message)));
    await vi.waitFor(() => expect(h.button('Copy draft')).toBeDefined());
    expect(h.status()?.textContent).toBe(message);
    expect(h.area.value).toBe(draft);
    h.button('Copy draft')!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(draft));
});
