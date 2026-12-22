import {reconcileMarkdownGrade} from './markdown-grade';
import {bindWatchServices, rememberWatchService} from './watch-services';
import {serviceName, theaterChoice, WATCH_MODES} from './watch-source';
import type {TheaterServiceFactory} from './theater-create';
import type {App, TFile} from 'obsidian';
import {isTheaterFile, theaterMarker} from './theater-model';
import movieLibraryUtils from '../vendor/add-media/MovieLibraryUtils.js';
import {captureMovieCreationScope, checkCurrentMovieScope, checkOriginalMovieRoot, pathKey, validComponent, type MediaFolderRevision} from './media-folders';
import {isScopedMovieChild, isScopedMovieNote, scopedMovieProviderIds} from './movie-note-eligibility';
import type {MediaCreationWriter} from './media-creation';
import {createMoviePlaylistChoices} from './movie-add-playlists';
import {planMovieAddRewatch} from './movie-add-watch';
import {appendMovieReview, deferMovieReview} from './movie-folder-log-plan';
import {renderMovie} from './movie-writer';
import {bindProductionAdd} from './plugin-creation';

export type MovieAddCreationHost = ReturnType<typeof createMovieAddCreationHost>;

type MovieProviderDetails = {
    id?: unknown;
    tmdb_id?: unknown;
    imdb_id?: unknown;
    external_ids?: {imdb_id?: unknown};
};
type MovieMatch<Row> = {kind: 'none' | 'ambiguous'} | {kind: 'match'; row: Row};

function movieProviderMatcher<Row>(candidates: readonly {row: Row; ids: readonly string[]}[]) {
    const byId = new Map<string, (typeof candidates)[number][]>();
    for (const candidate of candidates) {
        for (const id of candidate.ids) {
            const matches = byId.get(id);
            if (matches) matches.push(candidate);
            else byId.set(id, [candidate]);
        }
    }

    const provider = (id: string) => id.split(':', 1)[0];
    return (...snapshots: MovieProviderDetails[]): MovieMatch<Row> => {
        const ids = [...new Set(snapshots.flatMap(metadata => [
            ...scopedMovieProviderIds({tmdb_id: metadata.id, imdb_id: metadata.imdb_id}),
            ...scopedMovieProviderIds({tmdb_id: metadata.tmdb_id, imdb_id: metadata.external_ids?.imdb_id}),
        ]))];
        if (new Set(ids.map(provider)).size !== ids.length) return {kind: 'ambiguous'};

        const matches = new Set(ids.flatMap(id => byId.get(id) ?? []));
        if (matches.size === 0) return {kind: 'none'};
        if (matches.size > 1) return {kind: 'ambiguous'};
        const [match] = matches;
        if (match.ids.some(id => byId.get(id)!.length > 1
            || ids.some(remote => provider(remote) === provider(id) && remote !== id))) {
            return {kind: 'ambiguous'};
        }
        return {kind: 'match', row: match.row};
    };
}

/** Host-only opt-in for the production Movie sheet. Opening the sheet binds its candidates to one confirmed selection. */
export function createMovieAddCreationHost(app: App, readSelection: () => MediaFolderRevision) {
    let disposed = false;
    const writers = new Set<MediaCreationWriter>();
    let current: ReturnType<typeof capture> | undefined;

    function capture() {
        const scope = captureMovieCreationScope(app.vault, readSelection);
        const check = () => {
            if (disposed) throw new Error('Library: Add Media closed');
            checkCurrentMovieScope(app.vault, scope);
        };
        const isChild = (file: TFile) => isScopedMovieChild(file, scope);
        const isMovie = (file: TFile) => isChild(file)
            && isScopedMovieNote(app.metadataCache.getFileCache(file)?.frontmatter ?? {}, file.path);
        const checkFile = (file: TFile, path: string) => {
            check();
            if (file.path !== path || app.vault.getFileByPath(path) !== file || !isMovie(file)) {
                throw new Error('Library: selected Movie note changed');
            }
        };
        let writer: Promise<MediaCreationWriter> | undefined;
        // Share the writer and its Undo history across a folder revision, never the sheet's choices.
        function openSheet() {
            const playlists = createMoviePlaylistChoices(app, scope, check);
            return {
                check,
                folderPath: scope.path,
                watchModes: WATCH_MODES,
                serviceName,
                bindServices: (input: HTMLInputElement) => bindWatchServices(app, input),
                rememberService: (name: string) => rememberWatchService(app, name),
                async addTheater(factory: TheaterServiceFactory, signal: AbortSignal, admit: () => boolean) {
                    const active = () => {
                        try {check(); return !signal.aborted && admit();}
                        catch {return false;}
                    };
                    check();
                    const {openTheaterPicker} = await import('./theater-picker');
                    if (!active()) return null;
                    const receipt = await openTheaterPicker(app, factory, signal, active, () => scope.path);
                    return receipt && active() ? theaterChoice(app, receipt) : null;
                },
                isTheater: (file: TFile) => isTheaterFile(app, file),
                theaterMarker,
                manualPath(title: string) {
                    // A title-only filename is independent of status and watch details.
                    const name = renderMovie({title}, 'Index', undefined).path.split('/').pop()!;
                    if (!validComponent(name) || pathKey(name) === 'resume_session.md') throw new Error('Choose a different Movie title');
                    return scope.path + '/' + name;
                },
                playlistChoices: playlists.choices,
                files() {
                    check();
                    return app.vault.getMarkdownFiles().filter(isMovie);
                },
                checkFile,
                async existing(file: TFile, path: string, expectedProviderIds: readonly string[], links: readonly string[], ...remote: MovieProviderDetails[]) {
                    const guard = await playlists.review(links);
                    checkFile(file, path);
                    const verifyRemoteMatch = remote.length ? (population: readonly {file: TFile; frontmatter: Record<string, unknown>}[]) => {
                        const match = movieProviderMatcher(population.map(note => ({
                            row: note.file,
                            ids: scopedMovieProviderIds(note.frontmatter),
                        })))(...remote);
                        if (match.kind === 'ambiguous') throw new Error('Movie provider identity is ambiguous');
                        if (match.kind !== 'match' || match.row !== file) throw new Error('Movie Add: selected movie identity changed.');
                    } : undefined;
                    const active = () => !disposed;
                    return {
                        active,
                        expectedPath: path,
                        // Only the validated replacement transaction may write outside the command preview.
                        scopedExisting: movieLibraryUtils.bindReplacement(app, active, {
                            file, path, expectedProviderIds, check: guard, verifyPlaylists: guard.verifyBytes, isChild,
                            resolveAuthoredPlaylist: (link: string) => guard.resolveAuthored?.(link, path),
                            checkOriginal: () => checkOriginalMovieRoot(app.vault, scope),
                            isMovie: isScopedMovieNote,
                            appendMovieReview, deferMovieReview, planMovieAddRewatch,
                            projectTitleGrade: (before: string, after: string, firstTitleGrade: boolean) => reconcileMarkdownGrade(app, before, after, firstTitleGrade),
                            providerIds: scopedMovieProviderIds, verifyRemoteMatch,
                        }),
                    };
                },
                providerIds: scopedMovieProviderIds,
                movieProviderMatcher,
                async add(request: Record<string, unknown>, label: string, beforeCreate?: () => void) {
                    check();
                    writer ??= import('./media-creation').then(({MediaCreationWriter}) => {
                        check();
                        const scopedWriter = new MediaCreationWriter(app, 'movie', 'production', () => !disposed, undefined, scope);
                        writers.add(scopedWriter);
                        return scopedWriter;
                    }).catch((error: unknown) => {
                        // A later request can retry an admission failure.
                        writer = undefined;
                        throw error;
                    });
                    const production = bindProductionAdd(app, 'movie', await writer, playlists);
                    return production.add(request, label, {silent: true, beforeCreate});
                },
            };
        }
        return {check, openSheet};
    }

    return {
        open() {
            if (disposed) throw new Error('Library: Add Media closed');
            if (current) {
                try {
                    current.check();
                    return current.openSheet();
                } catch {
                    // The next sheet must obtain a confirmed selection. Older sheets keep their original scope and Undo.
                    current = undefined;
                }
            }
            current = capture();
            return current.openSheet();
        },
        dispose() {
            disposed = true;
            current = undefined;
            for (const writer of writers) writer.dispose();
            writers.clear();
        },
    };
}
