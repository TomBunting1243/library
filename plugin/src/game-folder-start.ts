import type {Vault} from 'obsidian';
import {applyLibraryGameEdit, assertGameActionFields, hasLegacyPlaythroughs, LegacyPlaythroughs, type LibraryGameDraft} from './game-library-edits';
import {parseGameRuns} from './game-edits-core';
import {checkGameQueuePosition, scopedGameFiles, type GameFileTarget} from './game-folder-file';
import {isScopedGameNote} from './game-note-eligibility';
import {checkCurrentGameScope, type GameCreationScope} from './media-folders';
import {splitMediaFrontmatter} from './media-frontmatter';
import {keepBom, withoutBom} from './note-bom';
import {resolveFrontmatter} from './props';

/** Opening bytes drive the existing sheet and are the only preimage that Start may replace. */
export async function openScopedGameStart(vault: Vault, scope: GameCreationScope, target: GameFileTarget, alive: () => boolean, today: string) {
    const files = scopedGameFiles(vault, scope);
    const checkAlive = () => {if (!alive()) throw new Error('Library: Start playing is no longer available');};
    const check = () => {checkAlive(); checkCurrentGameScope(vault, scope); files.check(target);};
    const isGame = (fm: Record<string, unknown>) => isScopedGameNote(resolveFrontmatter(fm), scope.path);
    const changed = () => new Error(`Library: the Game changed; reopen Start playing · ${target.path}`);
    check();
    const before = await files.read(target);
    check();
    const {fm, body} = splitMediaFrontmatter(before);
    if (!isGame(fm)) throw new Error('Library: this is no longer an eligible Game note');
    checkGameQueuePosition(fm['Queue Position']);
    const frontmatter = resolveFrontmatter(fm);
    const content = withoutBom(before);
    const context = () => {
        if (hasLegacyPlaythroughs(body)) throw new LegacyPlaythroughs();
        const active = parseGameRuns(body, {...frontmatter, 'Date Started': frontmatter['Date Started'] ?? frontmatter['In Progress Started']}, today)
            .find(run => run.status === 'In Progress');
        return {started: active?.started, playthrough: active?.id, frontmatter};
    };
    let submitted = false;

    const save = async (draft: LibraryGameDraft, saveDate: string) => {
        check();
        if (submitted) throw new Error('Library: reopen Start playing before trying again');
        if (draft.mode !== 'start' || draft.retro) throw new Error('Library: choose a normal playthrough start');
        const changedText = applyLibraryGameEdit(content, draft, saveDate, undefined, isGame);
        assertGameActionFields(content, changedText);
        const after = keepBom(before, changedText);
        submitted = true;
        await files.publish(target, before, after, current => {
            check();
            if (!isGame(splitMediaFrontmatter(current).fm)) throw changed();
        }, 'save', changed);

        let available = true;
        return async () => {
            checkAlive();
            if (!available) throw new Error('Library: this Game Undo is no longer available');
            available = false;
            try {
                await files.publish(target, after, before, checkAlive, 'restore',
                    () => new Error('Library: newer Game edits prevent Undo'));
            } catch (error) {
                // Once restoration was offered, a missing acknowledgement supersedes this receipt.
                available = !(error instanceof Error && 'hasPartialWrites' in error);
                throw error;
            }
        };
    };
    return {before, context, frontmatter, checkBeforeOpen: check, save};
}
