import {editorHubHeadings} from './hub-editor-headings';
import {wishlistEnabled} from './wishlist';
import type {HubShelf} from './document-hub';
import {openCollectionItem, restoreCollection} from './collection-navigation';
import {hubDisclosures} from './hub-disclosure';
import {focusHubSearch} from './hub-search-focus';
import {searchTarget} from './hub-search-heading';
import {paintPosterSignals, posterSignals} from './poster-signals';
import {thumbSource, type Thumbnails} from './thumbnails';
import {MarkdownView, Notice, type App, type TFile} from 'obsidian';
import type {MediaRow} from './lens-index';
import {backlogLengths, fmOf, hubAddCommand, hubFacts, hubProgress, hubSplit, hubStrip, hubSub, isActiveHubStatus, statusCounts, type MediaDef} from './dashboard-media';
import {glyph, hiddenLabel, menuFrom, type MenuEntry} from './dashboard-ui';
import {attachLongPress, cardMoreButton} from './quick-sheet';
import {attentionRow} from './one-at-a-time';
import {button} from './kit/button';
import type {openNativeHubAction} from './native-hub-actions';
import {canSelect, paintSelected, selectGesture, selectionFor} from './hub-selection';





export interface HubDeps {
    openListAdd?(options: {medium: 'movie' | 'tv' | 'book' | 'game'}): void;
    openLens?(query: string, sort?: string): void;
    app: App;
    rows: MediaRow[];
    cover(file: TFile): string;

    coverFile?(file: TFile): TFile | null; thumbnails?: Thumbnails;
    isPreview(file: TFile): boolean;
    active?(): boolean;
    capturePlaylist?: () => Parameters<typeof openNativeHubAction>[1]['destination'];
    captureLifecycle?: () => Parameters<typeof openNativeHubAction>[1]['lifecycle'];
    openCreatedPlaylist?: Parameters<typeof openNativeHubAction>[1]['openCreatedPlaylist'];
    runCommand(id: string, options: {targetFilePath: string}): Promise<void>;

    quickSheet?: (file: TFile) => void;
    canOpen?(file: TFile): boolean;
    /** Catch-up queues waiting on this library: a quiet row each, under the status ledger. */
    attention?: ReadonlyArray<{text: string; open: () => void}>;
    /** Feature scout 5: the last day Keep watching holds a title. */
    heldUntil?(path: string): string;
}

const releaseStrip = new WeakMap<HTMLElement, () => void>();

// Reading view can mount a header after its first frame, or move it between
// leaves. Keep only the current tab's subscription, including across redraws.
function bindStripSelection(root: HTMLElement, strip: HTMLElement, items: Map<string, HTMLElement>, app: App, eligible: (path: string) => boolean) {
    let selection: ReturnType<typeof selectionFor> = null;
    let off: (() => void) | undefined;
    const win = strip.ownerDocument.defaultView!;
    const removal = new win.MutationObserver(changes => {
        if (changes.some(change => [...change.removedNodes].some(node => node.contains(strip)))) sync();
    });
    const sync = () => {
        const current = strip.isConnected && root.contains(strip) ? selectionFor(strip, app) : null;
        if (current !== selection) {
            off?.();
            removal.disconnect();
            selection = current;
            off = selection?.subscribe(sync);
            // Observe direct ancestor removals only, never changes inside cards.
            if (selection) for (let node = strip.parentElement; node; node = node.parentElement) {
                removal.observe(node, {childList: true});
            }
        }
        for (const [path, node] of items) paintSelected(node, !!selection?.has(path), !!selection?.active && eligible(path));
        return selection;
    };
    const unmount = strip.onNodeInserted?.(sync);
    releaseStrip.set(root, () => {unmount?.(); off?.(); removal.disconnect();});
    sync();
    return sync;
}

/** media-pages begin(): a fresh Folio root inside the block. */
function clearFolio(root: HTMLElement): void {
    releaseStrip.get(root)?.();
    releaseStrip.delete(root);
    root.querySelectorAll(':scope > :not(style):not(.jui-snapshot)').forEach(node => node.remove());
}

export function beginFolio(root: HTMLElement, className: string): HTMLDivElement {
    clearFolio(root);
    root.addClass('fp-host');
    return root.createDiv({cls: `fp ${className}`});
}

export function renderHub(root: HTMLElement, file: TFile, def: MediaDef, deps: HubDeps, section?: string, mode?: HubShelf): void {
    const {app, rows} = deps;
    const includes = (key: string) => section === undefined || section === key;
    const nowMs = Date.now(), held = (path: string) => deps.heldUntil?.(path) ?? '';
    const lengths = includes('lengths') && def.key === 'game' && deps.openLens ? backlogLengths(rows) : undefined;
    const shelf = includes('now') && mode !== 'off' && !(mode === 'active' && def.key === 'movie')
        ? hubStrip(def, rows, nowMs, held, mode === 'active') : undefined;
    if ((section === 'lengths' && !lengths?.timed) || (section === 'now' && !shelf?.rows.length)
        || (section === 'attention' && !deps.attention?.length)) {
        clearFolio(root);
        return;
    }
    // The hub dispatches native Library commands with an explicit target note.
    const runAdd = (id: string) => {
        void Promise.resolve().then(() => deps.runCommand(id, {targetFilePath: file.path}))
            .catch(() => { new Notice('Couldn’t open this hub · wait for syncing to finish, then try again'); });
    };
    const jump = (heading: string) => {
        const search = heading === 'Lenses';
        if (search) {
            const headings = app.metadataCache?.getFileCache(file)?.headings ?? [];
            if (headings.some(item => item.heading === 'Search')) {
                const view = app.workspace.getActiveViewOfType(MarkdownView);
                if (view?.file === file) heading = searchTarget(file.path, view.getViewData(), headings);
            }
        }
        if (def.key === 'tv' && search) jumpToHubHeading(app, file, heading);
        else void app.workspace.openLinkText(`${file.path}#${heading}`, file.path);
        if (search && file.path === def.hubNote) focusHubSearch(app, file, def.key, session);
    };
    const path = file.path;
    const openWishlist = () => {
        if (!session() || !root.contains(card) || file.path !== path) return;
        // Older indexes may have no Wishlist section. Prefer the open editor
        // over cached headings, which can lag an unsaved change.
        const view = app.workspace.getActiveViewOfType(MarkdownView);
        const headings = view?.file === file && view.getMode() === 'source'
            ? editorHubHeadings(view.editor.getValue()) : app.metadataCache.getFileCache(file)?.headings;
        if (headings?.filter(item => item.level === 2 && item.heading === 'Wishlist').length === 1) jump('Wishlist');
        else if (deps.openLens) deps.openLens(`kind:${def.key} status:Wishlist`);
        else new Notice(`Search for kind:${def.key} status:Wishlist to find these titles.`);
    };
    const session = () => deps.active?.() !== false;
    const active = () => session() && root.isConnected && file.path === path &&
        app.vault.getFileByPath(path) === file && !path.startsWith('Projects/Library System/') && !deps.isPreview(file);
    const native = (action: Parameters<typeof openNativeHubAction>[0]) => {
        if (!active()) {new Notice('This hub action needs an open library hub'); return;}
        let destination: Parameters<typeof openNativeHubAction>[1]['destination'];
        let lifecycle: Parameters<typeof openNativeHubAction>[1]['lifecycle'];
        try {
            if (action === 'lifecycle') lifecycle = deps.captureLifecycle?.();
            if (action === 'playlist') destination = deps.capturePlaylist?.();
        }
        catch {new Notice('Check the selected media folder and reopen this hub'); return;}
        void import('./native-hub-actions').then(({openNativeHubAction}) => {
            if (active()) openNativeHubAction(action, {app, file, path, medium: def.key, active, session, lifecycle, destination, openCreatedPlaylist: deps.openCreatedPlaylist});
        }).catch(() => {if (active()) new Notice('Couldn’t open that action · try again');});
    };
    const commandEntries = (list: MediaDef['create']): MenuEntry[] => list.map(([label, action, icon]) => ({label, icon, run: () => native(action)}));

    /* ------------------------------------------------------------ header */
    const disclose = hubDisclosures(app, root, path, def.key);
    const previous = root.querySelector<HTMLElement>('.fp-hub .fp-flow');
    let left = previous?.hidden ? Number(previous.dataset.scrollLeft) : previous?.scrollLeft ?? 0;
    const box = beginFolio(root, 'fp-hub-host');
    const tone = def.key === 'tv' ? 'show' : def.key;
    const card = box.createDiv({cls: `fp-card fp-hub library-ui fv-kind-${tone}`});
    if (!includes('overview')) card.addClass('fp-hub-section');
    const signal = new AbortController().signal;
    if (includes('overview')) {
        const top = card.createDiv({cls: 'fp-hub-top'});
        const titles = top.createDiv({cls: 'fp-copy'});
        const title = titles.createDiv({cls: 'fp-hub-title', text: def.label});
        if (file.path === def.hubNote) title.addClass('library-index-title');
        titles.createDiv({cls: 'fp-identity', text: hubFacts(def, rows).join(' · ')});

        const actions = top.createDiv({cls: 'fp-actions fp-hub-actions library-kit'});
        const add = button(actions, {kind:'primary',icon:'plus',label:`Add ${def.noun[0]}`,signal,onClick:() => {
            const statusCommands = def.statusAddCommands, defaultCommand = hubAddCommand(def.addTemplate);
            if (!statusCommands) { runAdd(defaultCommand); return; }
            menuFrom(add, [
                {label: 'Search and add…', icon: 'search', run: () => runAdd(defaultCommand)},
                '-',
                ...def.statuses.filter(s => statusCommands[s.status]).map(s => ({label: s.status === 'Completed' ? 'Log a watch…' : `Add to ${s.label.toLowerCase()}…`, icon: s.status === 'Completed' ? 'check-circle' : 'list-plus', run: () => runAdd(statusCommands[s.status].id)})),
            ]);
        }});
        add.addClass('mod-cta');
        // "New" and "Sync" carry their visible text; no aria-label (Obsidian would show it as a tooltip).
        if (def.create.length) {
            const create = button(actions, {kind:'secondary',icon:'file-plus',label:'New',signal,onClick:() => menuFrom(create, [
                {label: 'Add from a list…', icon: 'list-plus', run: () => deps.openListAdd?.({medium: def.key})},
                '-', ...commandEntries(def.create),
            ])});
        }
        if (def.sync.length) {
            const sync = button(actions, {kind:'secondary',icon:'refresh-ccw',label:'Sync',signal,onClick:() => menuFrom(sync, commandEntries(def.sync))});
        }
    }

    // These controls jump to note sections; they do not select one panel of a radio group.
    const destination = (parent:HTMLElement,label:string,classes:string,onClick:()=>void,count?:string,icon?:string,disabled=false) => {
        const control=button(parent,{kind:'quiet',label,disabled,signal,onClick});
        control.addClass('fp-hub-segment',...classes.split(' ').filter(Boolean));
        control.querySelector('.fd-btn__label')?.addClass('fp-hub-label');
        const countLine=control.createSpan({cls:'fp-hub-count',text:count});
        if(icon)glyph(countLine,icon);
        control.prepend(countLine);
        return control;
    };
    if (includes('counts')) {

        const segments = card.createDiv({cls: 'fp-hub-segments library-kit', attr: {role: 'navigation'}});
        hiddenLabel(card, segments, `${def.label} sections`);

        const counts = statusCounts(rows, def.key);
        const split = hubSplit(def, rows, nowMs, held);
        const segmentCount = (entry: MediaDef['statuses'][number]): number =>
            isActiveHubStatus(def, entry.status) ? split.active.length : counts.get(entry.status) ?? 0;
        for (const entry of def.statuses) {
            const count = segmentCount(entry);
            const wishlist = entry.status === 'Wishlist';
            if (wishlist && !count && !wishlistEnabled(app)) continue;
            destination(segments,entry.label,`is-${entry.tone}${count ? '' : ' is-zero'}`,
                wishlist ? openWishlist : () => jump(entry.heading),count.toLocaleString(),undefined,!count);
        }
        destination(segments,def.key === 'tv' ? 'Search TV shows' : 'Search ' + def.noun[1],'is-quiet',() => jump('Lenses'),undefined,'search');
        const sections = [...segments.querySelectorAll<HTMLElement>(':scope > .fp-hub-segment:not(.is-quiet)')];
        segments.dataset.sectionCount = String(rows.length ? sections.length : 0);
        if (rows.length) disclose('counts', 'Section counts', segments, sections);
        else {
            // An empty hub is one line with the next step, not a row of zeros.
            for (const section of sections) section.remove();
            segments.before(createDiv({cls: 'library-hub-empty', text: `No ${def.noun[1]} yet · Add ${def.noun[0]} to start`}));
        }
    }

    if (lengths?.timed) {
        const openLens = (query: string, sort: string) => deps.openLens?.(query, sort);
        const ledger = card.createDiv({cls: 'fp-hub-lengths'});
        const segments = ledger.createDiv({cls: 'fp-hub-segments library-kit'});
        disclose('lengths', 'Backlog by length', ledger, [ledger], `${lengths.timed} of ${lengths.total}`);
        for (const [label, count, token, description] of [
            ['Evening', lengths.evening, '<=5', 'up to 5 hours'],
            ['Weekend', lengths.weekend, '<=15', 'up to 15 hours'],
            ['A few weeks', lengths.weeks, '<=40', 'up to 40 hours'],
            ['Long', lengths.long, '>40', 'over 40 hours'],
        ] as const) {
            const control=destination(segments,label,`is-blue${count ? '' : ' is-zero'}`,
                () => openLens(`kind:game status:Backlog length:${token}`, 'length'),String(count));
            control.createSpan({cls: 'library-visually-hidden', text: description});
        }
    }

    if (includes('attention') && deps.attention?.length) {
        const rowsEl = card.createDiv({cls: 'library-attention'});
        disclose('attention', 'Waiting on you', rowsEl);
        for (const {text, open} of deps.attention) attentionRow(rowsEl, text, open);
    }

    /* ------------------------------------------------------------ now */
    if (!shelf?.rows.length) return;
    const {title, rows: now} = shelf;
    const strip = card.createDiv({cls: 'fp-flow'});
    const visitKey = JSON.stringify(['hub-strip', file.path, def.key, section]);
    const compact = now.length <= 2;
    if (compact) strip.addClass('is-compact-rows');


    const atEnd = () => strip.toggleClass('is-at-end', strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1);
    strip.addEventListener('scroll', atEnd, {passive: true});


    const eligible = (path: string) => {
        const title = now.find(row => row.file.path === path)?.file;
        return !!title && deps.canOpen?.(title) !== false && canSelect(app, title);
    };
    const order = now.slice(0, 16).map(row => row.file.path), chosenItems = new Map<string, HTMLElement>();
    for (const row of now.slice(0, 16)) {
        const item = strip.createEl('a', {cls: 'fp-flow-item', attr: {href: row.file.path, 'data-href': row.file.path, tabindex: '0'}});
        const cover = item.createDiv({cls: 'fp-cover'});
        const src = deps.cover(row.file);
        const thumbs = deps.thumbnails, width = thumbs?.width(104) ?? 360, source = src && thumbs?.supported ? thumbSource(deps.coverFile?.(row.file) ?? null, src, width) : null;

        const signals = posterSignals(fmOf(row), def.key, {status: false});
        const fallback = () => {cover.empty(); glyph(cover, def.icon, 'fp-cover-glyph');};
        if (src) {
            const img = cover.createEl('img', {attr: {alt: '', loading: 'lazy'}});
            img.addEventListener('error', () => {
                if (!root.contains(strip) || !strip.contains(item) || !item.contains(cover) || !cover.contains(img)) return;
                fallback();
                if (!compact) paintPosterSignals(cover, signals);
                paintBar();
                // An unmounted hub still owns its fallback. Insertion will sync the current tab.
                if (!item.isConnected) return;
                // Replacing the failed image also removed this cover's selection mark.
                const selection = selectionFor(item, app);
                paintSelected(item, !!selection?.has(row.file.path), !!selection?.active && eligible(row.file.path));
            }, {once: true});
            const known = source && thumbs ? thumbs.known(source, width) : undefined; if (known || !source || !thumbs) img.src = known ?? src; else if (typeof source === 'string') {img.src = src; void thumbs.get(source, width);} else void thumbs.get(source, width).then(thumb => {img.src = thumb ?? src;});}
        else fallback();
        const progress = hubProgress(def, row);
        function paintBar(): void {if (progress != null) cover.createDiv({cls: 'fp-cover-bar'}).createSpan({attr: {style: `width:${Math.round(Math.min(1, progress) * 100)}%`}});}
        paintBar();
        paintPosterSignals(compact ? item : cover, signals);
        item.createDiv({cls: 'fp-season-title', text: row.title});
        if (compact) {
            const noun = def.noun[0];
            const year = typeof row.year === 'string' || typeof row.year === 'number' ? String(row.year) : '';
            const release = year.match(/^\d{4}$/u)?.[0] ?? row.file.basename?.match(/\((\d{4})\)$/u)?.[1];
            item.createDiv({cls: 'lhm-identity', text: [noun.charAt(0).toUpperCase() + noun.slice(1), release].filter(Boolean).join(' · ')});
        }
        const sub = hubSub(def, row);
        if (sub) item.createDiv({cls: 'fp-season-meta', text: sub});
        chosenItems.set(row.file.path, item);
        const allowed = () => deps.canOpen?.(row.file) !== false;
        item.addEventListener('click', event => { event.preventDefault(); if (!allowed() || selectGesture(event, syncSelection(), row.file.path, eligible(row.file.path), () => order)) return; openCollectionItem(app, row.file, item, visitKey, event.metaKey || event.ctrlKey); });
        item.addEventListener('auxclick', event => { if (event.button !== 1) return; event.preventDefault(); if (allowed()) void app.workspace.getLeaf('tab').openFile(row.file); });
        item.addEventListener('mousedown', event => { if (event.shiftKey) event.preventDefault(); });
        item.addEventListener('keydown', event => { if (event.key !== ' ' || !allowed()) return; const selection = syncSelection(); if (!selection?.active || !eligible(row.file.path)) return; event.preventDefault(); selection.toggle(row.file.path); });
        const sheet = deps.quickSheet;
        if (sheet) { cardMoreButton(item, row.title, () => { if (allowed()) sheet(row.file); }, row.file.path); attachLongPress(item, () => { if (!selectionFor(item, app)?.active && allowed()) sheet(row.file); }); }
    }
    const syncSelection = bindStripSelection(root, strip, chosenItems, app, eligible);
    let stopRestore: (() => void) | undefined;
    const release = releaseStrip.get(root);
    releaseStrip.set(root, () => {stopRestore?.(); release?.();});
    disclose('now', title, strip, [strip], String(now.length), expanded => {
        if (!expanded) {
            if (stopRestore) left = strip.scrollLeft;
            strip.dataset.scrollLeft = String(left);
            stopRestore?.();
            stopRestore = undefined;
            return;
        }
        if (left) strip.scrollLeft = left;
        window.requestAnimationFrame(atEnd);
        stopRestore = restoreCollection(app, strip, visitKey, target => active() && now.some(row => row.file === target)
            ? chosenItems.get(target.path) : undefined);
    });
}

/** Keep the native resize restore at the requested source line, not the old scroll state. */
export function jumpToHubHeading(app: App, file: TFile, heading: string): void {
    const view = app.workspace.getActiveViewOfType(MarkdownView);
    const target = app.metadataCache.getFileCache(file)?.headings?.find(item => item.heading === heading);
    if (view?.file?.path === file.path && view.getMode() === 'preview' && target) {
        view.setEphemeralState({subpath: `#${heading}`, scroll: target.position.start.line});
    } else void app.workspace.openLinkText(`${file.path}#${heading}`, file.path);
}
