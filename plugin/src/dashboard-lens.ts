import {displayGrade} from './display-format';
import {paintPosterSignals, paintRowGlyphs, posterSignals} from './poster-signals';
import type {App, TFile} from 'obsidian';
import {parse, run, serialize, stringValue, type Lens, type LensDirection} from './lens';
import {schema as librarySchema, type LibrarySchemaRow, type Medium} from './media-lens-schemas';
import type {MediaRow} from './lens-index';
import {LENS_MEDIA, fmOf, lensWidgetCover, type Frontmatter, type LensWidgetMedium} from './dashboard-media';
import {savedStore, type SavedLens} from './saved-lenses';
import {glyph} from './dashboard-ui';
import {seeAll} from './credits-widget';
import {cardPreview} from './card-preview';
import {attachFileMenu} from './file-menu';





export interface LensWidgetArgs {medium?: string; lens?: string; saved?: string; title?: string; sort?: string; direction?: string; limit?: number | string; layout?: string; hubStatus?: string;}
export interface LensWidgetModel {medium: LensWidgetMedium; rows: MediaRow[]; items: MediaRow[]; title: string; count: string; limit: number; layout: 'posters' | 'list';}

export const lensWidgetMedium = (args: LensWidgetArgs): {key: Medium; def: LensWidgetMedium} => {
    const key: Medium = args.medium && Object.hasOwn(LENS_MEDIA, args.medium) ? args.medium as Medium : 'movie';
    return {key, def: LENS_MEDIA[key]};
};

/** Saved searches are the same ones the sheets save; `saved` names one. */
export async function savedLensText(app: App, sheet: string, name: string): Promise<SavedLens | null> {
    const store = savedStore(app);
    await store.ready();
    return store.for(sheet).list().find(entry => entry.name === name) ?? null;
}

/** Rows, matches and header text for a widget, from the medium's notes. */
export function lensWidgetModel(args: LensWidgetArgs, files: Array<{file: TFile; fm: Frontmatter}>, lensText: string, savedTitle = ''): LensWidgetModel {
    const {def} = lensWidgetMedium(args);
    const rows = def.rows(files.filter(({file}) => file.path.startsWith(def.folder)));
    return modelFromRows(args, rows, lensText, savedTitle);
}

function modelFromRows(args: LensWidgetArgs, rows: MediaRow[], lensText: string, savedTitle: string): LensWidgetModel {
    const {key, def} = lensWidgetMedium(args);
    const schema = librarySchema(key);
    const lens: Lens = {...parse(lensText, schema), sort: args.sort ?? '', direction: (args.direction ?? '') as LensDirection};
    const result = run<LibrarySchemaRow>(rows, lens, schema), items = result.items as MediaRow[];
    const title = args.title || savedTitle || serialize(lens, schema) || `All ${def.noun[1]}`;
    return {medium: def, rows, items, title, limit: Number(args.limit ?? 12), layout: args.layout === 'list' ? 'list' : 'posters',
        count: items.length === rows.length ? `${rows.length}` : `${items.length} of ${rows.length}`};
}

export type LensWidgetDeps = {app: App; pending?(): boolean; unavailable?(): boolean; canOpen?(file: TFile): boolean}
    & ({rows(): MediaRow[]} | {frontmatter(file: TFile): Frontmatter});
export async function renderLensWidget(root: HTMLElement, args: LensWidgetArgs, deps: LensWidgetDeps, current: () => boolean = () => true): Promise<void> {
    if (!current()) return;
    const {app} = deps;
    const {key, def} = lensWidgetMedium(args);
    let lensText = stringValue(args.lens ?? ''), savedTitle = '';
    let unavailable = false;
    if (args.saved) {
        const hit = await savedLensText(app, def.sheet, args.saved);
        if (!current()) return;
        if (hit) { lensText = hit.lens; savedTitle = hit.name; }
        else {
            // A missing name must not turn into an unfiltered query. Empty quotes
            // and whitespace also parse to a lens with no search terms.
            const fallback = typeof args.lens === 'string' ? parse(lensText, librarySchema(key)) : undefined;
            unavailable = !fallback?.text && !fallback?.tokens.length;
        }
    }
    const model = unavailable ? null : 'rows' in deps ? modelFromRows(args, deps.rows(), lensText, savedTitle)
        : lensWidgetModel(args, app.vault.getMarkdownFiles().filter(file => file.path.startsWith(def.folder))
            .map(file => ({file, fm: deps.frontmatter(file)})), lensText, savedTitle);
    root.addClass('media-lens', 'jui');
    root.querySelectorAll(':scope > :not(style):not(.jui-snapshot)').forEach(node => node.remove());
    if (model && deps.unavailable?.()) {
        root.createDiv({cls: 'media-lens-empty', attr: {role: 'status'}, text: 'The selected folder is unavailable. Choose another folder in settings.'});
        return;
    }
    const pending = deps.pending?.() === true;
    // A generated status section already has a heading. Keep its empty state
    // as one quiet line; standalone and saved queries keep their own cards.
    if (!pending && model && !model.items.length && args.hubStatus && !args.saved && !args.title && !args.lens) {
        const noun = def.noun[1];
        const messages = new Map([
            ['Queue', `No ${noun} queued`], ['Backlog', `No ${noun} in the backlog`], ['Index', `No ${noun} in the index`],
            ['Watching', 'No shows in progress'], ['Reading', 'No books in progress'], ['In Progress', 'No games in progress'],
            ['Completed', `No ${noun} ${key === 'movie' ? 'watched' : 'finished'}`], ['Wishlist', `No ${noun} on the wishlist`],
        ]);
        const message = messages.get(args.hubStatus);
        if (message) {
            root.createDiv({cls: 'media-lens-empty library-hub-status-empty', text: message});
            return;
        }
    }
    // jack-ui card(): flush card, h4 title in the heading.
    const card = root.createDiv({cls: 'jui-card is-flush'});
    if (!model) {
        card.createDiv({cls: 'media-lens-empty', attr: {role: 'status'}, text: `Saved search “${args.saved}” is unavailable.`});
        return;
    }
    const live = () => current() && card.parentElement === root;
    const inScope = (row: MediaRow) => deps.canOpen?.(row.file) !== false;
    if (args.title || savedTitle) {
        const header = card.createDiv({cls: 'jui-card-header'});
        header.createDiv({cls: 'jui-card-heading'}).createEl('h4', {cls: 'jui-title', text: model.title});
        if (model.items.length || !pending) header.createSpan({cls: 'media-lens-count', text: pending ? model.count + ' so far' : model.count});
    } else if (pending && model.items.length) {
        card.createDiv({cls: 'media-lens-count', attr: {role: 'status'}, text: model.count + ' so far'});
    }
    // Only generated status sections adapt. Count all matches before pagination.
    const compact = !!args.hubStatus && args.layout === undefined && !args.saved && !args.title && !args.lens
        && model.items.length > 0 && model.items.length <= 2;
    if (compact) card.addClass('library-hub-status-list');
    const layout = compact ? 'list' : model.layout;
    const box = card.createDiv({cls: `media-lens-${layout}`});
    if (!model.items.length) box.createDiv({cls: 'media-lens-empty', attr: {role: 'status'},
        text: pending ? `Indexing ${def.noun[1]}…` : `No ${def.noun[1]} match`});
    const draw = (rows: MediaRow[]) => rows.forEach(row => {
        const fm = fmOf(row);
        // The link's own text names it; no aria-label (Obsidian shows those as tooltips).
        const link = box.createEl('a', {cls: 'media-lens-item', attr: {href: row.file.path, 'data-href': row.file.path}});
        const available = () => live() && inScope(row);

        link.addEventListener('mouseover', event => {if (!available()) event.stopImmediatePropagation();});
        cardPreview(app, link, row.file.path);
        attachFileMenu(app, link, () => available() ? row.file : null);
        const cover = link.createDiv({cls: 'media-lens-cover'});
        const src = lensWidgetCover(app, row, key === 'movie');
        if (src) {
            const image = cover.createEl('img', {attr: {src, alt: '', loading: 'lazy', decoding: 'async'}});
            if (compact) image.addEventListener('error', () => {image.remove(); glyph(cover, def.icon);}, {once: true});
        }
        else glyph(cover, def.icon);

        const signals = posterSignals(fm, key), posters = layout === 'posters';
        if (posters) paintPosterSignals(cover, signals);
        const text = link.createDiv({cls: 'media-lens-text'});
        text.createDiv({cls: 'media-lens-title', text: row.title});
        const meta = text.createDiv({cls: 'media-lens-meta'});
        if (!posters) paintRowGlyphs(meta, signals);
        const details = [row.year, compact ? signals.word : posters ? '' : stringValue(fm.Status ?? '')].filter(Boolean).join(' · ');
        meta.append(details);
        if (compact && signals.grade) {
            if (details) meta.append(' · ');
            meta.createSpan({cls: 'library-cover-grade', text: displayGrade(signals.grade)});
        }
        link.addEventListener('click', event => {
            event.preventDefault();
            if (!available()) return;
            void app.workspace.getLeaf(event.metaKey || event.ctrlKey).openFile(row.file);
        });
    });
    draw(model.items.slice(0, model.limit));
    if (model.items.length > model.limit) {
        let drawn = false;
        const more = seeAll(card, model.items.length, open => {
            if (open && !drawn) {draw(model.items.slice(model.limit)); drawn = true;}
            box.toggleClass('is-open', open);
            [...box.children].forEach((item, i) => {(item as HTMLElement).hidden = !open && i >= model.limit;});
        });
        if (pending) {
            const label = `See ${model.items.length} so far`;
            more.setText(label);
            more.addEventListener('click', () => {if (more.getAttribute('aria-expanded') === 'false') more.setText(label);});
        }
        // A folder switch can precede the scheduled redraw. Stop the shared
        // button before it expands the old list or reads any deferred covers.
        more.addEventListener('click', event => {
            if (!live() || (more.getAttribute('aria-expanded') !== 'true' && !model.items.every(inScope))) event.stopImmediatePropagation();
        }, {capture: true});
    }
}
