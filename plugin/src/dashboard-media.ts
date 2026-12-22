import {createImages} from './images';
import {platformName} from './game-links';
import {accessor, firstProperty, quote, scopedBaseFilters, yamlFilter, type BaseFilter} from './media-base-filters';
export type {BaseFilter} from './media-base-filters';
import {posterSignals, type PosterSignals} from './poster-signals';
import {movieViewCount} from './watch-dates';
import type {App, TFile} from 'obsidian';
import {stringValue, type Lens} from './lens';
import {names as schemaNames, type Medium} from './media-lens-schemas';
import type {MediaRow} from './lens-index';
import {byLastEngaged, isStalled, lastEngaged, localTime} from './engaged';
import {displayDate, displayStatus} from './display-format';
import {clean, letterGrade, MEDIA_NOUNS, names} from './dashboard-media-core';
import {MEDIA, type MediaDef} from './dashboard-definitions';
export {MEDIA, WATCHED_EXPR, type MediaDef, type StatusDef, type BaseField} from './dashboard-definitions';





export type Frontmatter = Record<string, unknown>;
/* ------------------------------------------------------------ values (media-library.js / media-pages.js) */

export const truthy = (value: unknown): boolean => value === true || stringValue(value).toLowerCase() === 'true';
export const isWatched = (fm: Frontmatter, medium: Medium = 'movie'): boolean =>
    medium === 'movie' ? movieViewCount(fm) > 0 : stringValue(fm.Status) === 'Completed';
/** media-library.js clean: strips one pair of YAML quotes (the hub's status counts). */
export const unquote = (value: unknown): string => stringValue(value ?? '').replace(/^"|"$/gu, '').trim();
/** media-pages.js clean. */
export {clean} from './dashboard-media-core';
export {letterGrade, names} from './dashboard-media-core';
export const fmOf = (row: {frontmatter?: Frontmatter}): Frontmatter => row.frontmatter ?? {};

/* ------------------------------------------------------------ media */

/** `L.MEDIA[input?.medium] ?? L.MEDIA.movie`. */
export const mediaDef = (medium: unknown): MediaDef => (typeof medium === 'string' && Object.hasOwn(MEDIA, medium) ? MEDIA[medium as Medium] : MEDIA.movie);

/** Backlog presets are cumulative; zero and missing estimates are unknown. */
export function backlogLengths(rows: Array<{frontmatter?: Frontmatter}>): {timed: number; total: number; evening: number; weekend: number; weeks: number; long: number} {
    const counts = {timed: 0, total: 0, evening: 0, weekend: 0, weeks: 0, long: 0};
    for (const row of rows) {
        const fm = fmOf(row);
        if (fm.Status !== 'Backlog') continue;
        counts.total++;
        const n = Number(fm['HLTB Main']);
        if (!Number.isFinite(n) || n <= 0) continue;
        counts.timed++;
        if (n <= 5) counts.evening++;
        if (n <= 15) counts.weekend++;
        if (n <= 40) counts.weeks++; else counts.long++;
    }
    return counts;
}

/** Count rows per status (the hub header's segments). */
export const hubRowStatus = (row: {frontmatter?: Frontmatter; status?: unknown}): string =>
    unquote(row.frontmatter?.Status || row.status) || 'No status';

type HubRow = {frontmatter?: Frontmatter; status?: unknown};

/** A requeued movie stays in Queue and also belongs on the Watched shelf. */
export function onHubShelf(row: HubRow, medium: Medium, status: string): boolean {
    return hubRowStatus(row) === status || (medium === 'movie' && status === 'Completed' && isWatched(fmOf(row)));
}

export function statusCounts(rows: HubRow[], medium?: Medium): Map<string, number> {
    const counts = new Map<string, number>();
    for (const row of rows) {
        const status = hubRowStatus(row);
        counts.set(status, (counts.get(status) ?? 0) + 1);
        if (medium === 'movie' && status !== 'Completed' && onHubShelf(row, medium, 'Completed')) {
            counts.set('Completed', (counts.get('Completed') ?? 0) + 1);
        }
    }
    return counts;
}

/* ------------------------------------------------------------ hub (media-hub/view.js) */

/** The hub's add buttons dispatch native Library commands; the template's file name selects the command. */
export const HUB_ADD_COMMANDS: Readonly<Record<string, string>> = {
    'Lens - Add Media': 'add-media', 'Lens - Add TV': 'add-tv', 'Lens - Add Book': 'add-book', 'Lens - Add Game': 'add-game',
    'Lens - Add Movie to Queue': 'add-movie-to-queue', 'Lens - Add Movie to Backlog': 'add-movie-to-backlog',
    // eslint-disable-next-line library/words -- template file name to command id
    'Lens - Add Movie to Index': 'add-movie-to-index', 'Lens - Add Movie to Completed': 'add-movie-to-completed',
};
export function hubAddCommand(path: string): string {
    const filename = path.split('/').pop()?.replace(/\.md$/u, '') ?? '';
    const command = Object.hasOwn(HUB_ADD_COMMANDS, filename) ? HUB_ADD_COMMANDS[filename] : undefined;
    if (!command) throw new Error('Library: unknown hub add command.');
    return command;
}
/** Total titles. Section counts are shown on the ledger. */
export function hubFacts(def: MediaDef, rows: MediaRow[]): string[] {
    // Grouped ("1,284 shows"), and one is one ("1 book").
    return [`${rows.length.toLocaleString()} ${def.noun[rows.length === 1 ? 0 : 1]}`];
}
export {ENGAGED_KEYS, byLastEngaged, engagedAge, lastEngaged, localTime} from './engaged';

/** Per-render activity, never written back to the title or cached index. */
export type ActivityRow = MediaRow & {episodeActivity?: {latest: string; count: number}};
function activityTime(row: ActivityRow): number | null {
    const last = lastEngaged(fmOf(row)), watched = localTime(row.episodeActivity?.latest);
    return watched !== null && (last === null || watched > last) ? watched : last;
}
function episodeProgress(row: ActivityRow) {
    const total = Number(fmOf(row)['Total Episodes']), watched = row.episodeActivity?.count;
    return watched && Number.isSafeInteger(total) && total >= watched ? {watched, total} : undefined;
}

const byQueuePosition = (a: MediaRow, b: MediaRow) => (Number(fmOf(a)['Queue Position']) || 999) - (Number(fmOf(b)['Queue Position']) || 999);
/** What's in motion: shows and games in progress, the book being read (by last engaged), the movie queue in order. */
export function hubNow(def: MediaDef, rows: MediaRow[]): MediaRow[] {
    const inMotion = def.statuses[0];
    if (def.key === 'movie') return rows.filter(row => clean(fmOf(row).Status) === 'Queue').sort(byQueuePosition);
    return rows.filter(row => clean(fmOf(row).Status) === inMotion.status).sort((a, b) => byLastEngaged(a, b, activityTime(a), activityTime(b)));
}
/** Feature scout 5: shows and games with nothing for 30 days wait on a decision. Books and the movie queue keep their rules. */
export function hubSplit(def: MediaDef, rows: MediaRow[], now: number, heldUntil: (path: string) => string): {active: MediaRow[]; waiting: MediaRow[]} {
    const all = hubNow(def, rows);
    if (def.key !== 'tv' && def.key !== 'game') return {active: all, waiting: []};
    const waiting = new Set(all.filter(row => isStalled(fmOf(row), heldUntil(row.file.path), now, activityTime(row))));
    return {active: all.filter(row => !waiting.has(row)), waiting: all.filter(row => waiting.has(row))};
}
export const isActiveHubStatus = (def: MediaDef, status: string): boolean =>
    (def.key === 'tv' || def.key === 'game') && def.statuses[0].status === status;
export function hubStrip(def: MediaDef, rows: MediaRow[], now: number, heldUntil: (path: string) => string, activeOnly = false): {title: string; rows: MediaRow[]} {
    const {active} = hubSplit(def, rows, now, heldUntil);
    return activeOnly || active.length ? {title: hubNowTitle(def), rows: active} : {title: 'Up next', rows: rows.filter(row => clean(fmOf(row).Status) === 'Queue').sort(byQueuePosition)};
}
export const hubNowTitle = (def: MediaDef) => (def.key === 'movie' ? 'Up next' : def.statuses[0].label);
/** Cover progress bar fraction (shows: episodes, books: pages), or null. */
export function hubProgress(def: MediaDef, row: ActivityRow): number | null {
    const f = fmOf(row);
    // An empty bar says nothing, and a finished book is finished whatever its old page count says.
    if (def.key === 'tv') {
        const progress = episodeProgress(row);
        return progress ? progress.watched / progress.total : null;
    }
    if (def.key === 'book' && Number(f.Pages) && Number(f['Current Page']) && stringValue(f.Status) !== 'Completed') {
        const ratio = Number(f['Current Page']) / Number(f.Pages);
        // Cover bars round to whole percentages. Leave the last step for the final page.
        return ratio >= 0.995 && ratio < 1 ? 0.99 : ratio;
    }
    return null;
}
export function hubSub(def: MediaDef, row: ActivityRow): string {
    const f = fmOf(row);
    if (def.key === 'tv') {
        const progress = episodeProgress(row);
        return progress ? `${progress.watched} of ${progress.total}` : '';
    }
    if (def.key === 'movie') return names(f.Director)[0] ?? '';
    if (def.key === 'book') return names(f.Author)[0] ?? '';
    if (def.key === 'game') return platformName(f['Primary Platform']);
    return clean(f['Primary Platform']).replace(/^\[\[|\]\]$/gu, '').split('|').pop() ?? '';
}

/* ------------------------------------------------------------ library lens rows (media-library-lens/view.js) */

export interface PickerItem {key: string; title: string; year: string; meta: string; metaShort: string; cover: string; icon: string; badge: string; badgeTone: string; signals?: PosterSignals;

    thumbKnown?: string; thumb?: () => Promise<string | null>;}
export const statusTone = (def: MediaDef, status: string) => def.statuses.find(entry => entry.status === status)?.tone ?? '';
export function libraryItem(def: MediaDef, row: MediaRow, cover: (file: TFile) => string): PickerItem {
    const f = fmOf(row), status = clean(f.Status), grade = letterGrade(f.Rating);
    const people = names(def.key === 'movie' ? f.Director : def.key === 'tv' ? f.Network : def.key === 'book' ? f.Author : f.Developer);
    const label = def.statuses.find(entry => entry.status === status)?.label ?? status;
    return {key: row.file.path, title: row.title, year: stringValue(row.year || ''), meta: people[0] ?? '', metaShort: people[0] ?? '',
        cover: cover(row.file), icon: def.icon, badge: [label, grade].filter(Boolean).join(' · '), badgeTone: statusTone(def, status), signals: {...posterSignals(f, def.key), word: label}};
}
export type FactValue = string | {text: string; link?: string; url?: string} | FactValue[];
/** The details pane's facts: linked names stay lists of links, empty facts are left out. */
export function libraryFacts(def: MediaDef, row: MediaRow, linked: (value: unknown) => Array<{text: string; link?: string}>, runtimeText: (value: unknown) => string): Array<[string, FactValue]> {
    const f = fmOf(row);
    const facts: Record<Medium, Array<[string, unknown]>> = {
        movie: [['Status', displayStatus(clean(f.Status), 'movie')], ['Grade', letterGrade(f.Rating)], ['Director', linked(f.Director)], ['Runtime', runtimeText(f.Runtime)], ['Watched', displayDate(f['Date Completed'], false)]],
        tv: [['Status', displayStatus(clean(f.Status))], ['Network', linked(f.Network)], ['Seasons', f['Total Seasons']], ['Episodes', f['Total Episodes']]],
        book: [['Status', displayStatus(clean(f.Status))], ['Author', linked(f.Author)], ['Pages', f.Pages], ['Finished', displayDate(f['Date Completed'], false)]],
        game: [['Status', displayStatus(clean(f.Status))], ['Platform', linked(f['Primary Platform'])], ['Developer', linked(f.Developer)], ['Hours', f['Hours Played']]],
    };
    return facts[def.key].map(([label, value]): [string, FactValue] => [label, Array.isArray(value) ? value as FactValue[] : clean(value)])
        .filter(([, value]) => (Array.isArray(value) ? value.length : value));
}
export const LENS_EXAMPLES: Record<Medium, string> = {movie: 'director:"martin scorsese" -is:watched', tv: 'network:hbo status:watching', book: 'author:"Joan Didion"', game: 'status:backlog'};
export const libraryPlaceholder = (def: MediaDef, count: number) => `Filter ${count} ${def.noun[1]} — try ${LENS_EXAMPLES[def.key]}`;

/* ------------------------------------------------------------ media-lens widget rows (media-lens/view.js) */

// The widget keeps its own membership, which differs from rowsFor: movies anywhere under the folder, games with or without a status.
export interface LensWidgetMedium {folder: string; icon: string; noun: [string, string]; sheet: string; rows(files: Array<{file: TFile; fm: Frontmatter}>): MediaRow[];}
const bareTitle = (file: TFile, fm: Frontmatter) => stringValue(fm.Title ?? file.basename).replace(/\s*\(\d{4}\)\s*$/u, '');
export const LENS_MEDIA: Record<Medium, LensWidgetMedium> = {
    movie: {folder: 'Library/Movies/', icon: 'film', noun: MEDIA_NOUNS.movie, sheet: 'movie-add:local',
        rows: files => files.filter(({fm}) => stringValue(fm.Type ?? '').toLowerCase() === 'movie' || fm.tmdb_id)
            .map(({file, fm}) => ({file, frontmatter: fm, title: bareTitle(file, fm), year: fm.Year ?? '', status: fm.Status, genres: schemaNames(fm.Genres)}))},
    tv: {folder: 'Library/TV/', icon: 'tv', noun: MEDIA_NOUNS.tv, sheet: 'tv-add:local',
        rows: files => files.filter(({file, fm}) => !/^Library\/TV\/Playlists\//iu.test(file.path) && (fm.Series === true || stringValue(fm.Series).toLowerCase() === 'true') && fm.Season === undefined && fm.Episode === undefined)
            .map(({file, fm}) => ({file, frontmatter: fm, title: bareTitle(file, fm), year: stringValue(fm['First Aired'] ?? '').slice(0, 4)}))},
    book: {folder: 'Library/Books/', icon: 'book-open', noun: MEDIA_NOUNS.book, sheet: 'book-add:local',
        rows: files => files.filter(({fm}) => stringValue(fm.Type ?? '').toLowerCase() === 'book')
            .map(({file, fm}) => ({file, frontmatter: fm, title: stringValue(fm.Title ?? file.basename), year: stringValue(fm['Publish Year'] ?? '').slice(0, 4)}))},
    game: {folder: 'Library/Video Games/', icon: 'gamepad-2', noun: MEDIA_NOUNS.game, sheet: 'game-add:local',
        rows: files => files.filter(({file, fm}) => file.parent?.path === 'Library/Video Games' && stringValue(fm.Type ?? 'game').toLowerCase() === 'game')
            .map(({file, fm}) => ({file, frontmatter: fm, title: bareTitle(file, fm), year: stringValue(fm['Release Year'] ?? '').slice(0, 4)}))},
};
export function lensWidgetCover(app: App, row: MediaRow, _movie: boolean): string {
    const fm = fmOf(row), images = createImages(app);
    for (const raw of [fm.display_cover, fm.Cover, fm.poster_url, fm.Image, fm.image]) {
        const src = images.display(raw, 'card', row.file.path);
        if (src) return src;
    }
    return '';
}

/* ------------------------------------------------------------ Bases (media-library.js) */

// Match the search fields of the four library schemas. Bases searches stored strings,
// so link aliases, accent folding and Movie title year suffixes can differ from Library.
const searchProperties: Record<Medium, string[]> = {
    movie: ['Director', 'Starring'], tv: ['Created By', 'Network'], book: ['Author'], game: ['Franchise', 'Developer'],
};
const containsText = (ref: string, text: string) =>
    `if(${ref} != null, ${ref}.toString().lower().contains(${quote(text.toLowerCase())}), false)`;

/** Translate a lens into Bases filters; `canonical(key, value)` maps a typed value ("queue") to the stored one ("Queue"). */
export function lensFilters(medium: Medium, lens: Lens, canonical: (key: string, value: string | boolean) => string | boolean = (_, value) => value,
    folder?: string | null): {filters: BaseFilter[]; unsupported: string[]} {
    const def = MEDIA[medium].base;
    const filters: BaseFilter[] = folder === undefined ? [...def.scope] : folder === null ? ['file.path == ""'] : scopedBaseFilters(medium, folder);
    const unsupported: string[] = [];
    for (const token of lens.tokens ?? []) {
        const field = Object.hasOwn(def.fields, token.key) ? def.fields[token.key] : undefined;
        const label = `${token.negate ? '-' : ''}${token.key}`;
        if (!field) { unsupported.push(label); continue; }
        // An explicit false reverses the flag once, and a leading minus reverses it again.
        const negate = (field.kind === 'flag' || field.kind === 'bool') && token.values?.[0] === false ? !token.negate : token.negate;
        const not = (expr: string) => (negate ? `!(${expr})` : expr);
        const any = (exprs: string[]): BaseFilter => (exprs.length === 1 ? not(exprs[0]) : token.negate ? `!(${exprs.join(' || ')})` : {or: exprs});
        if (field.kind === 'flag') { filters.push(not(field.expr ?? '')); continue; }
        const ref = folder && field.prop === 'Status' ? firstProperty(['Status', 'status']) : accessor(field.prop ?? '');
        const values = token.values ?? [];
        if (field.kind === 'bool') { filters.push(negate ? `${ref} != true` : `${ref} == true`); continue; }
        if (field.kind === 'enum' && token.op === 'is') { filters.push(any(values.map(value => `${ref} == ${quote(canonical(token.key, value))}`))); continue; }
        if (field.kind === 'text' && token.op === 'is') { filters.push(any(values.map(value => containsText(ref, stringValue(value))))); continue; }
        if (field.kind === 'decade' && token.op === 'is') { filters.push(any(values.map(value => { const start = Number(stringValue(value).slice(0, 4)); return `${ref} >= ${start} && ${ref} < ${start + 10}`; }))); continue; }
        const positive = field.positive ? `${ref} > 0 && ` : '';
        const numeric = field.kind === 'number' || field.kind === 'decade';
        if (numeric && token.op === 'range') { filters.push(not(`${positive}${ref} >= ${token.min} && ${ref} <= ${token.max}`)); continue; }
        if (numeric && /^[<>]=?$/u.test(token.op)) { filters.push(not(`${positive}${ref} ${token.op} ${token.value}`)); continue; }
        if (numeric && token.op === '=') { filters.push(not(`${positive}${ref} == ${token.value}`)); continue; }
        unsupported.push(label);
    }
    // Each word can match a different field. Keep the folder and token constraints outside the OR groups.
    const title = `if(${medium === 'movie' ? 'note.Title != null' : 'note.Title'}, note.Title.toString(), file.basename)`;
    for (const word of (lens.text || '').split(/\s+/u).filter(Boolean)) {
        filters.push({or: [`${title}.lower().contains(${quote(word.toLowerCase())})`,
            ...searchProperties[medium].map(prop => containsText(accessor(prop), word))]});
    }
    return {filters, unsupported};
}
/** A ```base block for a lens: cards (posters) or a table, sorted and limited like the lens. */
export function lensToBase(medium: Medium, lens: Lens, {name = 'Lens', layout = 'cards', limit = 24, canonical, folder}: {name?: string; layout?: string; limit?: number; canonical?: (key: string, value: string | boolean) => string | boolean; folder?: string | null} = {}): {text: string; unsupported: string[]} {
    const def = MEDIA[medium].base;
    const {filters, unsupported} = lensFilters(medium, lens, canonical, folder);
    const [sortProp, direction] = def.sorts[lens.sort ?? ''] ?? def.sorts[''];
    const dir = lens.direction ? lens.direction.toUpperCase() : direction;

    const posters = layout === 'table' ? [] : ['  - type: library-posters', `    name: ${quote(name)}`, '    sort:', `      - property: ${sortProp}`, `        direction: ${dir}`, `    limit: ${limit}`];
    const lines = ['```base', 'filters:', '  and:', ...filters.map(filter => yamlFilter(filter, 4)), 'views:', ...posters,
        `  - type: ${layout === 'table' ? 'table' : 'cards'}`, `    name: ${quote(layout === 'table' ? name : name + ' · Cards')}`, '    order:', ...def.order.map(prop => `      - ${prop}`),
        '    sort:', `      - property: ${sortProp}`, `        direction: ${dir}`, `    limit: ${limit}`];
    if (layout !== 'table') lines.push('    image: note.Cover', '    imageAspectRatio: 1.5', '    imageFit: contain', '    cardSize: 150');
    lines.push('```');
    return {text: lines.join('\n'), unsupported};
}

export function lensToWidget(medium: Medium, lensText: string, {name = '', layout = 'posters', limit = 12, sort = '', direction = ''}: {name?: string; layout?: string; limit?: number; sort?: string; direction?: string} = {}): string {
    const args: Record<string, unknown> = {medium, lens: lensText, title: name || undefined, layout, limit, sort: sort || undefined, direction: direction || undefined};
    const json = JSON.stringify(Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined && value !== '')));
    return `\`\`\`library\nview media-lens ${json}\n\`\`\``;
}
