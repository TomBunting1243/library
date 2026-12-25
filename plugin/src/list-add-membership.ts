import {editorsAgree, UNSAVED_EDITOR} from './editor-write-guard';
import {NoteFeedback} from './undo-feedback';
import type {App, TFile} from 'obsidian';
import {checkOriginalMovieRoot} from './media-folders';
import {isScopedMovieChild, isScopedMovieNote} from './movie-note-eligibility';
import {playlistMembershipAction} from './playlist-membership-ownership';
import {playlistMembershipText} from './media-frontmatter';
import {playlistLink} from './production-playlists';
import {readBookCandidateFrontmatter, readScopedBookBytes} from './book-folder-replacement';
import {listMemberships, listTitleRole} from './list-add-playlists';
import type {MovieListReview} from './list-add-movies';

/** This grant covers one reviewed Movie and one additive membership. No status, queue or playlist edits. */
export async function addMovieMembership(app: App, review: MovieListReview, original: {file: TFile; path: string; text: string}, playlist: TFile,
    checkTarget: () => void, verifyTarget: () => Promise<void>) {
    const {file, text: before, path} = original;
    const fm = readBookCandidateFrontmatter(before);
    if (!listTitleRole(fm, 'movie') || !isScopedMovieNote(fm, path)) throw new Error('Library: the note is no longer a Movie');
    const after = playlistMembershipText(before, [...listMemberships(fm), playlistLink(playlist)]);
    const {vault} = app, action = playlistMembershipAction(playlist, file);
    const changed = () => new Error('Library: newer edits preserved · ' + path);
    const uncertain = (cause: unknown) => Object.assign(new NoteFeedback('Library: could not confirm the Movie change · check ' + path, [path], {cause}),
        {hasPartialWrites: true, uncertainPaths: [path]});
    const checkFile = () => {
        checkOriginalMovieRoot(vault, review.scope);
        if (file.path !== path || vault.getFileByPath(path) !== file || !isScopedMovieChild(file, review.scope)) throw changed();
    };
    const checkForward = () => {
        checkFile(); checkTarget();
        if (review.originals.has(file)) review.checkFile(file);
    };
    const read = async () => {
        checkFile();
        const text = await readScopedBookBytes(vault, file);
        checkFile();
        return text;
    };
    const checkRestore = () => {
        if (!review.active()) throw new Error('Library: session Undo is unavailable');
        checkFile();
        if (!action.owns()) throw changed();
    };
    const preflight = async () => {
        checkRestore();
        if (await read() !== after) throw changed();
        if (!editorsAgree(app,file,after)) throw Error(UNSAVED_EDITOR);
        checkRestore();
    };
    const restore = async (verify?: () => void) => {
        await preflight();
        checkRestore();
        let offered = false;
        try {
            const saved = await vault.process(file, current => {
                checkRestore();
                verify?.();
                if (current !== after) throw changed();
                if (!editorsAgree(app,file,current)) throw Error(UNSAVED_EDITOR);
                offered = true;
                return before;
            });
            if (!offered || saved !== before || await read() !== before) throw changed();
        } catch (error) {
            if (offered) throw uncertain(error);
            throw error;
        }
    };

    await verifyTarget();
    checkForward();
    let offered = false;
    try {
        const saved = await vault.process(file, current => {
            checkForward();
            if (!editorsAgree(app,file,current)) throw Error(UNSAVED_EDITOR);
            if (!action.unchanged() || current !== before) throw changed();
            action.claim(); offered = true;
            return after;
        });
        if (!offered || saved !== after) throw changed();
    } catch (error) {
        // A rejected write owns no replacement. Only the original bytes rule out a partial change.
        if (offered) {
            let settled: string;
            try { settled = await read(); }
            catch (readError) {
                throw uncertain(new AggregateError([error, readError], 'Could not verify the Movie after saving'));
            }
            if (settled !== before) throw uncertain(error);
        }
        throw error;
    }
    return {after, undo: Object.assign(restore, {preflight, rollback: restore})};
}
