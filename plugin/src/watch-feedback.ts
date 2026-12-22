import {NoteFeedback} from './undo-feedback';
import {UNSAVED_EDITOR} from './editor-write-guard';
import {THEATER_CHANGED} from './watch-source';

export function watchUnconfirmed(error: unknown): boolean {
    return !!error && typeof error === 'object' && (
        ('hasPartialWrites' in error && error.hasPartialWrites === true) || 'uncertainPaths' in error);
}

/** Only known refusals can be shown verbatim. Storage and loader errors can include local paths. */
export function watchFeedback(error: unknown, stage: 'save' | 'theater' | 'open'): string {
    if (stage === 'save' && watchUnconfirmed(error)) {
        const warning = 'Couldn’t confirm the save. Check the movie note before logging this viewing again.';
        return error instanceof NoteFeedback && error.targets ? warning + ' ' + error.targets : warning;
    }
    const message = error instanceof Error ? error.message : '';
    switch (message) {
        case 'Movie changed. Reopen the note.':
        case THEATER_CHANGED:
        case UNSAVED_EDITOR:
        case 'The theater was removed. Choose a theater before saving.':
        case 'This film changed. Go back and choose it again.':
        case 'The film changed. Close and reopen this sheet.':
        case 'Choose or reconnect your Movies folder, then run Add again.':
            return message;
        case 'Library: the note changed; check again':
        case 'Library: the Movie changed. Reopen it to log a viewing.':
            return 'Movie changed. Reopen it to log a viewing.';
        case 'Library: selected Movie folder settings changed':
        case 'Library: selected Movie folder moved or was replaced':
        case 'Library: selected Movie folder is unavailable':
            return 'The movie or its folder changed. Reopen the movie to log a viewing.';
    }
    if (stage === 'open') return 'Couldn’t open this movie.';
    if (stage === 'theater') return 'Couldn’t add the theater.';
    switch (message) {
        case 'Library: Movie watch history needs review before logging.':
            return 'Movie watch history needs review before logging.';
        case 'Library: choose a Movie note with unambiguous properties.':
            return 'Check the movie note’s properties before logging this viewing.';
        case 'Library: a Movie change is already in progress. Try again.':
            return 'A movie change is already in progress. Try again.';
        case 'Watch history needs review before logging here.':
        case 'Choose a valid watched date no later than today.':
        case 'Choose a date no later than today.':
        case 'Choose a valid grade or leave it blank.':
        case 'Use a short, plain, single-line viewing note without links.':
        case 'Enter a service or format name.':
        case 'Enter a valid service or format.':
        case 'Check the viewing location.':
        case 'Review section needs review':
            return message;
        default: return 'Couldn’t save this viewing.';
    }
}
