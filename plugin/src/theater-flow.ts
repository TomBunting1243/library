import type {MovieLogDraft} from './production-bridge-movie';
/** One picker journey. Drafts belong to movie paths, never to a theater or query result position. */
export class TheaterWatchFlow {
    query = '';
    private drafts = new Map<string, MovieLogDraft>();
    remember(path: string, draft: MovieLogDraft): void {this.drafts.set(path, {...draft, theater: [...draft.theater]});}
    draft(path: string): MovieLogDraft | undefined {const draft = this.drafts.get(path); return draft ? {...draft, theater: [...draft.theater]} : undefined;}
}
export interface RevisionValue<T> {revision: string; value: Promise<T>}
/** Failed reads are retryable even when the source revision has not changed. */
export function readTheaterRevision<T>(cache: Map<string, RevisionValue<T>>, path: string, revision: string, load: () => Promise<T>): Promise<T> {
    const cached = cache.get(path); if (cached?.revision === revision) return cached.value;
    const entry: RevisionValue<T> = {revision, value: Promise.resolve().then(load)};
    entry.value = entry.value.catch((error: unknown) => {if (cache.get(path) === entry) cache.delete(path); throw error;});
    cache.set(path, entry); return entry.value;
}
