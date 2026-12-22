/** Generated note sections use native placement fences or the original footer.
 * Reading owns its virtual footer, and Live Preview uses an empty end range. */
import {Component, MarkdownRenderChild, MarkdownView, TFile, editorInfoField, editorLivePreviewField, type App, type MarkdownPostProcessorContext} from 'obsidian';
import {StateField, type EditorState, type StateEffectType, type Text} from '@codemirror/state';
import {Decoration, EditorView, WidgetType, type DecorationSet} from '@codemirror/view';
import {mountConnections, type ConnectionsDeps} from './connections-core';
import {liveSlotMarkers} from './live-slot-markers';
import {splitMediaFrontmatter} from './media-frontmatter';
import {isTrackingFrontmatter, isTrackingNote, matchesRetainedWriteKind} from './tracking-write-retired';
import {tvNoteKind} from './tv-schema';
import {mountGameNoteBody} from './game-note-body';
import {mountTitleNoteBody} from './title-note-body';
import type {MovieGenreOpener} from './movie-genre';
import type {TvPageDeps} from './tv-page-widgets';
import type {Episode} from './tv-model';
import {documentBlockId, placedDocumentBlocks, type DocumentBlockRange} from './document-blocks';
import type {DocumentBlock} from './document-derived';
import {documentBlockSnapshot, type ReadingAnchor} from './document-block-host';
import {isResearchRunPath, renderLiteralFence} from './tracking-fence';

export interface NoteBodyDeps {
    app: App;
    movieGenre?: MovieGenreOpener;
    connections?: ConnectionsDeps;
    kind(file: TFile): string;
    hubMarkers?(): boolean;
    placementKind?(file: TFile): string;
    bind(root: HTMLElement): (() => void) | undefined;
    tv(): TvPageDeps | null;
    seasonOfEpisode(file: TFile): TFile | null;
    showOf(file: TFile): TFile | null;
}

interface SharedSlot {
    root: HTMLElement;
    file: TFile;
    path: string;
    valid(): boolean;
    scope?: Component;
    dependencies: Set<TFile>;
    guides: Set<TFile>;
    pending?: Set<TFile>;
    current?: () => boolean;
    frame?: number;
}
type Slot = SharedSlot & (
    {placement?: undefined; kind: string; source(): string}
    | {placement: ReadingAnchor & {source: string; id: string; context: MarkdownPostProcessorContext}; kind?: never; source?: never}
);
interface ReadingSlot {slot: Slot; observer: MutationObserver; reading: HTMLElement;}

class NoteEnd extends WidgetType {
    constructor(readonly owner: MediaNoteBodies, readonly file: TFile, readonly path: string,
        readonly kind: string, readonly doc: Text) {super();}
    eq(other: NoteEnd): boolean {
        return other.owner === this.owner && other.file === this.file && other.path === this.path
            && other.kind === this.kind && other.doc === this.doc;
    }
    toDOM(view: EditorView): HTMLElement {
        const root = view.dom.ownerDocument.createElement('div');
        const {file, path, kind, doc} = this;
        this.owner.attach({root, file, path, kind, source: () => doc.toString(),
            valid: () => view.state.doc === doc && view.state.field(editorInfoField, false)?.file === file
                && view.state.field(editorLivePreviewField, false) === true,
            dependencies: new Set(), guides: new Set()});
        return root;
    }
    destroy(root: HTMLElement): void {this.owner.release(root);}
}

export class MediaNoteBodies extends Component {
    private slots = new Map<HTMLElement, Slot>();
    private reading = new Map<MarkdownView, ReadingSlot>();
    private open = new Set<string>();
    private queued = false;
    private active = false;
    private dirty = new Set<Slot>();
    constructor(private deps: NoteBodyDeps) {super();}

    /** Admission is deliberately cheaper than a body read. A replaced file
     * may keep the same path, but may not inherit an old pane's controls. */
    private kind(file: TFile, placed = false): string {
        const {app} = this.deps;
        if (!this.active || /(?:^|\/)RESUME_SESSION\.md$/iu.test(file.path)
            || isResearchRunPath(file.path) || isTrackingNote(app, file) || app.vault.getFileByPath?.(file.path) !== file) return '';
        const kind = placed ? this.deps.placementKind?.(file) ?? '' : this.deps.kind(file);
        return ['tv-show', 'tv-season', 'tv-episode', 'game', 'movie', 'book'].includes(kind) ? kind : '';
    }

    extension(refresh: StateEffectType<null>) {
        const build = (state: EditorState) => {
            const file = state.field(editorInfoField, false)?.file;
            if (!file || state.field(editorLivePreviewField, false) !== true) return Decoration.none;
            const kind = this.kind(file);
            if (!kind) return Decoration.none;
            const widget = new NoteEnd(this, file, file.path, kind, state.doc);
            return Decoration.set([Decoration.widget({widget, block: true, side: 100}).range(state.doc.length)]);
        };
        const footer = StateField.define<DecorationSet>({
            create: build,
            update: (old, tr) => tr.docChanged || tr.effects.some(e => e.is(refresh))
                || tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false)
                || tr.startState.field(editorInfoField, false)?.file !== tr.state.field(editorInfoField, false)?.file
                ? build(tr.state) : old,
            provide: field => EditorView.decorations.from(field)
        });
        // A vault save can update CodeMirror without a user editor-change.
        const placedUpdates = EditorView.updateListener.of(update => {
            if (!update.docChanged) return;
            for (const slot of this.slots.values()) {
                if (slot.placement && update.view.contentDOM.contains(slot.root)) this.schedule(slot);
            }
        });
        return [footer, placedUpdates, liveSlotMarkers(refresh, file => this.kind(file, true), file =>
            !!this.deps.hubMarkers?.() && this.active && this.deps.app.vault.getFileByPath(file.path) === file
            && !isTrackingNote(this.deps.app, file))];
    }

    onload(): void {
        this.active = true;
        const {workspace, metadataCache, vault} = this.deps.app;
        if (!workspace.on) return;
        const refresh = () => {
            for (const slot of this.slots.values()) if (slot.placement && !slot.current?.()) this.dirty.add(slot);
            this.schedule();
        };
        this.registerEvent(workspace.on('file-open', refresh));
        this.registerEvent(workspace.on('layout-change', refresh));
        this.registerEvent(workspace.on('active-leaf-change', refresh));
        this.registerEvent(workspace.on('editor-change', (_editor, info) => {
            for (const slot of this.slots.values()) if (slot.placement && slot.file === info.file) this.schedule(slot);
        }));
        if (metadataCache.on) this.registerEvent(metadataCache.on('changed', f => this.changed(f)));
        if (vault.on) {
            this.registerEvent(vault.on('delete', f => this.changed(f)));
            this.registerEvent(vault.on('rename', f => this.changed(f)));
        }
        refresh();
    }
    onunload(): void {
        this.active = false;
        for (const view of this.reading.keys()) this.drop(view);
        for (const root of this.slots.keys()) this.release(root);
        this.open.clear();
    }

    /** Only the current guides can acquire a linked Episode. Never search a
     * collection to decide whether an unrelated metadata notification matters. */
    private related(slot: Slot, f: TFile) {
        if (f === slot.file || f.path === slot.path || slot.dependencies.has(f)) return true;
        if (!f.parent || ![...slot.guides].some(g => g.parent === f.parent)) return false;
        const guide = this.deps.seasonOfEpisode(f);
        return !!guide && slot.guides.has(guide);
    }
    private changed(file: {path: string}): void {
        if (!(file instanceof TFile) || !file.path.endsWith('.md') || /(?:^|\/)RESUME_SESSION\.md$/iu.test(file.path)) return;
        if (this.open.has(file.path)) this.schedule();
        for (const slot of this.slots.values()) {
            if (this.related(slot, file)) {
                this.schedule(slot);
                if (slot.placement && slot.file === file) this.recheck(slot);
            }
            else if (slot.pending) slot.pending.add(file);
        }
    }
    refresh(): void {
        for (const slot of this.slots.values()) this.dirty.add(slot);
        this.schedule();
    }
    private schedule(slot?: Slot): void {
        if (!this.active) return;
        if (slot) this.dirty.add(slot);
        if (this.queued) return;
        this.queued = true;
        queueMicrotask(() => {
            this.queued = false;
            if (!this.active) return;
            this.syncReading();
            for (const item of this.dirty) {
                this.dirty.delete(item);
                if (this.slots.has(item.root)) void this.draw(item);
            }
        });
    }
    // A metadata event can precede the pane's new text. Recheck once after
    // layout, without remounting current controls or reading from disk.
    private recheck(slot: Slot): void {
        if (slot.frame !== undefined) return;
        const {root} = slot;
        slot.frame = root.ownerDocument.defaultView?.requestAnimationFrame(() => {
            slot.frame = undefined;
            if (this.slots.get(root) === slot && root.isConnected && !slot.current?.()) this.schedule(slot);
        });
    }

    mountDocumentBlock(root: HTMLElement, file: TFile, source: string, context: MarkdownPostProcessorContext): void {
        const id = documentBlockId(source);
        renderLiteralFence(root, source);
        if (!id || !this.active) return;
        const child = new MarkdownRenderChild(root), path = file.path;
        const slot: Slot = {root, file, path,
            valid: () => file.path === path && context.sourcePath === path,
            dependencies: new Set(), guides: new Set(), placement: {source, id, context}};
        // The native Live Preview widget can construct its child before
        // CodeMirror inserts the widget DOM and assigns its source position.
        this.recheck(slot);
        child.register(() => {
            if (this.slots.get(root) === slot) this.release(root);
        });
        context.addChild(child);
        this.attach(slot);
    }

    attach(slot: Slot): void {
        this.release(slot.root);
        slot.root.classList.add('library-note-body');
        this.slots.set(slot.root, slot);
        this.schedule(slot);
    }
    release(root: HTMLElement): void {
        const slot = this.slots.get(root);
        if (!slot) return;
        if (slot.frame !== undefined) root.ownerDocument.defaultView?.cancelAnimationFrame(slot.frame);
        this.slots.delete(root);
        this.dirty.delete(slot);
        slot.scope?.unload();
        if (slot.placement) {
            root.classList.remove('library-note-body');
            renderLiteralFence(root, slot.placement.source);
        } else root.replaceChildren();
    }

    private syncReading(): void {
        const found = new Set<MarkdownView>();
        this.open.clear();
        for (const {view} of this.deps.app.workspace.getLeavesOfType?.('markdown') ?? []) {
            if (!(view instanceof MarkdownView) || !view.file || view.getMode?.() !== 'preview') continue;
            const file = view.file, path = file.path;
            this.open.add(path);
            const kind = this.kind(file);
            if (!kind || typeof view.getViewData !== 'function') continue;
            const reading = view.containerEl.querySelector<HTMLElement>('.markdown-reading-view');
            if (!reading) continue;
            found.add(view);
            let entry = this.reading.get(view);
            if (!entry || entry.reading !== reading || entry.slot.file !== file || entry.slot.path !== path || entry.slot.kind !== kind) {
                this.drop(view);
                const root = reading.ownerDocument.createElement('div');
                const slot: Slot = {root, file, kind, path, dependencies: new Set(), guides: new Set(),
                    source: () => view.getViewData(), valid: () => view.file === file && view.getMode() === 'preview'};
                const observer = new MutationObserver(records => {
                    if (!records.some(r => !root.contains(r.target))) return;
                    if (!root.parentElement || !reading.contains(root)) this.place(slot, reading);
                    // Reading virtualizes sections independently. A saved
                    // section may rejoin the pane after the metadata event.
                    for (const child of this.slots.values()) {
                        if (!child.placement || child.file !== file || !reading.contains(child.root)) continue;
                        if (child.current ? !child.current() : records.some(r => [...r.addedNodes].some(n => n.contains(child.root)))) {
                            this.schedule(child);
                        }
                    }
                });
                observer.observe(reading, {childList: true, subtree: true});
                entry = {reading, slot, observer};
                this.reading.set(view, entry);
            }
            this.place(entry.slot, reading);
        }
        for (const view of this.reading.keys()) if (!found.has(view)) this.drop(view);
    }
    private place(slot: Slot, reading: HTMLElement): void {
        if (!this.active || !slot.valid()) return;
        // A transclusion may have its own footer before the page's, even
        // while the outer footer is outside Reading's virtual window.
        const sizer = reading.querySelector<HTMLElement>('.markdown-preview-sizer');
        const footer = sizer?.querySelector<HTMLElement>(':scope > .mod-footer');
        if (!footer || slot.root.parentElement === footer) return;
        footer.appendChild(slot.root);
        if (!this.slots.has(slot.root)) this.attach(slot);
    }
    private drop(view: MarkdownView): void {
        const entry = this.reading.get(view);
        if (!entry) return;
        this.reading.delete(view);
        entry.observer.disconnect();
        this.release(entry.slot.root);
        entry.slot.root.remove();
    }

    private async draw(slot: Slot): Promise<void> {
        const {file, path, root, placement} = slot, {app} = this.deps;
        const kind = placement ? this.kind(file, true) : slot.kind ?? '';
        slot.scope?.unload();
        slot.scope = undefined;
        slot.current = undefined;
        slot.pending = undefined;
        slot.guides.clear();
        slot.dependencies.clear();
        if (placement) renderLiteralFence(root, placement.source);
        else root.replaceChildren();
        const snapshot = placement && kind ? documentBlockSnapshot(app, root, file, placement.context, placement) : null;
        if (placement && !snapshot) return;
        const scope = slot.scope = new Component();
        scope.load();
        const current = () => this.slots.get(root) === slot && slot.scope === scope
            && slot.valid() && file.path === path && this.kind(file, !!placement) === kind
            && (!snapshot || snapshot.current());
        if (!current()) return;
        const text = snapshot?.text ?? slot.source?.() ?? '';
        let fm: Record<string, unknown>;
        try {fm = splitMediaFrontmatter(text).fm;} catch {return;}
        if (isTrackingFrontmatter(fm)) return;
        const placed = (text.includes('view document-block') || text.includes('view media-stacks')) && this.kind(file, true) === kind
            ? placedDocumentBlocks(text, kind) : new Map<DocumentBlock, DocumentBlockRange>();
        const requested = placement && placed.get(placement.id as DocumentBlock);
        if (placement && (!requested || !snapshot?.contains(requested))) return;
        if (kind === 'game' || kind === 'movie' || kind === 'book') {
            if (!matchesRetainedWriteKind(fm, kind)) return;
        } else if (tvNoteKind(fm, path) !== kind) return;
        if (requested?.block === 'connections' && (!this.deps.connections || Object.hasOwn(fm, 'jack_preview_of')
            || !!requested.legacyStacks !== placement?.source.startsWith('view media-stacks'))) return;
        const includes = (block: DocumentBlock) => placement ? requested?.block === block : !placed.has(block);
        if (placement) {
            slot.current = current;
            root.replaceChildren();
        }
        const common = {app, file, kind, text, fm, scope, current, includes};
        if (requested?.block === 'connections' && this.deps.connections) {
            mountConnections(root, file, {...this.deps.connections, explicitPlacement: true, headingPresent: requested.headingPresent}, scope);
            const shelf = root.querySelector<HTMLElement>(':scope > .library-connections');
            const release = shelf && this.deps.bind(shelf);
            if (release) scope.register(release);
            return;
        }
        const unbind = this.deps.bind(root);
        if (unbind) scope.register(unbind);
        if (kind === 'game' || kind === 'movie' || kind === 'book') {
            if (kind === 'game') mountGameNoteBody(root, {...common, separateCredits: placed.has('credits')});
            else mountTitleNoteBody(root, {...common, explicitPlacement: !!placement, movieGenre: this.deps.movieGenre});
            return;
        }
        const pending = slot.pending = new Set<TFile>();
        const follow = (f: TFile | null) => {
            if (f && slot.scope === scope) slot.dependencies.add(f);
            return f;
        };
        const guide = (f: TFile | null, episodes: readonly Episode[] = []) => {
            if (f && slot.scope === scope) {
                slot.guides.add(f);
                for (const ep of episodes) follow(ep.note);
            }
            return follow(f);
        };
        const tv = this.deps.tv();
        try {
            const {mountTvNoteBody} = await import('./tv-note-body');
            if (!current()) return;
            await mountTvNoteBody(root, {...common,
                seasonOfEpisode: f => guide(this.deps.seasonOfEpisode(f)), showOf: f => follow(this.deps.showOf(f)),
                tv: tv && {...tv,
                    progress: async show => {
                        const result = await tv.progress(show);
                        for (const row of result.seasons) guide(row.season, row.episodes);
                        return result;
                    },
                    episodes: async season => {
                        guide(season);
                        const rows = await tv.episodes(season);
                        guide(season, rows);
                        return rows;
                    }}
            });
        } catch {
            // Optional derived sections must never obscure the original note.
            if (slot.scope === scope) {
                if (placement) renderLiteralFence(root, placement.source);
                else root.replaceChildren();
            }
        } finally {
            if (slot.scope === scope) {
                slot.pending = undefined;
                if ([...pending].some(f => this.related(slot, f))) this.schedule(slot);
            }
        }
    }
}
