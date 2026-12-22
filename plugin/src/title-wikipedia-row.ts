import type {App, Component, TFile} from 'obsidian';
import type {HiddenStore} from './hidden-store';
import {captureBookFolderScope, checkCurrentBookFolder, isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {resolveMediaFolder, type MediaFolderRevision} from './media-folders';
import {captureMediaEdit, roleOf, type MediaEditGuard} from './media-edit-scope';
import {wikiHeadings} from './title-wikipedia-headings';
import {loadChunk} from './module-loader';
import {holdHeight, type BlockHeights} from './view-shim';

export interface TitleWikipediaDeps {
    app: App;
    /** Fixture hosts may supply a read; production uses wikipediaRequest. */
    request?: (url: string) => Promise<unknown>;
    store: HiddenStore;
    readBookFolders?(): MediaFolderRevision;
    active?(): boolean;
    kindOf(file: TFile): string;
    providers(): {tmdb: {details(kind: 'movie' | 'tv', id: number): Promise<unknown>}; igdb: {details(id: number): Promise<unknown>}} | null;
    isMobile(): boolean;
}
export interface TitleWikipediaTarget {
    readonly path: string;
    readonly kind: string;
    readonly book?: BookFolderScope;
    readonly scoped?: true;
    readonly current: MediaEditGuard;
    /** Role check for an acknowledged Book only. A cache miss still needs independent byte verification. */
    publishedBookRole?(fields: Record<string, unknown>): 'current' | 'uncached' | false;
    publishedMediaRole?(fields: Record<string, unknown>): 'current' | 'uncached' | false;
    original(): boolean;
}

/** Use the same role check for the displayed text and cache. No inference from an external folder's name. */
export function wikipediaTitleKind(path: string, fields?: Record<string, unknown> | null) {
    if (!fields || fields.jack_preview_of) return '';
    const role = roleOf(path, fields);
    if (role === false) return '';
    if (isScopedBookNote(fields)) return 'book';
    return role === 'movie' || role === 'game' || role === 'tv-show' ? role : '';
}

/** A selected folder authorizes this one row, never the general Library postprocessor. */
export function selectedWikipediaTarget(file: TFile, deps: TitleWikipediaDeps, fields: Record<string, unknown>) {
    if (!deps.readBookFolders || deps.active?.() === false) return;
    const kind = wikipediaTitleKind(file.path, fields);
    if (!kind || wikipediaTitleKind(file.path, deps.app.metadataCache.getFileCache(file)?.frontmatter) !== kind) return;
    const target = captureTitleWikipediaTarget(file, deps);
    if (target.kind === kind && target.original() && target.current(fields)) return target;
}

export function captureTitleWikipediaTarget(file: TFile, deps: TitleWikipediaDeps): TitleWikipediaTarget {
    const {app} = deps, {vault} = app, {path, parent} = file;
    const read = deps.readBookFolders && (() => deps.readBookFolders!());
    const initial = deps.kindOf(file), kind = read && isScopedBookNote(app.metadataCache.getFileCache(file)?.frontmatter ?? {}) ? 'book' : initial;
    const original = () => app.vault === vault && file.path === path && file.parent === parent && vault.getFileByPath(path) === file;
    const ownsParent = () => !!parent && path === parent.path + '/' + file.name && vault.getFolderByPath(parent.path) === parent;
    const same = () => deps.kindOf(file) === initial;
    if (!read) return {path, kind, original, current: same};
    try {
        if (kind === 'book') {
            const book = captureBookFolderScope(vault, read);
            const valid = (fm: Record<string, unknown>) => wikipediaTitleKind(path, fm) === 'book'
                && [fm.Type, fm.type].every(value => value == null || isScopedBookNote({Type: value}));
            // Only an acknowledged edit can tolerate the cache disappearing.
            const publishedBookRole: TitleWikipediaTarget['publishedBookRole'] = initial === 'book' ? fields => {
                if (!valid(fields)) return false;
                const cached = app.metadataCache.getFileCache(file);
                if (cached !== null) return cached?.frontmatter && valid(cached.frontmatter) && same() ? 'current' : false;
                const now = deps.kindOf(file);
                return now === initial || now === '' ? 'uncached' : false;
            } : undefined;
            if (isScopedBookPath(path, book)) return {path, kind, original: () => original() && ownsParent(), book, scoped: true, publishedBookRole, current: fresh => {
                try {
                    checkCurrentBookFolder(vault, book);
                    return same() && valid(app.metadataCache.getFileCache(file)?.frontmatter ?? {}) && (!fresh || valid(fresh));
                } catch {return false;}
            }};
        } else if (kind === 'movie' || kind === 'game' || kind === 'tv-show') {
            const medium = kind === 'tv-show' ? 'tv' : kind;
            const {selection, revision} = read();
            const selected = resolveMediaFolder(vault, medium, selection);
            if ('folder' in selected && path.startsWith(selected.path + '/') && (kind === 'tv-show' || parent === selected.folder)) {
                const guard = captureMediaEdit(app, file, read);
                // A filename or a legacy folder alone cannot establish a role during a cache gap.
                const explicit = (fm: Record<string, unknown>) => [fm.Type, fm.type].every(value => value == null || typeof value === 'string')
                    && wikipediaTitleKind(path, fm) === kind && roleOf('', fm) === kind;
                const publishedMediaRole: TitleWikipediaTarget['publishedMediaRole'] = fields => {
                    const cached = app.metadataCache.getFileCache(file);
                    if (cached !== null) {
                        const fm = cached?.frontmatter;
                        return fm && (!explicit(fields) || explicit(fm)) && same() && guard(fields) ? 'current' : false;
                    }
                    const now = read(), current = resolveMediaFolder(vault, medium, now.selection);
                    if (now.revision !== revision || !!now.selection !== !!selection || !('folder' in current)
                        || current.path !== selected.path || current.folder !== selected.folder || !explicit(fields)) return false;
                    const role = deps.kindOf(file);
                    return role === initial || role === '' ? 'uncached' : false;
                };
                return {path, kind, scoped: true, publishedMediaRole, current: fm => same() && guard(fm), original: () => original()
                    && selected.folder.path === selected.path && vault.getFolderByPath(selected.path) === selected.folder
                    && ownsParent()};
            }
        }
    } catch { /* expected: unconfirmed folders are read-only. */ }
    return {path, kind, original, current: () => false};
}
// A path is sufficient for a height estimate. Only the same file and folder grant may reopen a row.
const opened = new Map<string, boolean>();
const expanded = new WeakMap<TFile, {target: TitleWikipediaTarget; deps: TitleWikipediaDeps}>();
export function canReadWikipedia(deps: TitleWikipediaDeps, target: TitleWikipediaTarget, restoring = false): boolean {
    // A read-only summary without a confirmed collection requires an explicit click.
    return deps.active?.() !== false && target.original() && (!restoring && !target.scoped || target.current());
}
/** Store notifications cover every title. Only a change to this note can invalidate its article. */
export function onArticleChange(store: HiddenStore, path: string, changed: () => void) {
    const answer = () => JSON.stringify([...store.keys(path)]);
    let last = answer();
    return store.subscribe(() => {
        const next = answer();
        if (next === last) return;
        last = next;
        changed();
    });
}
export const titleWikipediaHeight = (path: string, remembered?: number): number => opened.get(path) ? remembered ?? 64 : 64;
export function qualifies(kind: string, text: string): boolean {
    if (!['movie', 'tv-show', 'book', 'game'].includes(kind)) return false;
    if (!/wikipedia/iu.test(text)) return true;
    // A later unfinished example cannot hide a section that has already been saved.
    const {kept, incomplete} = wikiHeadings(text, false);
    return !kept && !incomplete;
}
/** The closed row is static: no article code, providers or public reads until its first opening. */
export function mountTitleWikipedia(host: HTMLElement, file: TFile, deps: TitleWikipediaDeps, scope: Component, text: string, heights?: BlockHeights): void {
    const target = captureTitleWikipediaTarget(file, deps);
    if (!qualifies(target.kind, text) || host.querySelector('.library-title-wiki')) return;
    const root = host.createEl('details', {cls: 'library-title-wiki library-ui'});
    const more = host.querySelector('.library-more-like'); if (more) more.before(root);
    const summary = root.createEl('summary', {text: ['From', 'Wikipedia'].join(' ')});
    const previous = expanded.get(file);
    const resume = previous && previous.deps.store === deps.store && previous.target.kind === target.kind
        && canReadWikipedia(previous.deps, previous.target, true)
        && canReadWikipedia(deps, target, true) ? previous.target : undefined;
    root.open = !!resume;
    if (previous && !resume) expanded.delete(file);
    if (!root.open) heights?.set(`${file.path}::wikipedia`, 44);
    let alive = true, mounted = false, pending = false;
    scope.register(() => {alive = false; root.remove();});
    const drawn = holdHeight(root, `${file.path}::wikipedia`, heights, scope);
    const hidden = () => {root.hidden = deps.store.keys(file.path).has('none');};
    scope.register(onArticleChange(deps.store, target.path, hidden)); hidden();
    const open = () => {
        if (!alive) return;
        if (root.open && !canReadWikipedia(deps, target)) {
            root.open = false;
            return;
        }
        if (root.open) expanded.set(file, {target, deps});
        else if (expanded.get(file)?.target === target) expanded.delete(file);
        opened.set(file.path, root.open);
        if (!root.open || mounted || pending || root.hidden) return;
        pending = true;
        void loadChunk<typeof import('./chunks/title-wikipedia')>('title-wikipedia').then(chunk => {
            if (!alive || !root.open || !canReadWikipedia(deps, target)) return;
            mounted = true;
            chunk.mountTitleWikipediaBody(root, file, deps, scope, text, target, resume); drawn();
        }).catch(() => {
            if (!alive) return;
            const body = root.createDiv({cls: 'library-title-wiki-body'});
            body.createEl('p', {text: ['Couldn’t reach', 'Wikipedia'].join(' ')});
            body.createEl('button', {text: 'Try again'}).addEventListener('click', () => {body.remove(); open();});
        }).finally(() => {pending = false;});
    };
    scope.registerDomEvent(summary, 'click', event => {
        if ((event.target as Element).closest('button')) return;
        event.preventDefault(); event.stopPropagation();
        root.open = !root.open;
        // The native toggle event is queued; a Reading rebuild can destroy this scope before it arrives.
        open();
    });
    scope.registerDomEvent(root, 'toggle', open);
    if (root.open) open();
    drawn();
}
