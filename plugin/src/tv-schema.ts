/** Legacy TV vocabulary. Normalization is read-only: persisted spellings remain untouched. */
export type TvNoteKind = 'tv-show' | 'tv-season' | 'tv-episode';
export type TvStatus = 'Index' | 'Planning' | 'Want to Watch' | 'Backlog' | 'Queue' | 'Watching' | 'Completed' | 'Abandoned' | 'Waiting' | 'Upcoming' | 'Finished' | 'Dropped';
export type TvText = string | null;
export type TvTextList = string | Array<string | null> | null;
export type TvNumber = number | string | null;
export interface TvFrontmatter extends Record<string, unknown> {
    Title?: TvText; Type?: TvText; Status?: string | null; status?: TvText;
    tags?: TvTextList; cssclasses?: TvTextList; Cover?: TvText; Banner?: TvText;
    Rating?: TvText; Favorite?: boolean | null; 'Quick Note'?: TvText;
    'Date Added'?: TvText; 'Date Modified'?: TvText; 'Date Completed'?: TvText;
    'Date Finished'?: TvText; Finished?: TvText; Started?: TvText;
    download_status?: TvText; 'Download Status'?: TvText;
    arr_state?: TvText; arr_queue_status?: TvText; arr_last_synced?: TvText;
    arr_episode_file_count?: TvNumber; arr_episode_total?: TvNumber; arr_missing_episode_count?: TvNumber;
    plex_rating_key?: string | number | null; plex_in_library?: boolean | null; plex_added_at?: TvText;
    plex_play_count?: TvNumber; plex_last_watched?: TvText; plex_watch_progress?: string | number | null; plex_last_synced?: TvText;
    plex_episode_total?: TvNumber; plex_episode_watched?: TvNumber;
    sonarr_id?: TvNumber; arr_monitored?: boolean | null;
    tmdb_id?: number | string | null; TMDBId?: number | string | null;
}
export interface TvShowFrontmatter extends TvFrontmatter {
    Series?: boolean | string | null; 'TV Schema Version'?: number;
    'First Aired'?: TvText; 'First Air Date'?: TvText; 'Last Aired'?: TvText;
    release_date_precision?: TvText; release_date_type?: TvText; release_date_source?: TvText; 'Release Phase'?: TvText;
    Network?: TvTextList; 'Created By'?: TvTextList; Starring?: TvTextList; Genres?: TvTextList;
    'Total Seasons'?: TvNumber; 'Total Episodes'?: TvNumber; 'Airing Status'?: TvText; Progress?: TvNumber;
    SeriesStarted?: TvText; Collections?: TvTextList; 'Queue Position'?: TvNumber;
    deep_research_auto_queue?: TvText; notetoolbar?: TvText;
}
export interface TvSeasonFrontmatter extends TvFrontmatter {
    Show?: TvTextList; Season?: string | number | null; Episodes?: TvNumber;
    Network?: TvTextList; 'Created By'?: TvTextList; 'Date Aired'?: TvText; Aired?: number | string | null;
    'season-started'?: TvText; season_arr_state?: TvText;
    [key: `ep-${number}-rating`]: TvText;
    [key: `ep-${number}-watched`]: TvText;
    [key: `ep-${number}-favorite`]: boolean | null;
    [key: `ep-${number}-plex-play-count`]: TvNumber;
}
export interface TvEpisodeFrontmatter extends TvFrontmatter {
    Code?: TvText; Season?: number | string | null; 'Episode Number'?: TvNumber; Episode?: TvNumber;
    Director?: TvTextList; Writer?: TvTextList; 'Date Watched'?: TvText;
    Completed?: boolean | null; Review?: TvText; Summary?: TvText;
}
export const TV_SECTIONS = {
    show: ['## Remote Status', '## Series Review', '## Seasons', '### Season ', '## Credits', '### Cast', '### Production', '## Supporting Material', '### Read'],
    season: ['## Remote Status', '## Season Review', '## Episodes', '### Episode ', '#### Review', '## Read'],
    episode: ['## Review'],
} as const;

const scalar = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
/** Read a wiki link (including list-valued legacy links), without rewriting the source. */
export function normalizeTvLink(value: unknown): string {
    return scalar(Array.isArray(value) ? value[0] : value).replace(/^!?\[\[/u, '').replace(/\]\]$/u, '').split('|')[0].split('#')[0].replace(/\.md$/iu, '').trim();
}
const basename = (path: string): string => path.replace(/\\/gu, '/').split('/').pop()?.replace(/\.md$/iu, '').replace(/ \(Folio\)$/u, '') ?? '';
function tagsOf(value: unknown): string[] {
    return (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []).map(tag => scalar(tag).replace(/^#/u, ''));
}
function integer(value: unknown): number | null {
    if (typeof value !== 'number' && typeof value !== 'string' || scalar(value) === '') return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}
function codeParts(fm: Record<string, unknown>, path: string): RegExpMatchArray | null {
    return scalar(fm.Code).match(/^S(\d+)E(\d+)$/iu) ?? basename(path).match(/(?:^| - )S(\d+)E(\d+)(?: - |$)/iu);
}
/** A filename, code or TV tag may refine a TV declaration, never override a different note type. */
export function permitsTvInference(fm: Record<string, unknown>): boolean {
    return [fm.Type, fm.type].every(value => value == null || typeof value === 'string'
        && /^(?:tv(?:-show|-season|-episode)?)?$/iu.test(value.trim()));
}

export function tvNoteKind(fm: Record<string, unknown>, path = ''): TvNoteKind | null {
    const tags = tagsOf(fm.tags);
    if (codeParts(fm, path) || fm['Episode Number'] !== undefined || fm.Episode !== undefined || tags.includes('TV/Episode')) return 'tv-episode';
    if (tags.includes('TV/Season') || /\(Season \d+\)$/iu.test(basename(path)) || fm.Show !== undefined && fm.Season !== undefined) return 'tv-season';
    if (fm.Series === true || scalar(fm.Series).toLowerCase() === 'true' || tags.includes('TV/Series') || scalar(fm.Type).toLowerCase() === 'tv') return 'tv-show';
    return null;
}
export function tvEpisodeCode(seasonNumber: number, episodeNumber: number): string {
    if (integer(seasonNumber) === null || integer(episodeNumber) === null) throw new Error('Library: TV season and episode numbers must be nonnegative safe integers');
    return `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;
}
export interface TvIdentity {
    kind: TvNoteKind | null; tmdbId: string | null; seasonNumber: number | null; episodeNumber: number | null; code: string | null; showLink: string | null;
}
/** Filename fallbacks support legacy and preview notes; zero is a valid specials season. */
export function tvIdentity(fm: Record<string, unknown>, path = ''): TvIdentity {
    const kind = tvNoteKind(fm, path), parts = codeParts(fm, path);
    const seasonNumber = kind === 'tv-show' ? null : integer(scalar(fm.Season).split('/')[0]) ?? integer(parts?.[1]) ?? integer(basename(path).match(/\(Season (\d+)\)$/iu)?.[1]);
    const episodeNumber = kind !== 'tv-episode' ? null : integer(fm['Episode Number']) ?? integer(fm.Episode) ?? integer(parts?.[2]);
    const rawId = integer(fm.tmdb_id) ?? integer(fm.TMDBId);
    return {kind, tmdbId: rawId !== null && rawId > 0 ? String(rawId) : null, seasonNumber, episodeNumber,
        code: seasonNumber !== null && episodeNumber !== null ? tvEpisodeCode(seasonNumber, episodeNumber) : null,
        showLink: normalizeTvLink(fm.Show) || null};
}
