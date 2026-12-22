import {Component, DropdownComponent, MarkdownRenderer, SearchComponent, ToggleComponent, TFile, type App} from 'obsidian';
import {reviewScope, type ReviewScope} from './reviews-scope';
import {splitMediaFrontmatter} from './media-frontmatter';
import type {DashboardApi, DashboardDeps} from './dashboard-views';
import type {Medium} from './media-lens-schemas';
import {beginFolio} from './dashboard-hub';
import {glyph, hiddenLabel, live} from './dashboard-ui';
import {attachFileMenu} from './file-menu';
import {openLibraryPage} from './library-pages';
import {displayDate, displayGrade} from './display-format';
import {quickNoteCalloutOf} from './note-callouts';
import {arrive} from './tv-page-widgets';
import {archivePick, bookFinished, byYear, filtered, previewText, documentReview, reviewText, type ReviewEntry, type ReviewFilter} from './reviews-model';

interface Cached {file: TFile; kind: string; mtime: number; size: number; entry: ReviewEntry | null; quick: ReviewEntry | null;}
const cache = new Map<string, Cached>();
let cacheApp: App | null = null;
const mediums: Record<string, Medium> = {movie: 'movie', 'tv-show': 'tv', 'tv-season': 'tv', 'tv-episode': 'tv', book: 'book', game: 'game'};
const mediaNames: Record<Medium, string> = {movie: 'Movies', tv: 'TV', book: 'Books', game: 'Games'};
const grades = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F'];
const scalar = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
interface ReviewsDeps {collection: ReviewScope; app: App; api: DashboardApi; scope: Component; cover(file: TFile): string; failed(error: unknown): void;}

/** Reads only when mounted. The dashboard's live subscription hands it just the changed paths. */
export function renderReviews(root: HTMLElement, _file: TFile, deps: ReviewsDeps): {ready: Promise<void>; refresh(paths: string[]): void} {
    const {app, api, scope, collection} = deps;
    if (cacheApp !== app) {cache.clear(); cacheApp = app;}
    let disposed = false, loading = true, arrived = false, archive: ReviewEntry | null = null, revision = 0;
    let paintScope: Component | null = null;
    const entries = new Map<string, Cached>(), unreadable = new Set<string>();
    const filter: ReviewFilter = {medium: '', grade: '', year: '', query: '', small: false};
    const box = beginFolio(root, 'library-home library-ui library-reviews');
    const phase = (name: string, start: number) => {
        const metric = `library-reviews:${name}`, clock = root.win.performance;
        clock.measure(metric, {start, end: clock.now()}); clock.clearMeasures(metric);
    };
    box.setAttribute('aria-busy', 'true');
    const pause = () => new Promise<void>(resolve => root.win.setTimeout(resolve, 0));
    const redraw = () => {void draw().catch(error => deps.failed(error));};
    const headerStarted = root.win.performance.now();
    const header = box.createDiv({cls: 'fp-card lhm-section'});
    const head = header.createDiv({cls: 'lhm-head'});
    const count = head.createSpan({cls: 'lhm-count'});
    head.createEl('button', {cls: 'lhm-clear', text: 'Margins', attr: {type: 'button'}}).addEventListener('click', event => {void openLibraryPage(app, 'Margins', event);});
    const controls = header.createDiv({cls: 'lrv-filters'});
    controls.remove();
    const search = new SearchComponent(controls).setPlaceholder('Search your reviews').onChange(value => {filter.query = value; redraw();});
    hiddenLabel(controls, search.inputEl, 'Search your reviews');
    const dropdowns = controls.createDiv({cls: 'lrv-dropdowns'});
    const media = new DropdownComponent(dropdowns).onChange(value => {filter.medium = value; redraw();});
    const grade = new DropdownComponent(dropdowns).onChange(value => {filter.grade = value; redraw();});
    const year = new DropdownComponent(dropdowns).onChange(value => {filter.year = value; redraw();});
    for (const [control, label] of [[media, 'Media'], [grade, 'Grade'], [year, 'Year']] as const) hiddenLabel(controls, control.selectEl, label);
    const toggleRow = controls.createDiv({cls: 'lrv-toggle'});
    const toggleLabel = toggleRow.createSpan({text: 'Quick notes and episodes'});
    const toggle = new ToggleComponent(toggleRow).setValue(false).onChange(value => {filter.small = value; redraw();});
    toggleLabel.id = `${search.inputEl.getAttribute('aria-labelledby')}-small`;
    toggle.toggleEl.setAttribute('aria-labelledby', toggleLabel.id);
    header.append(controls);
    const results = box.createDiv({cls: 'lrv-results'});
    for (let i = 0; i < 4; i++) results.createDiv({cls: 'fp-card lrv-placeholder', attr: {'aria-hidden': 'true'}});
    scope.register(() => {disposed = true; paintScope?.unload();});
    phase('header', headerStarted);

    const allEntries = () => [...entries.values()].flatMap(value => [value.entry, value.quick].filter((entry): entry is ReviewEntry => Boolean(entry)));
    const isFiltered = () => Boolean(filter.medium || filter.grade || filter.year || filter.query.trim() || filter.small);
    const updateOptions = (control: DropdownComponent, first: string, options: Array<[string, string]>, value: string) => {
        const wanted: Array<[string, string]> = [['', first], ...options], select = control.selectEl;
        if (select.options.length !== wanted.length || wanted.some(([value, label], index) => select.options[index]?.value !== value || select.options[index]?.text !== label)) {
            // Native controls and handlers stay; populate the options in one batch without per-option sizing work.
            select.replaceChildren();
            for (const [value, text] of wanted) select.createEl('option', {text, attr: {value}});
        }
        if (select.value !== value) control.setValue(value);
    };
    const titleLink = (parent: HTMLElement, cls: string, target: TFile) => {
        const link = parent.createEl('a', {cls, attr: {href: target.path, 'data-href': target.path}});
        const path = target.path;
        const entry = entries.get(path);
        const current = () => !disposed && target.path === path && entry?.file === target
            && entries.get(path) === entry && collection.kind(target) === entry.kind;
        link.addEventListener('click', event => {event.preventDefault(); if (current()) void app.workspace.getLeaf(event.metaKey || event.ctrlKey).openFile(target);});
        attachFileMenu(app, link, () => current() ? target : null);
        return link;
    };
    const clampChecks = new WeakMap<HTMLElement, {measure(): boolean | null; apply(hidden: boolean): void}>();
    const clampJobs = new Set<HTMLElement>();
    const rowCache = new Map<string, {entry: ReviewEntry; item: HTMLElement}>();
    scope.register(() => rowCache.clear());
    let clampFrame = 0;
    const flushClamps = (items: HTMLElement[]) => {
        const started = root.win.performance.now();
        // Read every height before changing any button: alternating reads and writes forces a layout per row.
        const measured = items.map(item => {const check = clampChecks.get(item); return {check, hidden: check?.measure()};});
        for (const {check, hidden} of measured) if (typeof hidden === 'boolean') check?.apply(hidden);
        phase('clamps', started);
    };
    const queueClamp = (item: HTMLElement) => {
        clampJobs.add(item);
        if (!clampFrame) clampFrame = root.win.requestAnimationFrame(() => {
            clampFrame = 0; const items = [...clampJobs]; clampJobs.clear(); flushClamps(items);
        });
    };
    function row(parent: HTMLElement, entry: ReviewEntry, fromArchive = false): HTMLElement | null {
        const file = app.vault.getFileByPath(entry.path);
        if (!file || !paintScope || entries.get(entry.path)?.file !== file) return null;
        const key = JSON.stringify([entry.path, entry.small, fromArchive]), cached = rowCache.get(key);
        if (cached?.entry === entry && cached.item.querySelector('.lrv-prose')?.classList.contains('is-clamped')) {
            parent.append(cached.item); queueClamp(cached.item); return cached.item;
        }
        const item = parent.createDiv({cls: `lhm-row lrv-row${entry.small ? ' is-small' : ''}${fromArchive ? ' is-archive' : ''}`, attr: {'data-path': entry.path, 'data-kind': entry.kind, 'data-small': entry.small ?? ''}});
        const cover = titleLink(item, 'fp-cover lrv-cover', file), src = deps.cover(file);
        hiddenLabel(item, cover, entry.title);
        const fallback = () => {cover.empty(); glyph(cover, entry.medium === 'book' ? 'book-open' : entry.medium === 'game' ? 'gamepad-2' : 'film');};
        if (src) cover.createEl('img', {attr: {src, alt: '', loading: 'lazy', decoding: 'async'}}).addEventListener('error', fallback, {once: true}); else fallback();
        const copy = item.createDiv({cls: 'lrv-copy'}), meta = copy.createDiv({cls: 'lrv-meta'});
        titleLink(meta, 'lrv-title', file).setText(entry.title);
        if (entry.grade) meta.createSpan({cls: 'library-review-grade', text: displayGrade(entry.grade)});
        if (entry.label) meta.createSpan({cls: 'lrv-date', text: entry.label});
        if (entry.date) meta.createSpan({cls: 'lrv-date', text: displayDate(entry.date, fromArchive)});
        const prose = copy.createDiv({cls: 'lrv-prose is-clamped', text: previewText(entry.text)});
        const expand = copy.createEl('button', {cls: 'lhm-clear lrv-expand', text: 'Read all', attr: {type: 'button', 'aria-expanded': 'false'}});
        let expanded = false, rendering = 0;
        expand.addEventListener('click', () => {
            if (disposed || file.path !== entry.path || collection.kind(file) !== entry.kind) return;
            expanded = !expanded; const mine = ++rendering;
            expand.setText(expanded ? 'Show less' : 'Read all'); expand.setAttribute('aria-expanded', String(expanded));
            prose.toggleClass('is-clamped', !expanded); prose.empty();
            if (expanded) {
                const rendered = prose.createDiv({cls: 'lrv-markdown'});
                rendered.remove();
                void MarkdownRenderer.render(app, entry.text, rendered, file.path, paintScope!).then(() => {
                    if (!disposed && mine === rendering && expanded) prose.replaceChildren(rendered);
                }).catch(error => {if (!disposed && mine === rendering) prose.setText(String(error));});
            } else prose.setText(previewText(entry.text));
        });
        clampChecks.set(item, {measure: () => !disposed && item.isConnected && !expanded ? prose.scrollHeight <= prose.clientHeight + 1 : null,
            apply: hidden => {if (expand.hidden !== hidden) expand.hidden = hidden;}});
        rowCache.set(key, {entry, item});
        queueClamp(item);
        return item;
    }
    async function draw(): Promise<void> {
        if (disposed) return;
        const mine = ++revision;
        paintScope?.unload(); paintScope = new Component(); paintScope.load();
        paintScope.register(() => {root.win.cancelAnimationFrame(clampFrame); clampFrame = 0; clampJobs.clear();});
        box.setAttribute('aria-busy', 'true');
        const measuring: Promise<void>[] = [];
        const all = allEntries(), selected = filtered(all, filter), total = filtered(all, {...filter, medium: '', grade: '', year: '', query: ''}).length;
        const filtersStarted = root.win.performance.now();
        count.setText(`${isFiltered() ? `${selected.length} of ${total}` : total}${loading ? '…' : ''} review${(isFiltered() ? selected.length : total) === 1 ? '' : 's'}${unreadable.size ? ` · ${unreadable.size} couldn’t be read` : ''}`);
        controls.hidden = !loading && all.length === 0;
        updateOptions(media, 'Media', (Object.keys(mediaNames) as Medium[]).filter(key => all.some(entry => entry.medium === key)).map(key => [key, mediaNames[key]]), filter.medium);
        updateOptions(grade, 'Grade', grades.filter(key => all.some(entry => entry.grade === key)).map(key => [key, displayGrade(key)]), filter.grade);
        updateOptions(year, 'Year', [...new Set(all.map(entry => entry.date.slice(0, 4)).filter(Boolean))].sort().reverse().map(key => [key, key]), filter.year);
        phase('filters', filtersStarted);
        // Keep cached nodes detached from discarded cards, including rows excluded by this filter.
        for (const value of rowCache.values()) value.item.remove();
        results.empty();
        if (!loading && !archive) archive = archivePick(all, Math.random);
        if (archive && !isFiltered()) {
            const card = results.createDiv({cls: 'fp-card lhm-section lrv-archive'});
            card.createDiv({cls: 'lhm-head'}).createDiv({cls: 'lhm-title', text: 'From your archive'});
            row(card.createDiv({cls: 'lhm-list'}), archive, true);
        }
        if (!selected.length) {
            const hidden = !filter.small && filtered(all, {...filter, small: true}).length > 0;
            const message = !all.length ? 'No reviews yet' : hidden
                ? 'Turn on Quick notes and episodes to see these entries.' : 'Nothing matches';
            const empty = results.createDiv({cls: 'fp-card lhm-section lrv-empty', text: loading ? '' : message});
            if (!loading && all.length && !hidden) empty.createEl('button', {cls: 'lhm-clear', text: 'Clear', attr: {type: 'button'}}).addEventListener('click', () => {
                Object.assign(filter, {medium: '', grade: '', year: '', query: ''}); search.setValue(''); redraw();
            });
        }
        for (const group of byYear(selected)) {
            const section = results.createEl('section', {cls: 'lrv-year', attr: {'data-year': group.year}});
            const head = section.createDiv({cls: 'lhm-head'});
            head.createDiv({cls: 'lhm-title', text: group.year, attr: {role: 'heading', 'aria-level': '2'}});
            head.createSpan({cls: 'lhm-count', text: String(group.entries.length)});
            const card = section.createDiv({cls: 'fp-card lrv-year-card'});
            for (let start = 0; start < Math.min(40, group.entries.length); start += 4) {
                if (disposed || mine !== revision) return;
                const started = root.win.performance.now();
                for (const entry of group.entries.slice(start, Math.min(start + 4, 40))) row(card, entry);
                phase('rows', started);
                // Commit this slice together: yielding per four rows makes Live Preview
                // remeasure its entire growing widget on every frame.
            }
            if (group.entries.length > 40) {
                // A 96px estimate cannot hold the specified multiline rows. Measure only deferred rows,
                // four at a time, before arming observers; each placeholder then owns its exact space.
                const deferred = group.entries.slice(40).map(entry => ({entry, slot: card.createDiv({cls: 'lrv-reserve', attr: {'aria-hidden': 'true'}})}));
                const measure = card.createDiv({cls: 'lrv-measure', attr: {'aria-hidden': 'true'}});
                const waiting = new Set<Element>();
                let timer = 0;
                const drain = () => {
                    timer = 0;
                    if (disposed || mine !== revision) return;
                    const started = root.win.performance.now();
                    const painted: HTMLElement[] = [];
                    for (const slot of [...waiting].slice(0, 4)) {
                        waiting.delete(slot);
                        const pending = deferred.find(value => value.slot === slot);
                        if (!pending || !pending.slot.isConnected) continue;
                        const item = row(card, pending.entry);
                        if (item) {pending.slot.replaceWith(item); painted.push(item);}
                        observer.unobserve(pending.slot);
                    }
                    flushClamps(painted);
                    phase('deferred', started);
                    if (waiting.size) timer = root.win.setTimeout(drain, 0);
                };
                const observer = new IntersectionObserver(records => {
                    for (const record of records) {
                        if (record.isIntersecting) waiting.add(record.target); else waiting.delete(record.target);
                    }
                    if (!timer && waiting.size) timer = root.win.setTimeout(drain, 0);
                }, {rootMargin: '600px'});
                paintScope.register(() => {observer.disconnect(); root.win.clearTimeout(timer);});
                measuring.push((async () => {
                    const reserved: Array<{slot: HTMLElement; height: number}> = [];
                    for (let start = 0; start < deferred.length; start += 4) {
                        if (disposed || mine !== revision) return;
                        const batch = deferred.slice(start, start + 4).map(value => ({...value, item: row(measure, value.entry)}));
                        flushClamps(batch.flatMap(value => value.item ? [value.item] : []));
                        const heights = batch.map(value => value.item?.getBoundingClientRect().height ?? 96);
                        batch.forEach((value, index) => reserved.push({slot: value.slot, height: heights[index]}));
                        measure.empty();
                        await new Promise(resolve => root.win.setTimeout(resolve, 0));
                    }
                    if (disposed || mine !== revision) return;
                    for (const {slot, height} of reserved) slot.setCssProps({'--lrv-reserved': `${height}px`});
                    measure.remove();
                    for (const value of deferred) observer.observe(value.slot);
                })());
            }
        }
        await Promise.all(measuring);
        if (disposed || mine !== revision) return;
        box.setAttribute('aria-busy', String(loading));
        if (!arrived && selected.length) {arrive(results); arrived = true;}
    }
    const candidate = (file: TFile) => !disposed && collection.kind(file);
    const dateOf = (fm: Record<string, unknown>, section: string) => {
        for (const value of [fm['Date Completed'], fm['Date Watched'], fm['Date Finished'], bookFinished(section)]) {
            if (typeof value === 'string' && displayDate(value)) return value.slice(0, 10);
        }
        return '';
    };
    async function read(file: TFile): Promise<void> {
        const kind = candidate(file);
        if (!kind) return;
        const {path, stat: {mtime, size}} = file;
        try {
            const hit = cache.get(path);
            if (hit?.file === file && hit.kind === kind && hit.mtime === mtime && hit.size === size) {
                entries.set(path, hit); unreadable.delete(path); return;
            }
            const body = await app.vault.cachedRead(file);
            if (disposed || file.path !== path || file.stat.mtime !== mtime || file.stat.size !== size || candidate(file) !== kind) return;
            const source = /^\uFEFF?---\r?\n/u.test(body) ? splitMediaFrontmatter(body).fm : {};
            if (collection.kind(file, source) !== kind) {entries.delete(path); return;}
            const fm = api.props.frontmatter(file), medium = mediums[kind];
            const section = documentReview(body)?.text ?? '', text = reviewText(section);
            const quick = reviewText(quickNoteCalloutOf(body)?.value ?? '');
            const rawGrade = typeof fm.Rating === 'string' ? fm.Rating.trim() : '';
            const base = {path: file.path, kind, medium, title: typeof fm.Title === 'string' ? fm.Title : file.basename, grade: grades.includes(rawGrade) ? rawGrade : '', date: dateOf(fm, section)};
            const code = /S(\d+)E(\d+)/iu.exec(file.basename);
            const value: Cached = {file, kind, mtime, size, entry: previewText(text) ? {...base, text, small: kind === 'tv-episode' ? 'episode' : null, label: kind === 'tv-episode' ? `S${scalar(fm['Season Number'] ?? fm.Season) || code?.[1] || ''} E${scalar(fm['Episode Number'] ?? fm.Episode) || code?.[2] || ''}` : ''} : null,
                quick: previewText(quick) ? {...base, text: quick, small: 'quick-note', label: 'Quick note'} : null};
            entries.set(file.path, value); cache.set(file.path, value); unreadable.delete(file.path);
        } catch {if (!disposed) {entries.delete(path); cache.delete(path); unreadable.add(path);}}
    }
    const libraryFiles = collection.files();
    let tail = (async () => {
        const candidates: Array<{file: TFile; date: string}> = [];
        for (let start = 0; start < libraryFiles.length && !disposed; start += 40) {
            const started = root.win.performance.now();
            for (const file of libraryFiles.slice(start, start + 40)) if (candidate(file)) candidates.push({file, date: dateOf(app.metadataCache.getFileCache(file)?.frontmatter ?? {}, '')});
            phase('candidates', started); await pause();
        }
        if (disposed) return;
        const sortingStarted = root.win.performance.now();
        const files = candidates.sort((a, b) => b.date.localeCompare(a.date) || a.file.basename.localeCompare(b.file.basename)).map(value => value.file);
        const paths = new Set(files.map(file => file.path));
        for (const path of cache.keys()) if (!paths.has(path)) cache.delete(path);
        phase('sort', sortingStarted);
        let previous = '';
        for (let start = 0; start < files.length && !disposed; start += 40) {
            const slice = files.slice(start, start + 40);
            const uncached = slice.some(file => cache.get(file.path)?.mtime !== file.stat.mtime);
            if (uncached) {
                for (let offset = 0; offset < slice.length && !disposed; offset += 10) {
                    const started = root.win.performance.now();
                    await Promise.all(slice.slice(offset, offset + 10).map(read));
                    phase('read', started); await pause();
                }
            } else await Promise.all(slice.map(read));
            if (start + 40 >= files.length) loading = false;
            // Hidden quick notes and episodes do not change the visible slice.
            const signature = `${filtered(allEntries(), filter).map(entry => entry.path).join('\n')}:${unreadable.size}:${loading}`;
            if (signature !== previous && (start === 0 || uncached || !loading)) {previous = signature; await draw();}
            await pause();
        }
        if (!files.length) {loading = false; await draw();}
    })();
    const refresh = (paths: string[]) => {
        tail = tail.then(async () => {
            if (disposed) return;
            for (const path of new Set(paths)) {
                for (const [key, value] of rowCache) if (value.entry.path === path) rowCache.delete(key);
                cache.delete(path); const file = app.vault.getFileByPath(path);
                entries.delete(path); unreadable.delete(path);
                if (file && candidate(file)) await read(file);
            }
            if (archive) archive = allEntries().find(entry => entry.path === archive?.path && !entry.small) ?? null;
            await draw();
        }).catch(error => deps.failed(error));
    };
    scope.registerEvent(app.vault.on('delete', file => {if (collection.affected(file.path)) refresh([file.path]);}));
    scope.registerEvent(app.vault.on('rename', (file, old) => {if (collection.affected(old) || collection.affected(file.path)) refresh([old, file.path]);}));
    return {ready: tail, refresh};
}

/** A changed assignment revokes the entire prior view before any asynchronous reads resume. */
export function mountReviews(root: HTMLElement, file: TFile, scope: Component, deps: DashboardDeps,
    cover: ReviewsDeps['cover'], failed: ReviewsDeps['failed']): void {
    const {app, api, index} = deps;
    let child: Component | undefined, current: ReviewScope | undefined, closed = false;
    scope.register(() => {closed = true; child?.unload();});
    function sync(force = false) {
        if (closed || deps.active?.() === false) return;
        const collection = reviewScope(app, deps.readBookFolders);
        const prior = current;
        if (!force && prior && prior.revision === collection.revision && prior.roots.length === collection.roots.length
            && prior.roots.every(({medium, folder, path}, i) => collection.roots[i].medium === medium
                && collection.roots[i].folder === folder && collection.roots[i].path === path)) return;
        child?.unload();
        current = collection;
        const owner = child = new Component(); owner.load();
        const onFailure = (error: unknown) => {if (!closed && owner === child) failed(error);};
        const reviews = renderReviews(root, file, {app, api, scope: owner, collection, cover, failed: onFailure});
        const changed = new Set<string>();
        live(app, owner, root, path => {
            if (!collection.affected(path)) return false;
            changed.add(path); return true;
        }, () => {reviews.refresh([...changed]); changed.clear();}, {delay: 600});
        void reviews.ready.catch(onFailure);
    }
    if (deps.watchBookFolders) scope.register(deps.watchBookFolders(() => sync()));
    if (index.on) scope.register(index.on('changed', () => sync()));
    // A nested folder rename can change all child paths without individual file events.
    const structural = (item: {path: string}, old?: string) => {
        if (!(item instanceof TFile)) sync(Boolean(current?.affected(item.path) || old && current?.affected(old)));
    };
    scope.registerEvent(app.vault.on('rename', structural));
    scope.registerEvent(app.vault.on('delete', structural));
    scope.registerEvent(app.vault.on('create', structural));
    sync();
}
