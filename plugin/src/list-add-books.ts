import {editionRow, enrichEdition, readableSubjects, googleVolumeRow, sameGoogleEdition} from '../vendor/add-media/bookSearchProvider.js';
import {isbnKey} from '../vendor/add-media/bookIdentifiers.js';
import {openWorkSeed, workDescription} from './book-search-seed';
import type {BookSeed} from './media-add-writer';
import type {MediaLink} from './media-lens-schemas';
import type {Providers} from './providers';
import {googleDiscoveryMayFallback} from './providers/google-books';
import type {GoogleVolume} from './providers/types';
import type {OpenLibraryBook, OpenLibraryEdition, OpenLibraryWork} from './providers/types';

// Validated by the Google adapter and the shared edition normalizer before this boundary.
export interface GoogleListRow {
    source: string; providers: string[]; googleBooksId: string; googleBooksUrl: string;
    title: string; subtitle: string; authors: string[]; author: string; isbn: string; isbn10: string; isbn13: string;
    firstPublished: boolean; publishedDate: string; publishYear: string; publisher: string; pages: number;
    categories: string[]; cover: string; description: string;
}
export type ReviewedSeed = BookSeed & {source?: 'googleBooks' | 'openLibrary'; verifiedWork?: string; reviewedGoogle?: GoogleListRow; rank?: number};
export interface BookLookupInfo {note?: string; allowOpenLibrary?: boolean;}
type Catalogue = Providers['openLibrary'];
const work = /^\/works\/OL\d+W$/u, edition = /^\/books\/OL\d+M$/u;
const date = (value?: string) => value?.trim().match(/^\d{4}(?:-\d\d(?:-\d\d)?)?$/u)?.[0] || value?.match(/\b\d{4}\b/u)?.[0];

interface EditionMetadata {
    title: string; subtitle: string; authors: string[]; cover: string; publishedDate: string; pages: number;
    publisher: string; isbn10: string; isbn13: string; description: string; categories: string[];
}

function editionSeed(item: OpenLibraryEdition | OpenLibraryBook, key: string, expected?: string): ReviewedSeed | null {
    const row = editionRow(item, key, expected) as EditionMetadata | null;
    if (!row) return null;
    const doc = item as OpenLibraryEdition;
    const identified = row.isbn10 || row.isbn13;
    if ((doc.isbn_10?.length || doc.isbn_13?.length) && !identified) return null;
    // A parent is evidence for this edition only if its ISBNs also agree.
    const parent = identified && doc.works?.length === 1 ? doc.works[0]?.key : undefined;
    const verifiedWork = parent && work.test(parent) ? parent : undefined;
    return {id: key, openLibrary: key, url: 'https://openlibrary.org' + key, verifiedWork,
        title: row.title, subtitle: row.subtitle || undefined, authors: row.authors, cover: row.cover || undefined,
        categories: row.categories, description: row.description || undefined, published: row.publishedDate || undefined, pages: row.pages || undefined,
        publisher: row.publisher || undefined, isbn10: row.isbn10 || undefined, isbn13: row.isbn13 || undefined};
}

function documentSeed(doc: OpenLibraryWork | OpenLibraryEdition, key: string): ReviewedSeed | null {
    if (doc.key !== key || !doc.title?.trim()) return null;
    if (edition.test(key)) return editionSeed(doc as OpenLibraryEdition, key);
    if (!work.test(key)) return null;
    const cover = doc.covers?.find(id => Number.isSafeInteger(id) && id > 0);
    return {id: key, openLibrary: key, title: doc.title, subtitle: doc.subtitle, authors: [],
        url: 'https://openlibrary.org' + key, categories: readableSubjects(doc.subjects) as string[], description: workDescription(doc.description),
        cover: cover ? `https://covers.openlibrary.org/b/id/${cover}-M.jpg` : undefined,
        published: date((doc as OpenLibraryWork).first_publish_date), firstPublished: true};
}

export async function lookupBooks(source: Catalogue, title: string, link: MediaLink | null, verifyParent = false): Promise<ReviewedSeed[]> {
    if (link) {
        let seed: ReviewedSeed | null;
        if (link.source === 'isbn' && isbnKey(link.id, undefined)) {
            const hit = await source.isbn(link.id);
            seed = hit?.key ? editionSeed(hit, hit.key, link.id) : null;
            if (seed && verifyParent) {
                const doc = documentSeed(await source.document(seed.id), seed.id);
                if (doc && doc.title === seed.title && isbnKey(doc.isbn13 || doc.isbn10, undefined) === isbnKey(link.id, undefined)) {
                    seed.verifiedWork = doc.verifiedWork;
                }
            }
        } else if (link.source === 'openlibrary' && /^OL\d+[WM]$/u.test(link.id)) {
            const key = (link.id.endsWith('M') ? '/books/' : '/works/') + link.id;
            try {
                seed = documentSeed(await source.document(key), key);
                const isbn = seed?.isbn13 || seed?.isbn10;
                if (seed && isbn && (!seed.authors.length || !seed.cover)) {
                    const detail = await enrichEdition({...seed, key, isbn}, source) as {authors: string[]; cover?: string};
                    seed.authors = detail.authors;
                    seed.cover = detail.cover;
                }
            } catch (error) {
                if (error instanceof Error && 'status' in error && error.status === 404) return [];
                throw error;
            }
        } else return [];
        return seed ? [seed] : [];
    }
    if (!title || /^isbn(?:-1[03])?:/iu.test(title) || /https?:\/\/|[\w.-]+\.\w+\/|books\.google\./iu.test(title)) return [];
    const {docs} = await source.search(title, {limit: 10});
    return docs.filter(doc => work.test(doc.key) && doc.title?.trim()).map(openWorkSeed);
}

export async function reviewedBook(source: Catalogue, seed: BookSeed, requested?: string): Promise<BookSeed> {
    const key = seed.id;
    const fresh = documentSeed(work.test(key) ? await source.details(key) : await source.document(key), key);
    const expected = requested || seed.isbn13 || seed.isbn10;
    if (!fresh || fresh.title !== seed.title || (expected && isbnKey(expected, undefined) !== isbnKey(fresh.isbn13 || fresh.isbn10, undefined))
        || (seed.published && fresh.published && seed.published.slice(0, 4) !== fresh.published.slice(0, 4))) {
        throw new Error('Library: Book details changed');
    }
    delete fresh.verifiedWork;
    return {...fresh, categories: fresh.categories?.length ? fresh.categories : seed.categories, authors: fresh.authors.length ? fresh.authors : seed.authors, cover: fresh.cover || seed.cover, published: fresh.published || seed.published};
}

function googleSeed(volume: GoogleVolume, expected?: string, isbn?: string): ReviewedSeed | null {
    const r: GoogleListRow | null = googleVolumeRow(volume, expected);
    if (!r) throw new Error('Google Books volume identity changed');
    if (isbn && isbnKey(isbn, undefined) !== isbnKey(r.isbn13 || r.isbn10, undefined)) return null;
    return {source: 'googleBooks', id: r.googleBooksId, googleBooksId: r.googleBooksId, url: r.googleBooksUrl, title: r.title, subtitle: r.subtitle || undefined,
        authors: [...r.authors], publisher: r.publisher || undefined, pages: r.pages || undefined, published: r.publishedDate || undefined,
        categories: [...r.categories], isbn10: r.isbn10 || undefined, isbn13: r.isbn13 || undefined, firstPublished: false, reviewedGoogle: r};
}

/** Each discovery has one owner. Pasted provider links do not authorize a different catalogue. */
export async function lookupBookCatalogues(p: Pick<Providers, 'openLibrary' | 'googleBooks'>, title: string, link: MediaLink | null,
    current = () => true, verifyParent = false, info: BookLookupInfo = {}, openOnly = false): Promise<ReviewedSeed[]> {
    const check = () => {if (!current()) throw new Error('Book search is no longer active');};
    check();
    if (link && link.source !== 'isbn' && link.source !== 'googlebooks') return lookupBooks(p.openLibrary, title, link, verifyParent);
    if (link?.source === 'isbn' && !isbnKey(link.id, undefined) || !link && (!title || /^isbn(?:-1[03])?:/iu.test(title) || /https?:\/\/|[\w.-]+\.\w+\/|books\.google\./iu.test(title))) return [];
    const pinned = link?.source === 'googlebooks';
    if (openOnly && pinned) return [];
    if (!openOnly && p.googleBooks) {
        let configured: boolean;
        try {configured = await p.googleBooks.configured();} catch (err) {
            check(); info.note = 'Check your Google Books key in Settings.'; info.allowOpenLibrary = !pinned; throw err;
        }
        check();
        if (configured) {
            if (pinned) {
                const row = googleSeed(await p.googleBooks.volume(link.id), link.id);
                check(); if (!row) throw new Error('Google Books volume identity changed');
                return [{...row, rank: 1}];
            }
            try {
                const isbn = link?.id;
                const results = await p.googleBooks.search(isbn ? 'isbn:' + isbn : title, {limit: 10});
                check();
                const reviewed = results.flatMap((v, i) => {
                    const row = googleSeed(v, undefined, isbn);
                    return row ? [{...row, rank: i + 1}] : [];
                });
                if (!reviewed.length) {info.note = 'No matching Google Books edition.'; info.allowOpenLibrary = true;}
                return reviewed;
            } catch (err) {
                check();
                if (!googleDiscoveryMayFallback(err)) {
                    info.note = 'Google Books search failed. Check the key in Settings.'; info.allowOpenLibrary = true; throw err;
                }
                info.note = 'Google Books is unavailable. Using Open Library.';
            }
        }
    }
    check();
    if (pinned) {info.note = 'Configure Google Books to look up this volume.'; return [];}
    return lookupBooks(p.openLibrary, title, link, verifyParent);
}

export async function reviewCatalogueBook(p: Pick<Providers, 'openLibrary' | 'googleBooks'>, seed: ReviewedSeed, requested?: string): Promise<BookSeed> {
    if (!seed.reviewedGoogle) return reviewedBook(p.openLibrary, seed, requested);
    const fresh = googleSeed(await p.googleBooks.volume(seed.id), seed.id, requested);
    if (!fresh || !sameGoogleEdition(seed.reviewedGoogle, fresh.reviewedGoogle)) throw new Error('Library: reviewed Google Books edition changed');
    const {reviewedGoogle: _review, rank: _rank, ...safe} = fresh;
    return safe;
}
