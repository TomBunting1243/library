import {VEIL} from './navigation-veil';
import {editorHubHeadings} from './hub-editor-headings';
import {focusHubSearch} from './hub-search-focus';
import {searchTarget} from './hub-search-heading';
import {MarkdownView, Notice, type App, type TFile} from 'obsidian';
import {jumpToHubHeading} from './dashboard-hub';
import {optionalHubSection, type HubSection} from './hub-sections';
import {coverInset} from './cover-inset';

/** Re-apply the source anchor at most this often while the heading is virtualized away. */
const REANCHOR_MS = 500;
/** How long a heading read far above the view is left alone before the jump follows it by its measured offset. */
const COLLAPSE_WAIT_MS = 1000;
/** Consecutive 50 ms polls the drawn, ready heading must hold its aligned place before it takes focus. */
const STEADY_POLLS = 2;
/** How long a drawn heading waits for its own Base to stop loading before it takes focus anyway. */
const BASE_WAIT_MS = 4000;

/** The hub note's own drawn H2 for this section: never a same-named heading inside an embed, Base or nested preview. */
function ownHeading(container: HTMLElement, text: string): HTMLElement | undefined {
    // The reading view's own scroller; a nested preview (an embed, a header card) can come first in the leaf.
    const preview = container.querySelector<HTMLElement>('.markdown-reading-view > .markdown-preview-view') ?? container.querySelector<HTMLElement>('.markdown-preview-view');
    if (!preview) return undefined;
    return [...preview.querySelectorAll<HTMLElement>('h2')].find(el => (el.getAttribute('data-heading') === text || el.textContent?.trim() === text)
        && el.closest('.markdown-preview-view') === preview && !el.closest('.markdown-embed, .internal-embed, .bases-view, .library-bases-view, .block-language-base'));
}

function missingHeading(section: HubSection): void {
    if (optionalHubSection(section) && section.heading !== section.label) {
        new Notice(`This page has no “${section.label}” section.`);
        return;
    }
    new Notice(optionalHubSection(section) ? `This page has no “${section.heading}” heading.` : `Nothing in ${section.label} right now`);
}

// Live Preview and Source share the editor. An unsaved rearrangement can precede the metadata cache.
async function jumpEditorSection(app: App, file: TFile, view: MarkdownView, section: HubSection, active: () => boolean) {
    const editor = view.editor;
    if (!editor) return;
    const source = editor.getValue();
    const headings = editorHubHeadings(source);
    const destination = section.key === 'lenses' ? searchTarget(file.path, source, headings) : section.heading;
    const targets = headings.filter(item => item.level === 2 && item.heading === destination);
    if (!active()) return;
    if (!targets.length) {missingHeading(section); return;}
    if (targets.length > 1) {new Notice(`More than one heading matches ${section.label}`); return;}
    const position = {line: targets[0].position.start.line, ch: 0};
    const root = view.containerEl, doc = root.ownerDocument;
    const owns = () => active() && root.isConnected && view.editor === editor;
    if (!owns()) return;
    // Swapping files can hide the editor for up to 800 ms. Position exactly once.
    // A hidden editor can accept a cursor while focus silently falls back to the body.
    // A warm command can start from a Search field on this page. Transfer that focus
    // immediately, but never take it back from another control on a later attempt.
    if (!root.classList.contains(VEIL) && doc.activeElement && root.contains(doc.activeElement) && !editor.hasFocus()) editor.focus();
    if (!owns()) return;
    editor.setCursor(position);
    if (!owns()) return;
    editor.scrollIntoView({from: position, to: position}, true);
    const deadline = Date.now() + 1500;
    let steady = 0;
    while (owns() && Date.now() < deadline) {
        const cursor = editor.getCursor();
        if (cursor.line !== position.line || cursor.ch !== position.ch || editor.getValue() !== source) return;
        if (root.classList.contains(VEIL)) steady = 0;
        else {
            if (!editor.hasFocus()) {
                if (doc.activeElement && doc.activeElement !== doc.body) return;
                editor.focus();
                if (!owns()) return;
            }
            steady = editor.hasFocus() ? steady + 1 : 0;
            if (steady >= STEADY_POLLS) {
                if (section.key === 'lenses') focusHubSearch(app, file, section.hub, owns);
                return;
            }
        }
        await new Promise(resolve => window.setTimeout(resolve, 50));
    }
}

/** Lazy, invocation-only drawing work. The native heading route also renders virtualized sections. */
export async function jumpHubSection(app: App, file: TFile, view: MarkdownView, section: HubSection, active: () => boolean = () => true): Promise<void> {
    let cancelled = false;
    const mode = view.getMode();
    const owns = () => !cancelled && active() && view.file === file && app.workspace.getActiveViewOfType(MarkdownView) === view && view.getMode() === mode;
    // Never invoke the native helper's source-mode fallback after a superseding mode change.
    if (!owns()) return;
    const deadline = Date.now() + 60000;
    const doc = view.containerEl.ownerDocument, events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'click'] as const;
    const cancel = () => {cancelled = true;};
    // A later link, outline selection, toolbar action or manual scroll owns the same note too.
    for (const event of events) doc.addEventListener(event, cancel, {capture: true, passive: true});
    try {
        if (mode === 'source') {
            const transfer = () => {
                const focused = doc.activeElement;
                if (focused && focused !== doc.body &&
                    !(view.containerEl.contains(focused) && focused.closest('.cm-content'))) cancel();
            };
            doc.addEventListener('focusin', transfer, true);
            doc.defaultView?.addEventListener('blur', cancel);
            try {await jumpEditorSection(app, file, view, section, owns);}
            finally {
                doc.removeEventListener('focusin', transfer, true);
                doc.defaultView?.removeEventListener('blur', cancel);
            }
            return;
        }
        // On a cold open the view can be ready before its outline. Keep the same cancellation
        // listeners during this bounded wait and never request a native link without metadata.
        let headings = app.metadataCache.getFileCache(file)?.headings ?? [];
        const waitUntil = Date.now() + 1500;
        if (!headings.length && /^##[ \t]/mu.test(view.getViewData())) {
            while (!headings.length && Date.now() < waitUntil) {
                await new Promise(resolve => window.setTimeout(resolve, 50));
                if (!owns()) return;
                headings = app.metadataCache.getFileCache(file)?.headings ?? [];
            }
            if (!headings.length) {new Notice('Library couldn’t find the page headings. Try again.'); return;}
        }
        const destination = section.key === 'lenses' ? searchTarget(file.path, view.getViewData(), headings) : section.heading;
        const targets = headings.filter(item => item.level === 2 && item.heading === destination);
        if (targets.length > 1) {new Notice(`More than one heading matches ${section.label}`); return;}
        const target = targets[0];
        const empty = () => {new Notice(`Nothing in ${section.label} right now`);};
        if (!target) {missingHeading(section); return;}
        const lines = view.getViewData().split('\n'), start = target.position.start.line;
        let end = start + 1;
        while (end < lines.length && !/^#{1,2}\s/u.test(lines[end])) end++;
        const expectsBase = lines.slice(start + 1, end).some(line => /^```base\s*$/u.test(line));
        // The hub buttons use native heading opening to render a cold/virtualized target.
        // A saved source position alone can land in an earlier Base before its layout settles.
        try {await app.workspace.openLinkText(`${file.path}#${destination}`, file.path);}
        catch (error) {
            // expected: a rejected native open no longer owns feedback after cancellation or disposal.
            if (!owns()) return;
            throw error;
        }
        if (!owns()) return;
        // Native subpath/source-line opening is a one-time pixel scroll. Cold Bases, images and deferred previews
        // above the target then change height without re-anchoring, so the heading drifts and is virtualized out.
        // Re-apply the same source anchor while the heading is absent, pin the drawn heading while its Base draws,
        // and focus it once it holds its place (arrival), then stop.
        // Any later input cancels all of this. Metadata is rechecked first so the helper never takes its fallback.
        // While layout settles, anchor with the preview's public, immediate applyScroll. It neither queues a delayed
        // native scroll nor saves view.scroll: native resize recovery re-applies a saved line after resetting section
        // heights, which maps it to the wrong pixel and throws the page while cold Bases draw (live QA, TV at 390).
        // The shared helper saves the line once the heading is drawn, measured and about to take focus.
        const lineOf = () => app.metadataCache.getFileCache(file)?.headings?.find(item => item.level === 2 && item.heading === destination)?.position.start.line;
        const anchor = () => {
            const line = lineOf();
            if (line === undefined) {empty(); return false;}
            view.previewMode.applyScroll(line);
            return true;
        };
        if (!anchor()) return;
        let anchored = Date.now(), collapsedSince = 0, seen = 0, inset = 0, steady = 0;
        while (owns() && view.getMode() === 'preview' && Date.now() < deadline) {
            const found = ownHeading(view.containerEl, destination);
            // A heading measured more than 1.5 viewports away is not aligned or focused yet: far below is reached by offset,
            // far above (collapsed virtualization) is left to settle, then re-anchored by line.
            const drawnPreview = found?.closest<HTMLElement>('.markdown-preview-view');
            const offsetOf = (el: HTMLElement, pv: HTMLElement) => el.getBoundingClientRect().top - pv.getBoundingClientRect().top;
            const far = !!found && !!drawnPreview && drawnPreview.clientHeight > 0 && Math.abs(offsetOf(found, drawnPreview)) > drawnPreview.clientHeight * 1.5;
            const heading = far ? undefined : found;
            if (!heading) {
                steady = 0;
                if (far && found && drawnPreview && offsetOf(found, drawnPreview) > 0) {
                    // Drawn far below: genuinely there (sections above are measured), so reach it by its measured offset.
                    // A line anchor maps through unmeasured heights and lands at the note's top instead.
                    collapsedSince = 0;
                    drawnPreview.scrollTop += offsetOf(found, drawnPreview);
                } else if (far) {
                    // Drawn far above: either virtualization has briefly dropped the space of the sections above, or
                    // Library hid empty sections above (the heading really is near the top now). Leave the scroll alone
                    // for COLLAPSE_WAIT_MS so a transient state can restore itself, then follow the drawn heading.
                    collapsedSince ||= Date.now();
                    if (Date.now() - collapsedSince >= COLLAPSE_WAIT_MS) {
                        if (found && drawnPreview) drawnPreview.scrollTop += offsetOf(found, drawnPreview);
                        collapsedSince = 0;
                    }
                } else if (Date.now() - anchored >= REANCHOR_MS) {if (!anchor()) return; anchored = Date.now();}
            } else {
                const wrapper = heading.closest<HTMLElement>('.el-h2') ?? heading.parentElement!;
                const content: HTMLElement[] = [];
                for (let next = wrapper.nextElementSibling as HTMLElement | null; next && !next.matches('.el-h1,.el-h2'); next = next.nextElementSibling as HTMLElement | null) content.push(next);
                const roots = content.flatMap(el => [...el.querySelectorAll<HTMLElement>('.library-bases-view, .bases-view')]);
                const loading = content.some(el => el.querySelector('[aria-busy="true"], .library-bases-skeleton'));
                seen ||= Date.now();
                // A Base still busy (loading, or Library's index not ready) after BASE_WAIT_MS no longer holds focus
                // back: the heading is drawn, so the section is present. Only a known-empty section gives the notice.
                const ready = (!loading && (!expectsBase || roots.length > 0)) || Date.now() - seen >= BASE_WAIT_MS;
                if (ready && !loading && (wrapper.classList.contains('library-section-hidden') || roots.some(el => el.classList.contains('is-section-empty')) || heading.getBoundingClientRect().height === 0)) {empty(); return;}
                // Align the drawn heading at the preview's top. If something this view floats over it covers the
                // heading (the phone's header, e.g. over a last section that cannot scroll to the top), clear it and
                // keep that inset for this jump so the two never trade places. A real move means layout is still
                // settling; a scroll clamped at the note's end cannot move, so that heading is already in place.
                const preview = heading.closest<HTMLElement>('.markdown-preview-view')!;
                inset = Math.max(inset, coverInset(view.containerEl, preview, heading));
                const offset = heading.getBoundingClientRect().top - preview.getBoundingClientRect().top - inset;
                const before = preview.scrollTop;
                if (Math.abs(offset) > 1) preview.scrollTop += offset;
                if (Math.abs(preview.scrollTop - before) > 1) {steady = 0;} else steady++;
                // Library's navigation veil draws a swapping page with visibility:hidden until it holds still; a hidden
                // heading cannot take focus, so it neither takes focus nor counts as settled until the veil lifts.
                if ((doc.defaultView ?? window).getComputedStyle(heading).visibility === 'hidden') {steady = 0;}




                if (ready && steady >= STEADY_POLLS) {
                    if (lineOf() === undefined) {empty(); return;}
                    const aligned = heading.getBoundingClientRect().top;
                    jumpToHubHeading(app, file, destination);
                    const moved = heading.isConnected ? heading.getBoundingClientRect().top - aligned : 0;
                    if (Math.abs(moved) > 1) preview.scrollTop += moved;
                    const tabIndex = heading.getAttribute('tabindex');
                    heading.setAttribute('tabindex', '-1');
                    heading.focus({preventScroll: true});
                    if (section.key === 'lenses') focusHubSearch(app, file, section.hub, owns);
                    heading.addEventListener('blur', () => {if (tabIndex === null) heading.removeAttribute('tabindex'); else heading.setAttribute('tabindex', tabIndex);}, {once: true});
                    return;
                }
            }
            await new Promise(resolve => window.setTimeout(resolve, 50));
        }
        // At the deadline the approved notice is only for a section that is not drawn: a drawn heading the page could
        // not settle on is not an empty section.
        const drawn = ownHeading(view.containerEl, destination);
        if (owns() && view.getMode() === 'preview' && (!drawn || drawn.getBoundingClientRect().height === 0)) empty();
    } finally {for (const event of events) doc.removeEventListener(event, cancel, {capture: true});}
}
