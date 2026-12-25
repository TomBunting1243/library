import {afterEach, expect, it, vi} from 'vitest';
import JackPicker from '../vendor/add-media/JackPicker.js';
import {JackLens, defineSchema} from '../src/lens';
import {installObsidianDom, Notice, setIcon} from './obsidian-mock';

let close: () => void;
afterEach(() => {
    close?.();
    vi.unstubAllGlobals();
});

const saved = {files: [{basename: 'Paper Kite'}]};
function setup(commit: () => Promise<unknown>, compact = true, id = 'movie-add', multi = false) {
    installObsidianDom();
    vi.stubGlobal('localStorage', {getItem: () => null, setItem: vi.fn()});
    class Modal {
        modalEl = document.createElement('div');
        contentEl = this.modalEl.createDiv();
        open() {document.body.append(this.modalEl); this.onOpen();}
        close() {this.onClose(); this.modalEl.remove();}
        onOpen() {}
        onClose() {}
    }
    const menuItems: string[] = [];
    class Menu {
        addItem(build: (item: {setTitle(name: string): unknown; setIcon(icon: string): unknown; onClick(run: () => void): unknown}) => void) {
            const item = {setTitle(name: string) {menuItems.push(name); return item;}, setIcon() {return item;}, onClick() {return item;}};
            build(item);
        }
        showAtPosition() {}
    }
    const rows = [{title: 'Paper Kite'}, {title: 'Paper Moon'}];
    type Row = typeof rows[number];
    const preview = vi.fn(async (row: Row) => ({facts: [['Title', row.title]]}));
    const sheet = JackPicker().openSheet({}, {
        id, compact, title: 'Add', Lens: JackLens, obsidian: {Modal, Menu, Notice, setIcon},
        destinations: ['Queue', 'Index'], multi, keyOf: (row: Row) => row.title,
        sources: {local: {label: 'Coming soon', rows: () => rows, schema: defineSchema({text: ['title']}),
            item: (row: Row) => row, ...(multi && {preview})}}, commit,
    });
    close = () => sheet.close();
    const root: HTMLElement = sheet.picker.root;
    const button = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!;
    button('.jp-view button:last-child').click();
    const foot = button('.jp-foot');
    const pick = (index: number) => button(`.jp-card[data-index="${index}"]`).click();
    const save = () => button('.jp-foot .mod-cta').click();
    const idle = () => foot.classList.contains('is-post-save-idle');
    return {sheet, root, foot, pick, save, idle, button, preview, menuItems};
}

it.each(['movie-add', 'tv-add', 'book-add', 'game-add'])('collapses compact %s only after success and expands on the next pick', async id => {
    const f = setup(async () => saved, true, id);
    expect(f.idle()).toBe(false);
    f.button('.jp-foot [data-value="Index"]').click();
    f.pick(0);
    const results = f.button('.jp-results');
    results.scrollTop = 127;
    // Simulate layout clamping the scroll position while the list is empty.
    const empty = results.empty.bind(results);
    results.empty = () => {empty(); results.scrollTop = 0;};
    f.save();
    await Promise.resolve();
    expect(results.scrollTop).toBe(127);
    expect(f.idle()).toBe(true);
    expect(f.foot.querySelector('.jp-link')?.textContent).toBe('1 added');
    expect(f.root.querySelector('[aria-selected=true]')).toBeNull();
    expect(f.button('.jp-foot [data-value="Index"]').getAttribute('aria-pressed')).toBe('true');
    expect([...f.root.querySelectorAll('.jp-card .jp-name')].map(el => el.textContent)).toEqual(['Paper Kite', 'Paper Moon']);
    results.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
    expect(f.button('.jp-grid').getAttribute('aria-activedescendant')).toBe(f.button('.jp-card[data-index="1"]').id);
    expect(f.idle()).toBe(true);
    f.sheet.added.pop(); // Simulate the queue retiring its last receipt on Undo.
    f.sheet.picker.refreshFooter();
    expect(f.foot.querySelector('.jp-link')).toBeNull();
    expect(f.idle()).toBe(true);
    f.pick(1);
    expect(f.idle()).toBe(false);
    expect(f.button('.jp-foot .mod-cta').disabled).toBe(false);
});

it('owns one live saved count across redraws; its menu follows current files and never targets a hidden or foreign step', async () => {
    const f = setup(async () => ({queued: true}));
    const first = {basename: 'First'}, replacement = {basename: 'Replacement'};
    f.sheet.added.push(first);
    f.sheet.picker.refreshFooter();
    const count = f.button('.jp-summary .jp-link');
    expect(f.sheet.savedReceiptTarget([first])).toBe(count);
    f.pick(0);
    f.sheet.picker.refresh();
    expect(f.button('.jp-summary .jp-link')).toBe(count);
    expect(count.parentElement?.firstElementChild).not.toBe(count); // Summary remains before the link.
    f.sheet.added.splice(0, 1, replacement);
    f.sheet.picker.refreshFooter();
    expect(f.sheet.savedReceiptTarget([first])).toBeUndefined();
    expect(f.sheet.savedReceiptTarget([replacement])).toBe(count);
    count.click();
    expect(f.menuItems).toEqual(['Replacement']);
    f.root.hidden = true;
    expect(f.sheet.savedReceiptTarget([replacement])).toBeUndefined();
    f.root.hidden = false;
    f.sheet.added.push(first);
    f.sheet.picker.refreshFooter();
    const both = f.button('.jp-summary .jp-link');
    expect(both).not.toBe(count);
    expect(count.isConnected).toBe(false);
    expect(both.textContent).toBe('2 added');
    expect(f.sheet.savedReceiptTarget([first, replacement])).toBe(both);
    f.sheet.close();
    expect(f.sheet.savedReceiptTarget([first, replacement])).toBeUndefined();
});

it.each([{failures: [{}]}, {queued: true, retainSelection: true}, {handedOff: true}])('keeps the draft for %j', async result => {
    const f = setup(async () => result);
    f.pick(0);
    f.save();
    await Promise.resolve();
    expect(f.idle()).toBe(false);
    expect(f.button('.is-selected .jp-name').textContent).toBe('Paper Kite');
});

it.each([0, 1])('keeps a newer pick at index %i when an earlier save settles', async index => {
    let finish!: (value: unknown) => void;
    const f = setup(() => new Promise(resolve => {finish = resolve;}));
    f.pick(0);
    f.save();
    if (!index) f.pick(0);
    f.pick(index);
    finish(saved);
    await Promise.resolve();
    expect(f.idle()).toBe(false);
    expect(f.button('.is-selected').dataset.index).toBe(String(index));
    expect(f.button('.jp-foot .mod-cta').disabled).toBe(false);
});

it('keeps compact batch Add available and restores Preview when one movie remains', async () => {
    const commit = vi.fn(async () => ({files: [{basename: 'Paper Kite'}, {basename: 'Paper Moon'}]}));
    const f = setup(commit, true, 'movie-add', true);
    const preview = () => f.foot.querySelector<HTMLButtonElement>('.jp-show-detail');
    const selected = () => [...f.root.querySelectorAll('[role=option][aria-selected=true] .jp-name')]
        .map(row => row.textContent);
    f.pick(0);
    expect(preview()?.getAttribute('aria-label')).toBe('Preview Paper Kite');
    f.pick(1);
    expect(selected()).toEqual(['Paper Kite', 'Paper Moon']);
    expect(f.foot.querySelector('.jp-summary')?.textContent).toBe('2 items selected');
    expect(preview()).toBeNull();
    expect(f.button('.jp-foot .mod-cta').disabled).toBe(false);
    expect(f.preview).not.toHaveBeenCalled();

    f.pick(0);
    expect(selected()).toEqual(['Paper Moon']);
    expect(preview()?.getAttribute('aria-label')).toBe('Preview Paper Moon');
    f.pick(0);
    expect(preview()).toBeNull();
    f.save();
    await vi.waitFor(() => expect(f.foot.querySelector('.jp-link')?.textContent).toBe('2 added'));
    expect(commit).toHaveBeenCalledExactlyOnceWith([{title: 'Paper Moon'}, {title: 'Paper Kite'}], 'Queue', f.sheet);
    expect(selected()).toEqual([]);
});

it('does not treat queue submission as success', async () => {
    const f = setup(async () => ({queued: true}));
    f.pick(0);
    f.save();
    await Promise.resolve();
    expect(f.root.querySelector('.is-selected')).toBeNull();
    expect(f.idle()).toBe(false);
    f.sheet.added.push(...saved.files);
    f.sheet.picker.refreshFooter();
    expect(f.idle()).toBe(true);
});

it.each([[false, 'movie-add'], [true, 'other']] as const)('leaves compact=%s %s unchanged', async (compact, id) => {
    const f = setup(async () => saved, compact, id);
    f.pick(0);
    f.save();
    await Promise.resolve();
    expect(f.idle()).toBe(false);
});

it('returns focus from Add before disabling it and preserves keyboard navigation through the grid refresh', async () => {
    const f = setup(async () => saved);
    f.pick(1);
    const grid = f.button('.jp-grid');
    const focus = vi.spyOn(grid, 'focus');
    f.button('.jp-foot .mod-cta').focus();
    f.save();
    expect(focus).toHaveBeenCalledWith({preventScroll: true});
    expect(document.activeElement).toBe(grid);
    await Promise.resolve();
    const refreshed = f.button('.jp-grid');
    expect(document.activeElement).toBe(refreshed);
    expect(refreshed.getAttribute('aria-activedescendant')).toBe(f.button('[data-index="1"]').id);
    refreshed.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true}));
    expect(refreshed.getAttribute('aria-activedescendant')).toBe(f.button('[data-index="0"]').id);
    expect(f.idle()).toBe(true);
});

it('does not refocus results after another control receives focus during a save', async () => {
    const f = setup(async () => saved);
    f.pick(0);
    f.button('.jp-foot .mod-cta').focus();
    f.save();
    f.sheet.picker.input.focus();
    await Promise.resolve();
    expect(document.activeElement).toBe(f.sheet.picker.input);
});

it('leaves focus alone when the pointer activates Add without focusing it', async () => {
    const f = setup(async () => saved);
    f.pick(0);
    f.sheet.picker.input.focus();
    f.save();
    expect(document.activeElement).toBe(f.sheet.picker.input);
    await Promise.resolve();
    expect(document.activeElement).toBe(f.sheet.picker.input);
});

it('replaces only a failed poster, preserving the selected check and saved badge', () => {
    installObsidianDom();
    vi.stubGlobal('localStorage', {getItem: () => null, setItem: vi.fn()});
    const host = document.body.createDiv();
    const picker = JackPicker().mount(host, {
        obsidian: {setIcon(el: HTMLElement, name: string) {
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.dataset.icon = name;
            el.replaceChildren(svg);
        }},
        Lens: JackLens, schema: defineSchema({text: ['title']}),
        id: 'movie-add:soon', mediaKind: 'movie', title: 'Coming soon', compact: true, view: 'grid',
        rows: [{title: 'Paper Kite'}], isSelected: () => true,
        item: (row: {title: string}) => ({...row, cover: 'https://image.tmdb.org/t/p/w342/test.jpg', icon: 'film', badge: 'Index'}),
    });
    close = () => {picker.destroy(); host.remove();};
    const cover = host.querySelector<HTMLElement>('.jp-card.is-selected .jp-cover')!;
    const badge = cover.querySelector('.jp-badge');
    const check = cover.querySelector('.jp-check');
    expect(badge?.textContent).toBe('Index');
    expect(check?.querySelector('[data-icon=check]')).toBeTruthy();
    cover.querySelector('img')!.dispatchEvent(new Event('error'));
    expect(cover.querySelector('img')).toBeNull();
    expect(cover.querySelector(':scope > svg[data-icon=film]')).toBeTruthy();
    expect(cover.querySelector('.jp-check')).toBe(check);
    expect(cover.querySelector('.jp-badge')).toBe(badge);
});
