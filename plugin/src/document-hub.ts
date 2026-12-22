export type HubShelf = 'active' | 'off';
export const defaultShelf = (medium: string): HubShelf => medium === 'movie' ? 'off' : 'active';

export function hubBlock(medium: string, shelf?: HubShelf, section?: string): string {
    return '```library\nview media-hub ' + JSON.stringify({medium,section,shelf}) + '\n```';
}

/** Keep legacy controls available to saved layouts and authored indexes. */
export function hubControls(medium: string): Record<string, string> {
    const now = medium === 'movie' ? 'Up next' : medium === 'tv' ? 'Watching'
        : medium === 'book' ? 'Reading' : medium === 'game' ? 'Playing' : '';
    if (!now) return {};
    const controls: Record<string, string> = {overview: 'Title and actions', counts: 'Section counts'};
    if (medium === 'game') controls.lengths = 'Backlog by length';
    return {...controls, attention: 'Waiting on you', now: `${now} shelf`};
}
