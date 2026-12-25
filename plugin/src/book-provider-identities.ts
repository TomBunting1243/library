import {isbnKey} from '../vendor/add-media/bookIdentifiers.js';

export function canonicalOpenLibraryKey(value: unknown): string | undefined {
    if (typeof value !== 'string') return;
    const raw = value.trim();
    const bare = raw.match(/^OL\d+[WM]$/iu)?.[0].toUpperCase();
    if (bare) return (bare.endsWith('W') ? '/works/' : '/books/') + bare;
    const match = raw.match(/^(?:https?:\/\/(?:www\.)?openlibrary\.org)?\/(?:works\/(OL\d+W)|books\/(OL\d+M))(?:\/[^/?#]*)?\/?(?:[?#].*)?$/iu);
    if (match) return match[1] ? '/works/' + match[1].toUpperCase() : '/books/' + match[2].toUpperCase();
}

const googleId = /^[A-Za-z0-9_-]{1,128}$/u;
export function canonicalGoogleBooksUrl(id: unknown): string | undefined {
    if (typeof id === 'string' && googleId.test(id)) return 'https://books.google.com/books?id=' + id;
}

export function canonicalGoogleBooksIdFromUrl(value: unknown): string | undefined {
    if (typeof value !== 'string' || !/^https?:\/\/(?:www\.)?books\.google\.com\/books\/?\?[^\s<>]+$/iu.test(value)) return;
    try {
        const ids = new URL(value).searchParams.getAll('id');
        if (ids.length === 1 && googleId.test(ids[0])) return ids[0];
    } catch { /* Not an exact volume link. */ }
}

type GooglePin = {kind: 'none'} | {kind: 'invalid'} | {kind:'google'; id:string};
const positive = (v: unknown) => v != null && v !== '';
/** Detect a Google claim even in a malformed, wrapped or encoded URI. This is refusal-only:
 * normalized URLs must never authorize an exact volume identity. */
export function hasGoogleBooksLinkEvidence(raw: string): boolean {
    if (/(?:\bbooks\.google\.[a-z.]+(?:[/:?#]|$)|\b(?:www\.)?googleapis\.com\/books\/v1\/volumes\b)/iu.test(raw)) return true;
    // Delimit Markdown links, wiki aliases, angle brackets and whitespace before
    // inspecting URI-like tokens, including encoded hosts and scheme-relative links.
    const uri = /(?:https?:[/\\]{2}|[/\\]{2})[^\s<>"'[\]()|{}]+|[a-z0-9.%_-]+(?::\d+)?[/\\][^\s<>"'[\]()|{}]+/giu;
    for (const [candidate] of raw.matchAll(uri)) {
        try {
            const url = new URL(/^https?:/iu.test(candidate) ? candidate : 'https://' + candidate.replace(/^[/\\]+/u, ''));
            const host = url.hostname.replace(/\.$/u, '');
            if (/^(?:www\.)?books\.google\.[a-z.]+$/iu.test(host) || host === 'books.googleapis.com') return true;
            if (/^(?:www\.)?googleapis\.com$/iu.test(host) && /^\/books\/v1\/volumes(?:\/|$)/iu.test(url.pathname)) return true;
        } catch { /* A token that cannot be parsed cannot prove a normalized host. */ }
    }
    return false;
}
const googleEvidence = (value: unknown): boolean => typeof value === 'string' ? hasGoogleBooksLinkEvidence(value)
    : Array.isArray(value) && value.some(googleEvidence);

/** Unwrap no Markdown or redirects. A malformed Google claim cannot authorize Open Library. */
export function pinnedGoogleBook(fm: Record<string, unknown>): GooglePin {
    const ids = new Set<string>(), urlIds = new Set<string>();
    let numeric = false;
    const olSpecific = ['Open Library Key','open_library_key','Open Library URL'];
    const olClaim = olSpecific.some(field => positive(fm[field]));
    const olKeys = [...olSpecific, 'URL', 'release_date_source'].map(field => canonicalOpenLibraryKey(fm[field])).filter(Boolean);
    const ol = olKeys.length > 0;
    for (const field of ['Google Books ID','google_books_id']) {
        const value = fm[field];
        if (!positive(value)) continue;
        if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {numeric = true; ids.add(String(value));continue;}
        if (typeof value !== 'string' || !googleId.test(value)) return {kind:'invalid'};
        ids.add(value);
    }
    for (const field of ['Google Books URL','URL','release_date_source']) {
        const value = fm[field];
        if (!positive(value)) continue;
        const id = canonicalGoogleBooksIdFromUrl(value);
        if (id) {ids.add(id);urlIds.add(id);}
        else if (field === 'Google Books URL' || googleEvidence(value)) return {kind:'invalid'};
    }
    if (!ids.size) return {kind:'none'};
    if (ids.size > 1 || ((ol || olClaim) && urlIds.size) || (olClaim && !ol)) return {kind:'invalid'};
    // An explicit Open Library owner can carry a retired duplicate-matching Google ID.
    if (ol) return {kind:'none'};
    if (numeric) return {kind:'invalid'};
    return {kind:'google', id:[...ids][0]};
}
export function bookProviderIdentities(fm: Record<string, unknown>): string[] {
    const scalar = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
    const providerValues = (keys: readonly string[], prefix: string, normalize: (value: string) => string) => keys
        .map(key => normalize(scalar(fm[key]))).filter(Boolean).map(id => prefix + id);
    return [...new Set([
        ...providerValues(['Google Books ID', 'google_books_id'], 'google:', value => value.replace(/^google:/iu, '')),
        ...providerValues(['Google Books URL', 'URL', 'release_date_source'], 'google:', value => canonicalGoogleBooksIdFromUrl(value) ?? ''),
        ...providerValues(['Open Library Key', 'open_library_key', 'Open Library URL', 'URL', 'release_date_source'], 'openlibrary:',
            value => canonicalOpenLibraryKey(value)?.split('/')[2] ?? ''),
        ...['ISBN 13', 'ISBN 10', 'ISBN13', 'ISBN10', 'ISBN'].flatMap(field => {
            const value = fm[field];
            if (value == null || typeof value === 'string' && !value.trim()) return [];
            const raw = scalar(value);
            const compact = raw.replace(/[-\s]/gu, '').toUpperCase();
            if (!compact) return ['isbn:invalid:' + field];
            const length = field === 'ISBN' ? undefined : Number(field.slice(-2));
            if (length && compact.length !== length && isbnKey(compact, undefined)) return ['isbn:invalid:' + field + ':' + compact];
            return ['isbn:' + compact];
        }),
    ])];
}

// Checkup groups by the first field. The lowercase subnamespace cannot be
// emitted by the raw ISBN reader, which uppercases every property value.
const equivalent = 'isbn:equivalent:';
export function comparableBookId(id: string): string {
    const isbn = id.startsWith('isbn:') && isbnKey(id.slice(5), undefined);
    return isbn ? equivalent + isbn : id;
}

export function bookIdentityConflict(saved: readonly string[], picked: readonly string[], verifiedWork?: string): boolean {
    const selected = picked.map(comparableBookId);
    const local = saved.map(comparableBookId);
    // Any ISBN still in the raw namespace failed validation.
    const invalid = (id: string) => id.startsWith('isbn:') && !id.startsWith(equivalent);
    if (local.some(invalid) || selected.some(invalid)) return true;
    const sharedIsbn = local.some(id => id.startsWith(equivalent) && selected.includes(id));
    const parent = verifiedWork && sharedIsbn && selected.some(id => /^openlibrary:OL\d+M$/u.test(id))
        ? 'openlibrary:' + verifiedWork.slice('/works/'.length) : undefined;
    const ids = [...local.filter(id => id !== parent), ...selected];
    return [equivalent, 'openlibrary:', 'google:'].some(prefix =>
        new Set(ids.filter(id => id.startsWith(prefix))).size > 1);
}
