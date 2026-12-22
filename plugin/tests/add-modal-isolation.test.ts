import {expect, it, vi} from 'vitest';
import type * as Obsidian from 'obsidian';
import {TemplaterCompat} from '../src/templater-compat';
import * as api from './obsidian-mock';

function press(target: HTMLElement, key: string) {
    return target.dispatchEvent(new KeyboardEvent('keydown', {key, ctrlKey: true, bubbles: true, cancelable: true}));
}

async function open() {
    const h = api.createMockApp();
    const compat = new TemplaterCompat(h.app, api as unknown as typeof Obsidian, () => ({format: () => ''}));
    const tp = await compat.create('mediaAddLens');
    const ui = tp.user.mediaModalUIV2 as unknown as typeof import('../vendor/add-media/mediaModalUIV2.js');
    return {compat, ui};
}

it('keeps Add UI, keyboard and undo local across unload and reload with another interface present', async () => {
    const other = {adoptModal: vi.fn(), showUndoBanner: vi.fn()};
    const undo = vi.fn(), disconnect = vi.fn();
    vi.stubGlobal('JackInterfaceSystem', other);
    vi.stubGlobal('JackInterfaceUndo', undo);
    const enhancer = {observer: {disconnect}};
    Object.assign(document, {jackInterfaceCardEnhancer: enhancer});
    const style = document.createElement('style');
    style.id = 'jack-interface-system-styles';
    document.head.append(style);
    const foreign = document.createElement('div');
    foreign.className = 'jack-ui-undo-banner';
    const modal = document.createElement('div');
    modal.className = 'modal';
    const content = document.createElement('div'), search = document.createElement('input');
    search.type = 'search';
    content.append(search);
    modal.append(content);
    document.body.append(foreign, modal);
    const styles = () => document.querySelectorAll('style[data-library-add-styles]');
    const banner = () => document.querySelector('[data-library-add-ui].jack-ui-undo-banner');
    try {
        for (let pass = 0; pass < 2; pass++) {
            const {compat, ui} = await open();
            try {
                expect(styles()).toHaveLength(0);
                document.body.classList.toggle('is-mobile', pass === 1);
                ui().adoptModal(content);
                ui().adoptModal(content);
                expect(styles()).toHaveLength(1);
                expect(styles()[0].textContent).toContain(':where([data-library-add-ui], [data-library-add-ui] *).jack-interface-modal');
                expect(press(content, 'f')).toBe(false);
                expect(document.activeElement).toBe(search);
                expect(press(content, 'z')).toBe(true);
                const local = vi.fn();
                ui().showUndoBanner('Added a game', local);
                expect(banner()).toBeTruthy();
                expect(press(search, 'z')).toBe(true);
                expect(press(foreign, 'z')).toBe(true);
                expect(local).not.toHaveBeenCalled();
                if (!pass) {
                    expect(press(content, 'z')).toBe(false);
                    expect(local).toHaveBeenCalledTimes(1);
                }
            } finally {
                compat.disposeAddMedia();
                compat.disposeAddMedia();
            }
            expect(styles()).toHaveLength(0);
            expect(modal.hasAttribute("data-library-add-ui")).toBe(false);
            expect(banner()).toBeNull();
            if (pass === 1) {
                content.style.removeProperty('--jack-ui-visual-height');
                window.dispatchEvent(new Event('orientationchange'));
                expect(content.style.getPropertyValue('--jack-ui-visual-height')).toBe('');
            }
            expect(press(content, 'f')).toBe(true);
            expect(press(content, 'z')).toBe(true);
            expect(style.isConnected && foreign.isConnected).toBe(true);
            expect(Reflect.get(globalThis, 'JackInterfaceSystem')).toBe(other);
            expect(Reflect.get(globalThis, 'JackInterfaceUndo')).toBe(undo);
            expect(Reflect.get(document, 'jackInterfaceCardEnhancer')).toBe(enhancer);
            expect(disconnect).not.toHaveBeenCalled();
            expect(undo).not.toHaveBeenCalled();
            expect(other.showUndoBanner).not.toHaveBeenCalled();
        }
    } finally {
        document.body.classList.remove('is-mobile');
        vi.unstubAllGlobals();
        Reflect.deleteProperty(document, 'jackInterfaceCardEnhancer');
        style.remove();
        foreign.remove();
        modal.remove();
    }
});
