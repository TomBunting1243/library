import {bookPressureMessage} from './providers/book-pressure';
import {isbnKey, oneIsbn} from '../vendor/add-media/bookIdentifiers.js';
import {canonicalOpenLibraryKey} from './book-provider-identities';
import type {Providers} from './providers';
import type {OpenLibraryEdition} from './providers/types';

export type BookSource = Pick<Providers['openLibrary'], 'search' | 'document' | 'details' | 'isbn'>;
type FM = Record<string, unknown>;
export interface BookRecord {
    key: string; title: string; authors?: string[]; subtitle?: string; published?: string;
    publisher?: string; pages?: number; isbn10?: string; isbn13?: string; requestedIsbn?: string;
}
const workKey = /^\/works\/OL\d+W$/u, editionKey = /^\/books\/OL\d+M$/u;
const conflict = 'The ISBN and Open Library record don’t match. Check the book’s properties.';
const unclear = 'Open Library couldn’t verify this edition. Check the ISBN or choose another result.';
class MatchError extends Error {}
export const bookUpdateError = (error: unknown): string => error instanceof MatchError ? error.message : bookPressureMessage(error) ?? 'Couldn’t reach Open Library. Try again.';
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const names = (values: unknown) => Array.isArray(values) ? values.map(clean).filter(Boolean) : [];
const compact = (isbn: string) => isbn.replace(/[- ]/gu, '').toUpperCase();

export async function matchWorkEdition(source: BookSource, work: string, query: string, active: () => boolean): Promise<BookRecord> {
    const isbn = compact(query.trim());
    if (!isbnKey(isbn)) throw new MatchError('Check the ISBN. It should have 10 or 13 characters.');
    try {
        return await resolveBook(source, {work, edition: '', isbn}, undefined, active);
    } catch (error) {
        if (error instanceof MatchError && error.message === conflict) {
            throw new MatchError('This edition doesn’t match the saved work. Check the ISBN.');
        }
        if (error instanceof MatchError || error && typeof error === 'object' && 'code' in error && error.code === 'payload') {
            throw new MatchError('Open Library couldn’t verify this edition. Check the ISBN.');
        }
        throw error;
    }
}

export function bookIdentity(fm: FM) {
    let work = '', edition = '', isbn = '';
    for (const field of ['Open Library Key', 'open_library_key', 'Open Library URL', 'URL', 'release_date_source']) {
        const raw = fm[field];
        if (raw == null || raw === '') continue;
        const key = canonicalOpenLibraryKey(raw);
        if (!key) {
            // Generic links often refer to another provider. Never ignore malformed Open Library records.
            if ((field === 'URL' || field === 'release_date_source')
                && !/^(?:https?:\/\/(?:www\.)?openlibrary\.org\b|\/(?:works|books)\/|OL\d)/iu.test(clean(raw))) continue;
            throw new MatchError(conflict);
        }
        if (workKey.test(key) && (!work || work === key)) work = key;
        else if (editionKey.test(key) && (!edition || edition === key)) edition = key;
        else throw new MatchError(conflict);
    }
    for (const field of ['ISBN 13', 'ISBN13', 'ISBN 10', 'ISBN10', 'ISBN']) {
        const raw = fm[field];
        if (raw == null || raw === '') continue;
        const code = compact(typeof raw === 'number' ? String(raw) : clean(raw));
        const key = isbnKey(code, field === 'ISBN' ? undefined : Number(field.slice(-2)));
        if (!key || isbn && isbnKey(isbn) !== key) throw new MatchError(conflict);
        isbn ||= code;
    }
    return {work, edition, isbn};
}

function identifiers(ten?: string[], thirteen?: string[], expected?: string) {
    const ids = [...(ten ?? []).map(identifier => ({type:'ISBN_10', identifier})),
        ...(thirteen ?? []).map(identifier => ({type:'ISBN_13', identifier}))];
    if (!ids.length && expected) throw new MatchError(unclear);
    const key = oneIsbn(ids);
    if (ids.length && (!key || expected && key !== isbnKey(expected))) throw new MatchError(conflict);
    return {isbn10: ten?.[0] && compact(ten[0]), isbn13: thirteen?.[0] && compact(thirteen[0])};
}

async function lookupIsbn(source: BookSource, isbn: string): Promise<BookRecord> {
    const hit = await source.isbn(isbn).catch((error: unknown) => {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'payload') throw new MatchError(unclear);
        throw error;
    });
    if (!hit?.key || !editionKey.test(hit.key) || !clean(hit.title)) throw new MatchError(unclear);
    const ids = hit.identifiers;
    if (ids?.openlibrary?.some(id => '/books/' + id !== hit.key)) throw new MatchError(conflict);
    return {key: hit.key, title: hit.title, subtitle: clean(hit.subtitle), authors: names(hit.authors?.map(author => author.name)),
        pages: hit.number_of_pages, publisher: names(hit.publishers?.map(publisher => publisher.name)).join(', '),
        published: clean(hit.publish_date), ...identifiers(ids?.isbn_10, ids?.isbn_13, isbn)};
}

export async function bookMatches(source: BookSource, query: string): Promise<BookRecord[]> {
    if (!query) return [];
    const isbn = compact(query.replace(/^isbn:\s*/iu, ''));
    if (isbnKey(isbn)) return [await lookupIsbn(source, isbn)];
    const {docs} = await source.search(query, {limit: 12});
    return docs.filter(doc => workKey.test(doc.key) && clean(doc.title)).map(doc => ({
        key: doc.key, title: doc.title, authors: names(doc.author_name),
        published: doc.first_publish_year ? String(doc.first_publish_year) : undefined,
    }));
}

export function bookFacts(record: BookRecord, row = false): string {
    const work = workKey.test(record.key), isbn = record.requestedIsbn || record.isbn13 || record.isbn10;
    const pages = record.pages && Number.isSafeInteger(record.pages) && record.pages > 0
        ? record.pages + (record.pages === 1 ? ' page' : ' pages') : 'Page count unavailable';
    return [!row && record.title, record.authors?.join(', '), row && (work ? 'Work' : 'Edition'),
        record.publisher, record.published && (work ? 'First published ' + record.published : record.published),
        !work && pages, isbn && 'ISBN ' + isbn].filter(Boolean).join(' · ');
}

export async function resolveBook(source: BookSource, saved: ReturnType<typeof bookIdentity>, picked?: BookRecord, active = () => true): Promise<BookRecord> {
    const isbn = saved.isbn || picked?.requestedIsbn || picked?.isbn13 || picked?.isbn10;
    const edition = saved.edition || (picked && editionKey.test(picked.key) ? picked.key : '');
    if (edition || isbn) {
        const hit = !saved.edition && isbn ? await lookupIsbn(source, isbn) : undefined;
        if (!active()) throw new MatchError(unclear);
        if (hit && edition && hit.key !== edition) throw new MatchError(conflict);
        if (hit && !saved.work) return hit;
        const key = edition || hit?.key;
        if (!key) throw new MatchError(unclear);
        const doc = await source.document(key) as OpenLibraryEdition;
        if (doc.key !== key || !clean(doc.title)) throw new MatchError(unclear);
        if (saved.work) {
            if (!Array.isArray(doc.works) || doc.works.length !== 1) throw new MatchError(unclear);
            if (doc.works[0]?.key !== saved.work) throw new MatchError(conflict);
        }
        const ids = identifiers(doc.isbn_10, doc.isbn_13, isbn);
        return {key, title: doc.title, subtitle: clean(doc.subtitle) || hit?.subtitle, authors: hit?.authors,
            pages: doc.number_of_pages ?? hit?.pages, publisher: names(doc.publishers).join(', ') || hit?.publisher,
            published: clean(doc.publish_date) || hit?.published, requestedIsbn: isbn,
            isbn10: ids.isbn10 || hit?.isbn10 || (isbn?.length === 10 ? isbn : undefined),
            isbn13: ids.isbn13 || hit?.isbn13 || (isbn?.length === 13 ? isbn : undefined)};
    }
    const key = saved.work || picked?.key;
    if (!key || !workKey.test(key)) throw new MatchError(unclear);
    const doc = await source.details(key);
    if (doc.key !== key || !clean(doc.title)) throw new MatchError(conflict);
    return {key, title: doc.title, subtitle: clean(doc.subtitle), authors: picked?.authors,
        published: clean(doc.first_publish_date) || picked?.published};
}
