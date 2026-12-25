import {parseBulkLines as parseLines, parseMediaLink, hasGoogleBooksLinkEvidence, type BulkEntry} from './media-lens-schemas';
import type {MediaRow} from './lens-index';
import {stringValue} from './lens';
import {bookIdentityConflict, bookProviderIdentities, comparableBookId, pinnedGoogleBook} from './book-provider-identities';
import type {GameListAccess} from './game-list-review';

export type ListMedium = 'movie' | 'tv' | 'book' | 'game';
export interface ListAddOptions {medium?: ListMedium; text?: string; requireScopedTv?: boolean; gameList?: GameListAccess;}
export interface ListLocalMatches {
    entry(entry: BulkEntry): MediaRow | null;
    candidate(candidate: ListCandidate): MediaRow | null;
}
export interface ListCandidate {id: string; imdbId?: string; verifiedIsbn?: string; verifiedWork?: string; bookKind?: 'Work' | 'Edition' | 'Google edition'; rank?: number; conflict?: boolean; isbn10?: string; isbn13?: string; title: string; year: string; fact: string; cover: string;}
export type LineState = 'looking' | 'match' | 'library' | 'on-playlist' | 'ambiguous' | 'chosen' | 'none' | 'repeat' | 'unchecked' | 'conflict';
export function parseBulkLines(text: string): BulkEntry[] {
    return parseLines(text).map(entry => {
        if (entry.link) return entry;
        const raw = entry.line.replace(/^\s*(?:[-*•]\s*)?(?:\[[ xX]\]\s*)?(?:\d+[.)]\s*)?/iu, '');
        // ISBN decoration is legitimate for ISBNs, not a license to unwrap a Google volume.
        const link = parseMediaLink(hasGoogleBooksLinkEvidence(raw) ? raw : raw.replace(/^ISBN(?:-1[03])?:\s*/iu, ''));
        return link?.medium === 'book' ? {...entry, title: '', year: null, link} : entry;
    });
}
export const malformedGoogleListEntry = (entry: BulkEntry): boolean => !entry.link && hasGoogleBooksLinkEvidence(entry.line);
export const foldListTitle = (title: string): string => title.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function capEntries(entries: readonly BulkEntry[], cap = 50): {now: BulkEntry[]; later: BulkEntry[]} {
    if (!Number.isInteger(cap) || cap < 1 || cap > 50) throw new Error('Library: invalid list cap');
    return {now: entries.slice(0, cap), later: entries.slice(cap)};
}
export function matchLine(entry: BulkEntry, results: readonly ListCandidate[]): {state: LineState; candidates: ListCandidate[]} {
    if (!results.length) return {state: 'none', candidates: []};
    // An ISBN search can return a single work without a verified edition.
    const {link} = entry, title = foldListTitle(entry.title);
    if (link?.source === 'googlebooks' && (results.length !== 1 || results[0].bookKind !== 'Google edition' || results[0].id !== link.id)) return {state: 'none', candidates: []};
    if (link?.source === 'openlibrary' && results.length === 1 && results[0].id !== `/${link.id.endsWith('M') ? 'books' : 'works'}/${link.id}`) return {state: 'none', candidates: []};
    if (link && results.length === 1 && (link.source !== 'isbn' || results[0].verifiedIsbn === link.id)) return {state: 'match', candidates: [...results]};
    const exact = link || !title ? [] : results.filter(item => foldListTitle(item.title) === title && (!entry.year || Math.abs(Number(item.year) - entry.year) <= 1));
    if (exact.length === 1) return {state: 'match', candidates: exact};
    // Preserve the complete Open Library page. Matching decides whether to ask, never the display order.
    if (results.some(item => item.bookKind)) return {state: 'ambiguous', candidates: [...results]};
    const preferred = new Set(exact);
    return {state: 'ambiguous', candidates: [...exact, ...results.filter(row => !preferred.has(row))].slice(0, 5)};
}
function identityMatches(entry: BulkEntry, row: MediaRow): boolean {
    const link = entry.link, fm = row.frontmatter;
    if (!link || !['tmdb', 'imdb', 'isbn', 'openlibrary'].includes(link.source)) return false;
    if (link.medium && !row.file.path.startsWith(({movie: 'Library/Movies/', tv: 'Library/TV/', book: 'Library/Books/', game: 'Library/Video Games/'} as Record<string, string>)[link.medium] ?? 'unsupported/')) return false;
    const values = link.source === 'tmdb' ? [fm.tmdb_id, fm.TMDBId, fm['TMDB ID']] : link.source === 'imdb' ? [fm.imdb_id, fm['IMDB ID']] : link.source === 'isbn' ? [fm['ISBN 13'], fm['ISBN 10']] : link.source === 'openlibrary' ? [fm['Open Library Key']] : [];
    return values.some(value => stringValue(value ?? '').replace(/^\/(?:works|books)\//u, '') === link.id);
}
function scopedBookMatch(rows: readonly MediaRow[], ids: readonly string[], verifiedWork?: string, googleId?: string): MediaRow | null {
    if (!ids.length) return null;
    const keys = ids.map(comparableBookId);
    const matches = rows.filter(row => bookProviderIdentities(row.frontmatter).some(id => keys.includes(comparableBookId(id))));
    if (matches.length !== 1) return null;
    if (googleId !== undefined) {
        const pin = pinnedGoogleBook(matches[0].frontmatter);
        if (pin.kind !== 'google' || pin.id !== googleId) return null;
    }
    return !bookIdentityConflict(bookProviderIdentities(matches[0].frontmatter), ids, verifiedWork) ? matches[0] : null;
}
export function libraryMatch(entry: BulkEntry, rows: readonly MediaRow[], scopedBooks = false): MediaRow | null {
    if (malformedGoogleListEntry(entry)) return null;
    if (entry.link && (scopedBooks || entry.link.medium === 'book')) {
        const {source, id, medium} = entry.link;
        if (medium && medium !== 'book') return null;
        return scopedBookMatch(rows, bookProviderIdentities(source === 'isbn' ? {ISBN: id}
            : source === 'openlibrary' ? {'Open Library Key': id} : source === 'googlebooks' ? {'Google Books ID': id} : {}), undefined, source === 'googlebooks' ? id : undefined);
    }
    if (entry.link) return rows.find(row => identityMatches(entry, row)) ?? null;
    const exact = rows.filter(row => foldListTitle(row.title.replace(/\s*\(\d{4}\)$/u, '')) === foldListTitle(entry.title) && (!entry.year || Math.abs(Number(row.year) - entry.year) <= 1));
    return exact.length === 1 ? exact[0] : null;
}
function bookCandidateIds(item: ListCandidate): string[] {
    return bookProviderIdentities({[item.bookKind === 'Google edition' ? 'Google Books ID' : 'Open Library Key']: item.id, 'ISBN 10': item.isbn10, 'ISBN 13': item.isbn13});
}
export function candidateLibrary(item: ListCandidate, rows: readonly MediaRow[], scopedBooks = false): MediaRow | null {
    if (scopedBooks || item.bookKind) return scopedBookMatch(rows, bookCandidateIds(item), item.verifiedWork, item.bookKind === 'Google edition' ? item.id : undefined);
    return rows.find(row => [row.frontmatter.tmdb_id, row.frontmatter['IGDB ID'], row.frontmatter['Google Books ID'], row.frontmatter['Open Library Key']].some(id => stringValue(id ?? '') === item.id)) ?? null;
}
export function reviewCount(states: readonly LineState[], ticked: readonly boolean[], includeExisting = false): string {
    if (states.includes('looking')) return `Finding ${states.filter(state => state !== 'looking').length} of ${states.length}`;
    const added = states.filter((state, i) => ticked[i] && (state === 'match' || state === 'chosen' || includeExisting && state === 'library')).length;
    const library = states.filter(state => state === 'library' || state === 'on-playlist').length;
    const choose = states.filter(state => state === 'ambiguous').length;
    return `${added} to add · ${library} in library · ${choose} to choose`;
}
export interface ListLine {sourceNote?: string; allowOpenLibrary?: boolean; openOnly?: boolean; chooseAgain?: boolean; entry: BulkEntry; state: LineState; candidates: ListCandidate[]; candidate?: ListCandidate; library?: MediaRow; ticked: boolean; error?: string;}
export function listLines(entries: readonly BulkEntry[]): ListLine[] {
    const seen = new Set<string>();
    return entries.map(entry => {
        const key = malformedGoogleListEntry(entry) ? 'invalid-google:' + entry.line : entry.link?.source === 'isbn' ? comparableBookId('isbn:' + entry.link.id) : entry.link ? `${entry.link.source}:${entry.link.medium}:${entry.link.id}` : `${foldListTitle(entry.title)}:${entry.year ?? ''}`;
        const repeat = seen.has(key); seen.add(key);
        return {entry, state: repeat ? 'repeat' : 'looking', candidates: [], ticked: false};
    });
}
/** Four in flight, no new work after a rejected lookup. In-flight successes remain usable. */
export async function resolveList(lines: ListLine[], rows: readonly MediaRow[], lookup: (entry: BulkEntry) => Promise<ListCandidate[]>, changed: () => void = () => {}, live: () => boolean = () => true, scopedBooks = false, tvMatches?: ListLocalMatches): Promise<boolean> {
    let next = 0, stopped = false;
    const pending = lines.filter(line => line.state === 'looking' || line.state === 'unchecked');
    for (const line of pending) {
        if (malformedGoogleListEntry(line.entry)) {
            line.state = 'none'; line.ticked = false; line.sourceNote = 'Invalid Google Books volume link.';
            continue;
        }
        const local = tvMatches ? tvMatches.entry(line.entry) : libraryMatch(line.entry, rows, scopedBooks);
        if (local) {line.library = local; line.state = 'library'; line.ticked = false;}
        else line.state = 'looking';
    }
    changed();
    let savedBookIds: Set<string> | undefined;
    const remote = pending.filter(line => line.state === 'looking');
    await Promise.all(Array.from({length: Math.min(4, remote.length)}, async () => {
        while (live() && !stopped && next < remote.length) {
            const line = remote[next++];
            try {
                const found = await lookup(line.entry);
                if (!live()) return;
                const usable = found.filter(item => {
                    if (!item.bookKind) return true;
                    savedBookIds ??= new Set(rows.flatMap(row => bookProviderIdentities(row.frontmatter).map(comparableBookId)));
                    const ids = bookCandidateIds(item);
                    return !ids.some(id => savedBookIds!.has(comparableBookId(id))) || scopedBookMatch(rows, ids, item.verifiedWork, item.bookKind === 'Google edition' ? item.id : undefined);
                });
                const result = matchLine(line.entry, usable);
                if (usable.length !== found.length) {
                    result.state = usable.length ? 'ambiguous' : 'conflict';
                    if (found.some(item => item.bookKind === 'Google edition')) {
                        const enabled = new Set(usable);
                        for (const item of found) item.conflict = !enabled.has(item);
                        result.candidates = found;
                    }
                } else if (found.some(item => item.bookKind === 'Google edition') && found.length > 1) {
                    // Google ranks the complete response. Never silently substitute a single exact-title match.
                    result.state = 'ambiguous'; result.candidates = found;
                }
                Object.assign(line, result, {chooseAgain: result.state === 'ambiguous' || result.state === 'conflict' && result.candidates.length > 0, candidate: result.state === 'match' ? result.candidates[0] : undefined, ticked: result.state === 'match'});
                if (line.candidate) {
                    const local = tvMatches ? tvMatches.candidate(line.candidate) : candidateLibrary(line.candidate, rows, scopedBooks);
                    if (local) {line.library = local; line.state = 'library'; line.ticked = false;}
                }
            } catch {if (!live()) return; stopped = true; line.state = 'unchecked'; line.ticked = false;}
            changed();
        }
    }));
    if (!live()) return stopped;
    for (const line of remote) if (line.state === 'looking') line.state = 'unchecked';
    reconcileListDuplicates(lines);
    changed(); return stopped;
}

/** Reconsider duplicate matches when a manual choice changes. Explicit duplicate inputs have no identity. */
export function reconcileListDuplicates(lines: ListLine[], edited?: ListLine): void {
    const seen = new Set<string>();
    // Keep the original active match ahead of an edited row and previously skipped duplicates.
    const ranked = lines.filter(line => line !== edited && line.state !== 'repeat');
    if (edited) ranked.push(edited);
    ranked.push(...lines.filter(line => line !== edited && line.state === 'repeat'));
    for (const line of ranked) {
        const id = line.library ? `file:${line.library.file.path}` : line.candidate ? `provider:${line.candidate.bookKind === 'Google edition' ? 'google:' : ''}${line.candidate.id}` : '';
        if (!id) continue;
        if (seen.has(id)) {line.state = 'repeat'; line.ticked = false; continue;}
        seen.add(id);
        if (line.state === 'repeat') line.state = line.library ? 'library' : line.chooseAgain ? 'chosen' : 'match';
    }
}
