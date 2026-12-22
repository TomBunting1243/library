import type {Episode} from './tv-model';

/** A season in progress has one next episode: the earliest unwatched one already aired. */
export function firstUnwatchedAired(episodes: readonly Readonly<Episode>[], today: string): number | null {
    if (!episodes.some(ep => ep.watched)) return null;
    return episodes.filter(ep => !ep.watched && !!ep.aired && ep.aired <= today).sort((a, b) => a.n - b.n)[0]?.n ?? null;
}
