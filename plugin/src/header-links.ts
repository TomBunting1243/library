import type {LibrarySettings} from './settings';

const quick = 'Quick note', wiki = 'Wikipedia', mc = 'Metacritic';
const screen = ['IMDb', wiki, 'Rotten Tomatoes', mc];
export const HEADER_LINKS = {
    movie: [quick, 'TMDB', 'Letterboxd', ...screen],
    tv: [quick, 'TMDB', ...screen],
    book: [quick, 'Open Library', 'Goodreads', wiki],
    game: [quick, mc, 'IGDB', wiki],
};
export type LinkMedium = keyof typeof HEADER_LINKS;
type Options = Pick<LibrarySettings, 'linkIcons' | 'headerLinks'>;

// Only deviations from the defaults are stored. In particular, enabling a TV
// source must never change the same source on a Movie or Game.
function defaultOn(medium: LinkMedium, label: string) {
    return label !== mc || medium === 'game';
}

export function linkEnabled(settings: Options, medium: LinkMedium, label: string): boolean {
    return settings.headerLinks?.[medium + '/' + label] ?? defaultOn(medium, label);
}

export function setLinkEnabled(settings: Options, medium: LinkMedium, label: string, on: boolean) {
    const key = medium + '/' + label;
    if (on !== defaultOn(medium, label)) (settings.headerLinks ??= {})[key] = on;
    else if (settings.headerLinks) {
        delete settings.headerLinks[key];
        if (!Object.keys(settings.headerLinks).length) delete settings.headerLinks;
    }
}
