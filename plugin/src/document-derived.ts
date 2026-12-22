const tv = ['summary', 'history', 'details', 'air-dates', 'credits'] as const;
export const DERIVED_BLOCKS = {
    movie: ['history', 'details', 'connections'],
    book: ['reading-log', 'details', 'connections'],
    game: ['progress', 'details', 'credits', 'connections'],
    'tv-show': [...tv, 'seasons', 'connections'],
    'tv-season': [...tv, 'episodes'],
    'tv-episode': [...tv, 'in-season', 'review']
} as const;

export type DocumentBlock = typeof DERIVED_BLOCKS[keyof typeof DERIVED_BLOCKS][number];
