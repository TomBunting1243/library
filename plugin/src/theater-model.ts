import type {App, TFile} from 'obsidian';
import {isTrackingPath} from './tracking-fence';
import {validComponent, privateMediaPath} from './media-folders';

export const THEATER_ROOT = 'Areas/Places/Movie Theaters/';
export function safeTheaterPath(path: string): boolean {
    return path.endsWith('.md') && !/[#[\]^]/u.test(path) && !privateMediaPath(path) && !isTrackingPath(path) && path.split('/').every(validComponent);
}
export function theaterMarker(fm?: Record<string, unknown>): boolean {
    const types = Object.entries(fm ?? {}).filter(([key]) => key.toLowerCase() === 'type');
    return !fm?.jack_preview_of && types.length === 1 && typeof types[0][1] === 'string' && /^movie[ -]theater$/iu.test(types[0][1].trim());
}
// A newly verified note may reach its parent sheet before the metadata index catches up.
const pending = new WeakMap<TFile, string>();
const revision = (file: TFile) => JSON.stringify([file.path, file.stat.mtime, file.stat.size]);
export function rememberVerifiedTheater(file: TFile): void {pending.set(file, revision(file));}
export function isTheaterFile(app: App, file: TFile): boolean {
    if (!safeTheaterPath(file.path)) return false;
    const fm = app.metadataCache.getFileCache(file)?.frontmatter;
    if (fm) {pending.delete(file); return theaterMarker(fm);}
    return pending.has(file) && pending.get(file) === revision(file);
}
export const isTheaterMovie = (path: string): boolean => path.startsWith('Library/Movies/') && !path.startsWith('Library/Movies/Playlists/') && path !== 'Library/Movies/RESUME_SESSION.md' && path !== 'Library/Movies/Movies.md';
export interface TheaterMovie {path: string; title: string; frontmatter: Record<string, unknown>; content: string}
export interface TheaterFilm {path: string; title: string; latest: string; visits: number}
/** The note's history tables, parsed once: a page keeps these rows, never the note's text. */
export interface TheaterHistoryRow {date: string; theater: string}
export interface TheaterRecord extends Omit<TheaterMovie, 'content'> {rows: TheaterHistoryRow[]; hasHistory: boolean}
const values = (raw: unknown): string[] => (Array.isArray(raw) ? raw : [raw]).filter((v): v is string => typeof v === 'string');
const date = (raw: unknown): string => {const value = raw instanceof Date ? raw.toISOString().slice(0, 10) : typeof raw === 'string' ? raw : ''; const parsed = new Date(value + 'T12:00:00Z'); return /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value ? value : '';};
function matches(raw: unknown, path: string): boolean {
    const target = path.replace(/\.md$/u, ''), name = target.split('/').pop();
    return values(raw).some(value => {const link = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/u.exec(value.trim()); if (!link) return false; const identity = link[1].replace(/\.md$/u, ''); return identity === target || identity === name;});
}
/** Preserve wikilink aliases and escaped pipes while finding Markdown table cells. */
function cells(line: string): string[] {
    const parts: string[] = []; let value = '', linked = false, escaped = false;
    for (let i = 1; i < line.trim().length - 1; i++) {
        const c = line.trim()[i];
        if (escaped) {value += c; escaped = false; continue;}
        if (c === '\\') {escaped = true; continue;}
        if (c === '[' && line.trim()[i + 1] === '[') linked = true;
        if (c === ']' && line.trim()[i + 1] === ']') linked = false;
        if (c === '|' && !linked) {parts.push(value.trim()); value = '';} else value += c;
    }
    parts.push(value.trim()); return parts;
}
/** Date and theater of every row in the note's Completion History and Rewatches tables. */
export function theaterRecord(movie: TheaterMovie): TheaterRecord {
    const rows: TheaterHistoryRow[] = []; let hasHistory = false;
    for (const table of movie.content.matchAll(/^#{2,3} (?:Completion History|Rewatches)[ \t]*\r?\n\s*\n?((?:\|[^\n]*\|[ \t]*\r?\n?)+)/gmu)) {
        const lines = table[1].trim().split(/\r?\n/u).map(cells), headers = lines[0].map(h => h.toLowerCase()), d = headers.indexOf('date'), t = headers.indexOf('theater');
        if (lines.slice(2).some(row => row.some(value => value.trim()))) hasHistory = true;
        for (const row of lines.slice(2)) {if (!row[d]) continue; hasHistory = true; const when = date(row[d]); if (when && t >= 0) rows.push({date: when, theater: row[t]});}
    }
    return {path: movie.path, title: movie.title, frontmatter: movie.frontmatter, rows, hasHistory};
}
export function theaterFilms(movies: readonly (TheaterMovie | TheaterRecord)[], theater: string, resolve?: (value: string, source: string) => string | null): TheaterFilm[] {
    return movies.flatMap(input => {
        const movie = 'rows' in input ? input : theaterRecord(input), dates: string[] = [];
        const atTheater = (raw: unknown): boolean => resolve ? values(raw).some(value => resolve(value, movie.path) === theater) : matches(raw, theater);
        for (const row of movie.rows) if (atTheater(row.theater)) dates.push(row.date);
        // Date Completed moves on rewatch, Theater does not. Once rows exist they are the only event authority.
        // A dates-only Rewatches list has no place attribution; never manufacture an event from its latest date.
        if (!movie.hasHistory && !values(movie.frontmatter.Rewatches).length && !(Number(movie.frontmatter.TimesCompleted) > 1) && atTheater(movie.frontmatter.Theater)) {const when = date(movie.frontmatter['Date Completed']); if (when) dates.push(when);}
        return dates.length ? [{path: movie.path, title: movie.title, latest: dates.sort().at(-1)!, visits: dates.length}] : [];
    }).sort((a, b) => b.latest.localeCompare(a.latest) || a.path.localeCompare(b.path));
}
