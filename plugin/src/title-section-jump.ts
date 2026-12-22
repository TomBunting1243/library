import {MarkdownView, Menu, Notice, type CachedMetadata, type TFile} from 'obsidian';
import {coverInset} from './cover-inset';
import type LibraryPlugin from './main';
import {reviewFacts} from './review-line';
import {BLOCKS, DEFAULT_LAYOUTS, type Block, type PageKind} from './settings';
import {isTrackingNote, matchesRetainedWriteKind} from './tracking-write-retired';

export const TITLE_KINDS = ['movie', 'tv-show', 'tv-season', 'tv-episode', 'book', 'game'] as const;
type TitleKind = typeof TITLE_KINDS[number];
interface Target {id: string; heading: string; line: number}

/** The persisted lists also contain controls, retired widgets and future or cross-kind IDs.
 * Only these sections can have their own native heading. Keep the actual spelling for the jump. */
export function titleShortcuts(kind: PageKind, blocks: readonly Block[]) {
    if (!TITLE_KINDS.some(value => value === kind)) return [];
    const allowed = new Set(DEFAULT_LAYOUTS[kind].map(block => block.id));
    return blocks.flatMap(({id, on}) => {
        if (!allowed.delete(id) || !on || id === 'hero' || id === 'nav' || id === 'plex') return [];
        const label = id === 'supporting' ? 'Supporting material' : id === 'marginalia' ? 'Readwise' : BLOCKS[id].label;
        return [{id, label}];
    });
}

/** Cached parser positions survive virtualization. Never infer a section from a run stamp
 * or from the subset of headings currently drawn in a Reading pane. */
export function titleSectionTargets(kind: PageKind, blocks: readonly Block[], cache: CachedMetadata): Target[] {
    const headings = cache.headings ?? [], sections = cache.sections;
    return titleShortcuts(kind, blocks).flatMap(({id, label}) => {
        const matches = headings.filter(({heading}) => {
            const name = heading.toLowerCase();
            return name === label.toLowerCase() || (id === 'marginalia' && name === 'marginalia');
        });
        // A same-named H3 can steal a native H2 subpath too.
        if (matches.length !== 1 || matches[0].level !== 2) return [];
        const {heading, position} = matches[0], line = position.start.line;
        if (!Number.isSafeInteger(line) || line < 0) return [];
        if (sections?.length) {
            if (!sections.some(s => s.type === 'heading' && s.position.start.line === line)) return [];
            const end = headings.find(h => h.level <= 2 && h.position.start.line > line)?.position.start.line ?? Infinity;
            const body = sections.some(s => s.position.start.line > line && s.position.start.line < end
                && s.type !== 'heading' && s.type !== 'thematicBreak');
            if (!body && !['Seasons', 'Episodes', 'Supporting Material', 'Box Office'].includes(heading)
                && !(id.endsWith('review') && reviewFacts(cache.frontmatter ?? {}, kind))) return [];
        }
        return [{id, heading, line}];
    });
}

interface Title {
    view: MarkdownView;
    file: TFile;
    path: string;
    kind: TitleKind;
    revision: number;
    generation: number;
}

/** The public index owns Movie, Game and Book membership. Its TV rows represent series
 * only, so ask the existing scoped TV reader about all three TV kinds. */
function readingTitle(plugin: LibraryPlugin): Title | undefined {
    const {app, index} = plugin;
    if (!plugin.runtimeReady || !index.isReady) return;
    const view = app.workspace.getActiveViewOfType(MarkdownView), file = view?.file;
    if (!view || !file || view.getMode() !== 'preview' || !view.containerEl.isConnected || file.name.toLowerCase() === 'resume_session.md'
        || app.vault.getFileByPath(file.path) !== file || isTrackingNote(app, file)) return;
    const fm = app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm || fm.jack_preview_of) return;
    try {
        const {revision, selection} = plugin.readMediaFolderRevision();
        if (selection && selection.version !== 1) return;
        const owner = {view, file, path: file.path, revision, generation: index.mediaScopeRevision};
        for (const kind of ['movie', 'game', 'book'] as const) {
            if (index.isScopedMember(kind, file) && matchesRetainedWriteKind(fm, kind)
                && (!selection || selection.paths[kind] === index.scopedFolderPath(kind))
                && (kind !== 'book' || plugin.admitsBook(file))) return {...owner, kind};
        }
        const root = index.scopedFolderPath('tv');
        if (!root || !file.path.startsWith(root + '/') || (selection && selection.paths.tv !== root)) return;
        const kind = plugin.scopedTvKind(file);
        if (kind === 'tv-show' || kind === 'tv-season' || kind === 'tv-episode') return {...owner, kind};
    } catch {
        // Folder selection is unavailable while settings or the index are being replaced.
    }
}

function sameTitle(a: Title, b?: Title) {
    return a.view === b?.view && a.file === b.file && a.path === b.path && a.kind === b.kind
        && a.revision === b.revision && a.generation === b.generation;
}

const previewOf = (view: MarkdownView) =>
    view.containerEl.querySelector<HTMLElement>('.markdown-reading-view > .markdown-preview-view');

function drawnTarget(preview: HTMLElement, target: Target) {
    const heading = [...preview.querySelectorAll<HTMLElement>('.markdown-preview-sizer > div > h2')].find(el =>
        (el.dataset.heading ?? el.textContent?.trim()) === target.heading && el.closest('.markdown-preview-view') === preview
        && !el.closest('.internal-embed, .markdown-embed, .bases-view, .library-bases-view'));
    if (target.id === 'quick-note' && heading?.parentElement?.classList.contains('library-quick-note-section'))
        return heading.parentElement.querySelector<HTMLElement>(':scope > .library-quick-note-host');
    return heading;
}

/** Let the same leaf resolve its native subpath, including an unmounted section.
 * Wait briefly for focus only. Never fight a later scroll or reopen a different file. */
function jump(view: MarkdownView, target: Target, valid: () => boolean, offered: () => boolean): () => void {
    const doc = view.containerEl.ownerDocument, win = doc.defaultView!;
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'click'] as const;
    let timer = 0, attempts = 0, release: (() => void) | undefined;
    const stop = () => {
        win.clearTimeout(timer);
        for (const event of events) doc.removeEventListener(event, stop, true);
        release?.();
        release = undefined;
    };
    const focus = () => {
        if (!valid()) {stop(); return;}
        const preview = previewOf(view), node = preview && drawnTarget(preview, target);
        if (node?.closest('.library-section-hidden, [hidden], [inert]')) {stop(); return;}
        if (preview && node && node.getBoundingClientRect().height && win.getComputedStyle(node).visibility === 'visible') {
            if (!offered()) {stop(); return;}
            const rect = node.getBoundingClientRect(), bounds = preview.getBoundingClientRect();
            const inset = coverInset(view.containerEl, preview, node);
            if (rect.top < bounds.top + inset || rect.top >= bounds.bottom) preview.scrollTop += rect.top - bounds.top - inset;
            stop();
            if (!node.hasAttribute('tabindex')) {
                node.setAttribute('tabindex', '-1');
                const restore = () => {
                    if (node.getAttribute('tabindex') === '-1') node.removeAttribute('tabindex');
                    node.removeEventListener('blur', restore);
                    release = undefined;
                };
                release = restore;
                node.addEventListener('blur', restore);
            }
            node.focus({preventScroll: true});
            return;
        }
        if (++attempts < 30) timer = win.setTimeout(focus, 50);
        else stop();
    };
    view.setEphemeralState({subpath: '#' + target.heading, scroll: target.line});
    if (!valid()) return stop;
    for (const event of events) doc.addEventListener(event, stop, {capture: true, passive: true});
    timer = win.setTimeout(focus, 40);
    return stop;
}

export function registerTitleSectionJump(plugin: LibraryPlugin, current: () => boolean): void {
    const {app, index} = plugin;
    // A workspace without a Reading view API cannot host the action or dispatch its command.
    if (typeof app.workspace.getActiveViewOfType !== 'function') return;
    let disposed = false, request = 0, mounted: {title: Title; action: HTMLElement} | undefined;
    let menu: Menu | undefined, cancel: (() => void) | undefined;
    const active = () => !disposed && current() ? readingTitle(plugin) : undefined;
    const reset = () => {
        request++;
        cancel?.();
        cancel = undefined;
        menu?.hide();
        menu = undefined;
    };
    const open = (title: Title) => {
        if (!sameTitle(title, active())) return;
        reset();
        const {view, file, kind} = title, stamp = request, settings = plugin.settings;
        const {mtime, size} = file.stat;
        const valid = () => stamp === request && settings === plugin.settings && sameTitle(title, active())
            && mtime === file.stat.mtime && size === file.stat.size;
        const targets = () => {
            const cache = app.metadataCache.getFileCache(file) ?? {}, preview = previewOf(view);
            return titleSectionTargets(kind, settings.layouts[kind], cache).filter(row => {
                return !preview || !drawnTarget(preview, row)?.closest('.library-section-hidden, [hidden], [inert]');
            });
        };
        const rows = targets();
        if (!rows.length) {
            new Notice(titleShortcuts(kind, settings.layouts[kind]).length
                ? 'No matching section headings in this note.' : 'Choose section shortcuts in Library settings.');
            return;
        }
        const list = new Menu(), action = mounted?.action;
        let selected = false;
        menu = list;
        for (const row of rows) list.addItem(item => item.setTitle(row.heading).onClick(() => {
            const offered = () => targets().some(t => t.id === row.id && t.heading === row.heading && t.line === row.line);
            if (selected || !valid() || !offered()) return;
            selected = true;
            cancel = jump(view, row, valid, offered);
        }));
        action?.setAttribute('aria-expanded', 'true');
        list.onHide(() => {
            if (menu === list) {menu = undefined; action?.setAttribute('aria-expanded', 'false');}
        });
        const rect = action?.getBoundingClientRect();
        const bounds = view.containerEl.getBoundingClientRect();
        list.showAtPosition(rect?.width ? {x: rect.left, y: rect.bottom} : {x: bounds.left, y: bounds.top}, view.containerEl.ownerDocument);
    };
    const sync = () => {
        const title = active();
        if (mounted?.action.isConnected && sameTitle(mounted.title, title)) return;
        reset();
        mounted?.action.remove();
        mounted = undefined;
        // A Reading host can expose the active view without an action toolbar.
        // The command still uses that view's menu position and native subpath.
        if (!title || typeof title.view.addAction !== 'function') return;
        const action = title.view.addAction('list-tree', 'Jump to section', () => {
            if (mounted?.action === action && action.isConnected) open(title);
        });
        action.classList.add('library-title-section-jump');
        action.setAttribute('aria-haspopup', 'menu');
        action.setAttribute('aria-expanded', 'false');
        mounted = {title, action};
    };
    plugin.addCommand({id: 'jump-to-section', name: 'Jump to section', icon: 'list-tree', checkCallback: checking => {
        const title = active();
        if (!title) return false;
        if (!checking) {sync(); open(title);}
        return true;
    }});
    plugin.registerEvent(app.workspace.on('file-open', sync));
    plugin.registerEvent(app.workspace.on('active-leaf-change', sync));
    plugin.registerEvent(app.workspace.on('layout-change', sync));
    plugin.register(index.on('changed', paths => {
        if (disposed || !current() || !plugin.runtimeReady) return;
        const file = app.workspace.getActiveViewOfType(MarkdownView)?.file;
        if (file && paths.includes(file.path)) sync();
    }));
    plugin.register(plugin.watchMediaFolderRevision(() => queueMicrotask(sync)));
    plugin.register(() => {disposed = true; sync();});
    // Registration precedes assignment of readyPromise on a cold start.
    void index.ready.then(() => plugin.readyPromise).then(sync, () => { /* Readiness reports its own failure. */ });
    sync();
}
