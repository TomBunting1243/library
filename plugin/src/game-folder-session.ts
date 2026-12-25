import {logPulseFor} from './log-saved-pulse';
import type {TFile} from 'obsidian';
import type {GameBridgeDeps} from './production-bridge-game';
import {scopedGameFiles, type GameFileStamp, type GameFileTarget} from './game-folder-file';
import {openScopedGameStart} from './game-folder-start';
import {inspectFolderGame, prepareFolderPlay, type FolderPlayMode} from './game-folder-session-state';
import {checkCurrentGameScope, LEGACY_MEDIA_FOLDERS, pathKey, type GameCreationScope} from './media-folders';
import {undoToast} from './undo-toast';

const busy = new WeakSet<TFile>();
const changed = () => new Error('Library: the Game changed. Reopen the note.');
const newer = () => new Error('Library: newer Game edits prevent Undo');

/** A visible entry supplies both identities. No title lookup, command fallback or
 * recapture of the current folder is available on this path. */
export async function playGameInFolder(
    deps: Pick<GameBridgeDeps, 'app' | 'playSheet' | 'today' | 'alive'>,
    target: GameFileTarget & GameFileStamp,
    scope: GameCreationScope,
    mode: FolderPlayMode,
) {
    const logged = logPulseFor();
    const {file} = target, {vault} = deps.app;
    const files = scopedGameFiles(vault, scope);
    const alive = () => deps.alive();
    const checkAlive = () => {if (!alive()) throw new Error('Library: this Game action is no longer available');};
    const current = () => {checkAlive(); checkCurrentGameScope(vault, scope); files.check(target);};
    const opening = () => {current(); files.checkStamp(file, target, changed);};
    if (mode !== 'start' && mode !== 'session') throw new Error('Library: unsupported Game action');
    if (busy.has(file)) return;
    busy.add(file);
    try {
        opening();
        if (pathKey(scope.path) === pathKey(LEGACY_MEDIA_FOLDERS.game)) throw new Error('Library: choose a configured Game folder');
        const today = deps.today();
        // Start also invokes its lifetime guard inside process. Once it commits,
        // its Undo owns the new bytes and no longer depends on the opening stamp.
        let startSaved = false;
        const ownsStart = () => {
            if (!startSaved) files.checkStamp(file, target, changed);
            return alive();
        };
        const start = mode === 'start' ? await openScopedGameStart(vault, scope, target, ownsStart, today) : undefined;
        const before = start?.before ?? await files.read(target);
        opening();
        const context = inspectFolderGame(before, scope.path, mode, today);
        const title = context.frontmatter.Title;
        const name = typeof title === 'string' && title.trim() ? title.trim() : file.basename;
        const input = await deps.playSheet(file, mode, context, opening);
        if (!input) return;
        opening();
        if (input.mode === 'finish') {
            // Closing a run requires the same complete history that enabled the choice.
            // The guarded process still compares the bytes again at publication.
            if (mode !== 'session' || !context.finishFrom || await files.read(target) !== before) throw changed();
            opening();
        }
        const date = deps.today();
        const {draft, after} = prepareFolderPlay(before, scope.path, mode, input, date);
        const restore = async (verify: () => void) => {
            files.check(target);
            await files.publish(target, after, before, verify, 'restore', newer);
        };
        const undoStart = start ? await start.save(draft, date) : undefined;
        if (start) startSaved = true;
        else await files.publish(target, before, after, opening, 'save', changed);

        // Publish verifies acknowledgement, exact readback and original identity.
        // Only a verified save may be rolled back if the entry expired during I/O.
        try {current();}
        catch (stale) {
            try {await restore(() => {});}
            catch (cause) {
                throw Object.assign(new Error('Library: could not restore the Game. Check ' + target.path, {cause}), {hasPartialWrites: true});
            }
            throw stale;
        }
        let available = true;
        const undo = async () => {
            checkAlive();
            if (!available) throw new Error('Library: this Game Undo is no longer available');
            if (busy.has(file)) throw Object.assign(new Error('Library: finish the current Game action first'), {retryableUndo: true});
            busy.add(file);
            available = false;
            try {
                if (undoStart) {
                    files.check(target);
                    await undoStart();
                } else await restore(checkAlive);
            } finally {busy.delete(file);}
        };
        const label = start ? ' · Playing' : draft.mode === 'finish' ? ' · Playthrough finished' : ' · Session logged';
        const receipt = undoToast(name + label, undo, 'Undo', {active: alive});
        if (before !== after) logged(receipt);
        return undo;
    } finally {busy.delete(file);}
}
