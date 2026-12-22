


import {BasesView, type BasesAllOptions, type BasesViewRegistration, type QueryController} from 'obsidian';
import {chunkNow, loadChunk} from './module-loader';
import {LIBRARY_RUN} from './library-run';
import {bindOwnedRoot} from './mobile-sheet';
import type {YearKind, YearServices, YearView} from './year-views';
type LibraryViews = typeof import('./chunks/library-views');


const HEIGHTS = new Map<string, number>();
export class YearBasesView extends BasesView {
    type: string;
    private readonly root: HTMLElement;
    private impl: YearView | null = null;
    private disposed = false;
    private observer: ResizeObserver | null = null;
    constructor(controller: QueryController, container: HTMLElement, private readonly kind: YearKind, private readonly services: YearServices) {
        super(controller);
        this.type = 'library-year-' + kind;
        this.root = container.createDiv({cls: 'library-bases-view library-ui library-year-host', attr: {'data-library-run': LIBRARY_RUN}});
        const releaseAppearance = bindOwnedRoot(services.app, this.root);
        const known = HEIGHTS.get(this.heightKey());
        if (known) this.root.setCssProps({'--library-reserved': known + 'px'});
        const win = container.ownerDocument.defaultView;
        if (typeof win?.ResizeObserver === 'function') {
            this.observer = new win.ResizeObserver(records => {const height = Math.round(records.at(-1)?.contentRect.height ?? 0), key = this.heightKey(); if (this.impl && key && height > 0) {HEIGHTS.delete(key); HEIGHTS.set(key, height); if (HEIGHTS.size > 64) HEIGHTS.delete(HEIGHTS.keys().next().value!);}});
            this.observer.observe(this.root);
        }
        this.register(() => {
            this.disposed = true;
            this.observer?.disconnect();
            this.impl?.unload();
            this.impl = null;
            releaseAppearance?.();
            this.root.remove();
        });
        const now = chunkNow<LibraryViews>('library-views');
        if (now) this.mount(now);
        else void loadChunk<LibraryViews>('library-views').then(chunk => this.mount(chunk)).catch(() => {if (!this.disposed) this.root.setText('Library is still loading · reopen this note in a moment');});
    }
    private heightKey(): string {
        const controller = this as unknown as {currentFile?: {path?: string} | null; config?: {name?: string}};
        return (controller.currentFile?.path ?? '') + '|' + (controller.config?.name ?? '') + '|' + this.kind;
    }
    private mount(chunk: LibraryViews): void {
        if (this.disposed || this.impl) return;
        this.impl = chunk.createYearView(this.kind, this, this.root, this.services);
        if (this.data) this.paint();
    }
    private paint(): void {
        this.impl?.update();
        this.root.setCssProps({'--library-reserved': ''});
    }
    onDataUpdated(): void {
        if (!this.disposed) this.paint();
    }
}
export function yearBasesRegistrations(services: YearServices): Array<[string, BasesViewRegistration]> {
    const names: Record<YearKind, [string, string]> = {ranking: ['Library best of the year', 'trophy'], calendar: ['Library upcoming releases', 'calendar-range']};
    return (Object.keys(names) as YearKind[]).map(kind => ['library-year-' + kind, {
        name: names[kind][0], icon: names[kind][1],
        factory: (controller, container) => new YearBasesView(controller, container, kind, services),
        options: (): BasesAllOptions[] => kind === 'calendar' ? [{type: 'property', key: 'date-property', displayName: 'Release date property'}] : [],
    }]);
}
