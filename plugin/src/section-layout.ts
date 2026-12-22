import {Menu, setIcon, type App} from 'obsidian';
import {bindOwnedRoot} from './mobile-sheet';






export type SectionLayout = 'cards' | 'table';
/** The parts of Obsidian's Bases query controller the switch uses; checked before anything is called. */
interface ViewController {
    selectView(name: string): void;
    getQueryViewNames(): string[];
    viewName?: string;
    query?: {views?: Array<{type?: unknown; name?: unknown}>; toString?(): string};
    currentFile?: {path?: string} | null;
    viewHeaderEl?: HTMLElement;
    register?(callback: () => void): void;
}
/** Obsidian's (internal) toolbar sections behind the phone's Display menu; checked before anything is called. */
interface ToolbarSection {toolbarItem?: {name?: unknown; icon?: unknown; enabled?: unknown}; createPage?: unknown}
interface QuietParts {
    displayMenu?: {open?: unknown};
    sortMenu?: ToolbarSection; groupMenu?: ToolbarSection; filterMenu?: ToolbarSection; propertyMenu?: ToolbarSection;
    searchMenu?: {open?: unknown};
    newItemMenu?: {toggle?: unknown};
}
const SECTIONS = ['sortMenu', 'groupMenu', 'filterMenu', 'propertyMenu'] as const;
/** The four sections, the Display menu, Search and New, or null when this Obsidian lacks any of them. */
function quietParts(c: ViewController & QuietParts): {sections: Array<{name: string; icon: string; enabled: boolean; section: object}>; display: (section: object) => void; search: () => void; create: () => void} | null {
    const open = c.displayMenu?.open, search = c.searchMenu?.open, toggle = c.newItemMenu?.toggle;
    if (typeof open !== 'function' || typeof search !== 'function' || typeof toggle !== 'function') return null;
    const sections = [];
    for (const key of SECTIONS) {
        const section = c[key], item = section?.toolbarItem;
        if (!section || !item || typeof section.createPage !== 'function' || typeof item.name !== 'string' || typeof item.icon !== 'string') return null;
        sections.push({name: item.name, icon: item.icon, enabled: item.enabled !== false, section});
    }
    return {sections, display: section => (open as (s: object) => void).call(c.displayMenu, section), search: () => (search as () => void).call(c.searchMenu), create: () => (toggle as () => void).call(c.newItemMenu)};
}

interface ControllerLifetime {disposed: boolean; managed: boolean; cleanup?: () => void}
interface ToolbarGeneration {valid(): boolean; dispose(): void}


function moreButton(app: App, bar: HTMLElement, c: ViewController & QuietParts, lifetime: ControllerLifetime, toolbarIsCurrent: () => boolean): ToolbarGeneration | null {
    const parts = quietParts(c);
    if (!lifetime.managed || lifetime.disposed || !parts || bar.querySelector(':scope > .library-section-more')) return null;
    const win = bar.ownerDocument.defaultView!;
    const button = bar.createEl('button', {cls: 'bases-toolbar-item library-section-more', attr: {type: 'button'}});
    setIcon(button.createSpan({cls: 'library-section-more-icon', attr: {'aria-hidden': 'true'}}), 'more-horizontal');
    button.createSpan({cls: 'library-visually-hidden', text: 'More'});
    const releaseAppearance = bindOwnedRoot(app, button);
    let disposed = false, ownedMenu: Menu | null = null;
    const pending = new Set<number>();
    const valid = (): boolean => !disposed && toolbarIsCurrent() && button.parentElement === bar;
    const dispose = (): void => {
        if (disposed) return;
        disposed = true;
        for (const timer of pending) win.clearTimeout(timer);
        pending.clear();
        const menu = ownedMenu;
        ownedMenu = null;
        menu?.hide();
        releaseAppearance?.();
        button.remove();
    };
    const current = (): boolean => {if (valid()) return true; dispose(); return false;};
    // Obsidian's popovers close on any window click that isn't prevented, and open on the item they belong to; so each
    // accepted choice prevents its click and runs once that click has finished, only for its live toolbar generation.
    button.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        if (!current()) return;
        const menu = new Menu();
        ownedMenu = menu;
        menu.onHide(() => {if (ownedMenu === menu) ownedMenu = null;});
        let accepted = false;
        const later = (run: () => void) => (choice: MouseEvent | KeyboardEvent) => {
            choice.preventDefault();
            if (accepted || !current()) return;
            accepted = true;
            const timer = win.setTimeout(() => {
                pending.delete(timer);
                if (current()) run();
            }, 0);
            pending.add(timer);
        };
        for (const {name, icon, enabled, section} of parts.sections) menu.addItem(item => item.setTitle(`${name}…`).setIcon(icon).setDisabled(!enabled).onClick(later(() => parts.display(section))));
        menu.addSeparator();
        menu.addItem(item => item.setTitle('Search').setIcon('search').onClick(later(parts.search)));
        menu.addSeparator();
        menu.addItem(item => item.setTitle('New note').setIcon('plus').onClick(later(parts.create)));
        const rect = button.getBoundingClientRect();
        menu.showAtPosition({x: rect.right, y: rect.bottom + 4, left: true}, button.ownerDocument);
    });
    return {valid, dispose};
}

const KEY = 'library-section-layout:';
const adopted = new WeakSet<object>();
const LAYOUTS: Array<[SectionLayout, string, string]> = [['cards', 'Cards', 'layout-grid'], ['table', 'Table', 'table-2']];

const isController = (value: unknown): value is ViewController => {
    const c = value as Partial<ViewController> | null;
    return Boolean(c) && typeof c!.selectView === 'function' && typeof c!.getQueryViewNames === 'function';
};
const fnv = (text: string): string => {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
};

/** The view a section shows for a layout: its first view for cards, its "Table" view (or first table) for table. */
export function layoutView(c: ViewController, layout: SectionLayout): string | null {
    const names = c.getQueryViewNames();
    if (!names.length) return null;
    if (layout === 'cards') return names[0];
    const tables = (c.query?.views ?? []).filter(v => v.type === 'table' && typeof v.name === 'string').map(v => v.name as string);
    const table = tables.includes('Table') ? 'Table' : tables[0];
    // A section with no table, or whose only view is its table, has nothing to switch.
    return table && table !== names[0] ? table : null;
}

/** A section is its note plus what its Base selects (filters and formulas, not its views), the same in either mode. */
export function sectionKey(c: ViewController): string | null {
    const path = typeof c.currentFile?.path === 'string' ? c.currentFile.path : '';
    let source = '';
    try { source = String(c.query?.toString?.() ?? ''); } catch { /* unkeyed: the switch still works for this visit */ }
    const selects = source.split(/^views:/mu)[0].trim();
    return path && selects ? `${KEY}${path}#${fnv(`${selects}\n${c.getQueryViewNames()[0] ?? ''}`)}` : null;
}

export function storedLayout(app: App, key: string): SectionLayout {
    try { return app.loadLocalStorage(key) === 'table' ? 'table' : 'cards'; } catch { return 'cards'; }
}
const shown = (c: ViewController): SectionLayout => (c.viewName !== undefined && c.viewName === layoutView(c, 'table') ? 'table' : 'cards');
function apply(c: ViewController, layout: SectionLayout): void {
    const target = layoutView(c, layout);
    if (target && target !== c.viewName) c.selectView(target);
}

/** The section switches now, and this device remembers it. */
export function setSectionLayout(app: App, c: ViewController, key: string | null, layout: SectionLayout): void {
    if (key) { try { app.saveLocalStorage(key, layout === 'table' ? 'table' : null); } catch { /* applies for this visit */ } }
    try { apply(c, layout); } catch { /* a section mid-teardown keeps its view */ }
}

function mark(group: HTMLElement, layout: SectionLayout): void {
    group.querySelectorAll<HTMLElement>('.library-section-layout-option').forEach(option => {
        const pressed = String(option.dataset.layout === layout);
        if (option.getAttribute('aria-pressed') !== pressed) option.setAttribute('aria-pressed', pressed);
    });
}

let labelSeq = 0;
// Obsidian has no segmented control, so two pressed-state buttons share one track, as a system segmented control.
export function layoutSwitch(bar: HTMLElement, current: SectionLayout, onChange: (layout: SectionLayout) => void): HTMLElement {
    const group = bar.createDiv({cls: 'bases-toolbar-item library-section-layout', attr: {role: 'group'}});
    const id = `library-section-layout-${++labelSeq}`;
    group.createSpan({cls: 'library-visually-hidden', text: 'Layout', attr: {id}});
    group.setAttribute('aria-labelledby', id);
    for (const [layout, text, icon] of LAYOUTS) {
        const option = group.createEl('button', {cls: 'library-section-layout-option', attr: {type: 'button', 'data-layout': layout}});
        setIcon(option.createSpan({cls: 'library-section-layout-icon', attr: {'aria-hidden': 'true'}}), icon);
        option.createSpan({cls: 'library-section-layout-label', text});
        option.addEventListener('click', event => {
            event.stopPropagation();
            if (option.getAttribute('aria-pressed') === 'true') return;
            mark(group, layout);
            onChange(layout);
        });
    }
    mark(group, current);
    return group;
}
function buildSwitch(app: App, c: ViewController, key: string | null, bar: HTMLElement, managed: boolean, toolbarIsCurrent: () => boolean): ToolbarGeneration {
    let disposed = false;
    const group = layoutSwitch(bar, shown(c), layout => {
        if (valid()) setSectionLayout(app, c, key, layout);
    });
    const valid = () => !disposed && toolbarIsCurrent() && group.parentElement === bar;
    const releaseAppearance = managed ? bindOwnedRoot(app, group) : undefined;
    return {valid, dispose: () => {
        disposed = true;
        releaseAppearance?.();
        group.remove();
    }};
}
export const connectionsLayout = (app: App): SectionLayout => storedLayout(app, KEY + 'connections');
export function setConnectionsLayout(app: App, layout: SectionLayout): void {
    app.saveLocalStorage(KEY + 'connections', layout === 'table' ? 'table' : null);
}

/** The switch lives at the end of the Base's own toolbar and follows its view, whichever menu changed it. */
function mountToolbar(app: App, c: ViewController, key: string | null, hasTable: boolean, lifetime: ControllerLifetime): void {
    const header = c.viewHeaderEl;
    const win = header?.ownerDocument.defaultView;
    if (!header || !win) return;
    let more: ToolbarGeneration | null = null, layout: ToolbarGeneration | null = null;
    const draw = (): void => {
        if (more && !more.valid()) {more.dispose(); more = null;}
        if (layout && !layout.valid()) {layout.dispose(); layout = null;}
        if (lifetime.disposed || c.viewHeaderEl !== header) return;
        const bar = header.querySelector<HTMLElement>('.bases-toolbar');
        if (!bar || !header.isConnected || header.hidden || bar.hidden) return;
        const toolbarIsCurrent = () => !lifetime.disposed && c.viewHeaderEl === header && header.isConnected &&
            !header.hidden && !bar.hidden && header.querySelector('.bases-toolbar') === bar;
        if (hasTable) {
            const group = bar.querySelector<HTMLElement>(':scope > .library-section-layout');
            if (group) mark(group, shown(c)); else layout = buildSwitch(app, c, key, bar, lifetime.managed, toolbarIsCurrent);
        }
        if (!more) more = moreButton(app, bar, c, lifetime, toolbarIsCurrent);
    };
    const observer = new win.MutationObserver(draw);
    lifetime.cleanup = () => {
        observer.disconnect();
        more?.dispose(); more = null;
        layout?.dispose(); layout = null;
    };
    draw();
    if (!lifetime.disposed) observer.observe(header, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden']});
}

/** A Base's controller, seen once: it starts in its section's remembered layout and gets its switch. */
export function adoptController(app: App, value: unknown): void {
    if (!isController(value) || adopted.has(value)) return;
    adopted.add(value);
    const lifetime: ControllerLifetime = {disposed: false, managed: typeof value.register === 'function'};
    if (lifetime.managed) value.register!(() => {
        if (lifetime.disposed) return;
        lifetime.disposed = true;
        lifetime.cleanup?.();
    });
    // The controller finishes creating its first view; the switch lands before the section paints.
    queueMicrotask(() => {
        if (lifetime.disposed) return;
        try {
            const hasTable = layoutView(value, 'table') !== null;
            const key = hasTable ? sectionKey(value) : null;
            if (hasTable && key && storedLayout(app, key) === 'table') apply(value, 'table');
            mountToolbar(app, value, key, hasTable, lifetime);
        } catch { /* the Base keeps Obsidian's own toolbar */ }
    });
}

/** Bases whose first view is Obsidian's own (YouTube's cards) are found from the note's view: Obsidian's (internal)
 *  component tree, read only, checked for the controller methods before anything is called. */
export function adoptFrom(app: App, view: unknown): void {
    const seen = new Set<unknown>();
    const walk = (node: unknown, depth: number): void => {
        if (!node || typeof node !== 'object' || seen.has(node) || depth > 16) return;
        seen.add(node);
        if (isController(node)) adoptController(app, node);
        const children = (node as {_children?: unknown})._children;
        if (Array.isArray(children)) for (const child of children) walk(child, depth + 1);
    };
    walk(view, 0);
}
