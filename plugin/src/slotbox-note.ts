import type {App, TAbstractFile, TFile} from 'obsidian';
import {captureHighlightBook, HighlightFolders, inHighlightFolder, type HighlightBook, type HighlightFolder} from './highlight-folder';
import {reportError} from './error-report';
import {inspectMarkdown, visibleInlineRuns} from './markdown-regions';
import {marginNoteLine, marginSpan, passageText} from './margin-note-span';
import {bookLinkState} from './slotbox-book-link';
import {isTrackingNote} from './tracking-write-retired';

export interface Highlight {quote: string; readwise: string | null; lineStart: number; lineEnd: number;}
const READWISE = /https:\/\/read\.readwise\.io\/read\/([\w-]+)/u;
// Inline web links the Book passage view can reproduce without running a
// second Markdown renderer, resolving embeds or fetching their destinations.
export const quoteLink = /\[([^\n[\]<>]+)\]\((https:\/\/[\w.-]+(?:\/[^\s()<>]*)?)\)/gu;
const VIEW_LINK = /\(?\[View Highlight\]\(https:\/\/read\.readwise\.io\/read\/[\w-]+\)\)?/giu;
const lf = (text: string) => text.replace(/\r\n?/gu, '\n');
const quoteText = (text: string) => text.replace(VIEW_LINK, '').replace(/\*\*/gu, '').trim();
export {marginNoteLine};

/** Blank non-body lines in place. Source and margin offsets still refer to the original note. */
export function passageLines(text: string): string[] {
    const lines = lf(text).replace(/^\uFEFF/u, '').split('\n');
    if (lines[0] === '---') {
        const end = lines.indexOf('---', 1);
        if (end === -1) return [];
        lines.fill('', 0, end + 1);
    }
    if (/\x60{3}|~~~|<|%%|\$\$/u.test(text)) {
        // A protected example is a boundary, even if its contents look like a note.
        let i = 0;
        inspectMarkdown(lines.join('\n'), (_line, _at, hidden) => {
            if (hidden) lines[i] = '\u0000';
            i++;
        });
    }
    return lines;
}

/** One highlight per consecutive run of quote lines inside ## Highlights. */
export function highlightsIn(text: string): Highlight[] {
    const lines = passageLines(text), out: Highlight[] = [];
    let inside = false;
    for (let i = 0; i < lines.length; i++) {
        if (/^##\s+Highlights\s*$/iu.test(lines[i])) {inside = true; continue;}
        if (/^#{1,2}\s/u.test(lines[i])) inside = false;
        if (!inside || !lines[i].startsWith('>')) continue;
        const span = marginSpan(lines, i);
        if (span) {i = span.end; continue;}
        const lineStart = i;
        while (lines[i + 1]?.startsWith('>')) i++;
        const raw = passageText(lines, lineStart, i), quote = quoteText(raw);
        if (quote) out.push({quote, readwise: READWISE.exec(raw)?.[0] ?? null, lineStart, lineEnd: i});
    }
    return out;
}
export const plainQuote = (quote: string): string => quoteText(quote).replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu, (_match, target: string, label: string | undefined) => label ?? target).replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1');
export function keyOf(highlight: Pick<Highlight, 'quote' | 'readwise'>): string {
    // Local keys stay inside one verified Book. Use the complete writer quotation, including links.
    return (highlight.readwise && READWISE.exec(highlight.readwise)?.[1]) || 'quote:' + quoteText(lf(highlight.quote));
}
export const isLocalQuoteKey = (key: string) => key.startsWith('quote:');

/** Older writers copied either the whole annotation or just its continuation.
 * Only replay the exact source run. A competing literal quotation vetoes Open. */
export function earlierCopies(text: string, highlights: readonly Highlight[]): Map<string, Set<string>> {
    const copies = new Map<string, Set<string>>();
    if (!text.includes('**Note:')) return copies;
    const lines = lf(text).split('\n');
    for (const highlight of highlights) {
        if (highlight.readwise || highlight.lineStart === highlight.lineEnd) continue;
        const run = lines.slice(highlight.lineStart, highlight.lineEnd + 1);
        if (!run.some(line => marginNoteLine.test(line))) continue;
        const current = keyOf(highlight);
        for (const version of [run, run.filter(line => !marginNoteLine.test(line))]) {
            const quote = version.map(line => line.replace(/^>\s?/u, '')).join('\n');
            const old = keyOf({quote, readwise: READWISE.exec(quote)?.[0] ?? null});
            if (old === current) continue;
            const interpretations = copies.get(old) ?? new Set<string>();
            interpretations.add(current);
            // An ID inside a personal line can veto a duplicate but never
            // proves that an imported highlight belongs to this local quote.
            if (!isLocalQuoteKey(old)) interpretations.add(old);
            copies.set(old, interpretations);
        }
    }
    if (copies.size) for (const row of highlights) {
        const exact = keyOf(row);
        copies.get(exact)?.add(exact);
    }
    return copies;
}
export const safeTitle = (title: string): string => Array.from(title).filter(char => char.charCodeAt(0) >= 32).join('').replace(/[\\/:*?"<>|#^[\]]/gu, '').trim().replace(/[. ]+$/u, '');
export function suggestedTitle(quote: string): string {return safeTitle(plainQuote(quote).replace(/\(Location\s+\d+\)/giu, '').trim().split(/\s+/u).slice(0, 6).join(' '));}
export function slotboxNoteText(sourcePath: string, sourceTitle: string, highlight: Highlight, thought: string): string {
    const body = quoteText(lf(highlight.quote)).split('\n').map(line => `> ${line}`).join('\n');
    // A printed title can contain wikilink syntax. The exact path alone is sufficient in that case.
    const alias = sourceTitle && !/[\r\n[\]]/u.test(sourceTitle) ? '|' + sourceTitle : '';
    return `${thought.trim() ? lf(thought) + '\n\n' : ''}> [!quote] [[${sourcePath.replace(/\.md$/u, '')}${alias}]]\n${body}${highlight.readwise ? '\n> [View highlight](' + highlight.readwise + ')' : ''}\n`;
}
/** Keep hidden lines as boundaries. YAML scalars cannot open a Markdown comment or fence. */
function calloutLines(text: string): string[] {
    const source = lf(text).replace(/^\uFEFF/u, '');
    const start = source.startsWith('---\n') ? /^---\n[\s\S]*?^---(?:\n|$)/mu.exec(source)?.[0].length : 0;
    if (start === undefined) return [];
    const lines: string[] = [];
    inspectMarkdown(source.slice(start), (line, _offset, hidden) => {lines.push(hidden ? '' : line);});
    return lines;
}
/** The source has to be the link in this specific callout, not a backlink elsewhere in the file. */
function linkedQuotations(text: string, linksSource?: (target: string) => boolean, tailOnly = false): Map<string, string> {
    const links = new Map<string, string>(), lines = calloutLines(text);
    for (let i = 0; i < lines.length; i++) {
        if (!/^>\s*\[!quote\](?:\s|$)/iu.test(lines[i])) continue;
        // The line can be visible while its only source link is inside an inline comment.
        const targets = visibleInlineRuns(lines[i]).flatMap(run => [...run.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/gu)]);
        const target = targets.length === 1 ? targets[0][1] : '';
        if (linksSource && (!target || !linksSource(target))) continue;
        const parts: string[] = [];
        while (i + 1 < lines.length && /^>/u.test(lines[i + 1])) parts.push(lines[++i].replace(/^>\s?/u, ''));
        if (tailOnly && i !== lines.length - 1) continue;
        const raw = parts.join('\n'), quote = quoteText(raw);
        if (quote) links.set(keyOf({quote, readwise: READWISE.exec(raw)?.[0] ?? null}), target);
    }
    return links;
}
export function keysInSlotboxNote(text: string, linksSource?: (target: string) => boolean): Set<string> {
    return new Set(linkedQuotations(text, linksSource).keys());
}
/** A matching example earlier in the thought cannot vouch for the appended quotation. */
export function hasWrittenQuote(text: string, sourcePath: string, key: string): boolean {
    return linkedQuotations(text, target => target === sourcePath.slice(0, -3), true).has(key);
}

type LinkEvidence = {path: string; target: string; mtime: number; size: number};

/** Source-keyed matches, with source text supplied by the existing render pass, never the header. */
export class SlotboxIndex {
    // Bridge only the gap between verification of our own create and Obsidian resolving its backlink.
    private awaiting = new Map<string, {source: TFile; sourcePath: string; folder: HighlightFolder;
        file: TFile; key: string; mtime: number; size: number}>();
    private matches = new Map<string, {book: HighlightBook; folder: HighlightFolder; paths: Set<string>;
        evidence: Map<string, LinkEvidence>; result: Map<string, TFile>; work: Promise<Map<string, TFile>>}>();
    private folders: HighlightFolders;
    private generation = 0;
    private stopped = false;
    private observeBooks?: () => void;
    private sources = new Map<string, {file: TFile; text: string; highlights: Highlight[]; copies: ReturnType<typeof earlierCopies>}>();
    private listeners = new Map<() => void, TFile | undefined>();
    constructor(readonly app: App) {this.folders = new HighlightFolders(app);}
    /** Only a vault rename supplies an old path. Metadata changed supplies the whole note as argument two. */
    watch(onBookChange: (listener: () => void) => () => void): () => void {
        const {vault, metadataCache} = this.app;
        this.stopped = false;
        const generation = ++this.generation;
        const active = () => this.generation === generation;
        const changed = (file: TAbstractFile) => {if (active()) this.refreshPaths([file.path]);};
        const modified = (file: TAbstractFile) => {
            if (!active()) return;
            this.awaiting.delete(file.path);
            changed(file);
        };
        const removed = (path: string, next?: string) => {
            if (!active()) return;
            for (const [note, receipt] of this.awaiting) {
                if ([note, receipt.sourcePath].some(p => p === path || p.startsWith(path + '/'))) this.awaiting.delete(note);
            }
            if (this.folders.removed(path)) this.invalidate();
            else this.refreshPaths(next ? [path, next] : [path]);
        };
        const files = [
            vault.on('modify', modified), vault.on('create', changed),
            vault.on('delete', file => removed(file.path)),
            vault.on('rename', (file, oldPath) => removed(oldPath, file.path)),
        ];
        const metadata = [metadataCache.on('changed', changed), metadataCache.on('resolve', changed)];
        let off: (() => void) | undefined;
        this.observeBooks = () => {off ??= onBookChange(() => {if (active()) this.invalidate();});};
        return () => {
            for (const ref of files) vault.offref(ref);
            for (const ref of metadata) metadataCache.offref(ref);
            off?.();
            if (!active()) return;
            this.observeBooks = undefined;
            this.stopped = true;
            this.generation++;
            this.matches.clear();
            this.awaiting.clear();
            this.sources.clear();
            this.listeners.clear();
            this.folders = new HighlightFolders(this.app);
        };
    }
    private refreshPaths(paths: string[]): void {
        const root = this.folders.observedPath();
        if (!root) return;
        const related = paths.filter(path => path === root || path.startsWith(root + '/') || root.startsWith(path + '/'));
        if (!related.length && !paths.some(path => this.matches.has(path))) return;
        const folder = this.folder();
        if (!folder) {this.invalidate(); return;}
        let changed = false;
        for (const [source, record] of this.matches) {
            // Remember paths as well as live links. A renamed or unlinked note is no longer in resolvedLinks.
            if (paths.includes(source) && !record.book.current() || related.some(path =>
                record.paths.has(path) || [...record.paths].some(note => note.startsWith(path + '/'))
                || inHighlightFolder(this.app, folder, path) && this.app.metadataCache.resolvedLinks[path]?.[source])) {
                this.matches.delete(source);
                changed = true;
            }
        }
        if (changed) this.changed();
    }
    folder(): HighlightFolder | undefined {return this.stopped ? undefined : this.folders.current();}
    chooseFolder(previous: HighlightFolder | undefined, next: HighlightFolder | undefined): void {
        if (this.stopped) return;
        this.folders.choose(previous, next);
        this.invalidate();
    }
    session(): () => boolean {
        const generation = this.generation;
        return () => !this.stopped && generation === this.generation;
    }
    book(file: TFile): HighlightBook | undefined {
        if (!this.stopped) return captureHighlightBook(this.app, file, this.session());
    }
    subscribe(fn: () => void, file?: TFile): () => void {
        this.listeners.set(fn, file);
        return () => this.listeners.delete(fn);
    }
    private changed(path?: string): void {
        // A disposed view must not suppress another view's update or the writer's Undo receipt.
        for (const [fn, file] of this.listeners) if (path === undefined || file?.path === path) {
            try {fn();} catch (error) {reportError('runtime', error);}
        }
    }
    invalidate(): void {this.matches.clear(); this.changed();}
    published(book: HighlightBook, folder: HighlightFolder, file: TFile, key: string): void {
        if (book.current() && this.folder() === folder && !this.app.metadataCache.resolvedLinks[file.path]?.[book.path]) {
            this.awaiting.set(file.path, {source: book.file, sourcePath: book.path, folder, file, key,
                mtime: file.stat.mtime, size: file.stat.size});
        }
        this.invalidate();
    }
    source(file: TFile, text: string, notify: 'all' | 'file' | 'none' = 'all'): Highlight[] {
        const old = this.sources.get(file.path);
        if (old?.file === file && old.text === text) return old.highlights;
        const highlights = highlightsIn(text), copies = earlierCopies(text, highlights);
        if (old?.copies.size || copies.size) this.matches.delete(file.path);
        this.sources.set(file.path, {file, text, highlights, copies});
        if (notify !== 'none') this.changed(notify === 'file' ? file.path : undefined);
        return highlights;
    }
    highlights(file: TFile): readonly Highlight[] {
        const source = this.sources.get(file.path);
        return source?.file === file ? source.highlights : [];
    }
    hasSource(file: TFile): boolean {return this.sources.get(file.path)?.file === file;}
    async remaining(file: TFile): Promise<Highlight[]> {
        const book = this.book(file);
        if (!book) return [];
        // A picker opened before the quote has rendered may read on explicit user input.
        if (!this.hasSource(file)) {
            const text = await this.app.vault.cachedRead(file);
            if (!book.current()) return [];
            this.source(file, text);
        }
        const matches = await this.forSource(file);
        return book.current() ? this.highlights(file).filter(h => !matches.has(keyOf(h))) : [];
    }
    forSource(source: TFile): Promise<Map<string, TFile>> {
        const folder = this.folder();
        if (!folder) return Promise.resolve(new Map<string, TFile>());
        this.observeBooks?.();
        const old = this.matches.get(source.path);
        if (old?.folder === folder && old.book.file === source && old.book.current()) return old.work;
        const book = this.book(source);
        if (!book) return Promise.resolve(new Map<string, TFile>());
        // Install the work before any read can synchronously invalidate it.
        const paths = new Set<string>(), result = new Map<string, TFile>(), evidence = new Map<string, LinkEvidence>();
        const work = Promise.resolve().then(() => this.collect(book, folder, paths, result, evidence));
        this.matches.set(book.path, {book, folder, paths, result, evidence, work});
        return work;
    }
    /** Recheck the exact handle and resolved backlink when a painted control is used. */
    linked(source: TFile, file: TFile, path: string, key: string): boolean {
        const record = this.matches.get(source.path), proof = record?.evidence.get(key);
        if (!record || !proof || proof.path !== path || record.result.get(key) !== file || record.book.file !== source
            || !record.book.current() || record.folder !== this.folder() || file.stat.mtime !== proof.mtime || file.stat.size !== proof.size
            || this.candidate(record.book, record.folder, path) !== file) return false;
        return proof.target ? bookLinkState(this.app, source, path, proof.target) === 'resolved'
            : this.awaiting.get(path)?.key === key;
    }
    private candidate(book: HighlightBook, folder: HighlightFolder, path: string): TFile | undefined {
        if (path === book.path || !inHighlightFolder(this.app, folder, path)) return;
        const receipt = this.awaiting.get(path);
        const resolved = this.app.metadataCache.resolvedLinks[path]?.[book.path];
        const owns = receipt && receipt.source === book.file && receipt.sourcePath === book.path
            && receipt.folder.folder === folder.folder && receipt.folder.path === folder.path;
        if (!resolved && !owns) return;
        const file = this.app.vault.getFileByPath(path);
        if (owns && (resolved || receipt.file !== file || file.path !== path || file.parent !== folder.folder
            || receipt.mtime !== file.stat.mtime || receipt.size !== file.stat.size || isTrackingNote(this.app, file))) {
            this.awaiting.delete(path);
            if (!resolved) return;
        }
        if (file?.path === path && !isTrackingNote(this.app, file)) return file;
    }
    /** Read candidates for this one Book. A writer must check this set again after waiting for bytes. */
    candidates(book: HighlightBook, folder: HighlightFolder) {
        const files = new Map<string, {file: TFile; provisional?: string}>();
        if (!book.current() || this.folder() !== folder) return files;
        const consider = (path: string) => {
            const file = this.candidate(book, folder, path);
            if (file) {
                const receipt = this.awaiting.get(path);
                files.set(path, {file, provisional: receipt?.source === book.file && receipt.sourcePath === book.path ? receipt.key : undefined});
            }
        };
        for (const path in this.app.metadataCache.resolvedLinks) consider(path);
        for (const path of this.awaiting.keys()) if (!files.has(path)) consider(path);
        return files;
    }
    private async collect(book: HighlightBook, folder: HighlightFolder, paths: Set<string>, matches: Map<string, TFile>,
        evidence: Map<string, LinkEvidence>): Promise<Map<string, TFile>> {
        const live = () => this.matches.get(book.path)?.book === book && this.folder() === folder && book.current();
        if (!live()) return new Map();
        const files = [...this.candidates(book, folder)].map(([path, value]) => ({path, ...value}));
        for (const {path} of files) paths.add(path);
        files.sort((a, b) => b.file.stat.ctime - a.file.stat.ctime || b.path.localeCompare(a.path));
        const entries = await Promise.all(files.map(async ({file, path, provisional}) => {
            const {mtime, size} = file.stat;
            const current = () => live() && this.candidate(book, folder, path) === file && file.stat.mtime === mtime && file.stat.size === size;
            try {
                if (!current()) return null;
                let links: Map<string, string>;
                if (provisional !== undefined) links = new Map([[provisional, '']]);
                else {
                    const text = await this.app.vault.cachedRead(file);
                    if (!current()) return null;
                    links = linkedQuotations(text, target => bookLinkState(this.app, book.file, path, target) === 'resolved');
                }
                return {file, path, mtime, size, current, links};
            } catch {return null;}
        }));
        if (!live()) return matches;
        const source = this.sources.get(book.path), copies = source?.file === book.file ? source.copies : undefined;
        const ambiguous = new Set<string>();
        for (const entry of entries) if (entry?.current()) for (const [raw, target] of entry.links) {
            const interpretations = copies?.get(raw);
            if (interpretations && interpretations.size > 1) continue;
            const key = interpretations?.values().next().value ?? raw;
            if (ambiguous.has(key)) continue;
            if (matches.get(key) === entry.file) continue;
            if (matches.has(key)) {
                // Separate files with the same local quotation have no reliable tie-breaker.
                if (isLocalQuoteKey(key)) {
                    ambiguous.add(key);
                    matches.delete(key);
                    evidence.delete(key);
                }
                continue;
            }
            matches.set(key, entry.file);
            evidence.set(key, {path: entry.path, target, mtime: entry.mtime, size: entry.size});
        }
        return matches;
    }
}
