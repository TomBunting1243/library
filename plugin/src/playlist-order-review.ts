import type {App, TAbstractFile, TFile} from 'obsidian';
import {readBookCandidateFrontmatter} from './book-folder-replacement';
import {canLinkMoviePlaylistFile, currentItemsOrder, isPlaylistMember, type ItemsEntry, type PlaylistState} from './playlist-model';

const changed = () => new Error('Library: playlist membership changed · review the titles again');

/** Re-resolve both generated links and the author's exact aliases at the point of use. */
export function verifyOrderLinks(app: App, playlist: TFile, text: string, order: readonly (ItemsEntry | TFile)[]) {
    const invalid = (cause?: unknown) => new Error('Library: could not write the exact Items links in ' + playlist.path, {cause});
    let parsed: ItemsEntry[];
    try {parsed = currentItemsOrder(app, playlist, text);}
    catch (cause) {throw invalid(cause);}
    if (parsed.length !== order.length || order.some((entry, index) => {
        const file = 'file' in entry ? entry.file : entry;
        return parsed[index].file !== file || app.vault.getFileByPath(file.path) !== file
            || ('link' in entry ? entry.link.startsWith('!') || parsed[index].link !== entry.link : !canLinkMoviePlaylistFile(file));
    })) throw invalid();
}

/** Read-only peers of an Items edit. Their bytes never become a write or Undo target. */
export function reviewOrderMembers(app: App, state: PlaylistState, members: readonly TFile[],
    read: (file: TFile) => Promise<string>, current: () => void,
    originals?: ReadonlyMap<TFile, {path: string; text: string}>) {
    const list = state.file, listPath = list.path, folder = state.memberFolder;
    const pins = members.map(file => {
        const {path, parent, stat: {mtime, ctime, size}} = file;
        const prior = originals?.get(file);
        if (originals && prior?.path !== path) throw changed();
        return {file, path, parent, mtime, ctime, size, text: prior?.text};
    });
    const watched = new Set<TAbstractFile>(members);
    let invalidated = false;
    const event = pins.length ? app.vault.on('modify', file => {
        if (watched.has(file)) invalidated = true;
    }) : undefined;
    const checkPin = (pin: typeof pins[number]) => {
        const {file} = pin;
        if (invalidated || list.path !== listPath || file.path !== pin.path || file.parent !== pin.parent
            || file.stat.mtime !== pin.mtime || file.stat.ctime !== pin.ctime || file.stat.size !== pin.size
            || !isPlaylistMember(app, list, file, folder)) throw changed();
    };
    const check = () => {
        current();
        for (const pin of pins) checkPin(pin);
    };
    const verify = async () => {
        for (const pin of pins) {
            current();
            checkPin(pin);
            const text = await read(pin.file);
            current();
            checkPin(pin);
            if (pin.text !== undefined && pin.text !== text) throw changed();
            if (!isPlaylistMember(app, list, pin.file, folder, readBookCandidateFrontmatter(text))) throw changed();
            pin.text = text;
        }
        check();
    };
    return {check, verify, includes: (file: TFile) => watched.has(file), close() {if (event) app.vault.offref(event);}};
}
