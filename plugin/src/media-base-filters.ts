import {stringValue} from './lens';
import type {Medium} from './media-lens-schemas';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';

export const quote = (value: unknown) => JSON.stringify(stringValue(value));
export const accessor = (prop: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/u.test(prop) ? `note.${prop}` : `note[${quote(prop)}]`);
export type BaseFilter = string | {or: string[]};
export const firstProperty = (keys: string[]) => keys.reduceRight((fallback, key) =>
    `if(file.hasProperty(${quote(key)}), ${accessor(key)}, ${fallback})`, 'null');
export function scopedBaseFilters(medium: Medium, folder: string, purpose: 'lens' | 'playlist' = 'lens'): BaseFilter[] {
    const declared = firstProperty(['Type', 'type']);
    const type = `if(${declared} != null, ${declared}.toString().trim().lower(), "")`;
    const eq = (value: string) => `${type} == ${quote(value)}`;
    const direct = `file.folder == ${quote(folder)}`;
    const recursive = `file.path.startsWith(${quote(folder + '/')})`;
    const md = 'file.ext == "md"';
    const tvRoles = ['!file.hasProperty("Season")', '!file.hasProperty("Episode")', '!file.hasProperty("Episode Number")',
        '!if(note.Code, /^S[0-9]+E[0-9]+$/i.matches(note.Code.toString().trim()), false)',
        '!/( - |^)S[0-9]+E[0-9]+( - |$)|\\(Season [0-9]+\\)( \\(Folio\\))?$/i.matches(file.basename)',
        '!if(note.tags, list(note.tags).containsAny("TV/Season", "TV/Episode"), false)'];
    if (medium === 'book') return [md, recursive, eq('book')];
    if (medium === 'tv') return [md, recursive, `!file.path.lower().startsWith(${quote((folder + '/Playlists/').toLowerCase())})`,
        'file.basename.lower() != "resume_session"', {or: [eq(''), eq('tv'), eq('tv-show')]},
        {or: [eq('tv'), ...(purpose === 'playlist' ? [eq('tv-show')] : []), 'if(note.Series, note.Series.toString().trim().lower() == "true", false)',
            'if(note.tags, list(note.tags).containsAny("TV/Series", "#TV/Series"), false)']},
        ...tvRoles];
    if (medium === 'game') return [md, direct, {or: [eq('game'), eq('video game'),
        ...(folder === LEGACY_MEDIA_FOLDERS.game ? [eq('')] : [])]}, firstProperty(['Status', 'status'])];
    const tmdb = firstProperty(['tmdb_id', 'TMDBId', 'TMDB ID']);
    const imdb = firstProperty(['imdb_id', 'IMDBId', 'IMDB ID']);
    const validTmdb = `if(${tmdb} != null, /^[0-9]+$/.matches(${tmdb}.toString().trim()), false)`;
    const movieID = `if(${validTmdb}, number(${tmdb}) > 0 && number(${tmdb}) <= 9007199254740991, false)`;
    const imdbID = `if(${imdb} != null, /^tt[0-9]+$/i.matches(${imdb}.toString().trim()), false)`;
    // Bases can drop a missing property under direct negation. Match isScopedMovieNote's truthy preview guard.
    return [md, direct, 'file.basename.lower() != "resume_session"', 'if(note.jack_preview_of, false, true)', ...tvRoles,
        '!if(note.tags, list(note.tags).contains("TV/Series"), false)',
        '!if(note.Series, note.Series.toString().trim().lower() == "true", false)',
        {or: [eq('movie'), `(${eq('')} && (${movieID} || ${imdbID}))`]}];
}
export const yamlFilter = (filter: BaseFilter, indent: number): string => {
    const pad = ' '.repeat(indent);
    if (typeof filter === 'string') return `${pad}- ${filter.includes(': ') || filter.startsWith('!') || filter.includes('#') ? `'${filter.replace(/'/gu, "''")}'` : filter}`;
    return [`${pad}- or:`, ...filter.or.map(expr => yamlFilter(expr, indent + 4))].join('\n');
};

export function playlistBaseFilters(medium: Medium, memberRoot: string) {
    const filters = scopedBaseFilters(medium, memberRoot, 'playlist');
    const add = (...rules: string[]) => {for (const rule of rules) if (!filters.includes(rule)) filters.push(rule);};
    add('file.basename.lower() != "resume_session"', 'if(note.jack_preview_of, false, true)',
        '!file.hasProperty("Playlist Kind")', '!file.hasProperty("Season")',
        '!file.hasProperty("Episode")', '!file.hasProperty("Episode Number")',
        '!if(note.tags, list(note.tags).containsAny("TV/Season", "TV/Episode"), false)',
        'if(file.hasProperty("Type") && file.hasProperty("type"), note.Type.toString().trim().lower() == note.type.toString().trim().lower(), true)',
        'if(note.Playlists, list(note.Playlists).contains(this), false)');
    if (medium === 'book') add('file.path.lower() != "library/books/books.md"');
    if (medium === 'book' || medium === 'game') add('!if(note.tags, list(note.tags).contains("TV/Series"), false)',
        '!if(note.Series, note.Series.toString().trim().lower() == "true", false)');
    return filters;
}
