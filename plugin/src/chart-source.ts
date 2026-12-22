import type LibraryPlugin from './main';
import type {ChartDeps} from './chart-card';
import {captureChartData} from './chart-data';
import {captureQueueTitle} from './media-edit-scope';
import {isScopedMovieNote} from './movie-note-eligibility';
import {isScopedGameNote} from './game-note-eligibility';
import {resolveFrontmatter} from './props';
import {isTrackingNote} from './tracking-write-retired';

/** Capture a fresh source for each chart, including automatic Reading and Live Preview widgets. */
export function vaultCharts(plugin: LibraryPlugin): ChartDeps {
    const {app} = plugin;
    return {app, capture(file) {
        const {vault} = app, {path, parent} = file;
        const read = () => plugin.readMediaFolderRevision();
        const revision = read().revision;
        const selected = captureQueueTitle(app, file, read);
        const admitted = () => {
            if (!selected()) return false;
            const fm = resolveFrontmatter(app.metadataCache.getFileCache(file)?.frontmatter ?? {});
            return isScopedMovieNote(fm, path) || isScopedGameNote(fm, parent?.path ?? '');
        };
        return {app, ...captureChartData(vault, file, () =>
            !plugin.disposed && plugin.runtimeReady && app.vault === vault && read().revision === revision
            && file.parent === parent && !isTrackingNote(app, file) && admitted())};
    }};
}
