import {setIcon, type App, type TFile} from 'obsidian';
import {editorMedia} from './editor-media';
import {baseTitleMedium, selectionSnapshot} from './base-order';
import type {Medium} from './media-lens-schemas';
import type {MediaFolderRevision} from './media-folders';
import {ProductionEdits, productionTarget} from './production-edits';
import {bindOwnedRoot} from './mobile-sheet';






interface SelectionScope {
    read: () => MediaFolderRevision;
    member: (medium: Medium, file: TFile) => boolean;
}
const scopes = new WeakMap<App, SelectionScope>();
export function installSelectionScope(app: App, read: SelectionScope['read'], member: SelectionScope['member']): () => void {
    const scope = {read, member};
    scopes.set(app, scope);
    return () => {if (scopes.get(app) === scope) scopes.delete(app);};
}

export class HubSelection {
    private chosen = new Set<string>();
    private anchor = '';
    /** What the last `extend` added, so the next one from the same anchor replaces it rather than adding to it. */
    private range: string[] = [];
    private selecting = false;
    /** Shared by the poster capture handler and the tab bar's window listener. */
    overlayOwnsEscape?: (event: KeyboardEvent) => boolean;
    private listeners = new Set<() => void>();
    constructor(readonly host: HTMLElement) {}
    private app?: App;
    private readonly pins = new Map<string, () => boolean>();
    bind(app: App): void {this.app = app;}
    snapshot(file: TFile): string | undefined {
        if (!this.app || !scopes.has(this.app)) return;
        return selectionSnapshot(this.app.metadataCache.getFileCache(file)?.frontmatter ?? {});
    }
    private pin(path: string): (() => boolean) | undefined {
        const app = this.app, scope = app && scopes.get(app);
        if (!app || !scope) return () => true;
        const file = app.vault.getFileByPath(path);
        if (!file || !canSelect(app, file)) return;
        const {revision} = scope.read(), {mtime, size, ctime} = file.stat;
        const kind = editorMedia(app, file)?.kind, captured = this.snapshot(file);
        return () => scopes.get(app) === scope && revision === scope.read().revision && file.path === path
            && app.vault.getFileByPath(path) === file && file.stat.mtime === mtime && file.stat.size === size && file.stat.ctime === ctime
            && canSelect(app, file) && editorMedia(app, file)?.kind === kind && this.snapshot(file) === captured;
    }
    current(): boolean {return this.paths.every(path => this.pins.get(path)?.() !== false);}
    private admit(paths: readonly string[]): boolean {
        const fresh = new Map<string, () => boolean>();
        for (const path of paths) {
            if (this.chosen.has(path)) continue;
            const pin = this.pin(path);
            if (!pin) return false;
            fresh.set(path, pin);
        }
        for (const [path, pin] of fresh) this.pins.set(path, pin);
        return true;
    }
    get size(): number {return this.chosen.size;}
    /** Choosing is on: a tap chooses rather than opens. The phone's Select turns it on before anything is chosen. */
    get active(): boolean {return this.selecting || this.chosen.size > 0;}
    /** In the order they were chosen (Add to queue keeps it). */
    get paths(): string[] {return [...this.chosen];}
    has(path: string): boolean {return this.chosen.has(path);}
    begin(): void {if (this.selecting) return; this.selecting = true; this.emit();}
    toggle(path: string): void {
        if (!this.admit([path])) return;
        if (!this.chosen.delete(path)) this.chosen.add(path); else this.pins.delete(path);
        this.anchor = path; this.range = [];
        this.emit();
    }
    /** From the anchor to `path` in `order`, as a list shows them. No anchor in this list: just `path`. */
    extend(path: string, order: readonly string[]): void {
        const from = order.indexOf(this.anchor), to = order.indexOf(path);
        if (from < 0 || to < 0) {
            if (this.chosen.has(path)) this.emit(); else this.toggle(path);
            return;
        }
        const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
        if (!this.admit(range)) return;
        for (const old of this.range) {this.chosen.delete(old); if (!range.includes(old)) this.pins.delete(old);}
        this.range = range.filter(item => !this.chosen.has(item));
        for (const item of this.range) this.chosen.add(item);
        this.emit();
    }
    /** Back to these (a batch that failed keeps what you chose). */
    restore(paths: readonly string[]): void {if (!this.admit(paths)) return; this.chosen = new Set(paths); this.anchor = ''; this.range = []; this.emit();}
    clear(): void {
        if (!this.active) return;
        this.chosen.clear(); this.pins.clear(); this.anchor = ''; this.range = []; this.selecting = false;
        this.emit();
    }
    subscribe(listener: () => void): () => void {this.listeners.add(listener); return () => {this.listeners.delete(listener);};}
    private emit(): void {
        this.host.classList.toggle('library-selecting', this.active);
        for (const listener of [...this.listeners]) listener();
    }
}

const selections = new WeakMap<Element, HubSelection>();
let opened: ((selection: HubSelection) => void | Promise<void>) | null = null;
/** The bar's mount: told once for each tab's selection, the first time it goes active. */
export function onHubSelection(open: (selection: HubSelection) => void | Promise<void>): () => void {
    opened = open;
    return () => {if (opened === open) opened = null;};
}
/** The selection of the tab `el` is in; null outside a tab (a hover preview), where cards keep their old behaviour. */
export function selectionFor(el: Element, app?: App): HubSelection | null {
    const host = el.closest<HTMLElement>('.workspace-leaf-content');
    if (!host) return null;
    let selection = selections.get(host);
    if (!selection) {
        const made = new HubSelection(host);
        const arm = (): void => {
            const off = made.subscribe(() => {
                if (!made.active || !opened) return;
                off();
                void Promise.resolve().then(() => opened?.(made)).catch(() => {made.clear(); arm();});
            });
        };
        arm();
        selections.set(host, made);
        selection = made;
    }
    if (app) selection.bind(app);
    return selection;
}

/** A hub's own titles: real Library notes of a kind the batch writes. Playlists, seasons and previews are never chosen. */
export function canSelect(app: App, file: TFile): boolean {
    const media = editorMedia(app, file);
    if (!media || !['movie', 'tv-show', 'book', 'game'].includes(media.kind)) return false;
    const scope = scopes.get(app);
    if (!scope) return productionTarget(file);
    try {
        const fields = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        if (baseTitleMedium(file.path, fields) !== media.medium || !scope.member(media.medium, file)
            || media.medium !== 'book' && !productionTarget(file)) return false;
        selectionSnapshot(fields);
        ProductionEdits.forwardGuard(app, file, 'queue');
        return true;
    } catch {return false;}

}

/** A card's click, answered here when it is about choosing. True: it was, so the card doesn't open. */
export function selectGesture(event: MouseEvent, selection: HubSelection | null, path: string, can: boolean, order: () => readonly string[]): boolean {
    if (!selection) return false;
    const start = event.metaKey || event.ctrlKey || event.shiftKey;
    if (!selection.active && !start) return false;
    // Something that can't be chosen ignores a tap while choosing is on, and keeps Cmd-click's new tab while it's off.
    if (!can) return selection.active;
    if (event.shiftKey && selection.size) selection.extend(path, order()); else selection.toggle(path);
    return true;
}

const COVERS = '.library-poster-cover,.library-queue-cover,.fp-cover';
/** Draws a card's state. Only classes and one absolutely placed mark change, so nothing moves. */
export function paintSelected(card: HTMLElement, selected: boolean, can: boolean): void {
    card.classList.toggle('is-selectable', can);
    card.classList.toggle('is-selected', selected);
    const mark = card.querySelector<HTMLElement>('.library-select-mark');
    if (selected === Boolean(mark)) return;
    if (!selected) {mark?.remove(); return;}
    const made = card.ownerDocument.defaultView!.createSpan({cls: 'library-select-mark'});
    setIcon(made, 'check');
    made.createSpan({cls: 'library-visually-hidden', text: 'Selected'});
    (card.querySelector(COVERS) ?? card).append(made);
}

/** The phone's way in: Select at the end of a section's toolbar. The toolbar is Obsidian's and redraws, so it's put back. */
export function mountSelectButton(header: HTMLElement, selection: () => HubSelection | null, onDispose: (dispose: () => void) => void, app: App): void {
    const win = header.ownerDocument.defaultView;
    if (!win) return;
    let currentRow: {valid: () => boolean; dispose: () => void} | undefined;
    const draw = (): void => {
        if (currentRow?.valid()) return;
        currentRow?.dispose();
        currentRow = undefined;
        const bar = header.querySelector<HTMLElement>('.bases-toolbar');
        if (!bar || header.hidden || bar.hidden || bar.querySelector(':scope > .library-section-select-row')) return;
        const owned = bar.createDiv({cls: 'library-section-select-row'});
        const button = header.ownerDocument.defaultView!.createEl('button', {cls: 'bases-toolbar-item library-section-select', text: 'Select', attr: {type: 'button'}});
        if (!header.closest('.folio-hub')) {
            owned.classList.add('is-base-action');
            button.setAttribute('aria-label', 'Select');
            button.replaceChildren();
            const icon = button.createSpan({cls: 'library-section-select-icon', attr: {'aria-hidden': 'true'}});
            setIcon(icon, 'list-checks');
            button.createSpan({cls: 'library-section-select-label', text: 'Select'});
        }
        const valid = () => !header.hidden && !bar.hidden && header.querySelector('.bases-toolbar') === bar &&
            owned.parentElement === bar && button.parentElement === owned;
        const show = () => button.setAttribute('aria-pressed', String(selection()?.active === true));
        const click = (event: MouseEvent) => {
            event.stopPropagation();
            if (!valid()) return;
            const current = selection();
            if (current?.active) current.clear(); else current?.begin();
        };
        button.addEventListener('click', click);
        const off = selection()?.subscribe(show);
        show();
        owned.append(button);
        const releaseAppearance = bindOwnedRoot(app, owned);
        currentRow = {valid, dispose: () => {
            off?.();
            releaseAppearance?.();
            button.removeEventListener('click', click);
            owned.remove();
        }};
    };
    draw();
    const observer = new win.MutationObserver(draw);
    observer.observe(header, {childList: true, subtree: true, attributes: true, attributeFilter: ['hidden']});
    onDispose(() => {observer.disconnect(); currentRow?.dispose(); currentRow = undefined;});
}
