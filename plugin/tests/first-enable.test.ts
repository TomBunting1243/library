import type {App} from 'obsidian';
import {afterEach, expect, it, vi} from 'vitest';
import {enableDocument} from '../src/first-enable';

afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

function popout() {
    vi.stubGlobal('activeDocument', document);
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const modalEl = doc.createElement('div'), tab = doc.createElement('div');
    doc.body.append(modalEl);
    modalEl.append(tab);
    const setting = {activeTab: {containerEl: tab}, modalEl, containerEl: document.createElement('div')};
    const app = {setting, workspace: {containerEl: document.body}} as unknown as App;
    return {app, doc, setting, tab, modalEl};
}

it('uses the connected Settings tab when the main Settings container is detached and activeDocument still points at the workspace', () => {
    const {app, doc, setting} = popout();
    expect(setting.containerEl.isConnected).toBe(false);
    expect(enableDocument(app) === doc).toBe(true);
});

it('prefers the current tab over the outer containers and falls back to the modal when the tab detaches', () => {
    const {app, doc, setting, tab, modalEl} = popout();
    document.body.append(setting.containerEl);
    doc.body.append(tab);
    document.body.append(modalEl);
    expect(enableDocument(app) === doc).toBe(true);
    tab.remove();
    doc.body.append(modalEl);
    expect(enableDocument(app) === doc).toBe(true);
    modalEl.remove();
    expect(enableDocument(app) === document).toBe(true);
});

it('ignores a closed Settings window even if its tab and modal remain connected', () => {
    const {app, doc} = popout();
    Object.defineProperty(doc.defaultView!, 'closed', {configurable: true, value: true});
    expect(enableDocument(app) === document).toBe(true);
});

it('falls back to the workspace when Settings and the active window have closed', () => {
    const {app, doc, modalEl} = popout();
    modalEl.remove();
    vi.stubGlobal('activeDocument', doc);
    Object.defineProperty(doc.defaultView!, 'closed', {configurable: true, value: true});
    expect(enableDocument(app) === document).toBe(true);
});

it.each(['hidden', 'aria-hidden', 'display', 'visibility'])('ignores hidden Settings controls including a hidden ancestor (%s)', kind => {
    const {app, doc, modalEl} = popout();
    const parent = doc.createElement('div');
    doc.body.append(parent);
    parent.append(modalEl);
    if (kind === 'display') parent.style.display = 'none';
    else if (kind === 'visibility') parent.style.visibility = 'hidden';
    else parent.setAttribute(kind, 'true');
    expect(enableDocument(app) === document).toBe(true);
});
