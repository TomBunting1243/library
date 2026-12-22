
import {COMPANION_NOTES, MEDIA_LIBRARIES} from './library-nav';

const LIBRARY_OF: Readonly<Record<string, string>> = {
    movie: 'movie', 'tv-show': 'tv', 'tv-season': 'tv', 'tv-episode': 'tv', book: 'book', game: 'game',
};
const {article, podcast, youtube} = COMPANION_NOTES;
const companionNotes = new Map([
    ['article', article], ['podcast', podcast], ['podcast-show', podcast], ['podcast-episode', podcast],
    ['youtube-channel', youtube], ['youtube-video', youtube],
]);
export interface Crumb {text: string; link?: string; /** The name that can run long gives way first; the library and season keep theirs. */ shrinks?: boolean;}

/** The phone's crumb line for a kind. A library whose hub note is gone has no crumb, so a tap never makes an empty note. */
export function crumbChain(kind: string, parents: readonly Crumb[], hubExists: (path: string) => boolean): Crumb[] {
    const library = companionNotes.get(kind) ?? MEDIA_LIBRARIES.find(item => item.medium && item.medium === LIBRARY_OF[kind]);
    const hub: Crumb[] = library && hubExists(library.path) ? [{text: library.label, link: library.path.replace(/\.md$/u, '')}] : [];
    return [...hub, ...parents.map((parent, i) => ({...parent, shrinks: i === 0}))];
}
