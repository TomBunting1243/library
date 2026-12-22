import {completionMonthEntry} from './completion-month';
import {openNowSafely} from './library-media-commands';
import {reportError} from './error-report';
import * as obsidian from 'obsidian';
import {STALLED_DAYS, keepMark} from './engaged';
import {loadChunk} from './module-loader';
import {installSelectionScope, onHubSelection} from './hub-selection';
import {libraryBasesRegistrations} from './bases-views';
import {yearBasesRegistrations} from './year-shell';
import {EditorSurfaces} from './editor-surfaces';
import {NOW_VIEW, NowView} from './now-view';
import {tvToday} from './tv-writer';
import type LibraryPlugin from './main';
import type {createApi} from './api';
import type {ModuleLoader} from './module-loader';
import {QueuePartialError, type QueueJournal} from './queue-journal';
import {captureOrderScope} from './base-order';
import {undoToast} from './undo-toast';
import {RANK_FIELD} from './year-model';
import type {MediaFolderRevision} from './media-folders';

/** What onload hands the hub surfaces. */
export interface HubViewsContext {
    current: () => boolean;
    bridge: ReturnType<typeof createApi>;
    modules: ModuleLoader;
    queueJournal: QueueJournal;
    readBookFolders?: () => MediaFolderRevision;
}

/**
 * The hub surfaces: the year notes' and Library's Bases views, a tab selection's bar,
 * and the Now pane (registered when the app is first idle) with its ribbon icon.
 */
export function registerHubViews(plugin: LibraryPlugin, context: HubViewsContext): void {
    const {current, bridge, modules, queueJournal, readBookFolders} = context;
    if (readBookFolders) plugin.register(installSelectionScope(plugin.app, readBookFolders, (medium, file) =>
        current() && plugin.index.isReady && plugin.index.isScopedMember(medium, file)));

    if (typeof plugin.registerBasesView === 'function') {
        const undoRank = (id: string) => {
            if (!current() || plugin.disposed) throw Error('Undo unavailable');
            return queueJournal.retryYearRank(id);
        };
        for (const [id, registration] of yearBasesRegistrations({
            app: plugin.app,
            images: bridge.api.images,
            thumbnails: plugin.thumbnails,
            captureBooks: active => captureOrderScope(plugin.app, readBookFolders, () => active() && current() && !plugin.disposed, (medium, file) => plugin.index.isScopedMember(medium, file)),
            watchOrder: refresh => plugin.index.on('changed', refresh),
            orderMember: (medium, file) => plugin.index.isScopedMember(medium, file),
            editMany: async (items, label, books, peers) => {
                if (!books) throw Error('The selection changed. Review the notes and try again.');
                try {
                    const changes = items.map(({file, patch, expectedPath, expectedRank, expectedMedium}) => {
                        const value = patch[RANK_FIELD];
                        return {file, rank: value === undefined ? null : Number(value), expectedPath, expectedRank, expectedMedium};
                    });
                    const result = await queueJournal.setYearRanks(changes, books, peers);
                    if (result.changed) undoToast(label, () => undoRank(result.id));
                    return result;
                } catch (error) {
                    if (!(error instanceof QueuePartialError)) throw error;
                    undoToast(error.message, () => undoRank(error.undoId));
                    throw error;
                }
            },
            quickSheet: file => plugin.editorSurfaces.quickSheet(file),
            today: () => tvToday()
        }))
            plugin.registerBasesView(id, registration);
    }

    plugin.register(() => {
        for (const dispose of plugin.selectionBars) dispose();
        plugin.selectionBars.clear();
    });
    plugin.register(
        onHubSelection(async selection => {
            try {
                const m = await loadChunk<typeof import('./chunks/hub-batch')>('hub-batch');
                if ((readBookFolders && !current()) || plugin.disposed || !selection.host.isConnected) {
                    selection.clear();
                    return;
                }
                const dispose = m.mountSelectionBar(selection, {
                    app: plugin.app,
                    ...(readBookFolders ? {bookFolders: readBookFolders, journal: queueJournal} : {}),
                    watchSelection: readBookFolders && (refresh => {
                        const index = plugin.index.on('changed', refresh);
                        const folders = plugin.watchMediaFolderRevision(refresh);
                        return () => {index(); folders();};
                    }),
                    resumed: file => {
                        void plugin.sorted.set(file.path, keepMark(Date.now(), STALLED_DAYS), true).catch(error => {
                            reportError('runtime', error);
                        });
                    },
                    disposed: done => {
                        plugin.selectionBars.delete(done);
                    }
                });
                plugin.selectionBars.add(dispose);
            } catch (error) {
                new obsidian.Notice('Library is still loading · try again in a moment');
                throw error;
            }
        })
    );
    if (typeof plugin.registerBasesView === 'function') {
        const monthEntry = completionMonthEntry(
            () => plugin.editorSurfaces,
            () => plugin.runtimeReady && !plugin.disposed
        );
        const services = {
            app: plugin.app,
            index: plugin.index,
            modules,
            images: bridge.api.images,
            thumbnails: plugin.thumbnails,
            journal: queueJournal,
            bookFolders: readBookFolders,
            readPlaylistFolders: readBookFolders,
            watchPlaylistFolders: (listener: () => void) => plugin.watchMediaFolderRevision(listener),
            ready: () => plugin.readyPromise ?? Promise.resolve(false),
            setStatus: (file: obsidian.TFile, status: string) => plugin.rowStatus(file, status),
            quickSheet: (file: obsidian.TFile, options?: Parameters<EditorSurfaces['quickSheet']>[1]) =>
                plugin.editorSurfaces.quickSheet(file, options),
            get openCompletionMonth() {
                return monthEntry.openCompletionMonth;
            }
        };
        for (const [id, registration] of libraryBasesRegistrations(services)) plugin.registerBasesView(id, registration);
    }



    const idle = (fn: () => void) => {
        const w = window as Window & {requestIdleCallback?: (cb: () => void, o?: {timeout: number}) => number};
        if (w.requestIdleCallback) w.requestIdleCallback(fn, {timeout: 1000});
        else window.setTimeout(fn, 50);
    };
    idle(() => {
        if (current())
            plugin.registerView(
                NOW_VIEW,
                leaf =>
                    new NowView(leaf, async () => {
                        if (!(await (plugin.readyPromise ?? Promise.resolve(false))) || !plugin.nowDeps)
                            throw new Error('Library: Now is not ready');
                        return plugin.nowDeps;
                    })
            );
    });
    plugin.addRibbonIcon('library', 'Library: Open Now', () => {
        openNowSafely(plugin);
    });
}
