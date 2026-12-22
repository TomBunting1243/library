import {stringValue} from './lens';
import {setIcon, type App, type TFile, type Menu} from 'obsidian';
import type {LibraryIndex} from './lens-index';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';
import type {LibraryEditorSuggest} from './editor-suggest';
import type {ProductionEdits} from './production-edits';
import type {HeaderActions} from './page-header';
import {connectionsLayout, setConnectionsLayout, layoutSwitch, type SectionLayout} from './section-layout';
import {peopleOf} from './people-history';
import {syncCompanyHides} from './credits-widget';
import {loadChunk} from './module-loader';
export const PINNED = 'library_connections_pinned', HIDDEN = 'library_connections_hidden';
export type ConnectionKind = 'movie' | 'tv-show' | 'book' | 'game';
export interface ConnectionsDeps {
    explicitPlacement?: boolean;
    headingPresent?: boolean;
    readMediaFolders?: () => import('./media-folders').MediaFolderRevision;
    canCurate?(file: TFile): boolean;
    app: App; index: LibraryIndex; search(): LibraryEditorSuggest | null; edits: ProductionEdits;
    kindOf(file: TFile): string; cover(file: TFile): string; isMobile(): boolean;
    productionActions(file: TFile): HeaderActions | null;
}
export function curationOf(app: App, file: TFile): {pinned: TFile[]; hidden: TFile[]} {
    const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const files = (key: string): TFile[] => [...new Set((Array.isArray(fm[key]) ? fm[key] : []).flatMap((raw: unknown) => {
        const link = typeof raw === 'string' ? /^\[\[([^|\]]+)(?:\|[^\]]*)?\]\]$/u.exec(raw) : null;
        const found = link ? app.metadataCache.getFirstLinkpathDest(link[1], file.path) : null;
        return found ? [found] : [];
    }))] as TFile[];
    return {pinned: files(PINNED), hidden: files(HIDDEN)};
}
export function connectionsEstimate(fm: Record<string, unknown>, kind: ConnectionKind, compact: boolean, layout: SectionLayout): number {
    const has = (key: string) => Array.isArray(fm[key]) && fm[key].length > 0;
    const field = kind === 'movie' ? 'Director' : kind === 'tv-show' ? 'Created By' : kind === 'book' ? 'Author' : '';
    const other = kind === 'movie' ? 'Starring' : kind === 'tv-show' ? 'Network' : kind === 'game' ? 'Franchise' : '';
    const keys = kind === 'movie' ? ['Year'] : kind === 'tv-show' ? ['First Aired', 'First Air Date', 'Year'] : kind === 'book' ? ['Publish Year', 'Year'] : ['Release Year', 'Year'];
    const year = keys.map(k => fm[k]).find(v => v !== undefined && v !== null && v !== '');
    const n = Number(has(PINNED)) + Math.min(2, peopleOf(fm[field]).length) + Number(peopleOf(fm[other]).length > 0) + Number(/^\d{4}/u.test(stringValue(year ?? '')));
    if (!n && !has(HIDDEN)) return 0;
    return 61 + n * (layout === 'table' ? compact ? 294 : 235 : compact ? 202 : 182) + Math.max(0, n - 1) * 24 + (has(HIDDEN) ? 56 : 0);
}
/** Capture before the lazy import. A custom page cannot inherit stock controls
 * when its selection disappears, even if its path is under a stock folder. */
export function connectionSource(file: TFile, kind: ConnectionKind, deps: ConnectionsDeps): () => boolean {
    const {app, index} = deps, path = file.path, medium = kind === 'tv-show' ? 'tv' : kind;
    const stock = LEGACY_MEDIA_FOLDERS[medium], initial = index.scopedFolderPath?.(medium);
    let custom = !!initial && initial !== stock && path.startsWith(initial + '/');
    return () => {
        if (index.isReady === false || file.path !== path || app.vault.getFileByPath(path) !== file) return false;
        const current = index.scopedFolderPath?.(medium);
        if (custom && (current === undefined || current === stock)) return false;
        if (current === undefined) return path.startsWith(stock + '/');
        if (!current || !path.startsWith(current + '/') || index.isScopedMember?.(medium, file) !== true) return false;
        if (current !== stock) custom = true;
        return true;
    };
}

export function mountConnections(host: HTMLElement, file: TFile, deps: ConnectionsDeps, scope: {register(cb: () => void): void}): void {
    const kind = deps.kindOf(file) as ConnectionKind;
    if (!['movie', 'tv-show', 'book', 'game'].includes(kind) || host.querySelector('.library-connections')) return;
    const fm = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const estimate = connectionsEstimate(fm, kind, deps.isMobile(), connectionsLayout(deps.app));
    // A requested shelf can offer its first pin even before it has matches.
    if (!estimate && !(deps.explicitPlacement && kind !== 'book' && deps.canCurate?.(file) !== false)) return;
    const root = host.createDiv({cls: 'library-connections library-ui' + (deps.isMobile() ? ' is-compact' : '')});
    // An explicit row only reserves its heading until the index confirms
    // whether it has titles. Don't offer layout controls for an unknown list.
    root.style.setProperty('min-height', deps.explicitPlacement ? '61px' : `${estimate}px`);
    const title = root.createDiv({cls: 'library-connections-title', attr: deps.headingPresent ? {} : {role: 'heading', 'aria-level': '2'}});
    if (!deps.headingPresent) title.createSpan({text: 'Connections'});
    if (!deps.explicitPlacement) {
        layoutSwitch(title, connectionsLayout(deps.app), layout => {setConnectionsLayout(deps.app, layout); dirty = true; void draw();});
        const options = title.createEl('button', {cls: 'clickable-icon', attr: {type: 'button'}});
        options.createSpan({cls: 'library-visually-hidden', text: 'Connections options'});
        setIcon(options.createSpan({attr: {'aria-hidden': 'true'}}), 'more-horizontal');
        options.addEventListener('click', () => {near = true; dirty = true; void draw();});
    }

    let alive = true, near = false, dirty = true, frame = 0, drawing = false;
    const win = root.ownerDocument.defaultView!, source = connectionSource(file, kind, deps);
    let refresh: (() => void) | undefined;
    const draw = async () => {
        if (!alive || !near || !dirty || drawing) return;
        dirty = false; drawing = true;
        try {
            const chunk = await loadChunk<typeof import('./chunks/connections')>('connections');
            await deps.index.whenSearchReady();
            if (!alive) return;
            if (refresh) refresh(); else refresh = chunk.renderConnections(root, file, kind, deps, scope, source);
        } catch { if (root.getBoundingClientRect().top > win.innerHeight) root.remove(); }
        finally {drawing = false; if (dirty) void draw();}
    };
    const observer = new win.IntersectionObserver(entries => {near = entries.some(e => e.isIntersecting); if (near) void draw();}, {rootMargin: '400px 0px'});
    observer.observe(root);
    const medium = kind === 'tv-show' ? 'tv' : kind;
    const selected = () => deps.index.scopedFolderPath?.(medium);
    let folder = selected(), revision = deps.index.mediaScopeRevision;
    const invalidate = (paths: string[]) => {
        if (!alive) return;
        const current = selected(), moved = folder !== current || revision !== deps.index.mediaScopeRevision;
        folder = current; revision = deps.index.mediaScopeRevision;
        const stock = folder === undefined || folder === LEGACY_MEDIA_FOLDERS[medium];
        if (!moved && !paths.some(path => path === file.path || (folder && (path === folder || path.startsWith(folder + '/')))
            || (stock && /^Library\/(?:Movies|TV|Books|Video Games)\//u.test(path)))) return;
        dirty = true;
        if (!frame) frame = win.requestAnimationFrame(() => {
            frame = 0;
            if (!alive) return;
            if (!source()) {
                // A previously drawn shelf must also retire while it is off screen.
                if (refresh) refresh();
                else {root.empty(); root.style.removeProperty('min-height');}
                return;
            }
            if (folder === undefined || folder === LEGACY_MEDIA_FOLDERS[medium]) {
                syncCompanyHides(root.closest<HTMLElement>('.markdown-preview-view,.markdown-source-view') ?? host,
                    new Set(curationOf(deps.app, file).hidden.map(f => f.path)));
            }
            void draw();
        });
    };
    const event = deps.app.metadataCache.on('changed', changed => invalidate([changed.path]));
    // A folder change, rename or deletion need not produce a metadata event for the source.
    const offIndex = deps.index.on?.('changed', invalidate);
    scope.register(() => {
        alive = false;
        observer.disconnect();
        deps.app.metadataCache.offref(event);
        offIndex?.();
        win.cancelAnimationFrame(frame);
    });
}

/** The native menu waits for the lazy feature on first use, without reading the index or mounting a section. */
export async function dispatchCompanyConnectionMenu(menu: Menu, file: TFile, target: TFile, deps: ConnectionsDeps): Promise<void> {
    const chunk = await loadChunk<typeof import('./chunks/connections')>('connections');
    chunk.addConnectionMenu(menu, file, target, deps);
}
