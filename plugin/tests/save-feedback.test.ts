import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import * as obsidian from 'obsidian';
import {clearSavedPulse, showSavedPulse} from '../src/save-feedback';

const badge = (doc = document) => doc.querySelector<HTMLElement>('.library-saved-pulse');

describe('successful save decoration', () => {
    const originalVibrate = Object.getOwnPropertyDescriptor(navigator, 'vibrate');
    function vibrateWith(value: unknown) {
        Object.defineProperty(navigator, 'vibrate', {value, configurable: true});
    }
    beforeEach(() => {vi.useFakeTimers();});
    afterEach(() => {
        clearSavedPulse(document);
        vi.useRealTimers();
        vi.unstubAllGlobals();
        if (originalVibrate) Object.defineProperty(navigator, 'vibrate', originalVibrate);
        else Reflect.deleteProperty(navigator, 'vibrate');
        document.documentElement.removeAttribute('data-library-reduced-motion');
        document.body.classList.remove('is-mobile');
        document.body.replaceChildren();
    });

    it.each([['add', 'Added'], ['log', 'Logged']] as const)('shows %s in the owning document without taking focus or announcing twice', (kind, text) => {
        const sheet = document.body.appendChild(document.createElement('div'));
        const search = document.body.appendChild(document.createElement('input'));
        search.focus();
        showSavedPulse(document, kind);
        sheet.remove();
        expect(document.activeElement).toBe(search);
        expect(badge()?.parentElement).toBe(document.body);
        expect(badge()?.lastChild?.textContent).toBe(text);
        expect(badge()?.querySelector('[data-icon="check"]')).not.toBeNull();
        expect(badge()?.getAttribute('aria-hidden')).toBe('true');
        expect(badge()?.matches('[aria-live], [role], [tabindex]')).toBe(false);
        expect(badge()?.querySelector('button, a, input, [tabindex]')).toBeNull();
        vi.advanceTimersByTime(950);
        expect(badge()).not.toBeNull();
        vi.advanceTimersByTime(100);
        expect(badge()).toBeNull();
    });

    it('replaces a rapid first save, including its timer, without clearing the new mark early', () => {
        showSavedPulse(document, 'add');
        const first = badge();
        vi.advanceTimersByTime(700);
        showSavedPulse(document, 'log');
        expect(first?.isConnected).toBe(false);
        expect(document.querySelectorAll('.library-saved-pulse')).toHaveLength(1);
        vi.advanceTimersByTime(310);
        expect(badge()?.lastChild?.textContent).toBe('Logged');
        vi.advanceTimersByTime(700);
        expect(badge()).toBeNull();
    });

    it('isolates windows and immediately removes a mark on pagehide', () => {
        const frame = document.body.appendChild(document.createElement('iframe'));
        const other = frame.contentDocument!;
        showSavedPulse(document, 'add');
        showSavedPulse(other, 'log');
        expect(badge(other)?.lastChild?.textContent).toBe('Logged');
        expect(badge()?.lastChild?.textContent).toBe('Added');
        window.dispatchEvent(new Event('pagehide'));
        expect(badge()).toBeNull();
        expect(badge(other)?.lastChild?.textContent).toBe('Logged');
        clearSavedPulse(other);
        clearSavedPulse(other);
        expect(badge(other)).toBeNull();
    });

    it.each(['system', 'Library'])('keeps a static mark for the same duration with %s reduced motion, without vibrating', source => {
        document.body.classList.add('is-mobile');
        const vibrate = vi.fn(); vibrateWith(vibrate);
        if (source === 'system') vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(prefers-reduced-motion: reduce)'}));
        else document.documentElement.setAttribute('data-library-reduced-motion', '');
        showSavedPulse(document, 'log');
        expect(badge()?.classList.contains('is-still')).toBe(true);
        expect(badge()?.lastChild?.textContent).toBe('Logged');
        expect(vibrate).not.toHaveBeenCalled();
        vi.advanceTimersByTime(950);
        expect(badge()).not.toBeNull();
        vi.advanceTimersByTime(100);
        expect(badge()).toBeNull();
    });

    it('only taps once on a mobile host with vibration support', () => {
        const vibrate = vi.fn(); vibrateWith(vibrate);
        showSavedPulse(document, 'add');
        expect(vibrate).not.toHaveBeenCalled();
        document.body.classList.add('is-mobile');
        showSavedPulse(document, 'log');
        expect(vibrate).toHaveBeenCalledExactlyOnceWith(12);
    });

    it.each(['unsupported', 'denied'])('still paints and expires if mobile vibration is %s', reason => {
        document.body.classList.add('is-mobile');
        vibrateWith(reason === 'denied' ? () => {throw new Error('Unavailable');} : undefined);
        expect(() => showSavedPulse(document, 'add')).not.toThrow();
        expect(badge()?.lastChild?.textContent).toBe('Added');
        vi.advanceTimersByTime(1100);
        expect(badge()).toBeNull();
    });

    it('falls back to a readable check when the native icon cannot be loaded', () => {
        vi.spyOn(obsidian, 'setIcon').mockImplementationOnce(() => {throw new Error('Unavailable');});
        showSavedPulse(document, 'log');
        expect(badge()?.querySelector('.library-saved-mark')?.textContent).toBe('✓');
        expect(badge()?.lastChild?.textContent).toBe('Logged');
    });

    it('still replaces and clears independently when an earlier host timer cannot be cancelled', () => {
        showSavedPulse(document, 'add');
        vi.advanceTimersByTime(700);
        vi.spyOn(window, 'clearTimeout').mockImplementationOnce(() => {throw new Error('Closing');});
        expect(() => showSavedPulse(document, 'log')).not.toThrow();
        vi.advanceTimersByTime(310);
        expect(document.querySelectorAll('.library-saved-pulse')).toHaveLength(1);
        expect(badge()?.lastChild?.textContent).toBe('Logged');
        vi.advanceTimersByTime(700);
        expect(badge()).toBeNull();
    });

    it('does not paint or vibrate when a write resolves after its window closed', () => {
        vi.stubGlobal('closed', true);
        document.body.classList.add('is-mobile');
        const vibrate = vi.fn(); vibrateWith(vibrate);
        showSavedPulse(document, 'log');
        expect(badge()).toBeNull();
        expect(vibrate).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('does not throw or leave a timer when the presentation document is detached or fails', () => {
        expect(() => showSavedPulse(document.implementation.createHTMLDocument(), 'log')).not.toThrow();
        vi.spyOn(document.body, 'append').mockImplementationOnce(() => {throw new Error('Closing');});
        expect(() => showSavedPulse(document, 'add')).not.toThrow();
        expect(badge()).toBeNull();
        expect(vi.getTimerCount()).toBe(0);
    });
});
