import {isbnKey, oneIsbn} from '../vendor/add-media/bookIdentifiers.js';
import {canonicalGoogleBooksUrl} from './book-provider-identities';
import {bookPagePercent, bookPageProgress} from './book-progress-model';
import {stringValue} from './lens';
import type {ProductionPatch} from './production-edits';
import type {GoogleVolume} from './providers/types';
import type {TvChange} from './tv-writer';
import {validWatchDate} from './watch-date-valid';

export interface GoogleUpdateSource {configured(): Promise<boolean>; volume(id: string): Promise<GoogleVolume>;}
export const invalidGoogleBook = 'The saved book source is invalid or conflicting. Check the book’s properties before updating.';
const missingKey = 'Link a Google Books key in Library’s settings to update this saved volume.';
const mismatch = 'Google Books couldn’t verify this edition. Check the saved volume and ISBN in Properties.';
const empty = (v: unknown) => v == null || v === '' || Array.isArray(v) && v.length === 0;
const compact = (s: string) => s.replace(/[-\s]/gu, '').toUpperCase();
const precision = (d: string) => /^\d{4}$/u.test(d) ? 'year' : /^\d{4}-(?:0[1-9]|1[0-2])$/u.test(d) ? 'month' : validWatchDate(d) ? 'day' : '';
type Fm = Record<string, unknown>;

/** The capability intentionally cannot search or receive arbitrary properties. Never fall back for a pinned volume. */
export async function loadPinnedGoogleVolume(source: GoogleUpdateSource | undefined, id: string, current: () => Promise<void>): Promise<GoogleVolume> {
    let configured = false;
    try {configured = await source?.configured() === true;} catch {throw Error(missingKey);}
    await current();
    if (!configured || !source) throw Error(missingKey);
    let volume: GoogleVolume;
    try {volume = await source.volume(id);}
    catch (e) {
        if ((e as {code?: string} | null)?.code === 'credentials') throw Error(missingKey);
        throw Error('Couldn’t check the saved Google Books volume. Try again.');
    }
    await current();
    if (volume.source !== 'googleBooks' || volume.id !== id || volume.sourceUrl !== canonicalGoogleBooksUrl(id)) throw Error(mismatch);
    return volume;
}

export function googleBookUpdatePatch(fm: Fm, volume: GoogleVolume, savedIsbn: string): {patch: ProductionPatch; changes: TvChange[]} {
    const info = volume.volumeInfo, ids = info.industryIdentifiers ?? [];
    const edition = oneIsbn(ids), expected = savedIsbn && isbnKey(savedIsbn, undefined);
    if (ids.length && !edition || savedIsbn && (!expected || edition !== expected)) throw Error(mismatch);
    const patch: ProductionPatch = {}, changes: TvChange[] = [];
    const add = (name: string, value: string | number | string[]) => {
        const old = fm[name];
        const next = typeof old === 'string' && typeof value === 'number' ? String(value)
            : typeof old === 'number' && typeof value === 'string' && /^(?:0|[1-9]\d*)$/u.test(value) ? Number(value) : value;
        if (JSON.stringify(old) === JSON.stringify(next)) return;
        patch[name] = next;
        changes.push({group: 'Changed', label: name, before: old == null ? '' : stringValue(old), after: String(next)});
    };
    // Bibliographic facts only. Never archive a Google cover or description, replace personal fields, or assign a work ID.
    const clean = (s: string | undefined) => s && !/[\r\n<>|]/u.test(s) ? s.trim() : '';
    for (const [field, text] of [['Subtitle', clean(info.subtitle)], ['Publisher', clean(info.publisher)]] as const)
        if (text) add(field, text);
    if ([fm.Author, fm.author, fm.Authors, fm.authors].every(empty) && info.authors?.length) {
        const names = info.authors.map(clean);
        if (names.every(s => s && !/[[\]#^]/u.test(s))) add('Author', names.map(s => `[[${s}]]`));
    }
    for (const size of [10, 13]) {
        const isbn = ids.find(item => item.type === 'ISBN_' + size);
        if (isbn && empty(fm['ISBN ' + size]) && empty(fm['ISBN' + size])) add('ISBN ' + size, compact(isbn.identifier));
    }
    const pages = info.pageCount, oldPages = fm.Pages ?? fm.pageCount, current = fm['Current Page'];
    if (pages != null && Number.isSafeInteger(pages) && pages > 0) {
        if (Number(oldPages) !== pages && !empty(current) && !bookPageProgress(current, pages))
            throw Error('Check Current Page in Properties before applying this edition’s page count.');
        add('Pages', pages);
        const prev = bookPageProgress(current, oldPages);
        if (prev && prev.pages !== pages && (fm.Status ?? fm.status) === 'Reading' && !empty(fm.Progress)
            && ['string', 'number'].includes(typeof fm.Progress) && [Math.round(prev.fraction * 100), bookPagePercent(prev.page, prev.pages)].includes(Number(fm.Progress)))
            add('Progress', bookPagePercent(prev.page, pages));
    }
    const date = info.publishedDate?.trim() ?? '', storedDate = fm['Release Date'];
    const oldDate = typeof storedDate === 'string' || typeof storedDate === 'number' ? String(storedDate).trim() : empty(storedDate) ? '' : 'unrecognized';
    const type = 'Publication date (edition)', source = fm.release_date_source;
    const ownDate = source === volume.sourceUrl && (empty(fm.release_date_type) || fm.release_date_type === type);
    const newDate = empty(source) && empty(fm.release_date_type) && !oldDate && empty(fm['Publish Year']);
    const p = precision(date);
    if ((ownDate || newDate) && p && (!oldDate || precision(oldDate)) && date.length >= oldDate.length) {
        add('Release Date', date); add('release_date_type', type); add('release_date_precision', p);
        add('release_date_source', volume.sourceUrl); add('Publish Year', date.slice(0, 4));
    }
    return {patch, changes};
}
