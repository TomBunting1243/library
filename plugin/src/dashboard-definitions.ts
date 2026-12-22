import type {HubAction} from './native-hub-actions';
import type {Medium} from './media-lens-schemas';
import {MEDIA_NOUNS} from './dashboard-media-core';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';

export interface StatusDef {status: string; label: string; heading: string; tone: string;}
export interface BaseField {positive?: boolean; prop?: string; expr?: string; kind: 'enum' | 'text' | 'decade' | 'number' | 'bool' | 'flag';}
export interface MediaDef {
    key: Medium; label: string; noun: [string, string]; icon: string; folder: string; sheet: string; hubNote: string;
    facets: string[]; flags: string[]; statuses: StatusDef[];
    addTemplate: string; statusAddCommands?: Record<string, {id: string}>;
    create: Array<[label: string, command: HubAction, icon: string]>; sync: Array<[label: string, command: HubAction, icon: string]>;
    base: {scope: string[]; fields: Record<string, BaseField>; order: string[]; sorts: Record<string, [string, string]>};
}

export const WATCHED_EXPR = 'Status == "Completed"';
export const MEDIA: Record<Medium, MediaDef> = {
    movie: {
        key: 'movie', label: 'Movies', noun: MEDIA_NOUNS.movie, icon: 'film', folder: LEGACY_MEDIA_FOLDERS.movie,
        sheet: 'movie-add:local', hubNote: 'Library/Movies/Movies.md',
        facets: ['status', 'genre', 'decade', 'director', 'grade', 'playlist'], flags: ['favorite', 'watched', 'oscar'],
        statuses: [
            {status: 'Queue', label: 'Queue', heading: 'Queue', tone: 'blue'},
            {status: 'Backlog', label: 'Backlog', heading: 'Backlog', tone: 'orange'},
            {status: 'Index', label: 'Index', heading: 'Index', tone: 'purple'},
            {status: 'Completed', label: 'Watched', heading: 'Watched', tone: 'green'},
        ],
        addTemplate: 'Resources/Templates/Lens Preview/Lens - Add Media.md',
        statusAddCommands: {
            Queue: {id: 'add-movie-to-queue'}, Backlog: {id: 'add-movie-to-backlog'},
            Index: {id: 'add-movie-to-index'}, Completed: {id: 'add-movie-to-completed'},
        },
        create: [['New person', 'person', 'user-plus'], ['New playlist', 'playlist', 'list-plus']],
        sync: [['Sync release dates', 'lifecycle', 'calendar-sync']],
        base: {
            scope: ['file.folder == "Library/Movies"', 'note.tmdb_id != null'],
            fields: {
                status: {prop: 'Status', kind: 'enum'}, genre: {prop: 'Genres', kind: 'text'}, director: {prop: 'Director', kind: 'text'},
                cast: {prop: 'Starring', kind: 'text'}, decade: {prop: 'Year', kind: 'decade'}, year: {prop: 'Year', kind: 'number'},
                grade: {prop: 'Rating', kind: 'enum'}, playlist: {prop: 'Playlists', kind: 'text'}, download: {prop: 'download_status', kind: 'enum'},
                favorite: {prop: 'Favorite', kind: 'bool'},
                watched: {expr: WATCHED_EXPR, kind: 'flag'},
            },
            order: ['file.name', 'Year', 'Director', 'Rating', 'Status'],
            sorts: {'': ['file.ctime', 'DESC'], title: ['file.name', 'ASC'], year: ['Year', 'DESC'], grade: ['Rating', 'ASC'], rt: ['Rotten Tomatoes', 'DESC'], runtime: ['Runtime', 'ASC']},
        },
    },
    tv: {
        key: 'tv', label: 'TV', noun: MEDIA_NOUNS.tv, icon: 'tv', folder: LEGACY_MEDIA_FOLDERS.tv,
        sheet: 'tv-add:local', hubNote: 'Library/TV/TV.md',
        facets: ['status', 'genre', 'network', 'decade', 'airing', 'grade', 'playlist'], flags: ['favorite'],
        statuses: [
            {status: 'Watching', label: 'Watching', heading: 'Watching', tone: 'green'},
            {status: 'Queue', label: 'Queue', heading: 'Queue', tone: 'blue'},
            {status: 'Backlog', label: 'Backlog', heading: 'Backlog', tone: 'orange'},
            {status: 'Index', label: 'Index', heading: 'Index', tone: 'purple'},
            {status: 'Completed', label: 'Finished', heading: 'Finished', tone: 'green'},
        ],
        addTemplate: 'Resources/Templates/Lens Preview/Lens - Add TV.md',
        create: [['New playlist', 'playlist', 'list-plus']],
        sync: [['Sync release dates', 'lifecycle', 'calendar-sync']],
        base: {
            scope: ['file.inFolder("Library/TV")', 'note.Series == true', 'note.Season == null'],
            fields: {
                status: {prop: 'Status', kind: 'enum'}, genre: {prop: 'Genres', kind: 'text'}, network: {prop: 'Network', kind: 'text'},
                creator: {prop: 'Created By', kind: 'text'}, airing: {prop: 'Airing Status', kind: 'enum'}, seasons: {prop: 'Total Seasons', kind: 'number'},
                grade: {prop: 'Rating', kind: 'enum'}, favorite: {prop: 'Favorite', kind: 'bool'},
            },
            order: ['file.name', 'Network', 'Status'],
            sorts: {'': ['file.ctime', 'DESC'], title: ['file.name', 'ASC'], seasons: ['Total Seasons', 'DESC']},
        },
    },
    book: {
        key: 'book', label: 'Books', noun: MEDIA_NOUNS.book, icon: 'book-open', folder: LEGACY_MEDIA_FOLDERS.book,
        sheet: 'book-add:local', hubNote: 'Library/Books/Books.md',
        facets: ['status', 'author', 'genre', 'decade', 'playlist'], flags: ['favorite', 'started', 'reviewed', 'highlights'],
        statuses: [
            {status: 'Reading', label: 'Reading', heading: 'Reading', tone: 'green'},
            {status: 'Queue', label: 'Queue', heading: 'Queue', tone: 'blue'},
            {status: 'Backlog', label: 'Backlog', heading: 'Backlog', tone: 'orange'},
            {status: 'Wishlist', label: 'Wishlist', heading: 'Wishlist', tone: 'orange'},
            {status: 'Index', label: 'Index', heading: 'Index', tone: 'purple'},
            {status: 'Completed', label: 'Finished', heading: 'Finished', tone: 'green'},
        ],
        addTemplate: 'Resources/Templates/Lens Preview/Lens - Add Book.md',
        create: [['New playlist', 'playlist', 'list-plus']],
        sync: [],
        base: {
            scope: ['file.inFolder("Library/Books")', 'note.Type == "book"'],
            fields: {
                status: {prop: 'Status', kind: 'enum'}, author: {prop: 'Author', kind: 'text'}, genre: {prop: 'Genres', kind: 'text'},
                decade: {prop: 'Publish Year', kind: 'decade'}, year: {prop: 'Publish Year', kind: 'number'}, pages: {prop: 'Pages', kind: 'number'},
                playlist: {prop: 'Playlists', kind: 'text'}, favorite: {prop: 'Favorite', kind: 'bool'}, reviewed: {prop: 'Reviewed', kind: 'bool'},
                highlights: {expr: 'note["Readwise Sync Status"] == "mapped"', kind: 'flag'},
            },
            order: ['file.name', 'Author', 'Publish Year', 'Status', 'Progress'],
            sorts: {'': ['file.ctime', 'DESC'], title: ['file.name', 'ASC'], author: ['Author', 'ASC'], year: ['Publish Year', 'DESC'], pages: ['Pages', 'ASC']},
        },
    },
    game: {
        key: 'game', label: 'Games', noun: MEDIA_NOUNS.game, icon: 'gamepad-2', folder: LEGACY_MEDIA_FOLDERS.game,
        sheet: 'game-add:local', hubNote: 'Library/Video Games/Video Games.md',
        facets: ['status', 'platform', 'genre', 'franchise', 'decade', 'mode', 'playlist'], flags: ['favorite', 'started', 'steam'],
        statuses: [
            {status: 'In Progress', label: 'Playing', heading: 'Playing', tone: 'green'},
            {status: 'Queue', label: 'Queue', heading: 'Queue', tone: 'blue'},
            {status: 'Backlog', label: 'Backlog', heading: 'Backlog', tone: 'orange'},
            {status: 'Wishlist', label: 'Wishlist', heading: 'Wishlist', tone: 'orange'},
            {status: 'Index', label: 'Index', heading: 'Index', tone: 'purple'},
            {status: 'Completed', label: 'Finished', heading: 'Finished', tone: 'green'},
        ],
        addTemplate: 'Resources/Templates/Lens Preview/Lens - Add Game.md',
        create: [['New playlist', 'playlist', 'list-plus']],
        sync: [['Sync release dates', 'lifecycle', 'calendar-sync']],
        base: {
            scope: ['file.folder == "Library/Video Games"'],
            fields: {
                status: {prop: 'Status', kind: 'enum'}, platform: {prop: 'Platforms', kind: 'text'}, genre: {prop: 'Genres', kind: 'text'},
                mode: {prop: 'Game Modes', kind: 'text'}, franchise: {prop: 'Franchise', kind: 'text'}, developer: {prop: 'Developer', kind: 'text'},
                decade: {prop: 'Release Year', kind: 'decade'}, year: {prop: 'Release Year', kind: 'number'}, rating: {prop: 'IGDB Rating', kind: 'number'},
                length: {prop: 'HLTB Main', kind: 'number', positive: true}, metacritic: {prop: 'Metacritic Rating', kind: 'number'}, favorite: {prop: 'Favorite', kind: 'bool'},
            },
            order: ['file.name', 'Release Year', 'Primary Platform', 'Status', 'Rating'],
            sorts: {'': ['file.ctime', 'DESC'], title: ['file.name', 'ASC'], year: ['Release Year', 'DESC'], rating: ['IGDB Rating', 'DESC'], length: ['HLTB Main', 'ASC']},
        },
    },
};
