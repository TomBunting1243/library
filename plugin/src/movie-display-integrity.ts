import type {Component, TFile} from 'obsidian';
import {linkMovieGenres, movieGenreCurrent, type MovieGenreOpener} from './movie-genre';
import {VEIL} from './navigation-veil';

// Only the Details renderers can nominate facts. Authored classes and unrelated tables cannot.
const details = new WeakSet<HTMLElement>();
const generatedDetails = new WeakMap<HTMLElement, () => boolean>();
const plainRows = new WeakSet<Element>();
const factLists = 'table,dl.library-facts,.library-title-body dl';
const ownerView = '.markdown-source-view.is-live-preview,.markdown-reading-view';

export function registerGeneratedMovieDetails(list: HTMLElement, current: () => boolean): void {
    generatedDetails.set(list, current);
}
function rowsOf(list: HTMLElement) {
    return list.querySelectorAll(list.tagName === 'TABLE' ? ':scope > tbody > tr' : ':scope > .library-credits-row');
}
export function movieDetails(el: HTMLElement): void {
    if (el.tagName === 'TABLE') {
        const headings = [...el.querySelectorAll('thead th')];
        if (headings.length !== 2 || headings.some(th => th.childElementCount)
            || headings[0].textContent?.trim() !== 'Fact' || headings[1].textContent?.trim() !== 'Value'
            || el.querySelector('caption,tfoot,table')) return;
    }
    details.add(el);
    for (const row of rowsOf(el)) {
        if (row.children.length === 2 && [...row.children].every(cell => !cell.childElementCount)) plainRows.add(row);
    }
}

const expanded = new WeakSet<HTMLElement>();
const liveSummary = '.cm-callout > .markdown-rendered > .callout[data-callout="summary"]';
const excluded = '.internal-embed,.markdown-embed,.library-section-hidden,[hidden],.is-collapsed';
const bindings = new WeakMap<HTMLElement, () => void>();

/** Share the Reading fold treatment without replacing Obsidian's editable callout or its links. */
function fold(callout: HTMLElement): () => void {
    const wrap = callout.parentElement!;
    const more = callout.createEl('button', {cls: 'library-lede-more', text: 'More', attr: {type: 'button'}});
    wrap.classList.add('library-summary-callout', 'is-folded');
    const release = () => {
        wrap.classList.remove('library-summary-callout', 'is-folded');
        more.remove();
    };
    // Let the button receive keyboard focus without entering the callout editor on pointer down.
    more.addEventListener('pointerdown', event => event.stopPropagation());
    more.addEventListener('mousedown', event => event.stopPropagation());
    more.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    });
    more.addEventListener('click', event => {
        event.stopPropagation();
        expanded.add(callout);
        release();
    }, {once: true});
    return release;
}

const unavailable = excluded + ',.callout,details:not([open]),[inert],[aria-hidden="true"],fieldset:disabled';
/** Fact | Value stays native. Only the nominated plain Genres cell can take
 * over the header actions. Its Markdown, sibling cells and row stay in place. */
export function linkNativeMovieGenres(table: HTMLElement, file: TFile, opener: MovieGenreOpener | undefined,
    current: () => boolean, register: (dispose: () => void) => void): void {
    if (!opener || table.tagName !== 'TABLE' || !details.has(table) || table.closest('.callout,.internal-embed,.markdown-embed')) return;
    const head = table.querySelector(':scope > thead > tr');
    if (!head || head.children.length !== 2 || head.parentElement?.children.length !== 1 ||
        [...head.children].some(cell => cell.tagName !== 'TH' || cell.childElementCount) ||
        head.children[0].textContent?.trim() !== 'Fact' || head.children[1].textContent?.trim() !== 'Value') return;
    for (const row of rowsOf(table)) {
        if (!plainRows.has(row) || row.children.length !== 2) continue;
        const [label, value] = row.children;
        if (label.textContent?.trim() !== 'Genres' || [label, value].some(cell => cell.tagName !== 'TD' ||
            cell.childNodes.length !== 1 || cell.firstChild?.nodeType !== 3 || cell.hasAttribute('colspan') || cell.hasAttribute('rowspan'))) continue;
        const original = value.firstChild!;
        const dispose = linkMovieGenres(value as HTMLElement, file, opener, () => table.contains(row) && row.contains(value) && current());
        if (!dispose) continue;
        if (original.parentNode === value) {dispose(); continue;}
        const rendered = [...value.childNodes];
        register(() => {
            dispose();
            // Never overwrite changes made by a subsequent renderer. Retired
            // controls must not continue to suppress the only active header.
            if (!original.parentNode && value.childNodes.length === rendered.length && rendered.every((node, i) => node === value.childNodes[i])
                && value.textContent === original.textContent) value.replaceChildren(original);
            else for (const node of rendered) {
                if (node.nodeType === 1 && value.contains(node)) (node as HTMLButtonElement).disabled = true;
            }
        });
    }
}

function generatedFactVisible(element: Element): boolean {
    if (!element.isConnected || element.closest(unavailable + ',[data-library-plain],.' + VEIL)) return false;
    if (typeof element.checkVisibility === 'function') {
        return element.checkVisibility({checkOpacity: true, checkVisibilityCSS: true});
    }
    const win = element.ownerDocument.defaultView;
    if (!win) return false;
    for (let node: Element | null = element; node; node = node.parentElement) {
        const style = win.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
            style.opacity === '0' || style.contentVisibility === 'hidden') return false;
    }
    return true;
}

function matchesGeneratedFact(list: HTMLElement, label: string, span: HTMLElement, actions: (string | null)[]): boolean {
    for (const row of list.children) {
        const [key, ...values] = row.children;
        if (key?.tagName !== 'DT' || key.textContent !== label || !values.length ||
            !generatedFactVisible(row) || !generatedFactVisible(key) ||
            values.some(value => value.tagName !== 'DD' || !generatedFactVisible(value))) continue;
        if (values.map(value => value.textContent?.trim()).join(', ') !== span.textContent) continue;
        const buttons = values.flatMap(value => [...value.querySelectorAll<HTMLButtonElement>(':scope > button.library-movie-genre')])
            .filter(button => !button.disabled && !button.matches(':disabled,[aria-disabled="true"]') &&
                button.tabIndex >= 0 && movieGenreCurrent(button) && generatedFactVisible(button));
        if (actions.every((name, i) => buttons[i]?.textContent === name)) return true;
    }
    return false;
}

function matches(lists: readonly HTMLElement[], label: string, span: HTMLElement): boolean {
    const actions = [...span.querySelectorAll('button.library-movie-genre')].map(el => el.textContent);
    for (const list of lists) {
        if (list.closest(unavailable)) continue;
        const generated = generatedDetails.get(list);
        if (generated) {
            if (generated() && matchesGeneratedFact(list, label, span, actions)) return true;
            continue;
        }
        for (const row of rowsOf(list)) {
            if (!plainRows.has(row) || row.children.length !== 2 || row.closest(unavailable)) continue;
            const [key, value] = row.children;
            if (key.childElementCount || key.textContent?.trim() !== label || value.textContent?.trim() !== span.textContent
                || value.querySelector(':scope > :not(button.library-movie-genre)') || key.matches(unavailable) || value.matches(unavailable)) continue;
            const buttons = [...value.querySelectorAll('button.library-movie-genre')]
                .filter(button => movieGenreCurrent(button) && !button.matches(unavailable + ',[disabled],:disabled,[aria-disabled="true"]'));
            if (actions.every((name, i) => buttons[i]?.textContent === name)) return true;
        }
    }
    return false;
}

/** Never remove a Markdown row or the sole route to a genre. Restore the header when a table leaves. */
export function bindMovieDisplay(root: HTMLElement, scope: Component, date?: HTMLElement, genres?: HTMLElement): void {
    const view = root.closest<HTMLElement>(ownerView);
    const win = view?.ownerDocument.defaultView;
    if (!view || !win || !root.closest('.library-auto-header') || root.closest('.internal-embed,.markdown-embed')) return;
    const container = view.closest<HTMLElement>('.workspace-leaf-content');
    bindings.get(view)?.();
    const folds = new Map<HTMLElement, () => void>();
    let lists: HTMLElement[] = [];
    const updateFacts = () => {
        const update = (span: HTMLElement, label: string) => {
            const duplicate = matches(lists, label, span);
            if (span.hidden !== duplicate) span.hidden = duplicate;
        };
        if (date) update(date, 'Release date');
        if (genres) update(genres, 'Genres');
    };
    // Observe the nominated Details subtrees and their ancestor attributes only. Header
    // visibility writes are siblings, so they never trigger another round of matching.
    const availability = new win.MutationObserver(updateFacts);
    const attributes = {attributes: true, attributeFilter: [
        'hidden', 'class', 'open', 'disabled', 'inert', 'aria-hidden', 'aria-disabled', 'tabindex', 'style', 'data-library-plain',
    ]};
    const watchFacts = () => {
        availability.disconnect();
        lists = [...view.querySelectorAll<HTMLElement>(factLists)]
            .filter(list => details.has(list) || (generatedDetails.has(list) && list.closest(ownerView) === view));
        const ancestors = new Set<Element>();
        // NavigationVeil toggles visibility on the outer MarkdownView container.
        if (container && lists.length) {
            availability.observe(container, attributes);
            ancestors.add(container);
        }
        for (const list of lists) {
            availability.observe(list, {...attributes, subtree: true});
            for (let el = list.parentElement; el && !ancestors.has(el); el = el.parentElement) {
                ancestors.add(el);
                availability.observe(el, attributes);
                if (el === view) break;
            }
        }
        updateFacts();
    };
    const sync = () => {
        for (const [callout, release] of folds) {
            if (!view.contains(callout) || expanded.has(callout) || !callout.querySelector(':scope > button.library-lede-more')) {
                release();
                folds.delete(callout);
            }
        }
        if (view.classList.contains('is-live-preview')) {
            for (const callout of view.querySelectorAll<HTMLElement>(liveSummary)) {
                if (folds.has(callout) || expanded.has(callout) || callout.closest(excluded + ',.is-collapsible')
                    || callout.querySelector(':scope > .library-lede-more')) continue;
                const content = callout.querySelector(':scope > .callout-content');
                if (content?.firstElementChild?.tagName === 'P' && (content.textContent?.trim().length ?? 0) > 520)
                    folds.set(callout, fold(callout));
            }
        }
        if (date || genres) watchFacts();
    };
    // Most editor mutations are unrelated keystrokes. Only rescan for changed callouts and fact lists.
    const relevant = '.cm-callout,' + factLists;
    const observer = new win.MutationObserver(records => {
        for (const record of records) {
            if (record.target.parentElement?.closest(relevant)
                || record.target.nodeType === 1 && (record.target as Element).matches(relevant)
                || [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1
                    && (generatedDetails.has(node as HTMLElement) || (node as Element).matches(relevant)
                        || (node as Element).querySelector(relevant)))) {
                sync();
                return;
            }
        }
    });
    const dispose = () => {
        observer.disconnect();
        availability.disconnect();
        lists = [];
        for (const release of folds.values()) release();
        folds.clear();
        if (date) date.hidden = false;
        if (genres) genres.hidden = false;
        bindings.delete(view);
    };
    bindings.set(view, dispose);
    scope.register(() => {if (bindings.get(view) === dispose) dispose();});
    observer.observe(view, {childList: true, characterData: true, subtree: true});
    sync();
}
