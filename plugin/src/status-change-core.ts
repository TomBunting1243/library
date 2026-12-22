import type {ProductionPatch} from './production-edits';
import type {Medium} from './media-lens-schemas';

const common = ['Queue', 'Backlog', 'Index', 'Completed', 'Upcoming'];
const extra: Record<Medium, readonly string[]> = {
    movie: ['Complete', 'Finished'],
    game: ['In Progress', 'Wishlist', 'Abandoned', 'Complete', 'Finished'],
    book: ['Reading', 'Wishlist', 'Abandoned'],
    tv: ['Planning', 'Want to Watch', 'Waiting', 'Watching', 'Abandoned', 'Unwatched', 'Watched', 'Finished', 'Complete'],
};

function mediumOf(fm: Record<string, unknown>): Medium | undefined {
    const type = fm.Type ?? fm.type;
    if (typeof type !== 'string') return;
    switch (type.trim().toLowerCase()) {
        case 'movie': return 'movie';
        case 'game': case 'video game': return 'game';
        case 'book': return 'book';
        case 'tv': case 'tv-show': case 'tv-season': case 'tv-episode': return 'tv';
    }
}

/** A matching legacy tag can follow its status. Other tags belong to the user. */
export function statusMirrors(fm: Record<string, unknown>, value: string, medium = mediumOf(fm)): ProductionPatch {
    const patch: ProductionPatch = {};
    if (Object.hasOwn(fm, 'status')) {
        if (Object.hasOwn(fm, 'Status') && fm.status !== fm.Status) throw Error('Conflicting Status and status properties need review.');
        patch.status = value;
    }
    const old = fm.Status ?? fm.status;
    if (typeof old !== 'string' || old === value || !(common.includes(old) || medium && extra[medium].includes(old))) return patch;
    const from = 'Status/' + old, to = 'Status/' + value;
    if (fm.tags === from) patch.tags = to;
    else if (Array.isArray(fm.tags) && fm.tags.includes(from) && fm.tags.every(tag => typeof tag === 'string')) {
        patch.tags = fm.tags.map(tag => tag === from ? to : tag);
    }
    return patch;
}

export function statusPatch(fm: Record<string, unknown>, value: string): ProductionPatch {
    const patch: ProductionPatch = {Status: value, ...statusMirrors(fm, value)};
    if (value !== 'Queue' && Object.hasOwn(fm, 'Queue Position')) patch['Queue Position'] = undefined;
    if (value !== 'Backlog' && Object.hasOwn(fm, 'Backlog Position')) patch['Backlog Position'] = undefined;
    return patch;
}
