import {isBookMarginSource} from './article-book-lifetime';
import {captureMarginNote} from './margin-note-transform';
import {Notice, SearchComponent, setIcon, type App, type Component, type MarkdownView, type TFile} from 'obsidian';
import {prepareArticleBookSource, articleBookStats, keptQuoteText} from './article-book-stats';
import {marginFormatError, marginSpan} from './margin-note-span';
import {deferMarginsWatch, disposeMarginsIndex as disposeIndex} from './margins-index';
import {captureBookMarginTarget, isLocalBookMargins, ProductionEdits} from './production-edits';
import {slotboxControl} from './slotbox-control';
import type {Highlight, SlotboxIndex} from './slotbox-note';
import type {BookHighlightRange} from './book-highlight-ranges';
import {bookPassage, drawBookPassage} from './book-highlight-passage';

type ArticleBookPart = 'stats' | 'margins' | BookHighlightRange;
export type ArticleBookMount = (root: HTMLElement, file: TFile, scope: Component, part: ArticleBookPart, text?: string | (() => string | undefined)) => Promise<void>;
const singularStats = new Map([['Highlights', 'Highlight'], ['Notes', 'Note'], ['Words kept', 'Word kept']]);
const readingEdits = new WeakMap<App, Set<() => void>>();
export function disposeMarginsIndex(app: App): void {
    for (const close of readingEdits.get(app) ?? []) close();
    readingEdits.delete(app);
    disposeIndex(app);
}
// The chunk host registers disposal once. Book headers never start a census.
export const getMarginsIndex = (app: App) => ({watch: (scope: Component) => deferMarginsWatch(app, scope)});
export interface ArticleBookUiDeps {app: App; slotbox: SlotboxIndex; readingOwner?: () => boolean; source(): {path: string; text: string; highlights: readonly Highlight[]} | undefined;}

const bookFailure = "Couldn't confirm the save. Check this Book before trying again.";
function draftControls(draft: HTMLElement, input: HTMLTextAreaElement, status: HTMLElement, next: string, active: () => boolean, dismiss: () => void): void {
    if (next) {
        const copy = draft.createEl('button', {text: 'Copy', attr: {type: 'button'}});
        copy.addEventListener('click', () => {
            if (!active()) return;
            const selected = () => {
                if (!active()) return;
                input.focus(); input.select();
                status.setText('Draft selected. Copy it to keep it.');
            };
            try {
                const clipboard = input.ownerDocument.defaultView?.navigator.clipboard;
                if (!clipboard?.writeText) {selected(); return;}
                void clipboard.writeText(next).then(() => {
                    if (active()) copy.setText('Copied');
                }, selected);
            } catch {selected();}
        });
    }
    draft.createEl('button', {text: 'Discard', attr: {type: 'button'}}).addEventListener('click', () => {
        if (!active()) return;
        dismiss();
    });
}

// Reading can destroy a paragraph without ever blurring its editor. Remember the
// original pane while connected. A retired edit has no save action or row binding.
function readingEdit(root: HTMLElement, input: HTMLTextAreaElement, original: string, file: TFile, deps: ArticleBookUiDeps,
    retiring: Set<() => void>, releaseInline: () => void) {
    const owner = deps.readingOwner, reading = root.closest<HTMLElement>('.markdown-reading-view');
    if (!owner || !reading) return;
    const panel = reading, {app} = deps, doc = panel.ownerDocument, path = file.path;
    const leaf = app.workspace.getLeavesOfType('markdown').find(item => item.view.containerEl.contains(panel));
    if (!leaf) return;
    const view = leaf.view as MarkdownView, container = view.containerEl, parent = file.parent;
    const edits = readingEdits.get(app) ?? new Set<() => void>();
    readingEdits.set(app, edits);
    let closed = false, retired = false, pending = false, text = input.value, message = bookFailure;
    let recovery: HTMLElement | undefined, edited = false;
    const owns = () => !closed && panel.isConnected && panel.ownerDocument === doc && !doc.defaultView?.closed &&
        leaf.view === view && view.containerEl === container && container.contains(panel) && view.getMode() === 'preview' &&
        view.file === file && file.path === path && file.parent === parent && app.workspace.getLeavesOfType('markdown').includes(leaf) && owner();
    const attached = () => !retired && owns() && panel.contains(root) && root.contains(input);
    const writable = () => attached() && isLocalBookMargins(app, file);
    function close() {
        if (closed) return;
        closed = true;
        edits.delete(close); retiring.delete(retire);
        observer.disconnect();
        for (const ref of workspaceRefs) app.workspace.offref(ref);
        for (const ref of vaultRefs) app.vault.offref(ref);
        if (changed) app.metadataCache.offref(changed);
        releaseInline();
        recovery?.remove();
    }
    function offer() {
        if (!owns()) {close(); return;}
        if (pending || recovery) return;
        const draft = doc.createElement('div');
        recovery = draft;
        draft.className = 'library-ab-draft';
        draft.setAttribute('role', 'group');
        draft.setAttribute('aria-label', 'Unsaved margin note');
        const status = draft.createDiv({attr: {role: 'status'}});
        const field = draft.createEl('textarea', {cls: 'library-ab-note-input', attr: {'aria-label': 'Margin note draft'}});
        field.readOnly = true;
        field.value = text;
        field.rows = 3;
        draftControls(draft, field, status, text, () => owns() && draft.parentElement === panel, close);
        panel.prepend(draft);
        status.setText(message);
    }
    function retire() {
        if (closed || retired) return;
        retired = true;
        retiring.delete(retire);
        if (!edited && !pending && !input.readOnly) text = input.value;
        if (text === original || (!original && !text.trim())) {close(); return;}
        releaseInline();
        // Let child teardown and navigation complete before checking the original pane.
        queueMicrotask(offer);
    }
    function check() {
        if (!owns() || (recovery && recovery.parentElement !== panel)) {close(); return;}
        if (!attached()) retire();
    }
    // Watch removal of the actual ancestors only, never other notes or their text.
    const Observer = doc.defaultView?.MutationObserver ?? MutationObserver;
    const observer = new Observer(check);
    for (let el: HTMLElement | null = input; el; el = el.parentElement) observer.observe(el, {childList: true});
    const workspaceRefs = [app.workspace.on('file-open', check), app.workspace.on('layout-change', check)];
    const vaultRefs = [app.vault.on('rename', check), app.vault.on('delete', check)];
    const changed = app.metadataCache.on?.('changed', target => {if (target === file) check();});
    input.addEventListener('input', () => {
        if (!pending && attached() && !input.readOnly) {edited = true; text = input.value;}
    });
    edits.add(close); retiring.add(retire);
    return {
        close, attached, retire, writable,
        saving(next: string) {pending = true; text = next;},
        failed(reason: string) {pending = false; message = reason; if (retired) offer(); else check();}
    };
}

/** Render only already-loaded source. Observing the shared census never starts it. */
export function mountArticleBookUi(root: HTMLElement, file: TFile, scope: Component, part: ArticleBookPart, deps: ArticleBookUiDeps): () => void {
    if (!isBookMarginSource(deps.app, file)) return () => {};
    const fragment = typeof part === 'object' ? part : undefined;
    const bookTarget = part !== 'stats' ? captureBookMarginTarget(deps.app, file) : undefined;
    let last: string | undefined, source: ReturnType<typeof prepareArticleBookSource> | undefined;
    let mode: 'notes' | 'all' = 'notes', query = '', expanded = false, initialized = false, alive = true;
    let controls: Array<() => void> = [];
    // In-memory only, owned by this file and pane. A filter or a mode change
    // can remove a passage while its save is still awaiting acknowledgement.
    const drafts = new Map<string, HTMLElement>();
    const retiring = new Set<() => void>();
    const clearControls = () => {for (const off of controls) off(); controls = [];};
    const paint = () => {
        if (!alive) return;
        const loaded = deps.source();
        if (!loaded || loaded.path !== file.path) return;
        const {text, highlights} = loaded;
        if (last !== text) {
            last = text;
            if (fragment) {
                const highlight = highlights[fragment.index], expected = fragment.row.highlight;
                if (text !== fragment.text || !highlight || highlight.lineStart !== expected.lineStart
                    || highlight.lineEnd !== expected.lineEnd || highlight.quote !== expected.quote || highlight.readwise !== expected.readwise) return;
                const notes = fragment.row.notes.filter(n => n.line >= fragment.first && n.line <= fragment.last);
                source = {all: [{highlight, notes}], notes, unmatchedNotes: [], supported: true, words: 0};
            } else source = prepareArticleBookSource(text, highlights);
        }
        if (!source) return;
        if (part === 'stats') {
            root.empty();
            const rows = articleBookStats(file.path, true, source, deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, {status: 'idle', sources: []});
            root.hidden = rows.length === 0;
            root.toggleClass('library-ab-stats', rows.length > 0);
            for (const row of rows) {
                const cell = root.createDiv({cls: 'library-ab-stat'});
                cell.createDiv({cls: 'library-ab-value', text: row.value.toLocaleString('en-US') + (row.label === 'Published to read' ? row.value === 1 ? ' day' : ' days' : '')});
                cell.createDiv({cls: 'library-ab-label', text: row.value === 1 ? singularStats.get(row.label) ?? row.label : row.label});
                // Reserve the single caption line before the complete census arrives.
                if (row.label === 'Highlights') cell.createDiv({cls: 'library-ab-rank', text: row.rank ?? ''});
            }
            return;
        }
        if (!source.all.length && !source.notes.length && !drafts.size) {clearControls(); root.empty(); return;}
        if (!initialized) {mode = !fragment && source.notes.length ? 'notes' : 'all'; initialized = true;}
        clearControls(); root.empty(); root.addClass('library-ab-margins');
        let search: SearchComponent | undefined;
        if (fragment) root.addClass('library-book-highlight');
        else {
            const heading = root.createEl('h2', {text: 'Highlights'}), segments = heading.createSpan({cls: 'library-ab-segments'});
            for (const value of ['notes', 'all'] as const) {
                const button = segments.createEl('button', {text: `${value === 'notes' ? 'Notes' : 'All'} ${(value === 'notes' ? source.notes.length : source.all.length + source.unmatchedNotes.length).toLocaleString('en-US')}`, attr: {type: 'button', 'aria-pressed': String(mode === value)}});
                button.addEventListener('click', () => {
                    if (!alive || !root.contains(button)) return;
                    const focused = root.ownerDocument.activeElement === button;
                    mode = value;
                    expanded = false;
                    paint();
                    if (focused) root.querySelector<HTMLElement>('.library-ab-segments [aria-pressed=true]')?.focus({preventScroll: true});
                });
            }
            search = new SearchComponent(root).setPlaceholder('Search highlights and notes').setValue(query);
        }
        const list = root.createDiv({cls: 'library-ab-list'});
        const lines = fragment?.lines ?? text.split(/\r?\n/u);
        const draw = () => {
            if (!alive) return;
            for (const draft of drafts.values()) list.before(draft);
            clearControls(); list.empty();
            if (!source) return;
            const rows: Array<{notes: readonly {note: string; line: number}[]; quote: string; highlight?: Readonly<Highlight>; line: number}> = mode === 'notes'
                ? source.notes.map(note => ({notes: [note], quote: source!.all.some(row => row.notes.includes(note)) ? note.quote : '', highlight: source!.all.find(row => row.notes.includes(note))?.highlight, line: note.line}))
                : [...source.all.map(row => ({notes: row.notes, quote: keptQuoteText(row.highlight.quote), highlight: row.highlight, line: row.highlight.lineStart})), ...source.unmatchedNotes.map(note => ({notes: [note], quote: '', line: note.line}))].sort((a,b)=>a.line-b.line);
            const words = query.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
            const filtered = rows.filter(row => words.every(word => row.quote.toLocaleLowerCase().includes(word) || row.notes.some(note => note.note.toLocaleLowerCase().includes(word))));
            for (const row of filtered.slice(0, expanded ? undefined : 6)) {
                const entry = list.createDiv({cls: 'library-ab-entry'}), prose = entry.createDiv();
                const drawQuote = () => {
                    if (fragment && fragment.first !== fragment.row.highlight.lineStart) return;
                    const passage = row.highlight ? bookPassage(lines, row.highlight) : row.quote;
                    if (!passage) return;
                    const el = prose.createDiv({cls: 'library-ab-quote' + (row.notes.length ? '' : ' is-alone')});
                    drawBookPassage(el, passage);
                };
                drawQuote();
                const bindEditor = (button: HTMLElement, host: HTMLElement, value: string, noteLine: number | null) => {
                    if (!row.highlight) return;
                    const passage = row.highlight, siblings = fragment?.row.notes ?? source!.notes;
                    const key = passage.lineStart + '/' + String(noteLine);
                    button.addEventListener('click', () => {
                        if (!alive || !root.contains(button) || prose.querySelector('textarea:not([readonly])')) return;
                        const pending = drafts.get(key);
                        if (pending) {pending.querySelector('textarea')?.focus(); return;}
                        // Capture from the immutable draw-time revision only on demand.
                        const highlight = captureMarginNote(text, passage, noteLine, siblings);
                        const input = host.createEl('textarea', {cls: 'library-ab-note-input', attr: {placeholder: 'Add a note', 'aria-label': 'Margin note'}});
                        input.value = value; button.hidden = true;
                        let cancelled = false, saved = false, released = false;
                        let inline: HTMLElement | undefined;
                        const releaseInline = () => {
                            if (released) return;
                            released = true; cancelled = true;
                            if (inline && drafts.get(key) === inline) drafts.delete(key);
                            inline?.remove(); input.remove(); button.hidden = false;
                        };
                        const reading = readingEdit(root, input, value, file, deps, retiring, releaseInline);
                        if (deps.readingOwner && root.closest('.markdown-reading-view') && !reading?.writable()) {
                            reading?.close(); releaseInline(); return;
                        }
                        const grow = () => {
                            // scrollHeight includes padding but the border-box field also needs its borders.
                            const border = input.offsetHeight - input.clientHeight;
                            input.setCssProps({'--library-note-height': `${Math.max(44, input.scrollHeight + border)}px`});
                        };
                        input.addEventListener('input', grow);
                        const restore = () => {if (reading) reading.close(); else releaseInline();};
                        const refocus = () => {
                            if (pendingRefresh) refresh();
                            (root.contains(button) ? button : root.querySelector('input'))?.focus({preventScroll: true});
                        };
                        input.addEventListener('keydown', event => {
                            if (!saved && event.key === 'Escape' && (!reading || reading.attached())) {
                                event.preventDefault(); event.stopPropagation();
                                restore(); refocus();
                            }
                        });
                        input.addEventListener('blur', () => {
                            if (cancelled || saved || !alive) return; saved = true;
                            if (reading && !reading.attached()) {reading.retire(); return;}
                            if (deps.readingOwner && (!root.isConnected || !root.contains(input))) return;
                            const next = input.value;
                            if (next === value || !value && !next.trim()) {
                                restore();
                                if (pendingRefresh) refresh();
                                return;
                            }
                            reading?.saving(next);
                            const draft = host.createDiv({cls: 'library-ab-draft'});
                            inline = draft; drafts.set(key, draft);
                            input.readOnly = true;
                            input.setAttribute('aria-label', 'Margin note draft');
                            draft.append(input);
                            const status = draft.createDiv({text: 'Saving…', attr: {role: 'status'}});
                            const active = () => alive && drafts.get(key) === draft && root.contains(draft) && (!reading || reading.attached());
                            const saving = reading && !reading.writable()
                                ? Promise.reject(new Error(bookFailure))
                                : new ProductionEdits(deps.app).saveBookMargin(bookTarget, text, highlight, next, () => alive && (!reading || reading.writable()) && deps.source()?.text === text);
                            void saving.then(() => {
                                if (!active()) {reading?.close(); return;}
                                restore();
                                if (!root.querySelector('textarea, :focus')) paint();
                            }, (error: unknown) => {
                                const message = error instanceof Error && error.message === marginFormatError
                                    ? marginFormatError
                                    : bookFailure;
                                reading?.failed(message);
                                if (!active()) return;
                                status.setText(message);
                                new Notice(message);
                                draftControls(draft, input, status, next, active, () => {restore(); refocus();});
                            });
                        });
                        input.focus(); grow();
                    });
                };
                const notes = mode === 'all' && row.notes.length ? prose.createDiv({cls: 'library-ab-note-blocks'}) : prose;
                for (const annotation of row.notes) {
                    const host = mode === 'all' ? notes.createDiv() : notes;
                    const editable = row.highlight && marginSpan(lines, annotation.line)?.closed;
                    const button = host.createEl(editable ? 'button' : 'div', {cls: 'library-ab-note'});
                    if (fragment && editable) {
                        const label = button.createSpan({cls: 'library-book-annotation'});
                        setIcon(label.createSpan(), 'pen-line');
                        label.createSpan({text: 'Margin note'});
                        setIcon(label.createSpan(), 'pencil');
                        drawBookPassage(button, annotation.note);
                    } else button.append(annotation.note);
                    if (editable) {button.setAttribute('type', 'button'); bindEditor(button, host, annotation.note, annotation.line);}
                }
                if (row.highlight && (!fragment || fragment.first === row.highlight.lineStart)) {
                    if (!(fragment?.row.notes ?? row.notes).length) {
                        const button = prose.createEl('button', {cls: 'library-ab-add-note', attr: {type: 'button'}});
                        button.append('+ '); button.createSpan({text: 'Note'}); bindEditor(button, prose, '', null);
                    }
                    const control = slotboxControl(deps.app, file, row.highlight, deps.slotbox, root.ownerDocument); entry.append(control.el); controls.push(control.destroy);}
            }
            if (!filtered.length) list.createDiv({cls: 'library-ab-entry', text: 'Nothing matches'});
            if (filtered.length > 6) {
                const more = list.createEl('button', {cls: 'library-ab-more', text: expanded ? 'Show less' : `See all ${filtered.length.toLocaleString('en-US')}`, attr: {type: 'button'}});
                more.addEventListener('click', () => {
                    if (!alive || !root.contains(more)) return;
                    const focused = root.ownerDocument.activeElement === more;
                    expanded = !expanded;
                    draw();
                    if (focused) list.querySelector<HTMLElement>('.library-ab-more')?.focus();
                });
            }
        };
        search?.onChange(value => {query = value; expanded = false; draw();}); draw();
    };
    scope.register(() => {alive = false; for (const retire of retiring) retire(); drafts.clear(); clearControls();});
    // Leave active edits and unacknowledged drafts in place. Repaint after the
    // final focus change, including an Escape or a rejected draft's Discard.
    let pendingRefresh = false;
    const refresh = () => {
        if (!alive) return;
        pendingRefresh = !!root.querySelector('textarea, :focus');
        if (!pendingRefresh && deps.source()?.text !== last) paint();
    };
    if (part !== 'stats') scope.registerDomEvent(root, 'focusout', () => {
        if (pendingRefresh) queueMicrotask(refresh);
    });
    paint();
    return refresh;
}
