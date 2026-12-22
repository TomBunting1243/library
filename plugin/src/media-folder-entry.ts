import {Notice, type App} from 'obsidian';
import type LibraryPlugin from './main';
import {mountMediaFolderDialog, type MediaFolderDialogOptions} from './media-folder-dialog';
import type {MediaFolderSelection} from './media-folders';
import {previewMediaFolders} from './media-folder-preview';

type Settings = Pick<LibraryPlugin, 'readMediaFolders' | 'saveMediaFolders'> & Partial<Pick<LibraryPlugin, 'folioAppearance'>>;

/** Settings and first use share the same snapshot, on-demand preview and save transaction. */
export function openMediaFolderEntry(app: App, plugin: Settings, owner: HTMLElement, current: () => boolean,
    done: (saved?: MediaFolderSelection) => void, intent?: MediaFolderDialogOptions['intent']): () => void {
    let stopped = false, host: HTMLElement | undefined, dismiss: (() => void) | undefined;
    let unbind: (() => void) | undefined;
    const active = () => !stopped && current() && owner.isConnected;
    const dispose = () => {
        stopped = true;
        dismiss?.();
        unbind?.();
        unbind = undefined;
        host?.remove();
    };
    let confirmed: MediaFolderSelection | undefined;
    const finish = (saved?: MediaFolderSelection, message?: string) => {
        const visible = active();
        dispose();
        if (!current()) return;
        done(saved);
        if (visible && message) new Notice(message);
    };
    void (async () => {
        const saved = await plugin.readMediaFolders();
        if (!active()) {finish(); return;}
        const {vault} = app;
        host = owner.ownerDocument.body.createDiv();
        unbind = plugin.folioAppearance?.bind(host);
        dismiss = mountMediaFolderDialog(host, {
            vault, saved, requiredMedia: [], ownerActive: active, intent,
            preview: draft => previewMediaFolders(app, draft),
            readFolders: () => [...vault.getAllFolders()].sort((a, b) => a.path.localeCompare(b.path)),
            onSave: async (expected, next) => {
                const result = await plugin.saveMediaFolders(expected, next, active);
                if (result.kind === 'saved') confirmed = next;
                return result;
            },
            onClose: result => finish(result.kind === 'saved' ? confirmed : undefined, result.kind === 'saved' && !intent ? result.message : undefined),
        });
    })().catch(() => finish(undefined, 'Couldn’t load your folder choices. Open Media folders again.'));
    return dispose;
}
