import type {TmdbImage} from './providers/types';

export type ArtRole = 'poster' | 'banner';
export interface ArtOption {id: string; thumb: string; full: string; group: 'English' | 'Other' | '';}
export function tmdbArt(images: {posters?: TmdbImage[]; backdrops?: TmdbImage[]}, role: ArtRole): ArtOption[] {
    const seen = new Set<string>();
    return [...(images[role === 'poster' ? 'posters' : 'backdrops'] ?? [])]
        .filter(image => image.file_path?.startsWith('/') && !seen.has(image.file_path) && Boolean(seen.add(image.file_path)))
        .sort((a, b) => Number(b.iso_639_1 === 'en') - Number(a.iso_639_1 === 'en') || b.vote_average - a.vote_average || b.width - a.width)
        .map(image => ({id: image.file_path, group: image.iso_639_1 === 'en' ? 'English' : 'Other', thumb: `https://image.tmdb.org/t/p/${role === 'poster' ? 'w342' : 'w780'}${image.file_path}`, full: `https://image.tmdb.org/t/p/${role === 'poster' ? 'w500' : 'w1280'}${image.file_path}`}));
}
export function bookArt(covers: number[]): ArtOption[] {
    const options: ArtOption[] = [];
    for (const id of new Set(covers)) {
        if (!Number.isSafeInteger(id) || id <= 0) continue;
        const url = `https://covers.openlibrary.org/b/id/${id}-L.jpg`;
        options.push({id: `ol:${id}`, thumb: url, full: url, group: ''});
    }
    return options;
}
export function igdbArt(cover: string, artworks: string[]): ArtOption[] {
    return [...new Set([cover, ...artworks].filter(Boolean))].map(id => ({id, group: '', thumb: `https://images.igdb.com/igdb/image/upload/t_cover_big/${id}.jpg`, full: `https://images.igdb.com/igdb/image/upload/${id === cover ? 't_cover_big_2x' : 't_720p'}/${id}.jpg`}));
}
export function artName(base: string, role: ArtRole, existing: Iterable<string>): string {
    const safe = base.replace(/[\\/:*?"<>|\p{Cc}]/gu, '').replace(/^[. ]+|[. ]+$/gu, '') || 'Title', taken = new Set(Array.from(existing, name => name.toLowerCase()));
    for (let n = 1; ; n++) {const name = `${safe} - ${role} ${n}.jpg`; if (!taken.has(name.toLowerCase())) return name;}
}
