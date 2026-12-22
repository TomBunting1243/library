import {afterEach, describe, expect, it, vi} from 'vitest';
import {QueueDragMotion} from '../src/queue-motion';

// The drag frame loop must never read layout. Reading
// scrollTop after anything has dirtied styles forces a synchronous recalculation
// inside the animation-frame callback.
function fixture() {
    const root = document.createElement('div'), scroll = document.createElement('div');
    root.append(scroll); document.body.append(root);
    Object.defineProperty(scroll, 'clientHeight', {value: 300});
    Object.defineProperty(scroll, 'scrollHeight', {value: 30 * 68});
    let position = 0, reads = 0;
    Object.defineProperty(scroll, 'scrollTop', {configurable: true, get: () => { reads++; return position; }, set: (value: number) => { position = value; }});
    scroll.getBoundingClientRect = () => ({top: 0, bottom: 300, height: 300, left: 0, right: 390, width: 390, x: 0, y: 0, toJSON: () => ({})});
    const slots = Array.from({length: 30}, (_, i) => ({path: 'R' + i, top: i * 68, height: 68, ranked: true}));
    const rows = slots.map(slot => { const row = document.createElement('a'); row.dataset.path = slot.path; row.className = 'library-queue-row'; const n = document.createElement('span'); n.className = 'library-queue-position'; row.append(n); scroll.append(row); return row; });
    const refresh = vi.fn();
    const motion = new QueueDragMotion(root, scroll, rows[0], 'R0', slots, 20, refresh);
    motion.begin(20);
    return {root, scroll, motion, refresh, readCount: () => reads, resetReads: () => { reads = 0; }, position: () => position};
}

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); });

describe('QueueDragMotion frame loop', () => {
    it('auto-scrolls without reading scrollTop inside the frame callback', () => {
        const f = fixture(), tick = (f.motion as unknown as {tick(t: number): void}).tick.bind(f.motion);
        f.resetReads();
        f.motion.update(295); // inside the bottom 48px edge: auto-scroll every frame
        for (let frame = 0; frame < 30; frame++) tick(frame * 16);
        expect(f.readCount()).toBe(0);
        expect(f.position()).toBeGreaterThan(0);
        expect(f.refresh).toHaveBeenCalled();
        f.motion.dispose();
    });

    it('follows scrolling it did not cause (wheel or trackpad) through the capture listener', () => {
        const f = fixture(), tick = (f.motion as unknown as {tick(t: number): void}).tick.bind(f.motion);
        f.scroll.scrollTop = 340;
        f.scroll.dispatchEvent(new Event('scroll'));
        f.motion.update(150);
        f.resetReads();
        tick(0);
        expect(f.readCount()).toBe(0);
        // Row centre 34 + pointer travel 130 + scroll 340 = 504, nearest the centre of row 7 (510).
        expect(f.motion.target).toBe(7);
        f.motion.dispose();
    });

    it('stops listening to scroll once the drag ends', () => {
        const f = fixture();
        f.motion.release();
        f.resetReads();
        f.scroll.dispatchEvent(new Event('scroll'));
        expect(f.readCount()).toBe(0);
        f.motion.dispose();
    });
});
