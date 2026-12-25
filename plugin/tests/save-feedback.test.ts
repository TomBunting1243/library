import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import {pulseSavedReceipt} from '../src/save-feedback';

const check = (receipt: HTMLElement) => receipt.querySelector<HTMLElement>('.library-saved-receipt-mark');
function receipt(doc = document, text = '1 added') {
    const button = doc.createElement('button');
    button.className = 'jp-link';
    button.textContent = text;
    return doc.body.appendChild(button);
}

describe('integrated save feedback', () => {
    const originalVibrate = Object.getOwnPropertyDescriptor(navigator, 'vibrate');
    function vibrateWith(value: unknown) {
        Object.defineProperty(navigator, 'vibrate', {value, configurable: true});
    }
    beforeEach(() => {vi.useFakeTimers();});
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        if (originalVibrate) Object.defineProperty(navigator, 'vibrate', originalVibrate);
        else Reflect.deleteProperty(navigator, 'vibrate');
        document.documentElement.removeAttribute('data-library-reduced-motion');
        document.body.classList.remove('is-mobile');
        document.body.replaceChildren();
    });

    it.each([['add', '1 added'], ['log', 'Logged']] as const)('answers a successful %s without changing the existing receipt or stealing focus', (kind, text) => {
        const button = receipt(document, text);
        const label = button.firstChild;
        const click = vi.fn();
        button.addEventListener('click', click);
        const search = document.body.appendChild(document.createElement('input'));
        search.focus();
        const pendingTimers = vi.getTimerCount();

        pulseSavedReceipt(button, kind);
        expect(vi.getTimerCount()).toBe(pendingTimers);

        expect(document.activeElement).toBe(search);
        expect(button.textContent).toBe(text);
        expect(button.lastChild).toBe(label);
        expect(check(button)?.parentElement).toBe(button);
        expect(check(button)?.dataset.librarySavedReceipt).toBe(kind);
        expect(check(button)?.getAttribute('aria-hidden')).toBe('true');
        expect(check(button)?.getAttribute('data-icon')).toBe('check');
        expect(check(button)?.matches('[aria-live], [role], [tabindex]')).toBe(false);
        button.click();
        expect(click).toHaveBeenCalledTimes(1);
        expect(document.body.children).toHaveLength(2);
        expect(document.querySelector('.library-saved-pulse')).toBeNull();
    });

    it('restarts the effect on the same receipt without stacking marks, or changing its text, accessible name, or target', () => {
        const button = receipt(document, '2 added');
        button.setAttribute('aria-label', 'Show added items');
        button.focus();

        pulseSavedReceipt(button, 'add');
        const first = check(button);
        pulseSavedReceipt(button, 'add');

        expect(first?.isConnected).toBe(false);
        expect(button.querySelectorAll('.library-saved-receipt-mark')).toHaveLength(1);
        expect(button.textContent).toBe('2 added');
        expect(button.getAttribute('aria-label')).toBe('Show added items');
        expect(document.activeElement).toBe(button);
        vi.advanceTimersByTime(1600);
        // The receipt owns the mark. No expiry timer is allowed to remove or resize it.
        expect(button.isConnected).toBe(true);
        expect(check(button)).not.toBeNull();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('detaches naturally with the receipt, and never paints into another window', () => {
        const main = receipt(document);
        const frame = document.body.appendChild(document.createElement('iframe'));
        const other = frame.contentDocument!;
        const secondary = receipt(other, 'Logged');
        pulseSavedReceipt(main, 'add');
        pulseSavedReceipt(secondary, 'log');
        expect(check(main)?.ownerDocument).toBe(document);
        expect(check(secondary)?.ownerDocument).toBe(other);

        main.remove();
        expect(document.querySelector('.library-saved-receipt-mark')).toBeNull();
        expect(check(secondary)?.isConnected).toBe(true);
        secondary.remove();
        expect(other.querySelector('.library-saved-receipt-mark')).toBeNull();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('animates an existing green success icon without introducing a second checkmark', () => {
        const icon = document.createElement('span');
        icon.className = 'library-toast-icon is-done';
        icon.setAttribute('aria-hidden', 'true');
        const original = icon.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
        document.body.append(icon);
        pulseSavedReceipt(icon, 'log');
        pulseSavedReceipt(icon, 'log');
        expect(icon.firstChild).toBe(original);
        expect(icon.childNodes).toHaveLength(1);
        expect(icon.dataset.librarySavedReceipt).toBe('log');
        expect(document.querySelector('.library-saved-receipt-mark')).toBeNull();
    });

    it.each(['system', 'Library'])('keeps the integrated mark static with %s reduced motion, without vibrating', source => {
        document.body.classList.add('is-mobile');
        const vibrate = vi.fn(); vibrateWith(vibrate);
        if (source === 'system') vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(prefers-reduced-motion: reduce)'}));
        else document.documentElement.setAttribute('data-library-reduced-motion', '');
        const button = receipt();

        pulseSavedReceipt(button, 'log');

        expect(check(button)?.classList.contains('library-saved-receipt-still')).toBe(true);
        expect(button.textContent).toBe('1 added');
        expect(vibrate).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('only taps once on a mobile host with vibration support', () => {
        const vibrate = vi.fn(); vibrateWith(vibrate);
        const button = receipt();
        pulseSavedReceipt(button, 'add');
        expect(vibrate).not.toHaveBeenCalled();
        document.body.classList.add('is-mobile');
        pulseSavedReceipt(button, 'log');
        expect(vibrate).toHaveBeenCalledExactlyOnceWith(12);
    });

    it.each(['unsupported', 'denied'])('still decorates the receipt if mobile vibration is %s', reason => {
        document.body.classList.add('is-mobile');
        vibrateWith(reason === 'denied' ? () => {throw new Error('Unavailable');} : undefined);
        const button = receipt();
        expect(() => pulseSavedReceipt(button, 'add')).not.toThrow();
        expect(check(button)).not.toBeNull();
        expect(button.textContent).toBe('1 added');
    });

    it('leaves a CSS fallback mark when the native icon cannot load, without changing the label', () => {
        vi.spyOn(obsidian, 'setIcon').mockImplementationOnce(() => {throw new Error('Unavailable');});
        const button = receipt();
        pulseSavedReceipt(button, 'add');
        expect(check(button)).not.toBeNull();
        expect(check(button)?.childNodes).toHaveLength(0);
        expect(button.textContent).toBe('1 added');
    });

    it('does not paint or vibrate when a write resolves after its window closed', () => {
        vi.stubGlobal('closed', true);
        document.body.classList.add('is-mobile');
        const vibrate = vi.fn(); vibrateWith(vibrate);
        const button = receipt();
        pulseSavedReceipt(button, 'log');
        expect(check(button)).toBeNull();
        expect(vibrate).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it.each(['hidden', 'inert'])('does not decorate or vibrate within a %s receipt container', attribute => {
        document.body.classList.add('is-mobile');
        const vibrate = vi.fn(); vibrateWith(vibrate);
        const container = document.body.appendChild(document.createElement('div'));
        container.setAttribute(attribute, '');
        const button = receipt();
        container.append(button);
        pulseSavedReceipt(button, 'add');
        expect(check(button)).toBeNull();
        expect(vibrate).not.toHaveBeenCalled();
    });

    it.each([['display', 'none'], ['visibility', 'hidden']] as const)('rejects a CSS-hidden receipt owner (%s)', (property, value) => {
        document.body.classList.add('is-mobile');
        const vibrate = vi.fn(); vibrateWith(vibrate);
        const container = document.body.appendChild(document.createElement('div'));
        container.style.setProperty(property, value);
        const button = receipt();
        container.append(button);
        pulseSavedReceipt(button, 'add');
        expect(check(button)).toBeNull();
        expect(vibrate).not.toHaveBeenCalled();
    });

    it('honors the native visibility check without treating opacity as absent', () => {
        const button = receipt();
        const visible = vi.fn(() => false);
        Object.defineProperty(button, 'checkVisibility', {value: visible});
        pulseSavedReceipt(button, 'add');
        expect(check(button)).toBeNull();
        expect(visible).toHaveBeenCalledWith({checkVisibilityCSS: true, visibilityProperty: true});
        visible.mockReturnValue(true);
        pulseSavedReceipt(button, 'add');
        expect(check(button)).not.toBeNull();
    });

    it('allows the opening fade but still uses static feedback under reduced motion', () => {
        const container = document.body.appendChild(document.createElement('div'));
        container.style.opacity = '0';
        const button = receipt();
        container.append(button);
        document.documentElement.setAttribute('data-library-reduced-motion', '');
        document.body.classList.add('is-mobile');
        const vibrate = vi.fn(); vibrateWith(vibrate);
        pulseSavedReceipt(button, 'log');
        expect(check(button)?.classList.contains('library-saved-receipt-still')).toBe(true);
        expect(vibrate).not.toHaveBeenCalled();
    });

    it('does not decorate a stale or detached receipt, or turn a presentation failure into a write error', () => {
        const stale = document.createElement('button');
        expect(() => pulseSavedReceipt(stale, 'log')).not.toThrow();
        expect(check(stale)).toBeNull();
        expect(() => pulseSavedReceipt(receipt(document.implementation.createHTMLDocument()), 'log')).not.toThrow();
        const button = receipt();
        vi.spyOn(button, 'prepend').mockImplementationOnce(() => {throw new Error('Closing');});
        expect(() => pulseSavedReceipt(button, 'add')).not.toThrow();
        expect(check(button)).toBeNull();
        expect(button.textContent).toBe('1 added');
        expect(vi.getTimerCount()).toBe(0);
    });
});
