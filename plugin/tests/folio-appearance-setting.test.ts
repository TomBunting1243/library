import {afterEach, expect, it, vi} from 'vitest';
import {connectFolioAppearancePreference} from '../src/folio-appearance-preference';
import {mountFolioAppearanceSetting} from '../src/folio-appearance-setting';

vi.mock('obsidian', () => ({
    Setting: class {
        settingEl = document.createElement('div');
        controlEl = this.settingEl.appendChild(document.createElement('div'));
        constructor(parent: HTMLElement) {
            parent.append(this.settingEl);
            Object.assign(this.controlEl, {createSpan: ({attr}: {attr: Record<string, string>}) => {
                const span = this.controlEl.appendChild(parent.ownerDocument.createElement('span'));
                for (const [name, value] of Object.entries(attr)) span.setAttribute(name, value);
                return span;
            }});
        }
        setName(name: string) { this.settingEl.append(name); return this; }
        setDesc(desc: string) { this.settingEl.append(desc); return this; }
        addDropdown(build: (control: unknown) => void) {
            const selectEl = this.controlEl.appendChild(document.createElement('select'));
            const control = {
                selectEl,
                addOption(value: string, title: string) { selectEl.add(new Option(title, value)); return control; },
                setValue(value: string) { selectEl.value = value; return control; },
            };
            build(control);
            return this;
        }
        addButton(build: (control: unknown) => void) {
            const buttonEl = this.controlEl.appendChild(document.createElement('button'));
            build({buttonEl, setButtonText(text: string) { buttonEl.textContent = text; }});
            return this;
        }
    },
}));

const cleanups: Array<() => void> = [];
afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
    document.body.replaceChildren();
});

function fixture() {
    let stored: unknown = 'apple';
    const app = {
        loadLocalStorage: () => stored,
        saveLocalStorage: vi.fn((_key: string, value: unknown) => { stored = value; }),
    };
    const preference = connectFolioAppearancePreference(app, 'jack-library');
    const peer = connectFolioAppearancePreference(app, 'folio-views');
    const parent = document.body.appendChild(document.createElement('section'));
    const release = mountFolioAppearanceSetting(parent, preference);
    cleanups.push(preference.dispose, peer.dispose, release);
    const select = parent.querySelector('select')!;
    const retry = parent.querySelector('button')!;
    const status = parent.querySelector('[role=status]')!;
    return {app, preference, peer, parent, release, select, retry, status, change(value: string) {
        select.value = value;
        select.dispatchEvent(new Event('change', {bubbles: true}));
    }};
}

it('mounts the named native control and syncs foreign choices without replacing it or saving again', () => {
    const f = fixture();
    expect(f.parent.textContent).toContain('This choice applies to Folio and Library in this vault on this device.');
    expect(f.select.getAttribute('aria-label')).toBe('Folio appearance');
    expect([...f.select.options].map(option => option.text)).toEqual(['Apple', 'Obsidian']);
    expect(f.select.value).toBe('apple');
    expect(f.app.saveLocalStorage).not.toHaveBeenCalled();
    f.select.focus();
    f.peer.choose('obsidian');
    expect(f.select.value).toBe('obsidian');
    expect(f.parent.querySelector('select')).toBe(f.select);
    expect(document.activeElement).toBe(f.select);
    expect(f.app.saveLocalStorage).toHaveBeenCalledTimes(1);
    f.change('apple');
    expect(f.peer.current()).toBe('apple');
    expect(f.app.saveLocalStorage.mock.calls.at(-1)).toEqual(['folio.appearance.v1', 'apple']);
});

it('keeps the failed look selected and clears the polite status after retry succeeds', () => {
    const f = fixture();
    f.app.saveLocalStorage.mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
    f.change('obsidian');
    expect(f.peer.current()).toBe('obsidian');
    expect(f.select.value).toBe('obsidian');
    expect(f.status.getAttribute('aria-live')).toBe('polite');
    expect(f.status.textContent).toBe('Applied for this session. Couldn’t confirm it was saved on this device.');
    expect(f.retry.textContent).toBe('Try again');
    expect(f.retry.hidden).toBe(false);
    f.retry.focus();
    f.retry.click();
    expect(document.activeElement).toBe(f.select);
    expect(f.app.saveLocalStorage.mock.calls).toEqual(Array(2).fill(['folio.appearance.v1', 'obsidian']));
    expect(f.status.textContent).toBe('');
    expect(f.retry.hidden).toBe(true);
});

it('drops a stale retry on foreign change and tears down only the row', () => {
    const f = fixture();
    f.app.saveLocalStorage.mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
    f.change('obsidian');
    f.retry.focus();
    f.peer.choose('apple');
    expect(document.activeElement).toBe(f.select);
    expect(f.select.value).toBe('apple');
    expect(f.retry.hidden).toBe(true);
    f.retry.click();
    expect(f.app.saveLocalStorage).toHaveBeenCalledTimes(2);

    f.release();
    f.release();
    expect(f.parent.children).toHaveLength(0);
    f.change('obsidian');
    f.retry.click();
    expect(f.app.saveLocalStorage).toHaveBeenCalledTimes(2);
    expect(f.preference.choose('obsidian')).toEqual({persisted: true});
    expect(f.peer.current()).toBe('obsidian');
    f.select.value = 'apple';
    f.peer.choose('apple');
    f.peer.choose('obsidian');
    expect(f.select.value).toBe('apple');
});
