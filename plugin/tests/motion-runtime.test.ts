import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {connectLibraryMotion, type LibraryMotionPreference} from '../src/motion-preference';
import {afterMotion, animateDecoration, motionClass, scrollLibraryElement} from '../src/motion-runtime';
import {QueueDragMotion} from '../src/queue-motion';

let preference: LibraryMotionPreference;
let el: HTMLElement;
beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({matches: false}));
    el = document.body.appendChild(document.createElement('div'));
    preference = connectLibraryMotion({}, {containerEl: el, iterateAllLeaves: vi.fn(), on: vi.fn(), offref: vi.fn()} as never);
});
afterEach(() => {
    preference.dispose();
    el.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('finishes a running fade, CSS class and scroll once, and starts no new effects while disabled', async () => {
    const done = vi.fn();
    let reject!: () => void;
    const finished = new Promise<void>((_resolve, fail) => {reject = fail;});
    const cancel = vi.fn(() => reject());
    el.animate = vi.fn(() => ({finished, cancel})) as never;
    el.scrollIntoView = vi.fn();
    const pending = animateDecoration(el, [{opacity: 0}, {opacity: 1}], {duration: 150});
    motionClass(el, 'is-arriving');
    afterMotion(el, 140, done);
    scrollLibraryElement(el, {block: 'center'});
    expect(el.classList.contains('is-arriving')).toBe(true);
    preference.choose(true);
    expect(done).toHaveBeenCalledOnce();
    expect(el.classList.contains('is-arriving')).toBe(false);
    await pending;
    expect(cancel).toHaveBeenCalledOnce();
    expect(el.scrollIntoView).toHaveBeenNthCalledWith(1, {block: 'center', behavior: 'smooth'});
    expect(el.scrollIntoView).toHaveBeenNthCalledWith(2, {block: 'center', behavior: 'instant'});
    scrollLibraryElement(el, {block: 'start'});
    expect(el.scrollIntoView).toHaveBeenLastCalledWith({block: 'start', behavior: 'instant'});
    await animateDecoration(el, [], {});
    expect(el.animate).toHaveBeenCalledOnce();
    motionClass(el, 'is-arriving');
    expect(el.classList.contains('is-arriving')).toBe(false);
    preference.choose(false);
    el.dispatchEvent(new Event('animationend'));
    vi.advanceTimersByTime(1500);
    expect(done).toHaveBeenCalledOnce();
});

it('keeps direct queue drag and ordinal feedback, then finishes a pending drop without repeating the write', async () => {
    const slots = ['A', 'B'].map((path, index) => ({path, top: index * 60, height: 60}));
    const rows = slots.map(({path}) => {
        const row = el.appendChild(document.createElement('div'));
        row.className = 'library-queue-row';
        row.dataset.path = path;
        return row;
    });
    const drag = new QueueDragMotion(el, el, rows[0], 'A', slots, 0, () => {});
    drag.begin(0);
    drag.update(60);
    drag.flush();
    preference.choose(true);
    expect(drag.ghost.style.transform).toContain('60px,0) scale(1)');
    expect(rows[1].classList.contains('is-drop-target')).toBe(true);
    expect(rows[1].style.transform).toBe('');
    preference.choose(false);
    const finish = vi.fn(), write = vi.fn(async () => {});
    drag.ghost.animate = vi.fn(() => ({finished: new Promise(() => {}), finish, cancel: vi.fn()})) as never;
    const pending = drag.drop(write);
    preference.choose(true);
    await pending;
    drag.dispose();
    vi.advanceTimersByTime(300);
    expect(write).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledOnce();
    expect(el.querySelector('.library-queue-ghost')).toBeNull();
});

it('keeps a smooth jump interruptible after a different pane finishes scrolling', () => {
    el.scrollIntoView = vi.fn();
    scrollLibraryElement(el, {block: 'center'});
    const sibling = document.body.appendChild(document.createElement('div'));
    sibling.dispatchEvent(new Event('scrollend'));
    sibling.remove();
    preference.choose(true);
    expect(el.scrollIntoView).toHaveBeenLastCalledWith({block: 'center', behavior: 'instant'});
});
