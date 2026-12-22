import {libraryMotionReduced, onLibraryMotionChange} from './motion-preference';
import {animateDecoration} from './motion-runtime';
import {stringValue} from './lens';
import {Menu, Notice, Keymap, setIcon, type TFile} from 'obsidian';
import {connectionSource, curationOf, type ConnectionKind, type ConnectionsDeps} from './connections-core';
import {declaredTitle} from './connection-scope';
import {captureCuration, type ConnectionAction, type ConnectionWriter, type CurationEditor} from './connection-curation';
export {writeConnection} from './connection-curation';
import {buildStrips, sortStrip, countOf, yearOf, type ConnectionSort, type ConnectionStrip, type Curation} from './connections-model';
import {coverShelf, coversCutOff, seeAll, syncCompanyHides} from './credits-widget';
import {historyLine} from './people-history';
import {isDownloaded, paintPosterSignals, posterSignals} from './poster-signals';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';
import {connectionsLayout, setConnectionsLayout, layoutSwitch} from './section-layout';
import {attachFileMenu, showFileMenu} from './file-menu';
import {wirePeople, PEOPLE, personFileName} from './person-links';
import {ProductionEdits, undoNotice} from './production-edits';
import {displayStatus, displayGrade} from './display-format';
import {LibrarySearchModal} from './library-search';
import {MobileSuggestModal} from './mobile-sheet';
import type {LibraryEditorSuggest} from './editor-suggest';
import type {MediaRow} from './lens-index';

class PinModal extends LibrarySearchModal {
    private paths = new WeakMap<TFile, string>();
    constructor(deps: ConnectionsDeps, search: LibraryEditorSuggest, private allowed: (file: TFile) => boolean, private choose: (file: TFile, path: string) => void) {
        super(deps.app, search);
        this.setPlaceholder('Pin a title, or try kind:movie director:"martin scorsese"');
    }
    async getSuggestions(query: string): Promise<Awaited<ReturnType<LibrarySearchModal['getSuggestions']>>> {
        this.search.prime();
        return this.search.searchAll(query, 500).filter(row => {
            if (row.kind !== 'link' || !this.allowed(row.row.file)) return false;
            this.paths.set(row.row.file, row.row.file.path);
            return true;
        });
    }
    onChooseSuggestion(value: Awaited<ReturnType<LibrarySearchModal['getSuggestions']>>[number]): void {
        if (value.kind !== 'link') return;
        const path = this.paths.get(value.row.file);
        if (path !== undefined) this.choose(value.row.file, path);
    }
}
type TitleChoice = {path: string; title: string; search: string};
function titleChoice(file: TFile, kind: ConnectionKind, fields: Record<string, unknown>, row?: MediaRow): TitleChoice {
    const name = stringValue(fields.Title ?? fields.title ?? '').trim() || row?.title || file.basename;
    const suffix = /\((\d{4})\)$/u;
    const year = yearOf(fields, kind) || suffix.exec(name)?.[1] || suffix.exec(file.basename)?.[1]
        || /^\d{4}$/u.exec(stringValue(row?.year ?? ''))?.[0];
    const title = year && !name.endsWith('(' + year + ')') ? name + ' (' + year + ')' : name;
    return {path: file.path, title, search: (title + ' ' + file.path).toLowerCase()};
}

class TitlePicker extends MobileSuggestModal<TFile> {
    constructor(deps: ConnectionsDeps, private choices: Map<TFile, TitleChoice>,
        private choose: (file: TFile, path: string) => void, prompt: string) {
        super(deps.app);
        this.modalEl.addClass('library-connections-hide');
        this.setPlaceholder(prompt);
        this.emptyStateText = 'No match';
    }
    getSuggestions(query: string): TFile[] {
        const words = query.trim().toLowerCase().split(/\s+/u);
        return [...this.choices].filter(([, choice]) => words.every(word => choice.search.includes(word))).map(([file]) => file);
    }
    renderSuggestion(file: TFile, el: HTMLElement): void {
        const choice = this.choices.get(file);
        if (!choice) return;
        el.createDiv({cls: 'suggestion-title', text: choice.title});
        el.createDiv({cls: 'suggestion-note', text: choice.path});
    }
    onChooseSuggestion(file: TFile): void {
        const choice = this.choices.get(file);
        if (choice && file.path === choice.path) this.choose(file, choice.path);
    }
}
export function renderConnections(root: HTMLElement, file: TFile, kind: ConnectionKind, deps: ConnectionsDeps, scope: {register(cb: () => void): void},
    source = connectionSource(file, kind, deps)): () => void {
    const {app} = deps, win = root.ownerDocument.defaultView!;
    const session = ProductionEdits.sessionGuard(app);
    const medium = kind === 'tv-show' ? 'tv' : kind, sourcePath = file.path;
    const known = new WeakMap<TFile, number>();
    let serial = 0;
    const identity = (target: TFile) => {
        if (!known.has(target)) known.set(target, ++serial);
        return known.get(target);
    };
    const cached = (f: TFile): Record<string, unknown> => app.metadataCache.getFileCache(f)?.frontmatter ?? {};
    let selected: Map<TFile, MediaRow> | undefined;
    const fm = (f: TFile) => selected?.get(f)?.frontmatter ?? cached(f);
    const titleOf = (f: TFile) => stringValue(fm(f).Title ?? f.basename).replace(/\s*\(\d{4}\)\s*$/u, '');
    const mediumOf = (f: TFile): ConnectionKind => f.path.startsWith('Library/Books/') ? 'book' : f.path.startsWith('Library/Video Games/') ? 'game' : f.path.startsWith('Library/TV/') ? 'tv-show' : 'movie';
    const viewRoot = root.closest<HTMLElement>('.markdown-preview-view,.markdown-source-view') ?? root.parentElement!;
    let layout = connectionsLayout(app), sort: ConnectionSort = 'grades', hiddenOpen = false, signature = '', busy = false, dead = false;
    let strips: ConnectionStrip[] = [], cleanups: Array<() => void> = [];
    const expanded = new Set<string>();
    let generation = 0;
    const perform = async (editor: CurationEditor | null, target: TFile, action: ConnectionAction, position: number | undefined, path: string) => {
        if (busy || dead || !editor || deps.canCurate?.(file) === false) return;
        busy = true;
        try {
            if (!libraryMotionReduced(root) && action !== 'move') {
                const tiles = [...root.querySelectorAll<HTMLElement>('.library-company-cover')].filter(tile => tile.dataset.path === target.path);
                await Promise.all(tiles.map(tile => animateDecoration(tile, [{opacity: 1}, {opacity: 0}], {duration: parseFloat(win.getComputedStyle(root).getPropertyValue('--folio-motion-fade')) || 160})));
            }
            await editor.write(target, action, position, path);
            root.style.removeProperty('min-height');
        }
        catch {new Notice(`Couldn't ${action} ${titleOf(target)} · try again`);}
        finally {busy = false; signature = ''; draw();}
    };
    scope.register(() => {dead = true; cleanups.forEach(fn => fn());});
    const button = (parent: HTMLElement, label: string, icon: string, cls = 'clickable-icon'): HTMLButtonElement => {
        const el = parent.createEl('button', {cls, attr: {type: 'button'}}); el.createSpan({cls: 'library-visually-hidden', text: label}); setIcon(el.createSpan({attr: {'aria-hidden': 'true'}}), icon); return el;
    };
    type ReadGuard = {local: boolean;
        curate?: (target: TFile, pinned: boolean, position: {x: number; y: number}) => void; allows(target: TFile, opened?: boolean): boolean};
    const openLink = (parent: HTMLElement, target: TFile, guard: ReadGuard, card = false) => {
        const a = parent.createEl('a', {text: card ? '' : titleOf(target), href: guard.local ? '#' : target.path});
        a.addEventListener('click', e => {
            e.preventDefault();
            if (!a.isConnected || !guard.allows(target)) return;
            void app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(target);
        });
        return a;
    };
    // coverShelf also requests artwork and installs native file menus. Selected-only
    // cards use the same layout and status signals with local navigation alone.
    const localShelf = (item: HTMLElement, head: HTMLElement, titles: TFile[], guard: ReadGuard, pinned: boolean) => {
        const strip = item.createDiv({cls: 'library-company-strip'});
        const all = seeAll(head, titles.length, open => {
            strip.toggleClass('is-expanded', open);
            strip.querySelectorAll<HTMLElement>('.library-company-cover').forEach((tile, i) => tile.hidden = !open && i >= 24);
        });
        all.removeClass('library-credits-more'); all.addClass('library-company-all');
        for (const [i, target] of titles.entries()) {
            const tile = openLink(strip, target, guard, true);
            tile.addClass('library-company-cover'); tile.dataset.path = target.path; tile.hidden = i >= 24;
            if (guard.curate) tile.addEventListener('contextmenu', event => {
                event.preventDefault(); event.stopPropagation();
                if (tile.isConnected) guard.curate?.(target, pinned, {x: event.clientX, y: event.clientY});
            });
            const art = tile.createDiv({cls: 'library-company-art'});
            setIcon(art, {movie: 'film', tv: 'tv', game: 'gamepad-2', book: 'book-open'}[medium]);
            paintPosterSignals(art, posterSignals(fm(target), medium));
            tile.createDiv({cls: 'library-company-cover-title', text: titleOf(target)});
        }
        const fits = () => item.toggleClass('has-more', strip.hasClass('is-expanded') || titles.length > 24 || coversCutOff(strip));
        fits();
        if (typeof win.ResizeObserver === 'function') {
            const observer = new win.ResizeObserver(fits);
            observer.observe(strip); cleanups.push(() => observer.disconnect());
        }
    };
    const table = (item: HTMLElement, head: HTMLElement, strip: ConnectionStrip, titles: TFile[], lead: (menu: Menu, target: TFile, pinned: boolean) => void, guard: ReadGuard) => {
        const grid = item.createDiv({cls: 'library-connections-table-wrap'}).createEl('table', {cls: 'library-connections-table'}), tr = grid.createEl('thead').createEl('tr');
        const cols = [['Title', 'title'], ['Year', 'year'], ['Status', 'status'], ['Grade', 'grade'], [kind === 'game' ? 'Attempts' : kind === 'book' ? 'Reads' : 'Views', 'count']];
        if (!guard.local || guard.curate) cols.push(['More', 'more']);
        for (const [label, cls] of cols) {const th = tr.createEl('th', {cls: 'is-' + cls}); th.createSpan({text: label, cls: cls === 'more' ? 'library-visually-hidden' : ''});}
        const body = grid.createEl('tbody');
        for (const [i, target] of titles.entries()) {
            const row = body.createEl('tr'); row.hidden = i >= 5 && !expanded.has(strip.head);
            openLink(row.createEl('td'), target, guard);
            const data = fm(target), own = strip.key !== 'pinned' || guard.local ? kind : mediumOf(target);
            row.createEl('td', {cls: 'is-year', text: yearOf(data, own)});
            const status = displayStatus(stringValue(data.Status ?? ''), own);
            const downloaded = kind === 'movie' && own === 'movie' && isDownloaded(data, own);
            row.createEl('td', {cls: 'is-status', text: downloaded ? [status, 'Downloaded'].filter(Boolean).join(' · ') : status});
            row.createEl('td', {cls: 'is-grade', text: data.Rating ? displayGrade(stringValue(data.Rating)) : '—'});
            row.createEl('td', {cls: 'is-count', text: String(countOf(data, own) ?? 'Unknown')});
            if (guard.local && !guard.curate) continue;
            const more = row.createEl('td', {cls: 'is-more'}).createEl('button', {text: '•••', attr: {type: 'button'}});
            more.addEventListener('click', () => {
                if (!more.isConnected || !guard.allows(target)) return;
                const box = more.getBoundingClientRect();
                if (guard.local) return guard.curate?.(target, strip.key === 'pinned', {x: box.left, y: box.bottom});
                showFileMenu(app, target, {x: box.left, y: box.bottom}, root.ownerDocument, undefined, menu => lead(menu, target, strip.key === 'pinned'));
            });
            if (!guard.local) attachFileMenu(app, row, () => row.isConnected && guard.allows(target) ? target : null, undefined, undefined, menu => lead(menu, target, strip.key === 'pinned'));
        }
        if (titles.length > 5) {
            item.addClass('has-more');
            const all = seeAll(head, titles.length, open => {if (open) expanded.add(strip.head); else expanded.delete(strip.head); body.querySelectorAll<HTMLElement>('tr').forEach((row, i) => row.hidden = !open && i >= 5);});
            all.addClass('library-company-all'); all.removeClass('library-credits-more');
            if (expanded.has(strip.head)) {all.setText('Show less'); all.setAttribute('aria-expanded', 'true');}
        }
    };
    const draw = () => {
        if (dead) return;
        const index = deps.index, folder = index.scopedFolderPath?.(medium), revision = index.mediaScopeRevision;
        const local = folder !== undefined && folder !== LEGACY_MEDIA_FOLDERS[medium];
        const member = (target: TFile, path: string) => !!folder && target.path === path && path.startsWith(folder + '/')
            && target.extension === 'md' && !/\/resume_session\.md$/iu.test(path)
            && index.isScopedMember?.(medium, target) === true && app.vault.getFileByPath(path) === target
            && declaredTitle(cached(target), kind);
        // Check a stock pin in its own medium before reading its metadata or asking for artwork.
        const stockMember = (target: TFile, path: string) => {
            const role = mediumOf(target), key = role === 'tv-show' ? 'tv' : role;
            const stock = LEGACY_MEDIA_FOLDERS[key], root = index.scopedFolderPath?.(key);
            return target !== file && target.path === path && path.startsWith(stock + '/') && target.extension === 'md' &&
                !/\/resume_session\.md$/iu.test(path) && (root === undefined || (root === stock && index.isScopedMember?.(key, target) === true)) &&
                app.vault.getFileByPath(path) === target && declaredTitle(cached(target), role);
        };
        const currentSource = source();
        const rows = currentSource ? index.rows(medium) : [];
        selected = currentSource && folder === undefined ? undefined : new Map<TFile, MediaRow>();
        if (selected && rows.some(row => row.file === file && declaredTitle(row.frontmatter, kind)) && member(file, sourcePath)) {
            for (const row of rows) {
                if (declaredTitle(row.frontmatter, kind) && member(row.file, row.file.path)) selected.set(row.file, row);
            }
        }
        const admitted = currentSource && (!selected || selected.has(file));
        const state: Curation = admitted ? curationOf(app, file) : {pinned: [], hidden: []};
        const hiddenPaths = new Set(state.hidden.map(target => target.path));
        const resolved = state.pinned.length + state.hidden.length;
        // An unconfigured source still has to respect each target's own folder.
        const selectedRows = selected;
        const visible = (target: TFile) => target !== file && (selectedRows && (local || mediumOf(target) === kind)
            ? selectedRows.has(target) : stockMember(target, target.path));
        state.hidden = state.hidden.filter(visible);
        state.pinned = state.pinned.filter(target => visible(target) && !state.hidden.includes(target));
        const own = selected?.get(file) ?? {file, frontmatter: admitted ? fm(file) : {}, title: file.basename, year: ''};
        strips = buildStrips(own, kind, rows, state, selected);
        // Do not retain the medium's entire defensive metadata snapshot on every open page.
        if (selected) {
            const keep = new Set([...strips.flatMap(strip => strip.titles), ...state.hidden]);
            for (const target of selected.keys()) if (!keep.has(target)) selected.delete(target);
        }
        const drawing = generation + 1;
        const sameSource = () => index.mediaScopeRevision === revision && index.scopedFolderPath?.(medium) === folder &&
            source() && declaredTitle(cached(file), kind);
        const viewLive = () => !dead && root.isConnected && !win.closed && root.ownerDocument === win.document && sameSource();
        const active = () => generation === drawing && viewLive();
        // A filtered shelf's drag positions no longer name the same authored slots.
        const complete = resolved === state.pinned.length + state.hidden.length;
        const editor = admitted && (!local || deps.readMediaFolders) && complete ? captureCuration(file, deps, active) : null;
        const next = JSON.stringify([folder, revision, editor?.signature, strips.map(s => [s.head, s.titles.map(f => [identity(f), f.path, fm(f)]), s.history.map(r => [r.file.path, r.frontmatter.Status, r.frontmatter.Rating])]), state.hidden.map(f => [identity(f), f.path]), layout, sort, hiddenOpen]);
        if (next === signature) return;
        generation = drawing;
        const paths = new Map([...strips.flatMap(strip => strip.titles), ...state.hidden].map(target => [target, target.path]));
        const guard: ReadGuard = {local, allows(target, opened = false) {
            // Opening a matched title can intentionally unmount this shelf. The original
            // source, target and folder selection must still agree after navigation.
            const path = paths.get(target);
            if (!path || target.path !== path || !(opened ? sameSource() : active())) return false;
            return local ? member(target, path) : stockMember(target, path);
        }};
        const write: ConnectionWriter = (target, action, position, path = target.path) =>
            perform(editor, target, action, position, paths.get(target) ?? path);
        const lead = (menu: Menu, target: TFile, pinned: boolean) => {
            if (guard.allows(target)) addConnectionMenu(menu, file, target, deps, pinned, write, editor,
                opened => guard.allows(target, opened), () => session() && generation !== drawing && viewLive());
        };
        if (local && editor?.local) guard.curate = (target, pinned, position) => {
            if (!guard.allows(target) || !editor.allows(target)) return;
            const menu = new Menu();
            lead(menu, target, pinned);
            menu.showAtPosition(position, root.ownerDocument);
        };
        signature = next; cleanups.forEach(fn => fn()); cleanups = [];
        const previous = new Map([...root.querySelectorAll<HTMLElement>('.library-company-cover')].map(tile => [tile.dataset.path, tile.getBoundingClientRect()]));
        root.empty();
        if (admitted) syncCompanyHides(viewRoot, hiddenPaths);
        const empty = !strips.length;
        const firstPin = empty && (deps.explicitPlacement || state.hidden.length > 0) && editor && index.isReady;
        if (empty && !state.hidden.length && !firstPin) {
            root.style.removeProperty('min-height');
            if (!selected && root.getBoundingClientRect().top > win.innerHeight) root.remove();
            return;
        }
        const heading = root.createDiv({cls: 'library-connections-title', attr: deps.headingPresent ? {} : {role: 'heading', 'aria-level': '2'}});
        if (!deps.headingPresent) heading.createSpan({cls: 'library-connections-name', text: 'Connections'});
        const pin = () => {
            if (!editor || !active()) return;
            const eligible = (f: TFile) => editor.allows(f) && !state.pinned.includes(f);
            const choose = (f: TFile, path: string) => {
                if (active() && eligible(f)) void write(f, 'pin', undefined, path);
            };
            const search = local ? null : deps.search();
            if (search) new PinModal(deps, search, eligible, choose).open();
            else {
                const choices = new Map(index.rows(medium).filter(row => declaredTitle(row.frontmatter, kind) && eligible(row.file))
                    .map(row => [row.file, titleChoice(row.file, kind, row.frontmatter, row)]));
                new TitlePicker(deps, choices, choose, 'Pin a title').open();
            }
        };
        if (empty) {
            root.style.removeProperty('min-height');
            if (firstPin) {
                heading.createEl('button', {cls: 'library-connections-pin', text: 'Pin a title…', attr: {type: 'button'}})
                    .addEventListener('click', pin);
                if (!state.hidden.length) root.createDiv({cls: 'library-connections-empty setting-item-description',
                    text: 'Related titles appear here automatically.'});
            }
        } else {
            layoutSwitch(heading, layout, value => {
                const oldTop = heading.getBoundingClientRect().top;
                const scroller = root.closest<HTMLElement>('.cm-scroller,.markdown-preview-view');
                layout = value; setConnectionsLayout(app, value); root.style.removeProperty('min-height'); signature = ''; draw();

                win.requestAnimationFrame(() => win.requestAnimationFrame(() => {
                    const current = root.querySelector<HTMLElement>('.library-connections-title');
                    if (!dead && root.isConnected && current && scroller) scroller.scrollTop += current.getBoundingClientRect().top - oldTop;
                }));
            });
            const options = button(heading, 'Connections options', 'more-horizontal');
            options.addEventListener('click', () => {
                const menu = new Menu();
                const sorts: Array<[ConnectionSort, string]> = [['grades', 'Your grades first'], ['count', kind === 'book' ? 'Most read' : kind === 'game' ? 'Most played' : 'Most watched'], ['newest', 'Newest first'], ['title', 'Title']];
                for (const [key, label] of sorts) menu.addItem(i => i.setTitle(label).setChecked(sort === key).onClick(() => {sort = key; draw();}));
                if (editor) {
                    menu.addSeparator();
                    menu.addItem(i => i.setTitle('Pin a title…').onClick(pin));
                    menu.addItem(i => i.setTitle('Hide a title…').onClick(() => {
                        if (!active()) return;
                        const choices = new Map<TFile, TitleChoice>();
                        for (const target of strips.flatMap(strip => strip.titles)) {
                            if (!guard.allows(target) || !editor.allows(target)) continue;
                            choices.set(target, titleChoice(target, local ? kind : mediumOf(target), fm(target), selected?.get(target)));
                        }
                        new TitlePicker(deps, choices, (target, path) => {
                            if (guard.allows(target) && editor.allows(target)) void write(target, 'hide', undefined, path);
                        }, 'Hide a title').open();
                    }));
                }
                const box = options.getBoundingClientRect(); menu.showAtPosition({x: box.left, y: box.bottom}, root.ownerDocument);
            });
        }
        const list = empty ? root : root.createDiv({cls: 'library-connections-strips'});
        for (const strip of strips) {
            const item = list.createDiv({cls: 'library-company'}), head = item.createDiv({cls: 'library-company-head'}), title = head.createDiv({cls: 'library-company-title'}), name = title.createSpan({cls: 'library-company-name'});
            if (strip.name && !local) {
                const target = app.metadataCache.getFirstLinkpathDest(strip.name.target, file.path)?.path ?? (strip.person ? `${PEOPLE}/${personFileName(strip.name.name)}` : '');
                const at = strip.head.indexOf(strip.name.name); name.appendText(strip.head.slice(0, at));
                if (target) {const a = name.createEl('a', {cls: 'internal-link', text: strip.name.name, href: target}); a.dataset.href = target;} else name.appendText(strip.name.name);
                name.appendText(strip.head.slice(at + strip.name.name.length));
            } else name.setText(strip.head);
            if (strip.key === 'pinned') title.createSpan({cls: 'library-company-roles is-count', text: String(strip.titles.length)});
            else {const done = strip.history.filter(r => kind === 'movie' ? !!countOf(r.frontmatter, kind) : r.frontmatter.Status === 'Completed'); title.createSpan({cls: 'library-company-roles', text: historyLine({seen: done.length, grades: done.map(r => stringValue(r.frontmatter.Rating ?? ''))}, kind === 'tv-show' ? 'tv' : kind)});}
            const titles = strip.key === 'pinned' ? strip.titles : sortStrip(strip.titles, sort, kind, fm);
            if (layout === 'table') table(item, head, strip, titles, lead, guard);
            else if (guard.local) {
                localShelf(item, head, titles, guard, strip.key === 'pinned');
                if (strip.key === 'pinned' && !deps.isMobile() && guard.curate) pinDrag(item, titles,
                    (f, position) => {void write(f, 'move', position);}, fn => cleanups.push(fn));
            }
            else {
                coverShelf(item, head, titles, deps, medium, fn => cleanups.push(fn), {
                    limit: 24, downloaded: kind === 'movie' && strip.key !== 'pinned' ? undefined : false,
                    canOpenMenu: target => guard.allows(target), lead: (menu, target) => lead(menu, target, strip.key === 'pinned')
                });
                // The shared cover shelf owns its bubbling click. Reject stale cards
                // before it can open the mutable TFile captured on the previous paint.
                item.querySelectorAll<HTMLElement>('.library-company-cover').forEach((tile, i) => {
                    const blockStale = (event: Event) => {
                        if (tile.isConnected && guard.allows(titles[i])) return;
                        event.preventDefault(); event.stopImmediatePropagation();
                    };
                    tile.addEventListener('click', blockStale, true);
                    tile.addEventListener('contextmenu', blockStale, true);
                });
                if (strip.key === 'pinned' && !deps.isMobile() && editor) pinDrag(item, titles, (f, position) => {void write(f, 'move', position);}, fn => cleanups.push(fn));
            }
        }
        if (!libraryMotionReduced(root)) for (const tile of root.querySelectorAll<HTMLElement>('.library-company-cover')) {const before = previous.get(tile.dataset.path), after = tile.getBoundingClientRect(); if (before && before.top === after.top && before.left !== after.left) void animateDecoration(tile, [{transform: `translateX(${before.left - after.left}px)`}, {transform: 'none'}], {duration: parseFloat(win.getComputedStyle(root).getPropertyValue('--folio-motion-move')) || 240});}
        if (!local) wirePeople(root, {app, sourcePath: file.path, notice: undoNotice});
        if (state.hidden.length) {
            const toggle = button(root, `${state.hidden.length} hidden`, hiddenOpen ? 'chevron-up' : 'chevron-down', 'library-connections-more');
            toggle.querySelector('.library-visually-hidden')!.remove(); toggle.prepend(root.ownerDocument.createTextNode(`${state.hidden.length} hidden`)); toggle.setAttribute('aria-expanded', String(hiddenOpen));
            toggle.addEventListener('click', () => {hiddenOpen = !hiddenOpen; root.style.removeProperty('min-height'); draw();});
            if (hiddenOpen) for (const target of state.hidden) {const row = root.createDiv({cls: 'library-connections-hidden-row'}); openLink(row, target, guard); row.createSpan({cls: 'year', text: yearOf(fm(target), guard.local ? kind : mediumOf(target))}); if (editor) row.createEl('button', {text: 'Unhide'}).addEventListener('click', () => {void write(target, 'unhide');});}
        }
        if (root.getBoundingClientRect().top > win.innerHeight) root.style.removeProperty('min-height');
    };
    draw(); return draw;
}

/** Up-next pickup and neighbour motion, transposed to the pinned shelf's x axis. */
function pinDrag(item: HTMLElement, titles: TFile[], move: (f: TFile, position: number) => void, register: (fn: () => void) => void): void {
    const win = item.ownerDocument.defaultView!, strip = item.querySelector<HTMLElement>('.library-company-strip')!;
    let cleanup = () => {};
    const down = (e: PointerEvent) => {
        if (e.button !== 0 || e.pointerType !== 'mouse') return;
        const tile = (e.target as Element).closest<HTMLElement>('.library-company-cover'); if (!tile) return;
        e.preventDefault();
        cleanup(); const tiles = [...strip.querySelectorAll<HTMLElement>('.library-company-cover')], from = tiles.indexOf(tile), boxes = tiles.map(t => t.getBoundingClientRect());
        let picked = false, position = from, ghost: HTMLElement | null = null;
        let reduced = libraryMotionReduced(item);
        const shiftNeighbours = () => {
            tiles.forEach((t, i) => {if (i === from) return; const shift = from < position && i > from && i <= position ? -84 : from > position && i >= position && i < from ? 84 : 0; t.style.setProperty('transition', reduced ? 'none' : 'transform var(--folio-motion-move)'); if (reduced) t.style.removeProperty('transform');
                else t.style.setProperty('transform', `translateX(${shift}px)`);
                t.toggleClass('is-reduced-drag', reduced && i === position);
                t.toggleClass('is-drop-after', reduced && i === position && position > from);});
        };
        const stopMotion = onLibraryMotionChange(item, value => {
            reduced = value;
            if (picked) shiftNeighbours();
        });
        const reset = () => {stopMotion(); ghost?.remove(); tile.removeClass('is-dragging'); for (const t of tiles) {t.style.removeProperty('transform'); t.style.removeProperty('transition'); t.classList.remove('is-reduced-drag', 'is-drop-after');} win.removeEventListener('pointermove', drag); win.removeEventListener('pointerup', up); win.removeEventListener('pointercancel', cancel); win.removeEventListener('keydown', key);};
        const drag = (event: PointerEvent) => {
            if (event.pointerId !== e.pointerId) return;
            if (!picked && Math.abs(event.clientX - e.clientX) < 4) return;
            if (!picked) {picked = true; tile.addClass('is-dragging'); ghost = tile.cloneNode(true) as HTMLElement; ghost.addClass('library-queue-ghost'); ghost.style.setProperty('top', `${boxes[from].top}px`); item.ownerDocument.body.append(ghost);}
            event.preventDefault(); ghost!.style.setProperty('left', `${boxes[from].left + event.clientX - e.clientX}px`);
            position = Math.max(0, Math.min(tiles.length - 1, boxes.filter(b => event.clientX > b.left + b.width / 2).length - (event.clientX > boxes[from].left + boxes[from].width / 2 ? 1 : 0)));
            shiftNeighbours();
        };
        const suppress = (event: Event) => {event.preventDefault(); event.stopImmediatePropagation();};
        const up = () => {reset(); if (picked) {tile.addEventListener('click', suppress, {once: true, capture: true}); if (position !== from) move(titles[from], position);}};
        const cancel = () => reset(); const key = (event: KeyboardEvent) => {if (event.key === 'Escape') reset();};
        win.addEventListener('pointermove', drag); win.addEventListener('pointerup', up); win.addEventListener('pointercancel', cancel); win.addEventListener('keydown', key); cleanup = reset;
    };
    strip.querySelectorAll('a').forEach(tile => tile.draggable = false);
    strip.addEventListener('pointerdown', down); register(() => {cleanup(); strip.removeEventListener('pointerdown', down);});
}

export function addConnectionMenu(menu: Menu, file: TFile, target: TFile, deps: ConnectionsDeps, inPinned = false,
    localWrite?: ConnectionWriter, editor = captureCuration(file, deps), allows?: (opened: boolean) => boolean,
    redrawn?: () => boolean): void {
    const {app} = deps, path = target.path, sourcePath = file.path;
    const current = (opened: boolean) => file.path === sourcePath && target.path === path &&
        app.vault.getFileByPath(sourcePath) === file && app.vault.getFileByPath(path) === target && allows?.(opened) !== false;
    const titleOf = (f: TFile) => stringValue(app.metadataCache.getFileCache(f)?.frontmatter?.Title ?? f.basename).replace(/\s*\(\d{4}\)\s*$/u, '');
    if (editor && editor.allows(target)) {
        const pins = editor.pins, pos = pins.indexOf(target);
        const write = async (action: ConnectionAction, position?: number) => {
            if (allows && !current(false)) {
                // A retained menu can outlive a redraw of the same attached view.
                if (redrawn?.() && current(true) && deps.canCurate?.(file) !== false) {
                    new Notice(`Couldn't ${action} ${titleOf(target)} · Connections changed. Reopen the menu.`);
                }
                return;
            }
            try {await (localWrite ?? editor.write)(target, action, position, path);}
            catch {new Notice("Couldn't " + action + ' ' + titleOf(target) + ' · try again');}
        };
        const item = (text: string, icon: string, act: () => Promise<void>) =>
            menu.addItem(i => i.setTitle(text).setIcon(icon).onClick(() => {void act();}));
        item('Hide from this page', 'eye-off', () => write('hide'));
        if (pos < 0) item('Pin to this page', 'pin', () => write('pin'));
        else if (inPinned) item('Unpin from this page', 'pin-off', () => write('unpin'));
        if (inPinned && pos > 0) item('Move up', 'arrow-up', () => write('move', pos - 1));
        if (inPinned && pos >= 0 && pos < pins.length - 1) item('Move down', 'arrow-down', () => write('move', pos + 1));
    }
    if (editor?.local) return;
    // Stock pins can cross media. Probe the target without creating a writer before navigation.
    let kind: string;
    try {kind = deps.kindOf(target);}
    catch {return;}
    if (!['movie', 'game', 'book', 'tv-show'].includes(kind)) return;
    const correctMatch = async () => {
        try {
            if (!current(false) || deps.kindOf(target) !== kind) return;
            await app.workspace.getLeaf(false).openFile(target);
        } catch {
            new Notice('Couldn’t open this title.');
            return;
        }
        try {
            if (!current(true) || deps.kindOf(target) !== kind) return;
            const actions = deps.productionActions(target);
            if (kind === 'tv-show' && actions?.tv) await actions.tv('update-series', target);
            else if (actions?.updateInfo && actions.supports?.('update-info', kind) !== false) await actions.updateInfo(target);
            else new Notice("Update isn't available for this title.");
        } catch {
            new Notice('Couldn’t update this title.');
        }
    };
    menu.addItem(i => i.setTitle("Something's wrong with this match").setIcon('triangle-alert').onClick(() => void correctMatch()));
}
