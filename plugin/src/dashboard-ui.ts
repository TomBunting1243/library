import {Menu, setIcon, type App, type Component} from 'obsidian';




/** jack-ui / media-pages icon: Obsidian's setIcon inside the jui glyph holder. */
export function glyph(parent: HTMLElement, name: string, cls = ''): HTMLSpanElement {
    const holder = parent.createSpan({cls: `jui-glyph ${cls}`.trim(), attr: {'aria-hidden': 'true'}});
    setIcon(holder, name);
    return holder;
}
/** Visually hidden text that names a control (Obsidian shows aria-labels as tooltips). */
export function hiddenText(parent: HTMLElement, text: string): HTMLSpanElement { return parent.createSpan({cls: 'library-visually-hidden', text}); }
let labelSeq = 0;
/** A visually hidden label for a non-text element (aria-labelledby, not aria-label). */
export function hiddenLabel(parent: HTMLElement, target: HTMLElement, text: string): void {
    const id = `library-dash-label-${++labelSeq}`;
    parent.createSpan({cls: 'library-visually-hidden', text, attr: {id}});
    target.setAttribute('aria-labelledby', id);
}

export type MenuEntry = '-' | {label: string; icon?: string; disabled?: boolean; run: () => unknown};
export function menuFrom(anchor: HTMLElement, entries: MenuEntry[]): Menu {
    const menu = new Menu();
    entries.forEach(entry => {
        if (entry === '-') menu.addSeparator();
        else menu.addItem(item => item.setTitle(entry.label).setIcon(entry.icon ?? 'circle').setDisabled(Boolean(entry.disabled)).onClick(() => { void entry.run(); }));
    });
    const rect = anchor.getBoundingClientRect();
    menu.showAtPosition({x: rect.left, y: rect.bottom + 4}, anchor.doc);
    return menu;
}

/* ------------------------------------------------------------ live (jack-ui.js) */

/**
 * Re-render when a note this view depends on changes, or on "jack:refresh" (the Sync button), after `delay`.
 * Skipped while the block is off-screen; it catches up when it scrolls into view. Cleaned up with `scope`.
 */
export function live(app: App, scope: Component, root: HTMLElement, depends: (path: string) => boolean, rerun: () => void,
    {delay = 700, watch}: {delay?: number; watch?: (schedule: () => void) => () => void} = {}): void {
    const win = root.win ?? window;
    const Observer = (win as unknown as {IntersectionObserver?: typeof IntersectionObserver}).IntersectionObserver;
    let timer = 0;
    let waiting: IntersectionObserver | null = null;
    const visible = () => root.isConnected && (typeof root.checkVisibility === 'function' ? root.checkVisibility() : root.offsetParent !== null);
    const rerunWhenVisible = () => {
        if (waiting || !root.isConnected || !Observer) return;
        const observer = waiting = new Observer(entries => {
            if (!entries.some(entry => entry.isIntersecting)) return;
            observer.disconnect();
            waiting = null;
            rerun();
        });
        observer.observe(root);
    };
    const schedule = (wait = delay) => {
        win.clearTimeout(timer);
        timer = win.setTimeout(() => {
            if (!root.isConnected) return;
            if (visible()) rerun(); else rerunWhenVisible();
        }, wait);
    };
    scope.register(() => { waiting?.disconnect(); waiting = null; win.clearTimeout(timer); });
    if (watch) scope.register(watch(() => schedule()));
    else scope.registerEvent(app.metadataCache.on('changed', file => { if (depends(file.path)) schedule(); }));
    scope.registerEvent(app.workspace.on('jack:refresh' as 'quit', () => schedule(60)));
}


export function typographicCover(cover: HTMLElement, title: string, icon: string): void {
    cover.empty();
    cover.addClass('is-typographic');
    cover.createSpan({cls: 'fp-cover-typo', text: title});
    glyph(cover, icon, 'fp-cover-glyph');
}
