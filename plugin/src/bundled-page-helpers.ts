import {Menu, Notice, TFile, setIcon, type App} from 'obsidian';
import type * as Obsidian from 'obsidian';
import type {PageModel} from './page-model';

export type PackagedPageActions = {
    active?(): boolean;
    has(name: string): boolean;
    run(name: string, file: TFile): Promise<unknown> | undefined;
};

const STATUS_TONE: Record<string, string> = {
    Completed: 'green', Watching: 'green', Reading: 'green', 'In Progress': 'green',
    Queue: 'blue', Backlog: 'orange', Wishlist: 'orange', Planning: 'orange',
    Index: 'purple', Abandoned: 'pink', Failed: 'pink'
};

export function createPackagedPageHelpers(
    app: App, model: PageModel, obsidian: typeof Obsidian,
    active: () => boolean, actions?: PackagedPageActions
) {
    const run = (name: string, file: unknown = app.workspace.getActiveFile()) => {
        if (!active() || !(file instanceof TFile) || model.isPreview(file)) return false;
        const promise = actions?.run(name, file);
        if (!promise) return false;
        void promise.catch((error: unknown) => {
            if (active()) new Notice(error instanceof Error ? error.message : 'Library: action unavailable');
        });
        return true;
    };
    const helpers = {
        ...model, run,
        hasCommand: (name: string) => active() && actions?.has(name) === true,
        async open(target: TFile | null, _from: TFile, {newLeaf = false, guard}: {newLeaf?: boolean; guard?: () => boolean} = {}) {
            if (!target || !active() || (guard && !guard()) || app.vault.getFileByPath(target.path) !== target) return;
            await app.workspace.getLeaf(newLeaf).openFile(target);
        },
        installStyles() {/* The release stylesheet owns this widget's styles. */},
        toneOf: (status: unknown) => STATUS_TONE[model.clean(status).replace(/[*"]/gu, '').split('·')[0].trim()] ?? '',
        begin(root: HTMLElement, className: string) {
            root.querySelectorAll(':scope > :not(style):not(.jui-snapshot)').forEach(node => node.remove());
            root.classList.add('fp-host');
            return root.createDiv({cls: `fp ${className}`});
        },
        obsidianApi: () => obsidian,
        icon(parent: HTMLElement, name: string, fallback?: (parent: HTMLElement, name: string) => HTMLElement) {
            const holder = parent.createSpan({cls: 'jui-glyph', attr: {'aria-hidden': 'true'}});
            try {setIcon(holder, name);} catch {/* expected: the fallback covers missing glyphs */}
            if (holder.firstChild) return holder;
            holder.remove();
            return fallback?.(parent, name) ?? null;
        },
        choose<T>(anchor: HTMLElement, options: {label: string; value: T}[], current: T, onPick: (value: T) => unknown) {
            const menu = new Menu();
            for (const option of options) menu.addItem(item => item.setTitle(option.label).setChecked(option.value === current).onClick(() => {onPick(option.value);}));
            const rect = anchor.getBoundingClientRect();
            menu.showAtPosition({x: rect.left, y: rect.bottom + 4});
        }
    };
    return helpers;
}
