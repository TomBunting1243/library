import type {Vault} from 'obsidian';
import type {MediaFolderRevision} from './media-folders';
import {captureBookFolderScope, type BookFolderScope} from './book-folder-scope';

export interface BookBatchScope {
    readonly folder?: BookFolderScope;
    readonly active: () => boolean;
}

/** Capture when the action is offered, before opening a menu, picker or confirmation. */
export function captureBookBatchScope(vault: Vault, read: (() => MediaFolderRevision) | undefined,
    active: () => boolean): BookBatchScope | undefined {
    if (!read) return undefined;
    try {return {folder: captureBookFolderScope(vault, read), active};}
    catch {return {active};} // An unavailable Books selection still permits operations on other media.
}
