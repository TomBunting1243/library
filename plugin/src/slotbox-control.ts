import {Notice, setIcon, type App, type TFile} from 'obsidian';
import {bookUnavailable} from './highlight-folder';
import {LIBRARY_RUN} from './library-run';
import {keyOf, type Highlight, type SlotboxIndex} from './slotbox-note';
import {reportError} from './error-report';

/** Load the picker and writer only after an explicit request. */
export async function openHighlightPicker(app: App, file: TFile, index: SlotboxIndex, active = () => true): Promise<void> {
    const book = index.book(file), folder = index.folder();
    if (!book) {new Notice(bookUnavailable); return;}
    const current = () => active() && book.current();
    try {
        const sheet = await import('./slotbox-sheet');
        if (current() && index.folder() === folder) await sheet.openHighlightPicker(app, file, index, current);
    } catch {
        if (current() && index.folder() === folder) new Notice('Couldn’t open highlights · reopen the book and try again');
    }
}

/** Shared inline control for the Reading postprocessor and the same-line editor widget. */
export function slotboxControl(app: App, file: TFile, highlight: Highlight, index: SlotboxIndex, doc: Document): {el: HTMLElement; destroy: () => void} {
    const win = doc.win as Window & Pick<typeof window, 'createEl'>;
    const el = win.createEl('button'); el.type = 'button'; el.className = 'library-slotbox-control';
    el.dataset.slotboxRun = LIBRARY_RUN;
    const key = keyOf(highlight), sourcePath = file.path;
    let target: TFile | undefined, targetPath = '', generation = 0, alive = true;
    const paint = () => {
        el.empty();
        el.toggleClass('is-kept', Boolean(target));
        if (target) el.createSpan({text: 'Open note'});
        else {
            setIcon(el.createSpan({cls: 'library-slotbox-icon'}), 'file-plus');
            el.createSpan({cls: 'library-visually-hidden', text: 'Make a note'});
        }
    };
    const refresh = () => {
        const current = ++generation;
        void index.forSource(file).then(matches => {
            if (!alive || current !== generation) return;
            const next = matches.get(key), nextPath = next?.path ?? '';
            if (next === target && nextPath === targetPath) return;
            target = next;
            targetPath = nextPath;
            paint();
        }).catch(error => reportError('runtime', error));
    };
    paint();
    refresh();
    const off = index.subscribe(refresh);
    el.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        if (!alive || file.path !== sourcePath) return;
        if (target) {
            if (index.linked(file, target, targetPath, key)) void app.workspace.getLeaf(false).openFile(target);
            return;
        }
        const book = index.book(file), folder = index.folder();
        if (!book) {new Notice(bookUnavailable); return;}
        const colour = el.ownerDocument.defaultView?.getComputedStyle(el.closest('blockquote') ?? el).getPropertyValue('--blockquote-border-color').trim();
        const active = () => alive && book.current();
        void import('./slotbox-sheet').then(sheet => {
            if (active() && index.folder() === folder) sheet.openSlotboxSheet(app, file, highlight, index, colour, active);
        }).catch(error => reportError('runtime', error));
    });
    return {el, destroy: () => {alive = false; off();}};
}

/** Keep the last rendered word and both end controls on one line; Markdown stays untouched. */
export function appendHighlightControl(parent: HTMLElement, control: HTMLElement): void {
    const doc = parent.ownerDocument, walker = doc.createTreeWalker(parent, NodeFilter.SHOW_TEXT);
    let last: Text | null = null;
    while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (node.textContent?.trim() && !node.parentElement?.closest('a.library-view-highlight,.library-visually-hidden,.library-slotbox-control')) last = node;
    }
    const match = /\S+\s*$/u.exec(last?.textContent ?? '');
    if (!last || !match) {parent.append(control); return;}
    const range = doc.createRange(); range.setStart(last, match.index); range.setEnd(parent, parent.childNodes.length);
    const tail = doc.defaultView!.createSpan({cls: 'library-slotbox-tail'});
    tail.append(range.extractContents(), control); parent.append(tail);
}
