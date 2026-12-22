import {TFolder, type App} from 'obsidian';
import type {LibraryIndex, MovieIndexScope} from './lens-index';
import {resolveMediaFolder, type MediaFolderRevision} from './media-folders';
import type {Medium} from './media-lens-schemas';

interface MovieReadHost {
    readonly app: Pick<App, 'vault'>;
    readonly index: Pick<LibraryIndex, 'setMovieScope'>;
    readMediaFolderRevision(): MediaFolderRevision;
    watchMediaFolderRevision(listener: () => void): () => void;
}

function currentScope(host: MovieReadHost): MovieIndexScope {
    try {
        const {selection} = host.readMediaFolderRevision();
        return resolveMediaFolder(host.app.vault, 'movie', selection);
    } catch {
        // expected: an unconfirmed revision or unavailable vault lookup cannot admit Movie rows.
        return {path: undefined, problem: 'unavailable'};
    }
}

/** Opt-in for the joined Movie read/Add host. Bind after its initial settings are confirmed. */
export function bindMovieReadScope(host: MovieReadHost): () => void {
    return watchFolders(host, () => host.index.setMovieScope(currentScope(host)));
}

/** Shared discovery activation for a host whose Add routes accept the same selections. */
export function bindMediaReadScopes(host: Omit<MovieReadHost, 'index'> & {index: Pick<LibraryIndex, 'setMediaScopes'>},
    media: readonly Medium[] = ['movie', 'tv', 'book', 'game'], afterRefresh?: () => void): () => void {
    const unavailable = {path: undefined, problem: 'unavailable'} as const;
    const refresh = () => {
        let settings: MediaFolderRevision | undefined;
        try { settings = host.readMediaFolderRevision(); }
        catch { /* Discovery stays closed until the settings owner confirms its snapshot. */ }
        const scopes = Object.fromEntries(media.map(medium => {
            if (settings) {
                try {return [medium, resolveMediaFolder(host.app.vault, medium, settings.selection)];}
                catch { /* A failed vault lookup closes this medium only. */ }
            }
            return [medium, unavailable];
        }));
        host.index.setMediaScopes(scopes);
        afterRefresh?.();
    };
    return watchFolders(host, refresh);
}

function watchFolders(host: Pick<MovieReadHost, 'app' | 'watchMediaFolderRevision'>, refresh: () => void): () => void {
    const {vault} = host.app;
    const changedFolder = (file: unknown) => {if (file instanceof TFolder) refresh();};
    const refs = [vault.on('create', changedFolder), vault.on('rename', changedFolder), vault.on('delete', changedFolder)];
    const off = host.watchMediaFolderRevision(refresh);
    refresh();
    return () => {
        off();
        refs.forEach(ref => vault.offref(ref));
    };
}
