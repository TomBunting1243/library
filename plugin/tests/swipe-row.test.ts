import {afterEach, describe, expect, it, vi} from 'vitest';
import {installObsidianDom} from './obsidian-mock';
installObsidianDom();
import {connectLibraryMotion} from '../src/motion-preference';
import {swipeOffset, swipePhase, swipeRow} from '../src/swipe-row';

describe('episode swipe geometry', () => {
    it('waits below 10px, abandons vertical/leftward motion and locks rightward', () => {
        expect(swipePhase(9, 0, 100, false)).toBe('waiting');
        expect(swipePhase(0, 10, 100, false)).toBe('abandoned');
        expect(swipePhase(-10, 0, 100, false)).toBe('abandoned');
        expect(swipePhase(15, 10, 100, false)).toBe('abandoned');
        expect(swipePhase(10, 0, 100, false)).toBe('dragging');
        expect(swipePhase(39, 0, 100, true)).toBe('dragging');
        expect(swipePhase(40, 0, 100, false)).toBe('armed');
        expect(swipePhase(20, 200, 100, true)).toBe('dragging');
    });
    it('follows 1:1 to 40%, then at a third, and never goes left', () => {
        expect(swipeOffset(20, 100)).toBe(20);
        expect(swipeOffset(40, 100)).toBe(40);
        expect(swipeOffset(70, 100)).toBe(50);
        expect(swipeOffset(-10, 100)).toBe(0);
    });
});

describe('episode swipe lifecycle', () => {
    afterEach(() => {vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren();});
    function setup(reduced = false) {
        vi.useFakeTimers();
        vi.stubGlobal('matchMedia', () => ({matches: reduced}));
        const parent = document.body.appendChild(document.createElement('div'));
        const row = parent.appendChild(document.createElement('div'));
        vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({width: 100} as DOMRect);
        const commit = vi.fn(), watched = vi.fn(() => false);
        swipeRow(row, {watched, commit});
        let lastX = 50, lastY = 0;
        const touch = (type: string, x = lastX, y = lastY, fingers = 1) => {
            lastX = x; lastY = y;
            const event = new Event(type, {bubbles: true, cancelable: true});
            Object.defineProperty(event, 'touches', {value: type === 'touchend' || type === 'touchcancel' ? [] : Array.from({length: fingers}, (_, identifier) => ({clientX: x, clientY: y, identifier}))});
            Object.defineProperty(event, 'changedTouches', {value: [{clientX: x, clientY: y, identifier: 0}]});
            row.dispatchEvent(event); return event;
        };
        return {row, parent, touch, commit, watched};
    }
    it('reads state at lock, arms/disarms, commits once and swallows only the following click', () => {
        const {row, parent, touch, commit, watched} = setup();
        const click = vi.fn(); row.addEventListener('click', click);
        touch('touchstart'); expect(row.dataset.ignoreSwipe).toBe('true');
        expect(parent.querySelector('.library-ep-swipe')).toBeNull();
        watched.mockReturnValue(true);
        expect(touch('touchmove', 70).defaultPrevented).toBe(true);
        expect(parent.textContent).toBe('Unwatched');
        touch('touchmove', 100); expect(parent.querySelector('.is-armed')).not.toBeNull();
        touch('touchmove', 70); expect(parent.querySelector('.is-armed')).toBeNull();
        touch('touchmove', 100); touch('touchend'); touch('touchend');
        expect(commit).toHaveBeenCalledTimes(1); expect(row.dataset.ignoreSwipe).toBeUndefined();
        row.click(); expect(click).not.toHaveBeenCalled(); row.click(); expect(click).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(240);
        expect(row.style.transform).toBe(''); expect(parent.querySelector('.library-ep-swipe')).toBeNull();
    });
    it('does not commit when the tracked finger releases below 40% after an armed move', () => {
        const {row, parent, touch, commit} = setup();
        touch('touchstart', 50); touch('touchmove', 120);
        expect(parent.querySelector('.is-armed')).not.toBeNull();
        touch('touchend', 75);
        expect(commit).not.toHaveBeenCalled();
        expect(row.dataset.ignoreSwipe).toBeUndefined();
        vi.advanceTimersByTime(240);
        expect(parent.querySelector('.library-ep-swipe')).toBeNull();
        expect(row.style.transform).toBe('');
    });
    it('uses the tracked finger rather than the first changed touch at release', () => {
        const {row, touch, commit} = setup();
        touch('touchstart', 50); touch('touchmove', 120);
        const end = new Event('touchend', {bubbles: true});
        Object.defineProperties(end, {
            touches: {value: []},
            changedTouches: {value: [{identifier: 9, clientX: 120, clientY: 0}, {identifier: 0, clientX: 75, clientY: 0}]},
        });
        row.dispatchEvent(end);
        expect(commit).not.toHaveBeenCalled();
    });
    it('commits if the final tracked position crosses 40% without a last move event', () => {
        const {touch, commit} = setup();
        touch('touchstart', 50); touch('touchmove', 75); touch('touchend', 100);
        expect(commit).toHaveBeenCalledOnce();
    });
    it.each(['short', 'vertical', 'left', 'edge', 'cancel', 'second'])('does not commit %s drags', kind => {
        const {row, parent, touch, commit} = setup();
        touch('touchstart', kind === 'edge' ? 10 : 50);
        touch('touchmove', kind === 'left' ? 0 : kind === 'short' ? 75 : 100, kind === 'vertical' ? 100 : 0);
        if (kind === 'second') touch('touchstart', 100, 0, 2);
        touch(kind === 'cancel' ? 'touchcancel' : 'touchend');
        vi.advanceTimersByTime(500);
        expect(commit).not.toHaveBeenCalled(); expect(row.dataset.ignoreSwipe).toBeUndefined();
        expect(parent.querySelector('.library-ep-swipe')).toBeNull();
    });
    it('cancels when a second finger lands outside the row before either finger moves', () => {
        const {row, parent, touch, commit} = setup();
        touch('touchstart'); touch('touchmove', 100);
        const second = new Event('touchstart', {bubbles: true});
        Object.defineProperty(second, 'touches', {value: [{identifier: 0}, {identifier: 1}]});
        document.body.dispatchEvent(second); touch('touchend');
        vi.advanceTimersByTime(500);
        expect(commit).not.toHaveBeenCalled(); expect(row.dataset.ignoreSwipe).toBeUndefined();
        expect(parent.querySelector('.library-ep-swipe')).toBeNull();
    });
    it('does not mark simultaneous two-finger touches and leaves plain taps alone', () => {
        const {row, touch, commit} = setup(); const click = vi.fn(); row.addEventListener('click', click);
        touch('touchstart', 50, 0, 2); expect(row.dataset.ignoreSwipe).toBeUndefined();
        touch('touchend'); touch('touchstart'); touch('touchend'); row.click();
        expect(click).toHaveBeenCalledOnce(); expect(commit).not.toHaveBeenCalled();
    });
    it('puts static feedback above the row on a live preference change and commits once', () => {
        const {row, parent, touch, commit} = setup();
        const preference = connectLibraryMotion({}, {containerEl: parent, iterateAllLeaves: vi.fn(), on: vi.fn(), offref: vi.fn()} as never);
        try {
            touch('touchstart'); touch('touchmove', 100);
            expect(row.style.transform).toContain('translateX');
            preference.choose(true);
            expect(row.style.transform).toBe('');
            expect(parent.querySelector('.library-ep-swipe.is-armed.is-swipe-reduced')).not.toBeNull();
            touch('touchend');
            expect(commit).toHaveBeenCalledOnce();
            expect(parent.querySelector('.library-ep-swipe')).toBeNull();
            touch('touchstart', 50); touch('touchmove', 100);
            expect(parent.querySelector('.library-ep-swipe.is-swipe-reduced')).not.toBeNull();
            touch('touchcancel');
            expect(commit).toHaveBeenCalledOnce();
        } finally {preference.dispose();}
    });
    it('keeps the row still with reduced motion and removes the overlay immediately', () => {
        const {row, parent, touch, commit} = setup(true);
        touch('touchstart'); touch('touchmove', 100);
        expect(row.style.transform).toBe(''); expect(row.classList.contains('is-swipe-reduced')).toBe(true);
        touch('touchend'); expect(commit).toHaveBeenCalledOnce(); expect(parent.querySelector('.library-ep-swipe')).toBeNull();
    });
});
