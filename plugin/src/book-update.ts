import {canonicalOpenLibraryKey} from './book-provider-identities';
import {bookIdentity, type BookRecord} from './book-update-source';
import {bookPagePercent, bookPageProgress} from './book-progress-model';
import {validWatchDate} from './watch-date-valid';
import {stringValue} from './lens';
import type {ProductionPatch} from './production-edits';
import type {TvChange} from './tv-writer';

const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const absent = (value: unknown): boolean => value == null || value === '' || Array.isArray(value) && !value.length;
const authorName = (value: unknown): string => text(value).replace(/^\[\[/u, '').replace(/\]\]$/u, '').split('|').at(-1) ?? '';

function publicationPrecision(date: string): string | undefined {
    if (/^\d{4}$/u.test(date)) return 'year';
    if (/^\d{4}-(?:0[1-9]|1[0-2])$/u.test(date)) return 'month';
    return validWatchDate(date) ? 'day' : undefined;
}

export function searchQuery(fm: Record<string, unknown>): string {
    const {isbn} = bookIdentity(fm);
    if (isbn) return isbn;
    const authors = fm.Author ?? fm.author ?? fm.Authors ?? fm.authors;
    return [text(fm.Title ?? fm.title), authorName(Array.isArray(authors) ? authors[0] : authors)].filter(Boolean).join(' ');
}

export function bookUpdatePatch(fm: Record<string, unknown>, info: BookRecord): {patch: ProductionPatch; changes: TvChange[]} {
    const patch: ProductionPatch = {}, changes: TvChange[] = [];
    const add = (key: string, raw: string | number | string[] | undefined, onlyAbsent = false) => {
        if (raw == null || typeof raw === 'string' && !raw.trim() || Array.isArray(raw) && !raw.length || onlyAbsent && !absent(fm[key])) return;
        const value = typeof fm[key] === 'string' && !Array.isArray(raw) ? String(raw) : typeof fm[key] === 'number' && typeof raw === 'string' && /^(?:0|[1-9]\d*)$/u.test(raw) ? Number(raw) : raw;
        if (JSON.stringify(fm[key]) === JSON.stringify(value)) return;
        patch[key] = value;
        changes.push({group: 'Changed', label: key, before: fm[key] == null ? '' : stringValue(fm[key]), after: String(value)});
    };
    const saved = bookIdentity(fm), work = info.key.startsWith('/works/');
    const pages = work ? undefined : info.pages;
    if (pages !== undefined && Number.isSafeInteger(pages) && pages > 0) {
        const current = fm['Current Page'], oldPages = fm.Pages ?? fm.pageCount;
        if (Number(oldPages) !== pages && !absent(current) && !bookPageProgress(current, pages)) {
            throw Error('Check Current Page in Properties before applying this edition’s page count.');
        }
        add('Pages', pages);
        // Only revise a recognizable calculated percentage. Preserve hand-written
        // values, missing progress, completed reads and the recorded page itself.
        const previous = bookPageProgress(current, oldPages);
        if (previous && previous.pages !== pages && (fm.Status ?? fm.status) === 'Reading'
            && (typeof fm.Progress === 'number' || text(fm.Progress))
            && [Math.round(previous.fraction * 100), bookPagePercent(previous.page, previous.pages)].includes(Number(fm.Progress))) {
            add('Progress', bookPagePercent(previous.page, pages));
        }
    }
    if (!work) {
        add('Publisher', info.publisher);
        if (absent(fm.ISBN13)) add('ISBN 13', info.isbn13, true);
        if (absent(fm.ISBN10)) add('ISBN 10', info.isbn10, true);
    }
    const type = work ? 'First published' : 'Publication date (edition)';
    const published = text(info.published), stored = fm['Release Date'];
    const current = typeof stored === 'number' ? String(stored) : text(stored);
    const precision = publicationPrecision(published);
    // A record key can have been added long after a legacy date. Only the date's own
    // type or matching source identifies its meaning across repeated refreshes.
    const source = canonicalOpenLibraryKey(fm.release_date_source);
    const emptyDate = absent(stored) && absent(fm['Publish Year']);
    const compatible = fm.release_date_type === type || absent(fm.release_date_type)
        && (source === info.key || !source && emptyDate && (work || !saved.work));
    // A retained Google source must continue to describe the original date.
    const fixedSource = /^https?:\/\/(?:[a-z]+\.)*google\./iu.test(text(fm.release_date_source));
    if (!fixedSource && compatible && precision && (absent(stored) || publicationPrecision(current))) {
        if (published.length >= current.length && published !== current) {
            add('Release Date', published);
            add('release_date_precision', precision);
            add('release_date_type', type);
            if (source !== info.key) {
                add('release_date_source', 'https://openlibrary.org' + info.key);
            }
        }
        if (published.length >= current.length || current.startsWith(published)) add('Publish Year', published.slice(0, 4));
    }
    add('Subtitle', info.subtitle);
    if (absent(fm.open_library_key)) add('Open Library Key', saved.work || info.key, true);
    if ([fm.author, fm.Authors, fm.authors].every(absent)) {
        add('Author', info.authors?.filter(name => !/[[\]|\r\n]/u.test(name)).map(name => `[[${name}]]`), true);
    }
    return {patch, changes};
}
