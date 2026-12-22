import {MobileModal} from './mobile-sheet';



import {Component, type App} from 'obsidian';

export type LensMedium = 'movie' | 'tv' | 'book' | 'game';

/** `kind:tv grade:"A"` → the medium and the rest of the lens; null when the query isn't one medium's lens. */
export function lensOfQuery(query: string): {medium: LensMedium; lens: string} | null {
    const match = /^\s*kind:(movie|tv|book|game)\b\s*(.*)$/isu.exec(query);
    return match ? {medium: match[1].toLowerCase() as LensMedium, lens: match[2].trim()} : null;
}

export class LensSheet extends MobileModal {
 protected sheetSize = 'task' as const;
    private lifetime: Component | null = null;
    constructor(app: App, private readonly mount: (root: HTMLElement, scope: Component) => void) {super(app);}
    onOpen(): void {
        this.modalEl.addClass('library-lens-sheet', 'library-ui');
        const scope = this.lifetime = new Component();
        scope.load();
        this.mount(this.contentEl.createDiv({cls: 'library-lens-sheet-body'}), scope);
    }
    onClose(): void {this.lifetime?.unload(); this.lifetime = null; this.contentEl.empty();}
}
