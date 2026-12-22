import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {defineSchema} from '../src/lens';
import {mountPicker} from '../src/library-picker';
import {createMockApp, installObsidianDom} from './obsidian-mock';

const rows = [{title: 'Alpha', director: 'Zoe'}, {title: 'Beta', director: 'Anna'}, {title: 'Gamma', director: 'Anna'}];
type Row = typeof rows[number];
const schema = defineSchema<Row>({text: ['title'], sorts: [{key: 'title', label: 'Title', get: row => row.title}],
    groups: [{key: 'director', label: 'Director', get: row => row.director, order: (a, b) => a.localeCompare(b)}]});
const key = (el: HTMLElement, value: string) => el.dispatchEvent(new KeyboardEvent('keydown', {key: value, bubbles: true, cancelable: true}));
let cleanup: () => void;
beforeEach(() => {
    installObsidianDom();
    vi.useFakeTimers();
    const prior = ['appendText', 'scrollIntoView'].map(name => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const);
    Object.defineProperties(HTMLElement.prototype, {
        appendText: {configurable: true, value(this: HTMLElement, text: string) {this.append(text);}},
        scrollIntoView: {configurable: true, value: vi.fn()},
    });
    cleanup = () => {
        for (const [name, descriptor] of prior) {
            if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
            else Reflect.deleteProperty(HTMLElement.prototype, name);
        }
    };
});
afterEach(() => {cleanup(); vi.useRealTimers();});
function setup(group = 'director', cover = '') {
    const host = document.body.createDiv(), selected = new Set<Row>();
    const picker = mountPicker(host, {app: createMockApp().app, schema, id: 'order-test', title: 'Results', rows,
        lens: {text: '', tokens: [], sort: 'title', group}, separateSaveAction: true,
        item: row => ({key: row.title, title: row.title, year: '', meta: '', metaShort: '', cover, icon: '', badge: '', badgeTone: ''}),
        preview: async row => ({overview: row.title}), onPick: row => {selected.add(row);}, isSelected: row => selected.has(row)});
    const results = host.querySelector<HTMLElement>('.jp-results')!;
    const active = () => results.querySelector('.is-active .jp-name')?.textContent;
    const preview = () => {vi.advanceTimersByTime(150); return host.querySelector('.jp-peek-title')?.textContent;};
    const prior = cleanup;
    cleanup = () => {picker.destroy(); host.remove(); prior();};
    return {picker, results, active, preview, selected};
}

it.each([['director', 'Beta'], ['', 'Alpha']])('keeps the keyboard, selection and preview in displayed order for group "%s"', (group, first) => {
    const {picker, results, active, preview, selected} = setup(group);
    key(picker.input, 'ArrowDown');
    expect(active()).toBe(first);
    expect(preview()).toBe(first);
    expect(picker.items[0].title).toBe(first);
    key(results, 'Enter');
    expect([...selected].map(row => row.title)).toEqual([first]);
    picker.refresh();
    expect(results.querySelector('.is-selected .jp-name')?.textContent).toBe(first);
    picker.setLens({text: 'Gamma'}, {focus: false});
    key(picker.input, 'ArrowDown');
    key(results, ' ');
    expect([...selected].at(-1)?.title).toBe('Gamma');
    picker.setLens({text: 'missing'}, {focus: false});
    expect(preview()).toBeUndefined();
});

it('keeps a surviving row active across regrouping and clears it when hidden', () => {
    const {picker, results, active, selected} = setup();
    key(picker.input, 'ArrowDown');
    key(results, 'ArrowDown');
    expect(active()).toBe('Gamma');
    picker.setRows([rows[0], rows[2]]);
    expect(active()).toBe('Gamma');
    picker.setRows([rows[0]]);
    expect(active()).toBeUndefined();
    key(results, 'Enter');
    expect(selected.size).toBe(0);
});

it('activates a directly focused option even if a different row was hovered', () => {
    const {picker, results, selected} = setup();
    key(picker.input, 'ArrowDown');
    const last = results.querySelector<HTMLElement>('[data-index="2"]')!;
    last.focus();
    expect(results.querySelector('.is-active')).toBe(last);
    const press = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true});
    if (last.dispatchEvent(press)) last.click(); // Simulate native button activation in jsdom.
    expect([...selected]).toEqual([rows[0]]);
});

it('restores a typed query and deep row by identity, then continues keyboard navigation', () => {
    const {picker, results, active, selected} = setup('');
    Object.defineProperty(results, 'clientHeight', {value: 300});
    const many = Array.from({length: 145}, (_, i) => ({title: 'Volume ' + String(i).padStart(3, '0'), director: 'A'}));
    picker.setRows(many);
    picker.input.value = 'Volume ';
    picker.input.dispatchEvent(new Event('input'));
    key(picker.input, 'ArrowDown');
    for (let i = 0; i < 90; i++) key(results, 'ArrowDown');
    const row = many[90], button = results.querySelector<HTMLElement>('[data-index="90"]')!;
    const rect = (top: number) => ({top, height: 40} as DOMRect);
    button.getBoundingClientRect = () => rect(3600 - results.scrollTop);
    results.scrollTop = 3430;
    const place = picker.place(row)!;
    expect(place.offset).toBe(170);
    const fresh = setup('');
    Object.defineProperty(fresh.results, 'clientHeight', {value: 300});
    fresh.picker.setRows(many.slice(1));
    const normal = HTMLElement.prototype.getBoundingClientRect;
    const mock = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
        return this.dataset.index === '89' ? rect(3560 - fresh.results.scrollTop) : normal.call(this);
    });
    try {
        expect(fresh.picker.restore(row, place)).toBe(true);
        expect(fresh.picker.input.value).toBe('Volume ');
        expect(fresh.results.scrollTop).toBe(3390);
        expect(fresh.active()).toBe('Volume 090');
        expect(document.activeElement).toBe(fresh.results);
        key(fresh.results, 'ArrowDown');
        key(fresh.results, 'Enter');
        expect([...fresh.selected]).toEqual([many[91]]);
        expect(selected.size).toBe(0);
        expect(active()).toBe('Volume 090');
    } finally { mock.mockRestore(); }
});

it('declines missing or filtered anchors without changing the current query', () => {
    const {picker, results} = setup('');
    Object.defineProperty(results, 'clientHeight', {value: 300});
    const place = {lens: picker.lens, view: 'list' as const, query: 'Gamma', offset: 40};
    expect(picker.restore(rows[0], place)).toBe(false);
    picker.setRows(rows.slice(0, 2));
    expect(picker.restore(rows[2], place)).toBe(false);
    expect(picker.input.value).toBe('');
});

it.each(['settle', 'pointerdown', 'touchstart', 'keydown', 'wheel', 'focus', 'destroy', 'query', 'refused'])(
    'limits Back focus retries and respects %s', action => {
        const {picker, results, active, selected} = setup('');
        Object.defineProperty(results, 'clientHeight', {value: 300});
        const previous = picker.root.querySelector<HTMLButtonElement>('.jp-tool')!;
        previous.focus();
        const focus = vi.spyOn(results, 'focus').mockImplementationOnce(() => {});
        if (action === 'refused') focus.mockImplementation(() => {});
        const place = {lens: picker.lens, view: 'list' as const, query: '', offset: 30};
        expect(picker.restore(rows[1], place)).toBe(true);
        expect(document.activeElement).toBe(previous);
        expect(active()).toBe('Beta');
        results.scrollTop = 45;
        if (action === 'focus') picker.input.focus();
        else if (action === 'destroy') picker.destroy();
        else if (action === 'query') picker.setLens({text: 'Gamma'}, {focus: false});
        else if (action !== 'settle' && action !== 'refused') previous.dispatchEvent(new Event(action, {bubbles: true}));
        vi.advanceTimersByTime(1000);
        expect(results.scrollTop).toBe(45);
        if (action === 'settle') {
            expect(document.activeElement).toBe(results);
            key(results, 'ArrowDown');
            key(results, 'Enter');
            expect([...selected]).toEqual([rows[2]]);
            picker.input.focus();
            vi.advanceTimersByTime(1000);
            expect(document.activeElement).toBe(picker.input);
        } else {
            expect(focus).toHaveBeenCalledTimes(action === 'refused' ? 6 : 1);
            expect(document.activeElement).not.toBe(results);
        }
    });

it.each([['https://localhost/photo.jpg', false], ['https://image.tmdb.org/t/p/w342/poster.jpg', true], ['app://local/Poster.jpg', true]] as const)('filters picker artwork %s', (src, accepted) => {
    const {results} = setup('', src);
    expect(results.querySelector('.jp-cover img')?.getAttribute('src')).toBe(accepted ? src : undefined);
});
