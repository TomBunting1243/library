import type {App, TFile} from 'obsidian';
import type {MediaRow} from './lens-index';
import {stringValue} from './lens';
import {libraryMatch, type ListLocalMatches} from './list-add';
import {bindTvScopedImportPort, type ScopedTvListWrite, type TvImportResult, type TvListShow, type TvScopedImportPort} from './list-add-tv';
import type {MediaFolderRevision} from './media-folders';
import type {TemplaterContext} from './templater-compat';
import {captureTvImportScope} from './tv-import-scope';

export interface TvListAccess {
    readSelection: () => MediaFolderRevision;
    active: () => boolean;
    importShows(tp: TemplaterContext, status: string, shows: readonly TvListShow[], port: TvScopedImportPort): Promise<TvImportResult>;
}

export type TvListReview = Awaited<ReturnType<typeof reviewTvForList>>;

/** Read the same scoped series bytes the importer will verify, with one grant for Find and Save. */
export async function reviewTvForList(app: App, access: TvListAccess, finding: () => boolean) {
    const scope = captureTvImportScope(app.vault, access.readSelection);
    const check = () => {
        if (!access.active()) throw new Error('Library: Add from a list is unavailable');
        scope.checkCurrent();
    };
    const checkFinding = () => {
        if (!finding()) throw new Error('Library: Add from a list is closed');
        check();
        return true;
    };
    const bindImporter = bindTvScopedImportPort(app, scope, access.active);
    const scanned = await bindTvScopedImportPort(app, scope, checkFinding)(app).seriesNotes();
    checkFinding();
    const originals = new Map(scanned.map(note => [note.file, note]));
    const rows: MediaRow[] = scanned.map(({file, fm, tmdbId}) => ({
        file, frontmatter: {...fm, tmdb_id: tmdbId}, title: stringValue(fm.Title ?? file.basename),
        year: stringValue(fm['First Aired'] ?? '').slice(0, 4), status: fm.Status,
    }));
    function uniqueMatch(matches: MediaRow[]): MediaRow | null {
        return matches.length === 1 ? matches[0] : null;
    }
    const matches: ListLocalMatches = {
        entry(entry) {
            if (!entry.link) return libraryMatch(entry, rows);
            const {medium, source, id} = entry.link;
            if (medium && medium !== 'tv') return null;
            if (source === 'tmdb') return uniqueMatch(rows.filter(row => row.frontmatter.tmdb_id === id));
            if (source === 'imdb') return uniqueMatch(rows.filter(row =>
                [row.frontmatter.imdb_id, row.frontmatter['IMDB ID']].includes(id)));
            return null;
        },
        candidate: item => uniqueMatch(rows.filter(row => row.frontmatter.tmdb_id === item.id)),
    };
    const canImport = (file: TFile) => Boolean(originals.get(file)?.tmdbId);
    function existingShow(row: MediaRow): TvListShow {
        const id = originals.get(row.file)?.tmdbId;
        if (!id) throw new Error('Library: this TV series has no TMDB ID');
        const date = stringValue(row.frontmatter['First Aired'] ?? '');
        return {
            id: Number(id), name: row.title.replace(/\s*\(\d{4}\)\s*$/u, ''), date, year: date.slice(0, 4),
            source: 'local', poster: stringValue(row.frontmatter.Cover ?? ''), backdrop: stringValue(row.frontmatter.Banner ?? ''),
        };
    }
    function confirm(targets: readonly {show: TvListShow; file?: TFile}[], viewActive: () => boolean): ScopedTvListWrite {
        const checkBeforeQueue = () => {
            if (!viewActive()) throw new Error('Library: Add from a list is closed');
            check();
        };
        checkBeforeQueue();
        const expected = new Map<number, typeof scanned[number] | undefined>();
        for (const {show, file} of targets) {
            const original = file ? originals.get(file) : undefined;
            if (expected.has(show.id) || (file && (original?.tmdbId !== String(show.id) || file.path !== original.path
                || app.vault.getFileByPath(original.path) !== file))) {
                throw new Error('Library: TV list matches changed · find titles again');
            }
            expected.set(show.id, original);
        }
        const port: TvScopedImportPort = context => {
            const importer = bindImporter(context);
            return {...importer, async findSeries(id, canonical, flat) {
                const match = await importer.findSeries(id, canonical, flat);
                const original = expected.get(id);
                if (!expected.has(id) || (original
                    ? match?.file !== original.file || match.path !== original.path || match.before !== original.before
                    : Boolean(match))) {
                    throw new Error(`Library: TV list match changed · ${original?.path ?? match?.path ?? canonical ?? 'TV series'}`);
                }
                return match;
            }};
        };
        return {checkBeforeQueue, importShows: (tp, status, shows) => access.importShows(tp, status, shows, port)};
    }
    return {check, rows, matches, canImport, existingShow, confirm};
}
