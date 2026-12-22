import {isTrackingPath} from './tracking-fence';
import {editorInfoField, editorLivePreviewField, type App, type TFile} from 'obsidian';
import {StateEffect, type EditorState, type Range} from '@codemirror/state';
import {syntaxTree} from '@codemirror/language';
import {Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate, WidgetType} from '@codemirror/view';

export type LinkStatusTone = 'green' | 'blue' | 'orange' | 'purple';
export interface LinkStatus {text: string; tone: LinkStatusTone;}
export interface LinkDecorationOptions {
    app: App;
    /** Host settings supply the desktop/mobile default and explicit user override. */
    enabled: (file?: TFile | null) => boolean;
    /** O(1) media-index lookup. Return null/undefined for non-media files. */
    statusForPath: (path: string) => unknown;
    /** The index invalidates resolved, unresolved and status cache entries together. */
    onIndexChanged: (refresh: () => void) => () => void;
}

const tones: Readonly<Record<string, LinkStatusTone>> = {
    active: 'green', done: 'green', completed: 'green', watching: 'green', reading: 'green', playing: 'green', 'in progress': 'green', rewatch: 'green',
    queue: 'blue',
    someday: 'orange', backlog: 'orange', wishlist: 'orange', planning: 'orange',
    index: 'purple',
};
const refreshEffect = StateEffect.define<null>();
const CACHE_LIMIT = 512;

/** Keep the note's worded status; do not invent a status for missing/unknown values. */
export function linkStatus(value: unknown): LinkStatus | null {
    if (typeof value !== 'string') return null;
    const text = value.trim(), key = text.toLowerCase();
    return Object.hasOwn(tones, key) ? {text, tone: tones[key]} : null;
}

export class LinkStatusWidget extends WidgetType {
    constructor(readonly status: LinkStatus) { super(); }
    eq(other: LinkStatusWidget): boolean { return this.status.text === other.status.text && this.status.tone === other.status.tone; }
    toDOM(view: EditorView): HTMLElement {
        const wrapper = view.dom.createSpan({cls: 'library-link-status'});
        wrapper.createSpan({cls: `library-link-status-dot is-${this.status.tone}`, attr: {'aria-hidden': 'true'}});
        wrapper.createSpan({cls: 'library-link-status-text', text: this.status.text});
        return wrapper;
    }
    ignoreEvent(): boolean { return true; }
}

/** Require an actual internal-link token; escaped text and code never qualify. */
function isWikiLink(state: EditorState, position: number): boolean {
    let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(position, 1);
    let internalLink = false;
    while (node) {
        const name = node.name;
        if (/code|comment|frontmatter/iu.test(name)) return false;
        if (/internal[-_]link|wikilink/iu.test(name)) internalLink = true;
        node = node.parent;
    }
    return internalLink;
}

/** Per-editor bounded cache and visible-range processing; never reads/scans vault notes. */
export class LinkDecorationsView {
    lastRebuildMs=0;
    decorations: DecorationSet = Decoration.none;
    private cache = new Map<string, LinkStatus | null>();
    private unsubscribe: () => void;
    private destroyed = false;
    private refreshPending = false;
    private enabled = false;
    private sourcePath = '';

    constructor(private view: EditorView, private options: LinkDecorationOptions) {
        this.unsubscribe = options.onIndexChanged(() => {
            this.cache.clear();
            // Index events may arrive during a CM update. Dispatch after it completes,
            // coalescing bursts and making disposal safe before the queued callback.
            if (this.refreshPending || this.destroyed) return;
            this.refreshPending = true;
            queueMicrotask(() => {
                this.refreshPending = false;
                if (!this.destroyed) this.view.dispatch({effects: refreshEffect.of(null)});
            });
        });
        this.rebuild();
    }

    update(update: ViewUpdate): void {
        const enabled = this.isEnabled(update.state);
        const sourcePath = this.path(update.state);
        if (update.docChanged || update.viewportChanged || enabled !== this.enabled || sourcePath !== this.sourcePath ||
            update.transactions.some(transaction => transaction.effects.some(effect => effect.is(refreshEffect))) ||
            syntaxTree(update.state) !== syntaxTree(update.startState)) this.rebuild();
    }

    destroy(): void { this.destroyed = true; this.unsubscribe(); this.cache.clear(); }

    private isEnabled(state: EditorState): boolean { return state.field(editorLivePreviewField, false) === true && this.options.enabled(state.field(editorInfoField, false)?.file); }
    private path(state: EditorState): string { return state.field(editorInfoField, false)?.file?.path ?? ''; }

    private status(linkpath: string): LinkStatus | null {
        const key = this.sourcePath + '\0' + linkpath;
        if (this.cache.has(key)) return this.cache.get(key)!;
        const file = this.options.app.metadataCache.getFirstLinkpathDest(linkpath, this.sourcePath);
        const status = file && !isTrackingPath(file.path) ? linkStatus(this.options.statusForPath(file.path)) : null;
        if (this.cache.size >= CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(key, status);
        return status;
    }

    private rebuild(): void {
        const start=performance.now();try{this.build();}finally{this.lastRebuildMs=performance.now()-start;}
    }
    private build(): void {
        const state = this.view.state;
        this.enabled = this.isEnabled(state);
        const path = this.path(state);
        if (path !== this.sourcePath) this.cache.clear();
        this.sourcePath = path;
        if (!this.enabled || !path || isTrackingPath(path)) { this.decorations = Decoration.none; return; }
        const ranges: Range<Decoration>[] = [];
        const positions = new Set<number>();
        // visibleRanges exclude folded/replaced document segments. A link must be
        // wholly in a visible range; the parser is observed, never forced to scan.
        for (const visible of this.view.visibleRanges) {
            const text = state.doc.sliceString(visible.from, visible.to);
            for (const match of wikiLinkMatches(text)) {
                const from = visible.from + match.index, to = from + match[0].length;
                if (positions.has(to) || !isWikiLink(state, from + 2)) continue;
                const linkpath = match[1].split('|', 1)[0].split('#', 1)[0].trim();
                if (!linkpath) continue;
                const status = this.status(linkpath);
                if (!status) continue;
                positions.add(to);
                ranges.push(Decoration.widget({widget: new LinkStatusWidget(status), side: 1}).range(to));
            }
        }
        this.decorations = Decoration.set(ranges, true);
    }
}

/** Wikilinks, not embeds: the matches of /(?<!!)\[\[([^\]\n]+)\]\]/gu without a lookbehind (iOS before 16.4 has none). A match right after '!' resumes one character on, as the lookbehind would. */
export function* wikiLinkMatches(text: string): Generator<RegExpExecArray> {
    const links = /\[\[([^\]\n]+)\]\]/gu;
    for (let match = links.exec(text); match; match = links.exec(text)) {
        if (match.index > 0 && text[match.index - 1] === '!') {links.lastIndex = match.index + 1; continue;}
        yield match;
    }
}

export function createLinkDecorations(options: LinkDecorationOptions): ViewPlugin<LinkDecorationsView> {
    return ViewPlugin.define(view => new LinkDecorationsView(view, options), {decorations: plugin => plugin.decorations});
}
