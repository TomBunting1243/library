export type Json = null | boolean | number | string | Json[] | {[key: string]: Json};
export interface WatchProviders {results:Record<string,{link?:string;flatrate?:WatchProvider[];free?:WatchProvider[];ads?:WatchProvider[]}>;}
export interface WatchProvider {provider_name:string;display_priority:number;}
export interface TmdbImage {file_path: string; iso_639_1: string | null; vote_average: number; width: number; height: number;}
export interface Page<T> {page: number; total_pages: number; total_results: number; results: T[];}
export interface TmdbCredit {id: number; name: string; character?: string; job?: string; department?: string;}
export interface TmdbItem {id: number; title?: string; name?: string; original_title?: string; original_name?: string; overview?: string; poster_path?: string | null; backdrop_path?: string | null; release_date?: string; first_air_date?: string; vote_average?: number; vote_count?: number; genre_ids?: number[];}
export interface TmdbDetails extends TmdbItem {status?: string; next_episode_to_air?: {season_number: number; episode_number: number; air_date?: string | null} | null; last_episode_to_air?: {season_number: number; episode_number: number; air_date?: string | null} | null;imdb_id?: string | null; runtime?: number | null; episode_run_time?: number[]; number_of_seasons?: number; number_of_episodes?: number; genres?: Array<{id: number; name: string}>; credits?: {cast: TmdbCredit[]; crew: TmdbCredit[]}; external_ids?: {wikidata_id?: string | null;imdb_id?: string | null}; seasons?: Array<{id: number; name: string; season_number: number; episode_count: number; poster_path?: string | null}>;}
export interface TmdbSeason {id: number; name: string; season_number: number; episodes: Array<TmdbItem & {episode_number: number; season_number: number; air_date?: string; still_path?: string | null}>;}
export interface IgdbGame {id: number; name: string; summary?: string; storyline?: string; first_release_date?: number; rating?: number; total_rating?: number; cover?: {id?: number; image_id?: string; url?: string}; genres?: Array<{id: number; name: string}>; platforms?: Array<{id: number; name: string}>; involved_companies?: Array<{company: {id: number; name: string}; developer?: boolean; publisher?: boolean}>; websites?: Array<{url: string; category?: number}>;}
export interface OpenLibrarySearchItem {key: string; title: string; subtitle?: string; author_name?: string[]; first_publish_year?: number; cover_i?: number; isbn?: string[]; edition_key?: string[]; cover_edition_key?: string; publish_date?: string[]; publisher?: string[]; number_of_pages_median?: number; subject?: string[];}
export interface OpenLibrarySearch {numFound: number; start: number; docs: OpenLibrarySearchItem[];}
interface OpenLibraryDocument {key: string; title: string; subtitle?: string; description?: string | {value: string}; covers?: number[]; subjects?: string[];}
export interface OpenLibraryWork extends OpenLibraryDocument {authors?: Array<{author: {key: string}}>; first_publish_date?: string;}
export interface OpenLibraryEdition extends OpenLibraryDocument {
    works?: Array<{key: string}>; authors?: Array<{key: string}>; publishers?: string[]; publish_date?: string;
    number_of_pages?: number; isbn_10?: string[]; isbn_13?: string[];
}
export interface OpenLibraryBook {key?: string; title: string; subtitle?: string; subjects?: Array<{name: string; url?: string}>; url?: string; authors?: Array<{name: string; url?: string}>; number_of_pages?: number; publish_date?: string; publishers?: Array<{name: string}>; cover?: {small?: string; medium?: string; large?: string}; identifiers?: {openlibrary?: string[]; isbn_10?: string[]; isbn_13?: string[]};}
export interface ReaderDocument {id: string; url?: string; source_url?: string; title?: string; author?: string; category?: string; location?: string; summary?: string; site_name?: string; saved_at?: string; created_at?: string; updated_at?: string; first_opened_at?: string | null; reading_progress?: number; word_count?: number; parent_id?: string | null; tags?: {[name: string]: Json};}
export interface ReaderPage {count: number; nextPageCursor: string | null; results: ReaderDocument[];}

export type TmdbEndpoint = 'genre/movie/list' | 'genre/tv/list' | 'search/movie' | 'search/tv' | 'discover/movie' | 'discover/tv' | 'trending/movie/week' | 'trending/tv/week' | `movie/${number}` | `tv/${number}` | `find/tt${number}`;
export interface TmdbGenres {genres: Array<{id: number; name: string}>;}
export interface TmdbFind {movie_results: TmdbItem[]; tv_results: TmdbItem[]; person_results?: Json[]; tv_episode_results?: Json[]; tv_season_results?: Json[];}
export type TmdbResponse = Page<TmdbItem> | TmdbDetails | TmdbGenres | TmdbFind;
/** APICALYPSE projects fields; only id is guaranteed for the generic route. */
export type IgdbQueryRow = Partial<IgdbGame> & {id: number; game?: number | IgdbGame; uid?: string; category?: number;};

export interface TmdbPersonMatch {id: number; name: string; known_for_department?: string;}
export interface TmdbPersonCredit extends TmdbItem {media_type?: string; character?: string; episode_count?: number; department?: string; job?: string;}
export interface TmdbPerson extends TmdbPersonMatch {
    birthday?: string | null;
    deathday?: string | null;
    place_of_birth?: string | null;
    gender?: number;
    popularity?: number;
    imdb_id?: string | null;
    profile_path?: string | null;
    biography?: string | null;
    combined_credits: {cast: TmdbPersonCredit[]; crew: TmdbPersonCredit[]};
}

export interface GoogleVolumeInfo {
    title: string; subtitle?: string; authors?: string[]; publisher?: string; publishedDate?: string;
    description?: string; pageCount?: number; categories?: string[]; language?: string;
    industryIdentifiers?: Array<{type: 'ISBN_10' | 'ISBN_13'; identifier: string}>;
    imageLinks?: {thumbnail?: string; smallThumbnail?: string};
}
/** One specific Google edition. The book link is constructed from the verified ID, never the response URL. */
export interface GoogleVolume {source: 'googleBooks'; id: string; sourceUrl: string; volumeInfo: GoogleVolumeInfo;}
