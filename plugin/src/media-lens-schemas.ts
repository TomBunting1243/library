import {canonicalGoogleBooksIdFromUrl} from './book-provider-identities';
export {hasGoogleBooksLinkEvidence} from './book-provider-identities';
import * as DefaultLens from './lens';
import {movieViewCount} from './watch-dates';
import {resolveProperty} from './props';
import {stringValue} from './lens';
import type {Lens, LensToken, Schema} from './lens';
export type Medium = 'movie' | 'tv' | 'book' | 'game';
type LensEngine = Pick<typeof DefaultLens, 'defineSchema' | 'decadeOf' | 'minutes'>;
/** Flexible boundary shapes accepted by the existing vault schemas. Values remain uncoerced. */
export interface LibrarySchemaRow { frontmatter?: Record<string, unknown>; file?: {basename: string; stat?: {ctime: number}}; title?: string; year?: unknown; status?: unknown; genres?: string[]; playlists?: string[]; director?: unknown; }
export interface TmdbRow {title?: string; original_title?: string; name?: string; original_name?: string; genre_ids?: number[]; genres?: Array<{id: number}>; release_date?: string; first_air_date?: string; vote_count?: number; vote_average?: number; runtime?: number; original_language?: string; popularity?: number; origin_country?: string[]; existingMatch?: {status?: unknown; frontmatter?: Record<string, unknown>}; existingStatus?: string; coming_date?: string; }
export interface BookSearchRow {title?: string; subtitle?: string; authors?: string[]; author?: string; categories?: string[]; publisher?: string; publishYear?: unknown; publishedDate?: unknown; pages?: unknown; existingStatus?: string; isbn?: string; }
export interface IgdbRow {name?: string; first_release_date?: number; genres?: Array<{name: string}>; platforms?: Array<{name: string; abbreviation?: string}>; category?: number; game_type?: number; total_rating_count?: number; total_rating?: number; existingStatus?: string; coming_date?: string; }
export interface MediaLink {source: string; medium: string; id: string;}
export interface BulkEntry {title: string; year: number | null; link: MediaLink | null; line: string;}
export const GRADES = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"];
export const validGrade = (value: unknown): string => {const grade = typeof value === 'string' ? value.trim() : ''; return GRADES.includes(grade) ? grade : '';};
export const numericRating = (value: unknown): boolean => typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && /^\s*\d+(?:\.\d+)?\s*$/u.test(value);
export const STATUS_ORDER = ["Queue", "Backlog", "Index", "Completed"];

/** "[[Areas/Film/People/Michael Mann|Michael Mann]]", ["[[…|A]]", "B"], "A, B" → ["Michael Mann"] / ["A", "B"]. */
export function names(value: unknown, { target = false } = {}) {
    const list = Array.isArray(value) ? value : stringValue(value ?? "").split(/,(?![^[]*\]\])/u);
    return list
        .map((entry) => stringValue(entry ?? "").trim())
        .map((entry) => {
            const link = entry.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/u);
            if (!link) return entry;
            // target: the linked note's name ("PC"), not its alias ("Steam Deck").
            return (target ? (link[1].split("/").pop() ?? "") : (link[2] || (link[1].split("/").pop() ?? ""))).trim();
        })
        .filter((entry) => entry && entry.toUpperCase() !== "N/A");
}

export function percent(value: unknown): number | null {
    const raw: unknown = Array.isArray(value) && value.length === 1 ? value[0] : value;
    const score = typeof raw === "number" ? raw : typeof raw === "string" ?
        Number(/^(\d+(?:\.\d+)?)\s*%?$/u.exec(raw.trim())?.[1]) : NaN;
    return score >= 0 && score <= 100 ? score : null;
}

export function yearOf(value: unknown): number | null {
    const number = Number(stringValue(value ?? "").slice(0, 4));
    return Number.isFinite(number) && number > 1800 ? number : null;
}

export function truthy(value: unknown): boolean {
    if (Array.isArray(value)) return value.length > 0;
    return value === true || /^(true|yes|1)$/iu.test(stringValue(value ?? ""));
}

const LANGUAGES: Record<string, string> = { en: "English", fr: "French", ja: "Japanese", ko: "Korean", es: "Spanish", it: "Italian", de: "German", zh: "Chinese", cn: "Cantonese", hi: "Hindi", sv: "Swedish", da: "Danish", ru: "Russian", pt: "Portuguese", no: "Norwegian", fa: "Persian", pl: "Polish", tr: "Turkish", th: "Thai", nl: "Dutch" };

/* ------------------------------------------------------------ library */

/** Scoped Movie Add preserves the original rating spelling. Keep raw display and grade filtering distinct. */
const movieAddRating = (fm: Record<string, unknown>): unknown => resolveProperty(fm, 'Rating').value;

export function movieLibrarySchema(Lens: LensEngine = DefaultLens,
    ratingOf: (fm: Record<string, unknown>) => unknown = fm => fm.Rating): Schema<LibrarySchemaRow> {
    const fm = (row: LibrarySchemaRow) => row.frontmatter || {};
    return Lens.defineSchema<LibrarySchemaRow>({
        fields: {
            status: { label: "Status", type: "enum", get: (row) => row.status || fm(row).Status, order: (a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b) },
            genre: { label: "Genre", type: "multi", aliases: ["genres"], get: (row) => (row.genres?.length ? row.genres : names(fm(row).Genres)) },
            director: { label: "Director", type: "multi", aliases: ["dir", "by"], get: (row) => names(fm(row).Director ?? row.director) },
            cast: { label: "Cast", type: "multi", aliases: ["starring", "actor", "with"], get: (row) => names(fm(row).Starring) },
            decade: { label: "Decade", type: "enum", get: (row) => Lens.decadeOf(row.year || fm(row).Year), order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            year: { label: "Year", type: "number", get: (row) => yearOf(row.year || fm(row).Year || fm(row)["Release Date"]) },
            runtime: {
                label: "Runtime", type: "number", unit: "min",
                get: (row) => Lens.minutes(fm(row).Runtime),
                format: (value) => `${stringValue(value)}m`,
                presets: [{ label: "Under 100 minutes", token: "runtime:<100" }, { label: "Under 2 hours", token: "runtime:<120" }, { label: "Over 2½ hours", token: "runtime:>150" }]
            },
            grade: { label: "Grade", type: "enum", aliases: ["rating", "rated"], get: (row) => { const grade = stringValue(ratingOf(fm(row)) ?? "").trim(); return GRADES.includes(grade) ? grade : ""; }, order: (a, b) => GRADES.indexOf(a) - GRADES.indexOf(b) },
            rt: { label: "Rotten Tomatoes", type: "number", aliases: ["tomatometer"], get: (row) => percent(fm(row)["Rotten Tomatoes"]), format: (value) => `${stringValue(value)}%`, presets: [{ label: "Rotten Tomatoes 90%+", token: "rt:>=90" }] },
            playlist: { label: "Playlist", type: "multi", aliases: ["list"], get: (row) => names(row.playlists?.length ? row.playlists : fm(row).Playlists) },
            // Historical note fields still resolve in saved lenses.
            download: { label: "Download", type: "enum", suggest: false, get: (row) => stringValue(fm(row).download_status ?? "").trim() },
            favorite: { label: "Favourite", type: "bool", icon: "heart", aliases: ["fav", "favourite"], get: (row) => truthy(fm(row).Favorite) },
            plex: { label: "On Plex (imported)", type: "bool", icon: "play", suggest: false, get: (row) => truthy(fm(row).plex_in_library) },
            watched: { label: "Watched", type: "bool", icon: "eye", aliases: ["seen"], get: (row) => movieViewCount(fm(row)) > 0 || (fm(row).Status == null && row.status === "Completed") },
            oscar: { label: "Oscar winner", type: "bool", icon: "award", aliases: ["oscars"], get: (row) => truthy(fm(row)["Academy Award Wins"]) }
        },
        text: [(row) => row.title, (row) => names(fm(row).Director ?? row.director), (row) => names(fm(row).Starring)],
        sorts: [
            { key: "", label: "Recently added", get: (row) => stringValue(fm(row)["Date Added"] ?? row.file?.stat?.ctime ?? ""), direction: "desc" },
            { key: "title", label: "Title", get: (row) => row.title },
            { key: "year", label: "Year", get: (row) => yearOf(row.year || fm(row).Year || fm(row)["Release Date"]), direction: "desc" },
            { key: "grade", label: "Grade", get: (row) => { const index = GRADES.indexOf(stringValue(ratingOf(fm(row)) ?? "").trim()); return index < 0 ? null : index; } },
            { key: "rt", label: "Rotten Tomatoes", get: (row) => percent(fm(row)["Rotten Tomatoes"]), direction: "desc" },
            { key: "runtime", label: "Runtime", get: (row) => Lens.minutes(fm(row).Runtime) },
        ],
        groups: [
            { key: "status", label: "Status", get: (row) => row.status || fm(row).Status || "No status", order: (a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b) },
            { key: "decade", label: "Decade", get: (row) => Lens.decadeOf(row.year || fm(row).Year) || "Undated", order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            { key: "genre", label: "Genre", get: (row) => (row.genres?.length ? row.genres : names(fm(row).Genres))[0] || "Other", order: (a, b) => a.localeCompare(b) },
            { key: "director", label: "Director", get: (row) => names(fm(row).Director ?? row.director)[0] || "Unknown", order: (a, b) => a.localeCompare(b) }
        ]
    });
}

/* ------------------------------------------------------------ TMDB */

export function movieTmdbSchema(Lens: LensEngine = DefaultLens, genreMap: Record<string, string> = {}, extras: {sorts?: import('./lens').Sort<TmdbRow>[]; groups?: import('./lens').Group<TmdbRow>[]} = {}): Schema<TmdbRow> {
    const genreNames = (row: TmdbRow) => (row.genre_ids || (row.genres || []).map((genre) => genre.id)).map((id) => genreMap[stringValue(id)]).filter(Boolean);
    const libraryStatus = (row: TmdbRow) => row.existingMatch?.status || row.existingMatch?.frontmatter?.Status || "";
    return Lens.defineSchema<TmdbRow>({
        fields: {
            genre: { label: "Genre", type: "multi", aliases: ["genres"], get: genreNames },
            decade: { label: "Decade", type: "enum", get: (row) => Lens.decadeOf(row.release_date), order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            year: { label: "Year", type: "number", get: (row) => yearOf(row.release_date) },
            rating: { label: "TMDB rating", type: "number", aliases: ["score", "tmdb"], get: (row) => (Number(row.vote_count) >= 25 ? Number(row.vote_average) : null), format: (value) => Number(value).toFixed(1), presets: [{ label: "Rated 7+", token: "rating:>=7" }, { label: "Rated 8+", token: "rating:>=8" }] },
            runtime: { label: "Runtime", type: "number", get: (row) => (row.runtime ? Number(row.runtime) : null), format: (value) => `${stringValue(value)}m`, presets: [{ label: "Under 2 hours", token: "runtime:<120" }] },
            language: { label: "Language", type: "enum", aliases: ["lang"], get: (row) => LANGUAGES[row.original_language ?? ""] || stringValue(row.original_language || "").toUpperCase() },
            library: { label: "In library", type: "enum", aliases: ["status"], get: libraryStatus, order: (a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b) },
            new: { label: "Not in library", type: "bool", icon: "sparkles", aliases: ["missing"], get: (row) => !row.existingMatch }
        },
        text: [(row) => row.title, (row) => row.original_title],
        sorts: [
            ...(extras.sorts || []),
            { key: "", label: "Relevance", get: null },
            { key: "popularity", label: "Popularity", get: (row) => Number(row.popularity) || null, direction: "desc" },
            { key: "rating", label: "TMDB rating", get: (row) => (Number(row.vote_count) >= 25 ? Number(row.vote_average) : null), direction: "desc" },
            { key: "year", label: "Year", get: (row) => yearOf(row.release_date), direction: "desc" },
            { key: "title", label: "Title", get: (row) => row.title }
        ],
        groups: [
            ...(extras.groups || []),
            { key: "decade", label: "Decade", get: (row) => Lens.decadeOf(row.release_date) || "Undated", order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            { key: "library", label: "Library", get: (row) => libraryStatus(row) || "Not in library", order: (a, b) => (STATUS_ORDER.indexOf(a) + 1 || 9) - (STATUS_ORDER.indexOf(b) + 1 || 9) }
        ]
    });
}

/* ------------------------------------------------------------ TV */

export const TV_STATUS_ORDER = ["Watching", "Queue", "Backlog", "Index", "Completed"];

export function tvLibrarySchema(Lens: LensEngine = DefaultLens): Schema<LibrarySchemaRow> {
    const fm = (row: LibrarySchemaRow) => row.frontmatter || {};
    const airedYear = (row: LibrarySchemaRow) => yearOf(fm(row)["First Aired"]) ?? yearOf(fm(row)["First Air Date"]) ?? yearOf(fm(row).Year) ?? yearOf(row.year);
    return Lens.defineSchema<LibrarySchemaRow>({
        fields: {
            status: { label: "Status", type: "enum", get: (row) => stringValue(fm(row).Status || "").trim(), order: (a, b) => TV_STATUS_ORDER.indexOf(a) - TV_STATUS_ORDER.indexOf(b) },
            playlist: { label: "Playlist", type: "multi", aliases: ["list"], get: (row) => row.playlists ?? [] },
            genre: { label: "Genre", type: "multi", aliases: ["genres"], get: (row) => names(fm(row).Genres) },
            network: { label: "Network", type: "enum", aliases: ["net", "channel"], get: (row) => names(fm(row).Network)[0] || "" },
            creator: { label: "Created by", type: "multi", aliases: ["by", "created"], get: (row) => names(fm(row)["Created By"]) },
            decade: { label: "Decade", type: "enum", get: (row) => Lens.decadeOf(airedYear(row)), order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            year: { label: "Year", type: "number", get: airedYear },
            airing: { label: "Airing", type: "enum", aliases: ["airing"], get: (row) => stringValue(fm(row)["Airing Status"] || "").trim() },
            seasons: { label: "Seasons", type: "number", get: (row) => Number(fm(row)["Total Seasons"]) || null, presets: [{ label: "Miniseries", token: "seasons:1" }, { label: "Five seasons or fewer", token: "seasons:<=5" }] },
            grade: { label: "Grade", type: "enum", aliases: ["rating"], get: (row) => { const grade = stringValue(fm(row).Rating ?? "").trim(); return GRADES.includes(grade) ? grade : ""; }, order: (a, b) => GRADES.indexOf(a) - GRADES.indexOf(b) },
            favorite: { label: "Favourite", type: "bool", icon: "heart", aliases: ["fav", "favourite"], get: (row) => truthy(fm(row).Favorite) },
            // Match old saved lenses over imported watch facts without advertising service filters.
            plex: { label: "On Plex (imported)", type: "bool", icon: "play", suggest: false, get: (row) => truthy(fm(row).plex_in_library) },
            caughtup: { label: "Caught up (imported)", type: "bool", icon: "check-check", aliases: ["current"], suggest: false, get: (row) => truthy(fm(row).plex_caught_up) },
            started: { label: "Started (imported)", type: "bool", icon: "play-circle", suggest: false, get: (row) => Number(fm(row).plex_episode_watched || 0) > 0 }
        },
        text: [(row) => fm(row).Title || row.file?.basename, (row) => names(fm(row)["Created By"]), (row) => fm(row).Network],
        sorts: [
            { key: "", label: "Recently added", get: (row) => stringValue(fm(row)["Date Added"] || ""), direction: "desc" },
            { key: "watched", label: "Last watched (imported)", suggest: false, get: (row) => stringValue(fm(row).plex_last_watched || ""), direction: "desc" },
            { key: "title", label: "Title", get: (row) => stringValue(fm(row).Title || row.file?.basename || "") },
            { key: "year", label: "First aired", get: airedYear, direction: "desc" },
            { key: "seasons", label: "Seasons", get: (row) => Number(fm(row)["Total Seasons"]) || null, direction: "desc" }
        ],
        groups: [
            { key: "status", label: "Status", get: (row) => stringValue(fm(row).Status || "") || "No status", order: (a, b) => TV_STATUS_ORDER.indexOf(a) - TV_STATUS_ORDER.indexOf(b) },
            { key: "network", label: "Network", get: (row) => names(fm(row).Network)[0] || "Unknown", order: (a, b) => a.localeCompare(b) },
            { key: "decade", label: "Decade", get: (row) => Lens.decadeOf(airedYear(row)) || "Undated", order: (a, b) => stringValue(b).localeCompare(stringValue(a)) }
        ]
    });
}

export function tvTmdbSchema(Lens: LensEngine = DefaultLens, genreMap: Record<string, string> = {}, extras: {sorts?: import('./lens').Sort<TmdbRow>[]; groups?: import('./lens').Group<TmdbRow>[]} = {}): Schema<TmdbRow> {
    const genreNames = (row: TmdbRow) => (row.genre_ids || []).map((id) => genreMap[stringValue(id)]).filter(Boolean);
    const libraryStatus = (row: TmdbRow) => row.existingStatus || "";
    return Lens.defineSchema<TmdbRow>({
        fields: {
            genre: { label: "Genre", type: "multi", aliases: ["genres"], get: genreNames },
            decade: { label: "Decade", type: "enum", get: (row) => Lens.decadeOf(row.first_air_date), order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            year: { label: "Year", type: "number", get: (row) => yearOf(row.first_air_date) },
            rating: { label: "TMDB rating", type: "number", aliases: ["score"], get: (row) => (Number(row.vote_count) >= 25 ? Number(row.vote_average) : null), format: (value) => Number(value).toFixed(1), presets: [{ label: "Rated 8+", token: "rating:>=8" }] },
            language: { label: "Language", type: "enum", aliases: ["lang"], get: (row) => LANGUAGES[row.original_language ?? ""] || stringValue(row.original_language || "").toUpperCase() },
            country: { label: "Country", type: "enum", get: (row) => (row.origin_country || [])[0] || "" },
            library: { label: "In library", type: "enum", aliases: ["status"], get: libraryStatus, order: (a, b) => TV_STATUS_ORDER.indexOf(a) - TV_STATUS_ORDER.indexOf(b) },
            new: { label: "Not in library", type: "bool", icon: "sparkles", get: (row) => !row.existingStatus }
        },
        text: [(row) => row.name, (row) => row.original_name],
        sorts: [
            ...(extras.sorts || []),
            { key: "", label: "Relevance", get: null },
            { key: "popularity", label: "Popularity", get: (row) => Number(row.popularity) || null, direction: "desc" },
            { key: "rating", label: "TMDB rating", get: (row) => (Number(row.vote_count) >= 25 ? Number(row.vote_average) : null), direction: "desc" },
            { key: "year", label: "First aired", get: (row) => yearOf(row.first_air_date), direction: "desc" },
            { key: "title", label: "Title", get: (row) => row.name }
        ],
        groups: [
            ...(extras.groups || []),
            { key: "decade", label: "Decade", get: (row) => Lens.decadeOf(row.first_air_date) || "Undated", order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            { key: "library", label: "Library", get: (row) => libraryStatus(row) || "Not in library" }
        ]
    });
}

/* ------------------------------------------------------------ books */

export const BOOK_STATUS_ORDER = ["Reading", "Queue", "Backlog", "Wishlist", "Index", "Completed"];

export function bookLibrarySchema(Lens: LensEngine = DefaultLens): Schema<LibrarySchemaRow> {
    const fm = (row: LibrarySchemaRow) => row.frontmatter || {};
    const authors = (row: LibrarySchemaRow) => names(fm(row).Author ?? fm(row).Authors);
    const status = (row: LibrarySchemaRow) => stringValue(fm(row).Status || "").replace(/[*"]/g, "").split("·")[0].trim();
    return Lens.defineSchema<LibrarySchemaRow>({
        fields: {
            status: { label: "Status", type: "enum", get: status, order: (a, b) => BOOK_STATUS_ORDER.indexOf(a) - BOOK_STATUS_ORDER.indexOf(b) },
            grade: { label: "Grade", type: "enum", get: row => validGrade(fm(row).Rating), order: (a, b) => GRADES.indexOf(a) - GRADES.indexOf(b) },
            author: { label: "Author", type: "multi", aliases: ["by", "writer"], get: authors },
            genre: { label: "Genre", type: "multi", aliases: ["genres", "category"], get: (row) => names(fm(row).Genres ?? fm(row).Categories) },
            decade: { label: "Decade", type: "enum", get: (row) => Lens.decadeOf(fm(row)["Publish Year"] || fm(row)["Release Date"]), order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            year: { label: "Year", type: "number", get: (row) => yearOf(fm(row)["Publish Year"] || fm(row)["Release Date"]) },
            pages: { label: "Pages", type: "number", get: (row) => Number(fm(row).Pages) || null, presets: [{ label: "Under 300 pages", token: "pages:<300" }, { label: "Doorstoppers", token: "pages:>600" }] },
            playlist: { label: "Playlist", type: "multi", aliases: ["list"], get: (row) => names(fm(row).Playlists) },
            favorite: { label: "Favourite", type: "bool", icon: "heart", aliases: ["fav", "favourite"], get: (row) => truthy(fm(row).Favorite) },
            reviewed: { label: "Reviewed", type: "bool", icon: "pen-line", get: (row) => truthy(fm(row).Reviewed) },
            highlights: { label: "Readwise", type: "bool", icon: "highlighter", aliases: ["readwise"], get: (row) => stringValue(fm(row)["Readwise Sync Status"] || "") === "mapped" },
            started: { label: "In progress", type: "bool", icon: "book-open", get: (row) => Number(fm(row).Progress || fm(row)["Current Page"] || 0) > 0 && status(row) !== "Completed" }
        },
        text: [(row) => fm(row).Title || row.file?.basename, authors],
        sorts: [
            { key: "", label: "Recently added", get: (row) => stringValue(fm(row)["Date Added"] || ""), direction: "desc" },
            { key: "title", label: "Title", get: (row) => stringValue(fm(row).Title || row.file?.basename || "") },
            { key: "author", label: "Author", get: (row) => authors(row)[0] || "" },
            { key: "year", label: "Year", get: (row) => yearOf(fm(row)["Publish Year"] || fm(row)["Release Date"]), direction: "desc" },
            { key: "pages", label: "Pages", get: (row) => Number(fm(row).Pages) || null }
        ],
        groups: [
            { key: "status", label: "Status", get: (row) => status(row) || "No status", order: (a, b) => BOOK_STATUS_ORDER.indexOf(a) - BOOK_STATUS_ORDER.indexOf(b) },
            { key: "author", label: "Author", get: (row) => authors(row)[0] || "Unknown", order: (a, b) => a.localeCompare(b) },
            { key: "decade", label: "Decade", get: (row) => Lens.decadeOf(fm(row)["Publish Year"] || fm(row)["Release Date"]) || "Undated", order: (a, b) => stringValue(b).localeCompare(stringValue(a)) }
        ]
    });
}

export function bookSearchSchema(Lens: LensEngine = DefaultLens): Schema<BookSearchRow> {
    return Lens.defineSchema<BookSearchRow>({
        fields: {
            author: { label: "Author", type: "multi", aliases: ["by"], get: (row) => row.authors?.length ? row.authors : [row.author].filter((name) => name && name !== "Unknown Author") },
            category: { label: "Category", type: "multi", aliases: ["genre", "genres"], get: (row) => row.categories || [] },
            publisher: { label: "Publisher", type: "enum", get: (row) => row.publisher || "" },
            decade: { label: "Decade", type: "enum", get: (row) => Lens.decadeOf(row.publishYear || row.publishedDate), order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            year: { label: "Year", type: "number", get: (row) => yearOf(row.publishYear || row.publishedDate) },
            pages: { label: "Pages", type: "number", get: (row) => Number(row.pages) || null, presets: [{ label: "Under 300 pages", token: "pages:<300" }] },
            library: { label: "In library", type: "enum", aliases: ["status"], get: (row) => row.existingStatus || "" },
            isbn: { label: "Has ISBN", type: "bool", icon: "barcode", get: (row) => Boolean(row.isbn) },
            new: { label: "Not in library", type: "bool", icon: "sparkles", get: (row) => !row.existingStatus }
        },
        text: [(row) => row.title, (row) => row.subtitle, (row) => row.authors],
        sorts: [
            { key: "", label: "Relevance", get: null },
            { key: "year", label: "Year", get: (row) => yearOf(row.publishYear || row.publishedDate), direction: "desc" },
            { key: "title", label: "Title", get: (row) => row.title },
            { key: "pages", label: "Pages", get: (row) => Number(row.pages) || null }
        ],
        groups: [
            { key: "author", label: "Author", get: (row) => row.author || "Unknown", order: (a, b) => a.localeCompare(b) },
            { key: "decade", label: "Decade", get: (row) => Lens.decadeOf(row.publishYear || row.publishedDate) || "Undated", order: (a, b) => stringValue(b).localeCompare(stringValue(a)) }
        ]
    });
}

/* ------------------------------------------------------------ games */

export const GAME_STATUS_ORDER = ["In Progress", "Queue", "Backlog", "Wishlist", "Index", "Completed"];
const IGDB_CATEGORIES: Record<number, string> = { 0: "Main game", 1: "DLC", 2: "Expansion", 3: "Bundle", 4: "Standalone expansion", 8: "Remake", 9: "Remaster", 10: "Expanded game", 11: "Port" };

export function gameLibrarySchema(Lens: LensEngine = DefaultLens): Schema<LibrarySchemaRow> {
    const fm = (row: LibrarySchemaRow) => row.frontmatter || {};
    const status = (row: LibrarySchemaRow) => stringValue(fm(row).Status || "Index").replace(/[*"]/g, "").split("·")[0].trim();
    const hours = (row: LibrarySchemaRow) => Number(fm(row)["Time Played"]) || Number(fm(row)["Steam Playtime Hours"]) || 0;
    const length = (row: LibrarySchemaRow) => { const n = Number(fm(row)["HLTB Main"]); return Number.isFinite(n) && n > 0 ? n : null; };
    return Lens.defineSchema<LibrarySchemaRow>({
        fields: {
            status: { label: "Status", type: "enum", get: status, order: (a, b) => (GAME_STATUS_ORDER.indexOf(a) + 1 || 99) - (GAME_STATUS_ORDER.indexOf(b) + 1 || 99) },
            platform: { label: "Platform", type: "multi", aliases: ["on", "platforms"], get: (row) => [...new Set(names([...(Array.isArray(fm(row).Platforms) ? fm(row).Platforms as unknown[] : [fm(row).Platforms].filter(Boolean)), fm(row)["Primary Platform"]].filter(Boolean), { target: true }))] },
            playlist: { label: "Playlist", type: "multi", aliases: ["list"], get: (row) => row.playlists ?? [] },
            genre: { label: "Genre", type: "multi", aliases: ["genres"], get: (row) => names(fm(row).Genres) },
            mode: { label: "Mode", type: "multi", aliases: ["modes"], get: (row) => names(fm(row)["Game Modes"]) },
            franchise: { label: "Franchise", type: "multi", aliases: ["series"], get: (row) => names(fm(row).Franchise) },
            developer: { label: "Developer", type: "multi", aliases: ["dev", "studio"], get: (row) => { const dev = fm(row).Developer; return names(Array.isArray(dev) ? dev : [dev]).filter((name) => name !== "Codex Fixture"); } },
            decade: { label: "Decade", type: "enum", get: (row) => Lens.decadeOf(fm(row)["Release Year"] || fm(row)["Release Date"]), order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            year: { label: "Year", type: "number", get: (row) => yearOf(fm(row)["Release Year"] || fm(row)["Release Date"]) },
            grade: { label: "Grade", type: "enum", get: row => validGrade(fm(row).Rating), order: (a, b) => GRADES.indexOf(a) - GRADES.indexOf(b) },
            rating: { label: "IGDB rating", type: "number", aliases: ["score", "igdb"], get: (row) => Number(fm(row)["IGDB Rating"]) || null, presets: [{ label: "Rated 85+", token: "rating:>=85" }] },
            metacritic: { label: "Metacritic", type: "number", aliases: ["mc"], get: (row) => Number(fm(row)["Metacritic Rating"]) || null, presets: [{ label: "Metacritic 90+", token: "metacritic:>=90" }] },
            length: { label: "Length", type: "number", aliases: ["hltb"], get: length, format: value => `~${Math.round(Number(value))} h`, presets: [{label: "Evening", token: "length:<=5"}, {label: "Weekend", token: "length:<=15"}, {label: "A few weeks", token: "length:<=40"}, {label: "Long", token: "length:>40"}] },
            hours: { label: "Hours played", type: "number", aliases: ["played"], get: (row) => hours(row) || null, presets: [{ label: "Barely touched", token: "hours:<2" }] },
            favorite: { label: "Favourite", type: "bool", icon: "heart", aliases: ["fav", "favourite"], get: (row) => truthy(fm(row).Favorite) },
            started: { label: "Played", type: "bool", icon: "gamepad-2", get: (row) => hours(row) > 0 },
            steam: { label: "On Steam", type: "bool", icon: "monitor", get: (row) => names(fm(row)["Steam App IDs"]).length > 0 }
        },
        text: [(row) => fm(row).Title || row.file?.basename, (row) => names(fm(row).Franchise), (row) => names(fm(row).Developer)],
        sorts: [
            { key: "", label: "Recently added", get: (row) => stringValue(fm(row)["Date Added"] || ""), direction: "desc" },
            { key: "title", label: "Title", get: (row) => stringValue(fm(row).Title || row.file?.basename || "") },
            { key: "year", label: "Release year", get: (row) => yearOf(fm(row)["Release Year"] || fm(row)["Release Date"]), direction: "desc" },
            { key: "rating", label: "IGDB rating", get: (row) => Number(fm(row)["IGDB Rating"]) || null, direction: "desc" },
            { key: "metacritic", label: "Metacritic", get: (row) => Number(fm(row)["Metacritic Rating"]) || null, direction: "desc" },
            { key: "length", label: "Length", get: length, direction: "asc" },
            { key: "hours", label: "Hours played", get: (row) => hours(row) || null, direction: "desc" }
        ],
        groups: [
            { key: "status", label: "Status", get: status, order: (a, b) => (GAME_STATUS_ORDER.indexOf(a) + 1 || 99) - (GAME_STATUS_ORDER.indexOf(b) + 1 || 99) },
            { key: "platform", label: "Platform", get: (row) => names(fm(row)["Primary Platform"], { target: true })[0] || names(fm(row).Platforms, { target: true })[0] || "Unknown", order: (a, b) => a.localeCompare(b) },
            { key: "franchise", label: "Franchise", get: (row) => names(fm(row).Franchise)[0] || "Standalone", order: (a, b) => a.localeCompare(b) },
            { key: "decade", label: "Decade", get: (row) => Lens.decadeOf(fm(row)["Release Year"] || fm(row)["Release Date"]) || "Undated", order: (a, b) => stringValue(b).localeCompare(stringValue(a)) }
        ]
    });
}

export function gameIgdbSchema(Lens: LensEngine = DefaultLens, extras: {sorts?: import('./lens').Sort<IgdbRow>[]; groups?: import('./lens').Group<IgdbRow>[]} = {}): Schema<IgdbRow> {
    const year = (row: IgdbRow) => (row.first_release_date ? new Date(row.first_release_date * 1000).getUTCFullYear() : null);
    return Lens.defineSchema<IgdbRow>({
        fields: {
            // contains: mirrors the IGDB query, so `genre:rpg` keeps "Role-playing (RPG)".
            genre: { label: "Genre", type: "multi", aliases: ["genres"], contains: true, get: (row) => (row.genres || []).map((genre) => genre.name) },
            platform: { label: "Platform", type: "multi", aliases: ["on", "platforms"], contains: true, get: (row) => (row.platforms || []).map((platform) => platform.abbreviation || platform.name).filter(Boolean) },
            kind: { label: "Kind", type: "enum", aliases: ["category", "type"], get: (row) => IGDB_CATEGORIES[row.category ?? row.game_type ?? -1] || "" },
            decade: { label: "Decade", type: "enum", get: (row) => Lens.decadeOf(year(row)), order: (a, b) => stringValue(b).localeCompare(stringValue(a)) },
            year: { label: "Year", type: "number", get: year },
            rating: { label: "IGDB rating", type: "number", aliases: ["score", "igdb"], get: (row) => (Number(row.total_rating_count) >= 5 ? Math.round(Number(row.total_rating)) : null), presets: [{ label: "Rated 85+", token: "rating:>=85" }] },
            library: { label: "In library", type: "enum", aliases: ["status"], get: (row) => row.existingStatus || "" },
            new: { label: "Not in library", type: "bool", icon: "sparkles", get: (row) => !row.existingStatus }
        },
        text: [(row) => row.name],
        sorts: [
            ...(extras.sorts || []),
            { key: "", label: "Relevance", get: null },
            { key: "popularity", label: "Most rated", get: (row) => Number(row.total_rating_count) || null, direction: "desc" },
            { key: "rating", label: "IGDB rating", get: (row) => (Number(row.total_rating_count) >= 5 ? row.total_rating : null), direction: "desc" },
            { key: "year", label: "Release year", get: year, direction: "desc" },
            { key: "title", label: "Title", get: (row) => row.name }
        ],
        groups: [
            ...(extras.groups || []),
            { key: "kind", label: "Kind", get: (row) => IGDB_CATEGORIES[row.category ?? row.game_type ?? -1] || "Other" },
            { key: "decade", label: "Decade", get: (row) => Lens.decadeOf(year(row)) || "Undated", order: (a, b) => stringValue(b).localeCompare(stringValue(a)) }
        ]
    });
}

/**
 * Which IGDB query a lens needs (apicalypse body). Text → search; tokens
 * only → filtered browse; nothing → notable releases of the last 120 days.
 */
export function igdbRequestFor(lens: Lens, now = Date.now(), page = 1) {
    const offset = page > 1 ? ` offset ${(page - 1) * 50};` : "";
    const fields = "fields id,name,first_release_date,cover.image_id,genres.name,platforms.abbreviation,platforms.name,total_rating,total_rating_count,category,game_type,slug;";
    const quoteIgdb = (value: unknown) => `"${stringValue(value).replace(/"/g, '\\"')}"`;
    const text = stringValue(lens.text || "").trim();
    const where: string[] = [];
    (lens.tokens || []).forEach((token) => {
        if (token.negate) return;
        // `~ *"x"*` is IGDB's case-insensitive contains: `rpg` finds "Role-playing (RPG)".
        const anyOf = (field: string, values: Array<string | boolean>) => `(${values.map((value) => `${field} ~ *${quoteIgdb(value)}*`).join(" | ")})`;
        if (token.key === "genre" && token.values?.length) where.push(anyOf("genres.name", token.values));
        else if (token.key === "platform" && token.values?.length) where.push(anyOf("platforms.abbreviation", token.values));
        else if (token.key === "year" || token.key === "decade") {
            let min: number | null | undefined = null;
            let max: number | null | undefined = null;
            if (token.op === "range") { min = token.min; max = token.max; }
            else if (token.key === "decade") {
                const decades = (token.values || []).map((value) => Number(stringValue(value).slice(0, 4))).filter(Number.isFinite);
                if (decades.length) { min = Math.min(...decades); max = Math.max(...decades) + 9; }
            } else if (token.op === "=") { min = token.value; max = token.value; }
            else if (token.op === ">" || token.op === ">=") min = token.value! + (token.op === ">" ? 1 : 0);
            else if (token.op === "<" || token.op === "<=") max = token.value! - (token.op === "<" ? 1 : 0);
            if (min != null) where.push(`first_release_date >= ${Date.UTC(min, 0, 1) / 1000}`);
            if (max != null) where.push(`first_release_date < ${Date.UTC(max + 1, 0, 1) / 1000}`);
        } else if (token.key === "rating" && [">", ">="].includes(token.op)) where.push(`total_rating >= ${token.value}`, "total_rating_count >= 5");
    });
    if (text) {
        const base = `search ${quoteIgdb(text)}; ${fields}${where.length ? ` where ${where.join(" & ")};` : ""} limit 50;`;
        return { body: base + offset, key: `igdb:${base}`, label: "Results" };
    }
    if (where.length) {
        const sort = lens.sort === "rating" ? "total_rating desc" : lens.sort === "year" ? "first_release_date desc" : "total_rating_count desc";
        const base = `${fields} where ${[...where, "total_rating_count >= 1"].join(" & ")}; sort ${sort}; limit 50;`;
        return { body: base + offset, key: `igdb:${base}`, label: "Browse" };
    }
    const today = Math.floor(now / 86400000) * 86400;
    const body = `${fields} where first_release_date > ${today - 120 * 86400} & first_release_date < ${today} & total_rating_count >= 3; sort total_rating_count desc; limit 50;${offset}`;
    return { body, key: "igdb:recent", label: "Recent releases" };
}

/**
 * Which TMDB request a lens needs:
 *   text             → search/movie (tokens then filter locally)
 *   tokens, no text  → discover/movie with every token TMDB understands
 *   nothing          → trending/movie/week
 * Returns { endpoint, params, key, label }.
 */
export function tmdbRequestFor(lens: Lens, genreMap: Record<string, string> = {}, kind = "movie") {
    const tv = kind === "tv";
    const dateKey = tv ? "first_air_date" : "primary_release_date";
    const text = stringValue(lens.text || "").trim();
    if (text) {
        const yearToken = (lens.tokens || []).find((token) => token.key === "year" && !token.negate && token.op === "=");
        const params: Record<string, string> = { query: text, include_adult: "false" };
        if (yearToken) params[tv ? "first_air_date_year" : "primary_release_year"] = stringValue(yearToken.value);
        return { endpoint: `search/${kind}`, params, key: `${kind}:search:${text.toLowerCase()}:${yearToken ? yearToken.value : ""}`, label: "Results" };
    }
    const tokens = lens.tokens || [];
    const idsByName = Object.fromEntries(Object.entries(genreMap).map(([id, name]) => [stringValue(name).toLowerCase(), id]));
    const params: Record<string, string> = {};
    const genreIds = (token: LensToken) => (token.values || []).map((value) => idsByName[stringValue(value).toLowerCase()]).filter(Boolean);
    tokens.forEach((token) => {
        if (token.key === "genre") {
            const ids = genreIds(token);
            if (!ids.length) return;
            if (token.negate) params.without_genres = [params.without_genres, ...ids].filter(Boolean).join(",");
            else params.with_genres = [params.with_genres, ids.join("|")].filter(Boolean).join(",");
        } else if ((token.key === "year" || token.key === "decade") && !token.negate) {
            let min: number | null | undefined = null;
            let max: number | null | undefined = null;
            if (token.op === "range") { min = token.min; max = token.max; }
            else if (token.key === "decade") {
                const decades = (token.values || []).map((value) => Number(stringValue(value).slice(0, 4))).filter(Number.isFinite);
                if (decades.length) { min = Math.min(...decades); max = Math.max(...decades) + 9; }
            } else if (token.op === "=") { min = token.value; max = token.value; }
            else if (token.op === ">" || token.op === ">=") min = token.value! + (token.op === ">" ? 1 : 0);
            else if (token.op === "<" || token.op === "<=") max = token.value! - (token.op === "<" ? 1 : 0);
            if (min != null) params[`${dateKey}.gte`] = `${min}-01-01`;
            if (max != null) params[`${dateKey}.lte`] = `${max}-12-31`;
        } else if (token.key === "rating" && !token.negate && [">", ">="].includes(token.op)) {
            params["vote_average.gte"] = stringValue(token.value);
            params["vote_count.gte"] = "200";
        } else if (token.key === "runtime" && !token.negate && !tv) {
            if (token.op === "<" || token.op === "<=") params["with_runtime.lte"] = stringValue(token.value);
            if (token.op === ">" || token.op === ">=") params["with_runtime.gte"] = stringValue(token.value);
            if (token.op === "range") { params["with_runtime.gte"] = stringValue(token.min); params["with_runtime.lte"] = stringValue(token.max); }
        } else if (token.key === "language" && !token.negate) {
            const code = Object.entries(LANGUAGES).find(([, name]) => token.values?.some((value) => stringValue(value).toLowerCase() === name.toLowerCase()))?.[0];
            if (code) params.with_original_language = code;
        }
    });
    if (!Object.keys(params).length) {
        return { endpoint: `trending/${kind}/week`, params: {}, key: `${kind}:trending`, label: "Trending this week" };
    }
    params.sort_by = lens.sort === "rating" ? "vote_average.desc" : lens.sort === "year" ? `${dateKey}.desc` : "popularity.desc";
    if (params.sort_by === "vote_average.desc" && !params["vote_count.gte"]) params["vote_count.gte"] = "200";
    params.include_adult = "false";
    const key = `${kind}:discover:${Object.entries(params).sort().map(([k, v]) => `${k}=${v}`).join("&")}`;
    return { endpoint: `discover/${kind}`, params, key, label: "Discover" };
}

/* ------------------------------------------------------------ intake */

/**
 * parseMediaLink("https://www.themoviedb.org/movie/949-heat") → { source: "tmdb", medium: "movie", id: "949" }
 * Recognizes TMDB, IMDb, Letterboxd, IGDB, Steam, Goodreads, Open Library, Google Books and ISBNs.
 */
export function parseMediaLink(input: unknown): MediaLink | null {
    const text = stringValue(input || "").trim();
    if (/^tt\d{6,}$/iu.test(text)) return {source: "imdb", medium: "", id: text.toLowerCase()};
    // A redirect query or a second provider name in the path cannot supply the identity.
    const candidate = text.replace(/^(?:[-*•]|\d+[.)])\s+/u, "");
    if (/^(?:https?:\/\/)?[\w.-]+\.\w+\//iu.test(candidate) && !/\s/u.test(candidate)) {
        let url: URL;
        try {url = new URL(/^https?:/iu.test(candidate) ? candidate : "https://" + candidate);} catch {return null;}
        if (url.username || url.password || url.port) return null;
        const host = url.hostname.replace(/^www\./u, ""), path = url.pathname;
        let match;
        if (host === "themoviedb.org" && (match = path.match(/^\/tv\/(\d+)(?:-[a-z0-9-]+)?\/season\/\d+(?:\/episode\/\d+)?\/?$/iu))) return {source: "tmdb", medium: "tv", id: match[1]};
        if (host === "themoviedb.org" && (match = path.match(/^\/(movie|tv)\/(\d+)(?:-[a-z0-9-]+)?\/?$/iu))) return {source: "tmdb", medium: match[1].toLowerCase() === "tv" ? "tv" : "movie", id: match[2]};
        if (host === "imdb.com" && (match = path.match(/^\/(?:[a-z]{2}\/)?title\/(tt\d+)\/?$/iu))) return {source: "imdb", medium: "", id: match[1].toLowerCase()};
        if (host === "letterboxd.com" && (match = path.match(/^\/(?:[^/]+\/)?film\/([a-z0-9-]+)\/?$/iu))) return {source: "letterboxd", medium: "movie", id: match[1]};
        if (host === "igdb.com" && (match = path.match(/^\/games\/([a-z0-9-]+)\/?$/iu))) return {source: "igdb", medium: "game", id: match[1]};
        if (host === "store.steampowered.com" && (match = path.match(/^\/app\/(\d+)(?:\/[^/]*)?\/?$/iu))) return {source: "steam", medium: "game", id: match[1]};
        if (host === "goodreads.com" && (match = path.match(/^\/book\/show\/(\d+)[^/]*\/?$/iu))) return {source: "goodreads", medium: "book", id: match[1]};
        if (host === "openlibrary.org" && (match = path.match(/^\/(?:works\/(OL\d+W)|books\/(OL\d+M))(?:\/[^/]*)?\/?$/iu))) return {source: "openlibrary", medium: "book", id: (match[1] || match[2]).toUpperCase()};
        if (host === "books.google.com") {
            // Do not let URL() supply a scheme or normalize dot segments before Google ownership is checked.
            const id = typeof input === 'string' ? canonicalGoogleBooksIdFromUrl(candidate) : undefined;
            if (id) return {source: "googlebooks", medium: "book", id};
        }
        return null;
    }
    const digits = text.replace(/[-\s]/gu, "");
    if (/^(97[89]\d{10}|\d{9}[\dX])$/iu.test(digits)) return { source: "isbn", medium: "book", id: digits.toUpperCase() };
    return null;
}

/** Copy with grades writes "Heat (1995) · B+": the grade isn’t part of the title. */
const GRADE_TAIL = /\s+·\s+(?:[A-D][+\-−]?|F)\s*$/u;

/**
 * parseBulkLines("1. Heat (1995)\n- Thief, 1981\nAlien — 1979") →
 *   [{ title: "Heat", year: 1995 }, { title: "Thief", year: 1981 }, { title: "Alien", year: 1979 }]
 * "Heat (1995) · B+" → {title: "Heat", year: 1995}.
 * Numbering, bullets, checkboxes and trailing years are understood; links are passed through.
 */
export function parseBulkLines(input: unknown): BulkEntry[] {
    return stringValue(input || "")
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
            const link = parseMediaLink(line);
            if (link) return { title: "", year: null, link, line };
            let title = line
                .replace(/^\s*(?:[-*•]\s*)?(?:\[[ xX]\]\s*)?(?:\d+[.)]\s*)?/u, "")
                .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu, (_whole: string, target: string, alias: string | undefined) => alias || target.split("/").pop() || "")
                .replace(GRADE_TAIL, '')
                .trim();
            let year: number | null = null;
            const trailing = title.match(/^(.*?)[\s,–—-]*\(?((?:18|19|20)\d{2})\)?\s*$/u);
            if (trailing && trailing[1].trim()) { title = trailing[1].trim(); year = Number(trailing[2]); }
            return { title: title.replace(/[\s,–—-]+$/u, ""), year, link: null, line };
        })
        .filter((entry) => entry.link || entry.title);
}

export const api = { GRADES, names, percent, yearOf, truthy, movieAddRating, movieLibrarySchema, movieTmdbSchema, tvLibrarySchema, tvTmdbSchema, bookLibrarySchema, bookSearchSchema, gameLibrarySchema, gameIgdbSchema, igdbRequestFor, tmdbRequestFor, parseMediaLink, parseBulkLines };

export function schema(medium: Medium): Schema<LibrarySchemaRow> {
    return {movie: movieLibrarySchema, tv: tvLibrarySchema, book: bookLibrarySchema, game: gameLibrarySchema}[medium]();
}
export const MediaLensSchemas = Object.assign(function MediaLensSchemas() { return api; }, api);
export default MediaLensSchemas;

/** Transitional registry: G7b replaces this vocabulary in one place. */
export const MEDIA_STATUSES: Readonly<Record<Medium, readonly string[]>> = Object.freeze({movie:['Index','Backlog','Queue','Completed'],tv:TV_STATUS_ORDER,book:BOOK_STATUS_ORDER,game:GAME_STATUS_ORDER});

/** Keep a pre-migration legacy value visible/ticked without inventing a migration. */
export function mediaStatuses(medium:Medium,current=''):string[] {const values=[...MEDIA_STATUSES[medium]];if(current&&!values.includes(current))values.push(current);return values;}
