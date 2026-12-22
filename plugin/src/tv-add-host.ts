import type {App, TFile} from 'obsidian';
import {bindTvScopedImportPort, type TvScopedImportPort} from './list-add-tv';
import type {MediaFolderRevision} from './media-folders';
import {captureTvImportScope, tvImportSeriesIdentity} from './tv-import-scope';
import {planManualTv} from './tv-manual-add';

type TvSeriesMatch = Awaited<ReturnType<ReturnType<TvScopedImportPort>['findSeries']>>;

interface TvPickerTarget {
    id: number;
    file?: TFile;
}

/** Own the opening selection. Only this picker's context can use the confirmed import port. */
export function createTvAddHost(app: App, pickerApp: App, readSelection: () => MediaFolderRevision, active: () => boolean) {
    const {vault} = app;
    const scope = captureTvImportScope(vault, readSelection);
    if (pickerApp.vault.getFolderByPath(scope.root) !== scope.folder) throw new Error('Library: TV import context changed');
    const bindImporter = bindTvScopedImportPort(app, scope, active);
    function check() {
        if (!active()) throw new Error('Library: Add Media closed');
        scope.checkCurrent();
    }
    function rows() {
        try {check();}
        catch {return [];} // An expired picker can finish rendering, but its confirmation is refused.
        return vault.getMarkdownFiles().flatMap(file => {
            if (!scope.contains(file.path) || vault.getFileByPath(file.path) !== file) return [];
            const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
            const identity = tvImportSeriesIdentity(frontmatter, file.path);
            return identity ? [{file, frontmatter: {...frontmatter, tmdb_id: identity.tmdbId ? Number(identity.tmdbId) : undefined}}] : [];
        });
    }
    function bindMatches(verify: (id: number, match: TvSeriesMatch) => void): TvScopedImportPort {
        return context => {
            if (context !== pickerApp) throw new Error('Library: TV import context changed');
            const importer = bindImporter(app);
            return {...importer, async findSeries(id, canonical, flat) {
                const match = await importer.findSeries(id, canonical, flat);
                verify(id, match);
                return match;
            }};
        };
    }
    function confirm(targets: readonly TvPickerTarget[]): TvScopedImportPort {
        check();
        // A new picker row authorizes creation only. A series that appears
        // while the queue waits must never turn that choice into an edit.
        const expected = new Map<number, {file: TFile; path: string} | undefined>();
        for (const {file, id} of targets) {
            if (expected.has(id)) throw new Error('Library: select each TV show with a TMDB ID once');
            if (!file) {
                expected.set(id, undefined);
                continue;
            }
            const {path} = file;
            scope.requirePath(path);
            if (vault.getFileByPath(path) !== file) {
                throw new Error(`Library: TV series selection changed · ${path}`);
            }
            expected.set(id, {file, path});
        }
        return bindMatches((id, match) => {
            const target = expected.get(id);
            if (!expected.has(id) || match?.file !== target?.file || match?.path !== target?.path) {
                throw new Error(`Library: TV series selection changed · ${target?.path ?? match?.path ?? id}`);
            }
        });
    }
    async function confirmCompletion(targets: readonly TvPickerTarget[]): Promise<TvScopedImportPort> {
        check();
        const selected = new Map<number, {file?: TFile; path?: string}>();
        for (const {id, file} of targets) {
            if (!Number.isSafeInteger(id) || id <= 0 || selected.has(id)) {
                throw new Error('Library: select each TV show with a TMDB ID once');
            }
            const path = file?.path;
            if (path) scope.requirePath(path);
            selected.set(id, {file, path});
        }
        const notes = await bindImporter(app).seriesNotes();
        check();
        const expected = new Map<number, TvSeriesMatch>();
        for (const [id, target] of selected) {
            const matches = notes.filter(note => note.tmdbId === String(id));
            const match = matches[0];
            if (matches.length > 1 || target.file !== match?.file || target.path !== match?.path) {
                throw new Error(`Library: TV series selection changed · ${target.path ?? match?.path ?? id}`);
            }
            expected.set(id, match);
        }
        return bindMatches((id, match) => {
            const before = expected.get(id);
            if (!expected.has(id) || before?.file !== match?.file || before?.path !== match?.path || before?.before !== match?.before) {
                throw new Error(`Library: TV series selection changed · ${before?.path ?? match?.path ?? id}`);
            }
        });
    }
    check();
    const manual = (title: string, destination: string) => planManualTv(app, scope, active, title, destination);
    return {check, rows, confirm, confirmCompletion, manual, root: scope.root};
}
