import type {TFile, TFolder} from 'obsidian';
import {pathKey} from './media-folders';
import {resolveProperty} from './props';
import {tvNoteKind} from './tv-schema';

export function isScopedMovieChild(file: TFile, scope: {readonly path: string; readonly folder: TFolder}): boolean {
    const slash = file.path.lastIndexOf('/');
    return file.extension === 'md' && file.parent === scope.folder && file.path.slice(0, slash) === scope.path
        && pathKey(file.path.slice(slash + 1)) !== 'resume_session.md' && !tvNoteKind({}, file.path);
}

function providerValue(fm: Record<string, unknown>, key: string, legacy: string): unknown {
    const {spelling,value} = resolveProperty(fm,key);
    // The scoped Movie index also admits these older spaced spellings.
    return spelling === undefined ? fm[legacy] : value;
}

export function scopedMovieProviderIds(fm: Record<string, unknown>): string[] {
    const tmdb = providerValue(fm,'tmdb_id','TMDB ID');
    const imdb = providerValue(fm,'imdb_id','IMDB ID');
    const tmdbText = typeof tmdb === 'number' || typeof tmdb === 'string' ? String(tmdb).trim() : '';
    const tmdbNumber = Number(tmdbText);
    const imdbText = typeof imdb === 'string' ? imdb.trim() : '';
    const ids: string[] = [];
    if (/^\d+$/u.test(tmdbText) && Number.isSafeInteger(tmdbNumber) && tmdbNumber > 0) ids.push('tmdb:' + tmdbNumber);
    if (/^tt\d+$/iu.test(imdbText)) ids.push('imdb:' + imdbText.toLowerCase());
    return ids;
}

export function isScopedMovieNote(fm: Record<string, unknown>, path: string): boolean {
    const type = resolveProperty(fm,'Type').value ?? '';
    if (typeof type !== 'string' || fm.jack_preview_of || fm.Season !== undefined || tvNoteKind(fm,path)) return false;
    const declared = type.trim().toLowerCase();
    return declared ? declared === 'movie' : scopedMovieProviderIds(fm).length > 0;
}
