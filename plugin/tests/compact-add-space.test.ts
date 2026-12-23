import {afterEach, expect, it, vi} from 'vitest';
import JackPicker from '../vendor/add-media/JackPicker.js';
import {JackLens, defineSchema} from '../src/lens';
import {installObsidianDom, setIcon} from './obsidian-mock';

afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

function picker(mediaKind: string, locked = false, genres = false) {
    installObsidianDom();
    const storage = {getItem: vi.fn(() => null), setItem: vi.fn()};
    vi.stubGlobal('localStorage', storage);
    const entries = new Map<string, () => void>();
    class MenuItem {
        private name = '';
        setTitle(value: string) { this.name = value; return this; }
        setChecked() { return this; }
        setIcon() { return this; }
        onClick(run: () => void) { entries.set(this.name, run); return this; }
    }
    class Menu {
        constructor() { entries.clear(); }
        addItem(build: (item: MenuItem) => void) { build(new MenuItem()); }
        addSeparator = vi.fn();
        showAtPosition = vi.fn();
    }
    let destination = 'Queue', details = false;
    const change = vi.fn((value: string) => { destination = value; });
    const manual = vi.fn(), openDetails = vi.fn(), save = vi.fn(), source = vi.fn();
    const rows = [
        {title: 'Paper Kite', ...(genres && {genre: ['Comedy']})},
        {title: 'Paper Moons', ...(genres && {genre: ['Drama']})},
    ];
    const api = JackPicker().mount(document.body, {
        obsidian: {Menu, setIcon}, Lens: JackLens, schema: defineSchema({text: ['title'], fields: {genre: {type: 'multi', label: 'Genre'}}}),
        id: mediaKind + '-add:test', mediaKind, title: 'Add ' + mediaKind, compact: true,
        scopes: [{key: 'search', label: 'Search'}, {key: 'local', label: 'Library'}],
        scope: 'search', onScope: source, facets: ['genre'], rows, item: (row: typeof rows[number]) => row,
        lens: {text: 'Paper'}, placeholder: () => 'Search 2 titles', isSelected: () => false,
        footer: {
            destinations: ['Queue', 'Backlog', 'Index', 'Watching', 'Completed'], lockDestination: locked,
            destination: () => destination, onDestination: change, onPrimary: save,
            secondary: () => details ? {text: 'Details…', run: openDetails} : {text: 'Add without lookup', run: manual},
        },
    });
    const root: HTMLElement = api.root;
    const button = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!;
    return {api, root, entries, button, storage, manual, openDetails, save, source, change,
        showDetails() { details = true; api.refreshFooter(); }};
}

it.each(['movie', 'tv', 'book', 'game'])('keeps one destination and one secondary action across %s layout changes', kind => {
    const f = picker(kind);
    const choice = f.root.querySelector<HTMLSelectElement>('.jp-foot select.jp-destination')!;
    expect(document.getElementById(choice.getAttribute('aria-labelledby')!)?.textContent).toBe('Add to');
    const results = f.root.querySelector<HTMLElement>('.jp-results > [role="listbox"]')!;
    expect(results.hasAttribute('aria-label')).toBe(false);
    expect(document.getElementById(results.getAttribute('aria-labelledby')!)?.textContent).toBe('Add ' + kind);
    expect(choice.value).toBe('Queue');
    expect(f.root.querySelector('.jp-filters')).toBeNull();
    expect(f.root.querySelector('.jp-source-line .jp-match-count')?.textContent).toBe('2 matches');
    const manual = f.button('.jp-head .jp-secondary');
    expect(manual.textContent).toBe('Manual');
    expect(manual.getAttribute('aria-label')).toBe('Add without lookup');
    expect(manual.querySelector('.jp-manual-icon[data-icon=pen-line][aria-hidden=true]'))
        .not.toBeNull();
    expect(f.root.querySelector('.jp-actions .mod-cta')?.textContent).toBe('Add');
    manual.click();
    expect(f.manual).toHaveBeenCalledOnce();
    choice.value = 'Completed';
    choice.dispatchEvent(new Event('change', {bubbles: true}));
    f.root.hidden = true;
    choice.value = 'Backlog';
    choice.dispatchEvent(new Event('change', {bubbles: true}));
    f.root.hidden = false;
    f.api.refreshFooter();
    expect(choice.value).toBe('Completed');
    const label = kind === 'movie' ? 'Watched' : 'Finished';
    expect(choice.selectedOptions[0].textContent).toBe(label);
    expect(f.button('.jp-actions [aria-pressed=true]').textContent).toBe(label);
    expect(f.change).toHaveBeenCalledExactlyOnceWith('Completed');
    expect(f.button('.jp-actions [aria-pressed=true]').dataset.value).toBe('Completed');
    f.showDetails();
    expect(f.button('.jp-foot .jp-actions .jp-secondary')).toBe(manual);
    expect(manual.textContent).toBe('Details…');
    expect(manual.hasAttribute('aria-label')).toBe(false);
    manual.click();
    expect(f.openDetails).toHaveBeenCalledOnce();
    f.api.changeLayout(false);
    f.api.refreshFooter();
    // The wide detail layout also uses this control when the segments cannot fit.
    expect(choice.isConnected).toBe(true);
    expect(f.root.querySelectorAll('.jp-destination')).toHaveLength(1);
    choice.hidden = true;
    choice.dispatchEvent(new Event('change'));
    expect(f.change).toHaveBeenCalledOnce();
    choice.hidden = false;
    expect(f.root.querySelector('.jp-bar > .jp-seg-source')).toBeTruthy();
    expect(f.root.querySelector('.jp-facets .jp-match-count')?.textContent).toBe('2 matches');
    f.button('.jp-actions button[data-value=Index]').click();
    f.api.changeLayout(true);
    f.api.refreshFooter();
    expect(choice.value).toBe('Index');
    expect(f.root.querySelectorAll('.jp-match-count')).toHaveLength(1);
    expect(f.api.input.value).toBe('Paper');
    expect(f.save).not.toHaveBeenCalled();
    f.button('.jp-foot .jp-actions .mod-cta').click();
    expect(f.save).toHaveBeenCalledOnce();
    expect(f.storage.setItem).not.toHaveBeenCalled();
    f.api.destroy();
});

it.each(['movie', 'tv', 'book', 'game'])('keeps the %s search hint short beside a phone filter, including after a resize', kind => {
    const f = picker(kind);
    const {input} = f.api;
    const filter = {key: 'genre', op: 'is', values: ['Comedy'], negate: false};
    expect(input.placeholder).toBe('Search 2 titles');
    expect(f.root.querySelector('.jp-filters')).toBeNull();
    f.api.setLens({text: '', tokens: [filter]});
    expect(f.root.querySelector('.jp-token')?.textContent).toContain('Comedy');
    const filters = f.button('.jp-bar > .jp-facets > .jp-filters');
    expect(filters?.textContent).toBe('Filters · 1');
    expect(f.root.querySelector('.jp-head .jp-filters')).toBeNull();
    expect(input.placeholder).toBe('Search');
    expect(document.getElementById(input.getAttribute('aria-labelledby')!)?.textContent).toBe('Search and filter');
    input.focus();
    input.value = 'Paper';
    input.setSelectionRange(1, 4);
    f.api.changeLayout(false);
    expect(input.placeholder).toBe('Search 2 titles');
    f.api.changeLayout(true);
    expect(input.placeholder).toBe('Search');
    expect(document.activeElement).toBe(input);
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['Paper', 1, 4]);
    f.button('.jp-token button').click();
    expect(input.placeholder).toBe('Search 2 titles');
    expect(input.value).toBe('Paper');
    expect(f.root.querySelector('.jp-filters')).toBeNull();
    expect(f.storage.setItem).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
    f.api.destroy();
});

it.each(['movie', 'tv', 'book', 'game'])('keeps %s available filter choices in the search row on a locked destination', kind => {
    const f = picker(kind, true, true);
    expect(f.root.querySelector('select.jp-destination, .jp-foot button[data-value]')).toBeNull();
    const filters = f.button('.jp-bar > .jp-facets > .jp-filters');
    expect(filters?.textContent).toBe('Filters');
    filters.click();
    expect([...f.entries.keys()]).toContain('Genre');
    f.button('.jp-head .jp-secondary').click();
    expect(f.manual).toHaveBeenCalledOnce();
    f.showDetails();
    f.button('.jp-foot .jp-secondary').click();
    expect(f.openDetails).toHaveBeenCalledOnce();
    f.button('.jp-foot .mod-cta').click();
    expect(f.save).toHaveBeenCalledOnce();
    expect(f.change).not.toHaveBeenCalled();
    f.api.destroy();
});

it('routes short-sheet menus through the existing view and source handlers and drops stale callbacks', () => {
    const f = picker('movie', true);
    expect(f.root.querySelector('.jp-destination')).toBeNull();
    // jsdom has no container queries. Model the collapsed view segment.
    f.root.querySelector<HTMLElement>('.jp-view')!.hidden = true;
    f.button('.jp-tool').click();
    const list = f.entries.get('List')!;
    f.entries.get('Posters')!();
    expect(f.root.querySelectorAll('.jp-card')).toHaveLength(2);
    expect(f.storage.setItem).toHaveBeenCalledOnce();
    f.button('.jp-source-menu').click();
    const local = f.entries.get('Library')!;
    f.root.setAttribute('inert', '');
    local();
    list();
    expect(f.source).not.toHaveBeenCalled();
    expect(f.storage.setItem).toHaveBeenCalledOnce();
    f.root.removeAttribute('inert');
    local();
    expect(f.source).toHaveBeenCalledExactlyOnceWith('local', 'Paper');
    f.api.destroy();
    local();
    list();
    expect(f.storage.setItem).toHaveBeenCalledOnce();
    expect(f.source).toHaveBeenCalledOnce();
});
