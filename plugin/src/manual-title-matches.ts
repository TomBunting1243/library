import type {App, TFile} from 'obsidian';
import type {Frontmatter, LibraryIndex, MediaRow} from './lens-index';
import {names, parseMediaLink, type MediaLink, type Medium} from './media-lens-schemas';
import {bookProviderIdentities, comparableBookId} from './book-provider-identities';
import {pathKey} from './media-folders';
import {isScopedBookNote, isScopedBookPath} from './book-folder-scope';
import {isScopedGameCreationCandidate, isScopedGameNote} from './game-note-eligibility';
import {isScopedMovieNote, scopedMovieProviderIds} from './movie-note-eligibility';
import {isScopedTvPath, tvImportSeriesIdentity} from './tv-import-scope';
import {conflictsWithTvTitle} from './list-add-tv';
import {sanitizeTvFileName} from './tv-render';
import {splitMediaFrontmatter} from './media-frontmatter';
import {resolveFrontmatter} from './props';
import {isTrackingFrontmatter, matchesRetainedWriteKind} from './tracking-write-retired';

export type ManualTitleIndex = Pick<LibraryIndex, 'isReady' | 'rows' | 'scopedFolderPath' | 'mediaScopeRevision' | 'isScopedMember'>;
export interface ManualTitleScope {
    readonly medium: Medium;
    readonly folderPath: string;
    /** The existing Add sheet's pinned folder, settings revision and session check. */
    check(): void;
}
export interface ManualTitleMatch {
    readonly file: TFile;
    readonly path: string;
    readonly title: string;
    readonly detail: string;
    /** Captured identity and stamps. A TFile's live stat cannot represent the earlier review. */
    readonly snapshot: string;
    readonly reason: 'destination' | 'identity' | 'title';
    /** A known conflict can veto the separate action. A false value never authorizes a write. */
    readonly blocksSeparate: boolean;
    open(active: () => boolean): Promise<boolean>;
}
export interface ManualTitleMatches {
    find(title: string, destinationPath: string): readonly ManualTitleMatch[];
}

const limit = 3;
const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
const trailingYear = /\s*\((\d{4})\)\s*$/u;
const folded = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/['’]/gu, '').replace(/[\p{P}\s]+/gu, ' ').trim();
const base = (value: string) => folded(value.replace(trailingYear, '') || value);

const domains: Record<string, string> = {
    tmdb: 'themoviedb.org', imdb: 'imdb.com', openlibrary: 'openlibrary.org', googlebooks: 'books.google.com',
    steam: 'store.steampowered.com', igdb: 'igdb.com', goodreads: 'goodreads.com', letterboxd: 'letterboxd.com',
};

/** A provider link is input for Search even if this note format has no corresponding ID. */
export function isManualProviderUrl(value: string): boolean {
    const input = value.trim();
    if (!/^https?:\/\/\S+$/iu.test(input)) return false;
    try {
        const {hostname} = new URL(input);
        return Object.values(domains).some(domain => hostname === domain || hostname.endsWith('.' + domain));
    } catch {return false;}
}

const routes: Record<string, RegExp> = {
    imdb: /^\/(?:[a-z]{2}\/)?title\/(tt\d+)\/?$/iu,
    igdb: /^\/games\/([a-z0-9-]+)\/?$/iu,
    steam: /^\/app\/(\d+)(?:\/[^/]+)?\/?$/iu,
    openlibrary: /^\/(?:works\/(OL\d+W)|books\/(OL\d+M))(?:\/[^/]+)?\/?$/iu,
};
/** Parse the same identifiers as Add, but accept only a complete local identifier or a link on its real host. */
function identifier(input: string): MediaLink | null {
    const link = parseMediaLink(input);
    if (!link || link.source === 'isbn' || /^tt\d+$/iu.test(input)) return link;
    try {
        const url = new URL(/^https?:\/\//iu.test(input) ? input : 'https://' + input);
        if (url.username || url.password || url.port || /\s/u.test(input)
            || url.hostname.replace(/^www\./u, '') !== domains[link.source]) return null;
        if (link.source === 'googlebooks') return url.pathname === '/books' && url.searchParams.getAll('id').length === 1 ? link : null;
        if (link.source === 'tmdb') {
            const route = /^\/(movie|tv)\/(\d+)(?:-[^/]+)?(\/season\/\d+(?:\/episode\/\d+)?)?\/?$/iu.exec(url.pathname);
            return route && route[1].toLowerCase() === link.medium && route[2] === link.id && (!route[3] || link.medium === 'tv') ? link : null;
        }
        const route = routes[link.source]?.exec(url.pathname);
        return route && (route[1] ?? route[2]) === link.id ? link : null;
    } catch {return null;}
}

function sameIdentity(medium: Medium, fm: Frontmatter, link: MediaLink): boolean {
    const {source, id} = link;
    if (link.medium && link.medium !== medium) return false;
    if (medium === 'movie' || medium === 'tv') return scopedMovieProviderIds(fm).includes(source + ':' + id.toLowerCase());
    if (medium === 'game') {
        if (source === 'igdb') {
            const saved = identifier(text(fm['IGDB URL']));
            return saved?.source === 'igdb' && saved.id.toLowerCase() === id.toLowerCase();
        }
        const apps = fm['Steam App IDs'];
        return source === 'steam' && (Array.isArray(apps) ? apps : [apps]).some(app => text(app) === id);
    }
    if (source !== 'googlebooks' && source !== 'openlibrary' && source !== 'isbn') return false;
    const wanted = source === 'googlebooks' ? 'google:' + id : comparableBookId(source + ':' + id.toUpperCase());
    return bookProviderIdentities(fm).some(saved => comparableBookId(saved) === wanted);
}

function eligible(scope: Pick<ManualTitleScope, 'medium' | 'folderPath'>, file: TFile, fm: Frontmatter): boolean {
    const {medium, folderPath} = scope, {path} = file;
    if (!path.startsWith(folderPath + '/') || !path.endsWith('.md') || fm.jack_preview_of || isTrackingFrontmatter(fm)) return false;
    if (medium === 'tv') return isScopedTvPath(folderPath, path) && !!tvImportSeriesIdentity(fm, path)
        && [fm.Type, fm.type].every(value => value == null || /^(?:tv|tv-show)?$/iu.test(text(value)));
    if (!matchesRetainedWriteKind(fm, medium)) return false;
    if (medium === 'book') return isScopedBookPath(path, {path: folderPath}) && isScopedBookNote(fm);
    if (path.slice(0, path.lastIndexOf('/')) !== folderPath) return false;
    return medium === 'movie' ? isScopedMovieNote(fm, path)
        : !!file.parent && isScopedGameCreationCandidate(file, {path: folderPath, folder: file.parent}) && isScopedGameNote(fm, folderPath);
}

function yearOf({frontmatter: fm, year, file}: MediaRow) {
    return [year, fm.Year, fm['First Aired'], fm['Publish Year'], fm['Release Year'], fm['Release Date']]
        .map(value => text(value).match(/^(\d{4})(?:\D|$)/u)?.[1]).find(Boolean)
        ?? text(fm.Title).match(trailingYear)?.[1] ?? file.basename.match(trailingYear)?.[1] ?? '';
}
function describe(medium: Medium, row: MediaRow) {
    const {frontmatter: fm, file} = row;
    const title = text(fm.Title) || row.title || file.basename;
    const year = yearOf(row);
    const fields = medium === 'book' ? [fm.Author || fm.author || fm.Authors || fm.authors, fm.Subtitle || fm.subtitle, fm.Edition]
        : medium === 'game' ? [fm.Edition, fm['Primary Platform'], fm.Platforms, fm['Owned Platforms']] : [];
    const detail = [...new Set([medium === 'tv' ? 'Series' : '', title.endsWith('(' + year + ')') ? '' : year,
        ...fields.flatMap(value => names(value))].filter(Boolean))].join(' · ');
    return {title, detail};
}

const identityFields = [
    'Type', 'type', 'Title', 'title', 'Year', 'First Aired', 'Publish Year', 'Release Year', 'Release Date', 'Series',
    'tmdb_id', 'TMDBId', 'TMDB ID', 'imdb_id', 'IMDBId', 'IMDB ID', 'IGDB ID', 'IGDB URL', 'Steam App IDs',
    'Author', 'author', 'Authors', 'authors', 'Subtitle', 'subtitle',
    'Edition', 'Primary Platform', 'Platforms', 'Owned Platforms', 'ISBN 10', 'ISBN 13', 'ISBN10', 'ISBN13', 'ISBN',
    'Google Books ID', 'google_books_id', 'Open Library Key', 'open_library_key',
    'Google Books URL', 'Open Library URL', 'URL', 'release_date_source',
];
const identity = (fm: Frontmatter) => JSON.stringify(identityFields.map(key => fm[key]));

// Local matches and read-only history agree on which note represents the selected title.
export {eligible as isTitleCandidate, identity as titleIdentity};

/** Advisory only. A query compares values in the current medium's index and never resolves user-entered paths. */
export function createManualTitleMatches(app: App, index: ManualTitleIndex, scope: ManualTitleScope): ManualTitleMatches {
    const {medium, folderPath} = scope, revision = index.mediaScopeRevision;
    const current = () => {
        scope.check();
        return index.isReady && index.mediaScopeRevision === revision && index.scopedFolderPath(medium) === folderPath;
    };
    function result(row: MediaRow, reason: ManualTitleMatch['reason'], blocksSeparate: boolean): ManualTitleMatch {
        const {file, frontmatter} = row, {path, parent} = file, {mtime, ctime, size} = file.stat;
        const before = identity(frontmatter), parentPath = parent?.path;
        const same = (fm: Frontmatter) => eligible(scope, file, fm) && identity(fm) === before;
        return {
            file, path, ...describe(medium, row), reason, blocksSeparate, snapshot: JSON.stringify([before, ctime, mtime, size]),
            async open(active) {
                const live = () => active() && current() && file.path === path && file.parent === parent && parent?.path === parentPath
                    && file.stat.mtime === mtime && file.stat.ctime === ctime && file.stat.size === size
                    && index.isScopedMember(medium, file);
                const indexed = () => {
                    const latest = index.rows(medium).find(item => item.file === file);
                    return latest && same(latest.frontmatter);
                };
                const readIdentity = async () => same(resolveFrontmatter(splitMediaFrontmatter(await app.vault.read(file)).fm));
                try {
                    if (!live() || !await readIdentity() || !live() || !indexed()) return false;
                    const leaf = app.workspace.getLeaf(false);
                    await leaf.openFile(file);
                    const displayed = () => live() && 'file' in leaf.view && leaf.view.file === file && app.workspace.getActiveFile() === file;
                    // Navigation can change the displayed file or the note bytes without changing its cached stamps.
                    return displayed() && await readIdentity() && displayed() && !!indexed();
                } catch {return false;}
            },
        };
    }
    return {
        find(title, destinationPath) {
            const input = title.trim(), query = base(input);
            if (!input) return [];
            try {
                if (!current()) return [];
                const destination = pathKey(destinationPath), link = identifier(input), providerUrl = isManualProviderUrl(input);
                const tvFolder = medium === 'tv' && destination.endsWith('.md') ? destination.slice(0, -3) + '/' : '';
                const name = medium === 'tv' ? sanitizeTvFileName(input).normalize('NFC') : input;
                const year = name.match(trailingYear)?.[1];
                const candidates: {row: MediaRow; reason: ManualTitleMatch['reason']; rank: number; blocked: boolean}[] = [];
                for (const row of index.rows(medium)) {
                    const {file, frontmatter: fm} = row;
                    const path = pathKey(file.path);
                    const exact = path === destination || !!tvFolder && path.startsWith(tvFolder);
                    // LibraryIndex already resolves lowercase-only titles. Even an empty canonical Title wins.
                    const tvConflict = medium === 'tv' && conflictsWithTvTitle({file, fm: {Title: fm.Title}}, name);
                    const byId = link && sameIdentity(medium, fm, link);
                    if (providerUrl && !byId) continue;
                    const byTitle = query && [text(fm.Title) || row.title, file.basename].some(value => value && base(value) === query);
                    if ((!exact && !byId && !byTitle && !tvConflict) || !eligible(scope, file, fm) || !index.isScopedMember(medium, file)) continue;
                    const reason = exact ? 'destination' : byId ? 'identity' : 'title';
                    const rank = exact ? 0 : byId ? 1 : year && year !== yearOf(row) ? 3 : 2;
                    const blocked = providerUrl || exact || tvConflict;
                    candidates.push({row, reason, rank, blocked});
                }
                candidates.sort((a, b) => a.rank - b.rank || a.row.file.path.localeCompare(b.row.file.path));
                const visible = candidates.slice(0, limit);
                // Never let a bounded list hide the only reason a separate note would be refused.
                const conflict = candidates.find(item => item.blocked);
                if (conflict && !visible.includes(conflict)) visible[limit - 1] = conflict;
                return visible.map(({row, reason, blocked}) => result(row, reason, blocked));
            } catch {return [];}
        },
    };
}
