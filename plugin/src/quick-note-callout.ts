



import {Component, MarkdownRenderer, type App, type TFile} from 'obsidian';

import {opensQuickNote} from './note-callouts';
import {quickNoteRange, type QuickNoteRange} from './quick-note-range';

export const QUICK_NOTE = 'Quick note';
// Reading shares one immutable array per revision. Avoid rescanning a long
// document for each fragment. Leave ambiguous sections to Obsidian.
const pageRange = new WeakMap<readonly string[], QuickNoteRange | null>();
function visibleRange(lines: readonly string[]) {
    if (pageRange.has(lines)) return pageRange.get(lines);
    let range: QuickNoteRange | null = null;
    const yaml = /^\uFEFF?---\r?$/u.test(lines[0] ?? '') ? lines.findIndex((line, i) => i > 0 && /^---\r?$/u.test(line)) + 1 : 0;
    try {
        const body = yaml ? lines.slice(yaml) : lines;
        if (!body.some(opensQuickNote)) range = quickNoteRange(body.join('\n'));
        if (range) {range.heading += yaml; range.limit += yaml;}
    } catch { /* Multiple sections or an unfinished block stay native. */ }
    pageRange.set(lines, range);
    return range;
}

export function quickNoteBody(lines: readonly string[], heading: number): {start: number; end: number; text: string} | null {
    const span = visibleRange(lines);
    if (!span || span.heading !== heading) return null;
    let start = heading + 1, end = Math.min(lines.length, span.limit);
    while (start < end && !lines[start].trim()) start++;
    while (end > start && !lines[end - 1].trim()) end--;
    return {start, end, text: lines.slice(start, end).join('\n')};
}

export function quickNoteHeadingOf(lines: readonly string[], at: number): number {
    const span = visibleRange(lines);
    return span && at > span.heading && at < span.limit ? span.heading : -1;
}


export const quickNoteCallout = (body: string): string => [`> [!quick-note] ${QUICK_NOTE}`, ...body.split('\n').map(line => line.trim() ? `> ${line}` : '>')].join('\n');

/**
 * Reading view: the heading's section holds the callout. Obsidian re-renders only the sections whose source changed,
 * and the heading's own line doesn't change when the text does, so the callout redraws itself from the note's text
 * whenever that text changes (a save from the quick note sheet, an edit elsewhere, Sync). An empty quick note draws
 * nothing and shows again when it gets text.
 */
export function mountQuickNote(el: HTMLElement, host: HTMLElement, file: TFile, app: App, owner: Component, initial: string): void {
    let shown: string | null = null, part: Component | null = null, generation = 0, revision = 0;
    const reset = () => {
        generation++;
        el.removeClass('library-quick-note-section');
        part?.unload(); part = null; host.empty();
        shown = null;
    };
    owner.register(() => {revision++; reset();});
    const draw = (text: string) => {
        if (text === shown) return;
        reset();
        if (!text.trim()) return;
        shown = text;
        const mine = generation;
        part = new Component(); part.load(); owner.addChild(part);
        // A late renderer must never append to the current revision. Native
        // siblings remain visible until this specific replacement is ready.
        const pending = host.ownerDocument.createElement('div');
        void renderQuickNote(pending, text, app, file.path, part).then(() => {
            if (mine !== generation || host.parentElement !== el) return;
            if (!hasQuickNoteContent(pending, text)) {reset(); return;}
            host.addClass('library-quick-note');
            host.replaceChildren(...pending.childNodes);
            el.addClass('library-quick-note-section');
        }).catch(() => {if (mine === generation) reset();});
    };
    draw(initial);
    owner.registerEvent(app.metadataCache.on('changed', changed => {
        if (changed.path !== file.path) return;
        const mine = ++revision;
        if (!el.hasClass('library-quick-note-section') && part) reset();
        void app.vault.cachedRead(changed).then(content => {
            if (mine !== revision) return;
            const lines = content.split('\n'), at = visibleRange(lines)?.heading ?? -1;
            draw(at >= 0 ? quickNoteBody(lines, at)?.text ?? '' : '');
        }).catch(() => {if (mine === revision) reset();});
    }));
}

export function hasQuickNoteContent(host: HTMLElement, text: string): boolean {
    const content = host.querySelector('.callout[data-callout="quick-note"] > .callout-content');
    return content ? Boolean(content.textContent?.trim() || content.querySelector('img, .internal-embed, iframe, video, audio'))
        : host.textContent === quickNoteCallout(text);
}

/** Draws the quick note as a callout into `host`. */
export async function renderQuickNote(host: HTMLElement, body: string, app: App, sourcePath: string, component: Component): Promise<void> {
    host.addClass('library-quick-note');
    await MarkdownRenderer.render(app, quickNoteCallout(body), host, sourcePath, component);
}
