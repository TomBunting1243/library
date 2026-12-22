import {afterEach, describe, expect, it, vi} from 'vitest';
import type {App, TFile} from 'obsidian';
import {openCollectionItem, restoreCollection} from '../src/collection-navigation';

afterEach(() => {vi.useRealTimers(); document.body.replaceChildren();});

function visit(strip: boolean) {
    vi.useFakeTimers();
    const source = {path: 'Movies.md'} as TFile, target = {path: 'Film.md'} as TFile;
    let active = source;
    const containerEl = document.body.appendChild(document.createElement('div'));
    const page = containerEl.appendChild(document.createElement('div'));
    page.className = 'markdown-preview-view';
    let shift = 0;
    function geometry(node: HTMLElement, width: number, height: number) {
        node.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
        Object.defineProperties(node, {clientWidth: {value: width}, clientHeight: {value: height},
            scrollWidth: {value: width + 800}, scrollHeight: {value: height + 4000}});
        node.scrollTo = vi.fn((options: ScrollToOptions) => {
            if (options.left !== undefined) node.scrollLeft = options.left;
            if (options.top !== undefined) node.scrollTop = options.top;
        }) as typeof node.scrollTo;
    }
    geometry(page, 390, 640);
    function widget() {
        const root = page.appendChild(document.createElement('div'));
        geometry(root, 310, 170);
        if (strip) root.className = 'fp-flow';
        const item = root.appendChild(document.createElement('a'));
        root.getClientRects = () => [new DOMRect()] as unknown as DOMRectList;
        item.getBoundingClientRect = () => new DOMRect(670 + shift - root.scrollLeft, 3010 + shift - page.scrollTop, 80, 80);
        return {root, item};
    }
    const entry = (file: TFile) => ({state: {state: {file: file.path}}});
    const backHistory = [entry({path: 'Home.md'} as TFile)], forwardHistory: typeof backHistory = [];
    const leaf = {view: {containerEl}, history: {backHistory, forwardHistory}, openFile: async (file: TFile) => {
        backHistory.push(entry(active)); active = file;
    }};
    const app = {
        workspace: {getLeaf: () => leaf, getMostRecentLeaf: () => leaf, getActiveFile: () => active},
        vault: {getFileByPath: (path: string) => [source, target].find(file => file.path === path)}
    } as unknown as App;
    const from = widget();
    from.root.scrollLeft = 560;
    page.scrollTop = 2700;
    openCollectionItem(app, target, from.item, 'collection', false, !strip);
    return async (scenario = 'back') => {
        await Promise.resolve();
        from.root.remove(); page.scrollTop = 0;
        if (scenario === 'fresh') backHistory.push(entry(active));
        else {backHistory.pop(); forwardHistory.push(entry(scenario === 'wrong' ? source : active));}
        active = source;
        let {root, item} = widget();
        const find = vi.fn(() => item);
        const shown = root.getClientRects;
        if (scenario === 'hidden' || scenario === 'hidden-expired') root.getClientRects = () => [] as unknown as DOMRectList;
        restoreCollection(app, root, scenario === 'widget' ? 'other' : 'collection', find);
        if (scenario.startsWith('early-') && scenario !== 'early-gap') window.dispatchEvent(new Event(scenario.slice(6)));
        if (scenario === 'early-gap') {
            root.remove();
            vi.advanceTimersByTime(32);
            window.dispatchEvent(new Event('keydown'));
            ({root, item} = widget());
            restoreCollection(app, root, 'collection', find);
        }
        vi.advanceTimersByTime(17);
        if (scenario === 'hidden' || scenario === 'hidden-expired') {
            vi.advanceTimersByTime(scenario === 'hidden' ? 64 : 600);
            root.getClientRects = shown;
        }
        if (scenario === 'horizontal' || scenario === 'shift' || scenario === 'limit') {
            vi.advanceTimersByTime(80);
            if (scenario === 'horizontal') root.scrollLeft = 0;
            else shift = scenario === 'limit' ? 2000 : 33.5;
        }
        if (scenario.startsWith('remount')) {
            vi.advanceTimersByTime(48);
            root.remove();
            vi.advanceTimersByTime(32);
            if (scenario === 'remount-wheel') window.dispatchEvent(new Event('wheel'));
            if (scenario === 'remount-expired') vi.advanceTimersByTime(800);
            if (scenario === 'remount-history') forwardHistory[0] = entry(target);
            if (scenario === 'remount-rename') target.path = 'Renamed.md';
            ({root, item} = widget());
            restoreCollection(app, root, scenario === 'remount-other' ? 'other' : 'collection', find);
        }
        if (scenario === 'interrupted') window.dispatchEvent(new Event('wheel'));
        if (scenario === 'late-page' || scenario === 'user-scroll') {
            vi.advanceTimersByTime(34);
            if (scenario === 'user-scroll') window.dispatchEvent(new Event('wheel'));
            page.scrollTop = 2747.5;
        }
        vi.advanceTimersByTime(200);
        return {find, target, page, root};
    };
}

describe('widget positions belong to one Back transition', () => {
    it.each([true, false])('restores the clicked file and inset after replacement, strip=%s', async strip => {
        const {find, target, page, root} = await visit(strip)();
        expect(find).toHaveBeenCalledWith(target, !strip);
        expect([root.scrollLeft, page.scrollTop]).toEqual(strip ? [560, 2700] : [0, 2700]);
    });
    it.each(['late-page', 'user-scroll'])('restores both strip and page offsets unless the reader takes over (%s)', async scenario => {
        const {page, root} = await visit(true)(scenario);
        expect(root.scrollLeft).toBe(560);
        expect(page.scrollTop).toBe(scenario === 'late-page' ? 2700 : 2747.5);
    });
    it('corrects horizontal drift without writing the unchanged page again', async () => {
        const {page, root} = await visit(true)('horizontal');
        expect(root.scrollLeft).toBe(560);
        expect(page.scrollTo).toHaveBeenCalledTimes(1);
        expect(root.scrollTo).toHaveBeenLastCalledWith({left: 560, behavior: 'instant'});
    });
    it.each([['shift', 593.5, 2733.5], ['limit', 800, 4000]] as const)('remeasures both insets after %s', async (scenario, x, y) => {
        const {page, root} = await visit(true)(scenario);
        expect([root.scrollLeft, page.scrollTop]).toEqual([x, y]);
    });
    it.each(['wheel', 'touchstart', 'pointerdown', 'keydown'])('yields before first paint on %s', async type => {
        const {root, page} = await visit(true)('early-' + type);
        expect([root.scrollLeft, page.scrollTop]).toEqual([0, 0]);
    });
    it.each(['remount', 'remount-wheel', 'remount-other', 'remount-history', 'remount-rename', 'remount-expired'])(
        'transfers only a still-current return to the same section (%s)', async scenario => {
            const {root} = await visit(true)(scenario);
            expect(root.scrollLeft).toBe(scenario === 'remount' ? 560 : 0);
        });
    it.each(['hidden', 'hidden-expired', 'early-gap'])('waits only for an uninterrupted visible mount (%s)', async scenario => {
        const {root, page} = await visit(true)(scenario);
        expect([root.scrollLeft, page.scrollTop]).toEqual(scenario === 'hidden' ? [560, 2700] : [0, 0]);
    });
    it.each(['fresh', 'wrong', 'widget', 'interrupted'])('leaves native position alone on %s', async scenario => {
        const {find, page, root} = await visit(false)(scenario);
        expect(find).not.toHaveBeenCalled();
        expect([root.scrollLeft, page.scrollTop]).toEqual([0, 0]);
    });
});
