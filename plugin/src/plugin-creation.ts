import type {App, TFile} from 'obsidian';
import {listLoading} from './library-media-commands';
import {loadChunk} from './module-loader';
import {tvToday} from './tv-writer';
import {ProductionEdits} from './production-edits';
import type LibraryPlugin from './main';
import type {MediaFolderRevision} from './media-folders';

// New media notes: the catalog Add sheets' production creators and the one writer per medium and target they share.

export async function productionAdd(
    plugin: LibraryPlugin,
    medium: import('./media-creation').CreationMedium
): Promise<null | {add(request: Record<string, unknown>, label: string, presentation?: {silent?: boolean}): Promise<{files: TFile[]; undo: () => Promise<void>; createdPath?: string}>}> {
    if (medium === 'book' && ProductionEdits.usesScopedBooks(plugin.app)) throw new Error('Library: use a scoped Book Add route');
    if (plugin.disposed) return null;
    return bindProductionAdd(plugin.app, medium, await plugin.creationWriter(medium, 'production'));
}

/** Presents a created file and the exact Undo belonging to the writer that committed it. */
export function bindProductionAdd(
    app: App,
    medium: import('./media-creation').CreationMedium,
    writer: import('./media-creation').MediaCreationWriter,
    moviePlaylists?: import('./movie-add-playlists').MoviePlaylistChoices,
) {
    return {
        add: async (request: Record<string, unknown>, label: string, presentation?: {silent?: boolean; beforeCreate?: () => void}) => {
            const doc = await writer.prepare({
                ...request,
                medium,
                today: tvToday()
            } as unknown as import('./media-creation').CreationRequest, moviePlaylists);
            const result = await writer.commit([doc], label, {silent: presentation?.silent === true, captureCreatedFile: true,
                beforeCreate: presentation?.beforeCreate});
            const file = result.createdFile;
            if (!file || file.path !== doc.path || app.vault.getFileByPath(doc.path) !== file) {
                throw Object.assign(new Error('Library: the created note moved or was replaced'), {hasPartialWrites:true});
            }
            return {files: [file], undo: () => writer.undo(result.id), createdPath: doc.path, ...(medium === 'book' && typeof result.createdText === 'string' ? {createdText:result.createdText} : {}),
                ...(presentation?.beforeCreate ? {preflight: () => writer.preflightSelectedUndo(result.id)} : {})};
        }
    };
}

export async function productionAddMany(
    plugin: LibraryPlugin,
    medium: import('./media-creation').CreationMedium
): Promise<import('./list-add-writer').ListBatchWriter | null> {
    if (medium === 'book' && ProductionEdits.usesScopedBooks(plugin.app)) throw new Error('Library: use a scoped Book Add route');
    if (plugin.disposed) return null;
    // The legacy batch has no reviewed Movie destination. It may run only for the same unconfigured revision.
    const opening = medium === 'movie' ? plugin.readMediaFolderRevision() : undefined;
    const checkDestination = () => {
        if (!opening) return;
        const {revision, selection} = plugin.readMediaFolderRevision();
        if (opening.selection !== undefined || selection !== undefined || revision !== opening.revision) {
            throw new Error('Library: find titles in the selected Movie folder first');
        }
    };
    checkDestination();
    const writer = await plugin.creationWriter(medium, 'production');
    return {
        add: async (requests, label) => {
            checkDestination();
            if (!requests.length || requests.length > 50) throw new Error('Library: add between 1 and 50 titles');
            const docs = await Promise.all(
                requests.map(request =>
                    writer.prepare({...request, medium, today: tvToday()} as unknown as import('./media-creation').CreationRequest)
                )
            );
            const result = await writer.commit(docs, label, {silent: true, ...(opening ? {beforeCreate: checkDestination} : {})});
            const files = docs.map(doc => plugin.app.vault.getFileByPath(doc.path));
            if (files.some(file => !file)) {
                await writer.undo(result.id);
                throw new Error('Library: batch did not create every note');
            }
            return {files: files as TFile[], undo: () => writer.undo(result.id)};
        }
    };
}

const listSheets = new WeakMap<LibraryPlugin, Set<() => void>>();

function activeListSheets(plugin: LibraryPlugin): Set<() => void> {
    const existing = listSheets.get(plugin);
    if (existing) return existing;
    const active = new Set<() => void>();
    listSheets.set(plugin, active);
    plugin.register(() => {
        listSheets.delete(plugin);
        for (const dispose of active) dispose();
        active.clear();
    });
    return active;
}

export async function openListAdd(
    plugin: LibraryPlugin,
    options: import('./list-add').ListAddOptions = {},
    readFolders: () => MediaFolderRevision = () => plugin.readMediaFolderRevision(),
    readGameFolders?: () => MediaFolderRevision,
): Promise<void> {
    if (plugin.disposed) return;
    if (!plugin.api || !plugin.runtimeReady) return listLoading();
    const ownsSession = ProductionEdits.sessionGuard(plugin.app);
    const active = () => !plugin.disposed && ownsSession();
    const gameList = options.gameList;
    const chunk = await loadChunk<typeof import('./chunks/list-add')>('list-add');
    if (!active()) return;
    const api = plugin.api;
    chunk.openListAdd(
        {
            app: plugin.app,
            providers: api.providers,
            rows: medium => plugin.index.rows(medium),
            batch: medium => plugin.productionAddMany(medium),
            bookFolders: {readSelection: readFolders, active},
            movieFolders: {readSelection: readFolders, active},
            ...(readGameFolders ? {gameFolders: {readSelection: readGameFolders, active}} : {}),
            compat: plugin.compat,
            tvListActive: active,
            today: tvToday,
            cover: file =>
                api.images.display(
                    plugin.app.metadataCache.getFileCache(file)?.frontmatter?.display_cover ??
                        plugin.app.metadataCache.getFileCache(file)?.frontmatter?.Cover ??
                        '',
                    'cover',
                    file.path
                ),
            register: cleanup => {
                const sheets = activeListSheets(plugin);
                sheets.add(cleanup);
                return () => sheets.delete(cleanup);
            }
        },
        gameList ? {...options, gameList: {scope: gameList.scope, active: () => active() && gameList.active()}} : options
    );
}

export function creationWriter(
    plugin: LibraryPlugin,
    medium: import('./media-creation').CreationMedium,
    target: import('./media-creation').CreationTarget = 'preview'
): Promise<import('./media-creation').MediaCreationWriter> {
    const key = medium + ':' + target;
    let writer = plugin.creationWriters.get(key);
    if (!writer) {
        writer = import('./media-creation').then(({MediaCreationWriter}) => {
            if (plugin.disposed) throw new Error('Library: writer unavailable');
            const w = new MediaCreationWriter(plugin.app, medium, target, () => true);
            plugin.register(() => w.dispose());
            return w;
        });
        plugin.creationWriters.set(key, writer);
    }
    return writer;
}
