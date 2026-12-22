import type {MediaNoteBodies} from './media-note-bodies';
import type {Plugin, TFile} from 'obsidian';
import {ViewHost, type BlockHeights, type ViewRunner} from './view-shim';
import {registerCodeBlockQuietly, type Needs} from './quiet-processors';
import {canonicalNotePath} from './command-context';
import {isOriginalTrackingHubFence, isRetiredPlexView, isRetiredTrackingView, isTrackingPath, renderLiteralFence} from './tracking-fence';
import {isTrackingFrontmatter, isTrackingNote} from './tracking-write-retired';

export function registerLibraryBlocks(plugin: Plugin, needs: Needs, state: {
    disposed: () => boolean;
    runner: ViewRunner;
    documentBlocks?: MediaNoteBodies;
    ready: () => Promise<boolean>;
    enabled: () => boolean;
    plainMarkdown?: (file: TFile) => boolean;
    heights: BlockHeights;
    hosts: Set<ViewHost>;
    timings: Array<{path: string; view: string; ms: number}>;
}): () => void {
    const blocks = new Map<ViewHost, {file: TFile; path: string; plain: boolean; enabled: boolean}>();
    registerCodeBlockQuietly(plugin,needs,'library',(source,el,context) => {
        if (state.disposed()) return;
        const path = context?.sourcePath;
        if (!canonicalNotePath(path)) {
            renderLiteralFence(el, source);
            return;
        }
        const match = /^view\s+(\S+)(?:\s+([\s\S]+))?$/u.exec(source.trim());
        const view = match?.[1] ?? '';
        if (isRetiredPlexView(view)) {
            const literal = renderLiteralFence(el, source);
            if (!match?.[2] && !isTrackingPath(path) && !isTrackingFrontmatter(context.frontmatter ?? undefined)) literal.setAttribute('data-folio-plex-fence', 'readonly-v1');
            return;
        }
        if (isTrackingPath(path) || isRetiredTrackingView(view) || isTrackingFrontmatter(context.frontmatter ?? undefined)) {
            renderLiteralFence(el, source, isOriginalTrackingHubFence(path, view, match?.[2]));
            return;
        }
        if (!match || !/^[\w-]+$/u.test(view) || typeof context.addChild !== 'function') {
            renderLiteralFence(el, source);
            return;
        }
        let input: unknown;
        try {
            input = match[2] ? JSON.parse(match[2]) : undefined;
        } catch {
            renderLiteralFence(el, source);
            return;
        }
        const file = plugin.app.vault.getFileByPath(path);
        if (!file || isTrackingNote(plugin.app, file)) {
            renderLiteralFence(el, source);
            return;
        }
        if (view === 'document-block' || (state.documentBlocks && /^view media-stacks(?:\r?\n)?$/u.test(source))) {
            if (state.documentBlocks) state.documentBlocks.mountDocumentBlock(el, file, source, context);
            else renderLiteralFence(el, source);
            return;
        }
        const owner = {file, path, enabled: state.enabled(), plain: !!state.plainMarkdown?.(file)};
        const child = new ViewHost(el,state.runner,file,view,input,ms => { state.timings.push({path: file.path,view,ms}); if (state.timings.length>200) state.timings.shift(); }, {
            ready: state.ready,
            enabled: state.enabled,
            source,
            tracking: () => isTrackingNote(plugin.app, file) || !!state.plainMarkdown?.(file),
        }, state.heights);
        blocks.set(child, owner);
        state.hosts.add(child); child.register(() => {state.hosts.delete(child); blocks.delete(child);});
        context.addChild(child);
    });
    // Obsidian owns the Live Preview fence widget. A decoration refresh alone
    // leaves its mounted render child intact, so repaint it in place.
    return () => {
        for (const [child, owner] of blocks) {
            const plain = !!state.plainMarkdown?.(owner.file);
            const enabled = state.enabled();
            if ((owner.plain === plain && owner.enabled === enabled) || owner.path !== owner.file.path || plugin.app.vault.getFileByPath(owner.path) !== owner.file) continue;
            owner.enabled = enabled;
            owner.plain = plain;
            void child.paint();
        }
    };
}
