import {canonicalOpenLibraryKey} from './book-provider-identities';
import {readLiteralBookPeerHeader} from './book-folder-replacement';

type Fm = Record<string, unknown>;
type Normalize = (value: unknown) => string | undefined;
const authority = {
    type: ['Type', 'type'], status: ['Status', 'status'], queue: ['Queue Position'], tags: ['tags'],
    title: ['Title', 'title'], subtitle: ['Subtitle', 'subtitle'], canonicalTitle: ['Canonical Title', 'canonicalTitle'],
    authors: ['Author', 'author', 'Authors', 'authors'], aliases: ['aliases'],
    year: ['Publish Year'], date: ['Release Date'],
    google: ['Google Books ID', 'google_books_id'], openLibrary: ['Open Library Key', 'open_library_key'],
    readwise: ['Readwise Book ID', 'readwise_book_id'], isbn10: ['ISBN 10', 'ISBN10'], isbn13: ['ISBN 13', 'ISBN13'], isbn: ['ISBN'],
} as const;

const names = new Set<string>(Object.values(authority).flat());
const foldKey = (key: string) => key.normalize('NFKC').toLowerCase().replace(/[\s_-]/gu, '');
const canonicalKeys = new Set([...names].map(foldKey));
const propertiesError = () => new Error('Library: Book peer properties need review');
const text: Normalize = value => typeof value === 'string' && value.trim()
    && !/[\r\n\u0085\u2028\u2029\uFFFD]/u.test(value) ? value.trim() : undefined;
const scalar: Normalize = value => typeof value === 'number' && Number.isSafeInteger(value)
    ? String(value) : text(value);
const normalized: Normalize = value => text(value)?.toLowerCase();
const optional = (normalize: Normalize): Normalize => value => value === null || value === '' ? '' : normalize(value);
const statuses = new Set(['reading', 'queue', 'backlog', 'index', 'completed', 'wishlist']);
const status: Normalize = value => {
    const label = normalized(value);
    return label && statuses.has(label) ? label : undefined;
};
const strings: Normalize = value => {
    const list = Array.isArray(value) ? value.map(v => text(v)) : [text(value)];
    return list.every(v => v !== undefined) ? JSON.stringify(list) : undefined;
};
const numericId: Normalize = value => scalar(value)?.match(/^[1-9][0-9]*$/u)?.[0];
const publicationYear: Normalize = value => scalar(value)?.match(/^(?:1[0-9]{3}|20[0-9]{2}|21[0-9]{2})$/u)?.[0];
const releaseYear: Normalize = value => scalar(value)?.match(/^((?:1[0-9]{3}|20[0-9]{2}|21[0-9]{2}))(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12][0-9]|3[01]))?)?$/u)?.[1];

function coherent(fm: Fm, keys: readonly string[], normalize: Normalize): string | undefined {
    const values = keys.filter(key => Object.hasOwn(fm, key)).map(key => normalize(fm[key]));
    if (values.some(value => value === undefined || value !== values[0])) throw propertiesError();
    return values[0];
}

function isbnKey(code: string, length?: 10 | 13): string | undefined {
    if (length !== undefined && code.length !== length) return;
    if (/^[0-9]{9}[0-9X]$/u.test(code)) {
        const checksum = [...code].reduce((total, ch, idx) => total + (10 - idx) * (ch === 'X' ? 10 : Number(ch)), 0);
        return checksum % 11 === 0 ? '978' + code.slice(0, 9) : undefined;
    }
    if (!/^97[89][0-9]{10}$/u.test(code)) return;
    const checksum = [...code].reduce((total, ch, idx) => total + (idx % 2 ? 3 : 1) * Number(ch), 0);
    return checksum % 10 === 0 ? code.slice(0, 12) : undefined;
}

const propertyIsbn = (length?: 10 | 13): Normalize => value => {
    const spelling = scalar(value);
    if (!spelling || !/^[0-9xX -]+$/u.test(spelling)) return;
    return isbnKey(spelling.replace(/[ -]/gu, '').toUpperCase(), length);
};

export function peerBookIsbnKey(id: string): string | undefined {
    return id.startsWith('isbn:') ? isbnKey(id.slice(5)) : undefined;
}

/** Full fatal UTF-8 decoding happens before either caller enters here. A
 * literal body marker is safe to overlook only for positive, unambiguous
 * read-only authority. These are the fields read by the matching and rank
 * code; the parsed values returned below are never rewritten or coerced. */
export function readBookAddPeerFrontmatter(content: string): Fm {
    const fm = readLiteralBookPeerHeader(content);
    if (Object.keys(fm).some(key => !names.has(key) && canonicalKeys.has(foldKey(key)))) throw propertiesError();
    if (coherent(fm, authority.type, normalized) !== 'book' || !coherent(fm, authority.title, text)) throw propertiesError();
    const state = coherent(fm, authority.status, status);
    // A legacy Book may have identity but no lifecycle. A rank or status tag contradicts that absence.
    if (state === undefined && Object.hasOwn(fm, 'Queue Position')) throw propertiesError();
    if (state === 'queue') {
        const rank = coherent(fm, authority.queue, numericId);
        if (!rank || !Number.isSafeInteger(Number(rank))) throw propertiesError();
    }
    // A verified non-Queue peer has no rank in either consumer; preserve any old field as-is.
    if (Object.hasOwn(fm, 'tags')) {
        if (!Array.isArray(fm.tags) || strings(fm.tags) === undefined) throw propertiesError();
        for (const tag of fm.tags as readonly string[]) {
            const statusTag = /^#?status\//iu.exec(tag.trim());
            if (statusTag && (state === undefined || status(tag.trim().slice(statusTag[0].length)) !== state)) throw propertiesError();
        }
    }
    coherent(fm, authority.subtitle, optional(text));
    coherent(fm, authority.canonicalTitle, optional(text));
    coherent(fm, authority.authors, optional(strings));
    coherent(fm, authority.aliases, optional(strings));
    const year = coherent(fm, authority.year, optional(publicationYear)), date = coherent(fm, authority.date, optional(releaseYear));
    if (year && date && year !== date) throw propertiesError();
    const googleId: Normalize = value => {
        const normalized = text(value)?.replace(/^google:/iu, '');
        return normalized && /^[A-Za-z0-9_-]+$/u.test(normalized) ? normalized : undefined;
    };
    const openLibraryId: Normalize = value => canonicalOpenLibraryKey(text(value));
    coherent(fm, authority.google, optional(googleId));
    coherent(fm, authority.openLibrary, optional(openLibraryId));
    coherent(fm, authority.readwise, optional(numericId));
    const isbns = [coherent(fm, authority.isbn10, optional(propertyIsbn(10))),
        coherent(fm, authority.isbn13, optional(propertyIsbn(13))), coherent(fm, authority.isbn, optional(propertyIsbn()))].filter(Boolean);
    if (new Set(isbns).size > 1) throw propertiesError();
    return fm;
}
