import type {BookSeed} from './media-add-writer';
import {namedAuthors, readableSubjects} from '../vendor/add-media/bookSearchProvider.js';
import {descriptionText} from '../vendor/add-media/bookIdentifiers.js';
import type {OpenLibrarySearchItem} from './providers/types';

// Search results aggregate many editions, even for an ISBN query.
export function openWorkSeed(book: OpenLibrarySearchItem): BookSeed {
    const year = book.first_publish_year;
    return {
        id: book.key, openLibrary: book.key, title: book.title,
        authors: namedAuthors(book.author_name) as string[],
        categories: readableSubjects(book.subject) as string[],
        ...(typeof year === 'number' && Number.isInteger(year) && year > 0 && year <= 9999
            ? {published: String(year), firstPublished: true} : {}),
        cover: book.cover_i && Number.isSafeInteger(book.cover_i) && book.cover_i > 0 ? `https://covers.openlibrary.org/b/id/${book.cover_i}-M.jpg` : undefined,
    };
}

export function workDescription(raw: unknown): string | undefined {
    return descriptionText(raw) || undefined;
}
