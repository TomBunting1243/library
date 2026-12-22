import {Component, MarkdownRenderChild, type App, type TFile} from 'obsidian';
import {highlightsIn, type SlotboxIndex} from './slotbox-note';
import {isLocalBookMargins} from './production-edits';
import {isScopedBookNote} from './book-folder-scope';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {bindOwnedRoot} from './mobile-sheet';
import type {ArticleBookMount, ArticleBookUiDeps, mountArticleBookUi} from './article-book-ui';

export function isBookMarginSource(app: App, file: TFile): boolean {
    if (!isLocalBookMargins(app, file)) return false;
    const fm = app.metadataCache.getFileCache(file)?.frontmatter;
    return !!fm && !fm.jack_preview_of && !isTrackingFrontmatter(fm) && isScopedBookNote(fm)
        && Object.keys(fm).filter(key => key.toLowerCase() === 'type').every(key =>
            typeof fm[key] === 'string' && fm[key].trim().toLowerCase() === 'book');
}

interface HeaderOwner {disposed: boolean; current?: {scope: Component; valid(): boolean};}
const owners = new WeakMap<Component, HeaderOwner>();
/** One revision per host owner, established before any header await. */
export function beginArticleBookHeader(owner: Component, file: TFile): {scope: Component; valid(): boolean} | null {
    let state = owners.get(owner);
    if (!state) {
        state = {disposed: false}; owners.set(owner, state);
        const owned = state;
        owner.register(() => {owned.disposed = true; owned.current?.scope.unload(); owned.current = undefined;});
    }
    if (state.disposed) return null;
    state.current?.scope.unload();
    const scope = new Component(), path = file.path;
    let alive = true; scope.load(); scope.register(() => {alive = false;});
    const revision = {scope, valid: () => alive && !state.disposed && state.current === revision && file.path === path};
    state.current = revision;
    return revision;
}

export interface LoadedArticleBookDeps {
    app: App; slotbox: SlotboxIndex; source(): string | undefined; active(): boolean;
    load(): Promise<{mountArticleBookUi: typeof mountArticleBookUi}>;
}
/** Bind source and original supplied highlights to one view revision, without a reader. */
export async function mountLoadedArticleBook(root: HTMLElement, file: TFile, scope: Component, part: Parameters<ArticleBookMount>[3], deps: LoadedArticleBookDeps): Promise<void> {
    const path = file.path;
    if (!deps.active() || !isBookMarginSource(deps.app, file)) return;
    let alive = true, hydrating = false, record: ReturnType<ArticleBookUiDeps['source']>;
    let readingText: string | undefined;
    scope.register(() => {alive = false;});
    const valid = () => alive && deps.active() && file.path === path;
    const source: ArticleBookUiDeps['source'] = () => {
        if (!valid() || hydrating) return undefined;
        const text = readingText ?? deps.source();
        if (text === undefined) return undefined;
        if (record?.text === text) return record;
        hydrating = true;
        try {
            // The first Reading section can be Highlights. Its controls need the original
            // runs to distinguish a flattened annotation from a literal quotation.
            const highlights = part === 'stats' ? highlightsIn(text)
                : deps.slotbox.source(file, text, 'none');
            record = {path, text, highlights};
        }
        finally {hydrating = false;}
        return record;
    };
    const initial = source();
    if (!initial) return;
    const chunk = await deps.load();
    if (!valid() || !isBookMarginSource(deps.app, file) || deps.source() !== initial?.text) return;
    // A cache gap during a redraw must not revoke a draft already owned by
    // this pane. Mounting and writing still require positive Book eligibility.
    const readingOwner = () => {
        if (!deps.active() || file.path !== path || deps.app.vault.getFileByPath(path) !== file) return false;
        const fm = deps.app.metadataCache.getFileCache(file)?.frontmatter;
        return !fm?.jack_preview_of && [fm?.Type, fm?.type].every(value => value === undefined || (typeof value === 'string' && value.trim().toLowerCase() === 'book'));
    };
    const currentBook = () => alive && readingOwner() && isLocalBookMargins(deps.app, file);
    if (typeof part === 'object' && (!currentBook() || part.text !== initial.text)) return;
    const refresh = chunk.mountArticleBookUi(root, file, scope, part, {
        app: deps.app, slotbox: deps.slotbox, source,
        // The child can retire before blur. Only the original Reading pane may keep an unsaved draft.
        readingOwner: part !== 'stats' && scope instanceof MarkdownRenderChild ? readingOwner : undefined
    });
    if (part !== 'stats' && root.hasClass('library-ab-margins') && currentBook()) {
        const release = bindOwnedRoot(deps.app, root);
        if (release) scope.register(release);
        // Reading can keep the Highlights heading while replacing the paragraphs below it.
        // Its original section text is then stale. Mixed widgets belong to their
        // exact paragraph revision, never retarget them to another line on refresh.
        // Live Preview owns its editor buffer.
        const cache = deps.app.metadataCache;
        if (part === 'margins' && scope instanceof MarkdownRenderChild && typeof cache.on === 'function') {
            readingText = initial.text;
            const ref = cache.on('changed', (changed, text) => {
                if (changed !== file || typeof text !== 'string' || !currentBook()) return;
                const next = text.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
                if (next === readingText) return;
                readingText = next;
                refresh();
            });
            scope.register(() => cache.offref(ref));
        }
    }
}
