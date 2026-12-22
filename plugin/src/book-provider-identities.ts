import {isbnKey} from '../vendor/add-media/bookIdentifiers.js';

export function canonicalOpenLibraryKey(value: unknown): string | undefined {
    if (typeof value !== 'string') return;
    const raw = value.trim();
    const bare = raw.match(/^OL\d+[WM]$/iu)?.[0].toUpperCase();
    if (bare) return (bare.endsWith('W') ? '/works/' : '/books/') + bare;
    const match = raw.match(/^(?:https?:\/\/(?:www\.)?openlibrary\.org)?\/(?:works\/(OL\d+W)|books\/(OL\d+M))(?:\/[^/?#]*)?\/?(?:[?#].*)?$/iu);
    if (match) return match[1] ? '/works/' + match[1].toUpperCase() : '/books/' + match[2].toUpperCase();
}

function legacyGoogleId(value: string): string {
    if (!/^https?:\/\/(?:www\.)?books\.google\.com\/books\?/iu.test(value)) return '';
    const ids = new URL(value).searchParams.getAll('id');
    return ids.length === 1 ? ids[0].trim() : '';
}

export function bookProviderIdentities(fm: Record<string, unknown>): string[] {
    const scalar = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
    const providerValues = (keys: readonly string[], prefix: string, normalize: (value: string) => string) => keys
        .map(key => normalize(scalar(fm[key]))).filter(Boolean).map(id => prefix + id);
    return [...new Set([
        ...providerValues(['Google Books ID', 'google_books_id'], 'google:', value => value.replace(/^google:/iu, '')),
        ...providerValues(['Google Books URL', 'URL'], 'google:', legacyGoogleId),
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
