import {verifiedHub, isHubContent, HOME_PATH, isReservedHubPath} from './hub-ownership';
import {App, MarkdownView, Menu, Notice, setIcon, type Plugin} from 'obsidian';
import {reportError} from './error-report';
import type {HubSection} from './hub-sections';
import {MEDIA} from './dashboard-definitions';
import type {LibraryIndex} from './lens-index';
import type {Medium} from './media-lens-schemas';

type Counts = Pick<LibraryIndex, 'isReady' | 'rows'>;
interface LibraryDestination {id: string; name: string; label: string; path: string; icon: string; medium?: Medium;}
const media = (medium: Medium, id: string, name: string): LibraryDestination => {
    const {label, hubNote: path, icon} = MEDIA[medium];
    return {id, name, label, path, icon, medium};
};

export const MEDIA_LIBRARIES: readonly LibraryDestination[] = [
    {id: 'open-library', name: 'Open Library home', label: 'Library', path: HOME_PATH, icon: 'library'},
    media('movie', 'open-movies', 'Open Movies'),
    media('tv', 'open-tv', 'Open TV'),
    media('book', 'open-books', 'Open Books'),
    media('game', 'open-games', 'Open Games'),
];
export function hubDefinition(medium: Medium) {
    const {key,hubNote,statuses} = MEDIA[medium];
    return {key,hubNote,statuses};
}
export const COMPANION_NOTES = {
    article: {label: 'Articles', path: 'Library/Articles/Articles.md'},
    podcast: {label: 'Podcasts', path: 'Library/Podcast/Podcast.md'},
    youtube: {label: 'YouTube', path: 'Library/YouTube/YouTube.md'},
};
export const LIBRARIES = MEDIA_LIBRARIES;

const navigation = new WeakMap<App, Promise<void>>();

interface HubOpenOptions {newTab?: boolean; receiptActive: () => boolean; canCreate?: () => boolean;}

export function openLibraryHub(app: App, path: string, active: () => boolean, options: HubOpenOptions = {receiptActive: active}): void {
    void openLibrary(app, path, undefined, active, options).catch(error => {
        if (!active()) return;
        reportError('runtime', error);
        new Notice(`Couldn’t open ${path}`);
    });
}

export async function openLibrary(app: App, path: string, section?: HubSection, active: () => boolean = () => true, hubOptions?: HubOpenOptions): Promise<void> {
    // Obsidian exposes the new active file before openFile settles, and drops an overlapping openFile.
    const documents = new Set<Document>();
    const inputs = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'click'] as const;
    let cancelled = false;
    const cancel = () => {cancelled = true;}, owns = () => !cancelled && active();
    const watch = (doc?: Document) => {
        if (!section || !doc || documents.has(doc)) return;
        documents.add(doc);
        for (const input of inputs) doc.addEventListener(input, cancel, {capture: true, passive: true});
    };
    if (section) watch(app.workspace.containerEl?.ownerDocument);
    const previous = navigation.get(app) ?? Promise.resolve();
    const pending = previous.catch(() => { /* expected: a rejected earlier navigation must not block the next destination */ }).then(() => owns() ? openDestination(app, path, section, owns, watch, hubOptions) : undefined);
    navigation.set(app, pending);
    try {await pending;} finally {
        for (const doc of documents) for (const input of inputs) doc.removeEventListener(input, cancel, {capture: true});
        if (navigation.get(app) === pending) navigation.delete(app);
    }
}

async function openDestination(app: App, path: string, section: HubSection | undefined, active: () => boolean, watch: (doc?: Document) => void, hubOptions?: HubOpenOptions): Promise<void> {
    let file = app.vault.getFileByPath(path);
    const hub = hubOptions && !section ? MEDIA_LIBRARIES.find(item => item.path === path) : undefined;
    if (!file && hub && hubOptions) {
        // Setup and Home already own verified lifetimes. Navigation commands also
        // work before verification, but only for opening existing pages.
        const mayCreate = () => active() && (hubOptions.canCreate?.() ?? true);
        if (!mayCreate()) {
            if (active()) new Notice('Library isn’t ready to create a page. Check that its files have synced and try again.');
            return;
        }
        const {offerHubNote} = await import('./library-hub-note');
        const statuses = hub.medium ? MEDIA[hub.medium].statuses : [];
        if (mayCreate()) file = await offerHubNote(app, {...hub, statuses}, mayCreate, hubOptions.receiptActive);
        if (!file) return;
    }
    if (!file) {
        const label = LIBRARIES.find(item => item.path === path)?.label ?? path.split('/').pop()?.replace(/\.md$/u, '') ?? path;
        new Notice(`Couldn’t open ${label} · its note is missing`);
        return;
    }
    if (!active()) return;
    if (isReservedHubPath(path)) {
        let readable = false;
        try {
            const text = await app.vault.read(file);
            readable = verifiedHub(app, file, path, text);
        } catch { /* A failed read cannot establish a safe destination. */ }
        if (!active()) return;
        if (!readable) {
            new Notice(`Couldn’t verify the Library page at ${path}. Check the existing note.`);
            return;
        }
    }
    const current = app.workspace.getActiveViewOfType?.(MarkdownView);
    const candidates = hubOptions?.newTab ? [] : app.workspace.getLeavesOfType('markdown').filter(leaf => (leaf.view as MarkdownView).file === file);
    let leaf = candidates.find(candidate => candidate.view === current) ?? candidates[0];
    // A user switching modes during reveal or chunk loading supersedes this command.
    const originalMode = section && leaf ? (leaf.view as MarkdownView).getMode?.() : undefined;
    if (leaf) {
        if (section) watch(leaf.view?.containerEl?.ownerDocument);
        app.workspace.setActiveLeaf(leaf, {focus: true});
        try {await app.workspace.revealLeaf(leaf);}
        catch (error) {
            // expected: cancelled section navigation no longer owns rejected native reveal feedback.
            if (section && !active()) return;
            throw error;
        }
    } else {
        leaf = app.workspace.getLeaf(hubOptions?.newTab ?? false);
        if (section) watch(leaf.view?.containerEl?.ownerDocument);
        try {await leaf.openFile(file);}
        catch (error) {
            // expected: cancelled section navigation no longer owns rejected native open feedback.
            if (section && !active()) return;
            throw error;
        }
    }
    if (section && active()) {
        watch(leaf.view?.containerEl?.ownerDocument);
        const view = leaf.view as MarkdownView;
        const mode = originalMode ?? view.getMode?.();
        const {jumpHubSection} = await import('./hub-section-jump');
        const owns = () => active() && leaf.view === view && view.getMode?.() === mode &&
            file.path === path && app.vault.getFileByPath(path) === file;
        if (owns()) await jumpHubSection(app, file, view, section, owns);
    }
}

export function libraryMenuModel(currentPath: string, counts: Counts) {
    return MEDIA_LIBRARIES.map(item => ({...item, checked: item.path === currentPath,
        count: counts.isReady && item.medium ? counts.rows(item.medium).length : undefined}));
}

// Obsidian may focus CodeMirror as the native menu closes. Observe dismissal
// without consuming Escape, and give the host first chance to restore focus.
function watchMenuFocus(app: App, view: MarkdownView, button: HTMLButtonElement, menu: Menu, done: () => void) {
    const doc = button.ownerDocument, win = doc.defaultView;
    const leaf = view.leaf, file = view.file;
    if (!win || !file || doc.activeElement !== button || app.workspace.getActiveViewOfType(MarkdownView) !== view) return;
    const path = file.path, mode = view.getMode(), source = view.getState().source;
    let escape = false, stopped = false, frame: number | undefined, hiddenAt: number | undefined;
    const key = (event: KeyboardEvent) => {
        const dismiss = event.key === 'Escape' && !event.isComposing;
        if (hiddenAt !== undefined && (escape || !dismiss || event.timeStamp > hiddenAt)) return stop();
        escape = dismiss;
    };
    const stop = () => {
        if (stopped) return;
        stopped = true;
        win.removeEventListener('keydown', key, true);
        win.removeEventListener('pointerdown', stop, true);
        win.removeEventListener('blur', stop);
        if (frame !== undefined) win.cancelAnimationFrame(frame);
        done();
    };
    win.addEventListener('keydown', key, true);
    win.addEventListener('pointerdown', stop, true);
    win.addEventListener('blur', stop);
    menu.onHide(() => {
        if (stopped || frame !== undefined) return;
        // Obsidian can hide the menu in an earlier window capture listener.
        // Allow the in-flight Escape through, never a key created after hide.
        // Sample the owner window's event clock without dispatching anything.
        hiddenAt = new win.Event('hide').timeStamp;
        frame = win.requestAnimationFrame(() => {
            frame = undefined;
            if (stopped) return;
            stop();
            if (!escape) return;
            const target = doc.activeElement;
            if (target === button || !button.isConnected || button.ownerDocument !== doc || doc.defaultView !== win ||
                !doc.hasFocus() || view.leaf !== leaf || app.workspace.getActiveViewOfType(MarkdownView) !== view ||
                view.file !== file || file.path !== path || view.getMode() !== mode || view.getState().source !== source ||
                !view.containerEl.contains(button) || doc.querySelector('.menu, .modal-container, dialog[open]')) return;
            if (target !== doc.body && (mode !== 'source' || !target ||
                target !== view.containerEl.querySelector('.markdown-source-view .cm-sizer > .cm-contentContainer > .cm-content'))) return;
            if (typeof button.checkVisibility === 'function'
                ? button.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})
                : button.getClientRects().length) button.focus({preventScroll: true});
        });
    });
    return {button, stop};
}

export function libraryMenu(app: App, el: HTMLElement, currentPath: string, counts: Counts, bind?: (menu: Menu) => (() => void) | undefined): void {
    const menu = new Menu();
    const cancelReturn = bind?.(menu);
    libraryMenuModel(currentPath, counts).forEach((entry, i) => {
        if (i === 1) menu.addSeparator();
        menu.addItem(item => {
            const title = createFragment();
            title.append(createSpan({text: entry.label}));
            if (entry.count !== undefined) title.append(createSpan({text: `  ${entry.count}`, cls: 'library-nav-menu-count'}));
            item.setTitle(title).setIcon(entry.icon).setChecked(entry.checked).onClick(() => {
                cancelReturn?.();
                if (!entry.checked) void openLibrary(app, entry.path);
            });
        });
    });
    const rect = el.getBoundingClientRect();
    menu.showAtPosition({x: rect.left, y: rect.bottom}, el.ownerDocument);
}

export function registerLibraryNav(plugin: Plugin, app: App, counts: Counts, canCreate: () => boolean = () => false): void {
    let active = true;
    for (const item of MEDIA_LIBRARIES) plugin.addCommand({
        id: item.id, name: item.name, icon: item.icon,
        callback: () => {
            // Never upgrade a pending command into a creation request while it
            // waits behind another navigation. Recheck through confirmation and Undo.
            const admitted = active && canCreate();
            const ownsCreation = () => admitted && active && canCreate();
            openLibraryHub(app, item.path, () => active, {canCreate: ownsCreation, receiptActive: ownsCreation});
        },
    });
    const actions = new WeakMap<MarkdownView, HTMLElement>();
    const elements = new Set<HTMLElement>();
    const buttons = new Set<HTMLButtonElement>();
    const owners = new WeakMap<HTMLButtonElement, {title: HTMLElement; view: MarkdownView}>();
    const frames = new Map<MarkdownView, number>();
    const observers = new Map<MarkdownView, MutationObserver>();
    let pending: ReturnType<typeof watchMenuFocus>;
    const remove = (button: HTMLButtonElement) => {
        if (pending?.button === button) pending.stop();
        owners.get(button)?.title.classList.remove('library-title-has-jump');
        button.remove(); buttons.delete(button);
    };
    const ownsHub = (view: MarkdownView) => {
        const path = view.file?.path;
        if (!path || !MEDIA_LIBRARIES.some(item => item.path === path)) return false;
        try {return isHubContent(path, view.getViewData());}
        catch {return false;} // A pane can still be loading.
    };
    const mountTitleJump = (view: MarkdownView): boolean => {
        const root = view.containerEl, doc = root.ownerDocument;
        const reading = root.querySelector<HTMLElement>('.markdown-preview-sizer > .mod-header > .inline-title');
        const live = root.querySelector<HTMLElement>('.cm-sizer > .inline-title');
        const inlineTitles = doc.body.classList.contains('show-inline-title');
        const titles = inlineTitles ? [reading, live] : [...root.querySelectorAll<HTMLElement>('.fp-hub-title:not(.markdown-embed *)')];
        // The overview renders asynchronously and is replaced on index refresh.
        // Watch only this hub pane while its card owns the jump.
        if (inlineTitles) {
            observers.get(view)?.disconnect();
            observers.delete(view);
        } else if (!observers.has(view) && doc.defaultView) {
            const observer = new doc.defaultView.MutationObserver(records => {
                if (active && ownsHub(view) && records.some(record => [...record.addedNodes].some(node =>
                    node.nodeType === 1 && ((node as Element).matches('.fp-hub-title') || (node as Element).querySelector('.fp-hub-title'))))) mountTitleJump(view);
            });
            observer.observe(root, {childList: true, subtree: true});
            observers.set(view, observer);
        }
        const mounted = new Set<HTMLElement>();
        for (const button of buttons) {
            const owner = owners.get(button)!;
            if (owner.view !== view) continue;
            const title = owner.title;
            const parent = title.classList.contains('inline-title') ? title.parentElement : title;
            if (!button.isConnected || !titles.includes(title) || parent !== button.parentElement || mounted.has(title)) remove(button);
            else mounted.add(title);
        }
        for (const title of titles) {
            if (!title || mounted.has(title)) continue;
            const inline = title.classList.contains('inline-title');
            const existing = inline ? title.nextElementSibling : title.lastElementChild;
            if (existing?.classList.contains('library-title-jump')) continue;
            const button = root.createEl('button', {cls: 'library-title-jump', attr: {type: 'button', 'aria-haspopup': 'menu'}});
            setIcon(button, 'chevron-down');
            button.createSpan({cls: 'library-visually-hidden', text: 'Libraries'});
            for (const event of ['pointerdown', 'mousedown']) button.addEventListener(event, e => e.stopPropagation());
            button.addEventListener('click', e => {
                e.stopPropagation();
                pending?.stop();
                if (view.file && ownsHub(view)) libraryMenu(app, button, view.file.path, counts, menu => {
                    pending = watchMenuFocus(app, view, button, menu, () => {pending = undefined;});
                    return pending?.stop;
                });
            });
            title.classList.add('library-title-has-jump');
            if (inline) title.after(button); else title.append(button);
            owners.set(button, {title, view}); buttons.add(button);
        }
        return inlineTitles ? !reading || !live : !titles.length;
    };
    const sync = () => {
        const hubs = new Set<MarkdownView>();
        for (const leaf of app.workspace.getLeavesOfType('markdown')) {
            const view = leaf.view as MarkdownView, existing = actions.get(view);
            if (ownsHub(view)) {
                hubs.add(view);
                const retry = mountTitleJump(view);
                if (retry && !frames.has(view)) frames.set(view, view.containerEl.ownerDocument.defaultView!.requestAnimationFrame(() => {
                    frames.delete(view);
                    if (ownsHub(view)) mountTitleJump(view);
                }));
                if (existing) continue;
                const el = view.addAction('library', 'Libraries', () => {
                    pending?.stop();
                    if (view.file && ownsHub(view)) libraryMenu(app, el, view.file.path, counts);
                });
                el.addClass('library-nav-action');
                actions.set(view, el);
                elements.add(el);
            } else {
                for (const button of buttons) if (owners.get(button)?.view === view) remove(button);
                if (existing) {existing.remove(); elements.delete(existing); actions.delete(view);}
            }
        }
        for (const [view, observer] of observers) if (!hubs.has(view)) {
            observer.disconnect();
            observers.delete(view);
        }
        for (const el of elements) if (!el.isConnected) elements.delete(el);
        for (const button of buttons) if (!button.isConnected) remove(button);
    };
    plugin.registerEvent(app.workspace.on('editor-change', (_editor, info) => {
        if (MEDIA_LIBRARIES.some(item => item.path === info?.file?.path)) sync();
    }));
    plugin.registerEvent(app.workspace.on('css-change', sync));
    plugin.registerEvent(app.workspace.on('file-open', sync));
    plugin.registerEvent(app.workspace.on('layout-change', sync));
    plugin.registerEvent(app.workspace.on('active-leaf-change', sync));
    plugin.register(() => {
        active = false;
        pending?.stop();
        for (const [view, frame] of frames) view.containerEl.ownerDocument.defaultView!.cancelAnimationFrame(frame);
        frames.clear();
        for (const observer of observers.values()) observer.disconnect();
        observers.clear();
        for (const button of buttons) remove(button);
        for (const el of elements) el.remove(); elements.clear();
    });
    sync();
}
