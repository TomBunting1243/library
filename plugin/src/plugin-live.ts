import {onRecentChanges} from './undo-toast';
import type {createApi} from './api';
import type LibraryPlugin from './main';

/** The public Now pane uses local media and recent changes. */
export function startLive(
    plugin: LibraryPlugin,
    api: ReturnType<typeof createApi>['api'],
    current: () => boolean
): Promise<void> {
    if (!current()) return Promise.resolve();
    plugin.nowDeps = {
        app: plugin.app,
        index: plugin.index,
        images: api.images,
        onUndoChange: onRecentChanges,
        openRecent: () => plugin.openRecent(),
        openSetup: () => {if (current()) plugin.openLibrarySetup();}
    };
    return Promise.resolve();
}
