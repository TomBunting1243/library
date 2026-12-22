import {PEOPLE, personAt} from './person-paths';



import {Menu, SuggestModal, setIcon, type App, type TFile} from 'obsidian';
import {stringValue} from './lens';
import {displayDate} from './display-format';
import {paintPosterSignals, posterSignals} from './poster-signals';
import {addReferenceAlias, type ReferenceKind} from './reference-page';
import {referenceTally} from './reference-tally';
import {aliasFailed, fillFromWikipedia} from './reference-names';
import {indexedCredits, personShelfRoots, runPersonGenerator} from './person-links';
import {undoNotice} from './production-edits';

const MEDIA = ['movie', 'tv-show', 'book', 'game'] as const;
const SIGNAL = {movie: 'movie', 'tv-show': 'tv', book: 'book', game: 'game'} as const;
const SHELF_LIMIT = 40, ROWS = 5;

export function kindOfPage(path: string, fm: Record<string, unknown>): ReferenceKind {
    const type = stringValue(fm.Type ?? fm.type ?? '').toLowerCase();
    if (path.startsWith('Areas/Media/People/')) return 'writer';
    if (type === 'outlet' || path.startsWith('Areas/Media/')) return 'outlet';
    if (type === 'company' || path.includes('/Companies/') || path.startsWith('Areas/Film/Production Companies/')) return 'company';
    return type === 'topic' || path.startsWith('Areas/Topics/') ? 'topic' : 'person';
}
/** The titles in the library that link to this page, newest first. */
export function shelfOf(app: App, file: TFile, kindOf: (f: TFile) => string): TFile[] {
    const out: Array<{file: TFile; year: string}> = [], links = app.metadataCache.resolvedLinks;
    const folders = personShelfRoots(app, file.path);
    const admitted = file.path.startsWith(PEOPLE + '/') ? indexedCredits(app) : null;
    if (admitted && !folders) return [];
    for (const source of Object.keys(links)) {
        if (!links[source][file.path] || !(folders ? Object.values(folders).some(root => source.startsWith(root + '/')) : source.startsWith('Library/'))) continue;
        const note = app.vault.getFileByPath(source);
        if (!note || (admitted && !admitted.has(note))) continue;
        const kind = kindOf(note);
        if (!(MEDIA as readonly string[]).includes(kind)) continue;
        if (folders) {
            const root = kind === 'movie' ? folders.movie : kind === 'tv-show' ? folders.tv : undefined;
            if (!root || !source.startsWith(root + '/')) continue;
        }
        const fm = app.metadataCache.getFileCache(note)?.frontmatter ?? {};
        out.push({file: note, year: stringValue(fm.Year ?? fm['First Aired'] ?? fm['Publish Year'] ?? fm['Release Year'] ?? fm['Release Date'] ?? '').slice(0, 4)});
    }
    return out.sort((a, b) => b.year.localeCompare(a.year)).map(x => x.file);
}
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

class AliasPicker extends SuggestModal<string> {
    constructor(app: App, private page: TFile) {super(app); this.setPlaceholder(`Another name for ${page.basename}`);}
    getSuggestions(query: string): string[] {const q = query.trim(); return q ? [q] : [];}
    renderSuggestion(name: string, el: HTMLElement): void {el.setText(`Also known as ${name}`);}
    onChooseSuggestion(name: string): void {void addReferenceAlias({app: this.app, notice: undoNotice}, this.page, name).catch(aliasFailed);}
}

export interface ReferenceHeaderDeps {app: App; images: {display(v: unknown, kind: 'cover', path: string): string | null}; kindOf(file: TFile): string; deleteNote(file: TFile): void;}
function articleRows(parent: HTMLElement, app: App, tally: ReturnType<typeof referenceTally>): void {
    const rows = parent.createDiv({cls: 'library-reference-rows'}), date = (f: TFile) => displayDate(app.metadataCache.getFileCache(f)?.frontmatter?.['Date Published']);
    const draw = (files: TFile[]) => {for (const f of files) {const a = rows.createEl('a', {cls: 'library-reference-row', href: f.path}); a.createSpan({text: stringValue(app.metadataCache.getFileCache(f)?.frontmatter?.Title ?? f.basename)}); a.createSpan({cls: 'library-reference-row-date', text: date(f)}); a.addEventListener('click', e => {e.preventDefault(); void app.workspace.getLeaf(false).openFile(f);});}};
    draw(tally.about.slice(0, ROWS));
    if (tally.about.length > ROWS) {const more = parent.createEl('button', {cls: 'library-reference-all', text: `Show all ${tally.about.length}`, attr: {type: 'button'}}); more.addEventListener('click', () => {more.remove(); draw(tally.about.slice(ROWS));});}
}
const candidateCounts = new WeakMap<App, Map<string, number>>();
/** A session count also settles the pre-runtime header reservation. */
export function candidateHasArticles(app: App, file: TFile): boolean {
    let counts = candidateCounts.get(app);
    if (!counts) {counts = new Map(); candidateCounts.set(app, counts);}
    if (!counts.has(file.path)) counts.set(file.path, referenceTally(app, file).articles);
    return counts.get(file.path)! > 0;
}
/** A candidate's articles: one collapsed row in the header slot, above their own card. */
export function mountCandidateArticles(root: HTMLElement, file: TFile, deps: Pick<ReferenceHeaderDeps, 'app'>): void {
    const tally = referenceTally(deps.app, file);
    root.empty();
    if (!tally.articles) return;
    root.addClass('library-ui', 'library-reference-candidate');
    const details = root.createEl('details'), summary = details.createEl('summary');
    summary.setText(`Articles about · ${tally.articles}`);
    articleRows(details, deps.app, tally);
}
export function mountReferenceHeader(root: HTMLElement, file: TFile, deps: ReferenceHeaderDeps): void {
    const {app} = deps, path = file.path, cache = app.metadataCache.getFileCache(file), fm = cache?.frontmatter ?? {}, kind = kindOfPage(path, fm);
    root.empty(); root.addClass('library-header', 'library-ui', 'library-reference');
    const shelf = shelfOf(app, file, note => deps.kindOf(note));
    const id = root.createDiv({cls: 'library-header-id'}), photo = deps.images.display(fm.Photo ?? fm.Cover, 'cover', file.path);
    if (photo) {const cover = id.createDiv({cls: 'library-header-cover'}), img = cover.createEl('img', {attr: {src: photo, alt: '', decoding: 'async'}}); img.onerror = () => {cover.remove(); root.addClass('is-coverless');};} else root.addClass('is-coverless');
    const text = id.createDiv({cls: 'library-header-text'}), title = file.basename.replace(/\s\((?:person|company|outlet|topic)\)$/u, '');
    text.createEl('h1', {cls: 'library-header-title' + (title.length > 32 ? ' is-long' : ''), text: title});
    const line = stringValue(fm.Description ?? fm.KnownFor ?? '').trim();
    const titles = shelf.length ? count(shelf.length, 'title') : '';
    const facts = [line, titles].filter(Boolean);
    if (facts.length) {const el = text.createDiv({cls: 'library-header-facts'}); facts.forEach((fact, i) => {if (i) el.appendText(' '); el.createSpan({cls: 'lh-fact' + (fact.length > 32 ? ' is-long' : ''), text: fact});});}
    const wiki = stringValue(fm.Wikipedia ?? fm['Wikipedia URL'] ?? ''), links: Array<[string, string]> = [];
    if (/^https:\/\/en\.wikipedia\.org\/wiki\//u.test(wiki)) links.push(['Wikipedia', wiki]);
    if (stringValue(fm.imdb_id ?? '')) links.push(['IMDb', `https://www.imdb.com/name/${stringValue(fm.imdb_id)}`]);
    if (stringValue(fm.tmdb_id ?? '')) links.push(['TMDB', `https://www.themoviedb.org/person/${stringValue(fm.tmdb_id)}`]);
    if (/^https:\/\/openlibrary\.org\//u.test(stringValue(fm['Open Library URL'] ?? ''))) links.push(['Open Library', stringValue(fm['Open Library URL'])]);
    if (links.length) {const l = text.createDiv({cls: 'library-header-links'}); for (const [label, url] of links) l.createEl('a', {cls: 'external-link', text: label, attr: {href: url, target: '_blank', rel: 'noopener'}});}

    const act = (text.lastElementChild as HTMLElement | null) ?? text;
    const more = act.createEl('button', {cls: 'library-header-more', attr: {type: 'button'}}); setIcon(more, 'more-horizontal'); more.createSpan({cls: 'library-visually-hidden', text: 'More'});
    more.addEventListener('click', () => {
        const menu = new Menu();
        menu.addItem(i => i.setTitle('Also known as…').setIcon('at-sign').onClick(() => new AliasPicker(app, file).open()));
        const profile = wiki || line || cache?.headings?.some(h => h.level === 2 && h.heading === 'Profile');
        menu.addItem(i => i.setTitle(profile ? 'Refresh from Wikipedia' : 'Add from Wikipedia').setIcon('refresh-cw').onClick(() => void fillFromWikipedia(app, file, title, kind, path).catch(() => {})));
        if (personAt(file.path.replace(/\.md$/u, ''))) menu.addItem(i => i.setTitle('Refresh from TMDB').setIcon('film').onClick(() => void refreshPerson(app, file)));
        menu.addSeparator();
        menu.addItem(i => i.setTitle('Delete page…').setIcon('trash-2').setWarning(true).onClick(() => deps.deleteNote(file)));
        const r = more.getBoundingClientRect(); menu.showAtPosition({x: r.left, y: r.bottom + 4}, more.ownerDocument);
    });
    if (shelf.length) {
        const section = root.createDiv({cls: 'library-reference-shelf'}); section.createEl('h2', {text: 'In your library'});
        const row = section.createDiv({cls: 'library-poster-row'});
        const draw = (files: TFile[]) => {for (const note of files) {
            const nf = app.metadataCache.getFileCache(note)?.frontmatter ?? {}, name = stringValue(nf.Title ?? note.basename).replace(/\s*\(\d{4}\)\s*$/u, '');
            const link = row.createEl('a', {cls: 'library-poster', href: note.path}); link.addEventListener('click', e => {e.preventDefault(); void app.workspace.getLeaf(false).openFile(note);});
            const cover = link.createDiv({cls: 'library-poster-cover'}), art = deps.images.display(nf.display_cover ?? nf.Cover ?? nf.cover ?? nf.poster_url, 'cover', note.path);
            if (art) cover.createEl('img', {attr: {src: art, alt: '', loading: 'lazy', decoding: 'async'}}); else {cover.addClass('is-typographic'); cover.createSpan({cls: 'library-poster-typo', text: name});}
            const kindName = deps.kindOf(note) as keyof typeof SIGNAL; if (SIGNAL[kindName]) paintPosterSignals(cover, posterSignals(nf, SIGNAL[kindName]));
            link.createDiv({cls: 'library-poster-title', text: name});
        }};
        draw(shelf.slice(0, SHELF_LIMIT));
        if (shelf.length > SHELF_LIMIT) {const all = row.createEl('button', {cls: 'library-reference-all', text: `Show all ${shelf.length}`, attr: {type: 'button'}}); all.addEventListener('click', () => {all.remove(); draw(shelf.slice(SHELF_LIMIT));});}
    }

}

async function refreshPerson(app: App, file: TFile): Promise<void> {
    try {
        const outcome = await runPersonGenerator(app, file, undoNotice);
        if (outcome === 'missing') undoNotice('Couldn’t refresh · Library is unavailable');
        if (outcome === 'not-found') undoNotice('Couldn’t find that person on TMDB');
    } catch {undoNotice('Couldn’t refresh from TMDB');}
}
