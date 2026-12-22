


export type HubKey = 'movie' | 'tv' | 'book' | 'game';
export interface HubSection {
    readonly hub: HubKey;
    readonly key: string;
    readonly path: string;
    readonly heading: string;
    readonly label: string;
    readonly name: string;
}


const hub = (hub: HubKey, title: string, path: string, sections: readonly (readonly [string, string, string?])[]): HubSection[] =>
    sections.map(([key, heading, label = heading]) => Object.freeze({hub, key, path, heading, label, name: `${title}: ${label}`}));

export const HUB_SECTIONS: readonly HubSection[] = Object.freeze([
    ...hub('movie', 'Movies', 'Library/Movies/Movies.md', [
        ['find', 'Find'],
        ['queue', 'Queue'],
        ['backlog', 'Backlog'],
        ['index', 'Index'],
        ['upcoming', 'Upcoming'],
        ['completed', 'Watched'],
        ['favorites', 'Favorites'],
        ['playlists', 'Playlists'],
        ['finished-playlists', 'Finished playlists'],
        ['lenses', 'Lenses', 'Search'],
    ]),
    ...hub('tv', 'TV', 'Library/TV/TV.md', [
        ['find', 'Find'],
        ['watching', 'Watching'],
        ['queue', 'Queue'],
        ['backlog', 'Backlog'],
        ['index', 'Index'],
        ['upcoming', 'Upcoming'],
        ['completed', 'Finished'],
        ['favorites', 'Favorites'],
        ['collections', 'Playlists'],
        ['finished-collections', 'Finished playlists'],
        ['lenses', 'Lenses', 'Search'],
    ]),
    ...hub('book', 'Books', 'Library/Books/Books.md', [
        ['find', 'Find'],
        ['reading', 'Reading'],
        ['queue', 'Queue'],
        ['backlog', 'Backlog'],
        ['wishlist', 'Wishlist'],
        ['index', 'Index'],
        ['upcoming', 'Upcoming'],
        ['completed', 'Finished'],
        ['favorites', 'Favorites'],
        ['playlists', 'Playlists'],
        ['lenses', 'Lenses', 'Search'],
    ]),
    ...hub('game', 'Games', 'Library/Video Games/Video Games.md', [
        ['find', 'Find'],
        ['in-progress', 'Playing'],
        ['queue', 'Queue'],
        ['backlog', 'Backlog'],
        ['wishlist', 'Wishlist'],
        ['index', 'Index'],
        ['upcoming', 'Upcoming'],
        ['completed', 'Finished'],
        ['favorites', 'Favorites'],
        ['playlists', 'Playlists'],
        ['finished-playlists', 'Finished playlists'],
        ['lenses', 'Lenses', 'Search'],
    ]),
]);
export const hubSectionCommandId = (section: Pick<HubSection, 'hub' | 'key'>): string => `hub-${section.hub}-${section.key}`;
export function hubSectionForCommand(id: string): HubSection | undefined {
    const bare = id.startsWith('jack-library:') ? id.slice('jack-library:'.length) : id;
    return HUB_SECTIONS.find(section => hubSectionCommandId(section) === bare);
}
export const hubSectionForKey = (hub: string, key: string): HubSection | undefined => HUB_SECTIONS.find(section => section.hub === hub && section.key === key);

// These stable destinations are supplied by an authored or legacy index.
const optionalKeys = new Set(['find', 'wishlist', 'upcoming', 'favorites', 'playlists', 'finished-playlists', 'collections', 'finished-collections']);
export const optionalHubSection = (section: HubSection): boolean => optionalKeys.has(section.key);
