import {NEWER_EDITOR, UNSAVED_EDITOR} from './editor-write-guard';
import {WishlistDisabledError} from './wishlist';

/** Writer-supplied targets only. Adapter messages and paths from exception text never become feedback. */
export class NoteFeedback extends Error {
    readonly targets: string;
    constructor(message: string, paths: readonly string[], options?: ErrorOptions) {
        super(message, options);
        this.targets = paths.filter(path => path && !/[\\:\r\n]/u.test(path)
            && path.split('/').every(part => part && part !== '.' && part !== '..')).join(', ');
    }
}

function tvChanged(message: string): boolean {
    return message === 'Library: the TV note changed' || message.startsWith('Library: the TV note changed · ') || message.startsWith('Library: TV logging target changed · ');
}

/** Constructed only from TV transaction notes and fixed recovery wording. */
export class TvLogFeedback extends Error {
    readonly feedback: string;
    constructor(message: string, options?: ErrorOptions) {
        super('Library: ' + message, options);
        this.feedback = message[0].toUpperCase() + message.slice(1);
    }
}

/** The page writer supplies its original vault-relative path, never an adapter message. */
export class PageUndoFailure extends Error {
    constructor(path: string, cause: unknown) {
        super('Couldn’t confirm Undo. Check ' + path + ' and Trash before continuing.', {cause});
    }
}

function partial(error: unknown): boolean {
    return !!error && typeof error === 'object' && (
        ('hasPartialWrites' in error && error.hasPartialWrites === true) || 'uncertainPaths' in error);
}

/** The note was restored; deleting its downloaded image might break a peer. */
export class RetainedPoster extends Error {
    readonly hasPartialWrites = true;
    readonly uncertainPaths: readonly string[];
    constructor(note: string, image: string) {
        super('Kept the downloaded poster because another vault file might use it: ' + image);
        this.uncertainPaths = Object.freeze([note, image]);
    }
}

export function undoFailure(error: unknown, label?: string): string {
    if (error instanceof RetainedPoster) return error.message;
    if (error instanceof TvLogFeedback) return error.feedback;
    if (error instanceof NoteFeedback && error.targets) {
        if (!partial(error)) return 'Can’t undo, the note changed · ' + error.targets;
        if (error.message.startsWith('Library: verified changes undone · check ')) return 'Verified changes undone · check ' + error.targets;
        if (error.message.startsWith('Library: Undo incomplete · retry verified changes · check ')) return 'Undo incomplete · retry verified changes · check ' + error.targets;
        if ('retryableUndo' in error && error.retryableUndo === true) return 'Undo interrupted. Check ' + error.targets + ' before retrying.';
        return 'Couldn’t confirm Undo. Check ' + error.targets + ' before continuing.';
    }
    if (error instanceof PageUndoFailure) return error.message;
    const uncertain = 'Couldn’t confirm Undo. Check the affected notes before continuing.';
    if (partial(error)) {
        return error instanceof Error && 'duplicateCleanup' in error && error.duplicateCleanup === true
            ? 'Some changes may have been restored. Check the notes, their links and Trash before continuing.'
            : uncertain;
    }
    const message = error instanceof Error ? error.message : '';
    if (tvChanged(message)) return 'The TV note changed. Reopen the note.';
    switch (message) {
        case 'Library: a newer Book edit prevents Undo':
        case 'Library: newer Book edits prevent Undo':
            return label ? label + ' · can’t undo, the note changed' : 'Can’t undo, the note changed';
        case NEWER_EDITOR: return NEWER_EDITOR;
        case 'The edits couldn’t be verified. Check the open note.': return message;
        case 'Newer edits prevent Undo':
        case 'Library: newer edits prevent Undo':
        case 'Library: newer changes prevent Undo':
        case 'Library: the note changed; check again':
        case 'Can’t undo, the note changed':
        case 'file changed':
            if (label) return label + ' · can’t undo, the note changed';
            return message.endsWith('edits prevent Undo') ? 'Newer edits prevent Undo' : 'Can’t undo, the note changed';
        case 'Library: Undo unavailable':
        case 'Undo unavailable': return 'Undo unavailable';
        case 'Library: a Movie change is already in progress. Try again.': return 'A movie change is already in progress. Try again.';
        case 'Library: Movie Undo failed. Try again.': return 'Movie Undo failed. Try again.';
        case 'Library: a Book is still being saved. Try Undo again.': return 'A Book is still being saved. Try Undo again.';
        case 'Library: the Movie changed. Reopen it to log a viewing.': return 'Can’t undo, the note changed';
        default: return uncertain;
    }
}

/** Callers include ordinary saves, lookups and draft actions. Unknown errors use their own action’s copy. */
export function toastMessage(error: unknown, fallback = 'Couldn’t undo that'): string {
    if (error instanceof TvLogFeedback) return error.feedback;
    if (error instanceof NoteFeedback && error.targets) {
        if (error.message.startsWith('Library: could not verify whether the Book was saved · check ')) {
            return 'Could not verify whether the Book was saved · check ' + error.targets;
        }
        return 'Check ' + error.targets + ' before continuing.';
    }
    if (partial(error)) return 'Some changes may have been saved. Check the affected notes before continuing.';
    if (error instanceof WishlistDisabledError) return error.message;
    const message = error instanceof Error ? error.message : '';
    if (tvChanged(message)) return 'The TV note changed. Reopen the note.';
    if (/^Library: selected (?:Books|Movie|TV|Games?) folder (?:settings changed|moved or was replaced|is unavailable)$/u.test(message)) {
        return 'Selected ' + message.slice('Library: selected '.length);
    }
    if (message.startsWith('Library: cannot write an exact link to ') || message.startsWith('Library: cannot write the exact Items links in ')
        || message.startsWith('Library: ') && message.endsWith(" has a link that can't be resolved")) return 'Check the links in the playlist’s Items section.';
    if (/^\d+ titles? (?:is|are) outside /u.test(message)) return 'Titles outside this folder need review. Check their Playlists links.';
    switch (message) {
        case 'Library: the TV season could not be identified': return 'The TV season could not be identified. Reopen the note.';
        case 'Library: the TV episode changed or its air date needs review · reopen the page':
        case 'Library: the TV episode changed · reopen the action':
        case 'Library: legacy episode grade needs review':
        case 'Library: playlist membership changed · review the titles again':
        case 'Library: playlist unavailable · find titles again':
        case 'Library: a selected playlist changed; reopen Movie Add':
        case 'Library: Movies folder contents changed · find titles again':
            return message[9].toUpperCase() + message.slice(10);
        case UNSAVED_EDITOR:
        case NEWER_EDITOR:
        case 'Can’t undo, the note changed':
        case 'Save your edits and reopen Add highlight.':
        case 'Check the Book type.':
        case 'Reopen Add highlight from this Book.':
        case 'Check the Highlights section in this Book before adding a passage.':
        case 'Use a plain passage and a separate, single-line note.':
        case 'This passage is already in Highlights.':
        case 'Choose today or an earlier date':
        case 'Check the Date Watched property before changing the date.':
        case 'Rereads table needs review':
        case 'Watch history needs review before logging here.':
            return message;
        case 'Library: the note changed':
        case 'Library: the note changed; check again':
        case 'file changed': return 'The note changed';
        case 'Library: newer edits prevent Undo': return 'Newer edits prevent Undo';
        case 'Library: read failed': return 'Read failed';
        case 'Library: change this title one at a time': return 'Change this title one at a time';
        case 'Library: log this Book one at a time': return 'Log this book one at a time';
        case 'Finish or abandon the active playthrough first.': return message;
        default: return fallback;
    }
}
