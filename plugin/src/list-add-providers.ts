import {lookupBookCatalogues, reviewCatalogueBook, type BookLookupInfo, type ReviewedSeed} from './list-add-books';
import type {BulkEntry} from './media-lens-schemas';
import type {Providers} from './providers';
import type {CreationRequest} from './media-creation';
import type {IgdbGame, TmdbDetails, TmdbFind, TmdbItem} from './providers/types';
import {malformedGoogleListEntry, matchLine, type ListCandidate, type ListMedium} from './list-add';
import type {TvListShow} from './list-add-tv';
import {scopedGameProviderId} from './game-note-eligibility';

const movieCandidate = (item: TmdbItem): ListCandidate => ({id: String(item.id), title: item.title ?? item.name ?? '', year: (item.release_date ?? item.first_air_date ?? '').slice(0, 4), fact: 'credits' in item ? (item as TmdbDetails).credits?.crew.filter(person => person.job === 'Director' || person.job === 'Creator').map(person => person.name).join(', ') ?? '' : '', cover: item.poster_path ? `https://image.tmdb.org/t/p/w342${item.poster_path}` : ''});
const gameCandidate = (item: IgdbGame): ListCandidate => ({id: String(item.id), title: item.name, year: item.first_release_date ? String(new Date(item.first_release_date * 1000).getUTCFullYear()) : '', fact: item.platforms?.map(platform => platform.name).join(', ') ?? '', cover: item.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${item.cover.image_id}.jpg` : ''});
/** Provider facade only: credentials, retries and rate limits stay in api.providers. */
export class ListProviders {
    private books = new WeakMap<ListCandidate, ReviewedSeed>();
    private television = new Map<string, TmdbDetails>();
    constructor(private providers: Providers, readonly medium: ListMedium) {}
    private remember(item: TmdbDetails, expected: number): ListCandidate {
        if (this.medium === 'tv') this.television.set(String(item.id), item);
        else {
            if (!Number.isSafeInteger(expected) || expected <= 0 || item.id !== expected) throw new Error('Library: Movie identity changed');
            return {...movieCandidate(item), imdbId: item.imdb_id ?? item.external_ids?.imdb_id ?? undefined};
        }
        return movieCandidate(item);
    }
    tvShows(candidates: readonly ListCandidate[]): TvListShow[] {
        return candidates.map(candidate => {
            const item = this.television.get(candidate.id);
            if (!item) throw new Error('Library: TV details unavailable');
            const date = item.first_air_date ?? '';
            return {source: 'search', id: item.id, name: item.name || candidate.title, date, year: date.slice(0, 4) || 'TBA', releaseYear: date.slice(0, 4) || 'TBA', overview: item.overview ?? '', poster: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : '', backdrop: item.backdrop_path ? `https://image.tmdb.org/t/p/w780${item.backdrop_path}` : '', network: '', networks: [], status: '', rank: 0, popularity: (item as TmdbDetails & {popularity?: number}).popularity ?? 0, voteCount: item.vote_count ?? 0, voteAverage: item.vote_average ?? 0, genreNames: item.genres?.map(genre => genre.name) ?? []};
        });
    }
    async lookup(entry: BulkEntry, current = () => true, info: BookLookupInfo = {}, openOnly = false): Promise<ListCandidate[]> {
        const {providers: p, medium} = this, link = entry.link;
        if (medium === 'book') {
            if (malformedGoogleListEntry(entry)) {info.note = 'Invalid Google Books volume link.'; return [];}
            const books = await lookupBookCatalogues(p, entry.title, link, current, false, info, openOnly);
            return books.map(seed => {
                const bookKind = seed.reviewedGoogle ? 'Google edition' : seed.id.startsWith('/books/') ? 'Edition' : 'Work';
                const candidate: ListCandidate = {
                    id: seed.id, title: seed.title, bookKind, rank: seed.rank, verifiedWork: seed.verifiedWork, isbn10: seed.isbn10, isbn13: seed.isbn13,
                    year: seed.published?.match(/\d{4}/u)?.[0] ?? '', cover: seed.cover ?? '',
                    fact: [seed.authors.join(', '), bookKind].filter(Boolean).join(' · '),
                };
                if (link?.source === 'isbn') candidate.verifiedIsbn = link.id;
                this.books.set(candidate, seed);
                return candidate;
            });
        }
        if (link) {
            if (link.medium && link.medium !== medium) return [];
            if ((medium === 'movie' || medium === 'tv') && link.source === 'tmdb') return [this.remember(await p.tmdb.details(medium, Number(link.id)), Number(link.id))];
            if ((medium === 'movie' || medium === 'tv') && link.source === 'imdb') {
                const result = await p.tmdb.request(`find/${link.id}` as `find/tt${number}`, {external_source: 'imdb_id'}) as TmdbFind;
                const choices = [];
                for (const item of (medium === 'movie' ? result.movie_results : result.tv_results).slice(0, 5)) {
                    const choice = this.remember(await p.tmdb.details(medium, item.id), item.id);
                    if (choice.imdbId && choice.imdbId.toLowerCase() !== link.id.toLowerCase()) continue;
                    choices.push(choice);
                }
                return choices;
            }
            return [];
        }
        if (/https?:\/\//iu.test(entry.line)) return [];
        if (medium === 'movie' || medium === 'tv') {
            const candidates = (await p.tmdb.search(medium, entry.title)).results.map(movieCandidate), match = matchLine(entry, candidates);
            // Search responses have no director/creator. Fetch the one match or the five choices, within this lookup lane.
            const display = match.candidates;
            for (const item of display) {
                const details = this.remember(await p.tmdb.details(medium, Number(item.id)), Number(item.id));
                Object.assign(item, details);
            }
            return candidates;
        }
        return (await p.igdb.search(entry.title)).map(gameCandidate);
    }
    async details(candidate: ListCandidate, status: string, today: string, scopedGames = false): Promise<Omit<CreationRequest, 'medium'>> {
        const {providers: p, medium} = this;
        if (medium === 'movie') {
            const id = Number(candidate.id);
            const details = await p.tmdb.details('movie', id), current = this.remember(details, id);
            if (current.imdbId !== candidate.imdbId || (current.title || candidate.title) !== candidate.title || current.year !== candidate.year) {
                throw new Error('Library: Movie details changed');
            }
            return {metadata: {...details, title: details.title || candidate.title}, status, today};
        }
        if (medium === 'game') {
            const id = scopedGameProviderId(candidate.id);
            if (scopedGames && !id) throw new Error('Library: invalid reviewed Game identity');
            const metadata = await p.igdb.details(Number(candidate.id));
            if (!metadata || (scopedGames && scopedGameProviderId(metadata.id) !== id)) throw new Error('Library: couldn’t get details');
            return {metadata: scopedGames ? structuredClone(metadata) : metadata, status, today, finish: {grade: '', date: today}};
        }
        if (medium === 'tv') throw new Error('Library: TV uses its import job');
        const known = this.books.get(candidate);
        if (!known || known.id !== candidate.id) throw new Error('Library: couldn’t get details');
        const metadata = await reviewCatalogueBook(p, known, candidate.verifiedIsbn);
        return {metadata, status, today, finish: {grade: '', date: today}};
    }
}
