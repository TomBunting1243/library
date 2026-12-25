import * as feedback from '../src/save-feedback';
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import {createBundledAddServices} from '../src/bundled-add-media';
import {connectFolioAppearance} from '../src/folio-appearance';
import {createMockApp, installObsidianDom} from './obsidian-mock';

const attr = 'data-folio-appearance';
const cleanups: Array<() => void> = [];
afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
    document.body.replaceChildren();
    vi.useRealTimers();
});

// The native Notice shell is simulated. The service, queue, actions and appearance connection are real.
function fixture() {
    installObsidianDom();
    const fragment = Object.getOwnPropertyDescriptor(DocumentFragment.prototype, 'createDiv');
    Object.defineProperty(DocumentFragment.prototype, 'createDiv', {value: HTMLElement.prototype.createDiv, configurable: true});
    cleanups.push(() => {
        if (fragment) Object.defineProperty(DocumentFragment.prototype, 'createDiv', fragment);
        else Reflect.deleteProperty(DocumentFragment.prototype, 'createDiv');
    });
    const stack = document.body.createDiv();
    const m = createMockApp();
    Object.assign(m.raw.metadataCache, {on: m.raw.vault.on, offref: m.raw.vault.offref});
    const look = connectFolioAppearance(m.app, 'jack-library', 'apple');
    const released = vi.fn();
    const bind = vi.fn((root: HTMLElement) => {
        const release = look.bind(root);
        return () => {released(root); release();};
    });
    class Notice {
        containerEl = stack.createDiv({cls: 'notice'});
        messageEl = this.containerEl.createDiv({cls: 'notice-message'});
        constructor(content: string | DocumentFragment, duration: number) {
            this.messageEl.append(content);
            if (vi.isFakeTimers() && duration > 0) window.setTimeout(() => this.hide(), duration);
        }
        hide() {this.containerEl.remove();}
    }
    const service = createBundledAddServices(m.app, {...obsidian, Notice} as unknown as typeof obsidian, bind);
    cleanups.push(() => {service.dispose(); look.dispose();});
    const row = () => stack.querySelector<HTMLElement>('.jp-toast')!;
    const press = (text: string) => {
        const button = [...row().querySelectorAll('button')].find(item => item.textContent === text);
        expect(button, text).toBeDefined();
        button!.click();
    };
    return {service, look, released, bind, stack, row, press, addFile: m.addFile, file: m.addFile('Catalog/One.md', 'One')};
}

describe('interactive Add queue completion feedback', () => {
    async function complete(mode: string) {
        const pulse = vi.spyOn(feedback, 'pulseSavedReceipt').mockImplementation(() => {});
        cleanups.push(() => pulse.mockRestore());
        const f = fixture(), host = document.body.createDiv(), target = host.createEl('button', {cls: 'jp-link', text: '1 added'});
        const other = document.body.createDiv().createEl('button', {cls: 'jp-link', text: '1 added'});
        const sheet = {modalEl: host, retired: false, savedReceiptTarget: vi.fn(() => mode === 'no count' ? undefined : mode === 'foreign target' ? other : target)};
        if (mode === 'hidden') host.hidden = true;
        if (mode === 'display none') target.style.display = 'none';
        if (mode === 'inert') host.setAttribute('inert', '');
        let release!: () => void;
        const permission = new Promise<void>(resolve => {release = resolve;});
        const noSheet = mode.startsWith('native');
        f.service.queue.enqueue({addedTo: noSheet ? undefined : sheet, label: 'Adding', title: 'One',
            pulseReceipt: noSheet && mode !== 'native unmarked' ? () => mode === 'native' : undefined,
            expectedSaves: mode === 'missing entry' ? 2 : 1, silent: mode === 'handoff',
            run: async () => {
                await permission;
                if (mode === 'lost acknowledgement') throw Error('lost acknowledgement');
                return {
                    files: mode === 'zero' ? [] : mode === 'wrong file' ? [{path: f.file.path}] : [f.file],
                    savedKind: mode === 'unmarked' ? undefined : 'add',
                    failures: mode === 'failed batch' ? [{message: 'one row failed'}] : [],
                    hasPartialWrites: mode === 'uncertain', undo: async () => {},
                };
            }, done() {
                if (mode === 'return') {sheet.retired = true; host.remove();}
            },
        });
        expect(pulse).not.toHaveBeenCalled();
        if (mode === 'cancel') {sheet.retired = true; host.remove();}
        if (mode === 'unload') f.service.dispose();
        release();
        await vi.waitFor(() => expect(f.service.queue.status().running).toBeNull());
        expect(pulse.mock.calls.some(([el]) => el === other)).toBe(false);
        return {pulse, target, row: f.row()};
    }
    it('pulses the exact existing count in the live initiating picker', async () => {
        const {pulse, target} = await complete('success');
        expect(pulse).toHaveBeenCalledTimes(1);
        expect(pulse.mock.calls[0][0]).toBe(target);
        expect(pulse.mock.calls[0][1]).toBe('add');
    });
    it('allows only an opted-in live native receipt when the operation has no sheet', async () => {
        const {pulse, row} = await complete('native');
        expect(pulse).toHaveBeenCalledExactlyOnceWith(row.firstElementChild, 'add');
    });
    it.each(['complete', 'failure', 'mixed', 'reversed'])('celebrates a multi-Movie action once, and only for a complete group · %s', async mode => {
        const pulse = vi.spyOn(feedback, 'pulseSavedReceipt').mockImplementation(() => {});
        cleanups.push(() => pulse.mockRestore());
        const f = fixture(), group = {expected: 2, files: []}, host = document.body.createDiv();
        const target = host.createEl('button', {cls: 'jp-link', text: '2 added'});
        const sheet = {modalEl: host, savedReceiptTarget: () => target};
        const other = f.addFile('Catalog/Two.md', 'Two');
        const job = {addedTo: sheet, label: 'Movie', feedbackGroup: group, expectedSaves: 1};
        for (const [i, file] of [f.file, other].entries()) {
            f.service.queue.enqueue({...job, run: () => ({files: [file], savedKind: i && mode === 'mixed' ? 'log' : 'add',
                undo: async () => {}, failures: i && mode === 'failure' ? [{message: 'unconfirmed'}] : []})});
            await vi.waitFor(() => expect(f.service.queue.status().running).toBeNull());
            if (mode === 'reversed' && i === 0) f.press('Undo');
            expect(pulse).toHaveBeenCalledTimes(i && mode === 'complete' ? 1 : 0);
        }
    });
    it.each(['cancel', 'return', 'unload', 'handoff', 'zero', 'wrong file', 'unmarked', 'missing entry',
        'failed batch', 'uncertain', 'lost acknowledgement', 'no count', 'hidden', 'inert',
        'native unmarked', 'native expired', 'foreign target', 'display none'])('never celebrates %s', async mode => {
        expect((await complete(mode)).pulse).not.toHaveBeenCalled();
    });
});

describe('bundled Add Notice appearance', () => {
    it('releases only the removed row on native dismissal, replacement and timeout', async () => {
        vi.useFakeTimers();
        const f = fixture();
        const unrelated = f.stack.createDiv({cls: 'jp-toast'});
        const dismissed = f.service.queue.toast('Dismiss', [], 0);
        const replaced = f.service.queue.toast('Replace', [], 0);
        f.service.queue.toast('Timed', [], 500);
        const rows = [...f.stack.querySelectorAll<HTMLElement>('.notice .jp-toast')];
        expect(rows).toHaveLength(3);
        expect(rows.map(row => row.getAttribute(attr))).toEqual(['apple', 'apple', 'apple']);
        expect(f.stack.querySelectorAll('[' + attr + ']')).toHaveLength(3);
        expect(unrelated.hasAttribute(attr)).toBe(false);
        dismissed.hide();
        replaced.messageEl.replaceChildren('Native message');
        await Promise.resolve();
        f.look.set('obsidian');
        expect(rows.map(row => row.getAttribute(attr))).toEqual([null, null, 'obsidian']);
        await vi.advanceTimersByTimeAsync(500);
        expect(rows[2].hasAttribute(attr)).toBe(false);
        expect(f.released).toHaveBeenCalledTimes(3);
        f.service.dispose();
        expect(f.released).toHaveBeenCalledTimes(3);
    });

    it.each(['removed', 'reparented', 'pagehide'] as const)('releases a persistent recovery when its whole stack is %s', async mode => {
        const f = fixture();
        f.service.queue.toast('Recovery', [], 0);
        const row = f.row();
        expect(row.getAttribute(attr)).toBe('apple');
        if (mode === 'removed') f.stack.remove();
        if (mode === 'reparented') document.body.createDiv().append(f.stack);
        if (mode === 'pagehide') window.dispatchEvent(new Event('pagehide'));
        await Promise.resolve();
        f.look.set('obsidian');
        expect(row.getAttribute(attr)).toBeNull();
        expect(row.hasClass('library-add-toast')).toBe(false);
        expect(f.released).toHaveBeenCalledTimes(1);
        f.service.dispose();
        expect(f.released).toHaveBeenCalledTimes(1);
    });

    it('retains the actual Retry and Retry Undo actions, with one live row per result', async () => {
        const f = fixture();
        const undo = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined);
        const run = vi.fn().mockResolvedValueOnce({failures: [{message: 'offline'}]}).mockResolvedValue({files: [f.file], undo});
        f.service.queue.enqueue({label: 'Adding', title: 'One', destination: 'Queue', retryOnFailure: true, run});
        await vi.waitFor(() => expect(f.row()?.textContent).toContain('Retry'));
        const failed = f.row();
        expect(failed.getAttribute(attr)).toBe('apple');
        f.look.set('obsidian');
        f.press('Retry');
        await vi.waitFor(() => expect(f.row()?.textContent).toContain('Undo'));
        const saved = f.row();
        expect(saved.getAttribute(attr)).toBe('obsidian');
        f.press('Undo');
        await vi.waitFor(() => expect(f.row()?.textContent).toContain('Retry Undo'));
        const retry = f.row();
        f.look.set('apple');
        expect(retry.getAttribute(attr)).toBe('apple');
        expect([failed, saved].every(row => !row.hasAttribute(attr))).toBe(true);
        f.press('Retry Undo');
        await vi.waitFor(() => expect(f.row()?.textContent).toBe('Undid One'));
        expect(run).toHaveBeenCalledTimes(2);
        expect(undo).toHaveBeenCalledTimes(2);
        expect(f.released.mock.calls).toEqual([[failed], [saved], [retry]]);
        const done = f.row();
        expect(done.getAttribute(attr)).toBe('apple');
        f.service.dispose();
        f.look.set('obsidian');
        expect(done.hasAttribute(attr)).toBe(false);
        expect(f.released).toHaveBeenCalledTimes(4);
    });

    it('keeps recovery available after disposal without enrolling a late retry result', async () => {
        const f = fixture();
        let finish!: () => void;
        const retry = vi.fn(() => new Promise<void>(resolve => {finish = resolve;}));
        const recovery = {ownerClosed: () => true, canRetry: () => true, retry};
        f.service.queue.enqueue({label: 'Movie', run: async () => ({
            scopedMovieRecovery: recovery, failures: [{message: 'Check this Movie'}],
        })});
        await vi.waitFor(() => expect(f.row()?.textContent).toContain('Retry recovery'));
        const first = f.row();
        expect(first.getAttribute(attr)).toBe('apple');
        f.press('Retry recovery');
        f.service.dispose();
        finish();
        await vi.waitFor(() => expect(f.row()?.textContent).toBe('Restored Movie Add changes'));
        expect(retry).toHaveBeenCalledTimes(1);
        expect(f.bind).toHaveBeenCalledTimes(1);
        expect(f.released.mock.calls).toEqual([[first]]);
        expect(f.row().hasAttribute(attr)).toBe(false);
    });

    it('never re-enrolls a stale Undo or runs it after the owning service unloads', async () => {
        const f = fixture();
        const undo = vi.fn();
        f.service.queue.enqueue({label: 'Add One', destination: 'Queue', run: async () => ({files: [f.file], undo})});
        await vi.waitFor(() => expect(f.row()?.textContent).toContain('Undo'));
        const row = f.row();
        expect(row.getAttribute(attr)).toBe('apple');
        f.service.dispose();
        f.look.set('obsidian');
        expect(row.hasAttribute(attr)).toBe(false);
        f.press('Undo');
        await Promise.resolve();
        expect(undo).not.toHaveBeenCalled();
        expect(f.bind).toHaveBeenCalledTimes(1);
        expect(f.released.mock.calls).toEqual([[row]]);
    });

    it('keeps controls available when binding or release fails, and handles unload inside a bind', () => {
        const f = fixture();
        const action = {text: 'Open', run: vi.fn()};
        const fail = () => {throw new Error('Appearance unavailable');};
        f.bind.mockImplementationOnce(fail);
        f.service.queue.toast('One', [action]);
        f.press('Open');
        f.bind.mockReturnValueOnce(fail);
        f.service.queue.toast('Two', [action]);
        f.press('Open');
        expect(action.run).toHaveBeenCalledTimes(2);
        f.bind.mockImplementationOnce(root => {
            root.setAttribute(attr, 'original');
            const release = f.look.bind(root);
            f.service.dispose();
            return release;
        });
        f.service.queue.toast('Closing');
        f.look.set('obsidian');
        expect(f.row().getAttribute(attr)).toBe('original');
        expect(f.row().classList.contains('library-add-toast')).toBe(false);
    });
});
