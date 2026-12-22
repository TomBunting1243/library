import {resolveProperty} from './props';

export const MOVIE_VIEWING_NOTE_LIMIT = 280;
export const plainMovieNote = (value: string) =>
    !/[\p{Cc}\p{Cs}\uFFFD\u2028\u2029[\]{}<>`]|%%|\$=|\w+:\/\/|www\.|obsidian:|mailto:|#\s*(?:rewatches|completion\s+history)\b/iu.test(value);

export function validMovieViewingNote(value: unknown): boolean {
    return typeof value === 'string' && value.length <= MOVIE_VIEWING_NOTE_LIMIT && plainMovieNote(value);
}

export function movieViewingNoteError(value: string): string | null {
    if (validMovieViewingNote(value)) return null;
    const extra = value.length - MOVIE_VIEWING_NOTE_LIMIT;
    if (extra > 0) return 'Remove ' + extra + (extra === 1 ? ' character.' : ' characters.');
    const breaks = value.match(/\r\n|[\n\r\u2028\u2029]/gu)?.length ?? 0;
    if (breaks) return breaks === 1 ? 'Remove the line break.' : 'Remove the line breaks.';
    if (/\[\[|\w+:\/\/|www\.|obsidian:|mailto:/iu.test(value)) return 'Remove the link.';
    return 'Remove formatting or special characters.';
}

export function hasPlace(raw: unknown): boolean {
    return Array.isArray(raw) ? raw.length > 0 : raw != null && raw !== '';
}

/** Until the first watch is dated these properties belong to the title, not the new event. */
export function hasUndatedMovieDetails(fm: Record<string, unknown>): boolean {
    return hasPlace(fm.Theater) || ['Rating', 'Viewing Notes'].some(key =>
        resolveProperty(fm, key).present.some(name => fm[name] != null && fm[name] !== ''));
}

export function needsLocatedMovieRow(fm: Record<string, unknown>): boolean {
    return hasUndatedMovieDetails(fm) || Array.isArray(fm.Rewatches) && fm.Rewatches.length === 0;
}
